import type { StrategyParameters, SymbolId, TimeframeId } from './trading';

export type AlgoMode = 'paper' | 'live';

export type AlgoStrategyId =
  | 'vwap_orb'
  | 'order_blocks'
  | 'sniper'
  | 'sniper_dual_side'
  | 'fundflow_opposite_premium_sniper'
  | 'hlc_fundflow'
  | 'hlc_rejection'
  | 'pattern_engulfing_bullish'
  | 'pattern_engulfing_bearish'
  | 'pattern_morning_star'
  | 'pattern_evening_star'
  | 'pattern_hammer_pinbar'
  | 'pattern_shooting_star';

export interface AlgoStrategyMeta {
  id: AlgoStrategyId;
  name: string;
  shortName: string;
  category: string;
  timeframes: string;
  summary: string;
  source: 'backtest' | 'snipper';
  version: '1.0.0';
  validation: 'EXPERIMENTAL' | 'RESEARCH_ONLY';
  executionBasis: 'SPOT_SIGNAL_OPTION_EXECUTION' | 'PREMIUM_PAIR' | 'PATTERN_SIGNAL';
}

export const ALGO_STRATEGY_CATALOG: Record<AlgoStrategyId, AlgoStrategyMeta> = {
  vwap_orb: {
    id: 'vwap_orb',
    name: 'VWAP + Opening Range Breakout',
    shortName: 'VWAP ORB',
    category: 'Trend Momentum',
    timeframes: '5m, 15m',
    summary: 'Breaks out of the opening balance box strictly with session VWAP and volume expansion.',
    source: 'backtest',
    version: '1.0.0', validation: 'EXPERIMENTAL', executionBasis: 'SPOT_SIGNAL_OPTION_EXECUTION',
  },
  order_blocks: {
    id: 'order_blocks',
    name: 'Trend-Aligned Order Blocks',
    shortName: 'Order Block',
    category: 'Trend Continuation',
    timeframes: '5m, 15m',
    summary: 'Mitigation retest of ATR-verified supply/demand blocks aligned with EMA 20/50 trend.',
    source: 'backtest',
    version: '1.0.0', validation: 'EXPERIMENTAL', executionBasis: 'SPOT_SIGNAL_OPTION_EXECUTION',
  },
  sniper: {
    id: 'sniper',
    name: 'Spot Trend Sniper Pullback',
    shortName: 'Spot Sniper',
    category: 'Liquidity Sweep',
    timeframes: '5m, 15m',
    summary: 'Enters when a pullback sweeps short-term liquidity and snaps back in the trend direction.',
    source: 'backtest',
    version: '1.0.0', validation: 'EXPERIMENTAL', executionBasis: 'SPOT_SIGNAL_OPTION_EXECUTION',
  },
  sniper_dual_side: {
    id: 'sniper_dual_side', name: 'Premium Dual-Side Sniper', shortName: 'Dual Sniper', category: 'Option Premium Reversal',
    timeframes: '5m', summary: 'Synchronized CE and PE premium break, reclaim, support reversal and momentum transfer. Requires fresh broker candles.',
    source: 'snipper', version: '1.0.0', validation: 'EXPERIMENTAL', executionBasis: 'PREMIUM_PAIR',
  },
  fundflow_opposite_premium_sniper: {
    id: 'fundflow_opposite_premium_sniper',
    name: 'Fund Flow Opposite Premium Sniper',
    shortName: 'FF Opposite Sniper',
    category: 'Fund Flow Confirmation',
    timeframes: '5m, 15m',
    summary: 'Uses the previous close Fund Flow, exact reference premiums, H2/L2 confirmation and opposite-premium momentum to research CE/PE entries.',
    source: 'snipper',
    version: '1.0.0',
    validation: 'RESEARCH_ONLY',
    executionBasis: 'PREMIUM_PAIR',
  },
  hlc_fundflow: {
    id: 'hlc_fundflow',
    name: 'SNIPPER HLC Fundflow Break',
    shortName: 'HLC Flow',
    category: 'SNIPPER 15m',
    timeframes: '15m',
    summary: '15m candle close across prior-day fundflow strike aligned with CE/PE premium tilt.',
    source: 'snipper',
    version: '1.0.0', validation: 'EXPERIMENTAL', executionBasis: 'SPOT_SIGNAL_OPTION_EXECUTION',
  },
  hlc_rejection: {
    id: 'hlc_rejection',
    name: 'SNIPPER Prior H/L Rejection',
    shortName: 'HLC Sweep',
    category: 'SNIPPER 15m',
    timeframes: '15m',
    summary: 'Sweep of prior day high/low that closes back inside and breaks the rejection candle.',
    source: 'snipper',
    version: '1.0.0', validation: 'EXPERIMENTAL', executionBasis: 'SPOT_SIGNAL_OPTION_EXECUTION',
  },
  pattern_engulfing_bullish: { id: 'pattern_engulfing_bullish', name: 'Bullish Engulfing', shortName: 'ENG+', category: 'Candlestick Pattern', timeframes: '5m, 15m', summary: 'Bullish engulfing pattern on underlying bars; research classification.', source: 'backtest', version: '1.0.0', validation: 'RESEARCH_ONLY', executionBasis: 'PATTERN_SIGNAL' },
  pattern_engulfing_bearish: { id: 'pattern_engulfing_bearish', name: 'Bearish Engulfing', shortName: 'ENG-', category: 'Candlestick Pattern', timeframes: '5m, 15m', summary: 'Bearish engulfing pattern on underlying bars; research classification.', source: 'backtest', version: '1.0.0', validation: 'RESEARCH_ONLY', executionBasis: 'PATTERN_SIGNAL' },
  pattern_morning_star: { id: 'pattern_morning_star', name: 'Morning Star', shortName: 'M-STR', category: 'Candlestick Pattern', timeframes: '5m, 15m', summary: 'Morning Star pattern on underlying bars; research classification.', source: 'backtest', version: '1.0.0', validation: 'RESEARCH_ONLY', executionBasis: 'PATTERN_SIGNAL' },
  pattern_evening_star: { id: 'pattern_evening_star', name: 'Evening Star', shortName: 'E-STR', category: 'Candlestick Pattern', timeframes: '5m, 15m', summary: 'Evening Star pattern on underlying bars; research classification.', source: 'backtest', version: '1.0.0', validation: 'RESEARCH_ONLY', executionBasis: 'PATTERN_SIGNAL' },
  pattern_hammer_pinbar: { id: 'pattern_hammer_pinbar', name: 'Hammer / Pin Bar', shortName: 'HMR', category: 'Candlestick Pattern', timeframes: '5m, 15m', summary: 'Hammer or pin bar pattern on underlying bars; research classification.', source: 'backtest', version: '1.0.0', validation: 'RESEARCH_ONLY', executionBasis: 'PATTERN_SIGNAL' },
  pattern_shooting_star: { id: 'pattern_shooting_star', name: 'Shooting Star', shortName: 'S-STR', category: 'Candlestick Pattern', timeframes: '5m, 15m', summary: 'Shooting Star pattern on underlying bars; research classification.', source: 'backtest', version: '1.0.0', validation: 'RESEARCH_ONLY', executionBasis: 'PATTERN_SIGNAL' },
};

export const ALL_ALGO_STRATEGY_IDS: AlgoStrategyId[] = [
  'vwap_orb',
  'order_blocks',
  'sniper',
  'sniper_dual_side',
  'fundflow_opposite_premium_sniper',
  'hlc_fundflow',
  'hlc_rejection',
  'pattern_engulfing_bullish', 'pattern_engulfing_bearish', 'pattern_morning_star', 'pattern_evening_star', 'pattern_hammer_pinbar', 'pattern_shooting_star',
];

export interface AlgoConfig {
  mode: AlgoMode;
  armed: boolean;
  /** Independent permission for reviewed manual paper entries. */
  manualPaperEnabled: boolean;
  symbols: SymbolId[];
  strategies: AlgoStrategyId[];
  timeframe: Extract<TimeframeId, '5m' | '15m'>;
  lots: number;
  maxTradesPerDay: number;
  maxDailyLossRs: number;
  dailyProfitLockRs: number;
  acceptAllSignals: boolean;
  candleCloseConfirm: boolean;
  slBufferPts: number;
  cooldownBarsAfterSl: number;
  enabledPatterns: string[];
  maxPremiumPerTradeRs: number;
  breakevenAtOneR: boolean;
  entryStartMinutes: number; // minutes from 09:15 IST (e.g. 5 = 09:20)
  entryCutoffMinutes: number; // minutes from 09:15 IST (e.g. 345 = 15:00)
  autoSquareOffMinutes: number; // minutes from 09:15 IST (e.g. 360 = 15:15)
  brokeragePerTrade: number;
  slippagePoints: number;
  paperCapital: number;
  riskSizingMode: 'fixed_lot' | 'risk_percent';
  riskPerTradePct: number;
  maxRiskPerTradeRs: number;
  maxOpenRiskRs: number;
  maxConcurrentPositions: number;
  maxConsecutiveLosses: number;
  killSwitch: boolean;
  sniperStrategyMode: 'AGGRESSIVE' | 'BALANCED' | 'CONSERVATIVE';
  sniperExitPolicy: 'ORIGINAL_FIXED' | 'BREAK_EVEN' | 'TARGET_TRAIL' | 'ATR_TRAIL' | 'SWING_LOW_TRAIL' | 'REVERSAL_EXIT';
  sniperReversalPolicy: 'HOLD_EXISTING' | 'EXIT_ON_CONFIRMED_REVERSAL' | 'EXIT_AND_REEVALUATE' | 'EXIT_ON_OWN_INVALIDATION';
  strategyParams: Pick<
    StrategyParameters,
    | 'orbMinutes'
    | 'orbVolumeMultiplier'
    | 'obDisplacementAtr'
    | 'sniperSwingLength'
    | 'sniperTargetRR'
    | 'sniperRequireEmaFilter'
  >;
}

export interface AlgoPosition {
  id: string;
  sessionDate: string;
  mode: AlgoMode;
  symbol: SymbolId;
  strategyId: AlgoStrategyId;
  strategyName: string;
  direction: 'long' | 'short';
  optionType: 'CE' | 'PE';
  strike: number;
  tradingSymbol: string;
  instrumentKey?: string;
  lotSize: number;
  lots: number;
  quantity: number;
  entryTime: number;
  entrySpot: number;
  currentSpot: number;
  entryOptionPrice: number;
  currentOptionPrice: number;
  stopSpot: number;
  initialStopSpot: number;
  targetSpot: number;
  breakevenArmed: boolean;
  status: 'open' | 'closed';
  exitTime?: number;
  exitSpot?: number;
  exitOptionPrice?: number;
  exitReason?: 'target' | 'stop_loss' | 'breakeven' | 'auto_squareoff' | 'manual_close' | 'profit_lock' | 'broker_submitted' | 'target_2' | 'opposite_reversal' | 'own_invalidation' | 'momentum_deterioration' | 'max_hold' | 'daily_loss_limit' | 'session_close' | 'data_end';
  grossPnlRs: number;
  brokerageRs: number;
  netPnlRs: number;
  points: number;
  rMultiple: number;
  brokerOrderId?: string;
  signalReason: string;
  priceSource: 'upstox_live' | 'spot_delta_sim';
  signalId?: string;
  signalVersion?: string;
  configurationFingerprint?: string;
  expiry?: string;
  priceBasis?: 'underlying_spot' | 'option_premium';
  dataSourceClassification?: 'LIVE_BROKER' | 'HISTORICAL_BROKER' | 'DELAYED_INDEX' | 'ESTIMATED_OPTION' | 'SIMULATED' | 'STALE' | 'UNAVAILABLE';
  target1OptionPrice?: number;
  target2OptionPrice?: number;
  mfePoints?: number;
  maePoints?: number;
  statutoryChargesRs?: number;
  slippageRs?: number;
  managementConfigSnapshot?: Record<string, string | number | boolean>;
}

export interface AlgoLogEvent {
  id: string;
  time: number;
  level: 'info' | 'signal' | 'trade' | 'skip' | 'risk' | 'error';
  symbol?: SymbolId;
  strategyId?: AlgoStrategyId;
  message: string;
}

export interface AlgoCandidateSignal {
  id: string;
  symbol: SymbolId;
  strategyId: AlgoStrategyId;
  strategyName: string;
  direction: 'long' | 'short';
  optionType: 'CE' | 'PE';
  time: number;
  entrySpot: number;
  stopSpot: number;
  targetSpot: number;
  riskPoints: number;
  rrRatio: number;
  reason: string;
  source: string;
  isFresh: boolean;
  strategyVersion?: string;
  dataSourceClassification?: 'LIVE_BROKER' | 'HISTORICAL_BROKER' | 'DELAYED_INDEX' | 'ESTIMATED_OPTION' | 'SIMULATED' | 'STALE' | 'UNAVAILABLE';
  confirmationStatus?: 'PROVISIONAL' | 'CONFIRMED' | 'INVALIDATED';
}

export interface AlgoSummary {
  sessionDate: string;
  tradesToday: number;
  openCount: number;
  winsToday: number;
  lossesToday: number;
  realizedPnlRs: number;
  unrealizedPnlRs: number;
  dailyPnlRs: number;
  riskHalted: boolean;
  profitLocked: boolean;
  winRatePct: number;
  totalClosed: number;
  cumulativePnlRs: number;
  paperBalanceRs: number;
}

export interface StrategyEvalRow {
  strategyId: AlgoStrategyId;
  strategyName: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  netPnlRs: number;
  avgR: number;
  maxDrawdownPct: number;
  verdict: 'keep' | 'watch' | 'drop';
  source: string;
  candleCount: number;
  note: string;
}

export interface PatternEvalRow {
  tag: string;
  name: string;
  optionType: 'CE' | 'PE';
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  netPoints: number;
  verdict: 'keep' | 'watch' | 'drop';
}

export interface StrategyEvalResponse {
  symbol: SymbolId;
  timeframe: '5m' | '15m';
  source: string;
  candleCount: number;
  rows: StrategyEvalRow[];
  patternStats?: PatternEvalRow[];
}

export interface AlgoStatusResponse {
  config: AlgoConfig;
  summary: AlgoSummary;
  positions: AlgoPosition[];
  logs: AlgoLogEvent[];
  candidates: AlgoCandidateSignal[];
  lastScanAt: number | null;
  lastScanNote: string;
  marketOpen: boolean;
  istLabel: string;
  hasUpstoxToken: boolean;
  hasStaticIp: boolean | null;
  availableMargin: number | null;
  accountMask: string;
  pairAutoArmedSymbol: SymbolId | null;
  /** False on serverless deployments until durable state and a background worker are configured. */
  durableStorage?: boolean;
  backgroundExecution?: boolean;
  worker?: { running: boolean; browserIndependent: boolean; lastScanAt: number | null; pid: number | null; storage: 'sqlite' | 'unavailable' };
}

export const ALL_CANDLE_PATTERN_TAGS = ['ENG+', 'ENG-', 'M-STR', 'E-STR', 'HMR', 'S-STR'] as const;

export const DEFAULT_ALGO_CONFIG: AlgoConfig = {
  mode: 'paper',
  armed: false,
  manualPaperEnabled: false,
  symbols: ['NIFTY50', 'BANKNIFTY'],
  strategies: ['vwap_orb', 'sniper'],
  timeframe: '5m',
  lots: 1,
  maxTradesPerDay: 4,
  maxDailyLossRs: 5000,
  dailyProfitLockRs: 2000,
  acceptAllSignals: true,
  candleCloseConfirm: true,
  slBufferPts: 5,
  cooldownBarsAfterSl: 3,
  enabledPatterns: ['ENG+', 'ENG-', 'M-STR', 'E-STR', 'HMR', 'S-STR'],
  maxPremiumPerTradeRs: 25000,
  breakevenAtOneR: true,
  entryStartMinutes: 5, // 09:20 IST
  entryCutoffMinutes: 345, // 15:00 IST
  autoSquareOffMinutes: 360, // 15:15 IST
  brokeragePerTrade: 60,
  slippagePoints: 1.0,
  paperCapital: 100000,
  riskSizingMode: 'fixed_lot',
  riskPerTradePct: 1,
  maxRiskPerTradeRs: 10000,
  maxOpenRiskRs: 20000,
  maxConcurrentPositions: 1,
  maxConsecutiveLosses: 3,
  // Fresh installs and isolated recovery stores must fail closed until an
  // operator explicitly reviews the configuration and clears the kill switch.
  killSwitch: true,
  sniperStrategyMode: 'CONSERVATIVE',
  sniperExitPolicy: 'ORIGINAL_FIXED',
  sniperReversalPolicy: 'HOLD_EXISTING',
  strategyParams: {
    orbMinutes: 30,
    orbVolumeMultiplier: 1.1,
    obDisplacementAtr: 1.25,
    sniperSwingLength: 8,
    sniperTargetRR: 2.0,
    sniperRequireEmaFilter: true,
  },
};
