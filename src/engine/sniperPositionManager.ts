import type { Candle } from '../types/trading';
import type { SniperEngineResult, SniperOptionSide, SniperPairSignal } from './sniperPair';

export type ReversalPolicy = 'HOLD_EXISTING' | 'EXIT_ON_CONFIRMED_REVERSAL' | 'EXIT_AND_REEVALUATE' | 'EXIT_ON_OWN_INVALIDATION';
export type ProfitProtectionPolicy = 'ORIGINAL_FIXED' | 'BREAK_EVEN' | 'TARGET_TRAIL' | 'ATR_TRAIL' | 'SWING_LOW_TRAIL' | 'REVERSAL_EXIT';
export type ManagedExitReason = 'STOP_LOSS' | 'BREAK_EVEN' | 'TRAILING_STOP' | 'TARGET_2' | 'OPPOSITE_REVERSAL' | 'OWN_INVALIDATION' | 'MOMENTUM_DETERIORATION' | 'MAX_HOLD' | 'DAILY_LOSS_LIMIT' | 'SESSION_CLOSE' | 'DATA_END';

export interface PositionManagementConfig {
  policy: ProfitProtectionPolicy;
  reversalPolicy: ReversalPolicy;
  lotSize: number;
  lots?: number;
  brokeragePerOrderRs: number;
  slippagePoints: number;
  target1RewardRisk: number;
  target2RewardRisk: number;
  breakEvenAtR: number;
  trailingBufferPoints: number;
  atrPeriod: number;
  atrMultiplier: number;
  swingLookback: number;
  maxHoldingBars: number;
  maximumDailyTrades: number;
  maximumDailyLossRs: number;
  cooldownSeconds: number;
}

export const DEFAULT_POSITION_MANAGEMENT_CONFIG: PositionManagementConfig = {
  policy: 'ORIGINAL_FIXED', reversalPolicy: 'HOLD_EXISTING', lotSize: 65, lots: 1,
  brokeragePerOrderRs: 30, slippagePoints: 0.1, target1RewardRisk: 1, target2RewardRisk: 2,
  breakEvenAtR: 1, trailingBufferPoints: 1, atrPeriod: 5, atrMultiplier: 1.5,
  swingLookback: 3, maxHoldingBars: 24, maximumDailyTrades: 5,
  maximumDailyLossRs: 3000, cooldownSeconds: 900,
};

export interface PositionManagementEvent {
  kind: 'ENTRY' | 'TARGET_1' | 'TARGET_2' | 'STOP_MOVED' | 'BREAK_EVEN' | 'OPPOSITE_SIGNAL' | 'REVERSAL_EXIT' | 'INVALIDATION' | 'MOMENTUM_WARNING' | 'EXIT' | 'ENTRY_BLOCKED';
  time: number;
  price: number;
  reason: string;
  stopPrice?: number;
  signalId?: string;
}

export interface ManagedSniperTrade {
  signalId: string;
  side: SniperOptionSide;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  initialStop: number;
  finalStop: number;
  target1: number;
  target2: number;
  quantity: number;
  exitReason: ManagedExitReason;
  target1Reached: boolean;
  grossPnlRs: number;
  brokerageRs: number;
  slippageRs: number;
  statutoryChargesRs: number;
  netPnlRs: number;
  mfePoints: number;
  maePoints: number;
  stopChanges: Array<{ time: number; price: number; reason: string }>;
  events: PositionManagementEvent[];
}

export interface ManagedOpenPosition {
  signalId: string;
  side: SniperOptionSide;
  entryTime: number;
  entryPrice: number;
  currentPrice: number;
  initialStop: number;
  currentStop: number;
  target1: number;
  target2: number;
  quantity: number;
  mfePoints: number;
  maePoints: number;
  target1Reached: boolean;
  breakEvenActive: boolean;
  exitEligible: boolean;
  reversalEligible: boolean;
  unrealizedNetPnlRs: number;
}

export interface PositionManagementResult {
  trades: ManagedSniperTrade[];
  events: PositionManagementEvent[];
  openPosition: ManagedOpenPosition | null;
  netPnlRs: number;
  grossPnlRs: number;
  maxDrawdownRs: number;
  winRatePct: number;
  totalBrokerageRs: number;
  totalSlippageRs: number;
  totalStatutoryChargesRs: number;
  blockedSignals: Array<{ signalId: string; time: number; reason: string }>;
  managerState?: SniperManagerState;
  note: string;
}

/** Durable deterministic continuation state. It contains no broker credentials. */
export interface SniperManagerState {
  schemaVersion: 1;
  strategyId: 'sniper_dual_side';
  strategyVersion: string;
  configurationFingerprint: string;
  configurationSnapshot: PositionManagementConfig;
  sessionDate: string;
  initializedAt: number;
  lastProcessedAt: number;
  lastProcessedCandleTime: number;
  lastCandleCloseTime: number;
  lastSignalConfirmedAt: number | null;
  lastEntryEligibleAt: number | null;
  lastExecutionAt: number | null;
  lastProcessedEventId: string | null;
  lastProcessedSignalId: string | null;
  processedSignalIds: string[];
  position: PositionState | null;
  scheduledExit: { reason: ManagedExitReason; signal?: SniperPairSignal } | null;
  scheduledEntry: SniperPairSignal | null;
  lastEntryTime: number;
  dailyTrades: number;
  dailyNet: number;
  lastSuccessfulReconciliationAt: number | null;
}

export interface ForwardPaperExecution {
  nowSeconds: number;
  allowNewEntries: boolean;
  maximumSignalAgeSeconds: number;
  replaySignalIds: ReadonlySet<string>;
  replayEntryOverrides?: ReadonlyMap<string, { executionPrice: number; time: number }>;
  state?: SniperManagerState;
  strategyVersion?: string;
  configurationFingerprint?: string;
  workerStartedAt?: number;
  quotes: Partial<Record<SniperOptionSide, { price: number; time: number; source: 'upstox_live'; fresh: boolean }>>;
  riskCheck?: (signal: SniperPairSignal, entryExecutionPrice: number, quantity: number) => string | null;
}

export interface PositionState {
  signal: SniperPairSignal;
  side: SniperOptionSide;
  entryIndex: number;
  barsHeld: number;
  entryTime: number;
  entryRaw: number;
  entryPrice: number;
  initialStop: number;
  stop: number;
  stopReason: ManagedExitReason;
  target1: number;
  target2: number;
  quantity: number;
  mfe: number;
  mae: number;
  maxHigh: number;
  target1Reached: boolean;
  breakEvenActive: boolean;
  stopChanges: ManagedSniperTrade['stopChanges'];
  events: PositionManagementEvent[];
  momentumDownBars: number;
}

const ENTRY_TYPES = new Set(['SNIPER_BREAKOUT', 'SNIPER_RECLAIM', 'SNIPER_SUPPORT_BOUNCE', 'SNIPER_RESISTANCE_REJECTION', 'SNIPER_BEAR_TRAP', 'MOMENTUM_TRANSFER']);
const IST_OFFSET_SECONDS = 19800;
const sessionKey = (seconds: number) => new Date((seconds + IST_OFFSET_SECONDS) * 1000).toISOString().slice(0, 10);

function charges(entry: number, exit: number, quantity: number, brokerage: number, slippage: number) {
  const buy = entry * quantity;
  const sell = exit * quantity;
  const exchange = (buy + sell) * 0.0003553;
  const sebi = (buy + sell) * 0.000001;
  const stamp = buy * 0.00003;
  const stt = sell * 0.0015;
  const gst = (brokerage + exchange + sebi) * 0.18;
  return { brokerage, slippage, statutory: exchange + sebi + stamp + stt + gst };
}

/** Stop trigger that covers estimated fees/taxes as well as adverse exit slippage. */
export function costAdjustedBreakEvenTrigger(entryExecutionPrice: number, quantity: number, brokeragePerOrderRs: number, slippagePoints: number): number {
  const entryRaw = entryExecutionPrice - slippagePoints;
  let low = entryExecutionPrice;
  let high = entryExecutionPrice * 2 + 100;
  for (let iteration = 0; iteration < 60; iteration++) {
    const trigger = (low + high) / 2;
    const exitExecutionPrice = Math.max(0.05, trigger - slippagePoints);
    const costs = charges(entryExecutionPrice, exitExecutionPrice, quantity, brokeragePerOrderRs * 2, slippagePoints * quantity * 2);
    const pnl = (exitExecutionPrice - entryRaw) * quantity - costs.brokerage - costs.slippage - costs.statutory;
    if (pnl >= 0) high = trigger;
    else low = trigger;
  }
  return Number(high.toFixed(2));
}

function trueRange(candles: Candle[], index: number): number {
  const candle = candles[index];
  const previousClose = candles[index - 1]?.close ?? candle.close;
  return Math.max(candle.high - candle.low, Math.abs(candle.high - previousClose), Math.abs(candle.low - previousClose));
}

function atr(candles: Candle[], index: number, period: number): number {
  const start = Math.max(1, index - period + 1);
  const values = Array.from({ length: index - start + 1 }, (_, offset) => trueRange(candles, start + offset));
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : trueRange(candles, index);
}

function exitFill(candle: Candle, stop: number, slip: number): { raw: number; reason: 'STOP_LOSS' | 'TRAILING_STOP' } | null {
  if (candle.open <= stop) return { raw: candle.open, reason: stop > 0 ? 'TRAILING_STOP' : 'STOP_LOSS' };
  if (candle.low <= stop) return { raw: stop, reason: 'STOP_LOSS' };
  return null;
}

export function manageSniperPositions(result: SniperEngineResult, config: PositionManagementConfig, forward?: ForwardPaperExecution): PositionManagementResult {
  if (forward?.state?.position && forward.state.configurationSnapshot) config = forward.state.configurationSnapshot;
  const numericConfig = [config.lotSize, config.lots ?? 1, config.brokeragePerOrderRs, config.slippagePoints, config.target1RewardRisk, config.target2RewardRisk, config.breakEvenAtR, config.trailingBufferPoints, config.atrPeriod, config.atrMultiplier, config.swingLookback, config.maxHoldingBars, config.maximumDailyTrades, config.maximumDailyLossRs, config.cooldownSeconds];
  if (numericConfig.some((value) => !Number.isFinite(value) || value < 0) || config.target2RewardRisk < config.target1RewardRisk || config.maximumDailyTrades < 1) throw new Error('Position management settings are invalid.');
  if (!result.readiness.ready || result.bars.length < 2) return {
    trades: [], events: [], openPosition: null, netPnlRs: 0, grossPnlRs: 0, maxDrawdownRs: 0,
    winRatePct: 0, totalBrokerageRs: 0, totalSlippageRs: 0, totalStatutoryChargesRs: 0,
    blockedSignals: [], note: result.readiness.reason,
  };
  if (result.strategyMode === 'AGGRESSIVE') return {
    trades: [], events: [], openPosition: null, netPnlRs: 0, grossPnlRs: 0, maxDrawdownRs: 0,
    winRatePct: 0, totalBrokerageRs: 0, totalSlippageRs: 0, totalStatutoryChargesRs: 0,
    blockedSignals: [], note: 'Aggressive 5-minute OHLC management is unavailable; granular tick replay is required.',
  };

  const quantity = Math.max(1, Math.floor(config.lotSize)) * Math.max(1, Math.floor(config.lots ?? 1));
  const slip = Math.max(0, config.slippagePoints);
  const signalsByBar = new Map<number, SniperPairSignal[]>();
  for (const signal of result.signals) {
    if (!signal.provisional && ENTRY_TYPES.has(signal.type) && signal.bias === 'bullish') {
      signalsByBar.set(signal.barIndex, [...(signalsByBar.get(signal.barIndex) ?? []), signal]);
    }
  }
  const trades: ManagedSniperTrade[] = [];
  const events: PositionManagementEvent[] = [];
  const blockedSignals: PositionManagementResult['blockedSignals'] = [];
  const consumedSignalIds = new Set<string>();
  let position: PositionState | null = forward?.state?.position ?? null;
  const getPosition = () => position;
  let scheduledExit: { reason: ManagedExitReason; signal?: SniperPairSignal } | null = forward?.state?.scheduledExit ?? null;
  let scheduledEntry: SniperPairSignal | null = forward?.state?.scheduledEntry ?? null;
  let lastEntryTime = forward?.state?.lastEntryTime ?? -Infinity;
  let currentDay = forward?.state?.sessionDate ?? '';
  let dailyTrades = forward?.state?.dailyTrades ?? 0;
  let dailyNet = forward?.state?.dailyNet ?? 0;
  const processedSignalIds = new Set(forward?.state?.processedSignalIds ?? []);
  let lastProcessedCandleTime = forward?.state?.lastProcessedCandleTime ?? (forward ? result.bars.at(-1)?.time ?? 0 : 0);
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;

  const closePosition = (index: number, rawExit: number, reason: ManagedExitReason, exactExitTime?: number) => {
    if (!position) return;
    const exitTime = exactExitTime ?? result.bars[index].time;
    const executionExit = Math.max(0.05, rawExit - slip);
    const brokerage = config.brokeragePerOrderRs * 2;
    const slippage = slip * quantity * 2;
    const cost = charges(position.entryPrice, executionExit, quantity, brokerage, slippage);
    const gross = (rawExit - position.entryRaw) * quantity;
    const net = gross - brokerage - slippage - cost.statutory;
    const event: PositionManagementEvent = { kind: reason === 'OPPOSITE_REVERSAL' ? 'REVERSAL_EXIT' : reason === 'OWN_INVALIDATION' ? 'INVALIDATION' : 'EXIT', time: exitTime, price: executionExit, reason: `Position closed: ${reason.toLowerCase().replaceAll('_', ' ')}.` };
    position.events.push(event); events.push(event);
    trades.push({
      signalId: position.signal.id, side: position.side, entryTime: position.entryTime, exitTime,
      entryPrice: Number(position.entryPrice.toFixed(2)), exitPrice: Number(executionExit.toFixed(2)),
      initialStop: Number(position.initialStop.toFixed(2)), finalStop: Number(position.stop.toFixed(2)),
      target1: Number(position.target1.toFixed(2)), target2: Number(position.target2.toFixed(2)),
      quantity, exitReason: reason, target1Reached: position.target1Reached,
      grossPnlRs: Number(gross.toFixed(2)), brokerageRs: Number(brokerage.toFixed(2)),
      slippageRs: Number(slippage.toFixed(2)), statutoryChargesRs: Number(cost.statutory.toFixed(2)), netPnlRs: Number(net.toFixed(2)),
      mfePoints: Number(position.mfe.toFixed(2)), maePoints: Number(position.mae.toFixed(2)),
      stopChanges: position.stopChanges, events: position.events,
    });
    equity += net; peak = Math.max(peak, equity); maxDrawdown = Math.max(maxDrawdown, peak - equity); dailyNet += net;
    position = null;
  };

  /** Forward PAPER exits need a fresh quote received after entry. Candle OHLC
   * can identify an exit condition, but cannot supply a retroactive executable fill. */
  const closeForwardAtQuote = (index: number, reason: ManagedExitReason): boolean => {
    if (!forward || !position) return false;
    const quote = forward.quotes[position.side];
    if (!quote || quote.source !== 'upstox_live' || !quote.fresh || !Number.isFinite(quote.price) || quote.price <= 0
      || quote.time <= position.entryTime || quote.time > forward.nowSeconds + 5
      || (scheduledExit?.signal && quote.time < (scheduledExit.signal.confirmationTime ?? scheduledExit.signal.candleCloseTime))) {
      scheduledExit = { reason, ...(scheduledExit?.signal ? { signal: scheduledExit.signal } : {}) };
      return false;
    }
    closePosition(index, quote.price, reason, quote.time);
    return true;
  };

  const openPosition = (signal: SniperPairSignal, index: number, isScheduledReversal = false) => {
    if (processedSignalIds.has(signal.id) && !isScheduledReversal) return false;
    processedSignalIds.add(signal.id);
    const bar = result.bars[index];
    const candle = signal.optionType === 'CE' ? bar.ce : bar.pe;
    let rawEntry = candle.open;
    let entryTime = bar.time;
    if (forward && forward.replaySignalIds.has(signal.id)) {
      const recorded = forward.replayEntryOverrides?.get(signal.id);
      if (recorded && Number.isFinite(recorded.executionPrice) && recorded.executionPrice > 0) {
        rawEntry = recorded.executionPrice - slip;
        entryTime = recorded.time;
      }
    } else if (forward) {
      const quote = forward.quotes[signal.optionType];
      const confirmedAt = signal.confirmationTime ?? signal.candleCloseTime;
      if (!forward.allowNewEntries) {
        blockedSignals.push({ signalId: signal.id, time: forward.nowSeconds, reason: 'Paper engine is disarmed; signal is recorded but entry is blocked.' });
        return false;
      }
      if (!quote || quote.source !== 'upstox_live' || !quote.fresh || !Number.isFinite(quote.price) || quote.price <= 0) {
        blockedSignals.push({ signalId: signal.id, time: forward.nowSeconds, reason: 'A fresh validated Upstox option quote is required; estimated or stale premium is not eligible.' });
        return false;
      }
      const age = quote.time - confirmedAt;
      const staleWhenWorkerStarted = forward.workerStartedAt !== undefined
        && confirmedAt + forward.maximumSignalAgeSeconds < forward.workerStartedAt;
      if (staleWhenWorkerStarted || age < 0 || age > forward.maximumSignalAgeSeconds || quote.time > forward.nowSeconds + 5) {
        blockedSignals.push({ signalId: signal.id, time: forward.nowSeconds, reason: 'Confirmed Sniper setup is stale or quote timestamp precedes signal availability.' });
        return false;
      }
      rawEntry = quote.price;
      entryTime = quote.time;
    }
    const entry = rawEntry + slip;
    const initialStop = signal.invalidationLevel;
    if (entry <= initialStop) {
      blockedSignals.push({ signalId: signal.id, time: bar.time, reason: 'Next-candle open was at or below the signal stop.' });
      return false;
    }
    const entryDecisionTime = forward?.nowSeconds ?? bar.time;
    if (dailyTrades >= config.maximumDailyTrades || dailyNet <= -config.maximumDailyLossRs || entryDecisionTime - lastEntryTime < config.cooldownSeconds) {
      blockedSignals.push({ signalId: signal.id, time: bar.time, reason: dailyTrades >= config.maximumDailyTrades ? 'Daily trade limit reached.' : dailyNet <= -config.maximumDailyLossRs ? 'Daily loss limit reached.' : 'Entry cooldown is active.' });
      return false;
    }
    const risk = entry - initialStop;
    if (forward && !forward.replaySignalIds.has(signal.id)) {
      const riskReason = forward.riskCheck?.(signal, entry, quantity);
      if (riskReason) {
        blockedSignals.push({ signalId: signal.id, time: forward.nowSeconds, reason: riskReason });
        return false;
      }
    }
    const state: PositionState = {
      signal, side: signal.optionType, entryIndex: index, barsHeld: 0, entryTime,
      entryRaw: rawEntry, entryPrice: entry, initialStop, stop: initialStop, stopReason: 'STOP_LOSS',
      target1: entry + risk * config.target1RewardRisk,
      target2: Math.max(signal.targetPrice, entry + risk * config.target2RewardRisk),
      quantity, mfe: 0, mae: 0, maxHigh: entry, target1Reached: false,
      breakEvenActive: false, stopChanges: [], events: [], momentumDownBars: 0,
    };
    const event = { kind: 'ENTRY' as const, time: entryTime, price: entry, reason: forward && !forward.replaySignalIds.has(signal.id) ? `Fresh Upstox option quote after confirmed ${signal.type}.` : `Next candle open after confirmed ${signal.type}.`, stopPrice: initialStop, signalId: signal.id };
    state.events.push(event); events.push(event); position = state; dailyTrades++; lastEntryTime = entryTime;
    return true;
  };

  const forwardStartIndex = forward?.state
    ? result.bars.findIndex((bar) => bar.time > forward.state!.lastProcessedCandleTime)
    : result.bars.length;
  const startIndex = forward ? (forwardStartIndex < 0 ? result.bars.length : forwardStartIndex) : 0;
  for (let index = startIndex; index < result.bars.length; index++) {
    const bar = result.bars[index];
    lastProcessedCandleTime = Math.max(lastProcessedCandleTime, bar.time);
    const day = sessionKey(bar.time);
    if (currentDay && currentDay !== day && getPosition()) {
      if (forward) closeForwardAtQuote(index, 'SESSION_CLOSE');
      else closePosition(index - 1, (getPosition()!.side === 'CE' ? result.bars[index - 1].ce : result.bars[index - 1].pe).close, 'SESSION_CLOSE', result.bars[index - 1].time + result.timeframeSeconds);
    }
    if (day !== currentDay) { currentDay = day; dailyTrades = 0; dailyNet = 0; }

    if (getPosition() && scheduledExit) {
      const pending = scheduledExit;
      const didClose = forward
        ? closeForwardAtQuote(index, pending.reason)
        : (closePosition(index, (getPosition()!.side === 'CE' ? bar.ce : bar.pe).open, pending.reason), true);
      if (didClose) {
        if (pending.reason === 'OPPOSITE_REVERSAL' && config.reversalPolicy === 'EXIT_AND_REEVALUATE') scheduledEntry = pending.signal ?? null;
        scheduledExit = null;
      }
    }
    if (!getPosition()) {
      const scheduledId = scheduledEntry?.id;
      const candidates = [scheduledEntry, ...(signalsByBar.get(index - 1) ?? []).filter((item) => !consumedSignalIds.has(item.id) && !processedSignalIds.has(item.id))].filter((item): item is SniperPairSignal => Boolean(item));
      scheduledEntry = null;
      const seen = new Set<string>();
      for (const signal of candidates) {
        if (seen.has(signal.id)) continue;
        seen.add(signal.id);
        if (openPosition(signal, index, signal.id === scheduledId)) break;
      }
    }
    const activePosition = getPosition();
    if (!activePosition) continue;
    // A fresh quote fill can occur after this completed candle. Its OHLC must never
    // be applied to the position as though it happened after the fill.
    if (forward && activePosition.entryTime >= bar.time) continue;
    activePosition.barsHeld++;

    const candle = activePosition.side === 'CE' ? bar.ce : bar.pe;
    const stopReason = activePosition.stopReason;
    if (candle.open <= activePosition.stop) {
      if (forward) closeForwardAtQuote(index, stopReason);
      else closePosition(index, candle.open, stopReason);
      continue;
    }
    // Conservative intrabar ordering: a stop wins if both the stop and target trade in one candle.
    if (candle.low <= activePosition.stop) {
      if (forward) closeForwardAtQuote(index, stopReason);
      else closePosition(index, activePosition.stop, stopReason, bar.time + result.timeframeSeconds);
      continue;
    }
    activePosition.maxHigh = Math.max(activePosition.maxHigh, candle.high);
    activePosition.mfe = Math.max(activePosition.mfe, activePosition.maxHigh - activePosition.entryPrice);
    activePosition.mae = Math.max(activePosition.mae, activePosition.entryPrice - candle.low);
    if (candle.high >= activePosition.target1 && !activePosition.target1Reached) {
      activePosition.target1Reached = true;
      const event = { kind: 'TARGET_1' as const, time: bar.time + result.timeframeSeconds, price: activePosition.target1, reason: 'Target 1 was reached; one-lot position remains whole.' };
      activePosition.events.push(event); events.push(event);
    }
    if (candle.high >= activePosition.target2) {
      const targetEvent = { kind: 'TARGET_2' as const, time: bar.time + result.timeframeSeconds, price: activePosition.target2, reason: 'Target 2 reached; full one-lot position closed.' };
      activePosition.events.push(targetEvent); events.push(targetEvent);
      if (forward) closeForwardAtQuote(index, 'TARGET_2');
      else closePosition(index, activePosition.target2, 'TARGET_2', bar.time + result.timeframeSeconds);
      continue;
    }

    const completedAt = bar.time + result.timeframeSeconds;
    const ownMomentumDown = index > 0 && candle.close < (activePosition.side === 'CE' ? result.bars[index - 1].ce.close : result.bars[index - 1].pe.close);
    activePosition.momentumDownBars = ownMomentumDown ? activePosition.momentumDownBars + 1 : 0;
    if (activePosition.momentumDownBars === 2) {
      const event = { kind: 'MOMENTUM_WARNING' as const, time: completedAt, price: candle.close, reason: 'Two completed closes show premium momentum deterioration.' };
      activePosition.events.push(event); events.push(event);
    }
    if (config.policy === 'REVERSAL_EXIT' && activePosition.momentumDownBars >= 2) scheduledExit = { reason: 'MOMENTUM_DETERIORATION' };

    const nextStops: Array<{ value: number; reason: string; kind: PositionManagementEvent['kind'] }> = [];
    if (config.policy === 'BREAK_EVEN' && !activePosition.breakEvenActive && activePosition.maxHigh >= activePosition.entryPrice + (activePosition.entryPrice - activePosition.initialStop) * config.breakEvenAtR) {
      nextStops.push({ value: costAdjustedBreakEvenTrigger(activePosition.entryPrice, quantity, config.brokeragePerOrderRs, slip), reason: 'Cost-adjusted break-even activated.', kind: 'BREAK_EVEN' });
    }
    if (config.policy === 'TARGET_TRAIL' && activePosition.target1Reached) nextStops.push({ value: activePosition.maxHigh - config.trailingBufferPoints, reason: 'Target 1 based trailing stop advanced.', kind: 'STOP_MOVED' });
    const sideCandles = activePosition.side === 'CE' ? result.bars.map((item) => item.ce) : result.bars.map((item) => item.pe);
    if (config.policy === 'ATR_TRAIL') nextStops.push({ value: activePosition.maxHigh - atr(sideCandles, index, config.atrPeriod) * config.atrMultiplier, reason: 'ATR trailing stop advanced from completed candle data.', kind: 'STOP_MOVED' });
    if (config.policy === 'SWING_LOW_TRAIL') {
      const start = Math.max(0, index - config.swingLookback + 1);
      const swingLow = Math.min(...sideCandles.slice(start, index + 1).map((item) => item.low));
      nextStops.push({ value: swingLow - config.trailingBufferPoints, reason: 'Completed-candle swing-low stop advanced.', kind: 'STOP_MOVED' });
    }
    for (const update of nextStops) {
      const newStop = Number(update.value.toFixed(2));
      if (newStop > activePosition.stop) {
        activePosition.stop = newStop;
        activePosition.breakEvenActive ||= update.kind === 'BREAK_EVEN';
        activePosition.stopReason = update.kind === 'BREAK_EVEN' ? 'BREAK_EVEN' : 'TRAILING_STOP';
        activePosition.stopChanges.push({ time: completedAt, price: newStop, reason: update.reason });
        const event = { kind: update.kind, time: completedAt, price: newStop, reason: update.reason, stopPrice: newStop } as PositionManagementEvent;
        activePosition.events.push(event); events.push(event);
        if (candle.close <= newStop) scheduledExit = { reason: activePosition.stopReason };
      }
    }

    if (activePosition.barsHeld >= config.maxHoldingBars) scheduledExit = { reason: 'MAX_HOLD' };
    const oppositeSignals = (signalsByBar.get(index) ?? []).filter((signal) => signal.optionType !== activePosition.side);
    if (oppositeSignals.length) {
      const opposite = oppositeSignals[0];
      consumedSignalIds.add(opposite.id);
      const warning = { kind: 'OPPOSITE_SIGNAL' as const, time: completedAt, price: opposite.triggerPrice, reason: `Confirmed ${opposite.optionType} signal while holding ${activePosition.side}.`, signalId: opposite.id };
      activePosition.events.push(warning); events.push(warning);
      if (config.reversalPolicy === 'EXIT_ON_CONFIRMED_REVERSAL' || config.reversalPolicy === 'EXIT_AND_REEVALUATE') scheduledExit = { reason: 'OPPOSITE_REVERSAL', signal: opposite };
    }
    const explicitOwnInvalidation = result.signals.some((signal) => signal.optionType === activePosition.side && signal.type === 'SNIPER_INVALIDATED' && signal.barIndex === index);
    const closeLostSniper = activePosition.signal.levelSource === 'underlying'
      ? bar.underlying.close < activePosition.signal.sniperLevel
      : candle.close < activePosition.signal.sniperLevel;
    if (config.reversalPolicy === 'EXIT_ON_OWN_INVALIDATION' && (explicitOwnInvalidation || closeLostSniper)) {
      const event = { kind: 'INVALIDATION' as const, time: completedAt, price: candle.close, reason: explicitOwnInvalidation ? 'Own SNIPER setup invalidation signal confirmed.' : 'Completed premium close lost the setup SNIPER level.' };
      activePosition.events.push(event); events.push(event); scheduledExit = { reason: 'OWN_INVALIDATION' };
    }
    const markExec = Math.max(0.05, candle.close - slip);
    const markCost = charges(activePosition.entryPrice, markExec, quantity, config.brokeragePerOrderRs * 2, slip * quantity * 2);
    const markedNet = (candle.close - activePosition.entryRaw) * quantity - config.brokeragePerOrderRs * 2 - slip * quantity * 2 - markCost.statutory;
    if (dailyNet + markedNet <= -config.maximumDailyLossRs) scheduledExit = { reason: 'DAILY_LOSS_LIMIT' };
  }

  // Forward execution may act on a signal from the latest completed candle using a fresh quote.
  // OHLC replay keeps its original next-candle requirement and never enters this path.
  if (forward && !getPosition() && result.bars.length) {
    const latestIndex = result.bars.length - 1;
    const latestSignals = (signalsByBar.get(latestIndex) ?? []).filter((signal) => !consumedSignalIds.has(signal.id) && !processedSignalIds.has(signal.id));
    for (const signal of latestSignals) if (openPosition(signal, latestIndex)) break;
  }
  if (forward && getPosition() && result.bars.length) {
    const latestIndex = result.bars.length - 1;
    const opposite = (signalsByBar.get(latestIndex) ?? []).find((signal) => signal.optionType !== getPosition()!.side && !processedSignalIds.has(signal.id));
    if (opposite) {
      processedSignalIds.add(opposite.id);
      const event = { kind: 'OPPOSITE_SIGNAL' as const, time: opposite.confirmationTime ?? opposite.candleCloseTime, price: opposite.triggerPrice, reason: `Confirmed ${opposite.optionType} signal while holding ${getPosition()!.side}.`, signalId: opposite.id };
      getPosition()!.events.push(event); events.push(event);
      if (config.reversalPolicy === 'EXIT_ON_CONFIRMED_REVERSAL' || config.reversalPolicy === 'EXIT_AND_REEVALUATE') {
        const heldQuote = forward.quotes[getPosition()!.side];
        const reversalQuote = forward.quotes[opposite.optionType];
        if (heldQuote?.fresh && heldQuote.source === 'upstox_live' && heldQuote.time >= (opposite.confirmationTime ?? opposite.candleCloseTime)
          && heldQuote.time <= forward.nowSeconds + 5 && reversalQuote?.fresh && reversalQuote.source === 'upstox_live') {
          closePosition(latestIndex, heldQuote.price, 'OPPOSITE_REVERSAL', heldQuote.time);
          if (config.reversalPolicy === 'EXIT_AND_REEVALUATE') openPosition(opposite, latestIndex, true);
        } else {
          scheduledExit = { reason: 'OPPOSITE_REVERSAL', signal: opposite };
        }
      }
    }
  }

  // Resolve exits discovered from completed candles or a delayed reversal only
  // against a currently eligible quote. If that quote is unavailable, retain the
  // intent and the position; never fill at a historical candle open/close.
  if (forward && getPosition() && scheduledExit) {
    const pending = scheduledExit;
    if (closeForwardAtQuote(Math.max(0, result.bars.length - 1), pending.reason)) {
      if (pending.reason === 'OPPOSITE_REVERSAL' && config.reversalPolicy === 'EXIT_AND_REEVALUATE') scheduledEntry = pending.signal ?? null;
      scheduledExit = null;
    }
  }
  if (forward && !getPosition() && scheduledEntry && result.bars.length) {
    const pending = scheduledEntry;
    scheduledEntry = null;
    openPosition(pending, result.bars.length - 1, true);
  }

  // Process a validated quote as its own event. It can protect an existing position,
  // but no candle older than the persisted watermark is replayed on this path.
  if (forward && position) {
    const quote = forward.quotes[position.side];
    if (quote?.fresh && quote.source === 'upstox_live' && Number.isFinite(quote.price) && quote.price > 0
      && quote.time > position.entryTime && quote.time <= forward.nowSeconds + 5) {
      position.mfe = Math.max(position.mfe, quote.price - position.entryPrice);
      position.mae = Math.max(position.mae, position.entryPrice - quote.price);
      position.maxHigh = Math.max(position.maxHigh, quote.price);
      if (quote.price <= position.stop) closePosition(Math.max(0, result.bars.length - 1), quote.price, position.stopReason, quote.time);
    }
  }

  if (getPosition()) {
    const lastIndex = result.bars.length - 1;
    const lastBar = result.bars[lastIndex];
    const localHourMinute = new Date((lastBar.time + IST_OFFSET_SECONDS) * 1000).toISOString().slice(11, 16);
    if (localHourMinute === '15:25') {
      if (forward) closeForwardAtQuote(lastIndex, 'SESSION_CLOSE');
      else closePosition(lastIndex, (getPosition()!.side === 'CE' ? lastBar.ce : lastBar.pe).close, 'SESSION_CLOSE', lastBar.time + result.timeframeSeconds);
    }
  }
  const finalPosition = getPosition();
  const open = finalPosition ? (() => {
    const lastBar = result.bars.at(-1)!;
    const forwardQuote = forward?.quotes[finalPosition.side];
    const current = forward && forwardQuote?.fresh && forwardQuote.source === 'upstox_live' && forwardQuote.time >= forward.nowSeconds - 20
      ? forwardQuote.price
      : finalPosition.side === 'CE' ? lastBar.ce.close : lastBar.pe.close;
    const execExit = Math.max(0.05, current - slip);
    const brokerage = config.brokeragePerOrderRs * 2;
    const slippage = slip * quantity * 2;
    const cost = charges(finalPosition.entryPrice, execExit, quantity, brokerage, slippage);
    const unrealized = (current - finalPosition.entryRaw) * quantity - brokerage - slippage - cost.statutory;
    return { signalId: finalPosition.signal.id, side: finalPosition.side, entryTime: finalPosition.entryTime, entryPrice: finalPosition.entryPrice, currentPrice: current, initialStop: finalPosition.initialStop, currentStop: finalPosition.stop, target1: finalPosition.target1, target2: finalPosition.target2, quantity, mfePoints: finalPosition.mfe, maePoints: finalPosition.mae, target1Reached: finalPosition.target1Reached, breakEvenActive: finalPosition.breakEvenActive, exitEligible: finalPosition.stop >= current || finalPosition.momentumDownBars >= 2, reversalEligible: finalPosition.momentumDownBars >= 2, unrealizedNetPnlRs: Number(unrealized.toFixed(2)) };
  })() : null;
  const wins = trades.filter((trade) => trade.netPnlRs > 0).length;
  const lastProcessedBar = result.bars.filter((bar) => bar.time <= lastProcessedCandleTime).at(-1);
  const newestQuote = Object.entries(forward?.quotes ?? {}).filter((entry): entry is [SniperOptionSide, NonNullable<typeof entry[1]>] => Boolean(entry[1]?.fresh)).sort((a, b) => b[1].time - a[1].time)[0];
  const managerState: SniperManagerState | undefined = forward ? {
    schemaVersion: 1,
    strategyId: 'sniper_dual_side',
    strategyVersion: forward.strategyVersion ?? '1.0.0',
    configurationFingerprint: forward.configurationFingerprint ?? '',
    configurationSnapshot: config,
    sessionDate: currentDay || sessionKey(forward.nowSeconds),
    initializedAt: forward.state?.initializedAt ?? forward.nowSeconds,
    lastProcessedAt: forward.nowSeconds,
    lastProcessedCandleTime: Math.max(lastProcessedCandleTime, forward.state?.lastProcessedCandleTime ?? 0),
    lastCandleCloseTime: lastProcessedBar ? lastProcessedBar.time + result.timeframeSeconds : forward.state?.lastCandleCloseTime ?? 0,
    lastSignalConfirmedAt: [...processedSignalIds].length ? result.signals.find((signal) => signal.id === [...processedSignalIds].at(-1))?.confirmationTime ?? forward.state?.lastSignalConfirmedAt ?? null : forward.state?.lastSignalConfirmedAt ?? null,
    lastEntryEligibleAt: finalPosition?.entryTime ?? forward.state?.lastEntryEligibleAt ?? null,
    lastExecutionAt: trades.at(-1)?.exitTime ?? finalPosition?.entryTime ?? forward.state?.lastExecutionAt ?? null,
    lastProcessedEventId: newestQuote ? `quote:${newestQuote[0]}:${newestQuote[1].time}:${newestQuote[1].price.toFixed(2)}` : forward.state?.lastProcessedEventId ?? null,
    lastProcessedSignalId: [...processedSignalIds].at(-1) ?? forward.state?.lastProcessedSignalId ?? null,
    processedSignalIds: [...processedSignalIds].slice(-1000),
    position,
    scheduledExit,
    scheduledEntry,
    lastEntryTime,
    dailyTrades,
    dailyNet,
    lastSuccessfulReconciliationAt: forward.state?.lastSuccessfulReconciliationAt ?? null,
  } : undefined;
  return {
    trades, events, openPosition: open,
    netPnlRs: Number(trades.reduce((sum, trade) => sum + trade.netPnlRs, 0).toFixed(2)),
    grossPnlRs: Number(trades.reduce((sum, trade) => sum + trade.grossPnlRs, 0).toFixed(2)),
    maxDrawdownRs: Number(maxDrawdown.toFixed(2)), winRatePct: trades.length ? Number((wins / trades.length * 100).toFixed(1)) : 0,
    totalBrokerageRs: Number(trades.reduce((sum, trade) => sum + trade.brokerageRs, 0).toFixed(2)),
    totalSlippageRs: Number(trades.reduce((sum, trade) => sum + trade.slippageRs, 0).toFixed(2)),
    totalStatutoryChargesRs: Number(trades.reduce((sum, trade) => sum + trade.statutoryChargesRs, 0).toFixed(2)),
    blockedSignals,
    managerState,
    note: 'All stop changes use completed candles and apply from the next candle. Same-candle stop/target conflict resolves to the stop. Entry is next candle open; gap-through stops fill at the adverse open. One lot is never partially exited. Open positions remain marked to market when the archive ends before session close.',
  };
}
