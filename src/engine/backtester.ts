import type {
  BacktestMetrics,
  BacktestResult,
  Candle,
  EquityPoint,
  StrategyId,
  StrategyParameters,
  StrategySignal,
  TradeRecord,
} from '../types/trading';
import { STRATEGY_META } from '../types/trading';
import { getIstDateKey, getIstMinutesFromOpen } from './indicators';

const INTRADAY_SQUAREOFF_MINUTES = 360; // 15:15 IST (matches Algo Desk autoSquareOffMinutes)

function detectIsIntraday(candles: Candle[]): boolean {
  if (candles.length < 3) return false;
  const diffs: number[] = [];
  for (let i = 1; i < Math.min(candles.length, 15); i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return false;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] < 43200; // < 12h median spacing
}

/**
 * Strict bar-by-bar backtest engine with conservative SL-first tie-breaking
 * when both Stop Loss and Target occur inside the same candle.
 */
export function runBacktest(
  candles: Candle[],
  signals: StrategySignal[],
  params: StrategyParameters,
  lotSize: number,
  enabledStrategies: StrategyId[]
): BacktestResult {
  const activeSet = new Set(enabledStrategies);
  const filteredSignals = signals
    .filter((s) => activeSet.has(s.strategyId))
    .sort((a, b) => a.barIndex - b.barIndex || b.quality - a.quality);

  const trades: TradeRecord[] = [];
  const equityCurve: EquityPoint[] = [];

  let equity = params.capital;
  let peakEquity = equity;
  let maxDrawdownRs = 0;
  let maxDrawdownPct = 0;
  let lastExitBar = -1;
  const isIntraday = detectIsIntraday(candles);

  if (candles.length > 0) {
    equityCurve.push({ time: candles[0].time, equity, drawdownPct: 0 });
  }

  for (const sig of filteredSignals) {
    // One active position at a time for clean portfolio simulation
    if (sig.barIndex <= lastExitBar) continue;
    if (sig.barIndex >= candles.length - 1) continue;

    const slip = params.slippagePoints;
    const entryPrice = sig.direction === 'long' ? sig.entryPrice + slip : sig.entryPrice - slip;
    let activeSl = sig.stopLoss;
    const tp = sig.takeProfit;
    const initialRiskPts =
      sig.direction === 'long' ? entryPrice - sig.stopLoss : sig.stopLoss - entryPrice;

    if (!Number.isFinite(initialRiskPts) || initialRiskPts <= 1) continue;

    // Position sizing: fixed Nifty lots OR risk-% of current capital
    let quantity: number;
    if (params.sizingMode === 'fixed_lot') {
      quantity = Math.max(lotSize, params.lots * lotSize);
    } else {
      const riskAmount = equity * (params.riskPerTradePct / 100);
      const rawQty = Math.floor(riskAmount / initialRiskPts);
      const lotCount = Math.max(1, Math.floor(rawQty / lotSize));
      quantity = lotCount * lotSize;
    }

    let exitIndex = candles.length - 1;
    let exitPrice = candles[exitIndex].close;
    let exitReason: TradeRecord['exitReason'] = 'open_exit';
    let breakevenArmed = false;

    const oneRPrice =
      sig.direction === 'long' ? entryPrice + initialRiskPts : entryPrice - initialRiskPts;

    const entryDay = isIntraday ? getIstDateKey(sig.time) : '';

    for (let j = sig.barIndex + 1; j < candles.length; j++) {
      const bar = candles[j];

      if (isIntraday && getIstDateKey(bar.time) !== entryDay) {
        // Close at the final bar of the entry session so intraday strategies never hold overnight
        exitIndex = j - 1;
        exitPrice = candles[exitIndex].close;
        exitReason = 'eod_close';
        break;
      }

      if (sig.direction === 'long') {
        // Conservative ordering: verify SL hit before TP inside same bar
        if (bar.low <= activeSl) {
          exitIndex = j;
          exitPrice = activeSl - slip * 0.5;
          exitReason = 'stop_loss';
          break;
        }
        if (bar.high >= tp) {
          exitIndex = j;
          exitPrice = tp;
          exitReason = 'target';
          break;
        }
        if (params.breakevenAtOneR && !breakevenArmed && bar.high >= oneRPrice) {
          activeSl = entryPrice + slip * 0.5;
          breakevenArmed = true;
        }
      } else {
        if (bar.high >= activeSl) {
          exitIndex = j;
          exitPrice = activeSl + slip * 0.5;
          exitReason = 'stop_loss';
          break;
        }
        if (bar.low <= tp) {
          exitIndex = j;
          exitPrice = tp;
          exitReason = 'target';
          break;
        }
        if (params.breakevenAtOneR && !breakevenArmed && bar.low <= oneRPrice) {
          activeSl = entryPrice - slip * 0.5;
          breakevenArmed = true;
        }
      }

      if (isIntraday && getIstMinutesFromOpen(bar.time) >= INTRADAY_SQUAREOFF_MINUTES) {
        exitIndex = j;
        exitPrice = bar.close;
        exitReason = 'eod_close';
        break;
      }
    }

    const points =
      sig.direction === 'long' ? exitPrice - entryPrice : entryPrice - exitPrice;
    const grossPnl = points * quantity;
    const brokerage = params.brokeragePerTrade;
    const netPnl = grossPnl - brokerage;
    const rMultiple = points / initialRiskPts;

    const outcome: TradeRecord['outcome'] =
      Math.abs(netPnl) <= brokerage * 1.25
        ? 'breakeven'
        : netPnl > 0
        ? 'win'
        : 'loss';

    equity += netPnl;
    if (equity > peakEquity) peakEquity = equity;
    const ddRs = peakEquity - equity;
    const ddPct = peakEquity > 0 ? (ddRs / peakEquity) * 100 : 0;
    if (ddRs > maxDrawdownRs) maxDrawdownRs = ddRs;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    equityCurve.push({
      time: candles[exitIndex].time,
      equity: Number(equity.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(2)),
    });

    trades.push({
      id: `tr-${trades.length + 1}`,
      signalId: sig.id,
      strategyId: sig.strategyId,
      strategyName: sig.strategyName,
      direction: sig.direction,
      entryIndex: sig.barIndex,
      exitIndex,
      entryTime: sig.time,
      exitTime: candles[exitIndex].time,
      entryPrice: Number(entryPrice.toFixed(2)),
      exitPrice: Number(exitPrice.toFixed(2)),
      stopLoss: Number(sig.stopLoss.toFixed(2)),
      takeProfit: Number(tp.toFixed(2)),
      quantity,
      points: Number(points.toFixed(2)),
      grossPnl: Number(grossPnl.toFixed(2)),
      brokerage: Number(brokerage.toFixed(2)),
      netPnl: Number(netPnl.toFixed(2)),
      rMultiple: Number(rMultiple.toFixed(2)),
      outcome,
      exitReason,
      reason: sig.reason,
      barsHeld: exitIndex - sig.barIndex,
    });

    lastExitBar = exitIndex;
  }

  const winsArr = trades.filter((t) => t.outcome === 'win');
  const lossArr = trades.filter((t) => t.outcome === 'loss');
  const beArr = trades.filter((t) => t.outcome === 'breakeven');

  const grossProfit = winsArr.reduce((acc, t) => acc + t.grossPnl, 0);
  const netProfit = winsArr.reduce((acc, t) => acc + t.netPnl, 0);
  const grossLossAbs = Math.abs(lossArr.reduce((acc, t) => acc + t.netPnl, 0));
  const grossLoss = Math.abs(lossArr.reduce((acc, t) => acc + t.grossPnl, 0));
  const totalBrokerage = trades.reduce((acc, t) => acc + t.brokerage, 0);
  const netPnl = trades.reduce((acc, t) => acc + t.netPnl, 0);

  const decisiveTrades = winsArr.length + lossArr.length;
  const winRate = decisiveTrades > 0 ? (winsArr.length / decisiveTrades) * 100 : 0;
  const allTradeWinRate = trades.length > 0 ? (winsArr.length / trades.length) * 100 : 0;
  const profitFactor =
    grossLossAbs > 0 ? netProfit / grossLossAbs : netProfit > 0 ? 9.99 : 0;

  const avgWinRs = winsArr.length > 0 ? netProfit / winsArr.length : 0;
  const avgLossRs = lossArr.length > 0 ? grossLossAbs / lossArr.length : 0;
  const avgRMultiple =
    trades.length > 0 ? trades.reduce((acc, t) => acc + t.rMultiple, 0) / trades.length : 0;
  const expectancyRs = trades.length > 0 ? netPnl / trades.length : 0;
  const avgBarsHeld =
    trades.length > 0 ? trades.reduce((acc, t) => acc + t.barsHeld, 0) / trades.length : 0;

  // Sharpe approximation across per-trade returns
  let sharpeRatio = 0;
  if (trades.length >= 3) {
    const returns = trades.map((t) => t.netPnl / params.capital);
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance =
      returns.reduce((a, r) => a + Math.pow(r - mean, 2), 0) / (returns.length - 1);
    const std = Math.sqrt(variance);
    if (std > 0) {
      sharpeRatio = (mean / std) * Math.sqrt(Math.min(trades.length, 252));
    }
  }

  let longestWinStreak = 0;
  let longestLossStreak = 0;
  let curW = 0;
  let curL = 0;
  for (const t of trades) {
    if (t.outcome === 'win') {
      curW++;
      curL = 0;
      if (curW > longestWinStreak) longestWinStreak = curW;
    } else if (t.outcome === 'loss') {
      curL++;
      curW = 0;
      if (curL > longestLossStreak) longestLossStreak = curL;
    }
  }

  const metrics: BacktestMetrics = {
    totalTrades: trades.length,
    wins: winsArr.length,
    losses: lossArr.length,
    breakevens: beArr.length,
    winRate: Number(winRate.toFixed(1)),
    allTradeWinRate: Number(allTradeWinRate.toFixed(1)),
    nonBreakevenWinRate: Number(winRate.toFixed(1)),
    profitFactor: Number(profitFactor.toFixed(2)),
    netPnl: Number(netPnl.toFixed(2)),
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number((-grossLoss).toFixed(2)),
    totalBrokerage: Number(totalBrokerage.toFixed(2)),
    returnPct: Number(((netPnl / params.capital) * 100).toFixed(2)),
    maxDrawdownRs: Number(maxDrawdownRs.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    avgWinRs: Number(avgWinRs.toFixed(0)),
    avgLossRs: Number(avgLossRs.toFixed(0)),
    avgRMultiple: Number(avgRMultiple.toFixed(2)),
    expectancyRs: Number(expectancyRs.toFixed(0)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    avgBarsHeld: Number(avgBarsHeld.toFixed(1)),
    longestWinStreak,
    longestLossStreak,
  };

  // Breakdown computing each trend strategy standalone on the same bars
  const allStrategyIds: StrategyId[] = ['vwap_orb', 'order_blocks', 'sniper'];

  const byStrategy = allStrategyIds.map((id) => {
    const subSignals = signals.filter((s) => s.strategyId === id);
    if (subSignals.length === 0) {
      return {
        strategyId: id,
        name: STRATEGY_META[id].name,
        trades: 0,
        winRate: 0,
        nonBreakevenWinRate: 0,
        profitFactor: 0,
        netPnl: 0,
        avgR: 0,
      };
    }
    if (enabledStrategies.length === 1 && enabledStrategies[0] === id) {
      return {
        strategyId: id,
        name: STRATEGY_META[id].name,
        trades: metrics.totalTrades,
        winRate: metrics.winRate,
        nonBreakevenWinRate: metrics.nonBreakevenWinRate,
        profitFactor: metrics.profitFactor,
        netPnl: metrics.netPnl,
        avgR: metrics.avgRMultiple,
      };
    }
    const solo = runBacktestSolo(candles, subSignals, params, lotSize);
    return {
      strategyId: id,
      name: STRATEGY_META[id].name,
      trades: solo.trades,
      winRate: solo.winRate,
      nonBreakevenWinRate: solo.winRate,
      profitFactor: solo.profitFactor,
      netPnl: solo.netPnl,
      avgR: solo.avgR,
    };
  });

  return {
    metrics,
    trades,
    equityCurve,
    byStrategy,
  };
}

function runBacktestSolo(
  candles: Candle[],
  signals: StrategySignal[],
  params: StrategyParameters,
  lotSize: number
) {
  const strategyId = signals[0]?.strategyId;
  if (!strategyId) return { trades: 0, winRate: 0, profitFactor: 0, netPnl: 0, avgR: 0 };
  const metrics = runBacktest(candles, signals, params, lotSize, [strategyId]).metrics;
  return {
    trades: metrics.totalTrades,
    winRate: metrics.nonBreakevenWinRate,
    profitFactor: metrics.profitFactor,
    netPnl: metrics.netPnl,
    avgR: metrics.avgRMultiple,
  };
}
