import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MONITORING_SETTINGS, buildDailyObservationReport, currentMonitoringSettings, dueMonitoringJob, istParts, makeDailyObservationReport, monitoringEventId, nextDueMonitoringJob, nextMonitoringJob, observationReportExports, sendTelegramMessage } from '../src/engine/dailyMonitoring';

test('monitoring schedule uses IST and is disabled by default', () => {
  const instant = new Date('2026-12-29T03:15:00Z');
  assert.deepEqual(istParts(instant), { date: '2026-12-29', time: '08:45' });
  assert.equal(dueMonitoringJob(instant, DEFAULT_MONITORING_SETTINGS), null);
  assert.equal(dueMonitoringJob(instant, { ...DEFAULT_MONITORING_SETTINGS, enabled: true })?.job, 'health');
});
test('saved default monitoring jobs move beyond CAS while custom times remain', () => {
  const settings = currentMonitoringSettings({ ...DEFAULT_MONITORING_SETTINGS, schedule: { ...DEFAULT_MONITORING_SETTINGS.schedule, archive: '15:35', daily_report: '15:45', telegram_summary: '16:00', entry_alert_cutoff: '15:10' } });
  assert.equal(settings.schedule.archive, '15:50');
  assert.equal(settings.schedule.daily_report, '16:00');
  assert.equal(settings.schedule.telegram_summary, '16:10');
  assert.equal(settings.schedule.entry_alert_cutoff, '15:10');
});
test('legacy monitoring defaults include Fund Flow observation without enabling execution', () => {
  const settings = currentMonitoringSettings({ ...DEFAULT_MONITORING_SETTINGS, enabledStrategies: ['sniper_dual_side'] });
  assert.deepEqual(settings.enabledStrategies, ['sniper_dual_side', 'fundflow_opposite_premium_sniper']);
});
test('scheduler skips weekends and holidays and does not invent special sessions', () => {
  const enabled = { ...DEFAULT_MONITORING_SETTINGS, enabled: true };
  assert.equal(dueMonitoringJob(new Date('2027-01-02T03:45:00Z'), enabled), null);
  assert.equal(dueMonitoringJob(new Date('2027-01-26T03:15:00Z'), enabled), null);
  assert.equal(dueMonitoringJob(new Date('2027-10-29T03:15:00Z'), enabled), null);
});
test('monitoring event IDs deduplicate identical strategy observations', () => {
  const event = { strategyId: 'sniper_dual_side', strategyVersion: '1.0.0', contract: 'NIFTY:25400:CE', candleTime: 100, kind: 'confirmed' };
  assert.equal(monitoringEventId(event), monitoringEventId(event));
  assert.notEqual(monitoringEventId(event), monitoringEventId({ ...event, candleTime: 101 }));
});
test('daily report separates observed opportunities from fills and returns no hypothetical P&L', () => {
  const report = makeDailyObservationReport({ date: '2026-12-29', source: 'LIVE_BROKER', complete: false, missingCandles: 2, confirmed: 1, provisional: 3, interruptions: 1, safety: { mode: 'paper', armed: false, killSwitch: true } });
  assert.equal(report.hypotheticalPerformance, null); assert.equal(report.actualPaperFills, null); assert.equal(report.market.complete, false);
});
test('Telegram disabled default never contacts external service', async () => {
  const result = await sendTelegramMessage('test', { TELEGRAM_ENABLED: 'false' });
  assert.equal(result.ok, false); assert.match(result.error ?? '', /disabled/);
});
test('missed non-entry schedule jobs recover in order while stale entry alerts are not replayed', () => {
  const enabled = { ...DEFAULT_MONITORING_SETTINGS, enabled: true };
  const atClose = new Date('2026-12-29T10:31:00Z');
  const first = nextDueMonitoringJob(atClose, enabled);
  assert.equal(first?.job, 'health');
  const second = nextDueMonitoringJob(atClose, enabled, new Set([first!.key]));
  assert.equal(second?.job, 'calendar');
  assert.equal(nextMonitoringJob(atClose, enabled)?.job, 'telegram_summary');
  assert.equal(nextMonitoringJob(new Date('2026-12-29T10:41:00Z'), enabled)?.date, '2026-12-30');
  assert.equal(nextDueMonitoringJob(new Date('2027-01-26T10:31:00Z'), enabled), null);
});
test('observation report preserves unknown data and does not count outcomes without later observations', () => {
  const event = { eventId: 'x', strategyId: 'sniper_dual_side', category: 'CONFIRMED', eventTime: 20, detectedAt: 21, source: 'LIVE_BROKER', payload: { optionType: 'CE', confirmationDelaySeconds: 10 } };
  const report = buildDailyObservationReport({ date: '2026-12-29', events: [event], source: 'LIVE_BROKER', complete: false, missingCandles: 2, safety: { mode: 'paper', armed: false, killSwitch: true } });
  assert.equal(report.market.complete, false); assert.equal(report.market.missingCandles, 2);
  assert.equal(report.outcomes.unresolved, 1); assert.equal(report.outcomes.mfePoints, null);
  const exports = observationReportExports(report, [event]);
  assert.match(exports.csv, /event_time/); assert.match(exports.html, /observation report/i);
  assert.equal(report.hypotheticalPerformance, null);
});
