import {
  deriveSnipperRecord,
  SNIPPER_FACTOR,
  SNIPPER_FORMULAS,
  type SnipperFormulaId,
  type SnipperRecord,
} from './snipper';

export const FUNDFLOW_OPPOSITE_STRATEGY_ID = 'fundflow_opposite_premium_sniper_v1';
export const FUNDFLOW_OPPOSITE_FORMULA_ID: SnipperFormulaId = 'snipper_2611';
export const FUNDFLOW_OPPOSITE_TOLERANCE = 8;

export interface StrategyLevelDisplay {
  strategyId: string;
  strategyName: string;
  formulaId: SnipperFormulaId;
  formulaLabel: string;
  sessionDate: string;
  inputDate: string | null;
  expiry: string | null;
  priceBasis: 'spot_index_and_option_premium';
  dataSource: string;
  previousClose: number;
  fundFlow: number;
  cePremium: number;
  pePremium: number;
  premiumSnipper: number;
  oppositeThreshold: number | null;
  h1: number;
  h2: number;
  center: number;
  centerLabel: string;
  l2: number;
  l1: number;
}

/**
 * Returns levels specifically for Fund Flow Opposite Premium Sniper V1 using the
 * authoritative `snipper_2611` formula, never substituting Hybrid or Classic Pivot.
 */
export function buildFundFlowOppositeDisplay(record: SnipperRecord): StrategyLevelDisplay {
  const derived = deriveSnipperRecord(record, SNIPPER_FACTOR, FUNDFLOW_OPPOSITE_FORMULA_ID);
  const formulaMeta = SNIPPER_FORMULAS[FUNDFLOW_OPPOSITE_FORMULA_ID];
  return {
    strategyId: FUNDFLOW_OPPOSITE_STRATEGY_ID,
    strategyName: 'Fund Flow Opposite Premium Sniper',
    formulaId: FUNDFLOW_OPPOSITE_FORMULA_ID,
    formulaLabel: formulaMeta.label,
    sessionDate: record.date,
    inputDate: record.inputDate ?? null,
    expiry: record.expiry ?? null,
    priceBasis: 'spot_index_and_option_premium',
    dataSource: record.premiumSource || record.closeSource || 'persisted_record',
    previousClose: record.close,
    fundFlow: record.fundFlow,
    cePremium: record.ce,
    pePremium: record.pe,
    premiumSnipper: derived.sniper,
    oppositeThreshold: derived.sniper + FUNDFLOW_OPPOSITE_TOLERANCE,
    h1: derived.high1,
    h2: derived.high2,
    center: derived.center,
    centerLabel: 'Fund Flow',
    l2: derived.low2,
    l1: derived.low1,
  };
}

/**
 * Returns levels for any user-selected SNIPPER formula, always carrying its
 * explicit formula ID and label so displays never conflate formulas.
 */
export function buildFormulaLevelDisplay(
  record: SnipperRecord,
  formulaId: SnipperFormulaId
): StrategyLevelDisplay {
  const derived = deriveSnipperRecord(record, SNIPPER_FACTOR, formulaId);
  const formulaMeta = SNIPPER_FORMULAS[formulaId];
  return {
    strategyId: formulaId === FUNDFLOW_OPPOSITE_FORMULA_ID ? FUNDFLOW_OPPOSITE_STRATEGY_ID : `formula_${formulaId}`,
    strategyName: formulaMeta.label,
    formulaId,
    formulaLabel: formulaMeta.label,
    sessionDate: record.date,
    inputDate: record.inputDate ?? null,
    expiry: record.expiry ?? null,
    priceBasis: 'spot_index_and_option_premium',
    dataSource: record.premiumSource || record.closeSource || 'persisted_record',
    previousClose: record.close,
    fundFlow: record.fundFlow,
    cePremium: record.ce,
    pePremium: record.pe,
    premiumSnipper: derived.sniper,
    oppositeThreshold:
      formulaId === FUNDFLOW_OPPOSITE_FORMULA_ID ? derived.sniper + FUNDFLOW_OPPOSITE_TOLERANCE : null,
    h1: derived.high1,
    h2: derived.high2,
    center: derived.center,
    centerLabel: derived.centerLabel,
    l2: derived.low2,
    l1: derived.low1,
  };
}

export type QuoteFreshness = 'FRESH' | 'PREV_SESSION' | 'STALE' | 'UNAVAILABLE';

export function classifyQuoteFreshness(options: {
  timestampMs: number | null | undefined;
  isLiveSource: boolean;
  marketOpen: boolean;
  nowMs?: number;
  staleAfterMs?: number;
}): QuoteFreshness {
  const { timestampMs, isLiveSource, marketOpen, nowMs = Date.now(), staleAfterMs = 90_000 } = options;
  if (!isLiveSource || timestampMs == null || !Number.isFinite(timestampMs)) {
    return 'UNAVAILABLE';
  }
  const ageMs = nowMs - timestampMs;
  if (ageMs < 0) return 'STALE';
  if (!marketOpen) return 'PREV_SESSION';
  if (ageMs <= staleAfterMs) return 'FRESH';
  return 'STALE';
}

export function quoteFreshnessLabel(status: QuoteFreshness): string {
  switch (status) {
    case 'FRESH':
      return 'Fresh quote';
    case 'PREV_SESSION':
      return 'Previous-session quote';
    case 'STALE':
      return 'Stale data';
    default:
      return 'Unavailable';
  }
}

export function isIstMarketOpenNow(now = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const minutes = hour * 60 + minute;
  return minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 30;
}

export type OrderLedgerSource = 'broker' | 'canonical_paper' | 'legacy_algo' | 'legacy_browser';

export interface UnifiedOrderSummary {
  source: OrderLedgerSource;
  total: number;
  open: number;
  completed: number;
  rejected: number;
  cancelled: number;
}

export function summarizeOrderStatuses(
  source: OrderLedgerSource,
  statuses: string[]
): UnifiedOrderSummary {
  let open = 0;
  let completed = 0;
  let rejected = 0;
  let cancelled = 0;
  for (const raw of statuses) {
    const s = String(raw || '').toLowerCase();
    if (/complete|filled|executed|closed/.test(s)) completed += 1;
    else if (/reject|fail|error/.test(s)) rejected += 1;
    else if (/cancel/.test(s)) cancelled += 1;
    else open += 1;
  }
  return {
    source,
    total: statuses.length,
    open,
    completed,
    rejected,
    cancelled,
  };
}

export interface SeparatedPerformanceSummary {
  canonicalPaperClosed: number;
  canonicalPaperOpen: number;
  canonicalPaperNetPnlRs: number | null;
  legacyAlgoClosed: number;
  legacyAlgoNetPnlRs: number | null;
  researchTrades: number;
  observationSignals: number;
}

export function computeSeparatedPerformance(input: {
  canonicalClosed: number;
  canonicalOpen: number;
  canonicalNetPnlRs: number | null;
  legacyPositions: Array<{ status?: string; netPnlRs?: number }>;
  researchTrades: number;
  observationSignals: number;
}): SeparatedPerformanceSummary {
  const closedLegacy = input.legacyPositions.filter((p) => p.status === 'closed');
  const legacyNet = closedLegacy.length
    ? closedLegacy.reduce((sum, p) => sum + (Number.isFinite(Number(p.netPnlRs)) ? Number(p.netPnlRs) : 0), 0)
    : null;
  return {
    canonicalPaperClosed: input.canonicalClosed,
    canonicalPaperOpen: input.canonicalOpen,
    canonicalPaperNetPnlRs: input.canonicalNetPnlRs,
    legacyAlgoClosed: closedLegacy.length,
    legacyAlgoNetPnlRs: legacyNet,
    researchTrades: input.researchTrades,
    observationSignals: input.observationSignals,
  };
}
