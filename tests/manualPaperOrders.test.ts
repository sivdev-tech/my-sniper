import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyManualPaperTicks, closeManualPaperOrders, type ManualPaperOrder } from '../src/engine/manualPaperOrders';

const order: ManualPaperOrder = {
  id: 'paper-1',
  symbol: 'NIFTY50',
  contractLabel: 'NIFTY 05 Jan 25100 Call',
  instrumentKey: 'NSE_FO|43995',
  strike: 25100,
  optionType: 'CE',
  expiryDate: '2027-01-05',
  lotSize: 65,
  lots: 1,
  quantity: 65,
  entryTime: Date.now() - 60_000,
  entrySpot: 25100,
  delta: 0.5,
  entryPrice: 150,
  currentPrice: 150,
  currentSpot: 25100,
  status: 'open',
  priceSource: 'upstox_live',
};

test('paper positions retain a verified stale broker quote without calling it fresh', () => {
  const stale = applyManualPaperTicks([order], [{
    instrumentKey: order.instrumentKey!,
    ltp: 172.5,
    lastTradeTime: Date.now() - 60_000,
  }])[0];
  assert.equal(stale.currentPrice, 172.5);
  assert.equal(stale.dataStatus, 'STALE');
  assert.equal(stale.priceSource, 'upstox_live');
});

test('paper positions accept a fresh broker quote as live', () => {
  const live = applyManualPaperTicks([order], [{
    instrumentKey: order.instrumentKey!,
    ltp: 173,
    lastTradeTime: Date.now(),
  }])[0];
  assert.equal(live.currentPrice, 173);
  assert.equal(live.dataStatus, 'LIVE_BROKER');
});

test('paper positions ignore a quote without a broker trade timestamp', () => {
  const unchanged = applyManualPaperTicks([order], [{
    instrumentKey: order.instrumentKey!,
    ltp: 173,
  }])[0];
  assert.equal(unchanged.currentPrice, order.currentPrice);
  assert.equal(unchanged.dataStatus, undefined);
});

test('paper exits require a fresh quote and preserve the original entry record on a partial exit', () => {
  const now = Date.now();
  const live = { ...order, dataStatus: 'LIVE_BROKER' as const, lastTickAt: now, currentPrice: 175 };
  const result = closeManualPaperOrders([live], live.id, 65, now);
  assert.equal(result.remainingQuantity, 0);
  assert.equal(result.orders[0].status, 'closed');
  assert.equal(result.orders[0].exitPrice, 175);
  assert.throws(() => closeManualPaperOrders([{ ...live, quantity: 130, lots: 2 }], live.id, 30, now), /whole lots/);
  assert.throws(() => closeManualPaperOrders([{ ...live, dataStatus: 'STALE' }], live.id, 65, now), /fresh broker quote/);
});

test('paper partial exits split a fill without changing its entry basis', () => {
  const now = Date.now();
  const live = { ...order, quantity: 130, lots: 2, dataStatus: 'LIVE_BROKER' as const, lastTickAt: now, currentPrice: 180 };
  const result = closeManualPaperOrders([live], live.id, 65, now);
  assert.equal(result.remainingQuantity, 65);
  assert.equal(result.orders.length, 2);
  const remaining = result.orders.find((candidate) => candidate.status === 'open')!;
  const exited = result.orders.find((candidate) => candidate.status === 'closed')!;
  assert.equal(remaining.quantity, 65);
  assert.equal(remaining.entryPrice, 150);
  assert.equal(exited.quantity, 65);
  assert.equal(exited.exitPrice, 180);
});
