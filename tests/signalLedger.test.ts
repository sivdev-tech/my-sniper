import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalTradingStore } from '../src/engine/localStore';

test('signal ledger preserves level revisions and calculates observed points', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-signal-ledger-'));
  const store = new LocalTradingStore(directory);
  try {
    const lease = store.acquireFencedWorkerLease('signal-ledger-test');
    assert.ok(lease);
    const first = { id: 'signal-example', symbol: 'NIFTY50', strategyId: 'sniper', strategyName: 'Spot Sniper', direction: 'long', time: 1_700_000_000, entryPrice: 100, stopLoss: 90, targetPrice: 125, source: 'test' };
    store.saveSignal(first, lease, '1.0.0', 'CONFIRMED');
    store.saveSignal({ ...first, entryPrice: 90, stopLoss: 80 }, lease, '1.0.0', 'CONFIRMED');
    store.saveAlgoSnapshot({ config: { mode: 'paper', armed: false, killSwitch: true, strategies: ['sniper'] }, positions: [{ id: 'position-example', signalId: 'signal-example', strategyId: 'sniper', direction: 'long', status: 'closed', mode: 'paper', entrySpot: 90, exitSpot: 125, entryOptionPrice: 10, exitOptionPrice: 8, quantity: 50, entryTime: 1_700_000_000, exitTime: 1_700_000_300, netPnlRs: -100, exitReason: 'stop' }], logs: [] }, lease);

    const signal = store.listSignals(10)[0] as unknown as { entryPrice: number; stopLoss: number; targetPrice: number; revisions: Array<{ entryPrice: number; changedFields: string[] }>; outcome: { status: string; points: number; optionPoints: number; optionPnlRs: number; pointBasis: string } };
    assert.equal(signal.entryPrice, 90);
    assert.equal(signal.stopLoss, 80);
    assert.equal(signal.targetPrice, 125);
    assert.equal(signal.revisions.length, 2);
    assert.equal(signal.revisions[0].entryPrice, 100);
    assert.deepEqual(signal.revisions[1].changedFields, ['entryPrice', 'stopLoss']);
    assert.equal(signal.outcome.status, 'LOSS');
    assert.equal(signal.outcome.points, 35);
    assert.equal(signal.outcome.optionPoints, -2);
    assert.equal(signal.outcome.optionPnlRs, -100);
    assert.equal(signal.outcome.pointBasis, 'OPTION_PREMIUM');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
