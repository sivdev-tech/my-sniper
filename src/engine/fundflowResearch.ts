import type { Candle } from '../types/trading';
import {
  evaluateFundFlowOppositePremium,
  FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_VERSION,
  type FundFlowConfirmationMode,
  type FundFlowPreparation,
} from './fundflowOppositePremiumSniper';
import {
  runFundFlowReplayLab,
  type FundFlowReplayConfig,
  type FundFlowReplayReport,
  type FundFlowStopModel,
  type FundFlowTargetModel,
} from './fundflowPhase3';

export const FUNDFLOW_RESEARCH_VERSION = '6.0.0';
export const ACTUAL_OPTION_DATA_SOURCES = new Set(['HISTORICAL_BROKER', 'UPSTOX_HISTORICAL_CANDLES', 'LIVE_BROKER']);

export interface FundFlowResearchSession {
  sessionDate: string;
  previousSessionDate: string | null;
  expectedCandles: number;
  counts: { spot: number; ce: number; pe: number; synchronized: number };
  missing: { spot: number[]; ce: number[]; pe: number[] };
  invalidCandles: number;
  duplicateCandles: number;
  completenessPercentage: number | null;
  mapping: { spot: string; ce: string; pe: string; expiry: string; strike: number; lotSize: number; tickSize: number } | null;
  preparation: FundFlowPreparation | null;
  sources: string[];
  status: 'COMPLETE' | 'INCOMPLETE' | 'BLOCKED';
  limitation: string | null;
  regime: string | null;
}

export interface FundFlowResearchConfig {
  confirmationModes: FundFlowConfirmationMode[];
  tolerances: number[];
  stopModel: FundFlowStopModel;
  targetModel: FundFlowTargetModel;
  lots: number;
  lotSize: number;
  capitalRs: number;
  maxRiskRs: number;
  brokeragePerOrderRs: number;
  slippagePoints: number;
  timeframe: '5m';
}

export interface FundFlowResearchComparison {
  id: string;
  mode: FundFlowConfirmationMode;
  tolerance: number;
  sessions: number;
  completeSessions: number;
  trades: number;
  wins: number;
  losses: number;
  netPnlRs: number | null;
  grossPnlRs: number | null;
  totalCostsRs: number | null;
  winRatePct: number | null;
  profitFactor: number | null;
  expectancyRs: number | null;
  maxDrawdownRs: number | null;
  averageHoldingMinutes: number | null;
  averageMfePoints: number | null;
  averageMaePoints: number | null;
  ceTrades: number;
  peTrades: number;
  regimeBreakdown: Record<string, { trades: number; netPnlRs: number }>;
}

export interface FundFlowResearchRun {
  runId: string;
  strategyId: string;
  strategyVersion: string;
  researchVersion: string;
  datasetVersion: string;
  createdAt: string;
  actualOptionDataOnly: true;
  sessionDates: string[];
  completeSessions: number;
  incompleteSessions: number;
  sessions: FundFlowResearchSession[];
  config: FundFlowResearchConfig;
  comparisons: FundFlowResearchComparison[];
  trades: Array<FundFlowReplayReport['trades'][number] & { sessionDate: string; mode: string; tolerance: number; regime: string | null }>;
  rejectionLedger: Array<{ sessionDate: string; mode: string; tolerance: number; opportunityId: string; optionType: 'CE' | 'PE'; reason: string; setupIds: string[] }>;
  validation: { method: 'CHRONOLOGICAL'; training: string[]; validation: string[]; holdout: string[]; status: 'INSUFFICIENT_DATA' | 'READY' };
  limitations: string[];
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function normalizeContractLotSize(metadata: unknown): number | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const record = metadata as Record<string, unknown>;
  const values = [record.lotSize, record.lot_size]
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (!values.length || values.some((value) => !Number.isInteger(value) || value <= 0)) return null;
  if (values.length > 1 && values[0] !== values[1]) return null;
  return values[0];
}

export function contractMetadataNumber(metadata: unknown, camelKey: string, snakeKey: string, fallback = 0): number {
  if (!metadata || typeof metadata !== 'object') return fallback;
  const record = metadata as Record<string, unknown>;
  const value = record[camelKey] ?? record[snakeKey];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function defaultFundFlowResearchConfig(lotSize: number): FundFlowResearchConfig {
  return {
    confirmationModes: ['AGGRESSIVE', 'BALANCED', 'CONSERVATIVE'],
    tolerances: [0, 3, 5, 8, 10, 15],
    stopModel: 'UNDERLYING_H2_L2',
    targetModel: 'UNDERLYING_LEVEL',
    lots: 1,
    lotSize: Math.max(1, lotSize),
    capitalRs: 100_000,
    maxRiskRs: 100_000,
    brokeragePerOrderRs: 30,
    slippagePoints: 0.1,
    timeframe: '5m',
  };
}

function validCandle(bar: Candle): boolean {
  return [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite)
    && bar.low > 0 && bar.high >= Math.max(bar.open, bar.close, bar.low)
    && bar.low <= Math.min(bar.open, bar.close, bar.high) && bar.volume >= 0;
}

function sessionGrid(sessionDate: string, expected: number): number[] {
  const start = Date.parse(`${sessionDate}T09:15:00+05:30`) / 1000;
  return Array.from({ length: Math.max(0, expected) }, (_, index) => start + index * 300);
}

export function auditFundFlowResearchSession(input: {
  sessionDate: string;
  previousSessionDate?: string | null;
  expectedCandles: number;
  preparation: FundFlowPreparation | null;
  mapping: FundFlowResearchSession['mapping'];
  spot: Candle[];
  ce: Candle[];
  pe: Candle[];
  sources: string[];
  regime?: string | null;
}): FundFlowResearchSession {
  const grid = sessionGrid(input.sessionDate, input.expectedCandles);
  const audit = (bars: Candle[]) => {
    const valid = bars.filter(validCandle);
    const unique = new Map(valid.map((bar) => [bar.time, bar]));
    const times = new Set(grid.filter((time) => unique.has(time)));
    return { count: times.size, missing: grid.filter((time) => !times.has(time)), invalid: bars.length - valid.length, duplicates: Math.max(0, valid.length - unique.size) };
  };
  const spot = audit(input.spot); const ce = audit(input.ce); const pe = audit(input.pe);
  const synchronized = grid.filter((time) => [spot, ce, pe].every((item) => !item.missing.includes(time))).length;
  const complete = Boolean(input.preparation && input.mapping && input.expectedCandles > 0 && synchronized === input.expectedCandles
    && spot.invalid === 0 && ce.invalid === 0 && pe.invalid === 0
    && input.sources.every((source) => ACTUAL_OPTION_DATA_SOURCES.has(source)));
  const limitation = !input.preparation
    ? 'No persisted historical preparation is available for this session.'
    : !input.mapping
    ? 'Exact historical contract mapping is unavailable.'
    : !input.sources.every((source) => ACTUAL_OPTION_DATA_SOURCES.has(source))
    ? `Non-authoritative data source present: ${input.sources.filter((source) => !ACTUAL_OPTION_DATA_SOURCES.has(source)).join(', ')}`
    : !complete ? 'The exact spot/CE/PE five-minute grid is incomplete or contains invalid candles.' : null;
  return {
    sessionDate: input.sessionDate,
    previousSessionDate: input.previousSessionDate ?? null,
    expectedCandles: input.expectedCandles,
    counts: { spot: spot.count, ce: ce.count, pe: pe.count, synchronized },
    missing: { spot: spot.missing, ce: ce.missing, pe: pe.missing },
    invalidCandles: spot.invalid + ce.invalid + pe.invalid,
    duplicateCandles: spot.duplicates + ce.duplicates + pe.duplicates,
    completenessPercentage: input.expectedCandles > 0 ? round2((synchronized / input.expectedCandles) * 100) : null,
    mapping: input.mapping,
    preparation: input.preparation,
    sources: [...new Set(input.sources)],
    status: complete ? 'COMPLETE' : input.preparation && input.mapping ? 'INCOMPLETE' : 'BLOCKED',
    limitation,
    regime: input.regime ?? null,
  };
}

export function classifyResearchRegime(spot: Candle[], previousClose: number): string | null {
  if (spot.length < 2 || !Number.isFinite(previousClose) || previousClose <= 0) return null;
  const firstGap = ((spot[0].open - previousClose) / previousClose) * 100;
  const lastMove = ((spot.at(-1)!.close - spot[0].open) / spot[0].open) * 100;
  const range = spot.reduce((sum, bar) => sum + (bar.high - bar.low), 0) / spot.length;
  const returns = spot.slice(1).map((bar, index) => Math.abs(bar.close - spot[index].close));
  const medianMove = [...returns].sort((a, b) => a - b)[Math.floor(returns.length / 2)] ?? 0;
  const highVol = medianMove > 0 && range > medianMove * 2.5;
  if (firstGap >= 0.45) return 'GAP_UP';
  if (firstGap <= -0.45) return 'GAP_DOWN';
  if (highVol) return 'HIGH_VOLATILITY';
  if (Math.abs(lastMove) < 0.25) return 'SIDEWAYS';
  return lastMove > 0 ? 'BULLISH_TREND' : 'BEARISH_TREND';
}

function aggregateReports(reports: Array<{ report: FundFlowReplayReport; mode: FundFlowConfirmationMode; tolerance: number; regime: string | null }>, config: FundFlowResearchConfig): FundFlowResearchComparison[] {
  const groups = new Map<string, typeof reports>();
  for (const item of reports) {
    const id = `${item.mode}:${item.tolerance}`;
    const group = groups.get(id) ?? [];
    group.push(item); groups.set(id, group);
  }
  return [...groups.entries()].map(([id, group]) => {
    const trades = group.flatMap((item) => item.report.trades);
    const net = trades.reduce((sum, trade) => sum + trade.netPnlRs, 0);
    const gross = trades.reduce((sum, trade) => sum + trade.grossPnlRs, 0);
    const costs = trades.reduce((sum, trade) => sum + trade.estimatedCostsRs, 0);
    const wins = trades.filter((trade) => trade.netPnlRs > 0).length;
    const losses = trades.filter((trade) => trade.netPnlRs < 0).length;
    const lossAbs = Math.abs(trades.filter((trade) => trade.netPnlRs < 0).reduce((sum, trade) => sum + trade.netPnlRs, 0));
    let equity = 0; let peak = 0; let maxDrawdown = 0;
    for (const trade of [...trades].sort((a, b) => a.exitTime - b.exitTime)) { equity += trade.netPnlRs; peak = Math.max(peak, equity); maxDrawdown = Math.max(maxDrawdown, peak - equity); }
    const regimeBreakdown: Record<string, { trades: number; netPnlRs: number }> = {};
    for (const item of group) { const key = item.regime ?? 'UNKNOWN'; const current = regimeBreakdown[key] ?? { trades: 0, netPnlRs: 0 }; current.trades += item.report.trades.length; current.netPnlRs = round2(current.netPnlRs + item.report.metrics.netPnlRs); regimeBreakdown[key] = current; }
    return {
      id, mode: group[0].mode, tolerance: group[0].tolerance, sessions: group.length, completeSessions: group.filter((item) => item.report.eligibleHypotheticalEntries >= 0).length,
      trades: trades.length, wins, losses, netPnlRs: trades.length ? round2(net) : null, grossPnlRs: trades.length ? round2(gross) : null, totalCostsRs: trades.length ? round2(costs) : null,
      winRatePct: trades.length ? round2((wins / trades.length) * 100) : null, profitFactor: lossAbs ? round2(trades.filter((trade) => trade.netPnlRs > 0).reduce((sum, trade) => sum + trade.netPnlRs, 0) / lossAbs) : wins ? 9.99 : null,
      expectancyRs: trades.length ? round2(net / trades.length) : null, maxDrawdownRs: trades.length ? round2(maxDrawdown) : null,
      averageHoldingMinutes: trades.length ? round2(trades.reduce((sum, trade) => sum + trade.holdingMinutes, 0) / trades.length) : null,
      averageMfePoints: trades.length ? round2(trades.reduce((sum, trade) => sum + trade.mfePoints, 0) / trades.length) : null,
      averageMaePoints: trades.length ? round2(trades.reduce((sum, trade) => sum + trade.maePoints, 0) / trades.length) : null,
      ceTrades: trades.filter((trade) => trade.optionType === 'CE').length, peTrades: trades.filter((trade) => trade.optionType === 'PE').length, regimeBreakdown,
    };
  });
}

export function runFundFlowResearch(input: {
  runId: string;
  datasetVersion: string;
  sessions: Array<{ audit: FundFlowResearchSession; preparation: FundFlowPreparation; spot: Candle[]; ce: Candle[]; pe: Candle[] }>;
  config?: Partial<FundFlowResearchConfig>;
  createdAt?: string;
}): FundFlowResearchRun {
  const firstLotCandidate = input.sessions.find((session) => session.audit.mapping?.lotSize)?.audit.mapping?.lotSize;
  if (typeof firstLotCandidate !== 'number' || !Number.isInteger(firstLotCandidate) || firstLotCandidate <= 0) {
    throw new Error('Authoritative contract lot size is required for actual option research.');
  }
  const firstLot = firstLotCandidate;
  const config = { ...defaultFundFlowResearchConfig(firstLot), ...input.config };
  const complete = input.sessions.filter((session) => session.audit.status === 'COMPLETE');
  const reports: Array<{ report: FundFlowReplayReport; mode: FundFlowConfirmationMode; tolerance: number; regime: string | null }> = [];
  const trades: FundFlowResearchRun['trades'] = [];
  const rejectionLedger: FundFlowResearchRun['rejectionLedger'] = [];
  for (const session of complete) {
    for (const mode of config.confirmationModes) for (const tolerance of config.tolerances) {
      const evaluation = evaluateFundFlowOppositePremium({ preparation: { ...session.preparation, tolerancePoints: tolerance }, spot: session.spot, monitoredCe: session.ce, monitoredPe: session.pe, confirmationMode: mode, tolerancePoints: tolerance, completedCandleTimes: new Set(session.spot.map((bar) => bar.time)) });
      const replayConfig: FundFlowReplayConfig = {
        stopModel: config.stopModel,
        targetModel: config.targetModel,
        lots: config.lots,
        lotSize: session.audit.mapping?.lotSize ?? config.lotSize,
        maxRiskRs: config.maxRiskRs,
        brokeragePerOrderRs: config.brokeragePerOrderRs,
        slippagePoints: config.slippagePoints,
      };
      const report = runFundFlowReplayLab({ preparation: { ...session.preparation, tolerancePoints: tolerance }, evaluation, spot: session.spot, monitoredCe: session.ce, monitoredPe: session.pe, config: replayConfig });
      const regime = session.audit.regime;
      reports.push({ report, mode, tolerance, regime });
      for (const trade of report.trades) trades.push({ ...trade, sessionDate: session.audit.sessionDate, mode, tolerance, regime });
      for (const opportunity of report.opportunities.filter((item) => !item.entryEligible && item.rejectionReason)) rejectionLedger.push({ sessionDate: session.audit.sessionDate, mode, tolerance, opportunityId: opportunity.id, optionType: opportunity.optionType, reason: opportunity.rejectionReason!, setupIds: opportunity.setupIds });
    }
  }
  const limitations = [
    'Only exact persisted broker candles are eligible; no synthetic or delta-derived option prices are used.',
    'Five-minute OHLC cannot reconstruct intrabar order, so same-candle stop/target is resolved conservatively stop-first.',
    complete.length < 20 ? `INSUFFICIENT DATA: ${complete.length} complete session(s) are available; 20 sessions are required for initial research.` : '',
  ].filter(Boolean);
  return {
    runId: input.runId, strategyId: 'fundflow_opposite_premium_sniper', strategyVersion: FUNDFLOW_OPPOSITE_PREMIUM_SNIPER_VERSION, researchVersion: FUNDFLOW_RESEARCH_VERSION, datasetVersion: input.datasetVersion, createdAt: input.createdAt ?? new Date().toISOString(), actualOptionDataOnly: true,
    sessionDates: input.sessions.map((session) => session.audit.sessionDate), completeSessions: complete.length, incompleteSessions: input.sessions.length - complete.length, sessions: input.sessions.map((session) => session.audit), config, comparisons: aggregateReports(reports, config), trades, rejectionLedger,
    validation: { method: 'CHRONOLOGICAL', training: [], validation: [], holdout: [], status: complete.length >= 20 ? 'READY' : 'INSUFFICIENT_DATA' }, limitations,
  };
}

export function researchCsv(run: FundFlowResearchRun): string {
  const header = 'sessionDate,mode,tolerance,optionType,entryTime,exitTime,entryPremium,exitPremium,netPnlRs,exitReason,mfePoints,maePoints';
  const rows = run.trades.map((trade) => [trade.sessionDate, trade.mode, trade.tolerance, trade.optionType, trade.entryTime, trade.exitTime, trade.entryPremium, trade.exitPremium, trade.netPnlRs, trade.exitReason, trade.mfePoints, trade.maePoints].join(','));
  return [header, ...rows].join('\n');
}
