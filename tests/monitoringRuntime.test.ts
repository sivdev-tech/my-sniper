import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { LocalTradingStore } from '../src/engine/localStore';
import { monitoringEventId, makeDailyObservationReport } from '../src/engine/dailyMonitoring';

test('monitor observation persists once, delivers through mock transport, recovers report, and creates no orders', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'niftydesk-monitor-runtime-'));
  try {
    const store = new LocalTradingStore(dir);
    const lease = store.acquireFencedWorkerLease('niftydesk-algo-worker');
    assert.ok(lease);
    const eventId = monitoringEventId({ strategyId: 'sniper_dual_side', strategyVersion: '1.0.0', contract: 'NIFTY:25400:CE', candleTime: 1_798_523_100, kind: 'SNIPER_RECLAIM:CONFIRMED' });
    const event = { eventId, strategyId: 'sniper_dual_side', version: '1.0.0', category: 'CONFIRMED', eventTime: 1_798_523_400, detectedAt: 1_798_523_405, source: 'LIVE_BROKER', payload: { optionType: 'CE', confirmationReason: 'Completed candle reclaimed the configured Sniper level.', monitoringOnly: true } };
    assert.equal(store.recordMonitoringEvent(event, lease), true);
    assert.equal(store.recordMonitoringEvent(event, lease), false);
    const pending = store.pendingNotifications();
    assert.equal(pending.length, 1);
    let mockDeliveries = 0;
    for (const row of pending) { mockDeliveries++; assert.equal(store.claimNotification(row.eventId, lease), true); store.finishNotification(row.eventId, true, 200, null, lease); }
    assert.equal(mockDeliveries, 1);
    const report = makeDailyObservationReport({ date: '2026-12-29', source: 'LIVE_BROKER', complete: false, missingCandles: 1, confirmed: 1, provisional: 0, interruptions: 0, safety: { mode: 'paper', armed: false, killSwitch: true } });
    store.saveMonitoringReport('2026-12-29', report as unknown as Record<string, unknown>, 'date,confirmed\n2026-12-29,1\n', '<h1>Observation report</h1>', lease);
    store.close();

    const reopened = new LocalTradingStore(dir);
    assert.equal(reopened.pendingNotifications().length, 0);
    assert.equal(reopened.monitoringCounts('2026-12-29').confirmed, 1);
    const savedReport = reopened.monitoringReport('2026-12-29');
    assert.equal((savedReport?.json.market as { complete: boolean }).complete, false);
    assert.equal(reopened.stats().orders, 0);
    assert.equal(reopened.stats().fills, 0);
    reopened.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('expired scheduled-job claim is fenced and recovered by the next worker epoch', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'niftydesk-monitor-job-fence-'));
  try {
    const first = new LocalTradingStore(dir); const second = new LocalTradingStore(dir);
    const oldLease = first.acquireFencedWorkerLease('niftydesk-algo-worker', 20); assert.ok(oldLease);
    assert.equal(first.claimMonitoringJob('2026-12-29:health:08:45', 'health', '2026-12-29T08:45:00+05:30', oldLease, 20), true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const newLease = second.acquireFencedWorkerLease('niftydesk-algo-worker', 1000); assert.ok(newLease);
    assert.equal(second.claimedMonitoringJobKeys('2026-12-29').has('2026-12-29:health:08:45'), false);
    assert.equal(second.claimMonitoringJob('2026-12-29:health:08:45', 'health', '2026-12-29T08:45:00+05:30', newLease, 1000), true);
    assert.throws(() => first.completeMonitoringJob('2026-12-29:health:08:45', 'COMPLETED', {}, null, oldLease), /fenced|lease|epoch/i);
    second.completeMonitoringJob('2026-12-29:health:08:45', 'COMPLETED', { ok: true }, null, newLease);
    assert.equal(second.claimMonitoringJob('2026-12-29:health:08:45', 'health', '2026-12-29T08:45:00+05:30', newLease, 1000), false);
    second.releaseWorkerLease('niftydesk-algo-worker', newLease); first.close(); second.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
