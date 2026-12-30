export interface CentralRiskConfig {
  availableCapitalRs: number;
  sizingMode: 'fixed_lot' | 'risk_percent';
  fixedLots: number;
  riskPerTradePct: number;
  maximumRiskPerTradeRs: number;
  maximumDailyLossRs: number;
  dailyProfitLockRs: number;
  maximumOpenRiskRs: number;
  maximumTradesPerDay: number;
  maximumConcurrentPositions: number;
  maximumConsecutiveLosses: number;
  cooldownSeconds: number;
  killSwitch: boolean;
}

export interface CentralRiskContext {
  dataFresh: boolean;
  dailyRealizedPnlRs: number;
  dailyUnrealizedPnlRs: number;
  tradesToday: number;
  concurrentPositions: number;
  currentOpenRiskRs: number;
  consecutiveLosses: number;
  secondsSinceStopLoss: number;
  optionPremium: number;
  lotSize: number;
  requestedLots?: number;
  estimatedEntryFeesPerLotRs?: number;
}

export interface RiskDecision {
  allowed: boolean;
  reason: string;
  approvedLots: number;
  maximumLossAtRiskRs: number;
  availableRiskBudgetRs: number;
}

/** Server-side option-risk gate. Long option risk uses full premium paid, not an assumed stop fill. */
export function evaluateCentralRisk(config: CentralRiskConfig, context: CentralRiskContext): RiskDecision {
  const reject = (reason: string, budget = 0): RiskDecision => ({ allowed: false, reason, approvedLots: 0, maximumLossAtRiskRs: 0, availableRiskBudgetRs: Math.max(0, budget) });
  const finite = [config.availableCapitalRs, config.fixedLots, config.riskPerTradePct, config.maximumRiskPerTradeRs, config.maximumDailyLossRs, config.dailyProfitLockRs, config.maximumOpenRiskRs, config.maximumTradesPerDay, config.maximumConcurrentPositions, config.maximumConsecutiveLosses, context.dailyRealizedPnlRs, context.dailyUnrealizedPnlRs, context.tradesToday, context.concurrentPositions, context.currentOpenRiskRs, context.consecutiveLosses, context.optionPremium, context.lotSize];
  if (finite.some((value) => !Number.isFinite(value)) || context.optionPremium <= 0 || context.lotSize <= 0 || config.availableCapitalRs <= 0) return reject('Risk inputs or contract metadata are invalid.');
  if (config.killSwitch) return reject('Kill switch is active.');
  if (!context.dataFresh) return reject('Fresh validated broker data is required.');
  const dailyPnl = context.dailyRealizedPnlRs + context.dailyUnrealizedPnlRs;
  if (dailyPnl <= -Math.abs(config.maximumDailyLossRs)) return reject('Maximum daily loss limit reached.');
  if (config.dailyProfitLockRs > 0 && dailyPnl >= config.dailyProfitLockRs) return reject('Daily profit lock is active.');
  if (context.tradesToday >= config.maximumTradesPerDay) return reject('Maximum trades per day reached.');
  if (context.concurrentPositions >= config.maximumConcurrentPositions) return reject('Maximum concurrent positions reached.');
  if (context.consecutiveLosses >= config.maximumConsecutiveLosses) return reject('Maximum consecutive losses reached.');
  if (context.secondsSinceStopLoss >= 0 && context.secondsSinceStopLoss < config.cooldownSeconds) return reject('Cooldown after stop loss is active.');
  const riskPerLot = context.optionPremium * context.lotSize + Math.max(0, context.estimatedEntryFeesPerLotRs ?? 0);
  const tradeBudget = config.sizingMode === 'risk_percent' ? Math.min(config.maximumRiskPerTradeRs, config.availableCapitalRs * config.riskPerTradePct / 100) : config.maximumRiskPerTradeRs;
  const portfolioBudget = config.maximumOpenRiskRs - context.currentOpenRiskRs;
  const budget = Math.min(tradeBudget, portfolioBudget, config.availableCapitalRs);
  const lots = Math.min(Math.max(1, Math.floor(context.requestedLots ?? config.fixedLots)), Math.floor(budget / riskPerLot), Math.floor(config.availableCapitalRs / riskPerLot));
  if (lots < 1) return reject('Premium capital or remaining risk budget is insufficient for one complete contract lot.', budget);
  return { allowed: true, reason: 'Central risk checks passed; premium-at-risk is fully funded.', approvedLots: lots, maximumLossAtRiskRs: Number((riskPerLot * lots).toFixed(2)), availableRiskBudgetRs: Number(budget.toFixed(2)) };
}
