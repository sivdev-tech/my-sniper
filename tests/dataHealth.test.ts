import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalTradingStore } from '../src/engine/localStore';
import { recoverCandleGaps } from '../src/engine/candleRecovery';

const DATE = '2026-12-30';
const EXPIRY = '2027-01-05';
const START = Date.parse(`${DATE}T09:15:00+05:30`) / 1000;
const keys = { spot: 'INDEX', ce: 'CE-OPAQUE', pe: 'PE-OPAQUE' };
const bars = Array.from({ length: 75 }, (_, index) => ({ time: START + index * 300, open: 100, high: 101, low: 99, close: 100, volume: 1 }));

function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-health-'));
  const store = new LocalTradingStore(directory);
  store.saveMonitoredContractPair({
    symbol: 'NIFTY50', sessionDate: DATE, expiry: EXPIRY, strike: 25300, role: 'monitored',
    ceKey: keys.ce, peKey: keys.pe, underlyingKey: keys.spot,
    ceMetadata: { instrument_key: keys.ce, instrument_type: 'CE', expiry: EXPIRY, strike_price: 25300 },
    peMetadata: { instrument_key: keys.pe, instrument_type: 'PE', expiry: EXPIRY, strike_price: 25300 },
    underlyingMetadata: { instrument_key: keys.spot },
  });
  const lease = store.acquireFencedWorkerLease('health-test');
  assert.ok(lease);
  return { directory, store, lease };
}

function close(f: ReturnType<typeof fixture>) {
  f.store.close();
  rmSync(f.directory, { recursive: true, force: true });
}

function save(f: ReturnType<typeof fixture>, key: string, side: string, count: number) {
  f.store.saveMonitoringCandles(DATE, bars.slice(0, count).map((bar) => ({ ...bar, instrumentKey: key, optionType: side, timeframe: '5m', source: 'LIVE_BROKER' })), f.lease);
}

test('accurate completeness calculations use the completed session grid', () => {
  const f = fixture();
  try {
    save(f, keys.spot, 'SPOT', 75); save(f, keys.ce, 'CE', 60); save(f, keys.pe, 'PE', 50);
    const health = f.store.monitoringDataHealth(DATE, 75, START + 75 * 300);
    assert.deepEqual(health.collected, { spot: 75, ce: 60, pe: 50 });
    assert.deepEqual(health.completenessPercentage, { spot: 100, ce: 80, pe: 66.67 });
    assert.equal(health.synchronizedCandles, 50);
    assert.equal(health.synchronizationPercentage, 66.67);
    assert.equal((health.instruments as Record<string, { missing: number[] }>).ce.missing.length, 15);
  } finally { close(f); }
});

test('exact opaque monitored contract mappings are returned and missing mappings stay unavailable', () => {
  const f = fixture();
  try {
    const health = f.store.monitoringDataHealth(DATE, 75, START + 75 * 300);
    assert.equal((health.monitoredInstruments as Record<string, unknown>).ce && ((health.monitoredInstruments as Record<string, unknown>).ce as Record<string, unknown>).key, keys.ce);
    assert.equal(((health.instruments as Record<string, { status: string }>).spot).status, 'incomplete');
    const empty = new LocalTradingStore(mkdtempSync(path.join(tmpdir(), 'niftydesk-health-empty-')));
    try { const unavailable = empty.monitoringDataHealth(DATE, 75); assert.equal((unavailable.instruments as Record<string, { status: string }>).spot.status, 'unavailable'); assert.equal(unavailable.latestSnipperPreparation, null); }
    finally { empty.close(); }
  } finally { close(f); }
});

test('incomplete trading sessions report only completed candles', () => {
  const f = fixture();
  try {
    save(f, keys.spot, 'SPOT', 3); save(f, keys.ce, 'CE', 3); save(f, keys.pe, 'PE', 2);
    const health = f.store.monitoringDataHealth(DATE, 3, START + 3 * 300);
    assert.equal(health.expectedCompletedCandles, 3);
    assert.deepEqual(health.collected, { spot: 3, ce: 3, pe: 2 });
    assert.equal(health.synchronizationPercentage, 66.67);
  } finally { close(f); }
});

test('successful and partial recovery preserve before-and-after persisted counts', async () => {
  const f = fixture();
  try {
    save(f, keys.spot, 'SPOT', 70); save(f, keys.ce, 'CE', 70); save(f, keys.pe, 'PE', 70);
    const before = f.store.monitoringDataHealth(DATE, 75, START + 75 * 300);
    const lease = f.lease;
    const successful = await recoverCandleGaps(f.store, lease, START + 75 * 300, async () => ({ source: 'upstox_live', candles: bars }), async () => {});
    const after = f.store.monitoringDataHealth(DATE, 75, START + 75 * 300);
    assert.equal(before.synchronizedCandles, 70); assert.equal(after.synchronizedCandles, 75); assert.equal(successful[0].synchronized, 75);
    const partialFixture = fixture();
    try {
      save(partialFixture, keys.spot, 'SPOT', 70); save(partialFixture, keys.ce, 'CE', 70); save(partialFixture, keys.pe, 'PE', 70);
      const partial = await recoverCandleGaps(partialFixture.store, partialFixture.lease, START + 75 * 300, async (key) => ({ source: key === keys.pe ? 'unavailable' : 'upstox_live', candles: bars }), async () => {});
      const partialAfter = partialFixture.store.monitoringDataHealth(DATE, 75, START + 75 * 300);
      assert.equal(partial[0].synchronized, 70); assert.deepEqual(partialAfter.collected, { spot: 75, ce: 75, pe: 70 });
    } finally { close(partialFixture); }
  } finally { close(f); }
});

test('broker failure does not fabricate candles, duplicate jobs, orders, or fills', async () => {
  const f = fixture();
  try {
    save(f, keys.spot, 'SPOT', 1); save(f, keys.ce, 'CE', 1); save(f, keys.pe, 'PE', 1);
    const before = f.store.stats();
    await recoverCandleGaps(f.store, f.lease, START + 2 * 300, async () => ({ source: 'unavailable', candles: [] }), async () => {});
    const after = f.store.stats();
    assert.equal(after.orders, before.orders); assert.equal(after.fills, before.fills);
    assert.deepEqual(f.store.monitoringDataHealth(DATE, 2, START + 2 * 300).collected, { spot: 1, ce: 1, pe: 1 });
  } finally { close(f); }
});
