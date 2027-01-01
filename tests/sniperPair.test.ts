import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSniperPair, backtestSniperPair, synchronizeSniperPair, type SniperPairInput } from '../src/engine/sniperPair';
import type { Candle } from '../src/types/trading';

const baseTime = Date.parse('2026-12-29T03:45:00Z') / 1000;
const candle = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, volume: 100 });
function inputFor(ceBars: Candle[], peBars: Candle[], underBars?: Candle[]): SniperPairInput {
  return {
    symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', sniperLevel: 32.9,
    settings: { strategyMode: 'BALANCED', oppositeMomentumConfirmation: false },
    timeframeSeconds: 300, asOfSeconds: baseTime + 3600,
    ce: { symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', optionType: 'CE', instrumentKey: 'NSE_FO|NIFTY29DEC25400CE', lotSize: 65, source: 'fixture', candles: ceBars },
    pe: { symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', optionType: 'PE', instrumentKey: 'NSE_FO|NIFTY29DEC25400PE', lotSize: 65, source: 'fixture', candles: peBars },
    underlying: { symbol: 'NIFTY50', source: 'fixture', candles: underBars ?? ceBars.map((bar) => candle(bar.time, 25200, 25210, 25190, 25205)) },
  };
}

test('synchronization excludes incomplete bars and rejects mismatched keys and stale data', () => {
  const bars = [candle(baseTime, 30, 31, 29, 30), candle(baseTime + 300, 30, 31, 29, 30)];
  const input = inputFor(bars, bars);
  input.asOfSeconds = baseTime + 450;
  const incomplete = synchronizeSniperPair(input);
  assert.equal(incomplete.readiness.ready, false);
  input.asOfSeconds = baseTime + 700;
  assert.equal(synchronizeSniperPair(input).readiness.commonBars, 2);
  input.ce.strike = 25200;
  assert.match(synchronizeSniperPair(input).readiness.reason, /selected symbol, strike and expiry/);
  input.ce.strike = 25400;
  input.maxStaleSeconds = 1;
  assert.match(synchronizeSniperPair(input).readiness.reason, /stale/);
});

test('lower-wick support sweeps report symmetric bear traps on the matching CE and PE', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600];
  const ce = times.map((time) => candle(time, 30, 34, 28, 33));
  const pe = [candle(times[0], 40, 41, 39, 40), candle(times[1], 34, 35, 32.5, 34.5), candle(times[2], 35, 39, 34, 38)];
  for (const side of ['CE', 'PE'] as const) {
    const pair = inputFor(side === 'CE' ? pe : ce, side === 'PE' ? pe : ce);
    const result = analyzeSniperPair(pair);
    const traps = result.signals.filter((signal) => signal.type === 'SNIPER_BEAR_TRAP');
    assert.equal(result.readiness.ready, true);
    assert.equal(traps.length, 1);
    assert.equal(traps[0].optionType, side);
    assert.equal(traps[0].strike, 25400);
    assert.equal(traps[0].sniperLevel, 32.9);
    assert.equal(traps[0].candleTime, times[1]);
  }
});

test('unaligned candles are dropped and duplicate same-candle entries are kept out of replay', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600];
  const ce = [candle(times[0], 31, 31.2, 30.9, 31), candle(times[1], 31, 34, 31, 34), candle(times[2], 34, 38, 33, 37)];
  const pe = [candle(times[0], 40, 41, 39, 40), candle(times[1], 40, 41, 39, 40), candle(times[2], 40, 41, 39, 40)];
  const input = inputFor(ce, pe);
  input.pe.candles = [pe[0], candle(times[2], 40, 41, 39, 40)];
  const synchronized = synchronizeSniperPair(input);
  assert.equal(synchronized.readiness.droppedUnalignedBars, 2);
  assert.deepEqual(synchronized.bars.map((bar) => bar.time), [times[0], times[2]]);
  input.pe.candles = pe;
  const result = analyzeSniperPair(input);
  const replay = backtestSniperPair(result, { lotSize: 65, slippagePoints: 0, brokeragePerOrderRs: 0 });
  assert.ok(replay.trades.length <= 1);
});

test('failed support and quiet sideways candles do not become bullish option entries', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600];
  const ce = [candle(times[0], 34, 35, 34, 34), candle(times[1], 34, 34.5, 30, 31), candle(times[2], 31, 32, 29, 30)];
  const pe = times.map((time) => candle(time, 40, 40.2, 39.8, 40));
  const failedSupport = analyzeSniperPair(inputFor(ce, pe));
  assert.ok(failedSupport.signals.some((signal) => signal.type === 'SNIPER_BREAKOUT' && signal.bias === 'bearish'));
  assert.equal(failedSupport.signals.some((signal) => signal.bias === 'bullish' && signal.optionType === 'CE'), false);

  const sideways = times.map((time) => candle(time, 32.9, 33, 32.8, 32.9));
  const quiet = analyzeSniperPair(inputFor(sideways, sideways));
  assert.equal(quiet.signals.length, 0);
});

test('wide expiry-style range resolves same-bar stop and target against the paper trade', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600];
  const ce = [candle(times[0], 34, 35, 33.5, 34), candle(times[1], 34, 35, 32.5, 34.5), candle(times[2], 34.5, 48, 20, 39)];
  const pe = times.map((time) => candle(time, 40, 41, 39, 40));
  const replay = backtestSniperPair(analyzeSniperPair(inputFor(ce, pe)), { lotSize: 65, slippagePoints: 0.1, brokeragePerOrderRs: 30 });
  assert.ok(replay.trades.length > 0);
  assert.equal(replay.trades[0].exitReason, 'stop');
});

test('session levels follow each candle date and omit sessions without saved levels', () => {
  const dayOne = baseTime;
  const dayTwo = Date.parse('2026-12-30T03:45:00Z') / 1000;
  const bars = [candle(dayOne, 31.9, 32, 31.9, 31.95), candle(dayOne + 300, 32, 34, 32, 34), candle(dayTwo, 32.9, 33, 32.9, 32.95), candle(dayTwo + 300, 33, 34, 33, 34)];
  const input = inputFor(bars, bars);
  input.asOfSeconds = dayTwo + 700;
  input.sniperLevelsBySession = { '2026-12-29': 32, '2026-12-30': 33 };
  const result = analyzeSniperPair(input);
  const breakouts = result.signals.filter((signal) => signal.bias === 'bullish');
  assert.deepEqual([...new Set(breakouts.map((signal) => signal.sniperLevel))], [32, 33]);
  input.sniperLevelsBySession = { '2026-12-29': 32 };
  const missing = analyzeSniperPair(input);
  assert.equal(missing.signals.some((signal) => signal.candleTime >= dayTwo), false);
});

test('paper replay enters on the next bar, charges configured costs, and caps trade at session close', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600, baseTime + 900];
  const ce = [candle(times[0], 30, 31, 29, 30), candle(times[1], 30, 36, 30, 35), candle(times[2], 35, 39, 34, 38), candle(times[3], 38, 40, 37, 39)];
  const pe = times.map((time) => candle(time, 40, 41, 39, 40));
  const result = analyzeSniperPair(inputFor(ce, pe));
  const replay = backtestSniperPair(result, { lotSize: 65, lots: 1, slippagePoints: 0.1, brokeragePerOrderRs: 30, rewardRisk: 2 });
  assert.ok(replay.trades.length > 0);
  assert.equal(replay.trades[0].entryTime, times[2]);
  assert.equal(replay.trades[0].feesRs, 60);
  assert.equal(replay.trades[0].slippageRs, 13);
  assert.ok(replay.trades[0].statutoryChargesRs > 0);
  assert.equal(replay.netPnlRs, Number((replay.grossPnlRs - replay.totalFeesRs - replay.totalSlippageRs - replay.totalStatutoryChargesRs).toFixed(2)));
  assert.ok(replay.trades.every((trade) => trade.exitReason === 'target' || trade.exitReason === 'stop' || trade.exitTime <= times[3] + 300));
  assert.match(replay.note, /Same-bar stop\/target ambiguity/);
});

test('balanced confirms on the completed reversal candle while conservative waits for its high break', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600, baseTime + 900];
  const ce = [candle(times[0], 34, 35, 33.5, 34), candle(times[1], 34, 35, 32.5, 34.5), candle(times[2], 34.5, 35, 34, 34.6), candle(times[3], 34.6, 36, 34.5, 35.5)];
  const pe = [candle(times[0], 40, 41, 39, 40), candle(times[1], 40, 40, 39, 39.5), candle(times[2], 39.5, 39.5, 38, 38.5), candle(times[3], 38.5, 38.5, 37, 37)];
  const balanced = analyzeSniperPair(inputFor(ce, pe));
  const conservativeInput = inputFor(ce, pe);
  conservativeInput.settings = { strategyMode: 'CONSERVATIVE', oppositeMomentumConfirmation: false };
  const conservative = analyzeSniperPair(conservativeInput);
  const balancedSignal = balanced.signals.find((signal) => signal.type === 'SNIPER_BEAR_TRAP' || signal.type === 'SNIPER_SUPPORT_BOUNCE');
  assert.ok(balancedSignal);
  assert.equal(balancedSignal.confirmationTime, times[1] + 300);
  assert.equal(balancedSignal.confirmationDelaySeconds, 0);
  assert.ok(conservative.signals.some((signal) => (signal.confirmationTime ?? 0) > (balancedSignal?.confirmationTime ?? 0)));
});

test('aggressive mode requires a fresh live quote and never replays OHLC-only intrabar entries', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600];
  const ce = [candle(times[0], 34, 35, 33, 34), candle(times[1], 34, 35, 33, 34), candle(times[2], 33, 35, 32, 34)];
  const pe = times.map((time) => candle(time, 40, 41, 39, 40));
  const input = inputFor(ce, pe);
  input.settings = { strategyMode: 'AGGRESSIVE' };
  input.asOfSeconds = times[2] + 60;
  input.liveTicks = { CE: { time: times[2] + 55, price: 33.5 } };
  const result = analyzeSniperPair(input);
  assert.ok(result.signals.some((signal) => signal.provisional));
  assert.equal(backtestSniperPair(result, { lotSize: 65 }).trades.length, 0);
  input.liveTicks = undefined;
  const candleOnly = analyzeSniperPair(input);
  assert.equal(candleOnly.signals.some((signal) => signal.provisional), false);
  assert.equal(backtestSniperPair(candleOnly, { lotSize: 65 }).trades.length, 0);
});

test('underlying SNIPPER levels drive CE/PE entries instead of comparing 25,100 index points to option premiums', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600, baseTime + 900];
  const ce = [
    candle(times[0], 100, 102, 98, 100),
    candle(times[1], 100, 110, 99, 108),
    candle(times[2], 108, 109, 106, 107),
    candle(times[3], 107, 109, 104, 105),
  ];
  const pe = [
    candle(times[0], 100, 102, 98, 100),
    candle(times[1], 100, 101, 94, 95),
    candle(times[2], 95, 110, 94, 108),
    candle(times[3], 108, 112, 106, 110),
  ];
  const underlying = [
    candle(times[0], 25120, 25130, 25110, 25120),
    candle(times[1], 25105, 25120, 25090, 25115),
    candle(times[2], 25190, 25210, 25175, 25180),
    candle(times[3], 25180, 25185, 25140, 25150),
  ];
  const input = inputFor(ce, pe, underlying);
  input.levelSource = 'underlying';
  input.sniperLevel = 25100;
  input.levelSet = { sniper: 25100, high1: 25200, low1: 25050, high2: 25150, low2: 25075 };
  input.settings = { strategyMode: 'BALANCED', oppositeMomentumConfirmation: false, wickBasedTouch: true };
  const result = analyzeSniperPair(input);
  assert.ok(result.signals.some((signal) => signal.optionType === 'CE' && signal.type === 'SNIPER_SUPPORT_BOUNCE' && signal.levelSource === 'underlying'));
  assert.ok(result.signals.some((signal) => signal.optionType === 'PE' && signal.type === 'SNIPER_RESISTANCE_REJECTION' && signal.sniperLevel === 25200));
  assert.ok(result.signals.every((signal) => signal.triggerPrice < 1000));
});

test('a falling PE premium alone does not create a PE buy without an underlying level confirmation', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600];
  const ce = times.map((time) => candle(time, 100, 101, 99, 100));
  const pe = [candle(times[0], 110, 111, 109, 110), candle(times[1], 110, 111, 100, 102), candle(times[2], 102, 103, 90, 92)];
  const underlying = times.map((time) => candle(time, 25150, 25160, 25140, 25150));
  const input = inputFor(ce, pe, underlying);
  input.levelSource = 'underlying';
  input.sniperLevel = 25100;
  input.levelSet = { sniper: 25100, high1: 25200, low1: 25050, high2: 25150, low2: 25075 };
  input.settings = { strategyMode: 'BALANCED', oppositeMomentumConfirmation: false };
  const result = analyzeSniperPair(input);
  assert.equal(result.signals.filter((signal) => signal.optionType === 'PE').length, 0);
});

test('underlying level setup waits for the same-session option SNIPPER premium break', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600];
  const ce = [
    candle(times[0], 100, 101, 99, 100),
    candle(times[1], 100, 104, 99, 103),
    candle(times[2], 103, 109, 102, 107),
  ];
  const pe = times.map((time) => candle(time, 100, 101, 99, 100));
  const underlying = [
    candle(times[0], 25120, 25130, 25110, 25120),
    candle(times[1], 25120, 25170, 25110, 25160),
    candle(times[2], 25160, 25190, 25150, 25180),
  ];
  const input = inputFor(ce, pe, underlying);
  input.levelSource = 'underlying';
  input.sniperLevel = 25100;
  input.premiumSniperLevel = 105;
  input.levelSet = { sniper: 25100, high1: 25200, low1: 25050, high2: 25150, low2: 25075 };
  input.settings = { strategyMode: 'BALANCED', oppositeMomentumConfirmation: false };
  const result = analyzeSniperPair(input);
  const signal = result.signals.find((item) => item.optionType === 'CE');
  assert.ok(signal);
  assert.equal(signal?.barIndex, 2);
  assert.match(signal?.confirmationReason ?? '', /saved SNIPPER value ₹105\.00/);
});

test('a PE entry requires H1/H2 rejection or L1/L2 breakdown plus a PE premium SNIPPER break', () => {
  const times = [baseTime, baseTime + 300, baseTime + 600];
  const ce = times.map((time) => candle(time, 100, 101, 99, 100));
  const pe = [
    candle(times[0], 100, 101, 99, 100),
    candle(times[1], 100, 101, 98, 99),
    candle(times[2], 99, 110, 98, 107),
  ];
  const underlying = [
    candle(times[0], 25120, 25130, 25110, 25120),
    candle(times[1], 25150, 25180, 25130, 25140),
    candle(times[2], 25140, 25155, 25120, 25130),
  ];
  const input = inputFor(ce, pe, underlying);
  input.levelSource = 'underlying';
  input.sniperLevel = 25100;
  input.premiumSniperLevel = 105;
  input.levelSet = { sniper: 25100, high1: 25200, low1: 25050, high2: 25150, low2: 25075 };
  input.settings = { strategyMode: 'BALANCED', oppositeMomentumConfirmation: false };
  const result = analyzeSniperPair(input);
  const signal = result.signals.find((item) => item.optionType === 'PE');
  assert.ok(signal);
  assert.equal(signal?.type, 'SNIPER_RESISTANCE_REJECTION');
  assert.equal(signal?.barIndex, 2);
  assert.match(signal?.confirmationReason ?? '', /saved SNIPPER value ₹105\.00/);
});
