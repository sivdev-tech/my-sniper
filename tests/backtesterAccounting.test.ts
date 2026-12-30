import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBacktest } from '../src/engine/backtester';
import type { Candle, StrategyParameters, StrategySignal } from '../src/types/trading';

test('backtest win-rate denominators and ledger totals reconcile including breakeven', () => {
  const baseTime = Date.parse('2026-12-29T03:45:00Z') / 1000;
  const candles: Candle[] = [
    { time: baseTime, open: 100, high: 101, low: 99, close: 100, volume: 10 },
    { time: baseTime + 300, open: 100, high: 111, low: 99, close: 110, volume: 10 },
    { time: baseTime + 600, open: 100, high: 101, low: 99, close: 100, volume: 10 },
    { time: baseTime + 900, open: 100, high: 101, low: 94, close: 95, volume: 10 },
    { time: baseTime + 1200, open: 100, high: 101, low: 99, close: 100, volume: 10 },
    { time: baseTime + 1500, open: 100, high: 102, low: 99, close: 100, volume: 10 },
    { time: baseTime + 1800, open: 100, high: 102, low: 99, close: 102, volume: 10 },
  ];
  const makeSignal = (id: string, barIndex: number): StrategySignal => ({
    id,
    strategyId: 'sniper',
    strategyName: 'Trend Sniper Pullback',
    direction: 'long',
    barIndex,
    time: candles[barIndex].time,
    entryPrice: 100,
    stopLoss: 95,
    takeProfit: 110,
    riskPoints: 5,
    rewardPoints: 10,
    rrRatio: 2,
    quality: 1,
    reason: 'Accounting fixture',
  });
  const params: StrategyParameters = {
    vpBins: 20,
    vpValueAreaPct: 70,
    obDisplacementAtr: 1.5,
    obMaxBarsToMitigate: 20,
    sniperSwingLength: 6,
    sniperTargetRR: 2,
    sniperRequireEmaFilter: false,
    orbMinutes: 15,
    orbVolumeMultiplier: 1.2,
    capital: 50000,
    riskPerTradePct: 1,
    sizingMode: 'fixed_lot',
    lots: 1,
    brokeragePerTrade: 2,
    slippagePoints: 0,
    breakevenAtOneR: false,
  };
  const result = runBacktest(
    candles,
    [makeSignal('win', 0), makeSignal('loss', 2), makeSignal('flat', 4)],
    params,
    1,
    ['sniper']
  );

  assert.deepEqual(result.trades.map((trade) => trade.outcome), ['win', 'loss', 'breakeven']);
  assert.equal(result.metrics.allTradeWinRate, 33.3);
  assert.equal(result.metrics.nonBreakevenWinRate, 50);
  assert.equal(result.metrics.winRate, 50);
  assert.equal(result.metrics.grossProfit, 10);
  assert.equal(result.metrics.grossLoss, -5);
  assert.equal(result.metrics.totalBrokerage, 6);
  assert.equal(result.metrics.netPnl, 1);
  assert.equal(result.equityCurve.at(-1)?.equity, params.capital + result.metrics.netPnl);
  assert.equal(result.byStrategy[2].netPnl, result.metrics.netPnl);
  assert.equal(result.byStrategy[2].trades, result.metrics.totalTrades);
});
