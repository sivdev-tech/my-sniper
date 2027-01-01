import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildActionableOptionSignals } from '../src/engine/options';
import { pairBrokerFills } from '../src/components/SignalOutcomesView';
import type { Candle, OptionChainSnapshot } from '../src/types/trading';

const start = Date.parse('2026-12-30T03:45:00Z') / 1000;
const candle = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, volume: 100 });
const chain: OptionChainSnapshot = {
  symbol: 'NIFTY50', spotPrice: 25400, atmStrike: 25300, strikeStep: 50,
  expiryDate: '2027-01-05', expiryLabel: '05 Jan', daysToExpiry: 6,
  pcr: 1, maxPain: 25300, totalCallOi: 0, totalPutOi: 0, atmIv: 12,
  source: 'upstox_live', rows: [{
    strike: 25300, isAtm: true,
    ce: { instrumentKey: 'NSE_FO|CE25300', ltp: 777, iv: 12, delta: 0.5, gamma: 0, theta: 0, oi: 0, chgOi: 0, volume: 0, intrinsic: 0, timeValue: 0 },
    pe: { instrumentKey: 'NSE_FO|PE25300', ltp: 777, iv: 12, delta: -0.5, gamma: 0, theta: 0, oi: 0, chgOi: 0, volume: 0, intrinsic: 0, timeValue: 0 },
  }],
};

test('historical option pattern entries use each next exact-contract candle open', () => {
  const times = Array.from({ length: 6 }, (_, i) => start + i * 300);
  const spot = [
    candle(times[0], 100, 102, 99, 101),
    candle(times[1], 101, 103, 100, 102),
    candle(times[2], 100, 110, 99, 101),
    candle(times[3], 101, 102, 99, 100),
    candle(times[4], 100, 111, 99, 101),
    candle(times[5], 101, 102, 99, 100),
  ];
  const pe = times.map((time, i) => candle(time, [80, 81, 82, 91, 92, 107][i], 110, 70, 90));
  const signals = buildActionableOptionSignals(spot, chain, 65, 25300, { PE: pe });
  assert.equal(signals.length, 2);
  assert.deepEqual(signals.map((signal) => signal.optionEntry), [107, 91]);
  assert.deepEqual(signals.map((signal) => signal.optionEntryTime), [times[5], times[3]]);
  assert.notEqual(signals[0].id, signals[1].id);
});

test('historical option pattern entries are omitted when exact synchronized option candles are absent', () => {
  const spot = [
    candle(start, 100, 102, 99, 101), candle(start + 300, 101, 103, 100, 102),
    candle(start + 600, 100, 110, 99, 101), candle(start + 900, 101, 102, 99, 100),
  ];
  assert.deepEqual(buildActionableOptionSignals(spot, chain, 65, 25300), []);
  assert.deepEqual(buildActionableOptionSignals(spot, chain, 65, 25300, { PE: [candle(start + 600, 80, 82, 79, 81)] }), []);
});

test('broker outcome uses executed fill prices, not the requested price or current mark', () => {
  const trades = pairBrokerFills([
    {
      orderId: 'sell-1', tradingSymbol: 'NIFTY 25300 PE', transactionType: 'SELL', quantity: 50,
      filledQuantity: 50, orderType: 'LIMIT', price: 137, averagePrice: 135, status: 'complete', product: 'I',
      orderTimestamp: '2026-12-31T04:00:00.000Z',
    },
    {
      orderId: 'buy-1', tradingSymbol: 'NIFTY 25300 PE', transactionType: 'BUY', quantity: 50,
      filledQuantity: 50, orderType: 'LIMIT', price: 137, averagePrice: 125, status: 'complete', product: 'I',
      orderTimestamp: '2026-12-31T03:55:00.000Z',
    },
  ]);
  assert.deepEqual(trades.map(({ entryPrice, exitPrice, points, quantity }) => ({ entryPrice, exitPrice, points, quantity })), [{ entryPrice: 125, exitPrice: 135, points: 10, quantity: 50 }]);
});
