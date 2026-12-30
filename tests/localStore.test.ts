import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalTradingStore } from '../src/engine/localStore';

test('SQLite imports the broker archive idempotently and recovers state and paper fills after reopen', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-store-'));
  try {
    mkdirSync(path.join(directory, 'historical'), { recursive: true });
    copyFileSync(path.join(process.cwd(), 'data/historical/sniper-nifty-2026-12-29.json'), path.join(directory, 'historical/sniper-nifty-2026-12-29.json'));
    const store = new LocalTradingStore(directory);
    const lease = store.acquireFencedWorkerLease('niftydesk-local-store-test');
    assert.ok(lease);
    const importedCandles = store.stats().candles;
    assert.ok(importedCandles > 0);
    const snapshot = {
      config: { mode: 'paper', armed: false, strategies: ['sniper_dual_side'] },
      positions: [{ id: 'paper-1', signalId: 'signal-1', strategyId: 'sniper_dual_side', mode: 'paper', status: 'closed', sessionDate: '2026-12-29', entryTime: 1798542300, exitTime: 1798542600, entryOptionPrice: 33, exitOptionPrice: 41, quantity: 65, netPnlRs: 450 }],
      logs: [], processedSignalIds: ['signal-1'], riskHaltedDate: null, profitLockedDate: null,
      sniperManagerStates: { 'NIFTY50:25400:2026-12-29': { schemaVersion: 1, strategyId: 'sniper_dual_side', strategyVersion: '1.0.0', configurationFingerprint: 'fixture-fingerprint', sessionDate: '2026-12-29', initializedAt: 1798542000, lastProcessedCandleTime: 1798542300, lastProcessedEventId: 'event-1', lastProcessedSignalId: 'signal-1', processedSignalIds: ['signal-1'], position: { side: 'CE', stop: 47.5, target1Reached: true, mfe: 18, mae: 2.5 }, scheduledExit: null, scheduledEntry: null, lastEntryTime: 1798542305, dailyTrades: 1, dailyNet: 0, lastSuccessfulReconciliationAt: 1798542305 } },
    };
    store.saveAlgoSnapshot(snapshot, lease);
    store.saveSignal({ id: 'signal-1', strategyId: 'sniper_dual_side', source: 'upstox_live', time: 1798542000 }, lease, '1.0.0', 'CONFIRMED');
    assert.equal(store.stats().orders, 2);
    assert.equal(store.stats().fills, 2);
    assert.equal(store.listSignals(1)[0].ledgerStatus, 'CONFIRMED');
    assert.equal((store.loadSniperManagerState('NIFTY50:25400:2026-12-29')?.position as { stop?: number }).stop, 47.5);
    const beforeRollback = store.loadAppState();
    const cyclic: Record<string, unknown> = { config: {}, positions: [] };
    cyclic.circular = cyclic;
    assert.throws(() => store.saveAlgoSnapshot(cyclic, lease));
    assert.equal(store.loadAppState(), beforeRollback);
    const before = store.stats().candles;
    store.close();

    const recovered = new LocalTradingStore(directory);
    assert.equal(JSON.parse(recovered.loadAppState() ?? '{}').processedSignalIds[0], 'signal-1');
    assert.equal(recovered.stats().candles, before);
    assert.equal(recovered.stats().positions, 1);
    assert.equal(recovered.stats().orders, 2);
    assert.equal((recovered.loadSniperManagerState('NIFTY50:25400:2026-12-29')?.position as { target1Reached?: boolean }).target1Reached, true);
    recovered.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('SQLite worker lease prevents duplicate local scanners and recovers a released lease', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-worker-'));
  const owner = new LocalTradingStore(directory);
  const contender = new LocalTradingStore(directory);
  try {
    const ownerLease = owner.acquireFencedWorkerLease('niftydesk-test-worker');
    assert.ok(ownerLease);
    assert.equal(owner.acquireWorkerLease('niftydesk-test-worker'), false);
    assert.equal(contender.acquireWorkerLease('niftydesk-test-worker'), false);
    owner.releaseWorkerLease('niftydesk-test-worker', ownerLease);
    assert.equal(contender.acquireWorkerLease('niftydesk-test-worker'), true);
  } finally {
    owner.releaseWorkerLease('niftydesk-test-worker');
    contender.releaseWorkerLease('niftydesk-test-worker');
    owner.close();
    contender.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
