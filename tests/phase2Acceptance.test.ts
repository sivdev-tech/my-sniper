import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalTradingStore } from '../src/engine/localStore';
import { buildFundFlowPreparation } from '../src/engine/fundflowOppositePremiumSniper';

test('verified broker session state survives restart and is used by Data Health', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-phase2-auth-'));
  try {
    const first = new LocalTradingStore(directory);
    first.saveBrokerSessionState({ provider: 'upstox', status: 'AUTHENTICATED', verified: true, checkedAt: '2026-12-31T04:00:00.000Z', verifiedAt: '2026-12-31T04:00:00.000Z', accountMask: '•••123' });
    assert.equal(first.loadBrokerSessionState()?.status, 'AUTHENTICATED');
    first.close();
    const restarted = new LocalTradingStore(directory);
    assert.equal(restarted.loadBrokerSessionState()?.verified, true);
    assert.equal(restarted.monitoringDataHealth('2026-12-31', 0).brokerStatus, 'AUTHENTICATED');
    restarted.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('next-session Fund Flow preparation is exact and restart-safe', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-phase2-prep-'));
  try {
    const store = new LocalTradingStore(directory);
    const lease = store.acquireFencedWorkerLease('phase2-prep');
    assert.ok(lease);
    const preparation = buildFundFlowPreparation({
      symbol: 'NIFTY50', sessionDate: '2027-01-01', inputDate: '2026-12-31', previousClose: 25100,
      referenceCePremium: 120, referencePePremium: 98.15, expiry: '2027-01-05', monitoredStrike: 25100,
      inputTimestamp: '2026-12-31T14:35:00.000Z', source: 'UPSTOX_HISTORICAL_CANDLES',
      referenceCeInstrumentKey: 'NSE_FO|REF_CE', referencePeInstrumentKey: 'NSE_FO|REF_PE',
      monitoredCeInstrumentKey: 'NSE_FO|MON_CE', monitoredPeInstrumentKey: 'NSE_FO|MON_PE',
    });
    store.saveFundFlowPreparation(preparation.sessionDate, preparation, lease);
    assert.deepEqual(store.loadFundFlowPreparation('2027-01-01'), preparation);
    assert.equal((store.latestFundFlowPreparation()?.payload as Record<string, unknown>).sessionDate, '2027-01-01');
    store.close();
    const restarted = new LocalTradingStore(directory);
    assert.equal((restarted.loadFundFlowPreparation('2027-01-01') as Record<string, unknown>).premiumSnipper, 109.075);
    restarted.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Fund Flow observation counters distinguish confirmed, rejected and unresolved outcomes', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-phase2-counters-'));
  try {
    const store = new LocalTradingStore(directory);
    const lease = store.acquireFencedWorkerLease('phase2-counters');
    assert.ok(lease);
    const event = (id: string, category: string, time: number) => store.recordMonitoringEvent({ eventId: id, strategyId: 'fundflow_opposite_premium_sniper', version: '1.0.0', category, eventTime: time, detectedAt: time + 1, source: 'LIVE_BROKER', payload: { type: 'SETUP_TRANSITION', strategyId: 'fundflow_opposite_premium_sniper' }, notify: false }, lease);
    const start = Date.parse('2026-12-31T09:15:00+05:30') / 1000;
    event('confirmed', 'CONFIRMED', start); event('rejected', 'REJECTED', start + 300); event('invalidated', 'INVALIDATED', start + 600);
    assert.deepEqual(store.monitoringStrategyCounters('2026-12-31', 'fundflow_opposite_premium_sniper'), {
      candidates: 3, confirmed: 1, rejected: 1, invalidated: 1, completedOutcomes: 0, unresolvedOutcomes: 0,
      eventCategories: { CONFIRMED: 1, INVALIDATED: 1, REJECTED: 1 },
    });
    store.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
