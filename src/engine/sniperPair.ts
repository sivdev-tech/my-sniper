import type { Candle, OptionSymbolId } from '../types/trading';

export type SniperOptionSide = 'CE' | 'PE';
export type SniperStrategyMode = 'AGGRESSIVE' | 'BALANCED' | 'CONSERVATIVE';
export type SniperLifecycle =
  | 'WATCHING'
  | 'APPROACHING_SNIPER'
  | 'SNIPER_TOUCHED'
  | 'EARLY_WARNING'
  | 'RECLAIM_DETECTED'
  | 'CANDLE_CONFIRMED'
  | 'STRONG_CONFIRMED'
  | 'ENTRY_ELIGIBLE'
  | 'STOP_LOSS_HIT'
  | 'TARGET_1_HIT'
  | 'TARGET_2_HIT'
  | 'TRAILING_EXIT'
  | 'TOUCH_DETECTED'
  | 'BREAKOUT_DETECTED'
  | 'FALSE_BREAKOUT'
  | 'RECLAIM_DETECTED'
  | 'CONFIRMATION_PENDING'
  | 'ENTRY_CONFIRMED'
  | 'TARGET_HIT'
  | 'INVALIDATED'
  | 'EXITED';

export type SniperSignalType =
  | 'SNIPER_BREAKOUT'
  | 'SNIPER_RECLAIM'
  | 'SNIPER_SUPPORT_BOUNCE'
  | 'SNIPER_RESISTANCE_REJECTION'
  | 'SNIPER_BEAR_TRAP'
  | 'SNIPER_BULL_TRAP'
  | 'MOMENTUM_TRANSFER'
  | 'SNIPER_INVALIDATED';

export type SniperDataSource = 'upstox_live' | 'historical' | 'fixture' | 'modelled_from_spot';

export interface SniperContractRef {
  symbol: OptionSymbolId;
  strike: number;
  expiry: string;
  optionType: SniperOptionSide;
  instrumentKey: string;
  lotSize: number;
}

export interface SniperContractSeries extends SniperContractRef {
  source: SniperDataSource;
  candles: Candle[];
}

export interface SniperPairInput {
  symbol: OptionSymbolId;
  strike: number;
  expiry: string;
  sniperLevel: number;
  /**
   * The original pair engine used the SNIPPER value as an option-premium
   * level. Production SNIPPER records are underlying/index levels, so callers
   * must opt into the level-aware underlying path explicitly. Keeping the
   * premium default preserves the historical replay contract for old fixtures.
   */
  levelSource?: 'premium' | 'underlying';
  levelSet?: SniperLevelSet;
  levelSetsBySession?: Record<string, SniperLevelSet>;
  /** Saved option-premium SNIPPER value for the same session (for example ₹109.08). */
  premiumSniperLevel?: number;
  premiumSniperLevelsBySession?: Record<string, number>;
  /** Session-specific saved levels prevent carrying today's level into older candles. */
  sniperLevelsBySession?: Record<string, number>;
  touchTolerance?: number;
  timeframeSeconds: number;
  asOfSeconds: number;
  maxStaleSeconds?: number;
  settings?: Partial<SniperStrategySettings>;
  /** Required for a realistic AGGRESSIVE setup. OHLC candles cannot prove intrabar order. */
  liveTicks?: Partial<Record<SniperOptionSide, { time: number; price: number }>>;
  underlyingTick?: { time: number; price: number };
  ce: SniperContractSeries;
  pe: SniperContractSeries;
  underlying: { symbol: OptionSymbolId; source: SniperDataSource; candles: Candle[] };
}

export interface SniperLevelSet {
  sniper: number;
  high1: number;
  low1: number;
  high2: number;
  low2: number;
}

export interface SniperStrategySettings {
  strategyMode: SniperStrategyMode;
  confirmationTimeframeSeconds: number;
  wickRejectionThreshold: number;
  momentumConfirmation: boolean;
  stopLossMethod: 'setup_wick' | 'sniper_level' | 'fixed_buffer';
  target1RewardRisk: number;
  target2RewardRisk: number;
  cooldownSeconds: number;
  brokeragePerOrderRs: number;
  slippagePoints: number;
  touchTolerancePoints: number;
  touchTolerancePercent: number;
  wickBasedTouch: boolean;
  candleCloseConfirmation: boolean;
  confirmationCandleHighBreakout: boolean;
  reclaimRequiresClose: boolean;
  oppositeMomentumConfirmation: boolean;
  stopLossBufferPoints: number;
  rewardRisk: number;
  trailingStopLoss: boolean;
  trailingStopBufferPoints: number;
  duplicateSignalCooldownBars: number;
  maximumDailyTrades: number;
  maximumDailyLossRs: number;
}

export const DEFAULT_SNIPER_STRATEGY_SETTINGS: SniperStrategySettings = {
  strategyMode: 'CONSERVATIVE',
  confirmationTimeframeSeconds: 300,
  wickRejectionThreshold: 0.28,
  momentumConfirmation: false,
  stopLossMethod: 'setup_wick',
  target1RewardRisk: 1,
  target2RewardRisk: 2,
  cooldownSeconds: 900,
  brokeragePerOrderRs: 30,
  slippagePoints: 0.1,
  touchTolerancePoints: 0.5,
  touchTolerancePercent: 0.02,
  wickBasedTouch: true,
  candleCloseConfirmation: true,
  confirmationCandleHighBreakout: true,
  reclaimRequiresClose: true,
  oppositeMomentumConfirmation: true,
  stopLossBufferPoints: 0.25,
  rewardRisk: 2,
  trailingStopLoss: false,
  trailingStopBufferPoints: 0.5,
  duplicateSignalCooldownBars: 3,
  maximumDailyTrades: 5,
  maximumDailyLossRs: 3000,
};

export function resolveSniperStrategySettings(input?: Partial<SniperStrategySettings>, compatibilityTouchPoints?: number): SniperStrategySettings {
  const settings = { ...DEFAULT_SNIPER_STRATEGY_SETTINGS, ...input };
  if (compatibilityTouchPoints !== undefined) settings.touchTolerancePoints = compatibilityTouchPoints;
  const numeric = [settings.touchTolerancePoints, settings.touchTolerancePercent, settings.stopLossBufferPoints, settings.rewardRisk, settings.trailingStopBufferPoints, settings.duplicateSignalCooldownBars, settings.maximumDailyTrades, settings.maximumDailyLossRs, settings.confirmationTimeframeSeconds, settings.wickRejectionThreshold, settings.target1RewardRisk, settings.target2RewardRisk, settings.cooldownSeconds, settings.brokeragePerOrderRs, settings.slippagePoints];
  if (!['AGGRESSIVE', 'BALANCED', 'CONSERVATIVE'].includes(settings.strategyMode) || !['setup_wick', 'sniper_level', 'fixed_buffer'].includes(settings.stopLossMethod) || numeric.some((value) => !Number.isFinite(value) || value < 0) || settings.rewardRisk < 0.5 || settings.maximumDailyTrades < 1 || settings.wickRejectionThreshold > 1 || settings.confirmationTimeframeSeconds <= 0 || settings.target2RewardRisk < settings.target1RewardRisk) {
    throw new Error('SNIPER settings contain invalid numeric values.');
  }
  return settings;
}

export interface SynchronizedSniperBar {
  time: number;
  ce: Candle;
  pe: Candle;
  underlying: Candle;
}

export interface SniperReadiness {
  ready: boolean;
  reason: string;
  commonBars: number;
  droppedUnalignedBars: number;
  latestCompletedTime?: number;
  source: SniperDataSource;
}

export interface SniperPairSignal {
  id: string;
  setupId: string;
  type: SniperSignalType;
  lifecycle: SniperLifecycle;
  symbol: OptionSymbolId;
  strike: number;
  expiry: string;
  optionType: SniperOptionSide;
  instrumentKey: string;
  timestamp: number;
  setupDetectedAt: number;
  setupCandleOpenTime: number;
  candleTime: number;
  candleOpenTime: number;
  candleCloseTime: number;
  sniperTouchedAt?: number;
  reclaimDetectedAt?: number;
  confirmationTime?: number;
  entryEligibleAt?: number;
  simulatedExecutionTime?: number;
  confirmationDelaySeconds: number;
  provisional: boolean;
  timeframeSeconds: number;
  barIndex: number;
  sniperLevel: number;
  levelSource?: 'premium' | 'underlying';
  triggerPrice: number;
  confirmationReason: string;
  invalidationLevel: number;
  target1Price: number;
  targetPrice: number;
  bias: 'bullish' | 'bearish';
  oppositeOption: {
    optionType: SniperOptionSide;
    close: number;
    changePct3Bars: number;
    momentumWeakening: boolean;
    lifecycle: SniperLifecycle;
  };
  underlyingClose: number;
}

export interface SniperEngineResult {
  readiness: SniperReadiness;
  bars: SynchronizedSniperBar[];
  timeframeSeconds: number;
  strategyMode: SniperStrategyMode;
  lifecycle: Record<SniperOptionSide, SniperLifecycle>;
  signals: SniperPairSignal[];
}

export interface SniperBacktestConfig {
  lotSize: number;
  lots?: number;
  slippagePoints?: number;
  brokeragePerOrderRs?: number;
  rewardRisk?: number;
  maxBarsInTrade?: number;
  trailingStopLoss?: boolean;
  trailingStopBufferPoints?: number;
  duplicateSignalCooldownBars?: number;
  maximumDailyTrades?: number;
  maximumDailyLossRs?: number;
  cooldownSeconds?: number;
}

export interface SniperBacktestTrade {
  signalId: string;
  optionType: SniperOptionSide;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  stopPrice: number;
  targetPrice: number;
  exitReason: 'stop' | 'trailing' | 'target' | 'opposite-signal' | 'session-close';
  grossPnlRs: number;
  feesRs: number;
  slippageRs: number;
  statutoryChargesRs: number;
  netPnlRs: number;
  mfePoints: number;
  maePoints: number;
  mfeRs: number;
  maeRs: number;
}

export interface SniperBacktestResult {
  trades: SniperBacktestTrade[];
  netPnlRs: number;
  grossPnlRs: number;
  maxDrawdownRs: number;
  winRatePct: number;
  totalFeesRs: number;
  totalSlippageRs: number;
  totalStatutoryChargesRs: number;
  note: string;
}

const IST_OFFSET_SECONDS = 5.5 * 60 * 60;
const ENTRY_TYPES = new Set<SniperSignalType>([
  'SNIPER_BREAKOUT',
  'SNIPER_RECLAIM',
  'SNIPER_SUPPORT_BOUNCE',
  'SNIPER_RESISTANCE_REJECTION',
  'SNIPER_BEAR_TRAP',
  'MOMENTUM_TRANSFER',
]);

function istDateKey(timeSeconds: number): string {
  return new Date((timeSeconds + IST_OFFSET_SECONDS) * 1000).toISOString().slice(0, 10);
}

function validCandle(candle: Candle): boolean {
  return Number.isFinite(candle.time) &&
    Number.isFinite(candle.open) && Number.isFinite(candle.high) &&
    Number.isFinite(candle.low) && Number.isFinite(candle.close) &&
    Number.isFinite(candle.volume) && candle.open > 0 && candle.high > 0 &&
    candle.low > 0 && candle.close > 0 && candle.volume >= 0 &&
    candle.high >= Math.max(candle.open, candle.close, candle.low) &&
    candle.low <= Math.min(candle.open, candle.close, candle.high);
}

function validateSeries(candles: Candle[], name: string): string | null {
  let previous = -Infinity;
  for (const candle of candles) {
    if (!validCandle(candle)) return `${name} has an invalid OHLCV candle.`;
    if (candle.time <= previous) return `${name} timestamps are not strictly increasing.`;
    previous = candle.time;
  }
  return null;
}

function expectedContract(series: SniperContractSeries, input: SniperPairInput, side: SniperOptionSide): boolean {
  return series.symbol === input.symbol && series.strike === input.strike &&
    series.expiry === input.expiry && series.optionType === side &&
    /^(NSE_FO|BSE_FO)\|[A-Za-z0-9 _-]+$/.test(series.instrumentKey) && series.lotSize > 0;
}

export function synchronizeSniperPair(input: SniperPairInput): { readiness: SniperReadiness; bars: SynchronizedSniperBar[] } {
  const source: SniperDataSource = input.ce.source === 'upstox_live' && input.pe.source === 'upstox_live'
    ? 'upstox_live'
    : input.ce.source === 'fixture' || input.pe.source === 'fixture' ? 'fixture' : 'historical';
  const fail = (reason: string, commonBars = 0, droppedUnalignedBars = 0) => ({
    readiness: { ready: false, reason, commonBars, droppedUnalignedBars, source }, bars: [],
  });
  if (!Number.isFinite(input.sniperLevel) || input.sniperLevel <= 0) return fail('SNIPPER level is unavailable.');
  const expiryDate = new Date(`${input.expiry}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiry) || !Number.isFinite(expiryDate.getTime()) || expiryDate.toISOString().slice(0, 10) !== input.expiry) return fail('Selected expiry is invalid.');
  if (input.touchTolerance !== undefined && (!Number.isFinite(input.touchTolerance) || input.touchTolerance < 0)) return fail('Touch tolerance must be zero or greater.');
  try { resolveSniperStrategySettings(input.settings, input.touchTolerance); } catch (error) { return fail(error instanceof Error ? error.message : 'SNIPER settings are invalid.'); }
  if (!Number.isFinite(input.timeframeSeconds) || input.timeframeSeconds <= 0 || !Number.isFinite(input.asOfSeconds)) return fail('Invalid timeframe or clock.');
  if (!expectedContract(input.ce, input, 'CE') || !expectedContract(input.pe, input, 'PE')) return fail('CE and PE keys must match the selected symbol, strike and expiry.');
  if (input.ce.instrumentKey === input.pe.instrumentKey) return fail('CE and PE instrument keys must be different.');
  if (input.underlying.symbol !== input.symbol) return fail('Underlying candles do not match the selected symbol.');
  if (input.underlying.source === 'modelled_from_spot') return fail('Real underlying candles are required; generated spot candles are not eligible.');
  if (input.ce.source === 'modelled_from_spot' || input.pe.source === 'modelled_from_spot') return fail('Real CE and PE option candles are required; modelled premium candles are not eligible.');
  for (const [name, candles] of [['CE', input.ce.candles], ['PE', input.pe.candles], ['underlying', input.underlying.candles]] as const) {
    const error = validateSeries(candles, name);
    if (error) return fail(error);
  }

  const interval = input.timeframeSeconds;
  const completed = (candles: Candle[]) => candles.filter((candle) => candle.time + interval <= input.asOfSeconds);
  const ce = completed(input.ce.candles);
  const pe = completed(input.pe.candles);
  const underlying = completed(input.underlying.candles);
  const peByTime = new Map(pe.map((candle) => [candle.time, candle]));
  const underByTime = new Map(underlying.map((candle) => [candle.time, candle]));
  const bars = ce.flatMap((ceCandle) => {
    const peCandle = peByTime.get(ceCandle.time);
    const underlyingCandle = underByTime.get(ceCandle.time);
    return peCandle && underlyingCandle ? [{ time: ceCandle.time, ce: ceCandle, pe: peCandle, underlying: underlyingCandle }] : [];
  });
  if (bars.length < 2) return fail('Need at least two completed, timestamp-aligned CE, PE and underlying candles.', bars.length, ce.length + pe.length + underlying.length - bars.length * 3);
  const latestCompletedTime = bars[bars.length - 1].time;
  const maxStale = input.maxStaleSeconds;
  if (maxStale !== undefined && input.asOfSeconds - (latestCompletedTime + interval) > maxStale) {
    return fail('Synchronized option candles are stale.', bars.length, ce.length + pe.length + underlying.length - bars.length * 3);
  }
  return {
    readiness: {
      ready: true,
      reason: 'CE, PE and underlying candles are validated and synchronized.',
      commonBars: bars.length,
      droppedUnalignedBars: ce.length + pe.length + underlying.length - bars.length * 3,
      latestCompletedTime,
      source,
    },
    bars,
  };
}

function movementPct(candles: Candle[], index: number, bars = 3): number {
  const startIndex = Math.max(0, index - bars);
  const start = candles[startIndex]?.close;
  const end = candles[index]?.close;
  return start && end ? ((end - start) / start) * 100 : 0;
}

function lowerWickRatio(candle: Candle): number {
  const range = Math.max(0.01, candle.high - candle.low);
  return (Math.min(candle.open, candle.close) - candle.low) / range;
}

function upperWickRatio(candle: Candle): number {
  const range = Math.max(0.01, candle.high - candle.low);
  return (candle.high - Math.max(candle.open, candle.close)) / range;
}

function fallbackLevelSet(input: SniperPairInput, session: string): SniperLevelSet | null {
  // When a session map is supplied, absence is meaningful: do not carry
  // today's H1/H2/L1/L2 into an older session with no persisted record.
  if (input.levelSetsBySession) return input.levelSetsBySession[session] ?? null;
  const set = input.levelSet;
  if (set) return set;
  return {
    sniper: input.sniperLevel,
    high1: input.sniperLevel,
    low1: input.sniperLevel,
    high2: input.sniperLevel,
    low2: input.sniperLevel,
  };
}

/**
 * Underlying/index level mode.  A SNIPPER record's H1/H2/L1/L2 values are
 * index levels; the option candle is only used for executable premium stops,
 * targets and quote confirmation. This separation prevents an index level
 * such as 25,100 from ever being compared with a ₹120 option premium.
 */
function analyzeUnderlyingLevels(
  input: SniperPairInput,
  settings: SniperStrategySettings,
  synchronized: { readiness: SniperReadiness; bars: SynchronizedSniperBar[] },
): SniperEngineResult {
  const lifecycle: Record<SniperOptionSide, SniperLifecycle> = { CE: 'WATCHING', PE: 'WATCHING' };
  if (!synchronized.readiness.ready) return { readiness: synchronized.readiness, bars: synchronized.bars, timeframeSeconds: input.timeframeSeconds, strategyMode: settings.strategyMode, lifecycle, signals: [] };

  const signals: SniperPairSignal[] = [];
  const emitted = new Set<string>();
  const lastSignalIndex = new Map<string, number>();
  const pending: Partial<Record<SniperOptionSide, {
    index: number; type: SniperSignalType; level: number; label: string; reason: string; stop: number; referenceHigh: number;
  }>> = {};
  const awaitingPremiumBreak: Partial<Record<SniperOptionSide, {
    index: number; type: SniperSignalType; level: number; label: string; reason: string; stop: number;
  }>> = {};
  let sessionDate = '';

  const emit = (bar: SynchronizedSniperBar, index: number, side: SniperOptionSide, type: SniperSignalType, level: number, reason: string, stop: number, setupIndex = index) => {
    const option = side === 'CE' ? bar.ce : bar.pe;
    const oppositeSide = side === 'CE' ? 'PE' : 'CE';
    const opposite = oppositeSide === 'CE' ? bar.ce : bar.pe;
    const risk = Math.max(0.05, option.close - stop);
    if (!Number.isFinite(risk) || risk <= 0 || option.close <= 0) return;
    const id = `${input.symbol}:${input.expiry}:${input.strike}:${side}:${bar.time}:${type}:${level.toFixed(2)}`;
    const cooldownKey = `${side}:${type}:${level.toFixed(2)}`;
    const lastIndex = lastSignalIndex.get(cooldownKey);
    if (emitted.has(id) || (lastIndex !== undefined && index - lastIndex <= settings.duplicateSignalCooldownBars)) return;
    emitted.add(id); lastSignalIndex.set(cooldownKey, index);
    const setupBar = synchronized.bars[setupIndex] ?? bar;
    const setupTime = setupBar.time + input.timeframeSeconds;
    const confirmationTime = bar.time + input.timeframeSeconds;
    const premiumMove = movementPct(synchronized.bars.map((item) => side === 'CE' ? item.ce : item.pe), index, 3);
    const target1 = Number((option.close + risk * settings.target1RewardRisk).toFixed(2));
    const target = Number((option.close + risk * settings.rewardRisk).toFixed(2));
    signals.push({
      id, setupId: `${input.symbol}:${input.expiry}:${input.strike}:${side}:${setupBar.time}`,
      type, lifecycle: 'ENTRY_ELIGIBLE', symbol: input.symbol, strike: input.strike, expiry: input.expiry,
      optionType: side, instrumentKey: side === 'CE' ? input.ce.instrumentKey : input.pe.instrumentKey,
      timestamp: confirmationTime, setupDetectedAt: setupTime, setupCandleOpenTime: setupBar.time,
      candleTime: bar.time, candleOpenTime: bar.time, candleCloseTime: confirmationTime,
      sniperTouchedAt: setupTime, reclaimDetectedAt: type === 'SNIPER_RECLAIM' ? confirmationTime : undefined,
      confirmationTime, entryEligibleAt: confirmationTime,
      confirmationDelaySeconds: Math.max(0, confirmationTime - setupTime), provisional: false,
      timeframeSeconds: input.timeframeSeconds, barIndex: index, sniperLevel: level, levelSource: 'underlying',
      triggerPrice: option.close, confirmationReason: reason, invalidationLevel: Number(stop.toFixed(2)),
      target1Price: target1, targetPrice: target, bias: 'bullish',
      oppositeOption: { optionType: oppositeSide, close: opposite.close, changePct3Bars: Number((-premiumMove).toFixed(2)), momentumWeakening: false, lifecycle: 'WATCHING' },
      underlyingClose: bar.underlying.close,
    });
  };

  const queueOrEmit = (bar: SynchronizedSniperBar, index: number, side: SniperOptionSide, type: SniperSignalType, level: number, label: string, reason: string, bypassPremium = false) => {
    const option = side === 'CE' ? bar.ce : bar.pe;
    const stop = Number((option.low - Math.max(0.05, settings.stopLossBufferPoints)).toFixed(2));
    const premiumLevel = input.premiumSniperLevelsBySession?.[sessionDate] ?? input.premiumSniperLevel;
    const premiumTolerance = Math.max(0.05, settings.touchTolerancePoints);
    const priorOption = synchronized.bars[index - 1]?.[side === 'CE' ? 'ce' : 'pe'];
    const premiumBreak = !Number.isFinite(premiumLevel)
      || (option.close > premiumLevel! + premiumTolerance && Boolean(priorOption && priorOption.close <= premiumLevel! + premiumTolerance));
    if (!bypassPremium && Number.isFinite(premiumLevel) && !premiumBreak) {
      awaitingPremiumBreak[side] = { index, type, level, label, reason, stop };
      lifecycle[side] = 'CONFIRMATION_PENDING';
      return;
    }
    if (settings.strategyMode === 'CONSERVATIVE' && settings.confirmationCandleHighBreakout) {
      pending[side] = { index, type, level, label, reason, stop, referenceHigh: option.high };
      lifecycle[side] = 'CONFIRMATION_PENDING';
      return;
    }
    emit(bar, index, side, type, level, reason, stop);
    lifecycle[side] = 'ENTRY_ELIGIBLE';
  };

  for (let index = 0; index < synchronized.bars.length; index++) {
    const bar = synchronized.bars[index];
    const session = istDateKey(bar.time);
    if (session !== sessionDate) {
      sessionDate = session; lastSignalIndex.clear(); pending.CE = undefined; pending.PE = undefined;
      awaitingPremiumBreak.CE = undefined; awaitingPremiumBreak.PE = undefined;
      lifecycle.CE = 'WATCHING'; lifecycle.PE = 'WATCHING';
    }
    for (const side of ['CE', 'PE'] as const) {
      const waiting = pending[side];
      const option = side === 'CE' ? bar.ce : bar.pe;
      if (waiting) {
        if (option.low <= waiting.stop || index - waiting.index > 3) {
          pending[side] = undefined; lifecycle[side] = 'INVALIDATED';
        } else if (option.high > waiting.referenceHigh) {
          pending[side] = undefined;
          emit(bar, index, side, waiting.type, waiting.level, `${waiting.reason} Conservative confirmation: option premium broke the setup high ₹${waiting.referenceHigh.toFixed(2)}.`, waiting.stop, waiting.index);
          lifecycle[side] = 'ENTRY_ELIGIBLE';
        }
      }

      const premiumWaiting = awaitingPremiumBreak[side];
      if (premiumWaiting) {
        const premiumLevel = input.premiumSniperLevelsBySession?.[session] ?? input.premiumSniperLevel;
        const premiumTolerance = Math.max(0.05, settings.touchTolerancePoints);
        const previousOption = synchronized.bars[index - 1]?.[side === 'CE' ? 'ce' : 'pe'];
        const premiumBreak = Number.isFinite(premiumLevel)
          && option.close > premiumLevel! + premiumTolerance
          && Boolean(previousOption && previousOption.close <= premiumLevel! + premiumTolerance);
        if (option.low <= premiumWaiting.stop || index - premiumWaiting.index > 3) {
          awaitingPremiumBreak[side] = undefined;
          lifecycle[side] = 'INVALIDATED';
        } else if (premiumBreak) {
          awaitingPremiumBreak[side] = undefined;
          queueOrEmit(
            bar,
            index,
            side,
            premiumWaiting.type,
            premiumWaiting.level,
            premiumWaiting.label,
            `${premiumWaiting.reason} Option premium broke the saved SNIPPER value ₹${premiumLevel!.toFixed(2)} and confirmed the ${premiumWaiting.label} setup.`,
            true,
          );
        }
      }
    }

    const levelSet = fallbackLevelSet(input, session);
    if (!levelSet) continue;
    const levelRows = [
      { label: 'L2', value: levelSet.low2, kind: 'support' as const },
      { label: 'L1', value: levelSet.low1, kind: 'support' as const },
      // The fund-flow/SNIPPER center remains a valid pivot reaction level;
      // the separate premiumSniperLevel still gates the executable option leg.
      { label: 'SNIPPER', value: levelSet.sniper, kind: 'pivot' as const },
      { label: 'H2', value: levelSet.high2, kind: 'resistance' as const },
      { label: 'H1', value: levelSet.high1, kind: 'resistance' as const },
    ].filter((row) => Number.isFinite(row.value) && row.value > 0);
    const previous = synchronized.bars[index - 1]?.underlying;
    const underlying = bar.underlying;
    for (const level of levelRows) {
      const tolerance = Math.max(settings.touchTolerancePoints, level.value * settings.touchTolerancePercent / 100);
      const touched = underlying.low <= level.value + tolerance && underlying.high >= level.value - tolerance;
      const lowerWick = lowerWickRatio(underlying);
      const upperWick = upperWickRatio(underlying);
      const closedAbove = underlying.close > level.value + tolerance;
      const closedBelow = underlying.close < level.value - tolerance;
      if (level.kind !== 'resistance' && touched && closedAbove && lowerWick >= settings.wickRejectionThreshold) {
        queueOrEmit(bar, index, 'CE', 'SNIPER_SUPPORT_BOUNCE', level.value, level.label, `Underlying ${level.label} ${level.value.toFixed(2)} was swept and reclaimed with a lower-wick rejection. CE premium is the executable long leg.`);
      }
      if (level.kind !== 'support' && touched && closedBelow && upperWick >= settings.wickRejectionThreshold) {
        queueOrEmit(bar, index, 'PE', 'SNIPER_RESISTANCE_REJECTION', level.value, level.label, `Underlying ${level.label} ${level.value.toFixed(2)} rejected with an upper wick and closed below. PE premium is the executable long leg.`);
      }
      if (previous && previous.close <= level.value + tolerance && closedAbove && level.kind !== 'support') {
        queueOrEmit(bar, index, 'CE', 'SNIPER_BREAKOUT', level.value, level.label, `Underlying broke above ${level.label} ${level.value.toFixed(2)}; CE follows the confirmed bullish level break.`);
      }
      if (previous && previous.close >= level.value - tolerance && closedBelow && level.kind !== 'resistance') {
        queueOrEmit(bar, index, 'PE', 'SNIPER_BREAKOUT', level.value, level.label, `Underlying broke below ${level.label} ${level.value.toFixed(2)}; PE follows the confirmed bearish level break.`);
      }
    }
  }
  return { readiness: synchronized.readiness, bars: synchronized.bars, timeframeSeconds: input.timeframeSeconds, strategyMode: settings.strategyMode, lifecycle, signals };
}

export function analyzeSniperPair(input: SniperPairInput): SniperEngineResult {
  const settings = resolveSniperStrategySettings(input.settings, input.touchTolerance);
  if (settings.strategyMode === 'CONSERVATIVE') settings.oppositeMomentumConfirmation = true;
  const synchronized = synchronizeSniperPair(input);
    if (input.levelSource === 'underlying') return analyzeUnderlyingLevels(input, settings, synchronized);
  const lifecycle: Record<SniperOptionSide, SniperLifecycle> = { CE: 'WATCHING', PE: 'WATCHING' };
  if (!synchronized.readiness.ready) return { readiness: synchronized.readiness, bars: synchronized.bars, timeframeSeconds: input.timeframeSeconds, strategyMode: settings.strategyMode, lifecycle, signals: [] };
  const signals: SniperPairSignal[] = [];
  const emitted = new Set<string>();
  const previousClose: Record<SniperOptionSide, number | null> = { CE: null, PE: null };
  const brokenBelow: Record<SniperOptionSide, boolean> = { CE: false, PE: false };
  const activeEntry: Record<SniperOptionSide, { stop: number; target: number } | null> = { CE: null, PE: null };
  const pendingConfirmation: Record<SniperOptionSide, { type: SniperSignalType; reason: string; stop: number; referenceHigh: number; index: number } | null> = { CE: null, PE: null };
  const lastSignalIndex = new Map<string, number>();
  let sessionDate = '';
  let activeSniperLevel = input.sniperLevel;

  const emit = (bar: SynchronizedSniperBar, index: number, side: SniperOptionSide, type: SniperSignalType, bias: 'bullish' | 'bearish', reason: string, stop: number, timing?: { setupDetectedAt: number; setupCandleOpenTime?: number; sniperTouchedAt?: number; reclaimDetectedAt?: number }) => {
    const candle = side === 'CE' ? bar.ce : bar.pe;
    const oppositeSide = side === 'CE' ? 'PE' : 'CE';
    const opposite = oppositeSide === 'CE' ? bar.ce : bar.pe;
    const oppositeBars = synchronized.bars.map((item) => oppositeSide === 'CE' ? item.ce : item.pe);
    const transferPct = movementPct(oppositeBars, index, 3);
    const oppositePrior = oppositeBars[index - 1];
    const momentumWeakening = Boolean(oppositePrior && ((transferPct > 2 && opposite.close < oppositePrior.close) || (transferPct < -2 && opposite.close > oppositePrior.close)));
    const setupId = `${input.symbol}:${input.expiry}:${input.strike}:${side}:${bar.time}`;
    const id = `${setupId}:${type}`;
    if (emitted.has(id)) return;
    const cooldownKey = `${side}:${type}`;
    const lastIndex = lastSignalIndex.get(cooldownKey);
    if (lastIndex !== undefined && index - lastIndex <= settings.duplicateSignalCooldownBars) return;
    emitted.add(id);
    lastSignalIndex.set(cooldownKey, index);
    const risk = Math.max(0.05, candle.close - stop);
    const target = bias === 'bullish' ? Number((candle.close + risk * settings.rewardRisk).toFixed(2)) : 0;
    const candleOpenTime = bar.time;
    const candleCloseTime = bar.time + input.timeframeSeconds;
    const confirmationTime = candleCloseTime;
    signals.push({
      id, setupId, type,
      lifecycle: type === 'SNIPER_INVALIDATED' ? 'INVALIDATED' : bias === 'bullish' ? 'ENTRY_ELIGIBLE' : 'EXITED',
      symbol: input.symbol,
      strike: input.strike, expiry: input.expiry, optionType: side,
      instrumentKey: side === 'CE' ? input.ce.instrumentKey : input.pe.instrumentKey,
      timestamp: confirmationTime, setupDetectedAt: timing?.setupDetectedAt ?? confirmationTime,
      setupCandleOpenTime: timing?.setupCandleOpenTime ?? bar.time, candleTime: bar.time,
      candleOpenTime, candleCloseTime,
      sniperTouchedAt: timing?.sniperTouchedAt ?? (candle.low <= activeSniperLevel && candle.high >= activeSniperLevel ? confirmationTime : undefined),
      reclaimDetectedAt: timing?.reclaimDetectedAt ?? (type === 'SNIPER_RECLAIM' ? confirmationTime : undefined),
      confirmationTime, entryEligibleAt: confirmationTime,
      confirmationDelaySeconds: Math.max(0, confirmationTime - (timing?.setupDetectedAt ?? confirmationTime)), provisional: false,
      timeframeSeconds: input.timeframeSeconds, barIndex: index,
      sniperLevel: activeSniperLevel, triggerPrice: candle.close,
      confirmationReason: reason, invalidationLevel: stop,
      target1Price: Number((candle.close + risk * settings.target1RewardRisk).toFixed(2)),
      targetPrice: target, bias,
      oppositeOption: { optionType: oppositeSide, close: opposite.close, changePct3Bars: Number(transferPct.toFixed(2)), momentumWeakening, lifecycle: 'WATCHING' },
      underlyingClose: bar.underlying.close,
    });
    if (ENTRY_TYPES.has(type) && bias === 'bullish') {
      activeEntry[side] = { stop, target };
    }
  };

  const submitCandidate = (bar: SynchronizedSniperBar, index: number, side: SniperOptionSide, type: SniperSignalType, reason: string, stop: number) => {
    const candle = side === 'CE' ? bar.ce : bar.pe;
    const tolerance = Math.max(settings.touchTolerancePoints, activeSniperLevel * settings.touchTolerancePercent / 100);
    const selectedStop = settings.stopLossMethod === 'sniper_level'
      ? Number((activeSniperLevel - Math.max(tolerance, settings.stopLossBufferPoints)).toFixed(2))
      : settings.stopLossMethod === 'fixed_buffer'
        ? Number((candle.close - settings.stopLossBufferPoints).toFixed(2))
        : stop;
    if (settings.momentumConfirmation && !transferContext(index, side).confirmed) return;
    if (settings.strategyMode === 'CONSERVATIVE' && ['SNIPER_BREAKOUT', 'SNIPER_RECLAIM', 'SNIPER_SUPPORT_BOUNCE', 'SNIPER_BEAR_TRAP', 'MOMENTUM_TRANSFER'].includes(type)) {
      pendingConfirmation[side] = { type, reason, stop: selectedStop, referenceHigh: candle.high, index };
      lifecycle[side] = 'CONFIRMATION_PENDING';
      return;
    }
    emit(bar, index, side, type, 'bullish', reason, selectedStop);
  };

  const transferContext = (index: number, side: SniperOptionSide) => {
    const oppositeSide = side === 'CE' ? 'PE' : 'CE';
    const ownCandles = synchronized.bars.map((item) => side === 'CE' ? item.ce : item.pe);
    const oppositeCandles = synchronized.bars.map((item) => oppositeSide === 'CE' ? item.ce : item.pe);
    const oppositePct = movementPct(oppositeCandles, index, 3);
    const ownPct = movementPct(ownCandles, index, 3);
    const oppositePrior = oppositeCandles[index - 1];
    const ownPrior = ownCandles[index - 1];
    return {
      confirmed: oppositePrior !== undefined && ownPrior !== undefined && ownPct > 2 && ownCandles[index].close > ownPrior.close && oppositeCandles[index].close < oppositePrior.close,
      reason: `${side} gained ${ownPct.toFixed(1)}% over three bars and closed higher while ${oppositeSide} rolled over.`,
    };
  };

  for (let index = 0; index < synchronized.bars.length; index++) {
    const bar = synchronized.bars[index];
    const currentSession = istDateKey(bar.time);
    const sniperLevel = input.sniperLevelsBySession
      ? input.sniperLevelsBySession[currentSession]
      : input.sniperLevel;
    if (!Number.isFinite(sniperLevel) || sniperLevel <= 0) continue;
    activeSniperLevel = sniperLevel;
    if (currentSession !== sessionDate) {
      sessionDate = currentSession;
      lastSignalIndex.clear();
      lifecycle.CE = 'WATCHING'; lifecycle.PE = 'WATCHING';
      brokenBelow.CE = false; brokenBelow.PE = false;
      activeEntry.CE = null; activeEntry.PE = null;
      pendingConfirmation.CE = null; pendingConfirmation.PE = null;
      previousClose.CE = null; previousClose.PE = null;
    }

    for (const side of ['CE', 'PE'] as const) {
      // Intrabar cues use only the current, fresh websocket quote. Completed
      // candles may still become confirmed display signals, but are never replayed
      // as aggressive entries because OHLC cannot model intrabar ordering.
      if (settings.strategyMode === 'AGGRESSIVE') {
        if (index === synchronized.bars.length - 1) {
          const tick = input.liveTicks?.[side];
          const raw = (side === 'CE' ? input.ce.candles : input.pe.candles).filter((item) => item.time + input.timeframeSeconds > input.asOfSeconds).at(-1);
          const freshness = Math.min(5, input.maxStaleSeconds ?? 5);
          const tolerance = Math.max(settings.touchTolerancePoints, sniperLevel * settings.touchTolerancePercent / 100);
          const fresh = Boolean(tick && raw && tick.time <= input.asOfSeconds && input.asOfSeconds - tick.time <= freshness);
          const touched = Boolean(raw && raw.low <= sniperLevel + tolerance && raw.high >= sniperLevel - tolerance);
          const reclaimed = Boolean(fresh && touched && tick!.price > sniperLevel + tolerance);
          const failedIntrabarReclaim = Boolean(fresh && touched && raw!.high > sniperLevel + tolerance && tick!.price < sniperLevel - tolerance);
          const earlyWarning = Boolean(fresh && touched && Math.abs(tick!.price - sniperLevel) <= tolerance * 2 && !reclaimed);
          if (fresh && raw && tick && (reclaimed || failedIntrabarReclaim || earlyWarning)) {
          const oppositeSide = side === 'CE' ? 'PE' : 'CE';
          const oppositeBar = side === 'CE' ? bar.pe : bar.ce;
          const setupId = `${input.symbol}:${input.expiry}:${input.strike}:${side}:${raw.time}`;
          const type: SniperSignalType = failedIntrabarReclaim ? 'SNIPER_INVALIDATED' : reclaimed ? 'SNIPER_RECLAIM' : 'SNIPER_SUPPORT_BOUNCE';
          const id = `${setupId}:${type}:LIVE`;
          if (!emitted.has(id)) {
            emitted.add(id);
            const stop = Number((raw.low - Math.max(tolerance, settings.stopLossBufferPoints)).toFixed(2));
            signals.push({
              id, setupId, type, lifecycle: failedIntrabarReclaim ? 'INVALIDATED' : reclaimed ? 'RECLAIM_DETECTED' : 'EARLY_WARNING', symbol: input.symbol,
              strike: input.strike, expiry: input.expiry, optionType: side,
              instrumentKey: side === 'CE' ? input.ce.instrumentKey : input.pe.instrumentKey,
              timestamp: tick.time, setupDetectedAt: tick.time, setupCandleOpenTime: raw.time, candleTime: raw.time, candleOpenTime: raw.time,
              candleCloseTime: raw.time + input.timeframeSeconds, sniperTouchedAt: tick.time,
              reclaimDetectedAt: reclaimed ? tick.time : undefined, confirmationDelaySeconds: 0,
              provisional: !failedIntrabarReclaim, timeframeSeconds: input.timeframeSeconds, barIndex: index, sniperLevel,
              triggerPrice: tick.price, confirmationReason: failedIntrabarReclaim ? `Live ${side} quote fell back below SNIPER after the forming candle crossed above it; the intrabar setup is invalidated.` : reclaimed ? `Live ${side} quote reclaimed SNIPER after the forming candle traded into the touch zone; provisional until candle confirmation.` : `Live ${side} quote is within the configured SNIPER touch zone; early warning only, waiting for reclaim or rejection.`,
              invalidationLevel: stop,
              target1Price: Number((tick.price + Math.max(0.05, tick.price - stop) * settings.target1RewardRisk).toFixed(2)),
              targetPrice: Number((tick.price + Math.max(0.05, tick.price - stop) * settings.rewardRisk).toFixed(2)),
              bias: 'bullish', oppositeOption: { optionType: oppositeSide, close: oppositeBar.close, changePct3Bars: movementPct(synchronized.bars.map((item) => oppositeSide === 'CE' ? item.ce : item.pe), index, 3), momentumWeakening: false, lifecycle: 'WATCHING' },
              underlyingClose: bar.underlying.close,
            });
          }
          }
          if (fresh && raw && (reclaimed || failedIntrabarReclaim || earlyWarning)) continue;
        }
      }
      const candle = side === 'CE' ? bar.ce : bar.pe;
      const priorClose = previousClose[side];
      const tolerance = Math.max(settings.touchTolerancePoints, sniperLevel * settings.touchTolerancePercent / 100);
      const touched = candle.low <= sniperLevel + tolerance && candle.high >= sniperLevel - tolerance;
      const lowerWick = lowerWickRatio(candle);
      const upperWick = upperWickRatio(candle);
      const closeAbove = settings.candleCloseConfirmation
        ? candle.close > sniperLevel + tolerance
        : candle.high > sniperLevel + tolerance;
      const closeBelow = settings.candleCloseConfirmation
        ? candle.close < sniperLevel - tolerance
        : candle.low < sniperLevel - tolerance;
      const trapSweep = Math.max(0.05, tolerance * 0.25);
      const sweptBelow = candle.low < sniperLevel - trapSweep;
      const sweptAbove = candle.high > sniperLevel + trapSweep;

      if (activeEntry[side]) {
        if (candle.low <= activeEntry[side]!.stop) {
          lifecycle[side] = 'STOP_LOSS_HIT';
          emit(bar, index, side, 'SNIPER_INVALIDATED', 'bearish', 'Confirmed premium setup crossed its invalidation level.', activeEntry[side]!.stop);
          activeEntry[side] = null;
          lifecycle[side] = 'EXITED';
        } else if (candle.high >= activeEntry[side]!.target) {
          lifecycle[side] = 'TARGET_2_HIT';
          activeEntry[side] = null;
        }
      }

      const pending = pendingConfirmation[side];
      if (pending) {
        const confirmed = settings.candleCloseConfirmation
          ? candle.close > pending.referenceHigh
          : candle.high > pending.referenceHigh;
        if (candle.low <= pending.stop || index - pending.index > 3) {
          pendingConfirmation[side] = null;
          lifecycle[side] = 'INVALIDATED';
          emit(bar, index, side, 'SNIPER_INVALIDATED', 'bearish', candle.low <= pending.stop
            ? 'Support or stop failed before the setup candle high was confirmed.'
            : 'Setup candle high was not confirmed within three completed candles.', pending.stop);
          previousClose[side] = candle.close;
          continue;
        }
        if (confirmed) {
          pendingConfirmation[side] = null;
          const momentum = transferContext(index, side);
          if (settings.strategyMode === 'CONSERVATIVE' && settings.oppositeMomentumConfirmation && !momentum.confirmed) {
            previousClose[side] = candle.close;
            continue;
          }
          const pendingDetectedAt = synchronized.bars[pending.index].time + input.timeframeSeconds;
          emit(bar, index, side, pending.type, 'bullish', `${pending.reason} Confirmation candle ${settings.candleCloseConfirmation ? 'closed above' : 'traded above'} the setup high at ${pending.referenceHigh.toFixed(2)}.${settings.oppositeMomentumConfirmation ? ` ${momentum.reason}` : ''}`, pending.stop, { setupDetectedAt: pendingDetectedAt, setupCandleOpenTime: synchronized.bars[pending.index].time, sniperTouchedAt: pendingDetectedAt, reclaimDetectedAt: pending.type === 'SNIPER_RECLAIM' ? pendingDetectedAt : undefined });
          lifecycle[side] = 'ENTRY_ELIGIBLE';
          previousClose[side] = candle.close;
          continue;
        }
        previousClose[side] = candle.close;
        continue;
      }

      if (touched && lifecycle[side] === 'WATCHING') lifecycle[side] = 'SNIPER_TOUCHED';
      else if (!touched && Math.abs(candle.close - sniperLevel) <= tolerance * 3 && lifecycle[side] === 'WATCHING') lifecycle[side] = 'APPROACHING_SNIPER';

      if (closeBelow) brokenBelow[side] = true;
      if (touched && sweptBelow && closeAbove && (!settings.wickBasedTouch || lowerWick >= settings.wickRejectionThreshold)) {
        lifecycle[side] = 'FALSE_BREAKOUT';
        const stop = Number((candle.low - Math.max(tolerance, settings.stopLossBufferPoints)).toFixed(2));
        submitCandidate(bar, index, side, 'SNIPER_BEAR_TRAP', `Premium swept ${sniperLevel.toFixed(2)} support and recovered${settings.wickBasedTouch ? ` with a ${Math.round(lowerWick * 100)}% lower wick` : ''}.`, stop);
        const transfer = transferContext(index, side);
        if (transfer.confirmed) submitCandidate(bar, index, side, 'MOMENTUM_TRANSFER', transfer.reason, stop);
        if (!settings.confirmationCandleHighBreakout) lifecycle[side] = 'ENTRY_ELIGIBLE';
        brokenBelow[side] = false;
      } else if (brokenBelow[side] && (settings.reclaimRequiresClose ? candle.close > sniperLevel + tolerance : closeAbove)) {
        lifecycle[side] = 'RECLAIM_DETECTED';
        submitCandidate(bar, index, side, 'SNIPER_RECLAIM', 'Completed candle reclaimed SNIPER after a confirmed close below support.', Number((candle.low - Math.max(tolerance, settings.stopLossBufferPoints)).toFixed(2)));
        if (!settings.confirmationCandleHighBreakout) lifecycle[side] = 'ENTRY_ELIGIBLE';
        brokenBelow[side] = false;
      } else if (touched && closeAbove && lowerWick >= settings.wickRejectionThreshold) {
        lifecycle[side] = 'CONFIRMATION_PENDING';
        const oppositeSide = side === 'CE' ? 'PE' : 'CE';
        const oppositeCandles = synchronized.bars.map((item) => oppositeSide === 'CE' ? item.ce : item.pe);
        const oppositePct = movementPct(oppositeCandles, index, 3);
        const oppositePrior = oppositeCandles[index - 1];
        const transferConfirmed = oppositePrior !== undefined && oppositePct > 2 && oppositeCandles[index].close < oppositePrior.close;
        if (transferConfirmed && settings.momentumConfirmation) {
          emit(bar, index, side, 'MOMENTUM_TRANSFER', 'bullish', `${oppositeSide} had gained ${oppositePct.toFixed(1)}% over three bars and is fading while ${side} rejected SNIPPER support.`, Number((candle.low - tolerance).toFixed(2)));
        }
        emit(bar, index, side, 'SNIPER_SUPPORT_BOUNCE', 'bullish', `Completed candle touched SNIPPER support and recovered with a ${Math.round(lowerWick * 100)}% lower wick.`, Number((candle.low - tolerance).toFixed(2)));
        lifecycle[side] = 'ENTRY_ELIGIBLE';
      } else if (priorClose !== null && priorClose <= sniperLevel + tolerance && closeAbove) {
        lifecycle[side] = 'BREAKOUT_DETECTED';
        emit(bar, index, side, 'SNIPER_BREAKOUT', 'bullish', 'Completed candle closed above SNIPPER; entry is considered from the next candle open in replay.', Number((sniperLevel - tolerance).toFixed(2)));
        lifecycle[side] = 'ENTRY_ELIGIBLE';
      } else if (touched && sweptAbove && closeBelow && upperWick >= 0.18) {
        lifecycle[side] = 'FALSE_BREAKOUT';
        emit(bar, index, side, 'SNIPER_BULL_TRAP', 'bearish', 'Premium swept above SNIPPER and closed back below it with upper-wick rejection.', Number((candle.high + tolerance).toFixed(2)));
        emit(bar, index, side, 'SNIPER_RESISTANCE_REJECTION', 'bearish', 'Completed candle rejected the SNIPPER level as resistance.', Number((candle.high + tolerance).toFixed(2)));
        lifecycle[side] = 'EXITED';
      } else if (touched && closeBelow && upperWick >= 0.28) {
        lifecycle[side] = 'CONFIRMATION_PENDING';
        emit(bar, index, side, 'SNIPER_RESISTANCE_REJECTION', 'bearish', 'Completed candle tested SNIPPER resistance and closed below with an upper-wick rejection.', Number((candle.high + tolerance).toFixed(2)));
        lifecycle[side] = 'EXITED';
      } else if (priorClose !== null && priorClose >= sniperLevel - tolerance && closeBelow) {
        lifecycle[side] = 'BREAKOUT_DETECTED';
        emit(bar, index, side, 'SNIPER_BREAKOUT', 'bearish', 'Completed candle broke below SNIPPER; no long-premium entry is generated.', Number((sniperLevel + tolerance).toFixed(2)));
        lifecycle[side] = 'INVALIDATED';
      }
      previousClose[side] = candle.close;
    }
  }

  return { readiness: synchronized.readiness, bars: synchronized.bars, timeframeSeconds: input.timeframeSeconds, strategyMode: settings.strategyMode, lifecycle, signals };
}

export function backtestSniperPair(result: SniperEngineResult, config: SniperBacktestConfig): SniperBacktestResult {
  if (result.strategyMode === 'AGGRESSIVE') return { trades: [], netPnlRs: 0, grossPnlRs: 0, maxDrawdownRs: 0, winRatePct: 0, totalFeesRs: 0, totalSlippageRs: 0, totalStatutoryChargesRs: 0, note: 'AGGRESSIVE mode is not replayed from 5-minute OHLC. Tick history is required for an unbiased intrabar simulation.' };
  if (!result.readiness.ready || result.bars.length < 2) {
    return { trades: [], netPnlRs: 0, grossPnlRs: 0, maxDrawdownRs: 0, winRatePct: 0, totalFeesRs: 0, totalSlippageRs: 0, totalStatutoryChargesRs: 0, note: result.readiness.reason };
  }
  const lotSize = Math.max(1, Math.floor(config.lotSize));
  const quantity = lotSize * Math.max(1, Math.floor(config.lots ?? 1));
  const slip = Math.max(0, config.slippagePoints ?? 0.1);
  const feePerOrder = Math.max(0, config.brokeragePerOrderRs ?? 20);
  const maxBars = Math.max(1, config.maxBarsInTrade ?? result.bars.length);
  const rewardRisk = Math.max(0.5, config.rewardRisk ?? 2);
  const trades: SniperBacktestTrade[] = [];
  const occupiedUntilIndex: Record<SniperOptionSide, number> = { CE: -1, PE: -1 };
  let globalOccupiedUntilIndex = -1;
  let priorEntryTime = -Infinity;
  let activeDay = '';
  let dayTradeCount = 0;
  let dayNetPnl = 0;
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;

  for (const signal of result.signals) {
    if (signal.provisional || !ENTRY_TYPES.has(signal.type) || signal.bias !== 'bullish') continue;
    const entryIndex = signal.barIndex + 1;
    const side = signal.optionType;
    if (entryIndex >= result.bars.length || entryIndex <= occupiedUntilIndex[side] || entryIndex <= globalOccupiedUntilIndex) continue;
    const entryDate = istDateKey(result.bars[entryIndex].time);
    if (entryDate !== activeDay) { activeDay = entryDate; dayTradeCount = 0; dayNetPnl = 0; }
    if (dayTradeCount >= (config.maximumDailyTrades ?? 5) || dayNetPnl <= -(config.maximumDailyLossRs ?? 3000) || (result.bars[entryIndex].time - priorEntryTime) < (config.cooldownSeconds ?? 0)) continue;
    const entryBar = side === 'CE' ? result.bars[entryIndex].ce : result.bars[entryIndex].pe;
    const rawEntryPrice = entryBar.open;
    const entryPrice = rawEntryPrice + slip;
    const risk = Math.max(0.05, entryPrice - signal.invalidationLevel);
    const stopPrice = signal.invalidationLevel;
    if (entryPrice <= stopPrice) continue;
    const targetPrice = Math.max(signal.targetPrice, entryPrice + risk * rewardRisk);
    let exitBar = entryBar;
    let exitIndex = entryIndex;
    let exitReason: SniperBacktestTrade['exitReason'] = 'session-close';
    let bestHigh = entryPrice;
    let worstLow = entryPrice;
    let trailingStop = stopPrice;

    const entrySession = istDateKey(result.bars[entryIndex].time);
    for (let index = entryIndex; index < result.bars.length && index - entryIndex < maxBars; index++) {
      if (istDateKey(result.bars[index].time) !== entrySession) {
        exitBar = side === 'CE' ? result.bars[index - 1].ce : result.bars[index - 1].pe;
        exitIndex = index - 1;
        exitReason = 'session-close';
        break;
      }
      const candle = side === 'CE' ? result.bars[index].ce : result.bars[index].pe;
      bestHigh = Math.max(bestHigh, candle.high);
      worstLow = Math.min(worstLow, candle.low);
      exitBar = candle; exitIndex = index;
      // If both levels print in one bar, assume the stop filled first.
      if (candle.low <= trailingStop) { exitReason = trailingStop > stopPrice ? 'trailing' : 'stop'; break; }
      if (candle.high >= targetPrice) { exitReason = 'target'; break; }
      if (config.trailingStopLoss) trailingStop = Math.max(trailingStop, bestHigh - Math.max(0.05, config.trailingStopBufferPoints ?? 0.5));
    }
    const rawExit = exitReason === 'target' ? targetPrice : exitReason === 'stop' ? stopPrice : exitReason === 'trailing' ? trailingStop : exitBar.close;
    const exitPrice = Math.max(0.05, rawExit - slip);
    const grossPnlRs = (rawExit - rawEntryPrice) * quantity;
    const feesRs = feePerOrder * 2;
    const slippageRs = slip * quantity * 2;
    // NSE index option estimate (Upstox published tariff, 2026): exchange 0.03553%
    // on both premium turnovers, SEBI ₹10/crore, stamp 0.003% on buy,
    // STT 0.15% on sell, and 18% GST on brokerage/exchange/SEBI fees.
    const buyTurnover = entryPrice * quantity;
    const sellTurnover = exitPrice * quantity;
    const exchangeCharges = (buyTurnover + sellTurnover) * 0.0003553;
    const sebiCharges = (buyTurnover + sellTurnover) * 0.000001;
    const stampDuty = buyTurnover * 0.00003;
    const stt = sellTurnover * 0.0015;
    const gst = (feesRs + exchangeCharges + sebiCharges) * 0.18;
    const statutoryChargesRs = exchangeCharges + sebiCharges + stampDuty + stt + gst;
    const netPnlRs = grossPnlRs - slippageRs - feesRs - statutoryChargesRs;
    const mfePoints = Math.max(0, bestHigh - entryPrice);
    const maePoints = Math.max(0, entryPrice - worstLow);
    trades.push({
      signalId: signal.id, optionType: side,
      entryTime: result.bars[entryIndex].time,
      exitTime: result.bars[exitIndex].time + result.timeframeSeconds,
      entryPrice: Number(entryPrice.toFixed(2)), exitPrice: Number(exitPrice.toFixed(2)), quantity,
      stopPrice: Number(stopPrice.toFixed(2)), targetPrice: Number(targetPrice.toFixed(2)),
      exitReason, grossPnlRs: Number(grossPnlRs.toFixed(2)), feesRs,
      slippageRs: Number(slippageRs.toFixed(2)), statutoryChargesRs: Number(statutoryChargesRs.toFixed(2)), netPnlRs: Number(netPnlRs.toFixed(2)),
      mfePoints: Number(mfePoints.toFixed(2)), maePoints: Number(maePoints.toFixed(2)),
      mfeRs: Number((mfePoints * quantity).toFixed(2)), maeRs: Number((maePoints * quantity).toFixed(2)),
    });
    equity += netPnlRs; peak = Math.max(peak, equity); maxDrawdown = Math.max(maxDrawdown, peak - equity);
    occupiedUntilIndex[side] = exitIndex;
    globalOccupiedUntilIndex = exitIndex;
    priorEntryTime = result.bars[entryIndex].time;
    dayTradeCount++;
    dayNetPnl += netPnlRs;
  }
  const wins = trades.filter((trade) => trade.netPnlRs > 0).length;
  return {
    trades,
    netPnlRs: Number(trades.reduce((sum, trade) => sum + trade.netPnlRs, 0).toFixed(2)),
    grossPnlRs: Number(trades.reduce((sum, trade) => sum + trade.grossPnlRs, 0).toFixed(2)),
    maxDrawdownRs: Number(maxDrawdown.toFixed(2)),
    winRatePct: trades.length ? Number((wins / trades.length * 100).toFixed(1)) : 0,
    totalFeesRs: Number(trades.reduce((sum, trade) => sum + trade.feesRs, 0).toFixed(2)),
    totalSlippageRs: Number(trades.reduce((sum, trade) => sum + trade.slippageRs, 0).toFixed(2)),
    totalStatutoryChargesRs: Number(trades.reduce((sum, trade) => sum + trade.statutoryChargesRs, 0).toFixed(2)),
    note: 'Signals use completed synchronized candles; entries fill at the next candle open plus adverse slippage. Same-bar stop/target ambiguity is resolved against the trade. Net P&L deducts brokerage, slippage, and estimated NSE option statutory charges (exchange, SEBI, stamp duty, STT, GST); broker-specific rounding may differ.',
  };
}
