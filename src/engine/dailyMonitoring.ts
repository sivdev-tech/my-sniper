import { createHash } from 'node:crypto';
import { isSnipperTradingDate } from './snipper';

export const DEFAULT_MONITORING_SCHEDULE = [
  ['health', '08:45'], ['calendar', '09:00'], ['prepare', '09:10'], ['observe_start', '09:15'],
  ['first_candle_check', '09:20'], ['entry_alert_cutoff', '15:15'], ['session_finalize', '15:30'],
  ['archive', '15:50'], ['daily_report', '16:00'], ['telegram_summary', '16:10'],
] as const;
export type MonitoringJob = typeof DEFAULT_MONITORING_SCHEDULE[number][0];
export const MONITORING_NOTIFICATION_CATEGORIES = ['CONFIRMED_SIGNAL', 'PROVISIONAL_SIGNAL', 'AUTHENTICATION_FAILURE', 'CONNECTION_FAILURE', 'CONNECTION_RESTORED', 'DAILY_REPORT', 'SNIPPER_FORECAST'] as const;
export type MonitoringNotificationCategory = typeof MONITORING_NOTIFICATION_CATEGORIES[number];
export interface MonitoringSettings { enabled: boolean; schedule: Record<MonitoringJob, string>; enabledStrategies: string[]; telegramEnabled: boolean; dailyReportsEnabled: boolean; notificationCategories: MonitoringNotificationCategory[]; provisionalAlerts: boolean; snipperForecastTelegramEnabled: boolean; }
export const DEFAULT_MONITORING_SETTINGS: MonitoringSettings = {
  enabled: false, schedule: Object.fromEntries(DEFAULT_MONITORING_SCHEDULE) as Record<MonitoringJob, string>,
  enabledStrategies: ['sniper_dual_side', 'fundflow_opposite_premium_sniper'], telegramEnabled: false, dailyReportsEnabled: true,
  notificationCategories: ['CONFIRMED_SIGNAL', 'AUTHENTICATION_FAILURE', 'CONNECTION_FAILURE', 'CONNECTION_RESTORED', 'DAILY_REPORT', 'SNIPPER_FORECAST'], provisionalAlerts: false,
  snipperForecastTelegramEnabled: true,
};

/** Bring saved default job times forward without replacing user-edited times. */
export function currentMonitoringSettings(saved: MonitoringSettings): MonitoringSettings {
  const oldDefaults: Partial<Record<MonitoringJob, string>> = {
    archive: '15:35', daily_report: '15:45', telegram_summary: '16:00',
  };
  const schedule = { ...DEFAULT_MONITORING_SETTINGS.schedule, ...saved.schedule };
  for (const [job, oldTime] of Object.entries(oldDefaults) as Array<[MonitoringJob, string]>) {
    if (schedule[job] === oldTime) schedule[job] = DEFAULT_MONITORING_SETTINGS.schedule[job];
  }
  const legacyDefaultStrategies = saved.enabledStrategies.length === 1 && saved.enabledStrategies[0] === 'sniper_dual_side';
  return { ...saved, schedule, enabledStrategies: legacyDefaultStrategies ? [...DEFAULT_MONITORING_SETTINGS.enabledStrategies] : saved.enabledStrategies };
}

export function istParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

export function dueMonitoringJob(now: Date, settings: MonitoringSettings) {
  const local = istParts(now);
  if (!settings.enabled || !isSnipperTradingDate(local.date)) return null;
  for (const [job, defaultTime] of DEFAULT_MONITORING_SCHEDULE) {
    if ((settings.schedule[job] ?? defaultTime) === local.time) return { job, key: `${local.date}:${job}:${local.time}`, date: local.date };
  }
  return null;
}

/** Return the first due job that is not known to have been claimed. The caller
 * supplies durable completed/claimed keys so missed non-entry work can recover
 * after restart without replaying stale signal alerts. */
export function nextDueMonitoringJob(now: Date, settings: MonitoringSettings, claimedKeys: ReadonlySet<string> = new Set()) {
  const local = istParts(now);
  if (!settings.enabled || !isSnipperTradingDate(local.date)) return null;
  for (const [job, defaultTime] of DEFAULT_MONITORING_SCHEDULE) {
    const time = settings.schedule[job] ?? defaultTime;
    if (time <= local.time) {
      const key = `${local.date}:${job}:${time}`;
      if (!claimedKeys.has(key)) return { job, key, date: local.date, time };
    }
  }
  return null;
}

export function nextMonitoringJob(now: Date, settings: MonitoringSettings) {
  if (!settings.enabled) return null;
  for (let offset = 0; offset < 15; offset++) {
    const date = new Date(now.getTime() + offset * 86_400_000);
    const local = istParts(date);
    if (!isSnipperTradingDate(local.date)) continue;
    for (const [job, defaultTime] of DEFAULT_MONITORING_SCHEDULE) {
      const time = settings.schedule[job] ?? defaultTime;
      const epoch = Date.parse(`${local.date}T${time}:00+05:30`);
      if (epoch > now.getTime()) return { job, time, date: local.date, at: new Date(epoch).toISOString() };
    }
  }
  return null;
}

export function monitoringEventId(input: { strategyId: string; strategyVersion: string; contract: string; candleTime: number; kind: string }) {
  return createHash('sha256').update([input.strategyId, input.strategyVersion, input.contract, input.candleTime, input.kind].join('|')).digest('hex');
}

export async function sendTelegramMessage(text: string, env: NodeJS.ProcessEnv = process.env): Promise<{ ok: boolean; status: number; retryAfterSeconds?: number; error?: string }> {
  if (env.TELEGRAM_ENABLED !== 'true') return { ok: false, status: 0, error: 'Telegram is disabled.' };
  const token = env.TELEGRAM_BOT_TOKEN?.trim(); const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return { ok: false, status: 0, error: 'Telegram credentials are not configured.' };
  if (!/^-?\d{1,20}$/.test(chatId)) return { ok: false, status: 0, error: 'Configured Telegram chat ID must be a numeric chat identifier.' };
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true }), signal: AbortSignal.timeout(8000) });
    const body = await response.json().catch(() => ({})) as { parameters?: { retry_after?: number }; description?: string };
    return { ok: response.ok, status: response.status, retryAfterSeconds: body.parameters?.retry_after, ...(response.ok ? {} : { error: `Telegram request failed (${response.status}).` }) };
  } catch { return { ok: false, status: 0, error: 'Telegram transport is unavailable.' }; }
}

export function makeDailyObservationReport(input: { date: string; source: string; complete: boolean; missingCandles: number | null; confirmed: number; provisional: number; interruptions: number; safety: { mode: string; armed: boolean; killSwitch: boolean } }) {
  return { version: 1, generatedAt: new Date().toISOString(), sessionDate: input.date, market: { status: isSnipperTradingDate(input.date) ? 'TRADING_DAY' : 'CLOSED', source: input.source, complete: input.complete, missingCandles: input.missingCandles, interruptions: input.interruptions }, strategies: { observedConfirmedOpportunities: input.confirmed, provisionalOpportunities: input.provisional }, hypotheticalPerformance: null, actualPaperFills: null, liveTrades: null, safety: { ...input.safety, monitoringOnly: true }, note: 'Observation report; no execution or profitability is implied.' };
}

export function buildDailyObservationReport(input: {
  date: string;
  events: Array<Record<string, unknown>>;
  source: string;
  complete: boolean;
  missingCandles: number | null;
  safety: { mode: string; armed: boolean; killSwitch: boolean };
  outcomesByEvent?: Map<string, Record<string, unknown>>;
  marketDataStats?: Record<string, unknown>;
  runtimeStats?: Record<string, unknown>;
  generatedAt?: string;
}) {
  const events = input.events;
  const count = (predicate: (event: Record<string, unknown>) => boolean) => events.filter(predicate).length;
  const confirmed = count((event) => event.category === 'CONFIRMED');
  const provisional = count((event) => event.category === 'PROVISIONAL');
  const invalidated = count((event) => event.category === 'INVALIDATED');
  const signalEvents = events.filter((event) => event.strategyId === 'sniper_dual_side');
  const delays = signalEvents.map((event) => Number((event.payload as Record<string, unknown> | undefined)?.confirmationDelaySeconds)).filter((value) => Number.isFinite(value) && value >= 0);
  const typeCount = (type: string) => count((event) => event.type === type || (event.payload as Record<string, unknown> | undefined)?.type === type);
  const targetTouches = typeCount('TARGET_1_HIT') + typeCount('TARGET_2_HIT');
  const stopTouches = typeCount('STOP_LOSS_HIT');
  const connectionFailures = count((event) => event.category === 'CONNECTION_FAILURE');
  const outcomes = signalEvents.map((event) => input.outcomesByEvent?.get(String(event.eventId))).filter((outcome): outcome is Record<string, unknown> => Boolean(outcome));
  const finiteMean = (key: 'mfePoints' | 'maePoints') => {
    const values = outcomes.map((item) => Number(item[key])).filter(Number.isFinite);
    return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : null;
  };
  const categories = events.reduce<Record<string, number>>((total, event) => {
    const key = String(event.type ?? event.category ?? 'OTHER');
    total[key] = (total[key] ?? 0) + 1;
    return total;
  }, {});
  return {
    version: 2,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    sessionDate: input.date,
    market: { status: isSnipperTradingDate(input.date) ? 'TRADING_DAY' : 'CLOSED', source: input.source, complete: input.complete, missingCandles: input.missingCandles, interruptions: connectionFailures, dataStats: input.marketDataStats ?? null },
    strategies: {
      observedProvisionalOpportunities: provisional,
      observedConfirmedOpportunities: confirmed,
      invalidatedOpportunities: invalidated,
      ceSignals: count((event) => (event.payload as Record<string, unknown> | undefined)?.optionType === 'CE'),
      peSignals: count((event) => (event.payload as Record<string, unknown> | undefined)?.optionType === 'PE'),
      categories,
      meanConfirmationDelaySeconds: delays.length ? Number((delays.reduce((sum, value) => sum + value, 0) / delays.length).toFixed(1)) : null,
    },
    outcomes: { observedTargetTouches: Math.max(targetTouches, outcomes.filter((item) => String(item.status).startsWith('TARGET')).length), observedStopTouches: Math.max(stopTouches, outcomes.filter((item) => item.status === 'STOP_OBSERVED').length), unresolved: Math.max(0, confirmed - outcomes.filter((item) => ['TARGET_1_OBSERVED', 'TARGET_2_OBSERVED', 'STOP_OBSERVED', 'AMBIGUOUS_INTRABAR'].includes(String(item.status))).length), ambiguousIntrabar: Math.max(typeCount('AMBIGUOUS_OUTCOME'), outcomes.filter((item) => item.status === 'AMBIGUOUS_INTRABAR').length), mfePoints: finiteMean('mfePoints'), maePoints: finiteMean('maePoints'), dataSufficient: outcomes.length > 0 },
    hypotheticalPerformance: null,
    actualPaperFills: null,
    liveTrades: null,
    connectionFailures,
    system: { monitoringOnly: true, runtime: input.runtimeStats ?? null, dataFreshness: input.marketDataStats ?? null },
    eventCount: events.length,
    safety: { ...input.safety, monitoringOnly: true },
    note: 'Observed strategy events only. Outcomes and hypothetical P&L are null where validated post-signal market observations are unavailable. No order or fill was created.',
  };
}

export function observationReportExports(report: Record<string, unknown>, events: Array<Record<string, unknown>>) {
  const csvCell = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const rows = [
    ['event_time', 'detected_at', 'strategy_id', 'category', 'type', 'option_type', 'data_source', 'confirmation_delay_seconds'],
    ...events.map((event) => {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      return [event.eventTime, event.detectedAt, event.strategyId, event.category, payload.type, payload.optionType, event.source, payload.confirmationDelaySeconds];
    }),
  ];
  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
  const json = JSON.stringify(report, null, 2);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>NiftyDesk observation report</title></head><body><h1>NiftyDesk observation report</h1><p>Observation only. No orders or fills were created.</p><pre>${json.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</pre></body></html>`;
  return { json, csv, html };
}
