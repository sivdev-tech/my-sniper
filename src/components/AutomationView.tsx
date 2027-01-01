import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Check, CircleHelp, Clock3, Copy, Download, FileText, Link2, RefreshCw, ShieldCheck, Square, Play } from 'lucide-react';
import { ALGO_STRATEGY_CATALOG } from '../types/algo';

type AutomationStatus = Record<string, unknown> & {
  enabled?: boolean;
  snipperForecastTelegramEnabled?: boolean;
  scheduler?: string;
  nextScheduledTask?: { job?: string; date?: string; time?: string; at?: string } | null;
  schedule?: Record<string, string>;
  enabledStrategies?: string[];
  notificationCategories?: string[];
  notificationHistory?: Array<Record<string, unknown>>;
  reportHistory?: Array<{ sessionDate: string; createdAt: string }>;
  latestSignals?: Array<Record<string, unknown>>;
  dataHealth?: DataHealth | null;
  brokerSession?: { status?: string; verified?: boolean; checkedAt?: string; message?: string } | null;
  strategyCounters?: { candidates?: number; confirmed?: number; rejected?: number; invalidated?: number; completedOutcomes?: number; unresolvedOutcomes?: number };
};

type DataHealthInstrument = {
  instrumentKey?: string | null;
  optionType?: string;
  collected?: number | null;
  missing?: number[] | null;
  completenessPercentage?: number | null;
  status?: string;
};

type DataHealth = {
  sessionDate?: string;
  expectedCompletedCandles?: number;
  collected?: { spot?: number | null; ce?: number | null; pe?: number | null };
  instruments?: { spot?: DataHealthInstrument; ce?: DataHealthInstrument; pe?: DataHealthInstrument };
  synchronizedCandles?: number | null;
  synchronizationPercentage?: number | null;
  lastSuccessfulRecovery?: string | null;
  monitoredInstruments?: { symbol?: string; expiry?: string; strike?: number; spot?: { key?: string }; ce?: { key?: string }; pe?: { key?: string } } | null;
  workerHeartbeat?: { status?: string; at?: string | null; ageSeconds?: number | null } | null;
  brokerStatus?: string;
  recovery?: { jobId?: string; status?: string; updatedAt?: string; errors?: string[] } | null;
  latestSnipperPreparation?: Record<string, unknown> | null;
  recentRecoveryErrors?: Array<Record<string, unknown>>;
};

type UpstoxConnection = {
  hasApiKey?: boolean;
  hasApiSecret?: boolean;
  hasRedirectUri?: boolean;
  hasAccessToken?: boolean;
  redirectUriHint?: string;
  state?: 'connected' | 'expired' | 'disconnected' | 'error';
  connected?: boolean;
  canConnect?: boolean;
  accountMask?: string;
  message?: string;
};

const NOTIFICATION_CATEGORIES = [
  ['CONFIRMED_SIGNAL', 'Confirmed CE/PE signals'], ['PROVISIONAL_SIGNAL', 'Provisional warnings'],
  ['AUTHENTICATION_FAILURE', 'Upstox authentication failures'], ['CONNECTION_FAILURE', 'Market data interruptions'],
  ['CONNECTION_RESTORED', 'Market data restored'], ['DAILY_REPORT', 'Daily report summary'],
] as const;

async function requestJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(9000) });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(String(body.error ?? `Request failed (HTTP ${response.status}).`));
  return body;
}

function statusTone(ok: boolean | undefined, warning = false) {
  return ok
    ? 'border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)]/50 text-[var(--nd-accent)]'
    : warning
    ? 'border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)]/55 text-[var(--nd-amber)]'
    : 'border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)]/55 text-[var(--nd-danger)]';
}

function ConnectionRequirement({ label, ready, fallback = false }: { label: string; ready: boolean; fallback?: boolean }) {
  return <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-3 py-1.5 text-xs"><span className="text-[var(--nd-muted)]">{label}</span><b className={ready || fallback ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'}>{ready ? 'Configured' : fallback ? 'Local fallback' : 'Missing'}</b></div>;
}

export function AutomationView() {
  const [status, setStatus] = useState<AutomationStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [scheduleDraft, setScheduleDraft] = useState<Record<string, string>>({});
  const [upstox, setUpstox] = useState<UpstoxConnection | null>(null);
  const [latestSnipperForecast, setLatestSnipperForecast] = useState<Record<string, unknown> | null>(null);
  const [redirectCopied, setRedirectCopied] = useState(false);

  const refresh = useCallback(async () => {
    setBusy('refresh'); setError('');
    try {
      const next = await requestJson('/api/automation/status') as AutomationStatus;
      try { next.dataHealth = await requestJson('/api/automation/data-health') as unknown as DataHealth; } catch { next.dataHealth = null; }
      try {
        const snipperRes = await requestJson('/api/snipper/records');
        const records = Array.isArray(snipperRes.records) ? (snipperRes.records as Array<Record<string, unknown>>) : [];
        const niftyRecords = records
          .filter((r) => String(r.symbol ?? 'NIFTY50') === 'NIFTY50')
          .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
        setLatestSnipperForecast(niftyRecords[0] ?? null);
      } catch {
        setLatestSnipperForecast(null);
      }
      setStatus(next); setScheduleDraft(next.schedule ?? {});
      try {
        const [connection, verification] = await Promise.all([
          requestJson('/api/upstox/status'),
          requestJson('/api/upstox/verify?force=1'),
        ]);
        setUpstox({ ...connection, ...verification } as UpstoxConnection);
      } catch { /* Upstox status may require login on hosted deployments. */ }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Automation status request failed.';
      if (message.includes('authenticated local worker')) {
        const [upx, snip] = await Promise.all([
          requestJson('/api/upstox/status').catch(() => null),
          requestJson('/api/snipper/automation').catch(() => null),
        ]);
        const telegramConfigured = snip?.telegramConfigured === true;
        const brokerConfigured = upx?.hasApiKey === true && upx?.hasAccessToken === true;
        setStatus({
          vercelUnavailable: true, enabled: false, scheduler: 'unavailable', storage: 'unavailable',
          brokerConfigured,
          brokerStatus: brokerConfigured ? 'configured on Vercel (token set)' : 'not configured',
          telegramConfigured,
          telegramCredentialsConfigured: telegramConfigured,
          telegramTransportEnabled: telegramConfigured,
          telegramEnabled: telegramConfigured,
          telegramConnectionStatus: telegramConfigured ? 'CONFIGURED_NOT_VERIFIED' : 'NOT_CONFIGURED_OR_DISABLED',
        } as AutomationStatus);
        if (upx) setUpstox({
          ...(upx as UpstoxConnection),
          state: brokerConfigured ? 'disconnected' : 'error',
          connected: false,
          canConnect: false,
          message: brokerConfigured
            ? 'Upstox credentials and access token are configured on Vercel. Live session verification/refresh runs on the authenticated local worker.'
            : 'Upstox is not fully configured on this deployment.',
        } as UpstoxConnection);
      } else {
        setError(message);
      }
    } finally { setLoading(false); setBusy(''); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('upstox');
    if (result !== 'connected' && result !== 'error') return;
    setNotice(result === 'connected' ? 'Upstox returned from authorization. Verifying the server-side session now.' : 'Upstox connection failed. Review the message below and retry after correcting the setup.');
    if (result === 'error') setError(params.get('reason') ?? 'Upstox authorization failed. Check the exact redirect URI and server credentials.');
    const url = new URL(window.location.href);
    url.searchParams.delete('upstox'); url.searchParams.delete('reason');
    window.history.replaceState({ tab: 'automation' }, '', `${url.pathname}${url.search}#automation`);
  }, [refresh]);

  const act = async (name: string, endpoint: string, method = 'POST', body?: Record<string, unknown>) => {
    setBusy(name); setError(''); setNotice('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (name === 'telegram-test') headers['Idempotency-Key'] = `ui-${crypto.randomUUID()}`;
      const result = await requestJson(`/api/automation/${endpoint}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
      setNotice(name === 'telegram-test' ? `Telegram test recorded: ${String(result.deliveryStatus ?? (result.ok ? 'DELIVERED' : 'PENDING'))}.` : `${name.replaceAll('-', ' ')} completed.`);
      const next = await requestJson('/api/automation/status') as AutomationStatus;
      setStatus(next); setScheduleDraft(next.schedule ?? {});
    } catch (reason) { setError(reason instanceof Error ? reason.message : `${name} failed.`); }
    finally { setBusy(''); }
  };

  const saveSettings = async (patch: Record<string, unknown>) => {
    setBusy('settings'); setError(''); setNotice('');
    try {
      await requestJson('/api/automation/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const next = await requestJson('/api/automation/status') as AutomationStatus;
      setStatus(next); setScheduleDraft(next.schedule ?? {}); setNotice('Automation settings saved. Trading execution was not changed.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Settings could not be saved.'); }
    finally { setBusy(''); }
  };

  const download = async (format: 'json' | 'csv' | 'html', reportDate?: string) => {
    const date = reportDate ?? (typeof status?.latestReport === 'string' ? status.latestReport : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
    setBusy(`download-${format}`); setError('');
    try {
      const response = await fetch(`/api/automation/report/${date}?format=${format}`, { cache: 'no-store', signal: AbortSignal.timeout(9000) });
      if (!response.ok) { const body = await response.json().catch(() => ({})) as Record<string, unknown>; throw new Error(String(body.error ?? `Report download failed (HTTP ${response.status}).`)); }
      const blob = await response.blob(); const objectUrl = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = objectUrl; link.download = `quantaxis-observation-${date}.${format}`; link.click(); URL.revokeObjectURL(objectUrl);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Report download failed.'); }
    finally { setBusy(''); }
  };

  const strategies = useMemo(() => Object.entries(ALGO_STRATEGY_CATALOG).map(([id, definition]) => ({ id, name: definition.shortName ?? id })), []);
  const enabledStrategies = status?.enabledStrategies ?? [];
  const categories = status?.notificationCategories ?? [];
  const schedule = status?.schedule ?? scheduleDraft;
  const isVercelUnavailable = status?.vercelUnavailable === true;
  const telegramConfigured = status?.telegramCredentialsConfigured === true && status?.telegramTransportEnabled === true;
  const upstoxConnected = upstox?.state === 'connected' && upstox.connected === true;
  const upstoxRedirect = upstox?.redirectUriHint ?? `${window.location.origin}/api/upstox/callback`;
  const copyUpstoxRedirect = async () => {
    try { await navigator.clipboard.writeText(upstoxRedirect); setRedirectCopied(true); window.setTimeout(() => setRedirectCopied(false), 1600); }
    catch { setError('Clipboard access was blocked. Copy the displayed redirect URI manually.'); }
  };

  const recoverMissing = async () => {
    setBusy('recover-missing'); setError(''); setNotice('');
    try {
      const result = await requestJson('/api/automation/recover-missing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      setNotice(`Recovery ${String(result.status ?? 'PENDING').toLowerCase()}. The health panel will update as persisted candles arrive.`);
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Recovery could not be started.'); }
    finally { setBusy(''); }
  };

  const upstoxConfigured = upstox?.hasApiKey === true && (upstox?.hasAccessToken === true || upstoxConnected);
  const authoritativeBrokerStatus = String(status?.brokerSession?.status ?? status?.brokerStatus ?? 'unknown');
  const upstoxLabel = upstoxConnected || authoritativeBrokerStatus === 'AUTHENTICATED' ? 'CONNECTED (verified)' : upstoxConfigured ? authoritativeBrokerStatus : String(status?.brokerStatus ?? 'not configured');
  const connectionCards = [
    { label: 'Upstox', value: upstoxLabel, ok: upstoxConnected || authoritativeBrokerStatus === 'AUTHENTICATED', hint: upstoxConnected || authoritativeBrokerStatus === 'AUTHENTICATED' ? `Read-only session verified${upstox?.accountMask ? ` · ${upstox.accountMask}` : ''}` : String(status?.brokerSession?.message ?? 'Read-only authentication for broker market observations') },
    { label: 'Telegram', value: telegramConfigured ? String(status?.telegramConnectionStatus ?? 'configured; not verified') : status?.telegramCredentialsConfigured ? 'Credentials set; transport disabled' : 'Not configured', ok: status?.telegramConnectionStatus === 'VERIFIED_BY_DELIVERY', hint: `Alerts ${status?.telegramEnabled ? 'enabled' : 'disabled'} · last ${String((status?.lastTelegramDelivery as Record<string, unknown> | null)?.status ?? 'no delivery')}` },
    { label: 'Local worker', value: String(status?.scheduler ?? 'unavailable'), ok: status?.schedulerRunning === true, hint: `Heartbeat ${String(status?.workerHeartbeatAt ?? 'not available')}` },
    { label: 'SQLite', value: String(status?.storage ?? 'unavailable'), ok: status?.storage === 'sqlite', hint: 'Local persistent automation state' },
    { label: 'Monitoring', value: status?.enabled ? 'ON' : 'OFF', ok: status?.enabled === true, warning: status?.enabled !== true, hint: 'Observation-only process setting' },
    { label: 'Trading safety', value: `${String(status?.tradingMode ?? 'unknown').toUpperCase()} · ${status?.armed === false ? 'disarmed' : 'verify'} · ${status?.killSwitch === true ? 'kill switch active' : 'verify'}`, ok: status?.armed === false && status?.killSwitch === true && status?.liveTradingEnabled === false, hint: 'Monitoring cannot arm trading or create orders' },
  ];
  const health = status?.dataHealth;
  const healthCards = [
    ['Spot', health?.instruments?.spot], ['CE', health?.instruments?.ce], ['PE', health?.instruments?.pe],
  ] as const;
  const formatHealthPercent = (value: number | null | undefined) => value == null ? 'Unavailable' : `${value}%`;
  const formatHealthCount = (item: DataHealthInstrument | undefined) => item?.collected == null ? 'Unavailable' : `${item.collected}/${health?.expectedCompletedCandles ?? '—'}`;

  return <main className="mx-auto w-full max-w-[1440px] space-y-3 nd-reveal" aria-label="Automation Center">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-2.5">
      <div><p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--nd-accent)]">Local operations</p><h1 className="mt-0.5 text-xl font-semibold tracking-tight text-[var(--nd-ink)]">Automation Center</h1><p className="mt-0.5 text-xs text-[var(--nd-muted)]">Observation, notifications and daily reports. This page never enables paper or live orders.</p></div>
      <button type="button" onClick={() => void refresh()} disabled={Boolean(busy)} className="nd-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"><RefreshCw size={14} className={busy === 'refresh' ? 'animate-spin' : ''}/>Refresh Status</button>
    </header>

    {isVercelUnavailable && <div className="rounded-lg border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] px-3.5 py-2.5 text-xs text-[var(--nd-amber)]">Continuous monitoring is unavailable on Vercel. Start the authenticated local Node worker to use this page.</div>}
    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--nd-danger)]"><span>{error}</span><button type="button" onClick={() => void refresh()} className="nd-btn-secondary rounded-md px-2.5 py-1 font-semibold cursor-pointer">Retry status</button></div>}
    {notice && <div role="status" className="rounded-lg border border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)] px-3.5 py-2.5 text-xs text-[var(--nd-accent)]">{notice}</div>}
    {loading && !status ? <div className="nd-panel rounded-xl p-6 text-center text-xs text-[var(--nd-muted)]">Loading local automation status…</div> : <>
      <section className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3" aria-label="Connection status">
        {connectionCards.map((card) => <article key={card.label} className={`nd-card-interactive min-w-0 rounded-xl p-3 ${statusTone(card.ok, card.warning)}`}>
          <div className="flex items-center justify-between gap-2"><h2 className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">{card.label}</h2>{card.ok ? <Check size={14}/> : <CircleHelp size={14}/>}</div>
          <p className="mt-1.5 break-words text-sm font-bold text-[var(--nd-ink)]">{card.value}</p><p className="mt-0.5 break-words text-[11px] text-[var(--nd-muted)]">{card.hint}</p>
        </article>)}
      </section>

      <section aria-label="Data health" className="nd-panel overflow-hidden rounded-xl p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--nd-accent)]">Market data integrity</p><h2 className="mt-0.5 text-base font-semibold text-[var(--nd-ink)]">Data Health</h2><p className="mt-0.5 text-xs text-[var(--nd-muted)]">Persisted five-minute candles only. No estimates are shown.</p></div>
          <button type="button" onClick={() => void recoverMissing()} disabled={Boolean(busy) || isVercelUnavailable || health?.recovery?.status === 'RUNNING'} className="nd-btn-primary rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed disabled:opacity-50">{health?.recovery?.status === 'RUNNING' || busy === 'recover-missing' ? 'Recovering…' : 'Recover Missing Data'}</button>
        </div>
        {!health ? <div className="mt-3 rounded-lg border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] p-3 text-xs text-[var(--nd-amber)]">Data health is unavailable until the authenticated local worker and SQLite store are available.</div> : <>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {healthCards.map(([label, item]) => {
              const totalSlots = Math.max(75, Number(health.expectedCompletedCandles ?? 75));
              const expected = Number(health.expectedCompletedCandles ?? 0);
              const missingSet = new Set((item?.missing ?? []).map(Number));
              const unavailable = item?.status === 'unavailable' || item?.collected == null;
              return (
                <article key={label} className="nd-panel rounded-lg p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[var(--nd-ink)]">{label}</h3>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${item?.status === 'complete' ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : item?.status === 'unavailable' ? 'bg-[var(--nd-surface-muted)] text-[var(--nd-muted)]' : 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'}`}>
                      {item?.status === 'complete' ? 'Complete' : item?.status === 'unavailable' ? 'Unavailable' : 'Missing gaps'}
                    </span>
                  </div>
                  <p className="mt-2 text-xl font-bold font-mono tabular-nums text-[var(--nd-ink)]">{formatHealthPercent(item?.completenessPercentage)}</p>
                  <p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">{formatHealthCount(item)} candles collected</p>
                  {/* Visual 75-Candle Completeness Matrix (persisted slots only) */}
                  <div className="mt-2.5 grid grid-cols-[repeat(15,minmax(0,1fr))] gap-[2px]" aria-label={`${label} 75-candle completeness matrix`} title={`${label}: green = persisted, red = missing slot, gray = future/unavailable`}>
                    {Array.from({ length: Math.min(totalSlots, 75) }, (_, idx) => {
                      const slot = idx + 1;
                      const isFuture = expected > 0 && slot > expected;
                      const isMissing = !unavailable && !isFuture && missingSet.has(slot);
                      const bg = unavailable || isFuture
                        ? 'bg-[var(--qa-border)]'
                        : isMissing
                        ? 'bg-[var(--qa-bear)]'
                        : 'bg-[var(--qa-bull)]';
                      return <span key={slot} className={`h-2 rounded-[2px] ${bg}`} title={`5m slot #${slot}${isMissing ? ' (missing)' : isFuture ? ' (not yet elapsed)' : unavailable ? ' (unavailable)' : ' (persisted)'}`} />;
                    })}
                  </div>
                  <p className="mt-1.5 text-[10.5px] text-[var(--nd-muted)] flex items-center justify-between gap-2">
                    <span className={item?.missing?.length ? 'text-[var(--qa-bear)] font-medium' : ''}>
                      {item?.missing?.length ? `${item.missing.length} missing slot${item.missing.length === 1 ? '' : 's'}` : item?.status === 'unavailable' ? 'Mapping unavailable' : 'All slots present'}
                    </span>
                    <span className="font-mono text-[9.5px]">{Math.min(totalSlots, 75)}×5m</span>
                  </p>
                </article>
              );
            })}
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-2.5 lg:grid-cols-3"><div className="nd-panel rounded-lg p-3"><p className="text-[11px] font-semibold text-[var(--nd-muted)]">Synchronization</p><p className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--nd-ink)]">{formatHealthPercent(health.synchronizationPercentage)}</p><p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">{health.synchronizedCandles == null ? 'Unavailable' : `${health.synchronizedCandles}/${health.expectedCompletedCandles ?? '—'} candles aligned across all three instruments`}</p></div><div className="nd-panel rounded-lg p-3"><p className="text-[11px] font-semibold text-[var(--nd-muted)]">Worker heartbeat</p><p className="mt-1 text-xs font-semibold text-[var(--nd-ink)]">{String(health.workerHeartbeat?.status ?? 'Unavailable')}</p><p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">{health.workerHeartbeat?.ageSeconds == null ? 'Age unavailable' : `${health.workerHeartbeat.ageSeconds}s ago`} · {health.workerHeartbeat?.at ?? 'No persisted heartbeat'}</p></div><div className="nd-panel rounded-lg p-3"><p className="text-[11px] font-semibold text-[var(--nd-muted)]">Recovery</p><p className="mt-1 text-xs font-semibold text-[var(--nd-ink)]">{String(health.recovery?.status ?? 'No recovery run')}</p><p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">Last success {health.lastSuccessfulRecovery ?? 'unavailable'}</p></div></div>
          {(() => {
            const payload = health.latestSnipperPreparation?.payload as Record<string, unknown> | undefined;
            const prepRecord = Array.isArray(payload?.records)
              ? (payload.records as Array<Record<string, unknown>>).find((item) => item.symbol === 'NIFTY50') ?? (payload.records as Array<Record<string, unknown>>)[0]
              : payload;
            const prepDate = String(prepRecord?.sessionDate ?? prepRecord?.date ?? payload?.targetDate ?? '');
            const forecastDate = String(latestSnipperForecast?.date ?? '');
            const hasSessionMismatch = Boolean(prepDate && forecastDate && prepDate !== forecastDate);
            return (
              <div className="mt-2.5 grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                <div className="nd-panel rounded-lg p-3">
                  <p className="text-[11px] font-semibold text-[var(--nd-muted)]">Previous-session data completeness · {health.sessionDate ?? 'unknown session'}</p>
                  {health.monitoredInstruments ? (
                    <div className="mt-1.5 space-y-0.5 text-[11px] text-[var(--nd-body)]">
                      <p>{health.monitoredInstruments.symbol} · strike {health.monitoredInstruments.strike} · expiry {health.monitoredInstruments.expiry}</p>
                      <p className="break-all font-mono text-[10px]">Spot: {health.monitoredInstruments.spot?.key}</p>
                      <p className="break-all font-mono text-[10px]">CE: {health.monitoredInstruments.ce?.key}</p>
                      <p className="break-all font-mono text-[10px]">PE: {health.monitoredInstruments.pe?.key}</p>
                    </div>
                  ) : (
                    <p className="mt-1.5 text-[11px] text-[var(--nd-muted)]">No persisted monitored contract mapping for this session.</p>
                  )}
                </div>
                <div className="nd-panel rounded-lg p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold text-[var(--nd-muted)]">Session preparation vs. upcoming forecast</p>
                    {hasSessionMismatch && (
                      <span className="inline-flex items-center gap-1 rounded border border-[var(--qa-warn)]/40 bg-[var(--qa-warn-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--qa-warn)]">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        Date mismatch ({prepDate} vs {forecastDate})
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-md border border-[var(--qa-border)] bg-[var(--qa-bg-secondary)] p-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--qa-text-secondary)]">Prior-Session Prep</div>
                      {health.latestSnipperPreparation ? (
                        <div className="mt-1 space-y-0.5 text-[var(--nd-body)]">
                          <p>Session: <b className="font-mono text-[var(--nd-ink)]">{prepDate || 'unknown'}</b></p>
                          <p>FF: <b className="font-mono text-[var(--qa-flow)]">{String(prepRecord?.fundFlow ?? 'unavailable')}</b></p>
                          <p>SNIPPER: <b className="font-mono">{String(prepRecord?.premiumSnipper ?? prepRecord?.sniper ?? 'unavailable')}</b></p>
                        </div>
                      ) : (
                        <p className="mt-1 text-[var(--nd-muted)]">No prior preparation record.</p>
                      )}
                    </div>
                    <div className="rounded-md border border-[var(--qa-flow)]/35 bg-[var(--qa-flow-soft)] p-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--qa-flow)]">Upcoming Forecast</div>
                      {latestSnipperForecast ? (
                        <div className="mt-1 space-y-0.5 text-[var(--nd-body)]">
                          <p>Target: <b className="font-mono text-[var(--nd-ink)]">{forecastDate || 'unknown'}</b></p>
                          <p>FF: <b className="font-mono text-[var(--qa-flow)]">{String(latestSnipperForecast.fundFlow ?? 'unavailable')}</b></p>
                          <p>CE/PE: <b className="font-mono">{String(latestSnipperForecast.ce ?? '—')} / {String(latestSnipperForecast.pe ?? '—')}</b></p>
                        </div>
                      ) : (
                        <p className="mt-1 text-[var(--nd-muted)]">No upcoming forecast record loaded.</p>
                      )}
                    </div>
                  </div>
                  {hasSessionMismatch && (
                    <p className="text-[10.5px] text-[var(--qa-warn)] leading-relaxed">
                      Backend note: <code>data-health</code> returns the previous session’s preparation record ahead of the newer forecast event (<code>localStore.ts:650</code>). Both are shown side-by-side here so neither is hidden.
                    </p>
                  )}
                </div>
              </div>
            );
          })()}
          <div className="mt-2.5 nd-panel rounded-lg p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-xs font-semibold text-[var(--nd-ink)]">Fund Flow Opposite Sniper · observation counters</h3><p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">Observation events are separate from orders and fills.</p></div><span className="rounded bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] px-2 py-0.5 text-[10px] font-semibold text-[var(--nd-muted)]">No execution</span></div><div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{[['Candidates','candidates'],['Confirmed','confirmed'],['Rejected','rejected'],['Invalidated','invalidated'],['Completed','completedOutcomes'],['Unresolved','unresolvedOutcomes']].map(([label,key]) => <div key={key} className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-2.5 py-2"><p className="text-[10.5px] text-[var(--nd-muted)]">{label}</p><p className="mt-0.5 text-base font-bold font-mono tabular-nums text-[var(--nd-ink)]">{String(status?.strategyCounters?.[key as keyof NonNullable<AutomationStatus['strategyCounters']>] ?? 0)}</p></div>)}</div></div>
          {((health.recentRecoveryErrors ?? []).length > 0 || health.recovery?.status === 'FAILED') && <div className="mt-2.5 rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] p-2.5 text-xs text-[var(--nd-danger)]"><b>Recent recovery errors</b><div className="mt-1 space-y-1">{(health.recentRecoveryErrors ?? []).slice(0, 4).map((item, index) => <p key={index}>{String(item.category ?? 'RECOVERY_ERROR')} · {String(((item.payload as Record<string, unknown> | undefined)?.reason ?? (item.payload as Record<string, unknown> | undefined)?.message ?? 'Recovery error'))}</p>)}</div></div>}
        </>}
      </section>

      <section aria-label="Upstox connection" className="nd-panel rounded-xl p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><Link2 size={15} className={upstoxConnected ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'}/><h2 className="text-sm font-semibold text-[var(--nd-ink)]">Upstox connection</h2><span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${upstoxConnected ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'}`}>{String(upstox?.state ?? 'CHECKING').toUpperCase()}</span></div>
            <p className="mt-1 text-xs text-[var(--nd-muted)]">{upstox?.message ?? 'Checking server-side Upstox configuration and session…'}</p>
            {upstoxConnected && upstox.accountMask && <p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">Verified account {upstox.accountMask}. Broker credentials remain server-side.</p>}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button type="button" onClick={() => void refresh()} disabled={Boolean(busy) || isVercelUnavailable} className="nd-btn-secondary rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50">Verify connection</button>
            {upstox?.canConnect && !isVercelUnavailable && <a href="/api/upstox/connect" className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] px-3 py-1.5 text-xs font-semibold text-white transition-colors">{upstoxConnected ? 'Reconnect Upstox' : 'Connect Upstox'}</a>}
          </div>
        </div>
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <ConnectionRequirement label="API key" ready={upstox?.hasApiKey === true}/>
          <ConnectionRequirement label="API secret" ready={upstox?.hasApiSecret === true}/>
          <ConnectionRequirement label="Redirect URI override" ready={upstox?.hasRedirectUri === true} fallback={!upstox?.hasRedirectUri && Boolean(upstox?.redirectUriHint)}/>
          <ConnectionRequirement label="Access token" ready={upstox?.hasAccessToken === true}/>
        </div>
        {!upstox?.canConnect && !(upstox?.hasApiKey && upstox?.hasApiSecret) && <p className="mt-2.5 rounded-lg border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] p-2.5 text-xs leading-relaxed text-[var(--nd-amber)]">To connect, add <code>UPSTOX_API_KEY</code> and <code>UPSTOX_API_SECRET</code> to the local server’s <code>.env</code>, then restart QuantAxis. Never paste either value here or into the browser. Upstox creates the access token after authorization.</p>}
        {isVercelUnavailable && upstox?.hasApiKey && upstox?.hasApiSecret && <p className="mt-2.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-2.5 text-xs leading-relaxed text-[var(--nd-body)]">Upstox credentials/token are configured on Vercel. Live session verification, refresh, and continuous monitoring require the authenticated local Node worker.</p>}
        <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-2.5">
          <div className="min-w-0 flex-1"><p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">Register this exact redirect URI in the Upstox Developer Portal</p><p className="mt-0.5 break-all font-mono text-xs text-[var(--nd-ink)]">{upstoxRedirect}</p></div>
          <button type="button" onClick={() => void copyUpstoxRedirect()} className="nd-btn-secondary inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer"><Copy size={12}/>{redirectCopied ? 'Copied' : 'Copy URI'}</button>
        </div>
        <p className="mt-1.5 text-[10.5px] text-[var(--nd-muted)]">Read-only connection verification does not arm trading. PAPER remains disarmed and live orders remain disabled.</p>
      </section>

      <section className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
        <article className="nd-panel min-w-0 rounded-xl p-3.5">
          <div className="flex items-center gap-2"><Activity size={15} className="text-[var(--nd-accent)]"/><h2 className="text-sm font-semibold text-[var(--nd-ink)]">Monitoring settings</h2></div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex min-w-0 items-start gap-2.5 rounded-lg border border-[var(--nd-border)] p-2.5 cursor-pointer hover:bg-[var(--nd-surface-hover)] transition-colors"><input type="checkbox" checked={status?.enabled === true} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ enabled: e.target.checked })} className="mt-0.5 accent-[var(--nd-accent)]"/><span><b className="block text-xs text-[var(--nd-ink)]">Observation only</b><small className="text-[11px] text-[var(--nd-muted)]">Does not create orders, fills or execution intents.</small></span></label>
            <label className="flex min-w-0 items-start gap-2.5 rounded-lg border border-[var(--nd-border)] p-2.5 cursor-pointer hover:bg-[var(--nd-surface-hover)] transition-colors"><input type="checkbox" checked={status?.telegramEnabled === true} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ telegramEnabled: e.target.checked })} className="mt-0.5 accent-[var(--nd-accent)]"/><span><b className="block text-xs text-[var(--nd-ink)]">Telegram observation alerts</b><small className="text-[11px] text-[var(--nd-muted)]">Credentials and TELEGRAM_ENABLED are separate server-side requirements.</small></span></label>
            <label className="flex min-w-0 items-start gap-2.5 rounded-lg border border-[var(--nd-border)] p-2.5 cursor-pointer hover:bg-[var(--nd-surface-hover)] transition-colors"><input type="checkbox" checked={status?.dailyReportsEnabled !== false} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ dailyReportsEnabled: e.target.checked })} className="mt-0.5 accent-[var(--nd-accent)]"/><span><b className="block text-xs text-[var(--nd-ink)]">Daily report generation</b><small className="text-[11px] text-[var(--nd-muted)]">Reports contain observed outcomes, not account P&amp;L.</small></span></label>
            <label className="flex min-w-0 items-start gap-2.5 rounded-lg border border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)]/35 p-2.5 cursor-pointer hover:bg-[var(--nd-accent-soft)]/55 transition-colors"><input type="checkbox" checked={status?.snipperForecastTelegramEnabled !== false} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ snipperForecastTelegramEnabled: e.target.checked })} className="mt-0.5 accent-[var(--nd-accent)]"/><span><b className="block text-xs text-[var(--nd-ink)]">Tomorrow’s SNIPPER Telegram summary</b><small className="text-[11px] text-[var(--nd-muted)]">Separate from intraday monitoring. Runs after 20:05 IST; no orders are created.</small></span></label>
            <label className="flex min-w-0 items-start gap-2.5 rounded-lg border border-[var(--nd-border)] p-2.5 cursor-pointer hover:bg-[var(--nd-surface-hover)] transition-colors"><input type="checkbox" checked={status?.provisionalAlerts === true} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ provisionalAlerts: e.target.checked })} className="mt-0.5 accent-[var(--nd-accent)]"/><span><b className="block text-xs text-[var(--nd-ink)]">Provisional warnings</b><small className="text-[11px] text-[var(--nd-muted)]">Off by default; never treated as confirmed signals.</small></span></label>
          </div>
          <div className="mt-3"><h3 className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">Registered strategies</h3><div className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">{strategies.map((strategy) => { const supported = strategy.id === 'sniper_dual_side' || strategy.id === 'fundflow_opposite_premium_sniper'; const checked = enabledStrategies.includes(strategy.id); return <label key={strategy.id} className={`flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 ${supported ? 'border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)]/30' : 'border-[var(--nd-border)] bg-[var(--nd-surface-muted)]'}`}><input type="checkbox" checked={checked} disabled={!supported || Boolean(busy) || isVercelUnavailable} onChange={(e) => { const next = e.target.checked ? [...enabledStrategies, strategy.id] : enabledStrategies.filter((id) => id !== strategy.id); void saveSettings({ enabledStrategies: next }); }} className="accent-[var(--nd-accent)]"/><span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--nd-ink)]">{strategy.name}</span><span className="text-[10px] text-[var(--nd-muted)]">{supported ? 'monitoring wired' : 'not wired'}</span></label>; })}</div></div>
          <div className="mt-3"><h3 className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">Notification categories</h3><div className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">{NOTIFICATION_CATEGORIES.map(([value, label]) => <label key={value} className="flex items-center gap-2 text-xs text-[var(--nd-body)]"><input type="checkbox" checked={categories.includes(value)} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => { const next = e.target.checked ? [...categories, value] : categories.filter((item) => item !== value); void saveSettings({ notificationCategories: next }); }} className="accent-[var(--nd-accent)]"/>{label}</label>)}</div></div>
        </article>

        <article className="nd-panel min-w-0 rounded-xl p-3.5">
          <div className="flex items-center gap-2"><Clock3 size={15} className="text-[var(--nd-accent)]"/><h2 className="text-sm font-semibold text-[var(--nd-ink)]">Daily scheduler · IST</h2></div>
          <p className="mt-1 text-[11px] text-[var(--nd-muted)]">Regular NSE session only. Weekends, verified holidays and unverified special sessions are skipped. The independent tomorrow’s SNIPPER preparation job runs at 20:05 IST.</p>
          <div className="mt-2.5 max-h-60 space-y-1.5 overflow-y-auto">{Object.entries(schedule).map(([job, time]) => <label key={job} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-2.5 py-1.5"><span className="min-w-0 truncate text-xs font-medium text-[var(--nd-body)]">{job.replaceAll('_', ' ')}</span><input type="time" value={time} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => setScheduleDraft((prev) => ({ ...prev, [job]: e.target.value }))} className="nd-input rounded px-1.5 py-0.5 text-xs font-mono"/></label>)}</div>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable} onClick={() => void saveSettings({ schedule: scheduleDraft })} className="nd-btn-secondary mt-2.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50">Save schedule</button>
          <div className="mt-3 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-2.5 text-[11px] text-[var(--nd-body)]"><p><b className="text-[var(--nd-ink)]">Next:</b> {status?.nextScheduledTask ? `${String(status.nextScheduledTask.job)} · ${String(status.nextScheduledTask.date)} ${String(status.nextScheduledTask.time)} IST` : 'No task scheduled while monitoring is off.'}</p><p className="mt-1"><b className="text-[var(--nd-ink)]">Last completed:</b> {String(status?.lastCompletedTask ?? 'none')}</p><p className="mt-1"><b className="text-[var(--nd-ink)]">Worker heartbeat:</b> {String(status?.workerHeartbeatAt ?? 'unavailable')}</p></div>
        </article>
      </section>

      <section className="nd-panel rounded-xl p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-semibold text-[var(--nd-ink)]">Actions and daily report</h2><p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">Telegram Test uses the persistent outbox and is independent of market hours or Upstox.</p></div><div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable || status?.enabled === true} onClick={() => void act('start', 'start')} className="nd-btn-primary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"><Play size={12}/>Start Monitoring</button>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable || status?.enabled !== true} onClick={() => void act('stop', 'stop')} className="nd-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"><Square size={12}/>Stop Monitoring</button>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable} onClick={() => void act('health-check', 'health-check')} className="nd-btn-secondary rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50">Health Check</button>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable || !telegramConfigured} onClick={() => void act('telegram-test', 'telegram-test')} className="nd-btn-secondary rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50">{busy === 'telegram-test' ? 'Sending test…' : 'Telegram Test'}</button>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable} onClick={() => void act('report', 'report')} className="nd-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"><FileText size={12}/>Generate Report</button>
          {(['json', 'csv', 'html'] as const).map((format) => <button key={format} type="button" disabled={Boolean(busy) || isVercelUnavailable || !status?.latestReport} onClick={() => void download(format)} className="nd-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"><Download size={12}/>{format.toUpperCase()}</button>)}
        </div></div>
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="min-w-0"><h3 className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">Latest Sniper observations</h3>{(status?.latestSignals ?? []).filter((item) => item.strategyId === 'sniper_dual_side').length === 0 ? <p className="mt-1.5 rounded-lg bg-[var(--nd-surface-muted)] p-2.5 text-xs text-[var(--nd-muted)]">No persisted Sniper observations.</p> : <div className="mt-1.5 space-y-1.5">{(status?.latestSignals ?? []).filter((item) => item.strategyId === 'sniper_dual_side').slice(0, 8).map((item) => <div key={String(item.eventId)} className="flex flex-wrap justify-between gap-2 rounded-lg border border-[var(--nd-border)] p-2.5 text-xs"><span className="font-semibold text-[var(--nd-ink)]">{String(item.category)} · {String(((item.payload as Record<string, unknown> | undefined)?.optionType ?? 'system'))}</span><span className="font-mono text-[var(--nd-muted)]">{new Date(Number(item.eventTime) * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</span></div>)}</div>}</div>
          <div className="min-w-0"><h3 className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">Notification delivery history</h3>{(status?.notificationHistory ?? []).length === 0 ? <p className="mt-1.5 rounded-lg bg-[var(--nd-surface-muted)] p-2.5 text-xs text-[var(--nd-muted)]">No notification deliveries.</p> : <div className="mt-1.5 space-y-1.5">{(status?.notificationHistory ?? []).slice(0, 8).map((item) => <div key={String(item.event_id)} className="flex flex-wrap justify-between gap-2 rounded-lg border border-[var(--nd-border)] p-2.5 text-xs"><span className="font-semibold text-[var(--nd-ink)]">{String(item.category)} · {String(item.status)}</span><span className="font-mono text-[var(--nd-muted)]">Attempts {String(item.attempts)} · {String(item.last_attempt_at ?? item.updated_at)}</span></div>)}</div>}</div>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="min-w-0"><h3 className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">Daily report history</h3>{(status?.reportHistory ?? []).length === 0 ? <p className="mt-1.5 rounded-lg bg-[var(--nd-surface-muted)] p-2.5 text-xs text-[var(--nd-muted)]">No persisted daily reports.</p> : <div className="mt-1.5 space-y-1.5">{(status?.reportHistory ?? []).slice(0, 8).map((report) => <div key={report.sessionDate} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--nd-border)] p-2.5 text-xs"><span className="font-semibold font-mono text-[var(--nd-ink)]">{report.sessionDate} · {report.createdAt}</span><div className="flex gap-1">{(['json', 'csv', 'html'] as const).map((format) => <button key={format} type="button" disabled={Boolean(busy)} onClick={() => void download(format, report.sessionDate)} className="nd-btn-secondary rounded px-2 py-0.5 font-semibold cursor-pointer disabled:opacity-50">{format.toUpperCase()}</button>)}</div></div>)}</div>}</div>
          <div className="min-w-0"><h3 className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">Recent worker errors</h3>{((status?.recentErrors as Array<Record<string, unknown>> | undefined) ?? []).length === 0 ? <p className="mt-1.5 rounded-lg bg-[var(--nd-surface-muted)] p-2.5 text-xs text-[var(--nd-muted)]">No recent persisted monitoring errors.</p> : <div className="mt-1.5 space-y-1.5">{((status?.recentErrors as Array<Record<string, unknown>> | undefined) ?? []).slice(0, 8).map((item) => <div key={String(item.eventId)} className="rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] p-2.5 text-xs text-[var(--nd-danger)]">{String(item.category)} · {String(((item.payload as Record<string, unknown> | undefined)?.reason ?? (item.payload as Record<string, unknown> | undefined)?.message ?? 'Monitoring event'))}</div>)}</div>}</div>
        </div>
        {Boolean(status?.lastError) && <p role="alert" className="mt-3 rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] p-2.5 text-xs text-[var(--nd-danger)]">Recent worker error: {String(status?.lastError)}</p>}
        {status?.vercelUnavailable === true && <p className="mt-2.5 text-xs text-[var(--nd-amber)]">This Vercel instance does not own the local SQLite database or continuous worker.</p>}
      </section>

      <section className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)]/35 p-3 text-xs text-[var(--nd-body)]"><ShieldCheck size={15} className="text-[var(--nd-accent)]"/><b className="text-[var(--nd-ink)]">Safety state:</b> {String(status?.tradingMode ?? 'unknown').toUpperCase()} · armed {status?.armed ? 'true' : 'false'} · kill switch {status?.killSwitch ? 'active' : 'inactive'} · live trading {status?.liveTradingEnabled ? 'enabled' : 'disabled'} · monitoring is observation-only.</section>
    </>}
  </main>;
}
