/**
 * Phase 4 execution boundary.
 *
 * Research and observation can produce signals, but only an explicit paper
 * execution mode may create an order. Live execution is deliberately a hard
 * reject in this release.
 */
export type ExecutionMode =
  | 'OBSERVATION_ONLY'
  | 'HISTORICAL_RESEARCH'
  | 'MANUAL_PAPER'
  | 'AUTOMATED_PAPER'
  | 'LIVE_DISABLED';

export type CanonicalOrderState =
  | 'CREATED'
  | 'VALIDATING'
  | 'REJECTED'
  | 'PENDING'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'FAILED';

export interface ExecutionOrderRequest {
  idempotencyKey: string;
  signalId: string;
  strategyId: string;
  mode: ExecutionMode;
  symbol: string;
  tradingSymbol: string;
  instrumentKey: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  lots: number;
  lotSize: number;
  requestedPrice: number;
  fillPrice: number;
  createdAt: number;
  source: 'MANUAL' | 'SIGNAL';
  dataSource: 'UPSTOX_LIVE' | 'ESTIMATED_OPTION' | 'HISTORICAL_BROKER' | 'UNAVAILABLE';
}

export interface ExecutionGateContext {
  mode: ExecutionMode;
  armed: boolean;
  killSwitch: boolean;
  liveTradingEnabled: boolean;
  dataFresh: boolean;
  exactContract: boolean;
  quantity: number;
  lotSize: number;
}

export interface ExecutionGateResult {
  allowed: boolean;
  reason: string;
}

export function executionModeFor(input: {
  mode: 'paper' | 'live';
  armed: boolean;
  observationOnly?: boolean;
  historical?: boolean;
  manual?: boolean;
}): ExecutionMode {
  if (input.observationOnly) return 'OBSERVATION_ONLY';
  if (input.historical) return 'HISTORICAL_RESEARCH';
  if (input.mode === 'live') return 'LIVE_DISABLED';
  if (input.manual) return 'MANUAL_PAPER';
  return input.armed ? 'AUTOMATED_PAPER' : 'OBSERVATION_ONLY';
}

export function evaluateExecutionGate(context: ExecutionGateContext): ExecutionGateResult {
  if (context.mode === 'OBSERVATION_ONLY' || context.mode === 'HISTORICAL_RESEARCH') return { allowed: false, reason: 'Observation and historical research never create orders or fills.' };
  if (context.mode === 'LIVE_DISABLED' || context.liveTradingEnabled || context.mode === ('LIVE' as never)) return { allowed: false, reason: 'Live execution is disabled in this release.' };
  if (context.killSwitch) return { allowed: false, reason: 'Kill switch is active.' };
  if (!context.armed) return { allowed: false, reason: 'Paper execution is disarmed.' };
  if (!context.dataFresh) return { allowed: false, reason: 'Fresh validated market data is required.' };
  if (!context.exactContract) return { allowed: false, reason: 'Exact option contract metadata is required.' };
  if (!Number.isInteger(context.quantity) || context.quantity <= 0 || !Number.isInteger(context.lotSize) || context.quantity % context.lotSize !== 0) return { allowed: false, reason: 'Quantity must be a positive whole number of complete lots.' };
  return { allowed: true, reason: 'Paper execution gate passed.' };
}

export function validatePaperOrder(request: ExecutionOrderRequest): string | null {
  if (!/^[A-Za-z0-9:_-]{8,160}$/.test(request.idempotencyKey)) return 'A valid idempotency key is required.';
  if (!request.signalId || !request.strategyId || !request.symbol || !request.tradingSymbol || !request.instrumentKey) return 'Signal, strategy and exact contract identity are required.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(request.expiry)) return 'A valid contract expiry is required.';
  if (![request.strike, request.quantity, request.lots, request.lotSize, request.requestedPrice, request.fillPrice].every(Number.isFinite)) return 'Order numeric fields are invalid.';
  if (request.quantity <= 0 || request.lots <= 0 || request.lotSize <= 0 || request.quantity !== request.lots * request.lotSize) return 'Order quantity must equal lots multiplied by lot size.';
  if (request.requestedPrice <= 0 || request.fillPrice <= 0) return 'A positive option price is required.';
  return null;
}

export function canonicalOrderTransitions(initial: CanonicalOrderState): CanonicalOrderState[] {
  if (initial === 'FILLED') return ['CREATED', 'VALIDATING', 'FILLED'];
  if (initial === 'REJECTED' || initial === 'FAILED') return ['CREATED', 'VALIDATING', initial];
  return ['CREATED', initial];
}

export function calculatePaperAccounting(entryPrice: number, exitPrice: number | null, quantity: number, entryCostsRs = 0, exitCostsRs = 0) {
  const grossPnlRs = exitPrice == null ? null : Number(((exitPrice - entryPrice) * quantity).toFixed(2));
  const costsRs = Number((entryCostsRs + exitCostsRs).toFixed(2));
  const netPnlRs = grossPnlRs == null ? null : Number((grossPnlRs - costsRs).toFixed(2));
  return { grossPnlRs, costsRs, netPnlRs };
}
