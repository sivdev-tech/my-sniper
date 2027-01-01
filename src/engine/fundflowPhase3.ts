import type { Candle } from '../types/trading';
import { directionFor } from './fundflowOppositePremiumSniper';
import type {
  FundFlowEvaluation,
  FundFlowPreparation,
  FundFlowSignal,
} from './fundflowOppositePremiumSniper';

export type FundFlowOpportunityState =
  | 'WAITING'
  | 'CANDIDATE'
  | 'CONFIRMED'
  | 'ENTRY_ELIGIBLE'
  | 'TRACKING'
  | 'TARGET_REACHED'
  | 'INVALIDATED'
  | 'STOPPED'
  | 'SESSION_CLOSED'
  | 'RETEST_WAITING'
  | 'RETEST_CONFIRMED'
  | 'REVERSAL_CANDIDATE'
  | 'REVERSAL_CONFIRMED'
  | 'COOLDOWN';

export type FundFlowMarketStructure =
  | 'INSIDE_H2_L2'
  | 'BULLISH_BREAKOUT'
  | 'BEARISH_BREAKDOWN'
  | 'FAILED_BREAKOUT'
  | 'FAILED_BREAKDOWN'
  | 'RETEST'
  | 'CONTINUATION'
  | 'EXTENDED_ABOVE_H1'
  | 'EXTENDED_BELOW_L1'
  | 'CONSOLIDATION';

export type FundFlowStopModel =
  | 'FIXED_OPTION_POINTS'
  | 'OPTION_SWING_LOW'
  | 'OPTION_ATR'
  | 'UNDERLYING_H2_L2'
  | 'FUND_FLOW_INVALIDATION'
  | 'RETEST_STRUCTURE';

export type FundFlowTargetModel =
  | 'FIXED_PREMIUM_RR'
  | 'UNDERLYING_LEVEL'
  | 'BREAK_EVEN_R'
  | 'SWING_TRAIL'
  | 'ATR_TRAIL'
  | 'TARGET_TRAIL';

export interface FundFlowOpportunity {
  id: string;
  symbol: string;
  sessionDate: string;
  optionType: 'CE' | 'PE';
  direction: 'long' | 'short';
  setupIds: string[];
  supportingSignalIds: string[];
  firstCandleTime: number;
  lastCandleTime: number;
  state: FundFlowOpportunityState;
  marketStructure: FundFlowMarketStructure;
  entryEligible: boolean;
  rejectionReason: string | null;
  entryCandleTime: number | null;
  entryPremium: number | null;
  stopPremium: number | null;
  targetPremium: number | null;
  underlyingInvalidation: number | null;
  underlyingTarget: number | null;
  stopModel: FundFlowStopModel;
  targetModel: FundFlowTargetModel;
  stopDistance: number | null;
  riskRs: number | null;
  quantity: number;
  lotSize: number;
  rewardRisk: number | null;
  evidence: Array<{ candleTime: number; setupId: string; state: string; reason: string }>;
}

export interface FundFlowReplayConfig {
  stopModel?: FundFlowStopModel;
  targetModel?: FundFlowTargetModel;
  fixedStopPoints?: number;
  rewardRisk?: number;
  optionAtrMultiplier?: number;
  lots?: number;
  lotSize?: number;
  maxRiskRs?: number;
  brokeragePerOrderRs?: number;
  slippagePoints?: number;
  cooldownBars?: number;
  chaseExtendedMoves?: boolean;
  reversalEnabled?: boolean;
}

export interface FundFlowReplayTrade {
  opportunityId: string;
  optionType: 'CE' | 'PE';
  entryTime: number;
  exitTime: number;
  entryPremium: number;
  exitPremium: number;
  stopPremium: number;
  targetPremium: number | null;
  quantity: number;
  lotSize: number;
  grossPnlRs: number;
  estimatedCostsRs: number;
  netPnlRs: number;
  mfePoints: number;
  maePoints: number;
  holdingMinutes: number;
  exitReason: 'STOP' | 'TARGET' | 'UNDERLYING_LEVEL' | 'SESSION_CLOSED' | 'BREAKEVEN';
}

export interface FundFlowReplayReport {
  sessionDate: string;
  mode: string;
  stopModel: FundFlowStopModel;
  targetModel: FundFlowTargetModel;
  rawConfirmations: number;
  uniqueOpportunities: number;
  duplicateConfirmationsSuppressed: number;
  eligibleHypotheticalEntries: number;
  rejectedSetups: number;
  ceCount: number;
  peCount: number;
  trades: FundFlowReplayTrade[];
  opportunities: FundFlowOpportunity[];
  audit: Array<{ candleTime: number; setupId: string; optionType: 'CE' | 'PE'; structure: FundFlowMarketStructure; outcome: string; reason: string }>;
  metrics: {
    grossPnlRs: number;
    netPnlRs: number;
    estimatedCostsRs: number;
    wins: number;
    losses: number;
    winRate: number;
    profitFactor: number;
    expectancyRs: number;
    maxDrawdownRs: number;
    averageHoldingMinutes: number;
    averageMfePoints: number;
    averageMaePoints: number;
  };
}

interface SyncBar {
  time: number;
  spot: Candle;
  ce: Candle;
  pe: Candle;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

function sync(spot: Candle[], ce: Candle[], pe: Candle[]): SyncBar[] {
  const byTime = (bars: Candle[]) => new Map(bars.filter((bar) => Number.isFinite(bar.close)).map((bar) => [bar.time, bar]));
  const s = byTime(spot);
  const c = byTime(ce);
  const p = byTime(pe);
  return [...s.keys()]
    .filter((time) => c.has(time) && p.has(time))
    .sort((a, b) => a - b)
    .map((time) => ({ time, spot: s.get(time)!, ce: c.get(time)!, pe: p.get(time)! }));
}

export function classifyFundFlowMarketStructure(
  current: number,
  previous: number,
  levels: FundFlowPreparation['levels'],
): FundFlowMarketStructure {
  if (current >= levels.h1) return 'EXTENDED_ABOVE_H1';
  if (current <= levels.l1) return 'EXTENDED_BELOW_L1';
  if (previous <= levels.h2 && current > levels.h2) return 'BULLISH_BREAKOUT';
  if (previous >= levels.l2 && current < levels.l2) return 'BEARISH_BREAKDOWN';
  if (previous > levels.h2 && current <= levels.h2) return 'FAILED_BREAKOUT';
  if (previous < levels.l2 && current >= levels.l2) return 'FAILED_BREAKDOWN';
  if (previous > levels.h2 && current >= levels.h2) return 'RETEST';
  if (previous < levels.l2 && current <= levels.l2) return 'RETEST';
  if (current > levels.h2 || current < levels.l2) return 'CONTINUATION';
  if (Math.abs(current - previous) <= Math.abs(levels.h1 - levels.h2) * 0.08) return 'CONSOLIDATION';
  return 'INSIDE_H2_L2';
}

function trueRange(current: Candle, previous?: Candle): number {
  return Math.max(current.high - current.low, previous ? Math.abs(current.high - previous.close) : 0, previous ? Math.abs(current.low - previous.close) : 0);
}

function atr(bars: Candle[], index: number, period = 5): number {
  const start = Math.max(0, index - period + 1);
  const ranges = bars.slice(start, index + 1).map((bar, offset) => trueRange(bar, bars[start + offset - 1]));
  return ranges.length ? ranges.reduce((sum, value) => sum + value, 0) / ranges.length : 0;
}

function optionStop(
  model: FundFlowStopModel,
  optionType: 'CE' | 'PE',
  entry: number,
  entryIndex: number,
  bars: SyncBar[],
  preparation: FundFlowPreparation,
  config: Required<Pick<FundFlowReplayConfig, 'fixedStopPoints' | 'optionAtrMultiplier'>>,
): { stopPremium: number; underlyingInvalidation: number | null } {
  const selected = bars.map((bar) => optionType === 'CE' ? bar.ce : bar.pe);
  const recent = selected.slice(Math.max(0, entryIndex - 3), entryIndex + 1);
  const fixed = Math.max(0.05, config.fixedStopPoints);
  let stop = entry - fixed;
  let underlyingInvalidation: number | null = null;
  if (model === 'OPTION_SWING_LOW' || model === 'RETEST_STRUCTURE') {
    stop = Math.min(...recent.map((bar) => bar.low));
  } else if (model === 'OPTION_ATR') {
    stop = entry - Math.max(fixed, atr(selected, entryIndex) * config.optionAtrMultiplier);
  } else if (model === 'UNDERLYING_H2_L2') {
    underlyingInvalidation = optionType === 'CE' ? preparation.levels.h2 : preparation.levels.l2;
  } else if (model === 'FUND_FLOW_INVALIDATION') {
    underlyingInvalidation = preparation.fundFlow;
  }
  if (!Number.isFinite(stop) || stop >= entry) stop = entry - fixed;
  return { stopPremium: round2(Math.max(0.05, stop)), underlyingInvalidation };
}

function targetPremium(entry: number, stop: number, model: FundFlowTargetModel, rewardRisk: number): number | null {
  if (model === 'UNDERLYING_LEVEL') return null;
  return round2(entry + Math.max(0.05, entry - stop) * Math.max(0.25, rewardRisk));
}

function stableOpportunityId(preparation: FundFlowPreparation, signal: FundFlowSignal): string {
  return `${preparation.strategyId}:${preparation.symbol}:${preparation.sessionDate}:${signal.optionType}:${signal.candleTime}`;
}

function appendEvidence(opportunity: FundFlowOpportunity, signal: FundFlowSignal): void {
  opportunity.lastCandleTime = Math.max(opportunity.lastCandleTime, signal.candleTime);
  if (!opportunity.setupIds.includes(signal.setupId)) opportunity.setupIds.push(signal.setupId);
  if (!opportunity.supportingSignalIds.includes(signal.id)) opportunity.supportingSignalIds.push(signal.id);
  opportunity.evidence.push({ candleTime: signal.candleTime, setupId: signal.setupId, state: signal.state, reason: signal.reason });
  if (signal.state === 'CONFIRMED') opportunity.state = 'CONFIRMED';
}

function syntheticSignalFromTransition(
  preparation: FundFlowPreparation,
  transition: FundFlowEvaluation['transitions'][number],
  bars: SyncBar[],
): FundFlowSignal | null {
  const index = bars.findIndex((bar) => bar.time === transition.time);
  if (index < 1) return null;
  const current = bars[index];
  const previous = bars[index - 1];
  const optionType = directionFor(transition.setupId, current.spot.close, preparation.levels);
  const selected = optionType === 'CE' ? current.ce : current.pe;
  const selectedPrevious = optionType === 'CE' ? previous.ce : previous.pe;
  const opposite = optionType === 'CE' ? current.pe : current.ce;
  const oppositePrevious = optionType === 'CE' ? previous.pe : previous.ce;
  const threshold = preparation.premiumSnipper + preparation.tolerancePoints;
  return {
    id: `${preparation.strategyId}:${preparation.symbol}:${preparation.sessionDate}:${transition.setupId}:${optionType}:${transition.time}`,
    strategyId: preparation.strategyId,
    strategyVersion: preparation.strategyVersion,
    symbol: preparation.symbol,
    setupId: transition.setupId,
    state: transition.to === 'PROVISIONAL' ? 'PROVISIONAL' : 'CONFIRMED',
    optionType,
    direction: optionType === 'CE' ? 'long' : 'short',
    candleTime: transition.time,
    entrySpot: current.spot.close,
    stopSpot: optionType === 'CE' ? preparation.levels.h2 : preparation.levels.l2,
    targetSpot: optionType === 'CE' ? preparation.levels.h1 : preparation.levels.l1,
    riskPoints: round2(Math.abs(current.spot.close - (optionType === 'CE' ? preparation.levels.h2 : preparation.levels.l2))),
    rewardPoints: round2(Math.abs((optionType === 'CE' ? preparation.levels.h1 : preparation.levels.l1) - current.spot.close)),
    rrRatio: 0,
    reason: transition.reason,
    predicates: {
      spotBreak: transition.setupId === 'S1' || transition.setupId === 'S2',
      bullishRetest: transition.setupId === 'S3' && optionType === 'CE',
      bearishRetest: transition.setupId === 'S3' && optionType === 'PE',
      selectedRising: selected.close > selectedPrevious.close,
      oppositeFalling: opposite.close < oppositePrevious.close,
      oppositeAtOrBelowThreshold: opposite.close <= threshold,
      synchronized: true,
      fresh: true,
      threshold,
      selectedClose: selected.close,
      selectedPreviousClose: selectedPrevious.close,
      oppositeClose: opposite.close,
      oppositePreviousClose: oppositePrevious.close,
      spotClose: current.spot.close,
      previousSpotClose: previous.spot.close,
    },
    levelRegistry: { availableAt: current.spot.close, levels: [
      { id: 'H2', label: 'H2', price: preparation.levels.h2, kind: 'strategy' },
      { id: 'H1', label: 'H1', price: preparation.levels.h1, kind: 'strategy' },
      { id: 'FF', label: 'Fund Flow', price: preparation.fundFlow, kind: 'reference' },
      { id: 'L2', label: 'L2', price: preparation.levels.l2, kind: 'strategy' },
      { id: 'L1', label: 'L1', price: preparation.levels.l1, kind: 'strategy' },
    ] },
    dataSource: preparation.source,
    observationOnly: true,
  };
}

export function buildFundFlowOpportunityLedger(input: {
  preparation: FundFlowPreparation;
  evaluation: FundFlowEvaluation;
  spot: Candle[];
  monitoredCe: Candle[];
  monitoredPe: Candle[];
  config?: FundFlowReplayConfig;
}): { opportunities: FundFlowOpportunity[]; audit: FundFlowReplayReport['audit']; rawConfirmations: number; duplicateConfirmationsSuppressed: number } {
  const config = input.config ?? {};
  const bars = sync(input.spot, input.monitoredCe, input.monitoredPe);
  const byTime = new Map(bars.map((bar, index) => [bar.time, { bar, index }]));
  const persistedSignals = new Map(input.evaluation.signals.map((signal) => [`${signal.setupId}:${signal.candleTime}`, signal]));
  const signals = input.evaluation.transitions
    .filter((transition) => transition.to === 'CONFIRMED' || transition.to === 'PROVISIONAL')
    .map((transition) => persistedSignals.get(`${transition.setupId}:${transition.time}`) ?? syntheticSignalFromTransition(input.preparation, transition, bars))
    .filter((signal): signal is FundFlowSignal => Boolean(signal))
    .sort((a, b) => a.candleTime - b.candleTime);
  const opportunities: FundFlowOpportunity[] = [];
  const audit: FundFlowReplayReport['audit'] = [];
  const maxGap = 15 * 60;
  for (const transition of input.evaluation.transitions) {
    const signal = input.evaluation.signals.find((item) => item.candleTime === transition.time && item.setupId === transition.setupId);
    const record = byTime.get(transition.time);
    if (!record) continue;
    audit.push({
      candleTime: transition.time,
      setupId: transition.setupId,
      optionType: signal?.optionType ?? (transition.setupId === 'S2' || transition.setupId === 'S4' ? 'PE' : 'CE'),
      structure: record.index === 0 ? 'INSIDE_H2_L2' : classifyFundFlowMarketStructure(record.bar.spot.close, bars[record.index - 1].spot.close, input.preparation.levels),
      outcome: transition.to,
      reason: transition.reason,
    });
  }
  for (const signal of signals) {
    const structure = (() => {
      const record = byTime.get(signal.candleTime);
      return record && record.index > 0 ? classifyFundFlowMarketStructure(record.bar.spot.close, bars[record.index - 1].spot.close, input.preparation.levels) : 'INSIDE_H2_L2';
    })();
    const prior = opportunities.at(-1);
    if (prior && prior.optionType === signal.optionType && signal.candleTime - prior.lastCandleTime <= maxGap && !['STOPPED', 'TARGET_REACHED', 'INVALIDATED', 'SESSION_CLOSED'].includes(prior.state)) {
      appendEvidence(prior, signal);
      continue;
    }
    const opportunity: FundFlowOpportunity = {
      id: stableOpportunityId(input.preparation, signal),
      symbol: input.preparation.symbol,
      sessionDate: input.preparation.sessionDate,
      optionType: signal.optionType,
      direction: signal.direction,
      setupIds: [signal.setupId],
      supportingSignalIds: [signal.id],
      firstCandleTime: signal.candleTime,
      lastCandleTime: signal.candleTime,
      state: signal.state === 'CONFIRMED' ? 'CONFIRMED' : 'CANDIDATE',
      marketStructure: structure,
      entryEligible: false,
      rejectionReason: null,
      entryCandleTime: null,
      entryPremium: null,
      stopPremium: null,
      targetPremium: null,
      underlyingInvalidation: null,
      underlyingTarget: null,
      stopModel: config.stopModel ?? 'UNDERLYING_H2_L2',
      targetModel: config.targetModel ?? 'UNDERLYING_LEVEL',
      stopDistance: null,
      riskRs: null,
      quantity: Math.max(1, (config.lots ?? 1) * (config.lotSize ?? 1)),
      lotSize: Math.max(1, config.lotSize ?? 1),
      rewardRisk: null,
      evidence: [],
    };
    appendEvidence(opportunity, signal);
    opportunities.push(opportunity);
  }
  const duplicateConfirmationsSuppressed = Math.max(0, signals.length - opportunities.length);
  return { opportunities, audit, rawConfirmations: signals.length, duplicateConfirmationsSuppressed };
}

export function runFundFlowReplayLab(input: {
  preparation: FundFlowPreparation;
  evaluation: FundFlowEvaluation;
  spot: Candle[];
  monitoredCe: Candle[];
  monitoredPe: Candle[];
  config?: FundFlowReplayConfig;
}): FundFlowReplayReport {
  const config: Required<FundFlowReplayConfig> = {
    stopModel: 'UNDERLYING_H2_L2',
    targetModel: 'UNDERLYING_LEVEL',
    fixedStopPoints: 12,
    rewardRisk: 1.5,
    optionAtrMultiplier: 1.5,
    lots: 1,
    lotSize: 1,
    maxRiskRs: 100_000,
    brokeragePerOrderRs: 30,
    slippagePoints: 0.1,
    cooldownBars: 3,
    chaseExtendedMoves: false,
    reversalEnabled: false,
    ...input.config,
  };
  const bars = sync(input.spot, input.monitoredCe, input.monitoredPe);
  const ledger = buildFundFlowOpportunityLedger({ ...input, config });
  const trades: FundFlowReplayTrade[] = [];
  let cooldownUntil = -1;
  const opportunities = ledger.opportunities.map((opportunity) => {
    const first = bars.findIndex((bar) => bar.time === opportunity.firstCandleTime);
    const next = first + 1;
    if (first < 0 || next >= bars.length) {
      opportunity.state = 'SESSION_CLOSED';
      opportunity.rejectionReason = 'No next completed exact option candle was available for the documented entry model.';
      return opportunity;
    }
    const signalBar = bars[first];
    const structure = opportunity.marketStructure;
    if (!config.chaseExtendedMoves && (structure === 'EXTENDED_ABOVE_H1' || structure === 'EXTENDED_BELOW_L1')) {
      opportunity.state = 'INVALIDATED';
      opportunity.rejectionReason = 'Rejected: move was already extended beyond H1/L1; no chase entry.';
      return opportunity;
    }
    if (first <= cooldownUntil) {
      opportunity.state = 'COOLDOWN';
      opportunity.rejectionReason = 'Rejected: cooldown after the previous research trade.';
      return opportunity;
    }
    const optionBars = bars.map((bar) => opportunity.optionType === 'CE' ? bar.ce : bar.pe);
    const entryBar = bars[next];
    const entry = entryBar[opportunity.optionType === 'CE' ? 'ce' : 'pe'].open;
    const plan = optionStop(opportunity.stopModel, opportunity.optionType, entry, next, bars, input.preparation, config);
    const hardStopDistance = Math.max(0.05, entry - plan.stopPremium);
    const quantity = Math.max(1, config.lots * config.lotSize);
    const riskRs = hardStopDistance * quantity + config.brokeragePerOrderRs * 2;
    opportunity.entryCandleTime = entryBar.time;
    opportunity.entryPremium = round2(entry);
    opportunity.stopPremium = plan.stopPremium;
    opportunity.targetPremium = targetPremium(entry, plan.stopPremium, opportunity.targetModel, config.rewardRisk);
    opportunity.underlyingInvalidation = plan.underlyingInvalidation;
    opportunity.underlyingTarget = opportunity.optionType === 'CE' ? input.preparation.levels.h1 : input.preparation.levels.l1;
    opportunity.stopDistance = round2(hardStopDistance);
    opportunity.riskRs = round2(riskRs);
    opportunity.quantity = quantity;
    opportunity.lotSize = config.lotSize;
    opportunity.rewardRisk = opportunity.targetPremium == null ? null : round2((opportunity.targetPremium - entry) / hardStopDistance);
    if (riskRs > config.maxRiskRs) {
      opportunity.state = 'INVALIDATED';
      opportunity.rejectionReason = `Rejected: required risk ₹${riskRs.toFixed(2)} exceeds budget ₹${config.maxRiskRs.toFixed(2)}.`;
      return opportunity;
    }
    opportunity.state = 'ENTRY_ELIGIBLE';
    opportunity.entryEligible = true;
    let stop = plan.stopPremium;
    let target = opportunity.targetPremium;
    let maxFavorable = 0;
    let maxAdverse = 0;
    let exitIndex = bars.length - 1;
    let exitPremium = bars.at(-1)![opportunity.optionType === 'CE' ? 'ce' : 'pe'].close;
    let exitReason: FundFlowReplayTrade['exitReason'] = 'SESSION_CLOSED';
    for (let index = next; index < bars.length; index += 1) {
      const bar = bars[index];
      const option = bar[opportunity.optionType === 'CE' ? 'ce' : 'pe'];
      maxFavorable = Math.max(maxFavorable, option.high - entry);
      maxAdverse = Math.max(maxAdverse, entry - option.low);
      if (config.targetModel === 'UNDERLYING_LEVEL' && (opportunity.optionType === 'CE' ? bar.spot.high >= opportunity.underlyingTarget! : bar.spot.low <= opportunity.underlyingTarget!)) {
        exitIndex = index; exitPremium = option.close; exitReason = 'UNDERLYING_LEVEL'; break;
      }
      if (config.targetModel === 'BREAK_EVEN_R' && maxFavorable >= hardStopDistance * config.rewardRisk) stop = Math.max(stop, entry + config.slippagePoints);
      if (config.targetModel === 'SWING_TRAIL') stop = Math.max(stop, option.low);
      if (config.targetModel === 'ATR_TRAIL') stop = Math.max(stop, option.close - atr(optionBars, index) * config.optionAtrMultiplier);
      if (config.targetModel === 'TARGET_TRAIL' && target != null && maxFavorable >= target - entry) stop = Math.max(stop, entry + config.slippagePoints);
      if (option.low <= stop) { exitIndex = index; exitPremium = option.open < stop ? option.open : stop; exitReason = stop >= entry ? 'BREAKEVEN' : 'STOP'; break; }
      if (target != null && option.high >= target) { exitIndex = index; exitPremium = option.open > target ? option.open : target; exitReason = 'TARGET'; break; }
    }
    opportunity.state = exitReason === 'TARGET' || exitReason === 'UNDERLYING_LEVEL' ? 'TARGET_REACHED' : exitReason === 'STOP' || exitReason === 'BREAKEVEN' ? 'STOPPED' : 'SESSION_CLOSED';
    const entryPremium = opportunity.entryPremium!;
    const grossPnlRs = round2((exitPremium - entryPremium) * quantity);
    const estimatedCostsRs = round2(config.brokeragePerOrderRs * 2 + config.slippagePoints * quantity * 2);
    const netPnlRs = round2(grossPnlRs - estimatedCostsRs);
    trades.push({ opportunityId: opportunity.id, optionType: opportunity.optionType, entryTime: entryBar.time, exitTime: bars[exitIndex].time, entryPremium, exitPremium: round2(exitPremium), stopPremium: plan.stopPremium, targetPremium: opportunity.targetPremium, quantity, lotSize: config.lotSize, grossPnlRs, estimatedCostsRs, netPnlRs, mfePoints: round2(maxFavorable), maePoints: round2(maxAdverse), holdingMinutes: round2((bars[exitIndex].time - entryBar.time) / 60), exitReason });
    cooldownUntil = exitIndex + config.cooldownBars;
    return opportunity;
  });
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const trade of trades) { equity += trade.netPnlRs; peak = Math.max(peak, equity); maxDrawdown = Math.max(maxDrawdown, peak - equity); }
  const gross = round2(trades.reduce((sum, trade) => sum + trade.grossPnlRs, 0));
  const costs = round2(trades.reduce((sum, trade) => sum + trade.estimatedCostsRs, 0));
  const net = round2(gross - costs);
  const wins = trades.filter((trade) => trade.netPnlRs > 0).length;
  const losses = trades.filter((trade) => trade.netPnlRs < 0).length;
  const positive = trades.filter((trade) => trade.netPnlRs > 0).reduce((sum, trade) => sum + trade.netPnlRs, 0);
  const negative = Math.abs(trades.filter((trade) => trade.netPnlRs < 0).reduce((sum, trade) => sum + trade.netPnlRs, 0));
  return {
    sessionDate: input.preparation.sessionDate,
    mode: 'ACTUAL_OPTION_REPLAY',
    stopModel: config.stopModel,
    targetModel: config.targetModel,
    rawConfirmations: ledger.rawConfirmations,
    uniqueOpportunities: opportunities.length,
    duplicateConfirmationsSuppressed: ledger.duplicateConfirmationsSuppressed,
    eligibleHypotheticalEntries: trades.length,
    rejectedSetups: opportunities.filter((item) => !item.entryEligible).length,
    ceCount: opportunities.filter((item) => item.optionType === 'CE').length,
    peCount: opportunities.filter((item) => item.optionType === 'PE').length,
    trades,
    opportunities,
    audit: ledger.audit,
    metrics: {
      grossPnlRs: gross, netPnlRs: net, estimatedCostsRs: costs, wins, losses,
      winRate: trades.length ? round2((wins / trades.length) * 100) : 0,
      profitFactor: negative ? round2(positive / negative) : positive ? 9.99 : 0,
      expectancyRs: trades.length ? round2(net / trades.length) : 0,
      maxDrawdownRs: round2(maxDrawdown),
      averageHoldingMinutes: trades.length ? round2(trades.reduce((sum, trade) => sum + trade.holdingMinutes, 0) / trades.length) : 0,
      averageMfePoints: trades.length ? round2(trades.reduce((sum, trade) => sum + trade.mfePoints, 0) / trades.length) : 0,
      averageMaePoints: trades.length ? round2(trades.reduce((sum, trade) => sum + trade.maePoints, 0) / trades.length) : 0,
    },
  };
}
