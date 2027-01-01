import { snipperInputLevelsFromClose, snipperValueFromPremiums } from './snipper';
import type { Candle, SymbolId } from '../types/trading';

export const FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_ID = 'fundflow_opposite_premium_sniper' as const;
export const FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_VERSION = '1.0.0' as const;
export const DEFAULT_OPPOSITE_PREMIUM_TOLERANCE = 8;
export const FUNDFLOW_FACTOR = 0.2611;

export type FundFlowSetupId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6';
export type FundFlowState = 'WAITING' | 'APPROACHING' | 'PROVISIONAL' | 'CONFIRMED' | 'INVALIDATED' | 'EXPIRED';
export type FundFlowConfirmationMode = 'AGGRESSIVE' | 'BALANCED' | 'CONSERVATIVE';
export type ForecastValidationStatus = 'PENDING' | 'GENERATED' | 'VERIFIED' | 'BLOCKED' | 'STALE';

export interface ForecastInputEvidence {
  role: 'underlying' | 'reference_ce' | 'reference_pe';
  instrumentKey: string;
  sourceSessionDate: string;
  targetSessionDate: string;
  strike?: number;
  expiry?: string;
  brokerEndpoint: string;
  candleInterval: '1d' | '5m' | '1m' | 'LTP';
  priceField: string;
  closingPriceMethod: 'OFFICIAL_DAILY_OHLC' | 'FINAL_REGULAR_SESSION_CANDLE' | 'CLOSING_SESSION_CANDLE' | 'LTP';
  brokerTimestamp: string;
  retrievalTimestamp: string;
  sourceClassification: string;
  selectedEvidence: Record<string, unknown>;
}

export interface ForecastProvenance {
  schemaVersion: '1.0.0';
  referenceSessionDate: string;
  targetSessionDate: string;
  formulaVersion: string;
  validationStatus: ForecastValidationStatus;
  validationCheckedAt: string;
  validationErrors: string[];
  inputs: {
    underlying: ForecastInputEvidence;
    referenceCe: ForecastInputEvidence;
    referencePe: ForecastInputEvidence;
  };
  revision: number;
  originalForecastPreserved: true;
}

export interface FundFlowPreparation {
  strategyId: typeof FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_ID;
  strategyVersion: typeof FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_VERSION;
  formulaId: 'fundflow_nearest100_opposite_premium_2611';
  formulaVersion: '1.0.0';
  symbol: SymbolId;
  sessionDate: string;
  inputDate: string;
  inputTimestamp: string;
  source: string;
  previousClose: number;
  fundFlow: number;
  reference: {
    ceStrike: number;
    peStrike: number;
    cePremium: number;
    pePremium: number;
    ceInstrumentKey?: string;
    peInstrumentKey?: string;
  };
  monitored: {
    strike: number;
    expiry: string;
    ceInstrumentKey?: string;
    peInstrumentKey?: string;
  };
  premiumSnipper: number;
  levels: { h1: number; h2: number; l2: number; l1: number };
  tolerancePoints: number;
  /** New records must carry provenance before they can become execution-eligible. */
  validationStatus?: ForecastValidationStatus;
  validationCheckedAt?: string;
  validationErrors?: string[];
  provenance?: ForecastProvenance;
  validationRevision?: number;
}

export function validateForecastProvenance(preparation: unknown): { valid: boolean; status: ForecastValidationStatus; errors: string[] } {
  const p = preparation as Partial<FundFlowPreparation> | null;
  const provenance = p?.provenance;
  const errors: string[] = [];
  if (!p || typeof p !== 'object') errors.push('Preparation is missing.');
  if (p?.validationStatus === 'STALE') errors.push('Preparation is stale.');
  if (p?.validationStatus === 'BLOCKED') errors.push(...(p.validationErrors ?? ['Preparation is blocked.']));
  if ((p as { validationStatus?: string } | null)?.validationStatus === 'READY') errors.push('Legacy READY is not authoritative; explicit verification is required.');
  if (!provenance) errors.push('Immutable forecast provenance is missing.');
  const inputs = provenance?.inputs;
  if (provenance && provenance.referenceSessionDate !== p?.inputDate) errors.push('Provenance reference session does not match inputDate.');
  if (provenance && provenance.targetSessionDate !== p?.sessionDate) errors.push('Provenance target session does not match sessionDate.');
  if (provenance && provenance.originalForecastPreserved !== true) errors.push('Original forecast preservation marker is missing.');
  if (provenance && provenance.formulaVersion !== p?.formulaVersion) errors.push('Formula version does not match the preparation.');
  for (const [name, evidence] of Object.entries(inputs ?? {})) {
    if (!evidence || typeof evidence !== 'object') { errors.push(`${name} evidence is missing.`); continue; }
    if (evidence.sourceSessionDate !== p?.inputDate) errors.push(`${name} evidence has the wrong source session.`);
    if (evidence.targetSessionDate !== p?.sessionDate) errors.push(`${name} evidence has the wrong target session.`);
    if (!evidence.instrumentKey || !evidence.brokerEndpoint || !evidence.priceField || !evidence.closingPriceMethod) errors.push(`${name} evidence is incomplete.`);
    if (!evidence.brokerTimestamp || !evidence.retrievalTimestamp || !evidence.selectedEvidence || Object.keys(evidence.selectedEvidence).length === 0) errors.push(`${name} immutable broker evidence is incomplete.`);
  }
  if (inputs?.underlying && inputs.underlying.instrumentKey !== `NSE_INDEX|${p?.symbol === 'NIFTY50' ? 'Nifty 50' : p?.symbol === 'BANKNIFTY' ? 'Nifty Bank' : 'SENSEX'}`) errors.push('Underlying instrument mapping is incorrect.');
  if (inputs?.referenceCe && (!p?.reference || !p?.monitored || inputs.referenceCe.strike !== p.reference.ceStrike || inputs.referenceCe.expiry !== p.monitored.expiry || (!inputs.referenceCe.instrumentKey.startsWith('NSE_FO|') && !inputs.referenceCe.instrumentKey.startsWith('BSE_FO|')))) errors.push('Reference CE mapping is incorrect.');
  if (inputs?.referencePe && (!p?.reference || !p?.monitored || inputs.referencePe.strike !== p.reference.peStrike || inputs.referencePe.expiry !== p.monitored.expiry || (!inputs.referencePe.instrumentKey.startsWith('NSE_FO|') && !inputs.referencePe.instrumentKey.startsWith('BSE_FO|')))) errors.push('Reference PE mapping is incorrect.');
  const status = errors.length ? (p?.validationStatus === 'STALE' ? 'STALE' : 'BLOCKED') : 'VERIFIED';
  return { valid: errors.length === 0, status, errors: [...new Set(errors)] };
}

export function isForecastExecutionEligible(preparation: unknown): boolean {
  const result = validateForecastProvenance(preparation);
  return result.valid && (preparation as Partial<FundFlowPreparation>).validationStatus === 'VERIFIED';
}

export interface FundFlowContractIdentity {
  instrumentKey: string;
  underlying: SymbolId;
  exchange: string;
  expiry: string;
  strike: number;
  optionType: 'CE' | 'PE';
  role: 'reference' | 'monitored';
  tradingSymbol?: string;
  lotSize?: number;
  tickSize?: number;
  source: string;
}

export interface FundFlowContractMapping {
  symbol: SymbolId;
  sessionDate: string;
  expiry: string;
  reference: { ce: FundFlowContractIdentity; pe: FundFlowContractIdentity };
  monitored: { ce: FundFlowContractIdentity; pe: FundFlowContractIdentity };
  underlying: { instrumentKey: string; underlying: SymbolId; exchange: string; role: 'underlying'; source: string };
}

export interface FundFlowLevelRegistry {
  availableAt: number;
  levels: Array<{ id: string; label: string; price: number; kind: 'strategy' | 'reference' | 'profile' | 'swing' }>;
}

export interface FundFlowEvaluationInput {
  preparation: FundFlowPreparation;
  spot: Candle[];
  monitoredCe: Candle[];
  monitoredPe: Candle[];
  confirmationMode?: FundFlowConfirmationMode;
  tolerancePoints?: number;
  nowSeconds?: number;
  maxStaleSeconds?: number;
  completedCandleTimes?: ReadonlySet<number>;
  minimumRiskReward?: number;
  levelRegistry?: FundFlowLevelRegistry;
}

export interface FundFlowPredicateTrace {
  spotBreak: boolean;
  bullishRetest: boolean;
  bearishRetest: boolean;
  selectedRising: boolean;
  oppositeFalling: boolean;
  oppositeAtOrBelowThreshold: boolean;
  synchronized: boolean;
  fresh: boolean;
  threshold: number;
  selectedClose: number;
  selectedPreviousClose: number;
  oppositeClose: number;
  oppositePreviousClose: number;
  spotClose: number;
  previousSpotClose: number;
}

export interface FundFlowSignal {
  id: string;
  strategyId: typeof FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_ID;
  strategyVersion: typeof FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_VERSION;
  symbol: SymbolId;
  setupId: FundFlowSetupId;
  state: Exclude<FundFlowState, 'WAITING' | 'APPROACHING' | 'EXPIRED'>;
  optionType: 'CE' | 'PE';
  direction: 'long' | 'short';
  candleTime: number;
  entrySpot: number;
  stopSpot: number;
  targetSpot: number;
  riskPoints: number;
  rewardPoints: number;
  rrRatio: number;
  reason: string;
  predicates: FundFlowPredicateTrace;
  levelRegistry: FundFlowLevelRegistry;
  dataSource: string;
  observationOnly: true;
}

export interface FundFlowEvaluation {
  readiness: { ready: boolean; reason: string; synchronizedBars: number; evaluatedBars: number };
  preparation: FundFlowPreparation;
  signals: FundFlowSignal[];
  transitions: Array<{ time: number; setupId: FundFlowSetupId; from: FundFlowState; to: FundFlowState; reason: string }>;
  blockedReasons: string[];
}

export interface CompletedSynchronizedCandlePrefix {
  spot: Candle[];
  monitoredCe: Candle[];
  monitoredPe: Candle[];
  completedCandleTimes: ReadonlySet<number>;
  cutoffTime: number | null;
  synchronizedTimes: number[];
}

/** Return the chronological synchronized prefix available at an observation timestamp. */
export function completedSynchronizedCandlePrefix(input: {
  spot: Candle[];
  monitoredCe: Candle[];
  monitoredPe: Candle[];
  asOfSeconds: number;
  timeframeSeconds?: number;
}): CompletedSynchronizedCandlePrefix {
  const timeframe = input.timeframeSeconds ?? 300;
  const validTimes = (bars: Candle[]) => new Set(bars.filter((bar) => Number.isFinite(bar.close)).map((bar) => bar.time));
  const spotTimes = validTimes(input.spot);
  const ceTimes = validTimes(input.monitoredCe);
  const peTimes = validTimes(input.monitoredPe);
  const synchronizedTimes = [...spotTimes]
    .filter((time) => ceTimes.has(time) && peTimes.has(time) && time + timeframe <= input.asOfSeconds)
    .sort((a, b) => a - b);
  const completed = new Set(synchronizedTimes);
  const keep = (bar: Candle) => completed.has(bar.time);
  return {
    spot: input.spot.filter(keep).sort((a, b) => a.time - b.time),
    monitoredCe: input.monitoredCe.filter(keep).sort((a, b) => a.time - b.time),
    monitoredPe: input.monitoredPe.filter(keep).sort((a, b) => a.time - b.time),
    completedCandleTimes: completed,
    cutoffTime: synchronizedTimes.at(-1) ?? null,
    synchronizedTimes,
  };
}

function finitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function round2(value: number) { return Math.round(value * 100) / 100; }

export function buildFundFlowPreparation(input: {
  symbol: SymbolId;
  sessionDate: string;
  inputDate: string;
  previousClose: number;
  referenceCePremium: number;
  referencePePremium: number;
  expiry: string;
  monitoredStrike?: number;
  inputTimestamp?: string;
  source?: string;
  tolerancePoints?: number;
  referenceCeInstrumentKey?: string;
  referencePeInstrumentKey?: string;
  monitoredCeInstrumentKey?: string;
  monitoredPeInstrumentKey?: string;
  provenance?: ForecastProvenance;
  validationStatus?: ForecastValidationStatus;
  validationCheckedAt?: string;
  validationErrors?: string[];
  validationRevision?: number;
}): FundFlowPreparation {
  if (!finitePositive(input.previousClose)) throw new Error('Previous close must be a positive finite number.');
  if (![input.referenceCePremium, input.referencePePremium].every((value) => Number.isFinite(value) && value >= 0)) throw new Error('Reference premiums must be finite non-negative numbers.');
  if (!input.expiry) throw new Error('A verified option expiry is required.');
  const { fundFlow, ceStrike, peStrike } = snipperInputLevelsFromClose(input.previousClose);
  const premiumSnipper = snipperValueFromPremiums(input.referenceCePremium, input.referencePePremium);
  const preparation: FundFlowPreparation = {
    strategyId: FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_ID,
    strategyVersion: FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_VERSION,
    formulaId: 'fundflow_nearest100_opposite_premium_2611',
    formulaVersion: '1.0.0',
    symbol: input.symbol,
    sessionDate: input.sessionDate,
    inputDate: input.inputDate,
    inputTimestamp: input.inputTimestamp ?? new Date().toISOString(),
    source: input.source ?? 'UPSTOX_HISTORICAL_CANDLES',
    previousClose: input.previousClose,
    fundFlow,
    reference: { ceStrike, peStrike, cePremium: input.referenceCePremium, pePremium: input.referencePePremium, ceInstrumentKey: input.referenceCeInstrumentKey, peInstrumentKey: input.referencePeInstrumentKey },
    monitored: { strike: input.monitoredStrike ?? fundFlow, expiry: input.expiry, ceInstrumentKey: input.monitoredCeInstrumentKey, peInstrumentKey: input.monitoredPeInstrumentKey },
    premiumSnipper,
    levels: { h1: fundFlow + premiumSnipper, h2: fundFlow + premiumSnipper * FUNDFLOW_FACTOR, l2: fundFlow - premiumSnipper * FUNDFLOW_FACTOR, l1: fundFlow - premiumSnipper },
    tolerancePoints: Math.max(0, input.tolerancePoints ?? DEFAULT_OPPOSITE_PREMIUM_TOLERANCE),
  };
  if (input.validationStatus) preparation.validationStatus = input.validationStatus;
  if (input.validationCheckedAt) preparation.validationCheckedAt = input.validationCheckedAt;
  if (input.validationErrors) preparation.validationErrors = input.validationErrors;
  if (input.provenance) preparation.provenance = input.provenance;
  if (input.validationRevision !== undefined) preparation.validationRevision = input.validationRevision;
  return preparation;
}

function validateIdentity(identity: FundFlowContractIdentity, expected: { role: FundFlowContractIdentity['role']; optionType: FundFlowContractIdentity['optionType']; symbol: SymbolId; expiry: string; strike: number }) {
  return identity.instrumentKey.length > 0 && identity.underlying === expected.symbol && identity.role === expected.role && identity.optionType === expected.optionType && identity.expiry === expected.expiry && identity.strike === expected.strike && identity.source.length > 0;
}

export function validateFundFlowContractMapping(mapping: FundFlowContractMapping): { valid: boolean; reason: string } {
  if (!mapping.underlying.instrumentKey || mapping.underlying.underlying !== mapping.symbol || mapping.underlying.role !== 'underlying') return { valid: false, reason: 'Underlying mapping is missing or does not match the selected symbol.' };
  const checks = [
    validateIdentity(mapping.reference.ce, { role: 'reference', optionType: 'CE', symbol: mapping.symbol, expiry: mapping.expiry, strike: mapping.reference.ce.strike }),
    validateIdentity(mapping.reference.pe, { role: 'reference', optionType: 'PE', symbol: mapping.symbol, expiry: mapping.expiry, strike: mapping.reference.pe.strike }),
    validateIdentity(mapping.monitored.ce, { role: 'monitored', optionType: 'CE', symbol: mapping.symbol, expiry: mapping.expiry, strike: mapping.monitored.ce.strike }),
    validateIdentity(mapping.monitored.pe, { role: 'monitored', optionType: 'PE', symbol: mapping.symbol, expiry: mapping.expiry, strike: mapping.monitored.pe.strike }),
  ];
  if (checks.some((valid) => !valid)) return { valid: false, reason: 'One or more contract records do not match the exact role, option type, symbol, expiry, strike, or source.' };
  if (mapping.monitored.ce.strike !== mapping.monitored.pe.strike) return { valid: false, reason: 'The monitored CE/PE pair must share the same Fund Flow strike.' };
  if (new Set([mapping.reference.ce.instrumentKey, mapping.reference.pe.instrumentKey, mapping.monitored.ce.instrumentKey, mapping.monitored.pe.instrumentKey]).size !== 4) return { valid: false, reason: 'Reference and monitored instruments must not reuse the same instrument key.' };
  return { valid: true, reason: 'Exact reference and monitored contract mapping is valid.' };
}

export function buildFundFlowLevelRegistry(preparation: FundFlowPreparation, availableAt: number, extra: Array<{ id: string; label: string; price: number; kind: 'profile' | 'swing' }> = []): FundFlowLevelRegistry {
  const levels = [
    { id: 'H2', label: 'H2', price: preparation.levels.h2, kind: 'strategy' as const },
    { id: 'H1', label: 'H1', price: preparation.levels.h1, kind: 'strategy' as const },
    { id: 'FF', label: 'Fund Flow', price: preparation.fundFlow, kind: 'reference' as const },
    { id: 'L2', label: 'L2', price: preparation.levels.l2, kind: 'strategy' as const },
    { id: 'L1', label: 'L1', price: preparation.levels.l1, kind: 'strategy' as const },
    ...extra,
  ].filter((level) => Number.isFinite(level.price));
  return { availableAt, levels };
}

function synchronize(spot: Candle[], ce: Candle[], pe: Candle[]) {
  const byTime = (bars: Candle[]) => new Map(bars.filter((bar) => finitePositive(bar.close)).map((bar) => [bar.time, bar]));
  const spotByTime = byTime(spot); const ceByTime = byTime(ce); const peByTime = byTime(pe);
  return [...spotByTime.keys()].filter((time) => ceByTime.has(time) && peByTime.has(time)).sort().map((time) => ({ time, spot: spotByTime.get(time)!, ce: ceByTime.get(time)!, pe: peByTime.get(time)! }));
}

function stale(bar: Candle, nowSeconds: number, maxStaleSeconds: number) {
  return nowSeconds - bar.time > maxStaleSeconds || bar.time > nowSeconds + 1;
}

export function directionFor(setupId: FundFlowSetupId, currentSpot: number, levels: FundFlowPreparation['levels']): 'CE' | 'PE' {
  // S3 is shared by both retest directions. A retest at/under L2 is a PE
  // setup; a retest at/over H2 remains a CE setup. The previous implementation
  // always mapped S3 to CE, which dropped bearish retests from the ledger.
  if (setupId === 'S3' && currentSpot <= levels.l2) return 'PE';
  return setupId === 'S2' || setupId === 'S4' ? 'PE' : 'CE';
}

function setupFor(current: number, previous: number, h2: number, l2: number, ceRising: boolean, peRising: boolean, ceWeak: boolean, peWeak: boolean): FundFlowSetupId | null {
  const bullishBreak = previous <= h2 && current > h2;
  const bearishBreak = previous >= l2 && current < l2;
  const bullishRetest = previous > h2 && current >= h2;
  const bearishRetest = previous < l2 && current <= l2;
  const failedH2 = previous > h2 && current < h2;
  const failedL2 = previous < l2 && current > l2;
  if ((bullishBreak || bullishRetest) && ceRising && peWeak) return bullishRetest ? 'S3' : 'S1';
  if ((bearishBreak || bearishRetest) && peRising && ceWeak) return bearishRetest ? 'S3' : 'S2';
  if (failedH2 && peRising && ceWeak) return 'S4';
  if (failedL2 && ceRising && peWeak) return 'S5';
  if (current > l2 && current < h2 && ((current > previous && ceRising && peWeak) || (current < previous && peRising && ceWeak))) return 'S6';
  return null;
}

export function evaluateFundFlowOppositePremium(input: FundFlowEvaluationInput): FundFlowEvaluation {
  const mode = input.confirmationMode ?? 'BALANCED';
  const tolerance = Math.max(0, input.tolerancePoints ?? input.preparation.tolerancePoints);
  const threshold = input.preparation.premiumSnipper + tolerance;
  const bars = synchronize(input.spot, input.monitoredCe, input.monitoredPe);
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxStale = input.maxStaleSeconds ?? 360;
  const blockedReasons: string[] = [];
  if (input.preparation.monitored.strike !== input.preparation.fundFlow) blockedReasons.push('Monitored strike is not the Fund Flow strike.');
  if (bars.length < 2) blockedReasons.push('Spot, monitored CE and monitored PE do not have two synchronized candles.');
  const ready = blockedReasons.length === 0;
  const signals: FundFlowSignal[] = [];
  const transitions: FundFlowEvaluation['transitions'] = [];
  const seen = new Set<string>();
  for (let index = 1; index < bars.length; index += 1) {
    const current = bars[index]; const previous = bars[index - 1];
    const completed = input.completedCandleTimes ? input.completedCandleTimes.has(current.time) : current.time < now - 1;
    // A supplied completed-candle set is the explicit historical replay seam.
    // Historical bars are not stale merely because the wall clock is later;
    // live scans omit this set and retain the strict freshness gate.
    const fresh = input.completedCandleTimes ? true : ![current.spot, current.ce, current.pe].some((bar) => stale(bar, now, maxStale));
    const ceRising = current.ce.close > previous.ce.close;
    const peRising = current.pe.close > previous.pe.close;
    const ceWeak = current.ce.close < previous.ce.close && current.ce.close <= threshold;
    const peWeak = current.pe.close < previous.pe.close && current.pe.close <= threshold;
    const setupId = setupFor(current.spot.close, previous.spot.close, input.preparation.levels.h2, input.preparation.levels.l2, ceRising, peRising, ceWeak, peWeak);
    if (!setupId) continue;
    const optionType = directionFor(setupId, current.spot.close, input.preparation.levels);
    const selected = optionType === 'CE' ? current.ce : current.pe;
    const selectedPrevious = optionType === 'CE' ? previous.ce : previous.pe;
    const opposite = optionType === 'CE' ? current.pe : current.ce;
    const oppositePrevious = optionType === 'CE' ? previous.pe : previous.ce;
    const trace: FundFlowPredicateTrace = {
      spotBreak: setupId === 'S1' || setupId === 'S2',
      bullishRetest: setupId === 'S3' && optionType === 'CE',
      bearishRetest: setupId === 'S3' && optionType === 'PE',
      selectedRising: selected.close > selectedPrevious.close,
      oppositeFalling: opposite.close < oppositePrevious.close,
      oppositeAtOrBelowThreshold: opposite.close <= threshold,
      synchronized: true,
      fresh,
      threshold,
      selectedClose: selected.close,
      selectedPreviousClose: selectedPrevious.close,
      oppositeClose: opposite.close,
      oppositePreviousClose: oppositePrevious.close,
      spotClose: current.spot.close,
      previousSpotClose: previous.spot.close,
    };
    const qualityPass = completed && fresh;
    const confirmed = mode === 'AGGRESSIVE' ? false : mode === 'BALANCED' ? qualityPass : qualityPass && index + 1 < bars.length && ((optionType === 'CE' ? bars[index + 1].ce.close : bars[index + 1].pe.close) > selected.close);
    const state: FundFlowSignal['state'] = confirmed ? 'CONFIRMED' : mode === 'AGGRESSIVE' && fresh ? 'PROVISIONAL' : 'INVALIDATED';
    const reason = confirmed
      ? `${setupId} ${optionType} confirmation: spot ${current.spot.close > previous.spot.close ? 'momentum' : 'reversal'} at strategy level; selected premium rose while opposite premium fell to ${opposite.close.toFixed(2)} <= ${threshold.toFixed(2)}.`
      : !fresh ? 'Blocked: one or more synchronized candles are stale.' : !completed ? 'Waiting for the completed synchronized candle.' : 'Conservative confirmation requires the next selected-premium close to hold.';
    const key = `${setupId}:${optionType}:${current.time}`;
    transitions.push({ time: current.time, setupId, from: 'WAITING', to: state, reason });
    if (!confirmed && state !== 'PROVISIONAL') continue;
    if (seen.has(key)) continue;
    seen.add(key);
    const entrySpot = current.spot.close;
    const stopSpot = optionType === 'CE' ? input.preparation.levels.h2 : input.preparation.levels.l2;
    const targetSpot = optionType === 'CE' ? input.preparation.levels.h1 : input.preparation.levels.l1;
    const riskPoints = Math.abs(entrySpot - stopSpot);
    const rewardPoints = Math.abs(targetSpot - entrySpot);
    const rrRatio = riskPoints > 0 ? rewardPoints / riskPoints : 0;
    const registry = input.levelRegistry ?? buildFundFlowLevelRegistry(input.preparation, current.spot.close);
    if (state === 'CONFIRMED' && rrRatio < (input.minimumRiskReward ?? 1.5)) {
      transitions.push({ time: current.time, setupId, from: state, to: 'INVALIDATED', reason: `Rejected: risk/reward ${rrRatio.toFixed(2)} is below the configured minimum.` });
      continue;
    }
    signals.push({ id: `${FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_ID}:${input.preparation.symbol}:${input.preparation.sessionDate}:${setupId}:${optionType}:${current.time}`, strategyId: FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_ID, strategyVersion: FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_VERSION, symbol: input.preparation.symbol, setupId, state, optionType, direction: optionType === 'CE' ? 'long' : 'short', candleTime: current.time, entrySpot, stopSpot, targetSpot, riskPoints: round2(riskPoints), rewardPoints: round2(rewardPoints), rrRatio: round2(rrRatio), reason, predicates: trace, levelRegistry: registry, dataSource: input.preparation.source, observationOnly: true });
  }
  return { readiness: { ready, reason: ready ? 'Exact synchronized data is ready.' : blockedReasons.join(' ') || 'Data is unavailable.', synchronizedBars: bars.length, evaluatedBars: Math.max(0, bars.length - 1) }, preparation: input.preparation, signals, transitions, blockedReasons };
}

export function contractMappingFromRows(input: {
  symbol: SymbolId;
  sessionDate: string;
  expiry: string;
  referenceCe: FundFlowContractIdentity;
  referencePe: FundFlowContractIdentity;
  monitoredCe: FundFlowContractIdentity;
  monitoredPe: FundFlowContractIdentity;
  underlying: FundFlowContractMapping['underlying'];
}): FundFlowContractMapping {
  const mapping: FundFlowContractMapping = { symbol: input.symbol, sessionDate: input.sessionDate, expiry: input.expiry, reference: { ce: input.referenceCe, pe: input.referencePe }, monitored: { ce: input.monitoredCe, pe: input.monitoredPe }, underlying: input.underlying };
  const result = validateFundFlowContractMapping(mapping);
  if (!result.valid) throw new Error(result.reason);
  return mapping;
}
