import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { evaluateCentralRisk } from '../src/engine/riskEngine';
import { STRATEGY_REGISTRY } from '../src/engine/strategyRegistry';
import { DEFAULT_POSITION_MANAGEMENT_CONFIG, manageSniperPositions } from '../src/engine/sniperPositionManager';
import type { SniperEngineResult, SniperPairSignal } from '../src/engine/sniperPair';
import type { Candle } from '../src/types/trading';
import { LocalTradingStore } from '../src/engine/localStore';
import type { ExecutionOrderRequest } from '../src/engine/executionCoordinator';

const start = Date.parse('2026-12-29T03:45:00Z') / 1000;
const bar = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, volume: 100 });
function signal(side: 'CE' | 'PE', index: number, overrides: Partial<SniperPairSignal> = {}): SniperPairSignal {
  const time = start + index * 300;
  return {
    id: `${side}-${index}`, setupId: `${side}-${index}`, type: 'SNIPER_SUPPORT_BOUNCE', lifecycle: 'ENTRY_CONFIRMED', symbol: 'NIFTY50', strike: 25400,
    expiry: '2026-12-29', optionType: side, instrumentKey: `NSE_FO|${side}`, timestamp: time + 300, setupDetectedAt: time,
    setupCandleOpenTime: time, candleTime: time, candleOpenTime: time, candleCloseTime: time + 300,
    confirmationTime: time + 300, entryEligibleAt: time + 300, confirmationDelaySeconds: 0, provisional: false,
    timeframeSeconds: 300, barIndex: index, sniperLevel: 32.9, triggerPrice: 40, confirmationReason: 'Synthetic CE/PE support reversal fixture.',
    invalidationLevel: 30, target1Price: 46, targetPrice: 58, bias: 'bullish',
    oppositeOption: { optionType: side === 'CE' ? 'PE' : 'CE', close: 40, changePct3Bars: 0, momentumWeakening: false, lifecycle: 'WATCHING' },
    underlyingClose: 25200, ...overrides,
  };
}
function pairResult(ce: Candle[], pe: Candle[], signals: SniperPairSignal[]): SniperEngineResult {
  return { readiness: { ready: true, reason: 'fixture', commonBars: ce.length, droppedUnalignedBars: 0, source: 'fixture' },
    bars: ce.map((candle, index) => ({ time: candle.time, ce: candle, pe: pe[index], underlying: bar(candle.time, 25200, 25210, 25190, 25205) })),
    timeframeSeconds: 300, strategyMode: 'BALANCED', lifecycle: { CE: 'WATCHING', PE: 'WATCHING' }, signals };
}

test('canonical registry distinguishes premium Dual-Side Sniper from spot Trend Sniper and versions every strategy', () => {
  assert.notEqual(STRATEGY_REGISTRY.sniper.id, STRATEGY_REGISTRY.sniper_dual_side.id);
  assert.equal(STRATEGY_REGISTRY.sniper.executionBasis, 'SPOT_SIGNAL_OPTION_EXECUTION');
  assert.equal(STRATEGY_REGISTRY.sniper_dual_side.executionBasis, 'PREMIUM_PAIR');
  assert.ok(Object.values(STRATEGY_REGISTRY).every((strategy) => strategy.version === '1.0.0'));
  assert.ok(Object.keys(STRATEGY_REGISTRY).some((id) => id.startsWith('pattern_')));
});

test('central risk gate rejects stale data and respects full premium, daily loss, and portfolio caps', () => {
  const config = { availableCapitalRs: 100000, sizingMode: 'fixed_lot' as const, fixedLots: 3, riskPerTradePct: 1, maximumRiskPerTradeRs: 10000, maximumDailyLossRs: 5000, dailyProfitLockRs: 2000, maximumOpenRiskRs: 15000, maximumTradesPerDay: 4, maximumConcurrentPositions: 1, maximumConsecutiveLosses: 3, cooldownSeconds: 900, killSwitch: false };
  const context = { dataFresh: true, dailyRealizedPnlRs: 0, dailyUnrealizedPnlRs: 0, tradesToday: 0, concurrentPositions: 0, currentOpenRiskRs: 0, consecutiveLosses: 0, secondsSinceStopLoss: Number.POSITIVE_INFINITY, optionPremium: 40, lotSize: 65, requestedLots: 3 };
  const allowed = evaluateCentralRisk(config, context);
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.approvedLots, 3);
  assert.ok(allowed.maximumLossAtRiskRs >= 7800);
  assert.match(evaluateCentralRisk(config, { ...context, dataFresh: false }).reason, /Fresh validated broker data/);
  assert.match(evaluateCentralRisk(config, { ...context, dailyUnrealizedPnlRs: -5000 }).reason, /daily loss/);
  assert.match(evaluateCentralRisk(config, { ...context, currentOpenRiskRs: 14900 }).reason, /insufficient/);
});

test('forward manager executes only fresh signals and advances CE-to-PE once without replaying old candles', () => {
  const times = [start, start + 300];
  const ce = times.map((time) => bar(time, 40, 43, 38, 42));
  const pe = times.map((time) => bar(time, 35, 38, 33, 36));
  const ceReclaim = signal('CE', 1, { id: 'CE-reclaim', confirmationTime: times[1] + 300, candleCloseTime: times[1] + 300, invalidationLevel: 30 });
  const peReversal = signal('PE', 1, { id: 'PE-support-reversal', confirmationTime: times[1] + 300, candleCloseTime: times[1] + 300, invalidationLevel: 30, triggerPrice: 35 });
  const config = { ...DEFAULT_POSITION_MANAGEMENT_CONFIG, lotSize: 65, lots: 1, cooldownSeconds: 0, reversalPolicy: 'EXIT_AND_REEVALUATE' as const };
  const now = times[1] + 310;
  const first = manageSniperPositions(pairResult(ce, pe, [ceReclaim]), config, {
    nowSeconds: now, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), workerStartedAt: now - 20,
    quotes: { CE: { price: 42, time: now, source: 'upstox_live', fresh: true } }, riskCheck: () => null,
  });
  assert.equal(first.trades.length, 0);
  assert.equal(first.openPosition?.side, 'CE');
  assert.equal(first.openPosition?.entryTime, now);
  assert.equal(first.managerState?.lastProcessedCandleTime, times[1]);

  let riskChecks = 0;
  const reversal = manageSniperPositions(pairResult(ce, pe, [ceReclaim, peReversal]), config, {
    nowSeconds: now + 1, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), state: first.managerState,
    quotes: { CE: { price: 42, time: now + 1, source: 'upstox_live', fresh: true }, PE: { price: 35, time: now + 1, source: 'upstox_live', fresh: true } }, riskCheck: () => { riskChecks++; return null; },
  });
  assert.equal(reversal.trades.length, 1);
  assert.equal(reversal.trades[0].exitReason, 'OPPOSITE_REVERSAL');
  assert.equal(reversal.openPosition?.side, 'PE');
  assert.equal(reversal.openPosition?.entryTime, now + 1);
  assert.equal(riskChecks, 1);

  const repeated = manageSniperPositions(pairResult(ce, pe, [ceReclaim, peReversal]), config, {
    nowSeconds: now + 2, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), state: reversal.managerState,
    quotes: { CE: { price: 42, time: now + 2, source: 'upstox_live', fresh: true }, PE: { price: 35, time: now + 2, source: 'upstox_live', fresh: true } }, riskCheck: () => { riskChecks++; return null; },
  });
  assert.equal(repeated.trades.length, 0, JSON.stringify({ trades: repeated.trades, state: repeated.managerState }));
  assert.equal(repeated.openPosition?.side, 'PE');
  assert.equal(riskChecks, 1);
  assert.ok(reversal.events.some((event) => event.kind === 'OPPOSITE_SIGNAL'));
});

test('forward manager does not execute stale historical warm-up signals after worker start', () => {
  const times = [start, start + 300];
  const candles = times.map((time) => bar(time, 40, 43, 38, 42));
  const staleSignal = signal('CE', 1, { id: 'stale-warmup', confirmationTime: start + 300 });
  const now = start + 1000;
  const result = manageSniperPositions(pairResult(candles, candles, [staleSignal]), { ...DEFAULT_POSITION_MANAGEMENT_CONFIG, cooldownSeconds: 0 }, {
    nowSeconds: now, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), workerStartedAt: now - 5,
    quotes: { CE: { price: 42, time: now, source: 'upstox_live', fresh: true } },
  });
  assert.equal(result.openPosition, null);
  assert.match(result.blockedSignals[0].reason, /stale/);
});

test('forward manager preserves trailing stop across repeated scans and applies only newly completed bars', () => {
  const times = [start, start + 300];
  const candles = times.map((time) => bar(time, 40, 43, 38, 42));
  const setup = signal('CE', 1, { id: 'trail-once', confirmationTime: times[1] + 300 });
  const config = { ...DEFAULT_POSITION_MANAGEMENT_CONFIG, policy: 'TARGET_TRAIL' as const, lotSize: 65, cooldownSeconds: 0 };
  const now = times[1] + 310;
  const entered = manageSniperPositions(pairResult(candles, candles, [setup]), config, {
    nowSeconds: now, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), quotes: { CE: { price: 42, time: now, source: 'upstox_live', fresh: true } },
  });
  const nextCandles = [...candles, bar(times[1] + 300, 43, 46, 42, 44), bar(times[1] + 600, 44, 60, 43, 60)];
  const advanced = manageSniperPositions(pairResult(nextCandles, nextCandles, [setup]), config, {
    nowSeconds: now + 301, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), state: entered.managerState,
    quotes: { CE: { price: 60, time: now + 301, source: 'upstox_live', fresh: true } },
  });
  assert.equal(advanced.openPosition?.currentStop, 59);
  const repeated = manageSniperPositions(pairResult(nextCandles, nextCandles, [setup]), config, {
    nowSeconds: now + 302, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), state: advanced.managerState,
    quotes: { CE: { price: 60, time: now + 302, source: 'upstox_live', fresh: true } },
  });
  assert.equal(repeated.trades.length, 0, JSON.stringify({ trades: repeated.trades, state: repeated.managerState }));
  assert.equal(repeated.openPosition?.currentStop, 59);
  assert.equal(repeated.managerState?.position?.barsHeld, advanced.managerState?.position?.barsHeld);
});

test('forward manager handles the symmetric PE-to-CE reversal through independent risk approval', () => {
  const times = [start, start + 300];
  const candles = times.map((time) => bar(time, 40, 43, 38, 42));
  const pe = signal('PE', 1, { id: 'PE-first', confirmationTime: times[1] + 300 });
  const ce = signal('CE', 1, { id: 'CE-reversal', confirmationTime: times[1] + 300 });
  const config = { ...DEFAULT_POSITION_MANAGEMENT_CONFIG, lotSize: 65, cooldownSeconds: 0, reversalPolicy: 'EXIT_AND_REEVALUATE' as const };
  const now = times[1] + 310;
  const first = manageSniperPositions(pairResult(candles, candles, [pe]), config, { nowSeconds: now, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), quotes: { PE: { price: 42, time: now, source: 'upstox_live', fresh: true } } });
  let approvals = 0;
  const reversal = manageSniperPositions(pairResult(candles, candles, [pe, ce]), config, {
    nowSeconds: now + 1, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), state: first.managerState,
    quotes: { PE: { price: 42, time: now + 1, source: 'upstox_live', fresh: true }, CE: { price: 42, time: now + 1, source: 'upstox_live', fresh: true } }, riskCheck: () => { approvals++; return null; },
  });
  assert.equal(reversal.trades[0]?.side, 'PE');
  assert.equal(reversal.trades[0]?.exitReason, 'OPPOSITE_REVERSAL');
  assert.equal(reversal.openPosition?.side, 'CE');
  assert.equal(approvals, 1);
});

test('forward delayed reversal waits for a fresh quote and never fills from a later candle open', () => {
  const times = [start, start + 300, start + 600, start + 900];
  const ce = times.map((time, index) => bar(time, 40 + index, 45 + index, 35 + index, 42 + index));
  const pe = times.map((time, index) => bar(time, 35 + index, 39 + index, 32 + index, 36 + index));
  const ceSetup = signal('CE', 1, { id: 'CE-entry-delayed-exit', confirmationTime: times[1] + 300 });
  const peSetup = signal('PE', 2, { id: 'PE-delayed-reversal', confirmationTime: times[2] + 300 });
  const config = { ...DEFAULT_POSITION_MANAGEMENT_CONFIG, cooldownSeconds: 0, reversalPolicy: 'EXIT_AND_REEVALUATE' as const };
  const firstNow = times[1] + 310;
  const entered = manageSniperPositions(pairResult(ce.slice(0, 2), pe.slice(0, 2), [ceSetup]), config, {
    nowSeconds: firstNow, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), workerStartedAt: firstNow - 5,
    quotes: { CE: { price: 42, time: firstNow, source: 'upstox_live', fresh: true } }, riskCheck: () => null,
  });
  assert.equal(entered.openPosition?.side, 'CE');

  const confirmAt = peSetup.confirmationTime!;
  const beforeConfirm = manageSniperPositions(pairResult(ce.slice(0, 3), pe.slice(0, 3), [ceSetup, peSetup]), config, {
    nowSeconds: confirmAt + 1, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), state: entered.managerState,
    quotes: {
      CE: { price: 43, time: confirmAt - 1, source: 'upstox_live', fresh: true },
      PE: { price: 36, time: confirmAt - 1, source: 'upstox_live', fresh: true },
    }, riskCheck: () => null,
  });
  assert.equal(beforeConfirm.trades.length, 0);
  assert.equal(beforeConfirm.openPosition?.side, 'CE');
  assert.equal(beforeConfirm.managerState?.scheduledExit?.reason, 'OPPOSITE_REVERSAL');

  const eligibleAt = confirmAt + 10;
  let approvals = 0;
  const afterRestart = manageSniperPositions(pairResult(ce, pe, [ceSetup, peSetup]), config, {
    nowSeconds: eligibleAt, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), state: beforeConfirm.managerState,
    quotes: {
      CE: { price: 44, time: eligibleAt, source: 'upstox_live', fresh: true },
      PE: { price: 37, time: eligibleAt, source: 'upstox_live', fresh: true },
    }, riskCheck: () => { approvals++; return null; },
  });
  assert.equal(afterRestart.trades.length, 1);
  assert.equal(afterRestart.trades[0].side, 'CE');
  assert.equal(afterRestart.trades[0].exitTime, eligibleAt);
  assert.equal(afterRestart.trades[0].exitPrice, 43.9);
  assert.equal(afterRestart.openPosition?.side, 'PE');
  assert.equal(afterRestart.openPosition?.entryTime, eligibleAt);
  assert.equal(approvals, 1);
});

test('forward manager rejects provisional, disarmed, and stale premium setups without replay fills', () => {
  const times = [start, start + 300];
  const ce = times.map((time) => bar(time, 40, 43, 39, 42));
  const pe = times.map((time) => bar(time, 50, 51, 49, 50));
  const setup = signal('CE', 1, { id: 'new-setup' });
  const input = pairResult(ce, pe, [setup]);
  const baseConfig = { ...DEFAULT_POSITION_MANAGEMENT_CONFIG, lotSize: 65, cooldownSeconds: 0 };
  const disarmed = manageSniperPositions(input, baseConfig, { nowSeconds: setup.confirmationTime! + 10, allowNewEntries: false, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), quotes: { CE: { price: 42, time: setup.confirmationTime! + 10, source: 'upstox_live', fresh: true } } });
  assert.equal(disarmed.openPosition, null);
  assert.match(disarmed.blockedSignals[0].reason, /disarmed/);
  const stale = manageSniperPositions(input, baseConfig, { nowSeconds: setup.confirmationTime! + 400, allowNewEntries: true, maximumSignalAgeSeconds: 300, replaySignalIds: new Set(), quotes: { CE: { price: 42, time: setup.confirmationTime! + 400, source: 'upstox_live', fresh: false } } });
  assert.equal(stale.openPosition, null);
  assert.match(stale.blockedSignals[0].reason, /fresh validated Upstox/);
});

test('Phase 5 performance is ledger-only, derives metrics from closed records, and stays unavailable when no trade exists', () => {
  const emptyDirectory = mkdtempSync(path.join(tmpdir(), 'niftydesk-phase5-empty-'));
  const empty = new LocalTradingStore(emptyDirectory);
  try {
    const emptyPerformance = empty.canonicalPerformance() as { paper: { winRatePct: number | null; expectancyRs: number | null; maxDrawdownRs: number | null } };
    assert.equal(emptyPerformance.paper.winRatePct, null);
    assert.equal(emptyPerformance.paper.expectancyRs, null);
    assert.equal(emptyPerformance.paper.maxDrawdownRs, null);
  } finally { empty.close(); rmSync(emptyDirectory, { recursive: true, force: true }); }

  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-phase5-ledger-'));
  const store = new LocalTradingStore(directory);
  try {
    const lease = store.acquireFencedWorkerLease('phase5-test-worker');
    assert.ok(lease);
    const request: ExecutionOrderRequest = {
      idempotencyKey: 'phase5-ledger-order-001', signalId: 'phase5-ledger-signal', strategyId: 'sniper_dual_side', mode: 'AUTOMATED_PAPER',
      symbol: 'NIFTY50', tradingSymbol: 'NIFTY 05 Jan 25100 Call', instrumentKey: 'NSE_FO|phase5', optionType: 'CE', strike: 25100,
      expiry: '2027-01-05', side: 'BUY', quantity: 65, lots: 1, lotSize: 65, requestedPrice: 100, fillPrice: 100, createdAt: 1798800000,
      source: 'SIGNAL', dataSource: 'UPSTOX_LIVE',
    };
    const order = store.createCanonicalPaperOrder(request, lease);
    store.saveAlgoSnapshot({ config: { mode: 'paper', armed: true, strategies: ['sniper_dual_side'] }, positions: [{
      id: order.positionId, orderId: order.orderId, provenance: 'PHASE4_COORDINATOR', status: 'closed', signalId: request.signalId,
      strategyId: request.strategyId, strategyName: 'Dual-Side Sniper', optionType: 'CE', tradingSymbol: request.tradingSymbol,
      quantity: 65, entryTime: 1798800000, entryOptionPrice: 100, exitOptionPrice: 125, exitTime: 1798800300,
      grossPnlRs: 1625, netPnlRs: 1625, exitReason: 'target',
    }], logs: [] }, lease);
    const performance = store.canonicalPerformance() as { paper: { trades: number; open: number; realizedPnlRs: number; winRatePct: number; profitFactor: number | null; expectancyRs: number | null; averageDurationSeconds: number | null }; breakdown: { optionType: Array<{ name: string; trades: number; netPnlRs: number }> } };
    assert.deepEqual(performance.paper, { trades: 1, open: 0, realizedPnlRs: 1625, unrealizedPnlRs: 0, netPnlRs: 1625, winRatePct: 100, losses: 0, profitFactor: null, expectancyRs: 1625, maxDrawdownRs: 0, averageDurationSeconds: 300 });
    assert.equal(performance.breakdown.optionType[0].name, 'CE');
    assert.equal(store.listCanonicalOrders().length, 2);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
