import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LocalTradingStore, type WorkerLeaseToken } from '../src/engine/localStore';
import { recoverCandleGaps } from '../src/engine/candleRecovery';
import type { Candle } from '../src/types/trading';

const SESSION_DATE = '2026-12-30';
const EXPIRY = '2027-01-05';
const STRIKE = 25300;
// Opaque, mutually unrelated broker identifiers: recovery must read them from the
// persisted mapping and can never derive one side from the other.
const CE_KEY = 'K945';
const PE_KEY = 'Z102';
const SPOT_KEY = 'INDEX';
const START = Date.parse(`${SESSION_DATE}T09:15:00+05:30`) / 1000;
const END = START + 75 * 300;
const noWait = async () => {};

const sessionBars: Candle[] = Array.from({ length: 75 }, (_, index) => ({
  time: START + index * 300, open: 10, high: 12, low: 8, close: 11, volume: 2,
}));

const contractPair = {
  symbol: 'NIFTY50', sessionDate: SESSION_DATE, expiry: EXPIRY, strike: STRIKE,
  role: 'monitored' as const, ceKey: CE_KEY, peKey: PE_KEY, underlyingKey: SPOT_KEY,
  ceMetadata: { instrument_key: CE_KEY, instrument_type: 'CE', expiry: EXPIRY, strike_price: STRIKE },
  peMetadata: { instrument_key: PE_KEY, instrument_type: 'PE', expiry: EXPIRY, strike_price: STRIKE },
  underlyingMetadata: { instrument_key: SPOT_KEY },
};

const persistedBars = (key: string, side: 'CE' | 'PE' | 'SPOT', count: number, source: string) =>
  sessionBars.slice(0, count).map((bar) => ({ ...bar, instrumentKey: key, optionType: side, timeframe: '5m', source }));

interface Fixture { directory: string; store: LocalTradingStore; lease: WorkerLeaseToken }

function fixture(): Fixture {
  const directory = mkdtempSync(path.join(tmpdir(), 'candle-recovery-'));
  const store = new LocalTradingStore(directory);
  store.saveMonitoredContractPair(contractPair);
  const lease = store.acquireFencedWorkerLease('test');
  assert.ok(lease, 'fixture must own a fenced worker lease');
  return { directory, store, lease };
}

function dispose(f: Fixture): void {
  try { f.store.close(); } catch { /* already closed */ }
  rmSync(f.directory, { recursive: true, force: true });
}

function query(directory: string, sql: string, ...params: Array<string | number>): Array<Record<string, unknown>> {
  const db = new DatabaseSync(path.join(directory, 'niftydesk.sqlite'), { readOnly: true });
  try { return (db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((row) => ({ ...row })); }
  finally { db.close(); }
}

const recordingBroker = (requests: string[], candles: Candle[] = sessionBars) =>
  async (key: string) => { requests.push(key); return { source: 'upstox_live', candles }; };

test('unrelated opaque CE and PE instrument keys are read from the persisted mapping', async () => {
  const f = fixture();
  try {
    assert.notEqual(CE_KEY, PE_KEY);
    const requests: string[] = [];
    const results = await recoverCandleGaps(f.store, f.lease, END, recordingBroker(requests), noWait);
    assert.deepEqual(requests, [CE_KEY, PE_KEY, SPOT_KEY]);
    assert.equal(results.length, 1);
    assert.equal(results[0].ceKey, CE_KEY);
    assert.equal(results[0].peKey, PE_KEY);
    const rows = query(f.directory, "SELECT instrument_key,option_type,COUNT(*) AS n FROM monitoring_candles WHERE session_date=? GROUP BY instrument_key,option_type ORDER BY instrument_key", SESSION_DATE);
    assert.deepEqual(rows, [
      { instrument_key: SPOT_KEY, option_type: 'SPOT', n: 75 },
      { instrument_key: CE_KEY, option_type: 'CE', n: 75 },
      { instrument_key: PE_KEY, option_type: 'PE', n: 75 },
    ]);
  } finally { dispose(f); }
});

test('missing candle detection requests only the instruments that have gaps', async () => {
  const f = fixture();
  try {
    f.store.saveMonitoringCandles(SESSION_DATE, persistedBars(SPOT_KEY, 'SPOT', 13, 'LIVE_BROKER'), f.lease);
    f.store.saveMonitoringCandles(SESSION_DATE, persistedBars(CE_KEY, 'CE', 13, 'LIVE_BROKER'), f.lease);
    const requests: string[] = [];
    const now = START + 13 * 300 + 299;
    const first = await recoverCandleGaps(f.store, f.lease, now, recordingBroker(requests), noWait);
    assert.deepEqual(requests, [PE_KEY]);
    assert.equal(first[0].expected, 13);
    assert.equal(first[0].synchronized, 13);
    assert.equal(f.store.monitoringCandles(SESSION_DATE, SPOT_KEY, START).length, 13);
    assert.equal(f.store.monitoringCandles(SESSION_DATE, CE_KEY, START).length, 13);
    assert.equal(f.store.monitoringCandles(SESSION_DATE, PE_KEY, START).length, 13);
    requests.length = 0;
    await recoverCandleGaps(f.store, f.lease, now, recordingBroker(requests), noWait);
    assert.deepEqual(requests, []);
  } finally { dispose(f); }
});

test('recovery grows completed spot candles from 13 to 75', async () => {
  const f = fixture();
  try {
    f.store.saveMonitoringCandles(SESSION_DATE, persistedBars(SPOT_KEY, 'SPOT', 13, 'LIVE_BROKER'), f.lease);
    const requests: string[] = [];
    const malformed = { ...sessionBars[20], high: 5, low: 9 };
    const fetch = async (key: string) => {
      requests.push(key);
      const candles = key === PE_KEY
        ? sessionBars.map((bar, index) => (index === 20 ? malformed : bar))
        : [...sessionBars, sessionBars[0], { ...sessionBars[0], time: END }];
      return { source: 'upstox_live', candles };
    };
    const result = await recoverCandleGaps(f.store, f.lease, END, fetch, noWait);
    assert.deepEqual(requests, [CE_KEY, PE_KEY, SPOT_KEY]);
    const spot = f.store.monitoringCandles(SESSION_DATE, SPOT_KEY, START);
    assert.equal(result[0].expected, 75);
    assert.equal(spot.length, 75);
    assert.equal(spot[0].time, START);
    assert.equal(spot[74].time, START + 74 * 300);
    assert.equal(spot.filter((bar) => bar.source === 'LIVE_BROKER').length, 13);
    assert.equal(spot.filter((bar) => bar.source === 'HISTORICAL_BROKER').length, 62);
    assert.equal(spot.some((bar) => bar.time >= END), false);
    // Malformed OHLC is rejected, so that slot stays open for the next pass.
    assert.equal(f.store.monitoringCandles(SESSION_DATE, PE_KEY, START).length, 74);
    assert.equal(f.store.monitoringSessionStatsForSavedPair(SESSION_DATE).synchronizedBars, 74);
    assert.equal(f.store.monitoringSessionStatsForSavedPair(SESSION_DATE).complete, false);
    requests.length = 0;
    await recoverCandleGaps(f.store, f.lease, END, recordingBroker(requests), noWait);
    assert.deepEqual(requests, [PE_KEY]);
    assert.equal(f.store.monitoringCandles(SESSION_DATE, PE_KEY, START).length, 75);
    assert.equal(f.store.monitoringSessionStatsForSavedPair(SESSION_DATE).synchronizedBars, 75);
  } finally { dispose(f); }
});

test('recovery restores synchronized CE, PE and underlying candles', async () => {
  const f = fixture();
  try {
    f.store.saveMonitoringCandles(SESSION_DATE, persistedBars(SPOT_KEY, 'SPOT', 13, 'LIVE_BROKER'), f.lease);
    f.store.saveMonitoringCandles(SESSION_DATE, persistedBars(CE_KEY, 'CE', 13, 'LIVE_BROKER'), f.lease);
    // A broker series spans several days and is recorded under the current
    // session date; earlier sessions must never count towards this grid.
    for (const [key, side] of [[CE_KEY, 'CE'], [PE_KEY, 'PE'], [SPOT_KEY, 'SPOT']] as const) {
      const priorSession = sessionBars.map((bar) => ({ ...bar, time: bar.time - 2 * 86400, instrumentKey: key, optionType: side, timeframe: '5m', source: 'LIVE_BROKER' }));
      f.store.saveMonitoringCandles(SESSION_DATE, priorSession, f.lease);
    }
    const requests: string[] = [];
    const result = await recoverCandleGaps(f.store, f.lease, END, recordingBroker(requests), noWait);
    assert.deepEqual(requests, [CE_KEY, PE_KEY, SPOT_KEY]);
    assert.equal(result[0].synchronized, 75);
    const stats = f.store.monitoringSessionStatsForSavedPair(SESSION_DATE);
    assert.equal(stats.expectedBars, 75);
    assert.equal(stats.synchronizedBars, 75);
    assert.equal(stats.missingSynchronizedBars, 0);
    assert.equal(stats.complete, true);
    assert.deepEqual(stats.byContract, { [`${SPOT_KEY}:SPOT`]: 75, [`${CE_KEY}:CE`]: 75, [`${PE_KEY}:PE`]: 75 });
    for (const key of [CE_KEY, PE_KEY, SPOT_KEY]) {
      assert.deepEqual(f.store.monitoringCandles(SESSION_DATE, key, START).map((bar) => bar.time), sessionBars.map((bar) => bar.time));
    }
  } finally { dispose(f); }
});

test('duplicate backfill prevention keeps a single row per completed candle', async () => {
  const f = fixture();
  try {
    f.store.saveMonitoringCandles(SESSION_DATE, persistedBars(SPOT_KEY, 'SPOT', 13, 'LIVE_BROKER'), f.lease);
    const requests: string[] = [];
    const brokerCandles = [...sessionBars, sessionBars[0], { ...sessionBars[0], time: END }];
    await recoverCandleGaps(f.store, f.lease, END, recordingBroker(requests, brokerCandles), noWait);
    const countRows = () => query(f.directory, 'SELECT COUNT(*) AS n FROM monitoring_candles')[0].n;
    assert.equal(countRows(), 225);
    f.store.saveMonitoringCandles(SESSION_DATE, [{ ...sessionBars[0], instrumentKey: SPOT_KEY, optionType: 'SPOT', timeframe: '5m', source: 'HISTORICAL_BROKER', close: 999 }], f.lease);
    assert.equal(countRows(), 225);
    assert.equal(f.store.monitoringCandles(SESSION_DATE, SPOT_KEY, START)[0].close, 11);
    requests.length = 0;
    await recoverCandleGaps(f.store, f.lease, END, recordingBroker(requests, brokerCandles), noWait);
    assert.deepEqual(requests, []);
    assert.equal(countRows(), 225);
  } finally { dispose(f); }
});

test('restart recovery reacquires a fenced lease and resumes the backfill', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'candle-recovery-restart-'));
  let dead: LocalTradingStore | null = null;
  let restarted: LocalTradingStore | null = null;
  try {
    dead = new LocalTradingStore(directory);
    dead.saveMonitoredContractPair(contractPair);
    const deadLease = dead.acquireFencedWorkerLease('test');
    assert.ok(deadLease);
    dead.saveMonitoringCandles(SESSION_DATE, persistedBars(SPOT_KEY, 'SPOT', 13, 'LIVE_BROKER'), deadLease);
    // Simulated crash: the process never released its lease and the row is already stale.
    const raw = new DatabaseSync(path.join(directory, 'niftydesk.sqlite'));
    raw.prepare('UPDATE worker_leases SET expires_at=? WHERE worker_id=?').run(Date.now() - 1000, 'test');
    raw.close();

    restarted = new LocalTradingStore(directory);
    const lease = restarted.acquireFencedWorkerLease('test');
    assert.ok(lease, 'a restarted worker must be able to take over a stale lease');
    assert.ok(lease.epoch > deadLease.epoch);
    const requests: string[] = [];
    await recoverCandleGaps(restarted, lease, END, recordingBroker(requests), noWait);
    assert.deepEqual(requests, [CE_KEY, PE_KEY, SPOT_KEY]);
    assert.equal(restarted.monitoringCandles(SESSION_DATE, SPOT_KEY, START).length, 75);
    assert.equal(restarted.monitoringSessionStatsForSavedPair(SESSION_DATE).synchronizedBars, 75);

    // Graceful restart: closing releases the owned lease so the next start fences immediately.
    const epochBefore = lease.epoch;
    restarted.close();
    restarted = new LocalTradingStore(directory);
    const nextLease = restarted.acquireFencedWorkerLease('test');
    assert.ok(nextLease);
    assert.ok(nextLease.epoch > epochBefore);
    requests.length = 0;
    await recoverCandleGaps(restarted, nextLease, END, recordingBroker(requests), noWait);
    assert.deepEqual(requests, []);
    assert.equal(restarted.monitoringSessionStatsForSavedPair(SESSION_DATE).synchronizedBars, 75);
  } finally {
    try { restarted?.close(); } catch { /* already closed */ }
    try { dead?.close(); } catch { /* already closed */ }
    rmSync(directory, { recursive: true, force: true });
  }
});

test('incorrect expiry is rejected before any recovery request or write', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'candle-recovery-expiry-'));
  let store: LocalTradingStore | null = null;
  try {
    store = new LocalTradingStore(directory);
    assert.throws(() => store!.saveMonitoredContractPair({ ...contractPair, peMetadata: { ...contractPair.peMetadata, expiry: SESSION_DATE } }), /CE\/PE metadata/);
    assert.throws(() => store!.saveMonitoredContractPair({ ...contractPair, peMetadata: { ...contractPair.peMetadata, instrument_key: CE_KEY } }), /keys do not match/);
    assert.equal(store.recoveryDates(SESSION_DATE).length, 0);
    store.saveMonitoredContractPair(contractPair);
    const lease = store.acquireFencedWorkerLease('test');
    assert.ok(lease);

    const raw = new DatabaseSync(path.join(directory, 'niftydesk.sqlite'));
    const row = raw.prepare('SELECT metadata_json FROM monitored_contract_pairs WHERE session_date=? AND role=?').get(SESSION_DATE, 'monitored') as { metadata_json: string };
    const metadata = JSON.parse(row.metadata_json) as { ce: Record<string, unknown>; pe: Record<string, unknown>; underlying: Record<string, unknown> };
    metadata.pe = { ...metadata.pe, expiry: SESSION_DATE };
    raw.prepare('UPDATE monitored_contract_pairs SET metadata_json=? WHERE session_date=? AND role=?').run(JSON.stringify(metadata), SESSION_DATE, 'monitored');
    raw.close();

    let calls = 0;
    await assert.rejects(
      () => recoverCandleGaps(store!, lease, END, async () => { calls++; return { source: 'upstox_live', candles: sessionBars }; }, noWait),
      /Invalid persisted contract metadata/,
    );
    assert.equal(calls, 0);
    assert.equal(store.monitoringCandles(SESSION_DATE, CE_KEY, START).length, 0);
    assert.equal(store.monitoringCandles(SESSION_DATE, PE_KEY, START).length, 0);
    assert.equal(store.monitoringCandles(SESSION_DATE, SPOT_KEY, START).length, 0);
  } finally {
    try { store?.close(); } catch { /* already closed */ }
    rmSync(directory, { recursive: true, force: true });
  }
});

test('broker connection failure uses bounded retries and resumes when the network returns', async () => {
  const f = fixture();
  try {
    let offlineCalls = 0;
    const failed = await recoverCandleGaps(f.store, f.lease, END, async () => { offlineCalls++; throw new Error('broker unreachable'); }, noWait);
    assert.equal(offlineCalls, 9);
    assert.equal(failed[0].synchronized, 0);
    assert.equal(f.store.monitoringCandles(SESSION_DATE, SPOT_KEY, START).length, 0);

    let unavailableCalls = 0;
    await recoverCandleGaps(f.store, f.lease, END, async () => { unavailableCalls++; return { source: 'unavailable', candles: [] as Candle[] }; }, noWait);
    assert.equal(unavailableCalls, 9);
    assert.equal(f.store.monitoringCandles(SESSION_DATE, SPOT_KEY, START).length, 0);

    const restored = await recoverCandleGaps(f.store, f.lease, END, async () => ({ source: 'upstox_live', candles: sessionBars }), noWait);
    assert.equal(restored[0].synchronized, 75);
    assert.equal(f.store.monitoringCandles(SESSION_DATE, SPOT_KEY, START).length, 75);
  } finally { dispose(f); }
});

test('recovered historical candles never create Telegram alerts', async () => {
  const f = fixture();
  try {
    f.store.saveMonitoringCandles(SESSION_DATE, persistedBars(SPOT_KEY, 'SPOT', 13, 'LIVE_BROKER'), f.lease);
    await recoverCandleGaps(f.store, f.lease, END, recordingBroker([]), noWait);
    assert.equal(f.store.monitoringSessionStatsForSavedPair(SESSION_DATE).synchronizedBars, 75);
    assert.equal(f.store.pendingNotifications(50).length, 0);
    const counts = query(f.directory, 'SELECT (SELECT COUNT(*) FROM notification_outbox) AS outbox,(SELECT COUNT(*) FROM monitoring_events) AS events,(SELECT COUNT(*) FROM notification_delivery_attempts) AS attempts,(SELECT COUNT(*) FROM signals) AS signals');
    assert.deepEqual(counts, [{ outbox: 0, events: 0, attempts: 0, signals: 0 }]);
  } finally { dispose(f); }
});

test('historical backfill creates zero orders, fills and positions', async () => {
  const f = fixture();
  try {
    f.store.saveMonitoringCandles(SESSION_DATE, persistedBars(SPOT_KEY, 'SPOT', 13, 'LIVE_BROKER'), f.lease);
    await recoverCandleGaps(f.store, f.lease, END, recordingBroker([]), noWait);
    const stats = f.store.stats();
    assert.equal(stats.orders, 0);
    assert.equal(stats.fills, 0);
    assert.equal(stats.positions, 0);
    assert.equal(stats.signals, 0);
    assert.equal(f.store.listSignals(10).length, 0);
    const counts = query(f.directory, 'SELECT (SELECT COUNT(*) FROM paper_orders) AS orders,(SELECT COUNT(*) FROM fills) AS fills,(SELECT COUNT(*) FROM execution_intents) AS intents');
    assert.deepEqual(counts, [{ orders: 0, fills: 0, intents: 0 }]);
  } finally { dispose(f); }
});
