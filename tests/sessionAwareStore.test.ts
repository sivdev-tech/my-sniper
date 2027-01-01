import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalTradingStore } from '../src/engine/localStore';

const istSeconds = (date: string, time = '10:00:00') => Date.parse(`${date}T${time}+05:30`) / 1000;

test('session-aware preparation and monitoring events do not cross session rollover', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'quantaxis-session-aware-'));
  try {
    const store = new LocalTradingStore(directory);
    const lease = store.acquireFencedWorkerLease('session-aware-test');
    assert.ok(lease);
    store.saveFundFlowPreparation('2026-12-31', { sessionDate: '2026-12-31', marker: 'previous' }, lease);
    store.saveFundFlowPreparation('2027-01-01', { sessionDate: '2027-01-01', marker: 'active' }, lease);
    store.recordMonitoringEvent({
      eventId: 'previous-event', strategyId: 'snipper_daily_forecast', version: '1.0.0', category: 'SNIPPER_FORECAST',
      eventTime: istSeconds('2026-12-31'), detectedAt: istSeconds('2026-12-31', '10:00:01'), source: 'LIVE_BROKER',
      payload: { sessionDate: '2026-12-31', marker: 'previous' }, notify: false,
    }, lease);
    store.recordMonitoringEvent({
      eventId: 'active-event', strategyId: 'snipper_daily_forecast', version: '1.0.0', category: 'SNIPPER_FORECAST',
      eventTime: istSeconds('2027-01-01'), detectedAt: istSeconds('2027-01-01', '10:00:01'), source: 'LIVE_BROKER',
      payload: { sessionDate: '2027-01-01', marker: 'active' }, notify: false,
    }, lease);

    assert.equal((store.latestFundFlowPreparation('2026-12-31')?.payload as Record<string, unknown>).marker, 'previous');
    assert.equal((store.latestFundFlowPreparation('2027-01-01')?.payload as Record<string, unknown>).marker, 'active');
    assert.deepEqual(store.latestFundFlowPreparation('2027-01-02'), null);
    assert.deepEqual(store.latestMonitoringEvents(10, '2026-12-31').map((event) => event.eventId), ['previous-event']);
    assert.deepEqual(store.latestMonitoringEvents(10, '2027-01-01').map((event) => event.eventId), ['active-event']);
    assert.equal(((store.monitoringDataHealth('2026-12-31', 0).latestSnipperPreparation as Record<string, unknown>).payload as Record<string, unknown>).marker, 'previous');
    assert.equal(((store.monitoringDataHealth('2027-01-01', 0).latestSnipperPreparation as Record<string, unknown>).payload as Record<string, unknown>).marker, 'active');

    store.close();
    const restarted = new LocalTradingStore(directory);
    assert.equal((restarted.latestFundFlowPreparation('2027-01-01')?.payload as Record<string, unknown>).marker, 'active');
    restarted.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('holiday and weekend forecast records require exact session retrieval', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'quantaxis-session-calendar-'));
  try {
    const store = new LocalTradingStore(directory);
    const lease = store.acquireFencedWorkerLease('session-calendar-test');
    assert.ok(lease);
    store.saveFundFlowPreparation('2027-01-02', { sessionDate: '2027-01-02', sessionStatus: 'holiday', marker: 'weekend' }, lease);
    store.saveFundFlowPreparation('2027-01-26', { sessionDate: '2027-01-26', sessionStatus: 'holiday', marker: 'holiday' }, lease);
    assert.equal((store.latestFundFlowPreparation('2027-01-02')?.payload as Record<string, unknown>).marker, 'weekend');
    assert.equal((store.latestFundFlowPreparation('2027-01-26')?.payload as Record<string, unknown>).marker, 'holiday');
    assert.deepEqual(store.latestMonitoringEvents(10, '2027-01-26'), []);
    store.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
