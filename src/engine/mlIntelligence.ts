/**
 * Pure TypeScript contract integrating QuantAxis AI operating modes with the
 * existing Phase 4 executionCoordinator boundary.
 *
 * Safety invariants:
 * - Preserves existing executionCoordinator.ts & riskEngine.ts veto authority.
 * - Live real-money execution is ALWAYS forbidden (LIVE_DISABLED).
 * - When ML readiness is MODEL_NOT_READY, mode fails closed to RULE_ONLY and
 *   no probability or confidence score is fabricated.
 * - Does NOT alter default runtime configuration or arm execution.
 */
import {
  evaluateExecutionGate,
  type ExecutionGateContext,
  type ExecutionGateResult,
} from './executionCoordinator';

export type MlOperatingMode = 'RULE_ONLY' | 'ML_SHADOW' | 'ML_ASSISTED_PAPER';
export type MlReadinessStatus = 'MODEL_NOT_READY' | 'PROTOTYPE_ONLY' | 'SHADOW_ELIGIBLE';

export interface MlCandidateEvaluation {
  candidateId: string;
  requestedMode: MlOperatingMode;
  effectiveMode: MlOperatingMode;
  modelStatus: MlReadinessStatus;
  forecastValidationStatus: 'PENDING' | 'GENERATED' | 'VERIFIED' | 'BLOCKED' | 'STALE';
  mlProbability: number | null;
  falseBreakoutRisk: number | null;
  expectedMovePts: number | null;
  abstained: boolean;
  liveExecutionAllowed: false;
  reasons: string[];
}

export interface MlEntryDecisionInput {
  candidateId: string;
  requestedMode: MlOperatingMode;
  modelStatus: MlReadinessStatus;
  forecastValidationStatus: MlCandidateEvaluation['forecastValidationStatus'];
  lotSize: number | null;
  quoteAgeSeconds: number | null;
  mlProbability?: number | null;
  minShadowProbability?: number;
  executionContext: ExecutionGateContext;
}

export interface MlEntryDecisionResult {
  evaluation: MlCandidateEvaluation;
  executionGate: ExecutionGateResult;
  paperEntryAllowed: boolean;
  summary: string;
}

export const MAX_ML_QUOTE_AGE_SECONDS = 30;

/** Resolves effective operating mode, strictly failing closed to RULE_ONLY. */
export function resolveEffectiveMlMode(
  requested: MlOperatingMode,
  modelStatus: MlReadinessStatus,
  shadowValidationApproved = false,
): MlOperatingMode {
  if (modelStatus !== 'SHADOW_ELIGIBLE') return 'RULE_ONLY';
  if (requested === 'ML_ASSISTED_PAPER' && !shadowValidationApproved) return 'ML_SHADOW';
  return requested;
}

/**
 * Evaluates a candidate strictly through existing executionCoordinator gates.
 * ML can NEVER override killSwitch, disarmed state, stale quote, missing lotSize,
 * unverified forecast provenance, or LIVE_DISABLED.
 */
export function evaluateMlPaperEntry(input: MlEntryDecisionInput): MlEntryDecisionResult {
  const reasons: string[] = [];
  const effectiveMode = resolveEffectiveMlMode(input.requestedMode, input.modelStatus, false);

  if (input.modelStatus !== 'SHADOW_ELIGIBLE') {
    reasons.push(`Model status is ${input.modelStatus}; failing closed to RULE_ONLY.`);
  }
  if (input.forecastValidationStatus !== 'VERIFIED') {
    reasons.push(`Forecast provenance is ${input.forecastValidationStatus}, not VERIFIED.`);
  }
  if (input.lotSize === null || !Number.isInteger(input.lotSize) || input.lotSize <= 1) {
    reasons.push('Canonical lotSize (>1) is missing; 1-unit fallback forbidden.');
  }
  if (input.quoteAgeSeconds === null || !Number.isFinite(input.quoteAgeSeconds) || input.quoteAgeSeconds > MAX_ML_QUOTE_AGE_SECONDS) {
    reasons.push(`Quote age is invalid or stale (max ${MAX_ML_QUOTE_AGE_SECONDS}s).`);
  }

  const executionGate = evaluateExecutionGate(input.executionContext);
  const hasRealModel = input.modelStatus === 'SHADOW_ELIGIBLE';
  const probability = hasRealModel && typeof input.mlProbability === 'number' && Number.isFinite(input.mlProbability)
    ? Math.max(0, Math.min(1, input.mlProbability))
    : null;

  const abstained = !hasRealModel || reasons.length > 0;
  const evaluation: MlCandidateEvaluation = {
    candidateId: input.candidateId,
    requestedMode: input.requestedMode,
    effectiveMode,
    modelStatus: input.modelStatus,
    forecastValidationStatus: input.forecastValidationStatus,
    mlProbability: probability,
    falseBreakoutRisk: null,
    expectedMovePts: null,
    abstained,
    liveExecutionAllowed: false,
    reasons,
  };

  // Existing deterministic executionCoordinator gate ALWAYS has final authority.
  const threshold = input.minShadowProbability ?? 0.55;
  const mlFilterPassed =
    effectiveMode !== 'ML_ASSISTED_PAPER' || (probability !== null && probability >= threshold);
  const paperEntryAllowed =
    executionGate.allowed &&
    input.forecastValidationStatus === 'VERIFIED' &&
    input.lotSize !== null &&
    Number.isInteger(input.lotSize) &&
    input.lotSize > 1 &&
    mlFilterPassed;

  const summary = paperEntryAllowed
    ? `Paper entry permitted via ${effectiveMode} after executionCoordinator checks.`
    : !executionGate.allowed
      ? `Blocked by executionCoordinator: ${executionGate.reason}`
      : reasons[0] ?? 'ML entry filter abstained.';

  return {
    evaluation,
    executionGate,
    paperEntryAllowed,
    summary,
  };
}

/** Static snapshot metadata surfaced in read-only AI Intelligence UI (matches cloud-preview audit). */
export const PHASE3_READINESS_SNAPSHOT = Object.freeze({
  auditDate: '2027-01-01',
  environmentLabel: 'Cloud preview · read-only audit',
  modelStatus: 'MODEL_NOT_READY' as MlReadinessStatus,
  allowedMode: 'RULE_ONLY' as MlOperatingMode,
  primaryStrategy: 'fundflow_opposite_premium_sniper',
  primaryStrategyVersion: '1.0.0',
  uniqueSessionsCombined: 6,
  activeDbSessions: 3,
  backupDbSessions: 6,
  minSessionsPrototype: 20,
  minSessionsBaseline: 60,
  minSessionsWalkForward: 120,
  minSessionsShadow: 250,
  verifiedForecastSessions: 0,
  manifestsTotal: 152,
  missingLotSizeManifests: 138,
  incompleteManifests: 15,
  liveExecutionAllowed: false,
  autoExecutionArmed: false,
  killSwitchActive: true,
  upstoxSessionStatus: 'TOKEN_EXPIRED',
  modelAdapters: [
    { name: 'Logistic Regression', backend: 'Python stdlib / CPU', installed: true, trained: false, note: 'Math verified on synthetic unit fixture only; gated at MODEL_NOT_READY' },
    { name: 'Random Forest', backend: 'scikit-learn CPU', installed: false, trained: false, note: 'Pending local venv install via Codex' },
    { name: 'XGBoost', backend: 'CPU hist mode', installed: false, trained: false, note: 'Pending local venv install via Codex' },
    { name: 'LightGBM', backend: 'CPU only', installed: false, trained: false, note: 'Pending local venv install via Codex' },
  ],
  gates: [
    { name: 'Prototype session minimum', actual: '6 sessions', required: '20 sessions', status: 'BLOCKED' as const },
    { name: 'Baseline validation minimum', actual: '6 sessions', required: '60 sessions', status: 'BLOCKED' as const },
    { name: 'Walk-forward minimum', actual: '6 sessions', required: '120 sessions', status: 'BLOCKED' as const },
    { name: 'Verified forecast provenance', actual: '0 sessions', required: '20 sessions', status: 'BLOCKED' as const },
    { name: 'Canonical option lot size', actual: '138 missing', required: '0 missing', status: 'BLOCKED' as const },
    { name: 'Core CPU Python stack', actual: 'stdlib only', required: 'numpy, pandas, sklearn, pyarrow', status: 'BLOCKED' as const },
    { name: 'Index volume exclusion', actual: 'Excluded', required: 'Excluded', status: 'PASS' as const },
    { name: 'Live execution hard block', actual: 'HTTP 403 / Disabled', required: 'Disabled', status: 'PASS' as const },
    { name: 'Kill switch & disarm state', actual: 'ON / Disarmed', required: 'ON / Disarmed', status: 'PASS' as const },
  ],
  safetyGuards: [
    'Google AI Studio preview data is never treated as authoritative broker data.',
    'Modelled option chains, synthetic premiums, and delayed yahoo_live rows are blocked from ML training.',
    'Index spot volume (NSE_INDEX / BSE_INDEX) is permanently excluded as non-authoritative.',
    'No model probabilities or confidence scores are fabricated while MODEL_NOT_READY.',
  ],
});
