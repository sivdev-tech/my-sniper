import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyManualPaperTicks, type ManualPaperOrder } from '../src/engine/manualPaperOrders';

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
