import { ALGO_STRATEGY_CATALOG, ALL_ALGO_STRATEGY_IDS, type AlgoStrategyId } from '../types/algo';

export type RegisteredStrategyId = AlgoStrategyId;
export interface StrategyDefinition {
  id: RegisteredStrategyId;
  version: '1.0.0';
  name: string;
  timeframes: readonly ('5m' | '15m')[];
  executionBasis: 'SPOT_SIGNAL_OPTION_EXECUTION' | 'PREMIUM_PAIR' | 'PATTERN_SIGNAL';
  validation: 'EXPERIMENTAL' | 'RESEARCH_ONLY';
  implementation: string;
}

/** Canonical definitions derive from the Algo Desk catalog so IDs and metadata cannot drift. */
export const STRATEGY_REGISTRY: Readonly<Record<RegisteredStrategyId, StrategyDefinition>> = Object.freeze(
  Object.fromEntries(ALL_ALGO_STRATEGY_IDS.map((id) => {
    const metadata = ALGO_STRATEGY_CATALOG[id];
    const implementation = id === 'fundflow_opposite_premium_sniper'
      ? 'evaluateFundFlowOppositePremium (observation-only)'
      : id === 'sniper_dual_side'
      ? 'analyzeSniperPair + manageSniperPositions'
      : id.startsWith('pattern_')
        ? 'detectCandlePatterns'
        : id.startsWith('hlc_')
          ? 'detectHlcSignals'
          : 'runStrategyAnalysis';
    return [id, { id, version: metadata.version, name: metadata.name, timeframes: metadata.timeframes.split(',').map((item) => item.trim()) as ('5m' | '15m')[], executionBasis: metadata.executionBasis, validation: metadata.validation, implementation }];
  })) as unknown as Record<RegisteredStrategyId, StrategyDefinition>
);

export function getStrategyDefinition(id: RegisteredStrategyId): StrategyDefinition {
  return STRATEGY_REGISTRY[id];
}
