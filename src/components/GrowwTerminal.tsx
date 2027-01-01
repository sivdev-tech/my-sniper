import { installChartZoom } from '../utils/chartZoom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  SlidersHorizontal,
  Maximize2,
  Minimize2,
  ExternalLink,
  X,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  PanelLeft,
  Settings,
  MousePointer2,
  Minus,
  Square,
  Ruler,
  Undo2,
  Redo2,
  Trash2,
  Zap,
  Slash,
  Activity,
  HelpCircle,
  PanelRightOpen,
  Columns2,
  LayoutGrid,
  Eye,
  EyeOff,
  AlertTriangle,
  Camera,
  Layers,
  Briefcase,
  FileText,
  BarChart2,
  TrendingUp,
  Spline,
  Newspaper,
  Compass,
  Check,
  Search,
} from 'lucide-react';
import {
  ALL_SYMBOL_IDS,
  OPTION_SYMBOL_IDS,
  SYMBOL_CATALOG,
  STRATEGY_META,
  TREND_STRATEGY_IDS,
  type BacktestResult,
  type Candle,
  type DailyLevel,
  type HistoryResponse,
  type DrawingTool,
  type ManualDrawing,
  type ManualDrawingPoint,
  type OptionChainSnapshot,
  type OrderBlock,
  type OrderTicketDraft,
  type OverlayVisibility,
  type PairLaunchPayload,
  type RangeId,
  type StrategyId,
  type StrategySignal,
  type SymbolId,
  type SessionReferenceLevel,
  type TickerQuote,
  type TimeframeId,
  type TradeRecord,
  type UpstoxOrderRecord,
  type UpstoxPositionRecord,
  type VolumeProfileData,
} from '../types/trading';
import {
  buildActionableOptionSignals,
  buildOptionCandlesFromSpot,
  buildOptionChain,
  detectCandlePatterns,
  getUpcomingExpiries,
} from '../engine/options';
import {
  computeATR,
  computeEMA,
  computeLastNDaysLevels,
  computeRangeVolumeProfile,
  computeSessionVWAP,
  formatInr,
  formatIstDateTime,
  formatPrice,
} from '../engine/indicators';
import { detectFairValueGaps } from '../engine/strategies';
import { isIstMarketOpenNow } from '../engine/strategyDisplay';
import { OrderTicketModal } from './OrderTicketModal';
import {
  ChainSettingsModal,
  readOneClickSettings,
  saveOneClickSettings,
  type OneClickOrderSettings,
} from './ChainSettingsModal';
import { MiniChartPane, type AssignedOptionContract } from './MiniChartPane';
import { detectMarketTraps } from '../engine/traps';
import { classicPivotLevels } from '../engine/pivots';
import { analyzeSniperPair, backtestSniperPair, DEFAULT_SNIPER_STRATEGY_SETTINGS, resolveSniperStrategySettings, type SniperEngineResult, type SniperPairInput, type SniperPairSignal, type SniperStrategySettings } from '../engine/sniperPair';
import { DEFAULT_POSITION_MANAGEMENT_CONFIG, manageSniperPositions, type PositionManagementConfig, type ProfitProtectionPolicy, type ReversalPolicy } from '../engine/sniperPositionManager';
import {
  deriveSnipperRecord,
  readSnipperFormula,
  SNIPPER_FACTOR,
  SNIPPER_FORMULAS,
  SNIPPER_FORMULA_EVENT,
  squareTradeLevels,
  type SnipperFormulaId,
  type SnipperRecord,
} from '../engine/snipper';
import { SIGNAL_GUIDE_ITEMS } from '../data/signalGuide';
import type { UpstoxMarketTick } from '../utils/upstoxFeed';
import { nseMarketPhase } from '../engine/marketSession';
import { withRealtimeCandle } from '../engine/sessionCandles';
import { computeSessionReferenceLevels } from '../engine/referenceLevels';
import { createDurableManualPaperOrder } from '../engine/manualPaperOrders';
import { candlePriceBounds, isDetachedPriceRange, levelsInsidePriceDomain } from '../utils/chartViewport';
import { FundFlowPhase3Panel } from './FundFlowPhase3Panel';
import {
  buildFundFlowOppositeDisplay,
  FUNDFLOW_OPPOSITE_STRATEGY_ID,
} from '../engine/strategyDisplay';

function mergeOptionChainTicks(chain: OptionChainSnapshot, ticks: UpstoxMarketTick[]): OptionChainSnapshot {
  if (!ticks.length) return chain;
  const byKey = new Map(ticks.map((tick) => [tick.instrumentKey, tick]));
  let spotPrice = chain.spotPrice;
  let changed = false;
  const rows = chain.rows.map((row) => {
    const update = (leg: typeof row.ce) => {
      const tick = leg.instrumentKey ? byKey.get(leg.instrumentKey) : undefined;
      if (!tick || tick.ltp <= 0) return leg;
      changed = true;
      const close = leg.closePrice ?? tick.previousClose ?? tick.ltp;
      return {
        ...leg,
        ltp: tick.ltp,
        bid: tick.bid && tick.bid > 0 ? tick.bid : leg.bid,
        ask: tick.ask && tick.ask > 0 ? tick.ask : leg.ask,
        changePct: close > 0 ? Number((((tick.ltp - close) / close) * 100).toFixed(2)) : leg.changePct,
        iv: tick.iv && tick.iv > 0 ? tick.iv : leg.iv,
      };
    };
    return { ...row, ce: update(row.ce), pe: update(row.pe) };
  });
  const spotKey = ticks.find((tick) => tick.instrumentKey === SYMBOL_CATALOG[chain.symbol].upstoxInstrumentKey);
  if (spotKey?.ltp && spotKey.ltp > 0) spotPrice = spotKey.ltp;
  return changed || spotPrice !== chain.spotPrice ? { ...chain, spotPrice, rows } : chain;
}

interface GrowwTerminalProps {
  snipperRecords: SnipperRecord[];
  quotes: TickerQuote[];
  symbol: SymbolId;
  onSymbolChange: (s: SymbolId) => void;
  timeframe: TimeframeId;
  onTimeframeChange: (tf: TimeframeId) => void;
  range: RangeId;
  onRangeChange: (r: RangeId) => void;
  spotCandles: Candle[];
  historySource: HistoryResponse['source'] | null;
  volumeEstimated: boolean;
  loading: boolean;
  onRefresh: () => void;
  dailyLevels: DailyLevel[];
  volumeProfile: VolumeProfileData;
  orderBlocks: OrderBlock[];
  ema20: Array<number | null>;
  ema50: Array<number | null>;
  vwap: number[];
  signals: StrategySignal[];
  enabledStrategies: StrategyId[];
  onToggleStrategy: (id: StrategyId) => void;
  overlays: OverlayVisibility;
  onToggleOverlay: (key: keyof OverlayVisibility) => void;
  onSetOverlays?: (next: OverlayVisibility) => void;
  backtest: BacktestResult;
  focusedSignal: StrategySignal | null;
  focusedTrade: TradeRecord | null;
  pairLaunch?: PairLaunchPayload | null;
  onClearPairLaunch?: () => void;
  onClearFocus: () => void;
  onNavigateTab: (tab: 'backtest' | 'strategies' | 'algo' | 'outcomes' | 'snipper' | 'news' | 'positions' | 'settings') => void;
  fullscreen?: boolean;
  onFullscreenChange?: (next: boolean) => void;
  tradingMode?: 'paper' | 'live';
  algoArmed?: boolean;
  onRequestModeChange?: (mode: 'paper' | 'live') => void;
  theme?: 'light' | 'dark';
}

type RightPanelMode = 'chain' | 'signals' | 'positions' | 'orders' | 'levels' | 'strategies' | null;
type OrderFilter = 'all' | 'active' | 'complete' | 'attention';
type OrderStreamState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'unavailable';

const orderGroup = (status: string): Exclude<OrderFilter, 'all'> | 'other' => {
  const value = status.trim().toLowerCase().replaceAll('_', ' ');
  if (value.includes('complete') || value.includes('filled') || value.includes('executed')) return 'complete';
  if (value.includes('reject') || value.includes('cancel') || value.includes('error')) return 'attention';
  if (value.includes('open') || value.includes('pending') || value.includes('received') || value.includes('partial')) return 'active';
  return 'other';
};

const orderStatusTone = (status: string) => {
  const group = orderGroup(status);
  if (group === 'complete') return 'bg-[#E9F8F1] text-[#087A55]';
  if (group === 'attention') return 'bg-[#FFF0ED] text-[#B63C2B]';
  if (group === 'active') return 'bg-[#FFF5DF] text-[#946200]';
  return 'bg-[#EFF1F5] text-[#596579]';
};

const SESSION_BARS: Record<TimeframeId, number> = { '5m': 78, '15m': 26, '1h': 7, '1d': 1 };
const RANGE_SESSIONS: Record<RangeId, number> = { '5d': 5, '1mo': 20, '3mo': 60, '6mo': 120, '1y': 250 };

const IST_OFFSET_SEC = 5.5 * 3600;
const INTERVAL_SECONDS: Record<TimeframeId, number> = { '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 };
const TIMEFRAMES: TimeframeId[] = ['5m', '15m', '1h', '1d'];
const RANGES: RangeId[] = ['5d', '1mo', '3mo', '6mo', '1y'];
const DRAWING_PALETTE = [
  { color: '#2563EB', label: 'Trend', meaning: 'direction and trend lines' },
  { color: '#F97316', label: 'Level', meaning: 'price levels and POC' },
  { color: '#DC2626', label: 'Risk', meaning: 'stop-loss and invalidation' },
  { color: '#0F766E', label: 'Target', meaning: 'support and target zones' },
  { color: '#7C3AED', label: 'Focus', meaning: 'special reference' },
  { color: '#334155', label: 'Measure', meaning: 'neutral measurements' },
] as const;

const DRAWING_TOOL_COLORS: Record<DrawingTool, string> = {
  cursor: '#2563EB',
  trendline: '#2563EB',
  hline: '#F97316',
  curve: '#7C3AED',
  rect: '#0F766E',
  measure: '#334155',
};

const DRAWING_TOOL_LABELS: Record<DrawingTool, string> = {
  cursor: 'Select',
  trendline: 'Trend',
  hline: 'Level',
  curve: 'Path',
  rect: 'Zone',
  measure: 'Measure',
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(83, 103, 245, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function formatOiCompact(val: number): string {
  if (val >= 10000000) return `${(val / 10000000).toFixed(2)}Cr`;
  if (val >= 100000) return `${(val / 100000).toFixed(1)}L`;
  if (val >= 1000) return `${(val / 1000).toFixed(0)}K`;
  return String(val);
}

export function GrowwTerminal({
  snipperRecords,
  quotes,
  symbol,
  onSymbolChange,
  timeframe,
  onTimeframeChange,
  range,
  onRangeChange,
  spotCandles,
  historySource,
  volumeEstimated,
  loading,
  onRefresh,
  dailyLevels,
  volumeProfile,
  orderBlocks,
  ema20,
  ema50,
  vwap,
  signals,
  enabledStrategies,
  onToggleStrategy,
  overlays,
  onToggleOverlay,
  onSetOverlays,
  backtest,
  focusedSignal,
  focusedTrade,
  pairLaunch = null,
  onClearPairLaunch,
  onClearFocus,
  onNavigateTab,
  fullscreen = false,
  onFullscreenChange,
  tradingMode = 'paper',
  algoArmed = false,
  onRequestModeChange,
  theme = 'light',
}: GrowwTerminalProps) {
  const isDark = theme === 'dark';
  const symbolMeta = SYMBOL_CATALOG[symbol];
  const activeQuote = quotes.find((q) => q.id === symbol) ?? null;
  const [snipperFormula, setSnipperFormula] = useState<SnipperFormulaId>(readSnipperFormula);
  const [sniperSettings, setSniperSettings] = useState<SniperStrategySettings>(() => {
    try { const saved = localStorage.getItem('niftydesk.sniper.settings'); return saved ? resolveSniperStrategySettings(JSON.parse(saved)) : DEFAULT_SNIPER_STRATEGY_SETTINGS; }
    catch { return DEFAULT_SNIPER_STRATEGY_SETTINGS; }
  });
  useEffect(() => { try { localStorage.setItem('niftydesk.sniper.settings', JSON.stringify(sniperSettings)); } catch { /* storage can be disabled */ } }, [sniperSettings]);
  const [profitPolicy, setProfitPolicy] = useState<ProfitProtectionPolicy>(() => {
    try { return (localStorage.getItem('niftydesk.exit.policy') as ProfitProtectionPolicy) || 'ORIGINAL_FIXED'; } catch { return 'ORIGINAL_FIXED'; }
  });
  const [reversalPolicy, setReversalPolicy] = useState<ReversalPolicy>(() => {
    try { return (localStorage.getItem('niftydesk.reversal.policy') as ReversalPolicy) || 'HOLD_EXISTING'; } catch { return 'HOLD_EXISTING'; }
  });
  const [positionRiskSettings, setPositionRiskSettings] = useState<PositionManagementConfig>(() => {
    try { return { ...DEFAULT_POSITION_MANAGEMENT_CONFIG, ...JSON.parse(localStorage.getItem('niftydesk.position.settings') || '{}') }; } catch { return DEFAULT_POSITION_MANAGEMENT_CONFIG; }
  });
  useEffect(() => { try { localStorage.setItem('niftydesk.exit.policy', profitPolicy); localStorage.setItem('niftydesk.reversal.policy', reversalPolicy); } catch { /* storage can be disabled */ } }, [profitPolicy, reversalPolicy]);
  useEffect(() => { try { localStorage.setItem('niftydesk.position.settings', JSON.stringify(positionRiskSettings)); } catch { /* storage can be disabled */ } }, [positionRiskSettings]);
  useEffect(() => {
    const sync = (e: Event) => {
      const next = (e as CustomEvent<SnipperFormulaId>).detail;
      if (next) setSnipperFormula(next);
      else setSnipperFormula(readSnipperFormula());
    };
    window.addEventListener(SNIPPER_FORMULA_EVENT, sync);
    return () => window.removeEventListener(SNIPPER_FORMULA_EVENT, sync);
  }, []);
  const snipperRecord = [...snipperRecords].filter((record) => record.symbol === symbol).sort((a, b) => a.date.localeCompare(b.date)).at(-1);

  const [expiryClock, setExpiryClock] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setExpiryClock(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const fallbackExpiry = useMemo(() => getUpcomingExpiries(new Date(expiryClock))[0], [expiryClock]);

  // Live Upstox Option Chain (auto resolves real nearest expiry + real lot size for F&O indices only)
  const [liveChain, setLiveChain] = useState<OptionChainSnapshot | null>(null);
  const [liveChainLoading, setLiveChainLoading] = useState(false);
  const [liveChainError, setLiveChainError] = useState('');
  const [marketFeedStatus, setMarketFeedStatus] = useState<'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable'>('idle');
  const [liveSpotTick, setLiveSpotTick] = useState<{ symbol: SymbolId; price: number; time: number } | null>(null);
  const [marketTicks, setMarketTicks] = useState<Record<string, UpstoxMarketTick>>({});
  const marketTicksRef = useRef<Record<string, UpstoxMarketTick>>({});

  useEffect(() => {
    setLiveChain(null);
    setMarketFeedStatus('idle');
    setLiveSpotTick(null);
    if (!symbolMeta.hasOptions) {
      setLiveChainLoading(false);
      setLiveChainError('');
      return;
    }
    let active = true;
    let chainRequest: AbortController | null = null;
    const loadChain = async (initial = false) => {
      chainRequest?.abort();
      const controller = new AbortController();
      chainRequest = controller;
      if (initial) setLiveChainLoading(true);
      try {
        const resp = await fetch(
          `/api/upstox/options?symbol=${encodeURIComponent(symbol)}&expiry=auto`,
          { signal: controller.signal, cache: 'no-store' }
        );
        const json = (await resp.json()) as {
          connected?: boolean;
          error?: string;
          chain?: OptionChainSnapshot;
        };
        if (active) {
          if (resp.ok && json.connected && json.chain) {
            setLiveChain(mergeOptionChainTicks(json.chain, Object.values(marketTicksRef.current)));
            setLiveChainError('');
          } else {
            setLiveChain(null);
            setLiveChainError(json.error ?? `Upstox returned HTTP ${resp.status}.`);
          }
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (active) {
          setLiveChain(null);
          setLiveChainError('Could not reach the Upstox option feed.');
        }
      } finally {
        if (active && initial) setLiveChainLoading(false);
      }
    };
    loadChain(true);
    // LTP and spot are delivered by the WebSocket below. HTTP refresh only keeps
    // the chain structure/OI current and remains the fallback when the stream is down.
    const id = window.setInterval(() => loadChain(false), 10_000);
    return () => {
      active = false;
      chainRequest?.abort();
      window.clearInterval(id);
    };
  }, [symbol, symbolMeta.hasOptions]);

  const spotPrice =
    liveSpotTick?.symbol === symbol && liveSpotTick.price > 0
      ? liveSpotTick.price
      : activeQuote?.live && activeQuote.price > 0
      ? activeQuote.price
      : liveChain?.spotPrice ?? spotCandles[spotCandles.length - 1]?.close ?? symbolMeta.basePrice;
  const spotChange = activeQuote?.live ? spotPrice - (activeQuote.price - activeQuote.change) : 0;
  const spotChangePct = activeQuote?.live && activeQuote.price - activeQuote.change > 0 ? (spotChange / (activeQuote.price - activeQuote.change)) * 100 : 0;
  const prevSpotClose = spotPrice - spotChange;

  const fallbackChain = useMemo(
    () => buildOptionChain(symbol, spotPrice, fallbackExpiry, 'modelled_from_spot', prevSpotClose),
    [symbol, spotPrice, fallbackExpiry, prevSpotClose]
  );

  const chain = liveChain ?? fallbackChain;
  const marketPhase = nseMarketPhase(new Date(expiryClock), chain.expiryDate);
  const isLiveOptionChain = chain.source === 'upstox_live';
  const activeLotSize = chain.lotSize ?? symbolMeta.lotSize;

  const marketFeedKeys = isLiveOptionChain
    ? Array.from(new Set([
        symbolMeta.upstoxInstrumentKey,
        ...chain.rows.flatMap((row) => [row.ce.instrumentKey, row.pe.instrumentKey]).filter((key): key is string => Boolean(key)),
      ].filter(Boolean)))
    : [];
  const marketFeedKeySignature = marketFeedKeys.join('|');
  const marketFeedKeyList = marketFeedKeys.join(',');

  const applyMarketTicks = useCallback((ticks: UpstoxMarketTick[]) => {
    if (ticks.length === 0) return;
    const nextTicks = { ...marketTicksRef.current };
    for (const tick of ticks) nextTicks[tick.instrumentKey] = tick;
    marketTicksRef.current = nextTicks;
    setMarketTicks(nextTicks);
    const indexKey = symbolMeta.upstoxInstrumentKey;
    const spotTick = ticks.find((tick) => tick.instrumentKey === indexKey);
    if (spotTick) setLiveSpotTick({ symbol, price: spotTick.ltp, time: spotTick.lastTradeTime ?? Date.now() });
    setLiveChain((current) => current ? mergeOptionChainTicks(current, ticks) : current);
  }, [setLiveChain, setLiveSpotTick, setMarketTicks, symbol, symbolMeta.upstoxInstrumentKey]);

  useEffect(() => {
    if (!isLiveOptionChain || marketFeedKeys.length === 0) {
      setMarketFeedStatus('unavailable');
      return;
    }
    let active = true;
    let stream: EventSource | null = null;
    let tickFrame: number | null = null;
    let backendFeedState: typeof marketFeedStatus = 'connecting';
    let pollTimer: number | null = null;
    const pendingTicks = new Map<string, UpstoxMarketTick>();
    const queueTicks = (ticks: UpstoxMarketTick[]) => {
      if (!active) return;
      for (const tick of ticks) pendingTicks.set(tick.instrumentKey, tick);
      if (tickFrame !== null) return;
      tickFrame = window.requestAnimationFrame(() => {
        tickFrame = null;
        const frameTicks = [...pendingTicks.values()];
        pendingTicks.clear();
        if (active) applyMarketTicks(frameTicks);
      });
    };
    const streamUrl = `/api/market-feed/stream?mode=ltpc&keys=${encodeURIComponent(marketFeedKeyList)}`;
    stream = new EventSource(streamUrl);
    stream.onopen = () => { if (active) setMarketFeedStatus('live'); };
    stream.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { type?: string; state?: typeof marketFeedStatus; ticks?: UpstoxMarketTick[]; cached?: UpstoxMarketTick[] };
        if (payload.type === 'status' && payload.state) {
          backendFeedState = payload.state;
          setMarketFeedStatus(payload.state);
        }
        if (payload.type === 'status' && payload.cached) queueTicks(payload.cached);
        if (payload.type === 'ticks' && payload.ticks) queueTicks(payload.ticks);
      } catch { /* Keep the last verified tick while the local stream reconnects. */ }
    };
    stream.onerror = () => { if (active) setMarketFeedStatus('reconnecting'); };
    const pollFallback = async () => {
      if (!active || backendFeedState === 'live' || backendFeedState === 'polling') return;
      try {
        const response = await fetch(`/api/market-feed/quotes?keys=${encodeURIComponent(marketFeedKeyList)}`, { cache: 'no-store' });
        const payload = await response.json() as { ticks?: UpstoxMarketTick[]; feed?: { state?: typeof backendFeedState } };
        if (payload.feed?.state) {
          backendFeedState = payload.feed.state;
          setMarketFeedStatus(payload.feed.state);
        }
        if (response.ok && payload.ticks?.length) queueTicks(payload.ticks);
      } catch {
        // The WebSocket will continue retrying; keep the last verified marks.
      }
    };
    void pollFallback();
    pollTimer = window.setInterval(() => void pollFallback(), 2_500);
    return () => {
      active = false;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (tickFrame !== null) window.cancelAnimationFrame(tickFrame);
      pendingTicks.clear();
      stream?.close();
    };
  }, [applyMarketTicks, isLiveOptionChain, marketFeedKeySignature, marketFeedKeyList]);

  // Derived Max Pain / Support / Resistance (works for both live & fallback)
  const { supportStrike, resistanceStrike } = useMemo(() => {
    if (chain.supportStrike && chain.resistanceStrike) {
      return { supportStrike: chain.supportStrike, resistanceStrike: chain.resistanceStrike };
    }
    let sup = chain.atmStrike;
    let res = chain.atmStrike;
    let maxP = -1;
    let maxC = -1;
    for (const r of chain.rows) {
      if (r.pe.oi > maxP) {
        maxP = r.pe.oi;
        sup = r.strike;
      }
      if (r.ce.oi > maxC) {
        maxC = r.ce.oi;
        res = r.strike;
      }
    }
    return { supportStrike: sup, resistanceStrike: res };
  }, [chain]);

  // Selected chart instrument: spot index OR exact option strike
  const [selectedInstrument, setSelectedInstrument] = useState<{
    mode: 'spot' | 'option';
    strike: number;
    type: 'CE' | 'PE';
  }>({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
  const [pendingSniperPairJump, setPendingSniperPairJump] = useState<SniperPairSignal | null>(null);

  const prevSymbolRef = useRef<SymbolId>(symbol);
  useEffect(() => {
    if (prevSymbolRef.current !== symbol) {
      prevSymbolRef.current = symbol;
      setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
    }
  }, [symbol, chain.atmStrike]);

  // Right dock panel + multi-chart layout (1-4) + Settings + FRVP + Plain Mode + Traps + Instant Trade
  const [rightPanel, setRightPanel] = useState<RightPanelMode>('chain');
  const [layoutMode, setLayoutMode] = useState<'standard' | 'wide' | 'split'>('standard');
  const [chartCount, setChartCount] = useState<1 | 2 | 3 | 4>(1);
  const [activePaneIndex, setActivePaneIndex] = useState<0 | 1 | 2 | 3>(0);
  const [paneKeys, setPaneKeys] = useState([1, 2, 3]);
  const nextPaneKey = useRef(4);
  const [extraPaneOptions, setExtraPaneOptions] = useState<Record<number, AssignedOptionContract | null>>({});
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const layoutMenuRef = useRef<HTMLDivElement>(null);
  const [fundFlowMenuOpen, setFundFlowMenuOpen] = useState(false);
  const fundFlowMenuRef = useRef<HTMLDivElement>(null);
  const [fundFlowLayoutActive, setFundFlowLayoutActive] = useState(false);
  const [railLayoutOpen, setRailLayoutOpen] = useState(false);
  const railLayoutRef = useRef<HTMLDivElement>(null);
  const lastViewportKeyRef = useRef<string>('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chainExpanded, setChainExpanded] = useState(false);
  const [watchlistOpen, setWatchlistOpen] = useState(false);
  const [strategyDrawerOpen, setStrategyDrawerOpen] = useState(false);
  const [chainWidth, setChainWidth] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem('niftydesk.chainWidth'));
      if (Number.isFinite(raw) && raw >= 320 && raw <= 820) return raw;
    } catch { /* ignore */ }
    return 436;
  });
  const handleStartChainResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = chainWidth;
    const onMove = (ev: PointerEvent) => {
      const delta = startX - ev.clientX;
      const next = Math.max(320, Math.min(820, Math.min(window.innerWidth * 0.62, startW + delta)));
      setChainWidth(Math.round(next));
      try { localStorage.setItem('niftydesk.chainWidth', String(Math.round(next))); } catch { /* ignore */ }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [chainWidth]);
  const [showMsr, setShowMsr] = useState(false);
  const [showGreeks, setShowGreeks] = useState(false);
  const [showOi, setShowOi] = useState(true);
  const [chainStrikeQuery, setChainStrikeQuery] = useState('');
  const atmRowRef = useRef<HTMLDivElement>(null);
  const [newsPulse, setNewsPulse] = useState<{
    verdict: string;
    bullishPct: number;
    bearishPct: number;
    netScore: number;
    totalArticles: number;
  } | null>(null);
  const [plainMode, setPlainMode] = useState(false);
  const [showTraps, setShowTraps] = useState(false);
  const [showSnipperLevels, setShowSnipperLevels] = useState(true);
  const [showFiveDayProfile, setShowFiveDayProfile] = useState(true);
  const [showSessionReferences, setShowSessionReferences] = useState(true);
  const [syncedCrosshair, setSyncedCrosshair] = useState<{ time: number; source: string } | null>(null);
  const [showFrvp, setShowFrvp] = useState(false);
  const [frvpPicking, setFrvpPicking] = useState(false);
  const frvpPickingRef = useRef(false);
  useEffect(() => {
    frvpPickingRef.current = frvpPicking;
  }, [frvpPicking]);
  const [frvpAnchorStart, setFrvpAnchorStart] = useState<number | null>(null);
  const [frvpRange, setFrvpRange] = useState<{ from: number; to: number } | null>(null);
  const [frvpHover, setFrvpHover] = useState<{ idx: number; x: number; y: number; time: number; price: number } | null>(null);
  const [activePairHighlight, setActivePairHighlight] = useState<PairLaunchPayload | null>(null);
  const [instantNotice, setInstantNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const indicatorsMenuRef = useRef<HTMLDivElement>(null);
  const [symbolMenuOpen, setSymbolMenuOpen] = useState(false);
  const symbolMenuRef = useRef<HTMLDivElement>(null);
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [guideQuery, setGuideQuery] = useState('');
  const [chartMode, setChartMode] = useState<'engine' | 'tradingview'>('engine');
  const [tvEmbedError, setTvEmbedError] = useState(false);
  const [showPatternsOnChart, setShowPatternsOnChart] = useState(false);
  const [chainBuyMode, setChainBuyMode] = useState<'standard' | 'instant'>('standard');
  const [oneClickSettings, setOneClickSettings] = useState<OneClickOrderSettings>(() => readOneClickSettings());
  const handleChangeOneClick = useCallback((next: OneClickOrderSettings) => {
    setOneClickSettings(next);
    saveOneClickSettings(next);
  }, []);
  const [priceScaleMode, setPriceScaleMode] = useState<'normal' | 'log' | 'pct'>('normal');
  const [autoScale, setAutoScale] = useState(true);
  const [highlightedDayKey, setHighlightedDayKey] = useState<string | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const [istClock, setIstClock] = useState('');

  // Keyboard shortcuts: I = Layers, F = fullscreen, E = clean chart, R = refresh.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (curvePointsRef.current.length > 0) {
          setCurvePoints([]);
          setDraftCursor(null);
          setActiveTool('cursor');
        } else if (selectedDrawingIdRef.current) {
          setSelectedDrawingId(null);
        } else if (fundFlowMenuOpen) setFundFlowMenuOpen(false);
        else if (railLayoutOpen) setRailLayoutOpen(false);
        else if (layoutMenuOpen) setLayoutMenuOpen(false);
        else if (indicatorsOpen) setIndicatorsOpen(false);
        else if (symbolMenuOpen) setSymbolMenuOpen(false);
        else if (fullscreen) onFullscreenChange?.(false);
        return;
      }
      if (!isTyping && (e.metaKey || e.ctrlKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && e.shiftKey) {
          e.preventDefault();
          window.dispatchEvent(new Event('niftydesk:redo-drawing'));
          return;
        }
        if (key === 'z') {
          e.preventDefault();
          window.dispatchEvent(new Event('niftydesk:undo-drawing'));
          return;
        }
        if (key === 'y') {
          e.preventDefault();
          window.dispatchEvent(new Event('niftydesk:redo-drawing'));
          return;
        }
      }
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Enter' && curvePointsRef.current.length >= 2) {
        e.preventDefault();
        const pts = curvePointsRef.current;
        persistDrawings([
          ...drawingsRef.current,
          { id: `dr-${Date.now()}`, tool: 'curve', p1: pts[0], points: pts, color: DRAWING_TOOL_COLORS.curve, lineWidth: 2, lineStyle: 'solid' },
        ]);
        setCurvePoints([]);
        setDraftCursor(null);
        setActiveTool('cursor');
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingIdRef.current) {
        e.preventDefault();
        const targetId = selectedDrawingIdRef.current;
        persistDrawings(drawingsRef.current.filter((d) => d.id !== targetId));
        setSelectedDrawingId(null);
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === 'f') {
        e.preventDefault();
        onFullscreenChange?.(!fullscreen);
        window.setTimeout(() => {
          const c = chartContainerRef.current;
          if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
            chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
          }
          requestAnimationFrame(drawOverlays);
        }, 120);
      } else if (lower === 'e') {
        e.preventDefault();
        setPlainMode((prev) => !prev);
      } else if (lower === 'i') {
        e.preventDefault();
        setIndicatorsOpen((prev) => !prev);
      } else if (lower === 'r') {
        e.preventDefault();
        onRefresh();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen, onFullscreenChange, onRefresh, fundFlowMenuOpen, railLayoutOpen, layoutMenuOpen, indicatorsOpen, symbolMenuOpen, symbol]);

  // Clear anchored FRVP when symbol/timeframe/range changes
  useEffect(() => {
    setFrvpRange(null);
    setFrvpAnchorStart(null);
    setFrvpPicking(false);
    setFrvpHover(null);
  }, [symbol, timeframe, range, selectedInstrument.mode]);

  // One-click launch from SNIPPER 5-Minute Pair Rule -> opens CE & PE side-by-side with Target/SL/SNIPPER highlighted
  useEffect(() => {
    if (!pairLaunch) return;
    setChartCount(2);
    setActivePaneIndex(0);
    setPlainMode(false);
    setActivePairHighlight(pairLaunch);
    setSelectedInstrument({ mode: 'option', strike: pairLaunch.strike, type: 'CE' });
    setExtraPaneOptions((prev) => ({
      ...prev,
      1: {
        symbol: pairLaunch.symbol,
        strike: pairLaunch.strike,
        type: 'PE',
        expiryLabel: pairLaunch.expiryLabel,
        instrumentKey: pairLaunch.peKey,
        daysToExpiry: chain.daysToExpiry,
        pairLevels: {
          trigger: pairLaunch.peTrigger,
          sniper: pairLaunch.sniper,
          target: pairLaunch.entrySide === 'PE' ? pairLaunch.target : undefined,
          stop: pairLaunch.entrySide === 'PE' ? pairLaunch.stop : undefined,
          label: pairLaunch.label,
        },
      },
    }));
    onClearPairLaunch?.();
  }, [pairLaunch, chain.daysToExpiry, onClearPairLaunch]);

  // Floating Order Ticket Draft
  const [orderDraft, setOrderDraft] = useState<OrderTicketDraft | null>(null);

  // Live Upstox Positions & Orders
  const [positions, setPositions] = useState<UpstoxPositionRecord[]>([]);
  const [orders, setOrders] = useState<UpstoxOrderRecord[]>([]);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [orderStreamState, setOrderStreamState] = useState<OrderStreamState>('idle');
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all');
  const [orderQuery, setOrderQuery] = useState('');

  const loadAccountData = useCallback(async () => {
    setAccountLoading(true);
    setAccountError(null);
    try {
      const [pRes, oRes] = await Promise.all([
        rightPanel === 'positions' ? fetch('/api/upstox/positions') : Promise.resolve(null),
        rightPanel === 'orders' ? fetch('/api/upstox/orders') : Promise.resolve(null),
      ]);
      if (pRes?.ok) {
        const pj = (await pRes.json()) as { positions?: UpstoxPositionRecord[] };
        setPositions(pj.positions ?? []);
      }
      if (oRes?.ok) {
        const oj = (await oRes.json()) as { orders?: UpstoxOrderRecord[] };
        setOrders(oj.orders ?? []);
      } else if (oRes) {
        const oj = await oRes.json().catch(() => ({})) as { error?: string };
        setAccountError(oj.error ?? 'Could not load the Upstox order book.');
      }
    } catch {
      setAccountError('Connection to Upstox was interrupted. Try refreshing the order book.');
    } finally {
      setAccountLoading(false);
    }
  }, [rightPanel]);

  useEffect(() => {
    if (rightPanel === 'positions' || rightPanel === 'orders') {
      loadAccountData();
    }
  }, [rightPanel, loadAccountData]);

  useEffect(() => {
    if (rightPanel !== 'orders') return;
    let active = true;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | undefined;

    const scheduleReconnect = (delay = 2500) => {
      if (!active) return;
      setOrderStreamState('reconnecting');
      reconnectTimer = window.setTimeout(() => void connect(), delay);
    };

    const applyOrderUpdate = (update: Record<string, unknown>) => {
      if (update.update_type !== 'order') return;
      const orderId = String(update.order_id ?? '');
      if (!orderId) return;
      setOrders((current) => {
        const previous = current.find((order) => order.orderId === orderId);
        const numeric = (key: string, fallback: number) => {
          const value = Number(update[key]);
          return Number.isFinite(value) ? value : fallback;
        };
        const next: UpstoxOrderRecord = {
          orderId,
          tradingSymbol: String(update.trading_symbol ?? previous?.tradingSymbol ?? ''),
          transactionType: String(update.transaction_type ?? previous?.transactionType ?? ''),
          quantity: numeric('quantity', previous?.quantity ?? 0),
          filledQuantity: numeric('filled_quantity', previous?.filledQuantity ?? 0),
          pendingQuantity: numeric('pending_quantity', previous?.pendingQuantity ?? 0),
          orderType: String(update.order_type ?? previous?.orderType ?? ''),
          price: numeric('price', previous?.price ?? 0),
          averagePrice: numeric('average_price', previous?.averagePrice ?? 0),
          triggerPrice: numeric('trigger_price', previous?.triggerPrice ?? 0),
          status: String(update.status ?? previous?.status ?? 'pending'),
          product: String(update.product ?? previous?.product ?? ''),
          orderTimestamp: String(update.order_timestamp ?? previous?.orderTimestamp ?? new Date().toISOString()),
          exchangeTimestamp: String(update.exchange_timestamp ?? previous?.exchangeTimestamp ?? ''),
        };
        return [next, ...current.filter((order) => order.orderId !== orderId)];
      });
    };

    const parseMessage = async (data: unknown): Promise<Record<string, unknown> | null> => {
      try {
        const text = typeof data === 'string'
          ? data
          : data instanceof Blob
          ? await data.text()
          : data instanceof ArrayBuffer
          ? new TextDecoder().decode(data)
          : '';
        const value = JSON.parse(text) as unknown;
        return value && typeof value === 'object' ? value as Record<string, unknown> : null;
      } catch {
        return null;
      }
    };

    const connect = async () => {
      if (!active) return;
      setOrderStreamState((state) => state === 'idle' ? 'connecting' : 'reconnecting');
      try {
        const response = await fetch('/api/upstox/portfolio-stream/authorize', { cache: 'no-store' });
        const result = await response.json() as { connected?: boolean; url?: string; error?: string };
        if (!response.ok || !result.url) {
          if (active) setOrderStreamState('unavailable');
          scheduleReconnect(10_000);
          return;
        }
        if (!active) return;
        socket = new WebSocket(result.url);
        socket.onopen = () => { if (active) setOrderStreamState('live'); };
        socket.onmessage = (event) => {
          void parseMessage(event.data).then((update) => { if (update && active) applyOrderUpdate(update); });
        };
        socket.onerror = () => {
          if (active) setOrderStreamState('reconnecting');
          socket?.close();
        };
        socket.onclose = () => scheduleReconnect();
      } catch {
        if (active) setOrderStreamState('unavailable');
        scheduleReconnect(10_000);
      }
    };

    void connect();
    return () => {
      active = false;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      socket?.close();
      setOrderStreamState('idle');
    };
  }, [rightPanel]);

  useEffect(() => {
    if (rightPanel !== 'orders') return;
    const interval = orderStreamState === 'live' ? 60_000 : 10_000;
    const timer = window.setInterval(() => void loadAccountData(), interval);
    return () => window.clearInterval(timer);
  }, [rightPanel, orderStreamState, loadAccountData]);

  // Lightweight News Sentiment polling for compact Terminal header pill
  useEffect(() => {
    let active = true;
    const loadNews = async () => {
      try {
        const resp = await fetch('/api/news/sentiment', { cache: 'no-store' });
        if (!resp.ok) return;
        const j = (await resp.json()) as {
          verdict?: string;
          bullishPct?: number;
          bearishPct?: number;
          netScore?: number;
          totalArticles?: number;
        };
        if (active && typeof j.verdict === 'string') {
          setNewsPulse({
            verdict: j.verdict,
            bullishPct: Number(j.bullishPct ?? 0),
            bearishPct: Number(j.bearishPct ?? 0),
            netScore: Number(j.netScore ?? 0),
            totalArticles: Number(j.totalArticles ?? 0),
          });
        }
      } catch {
        // ignore transient network errors
      }
    };
    void loadNews();
    const id = window.setInterval(() => void loadNews(), 180_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  // Manual Drawing Tools (persisted per symbol)
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [drawings, setDrawings] = useState<ManualDrawing[]>([]);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [draftStart, setDraftStart] = useState<ManualDrawingPoint | null>(null);
  const [draftCursor, setDraftCursor] = useState<ManualDrawingPoint | null>(null);
  const [curvePoints, setCurvePoints] = useState<ManualDrawingPoint[]>([]);
  const [canUndoDrawing, setCanUndoDrawing] = useState(false);
  const [canRedoDrawing, setCanRedoDrawing] = useState(false);
  const drawingsRef = useRef<ManualDrawing[]>([]);
  const undoDrawingsRef = useRef<ManualDrawing[][]>([]);
  const redoDrawingsRef = useRef<ManualDrawing[][]>([]);
  const selectedDrawingIdRef = useRef<string | null>(null);
  const curvePointsRef = useRef<ManualDrawingPoint[]>([]);
  useEffect(() => {
    drawingsRef.current = drawings;
  }, [drawings]);
  useEffect(() => {
    selectedDrawingIdRef.current = selectedDrawingId;
  }, [selectedDrawingId]);
  useEffect(() => {
    curvePointsRef.current = curvePoints;
  }, [curvePoints]);

  const storageKey = `niftydesk_drawings_${symbol}`;
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      setDrawings(raw ? (JSON.parse(raw) as ManualDrawing[]) : []);
    } catch {
      setDrawings([]);
    }
    setDraftStart(null);
    setDraftCursor(null);
    setCurvePoints([]);
    setSelectedDrawingId(null);
    undoDrawingsRef.current = [];
    redoDrawingsRef.current = [];
    setCanUndoDrawing(false);
    setCanRedoDrawing(false);
  }, [storageKey]);

  const persistDrawings = (next: ManualDrawing[], recordHistory = true) => {
    if (recordHistory) {
      undoDrawingsRef.current.push(drawingsRef.current);
      if (undoDrawingsRef.current.length > 100) undoDrawingsRef.current.shift();
      redoDrawingsRef.current = [];
    }
    drawingsRef.current = next;
    setDrawings(next);
    setCanUndoDrawing(undoDrawingsRef.current.length > 0);
    setCanRedoDrawing(redoDrawingsRef.current.length > 0);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  };

  useEffect(() => {
    const undo = () => {
      const previous = undoDrawingsRef.current.pop();
      if (!previous) return;
      redoDrawingsRef.current.push(drawingsRef.current);
      persistDrawings(previous, false);
    };
    const redo = () => {
      const next = redoDrawingsRef.current.pop();
      if (!next) return;
      undoDrawingsRef.current.push(drawingsRef.current);
      persistDrawings(next, false);
    };
    window.addEventListener('niftydesk:undo-drawing', undo);
    window.addEventListener('niftydesk:redo-drawing', redo);
    return () => {
      window.removeEventListener('niftydesk:undo-drawing', undo);
      window.removeEventListener('niftydesk:redo-drawing', redo);
    };
  }, [storageKey]);

  const updateDrawing = (id: string, patch: Partial<ManualDrawing>) => {
    persistDrawings(drawingsRef.current.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const finishCurveDrawing = () => {
    const pts = curvePointsRef.current;
    if (pts.length >= 2) {
      const created: ManualDrawing = {
        id: `dr-${Date.now()}`,
        tool: 'curve',
        p1: pts[0],
        points: pts,
        color: DRAWING_TOOL_COLORS.curve,
        lineWidth: 2,
        lineStyle: 'solid',
      };
      persistDrawings([...drawingsRef.current, created]);
      setSelectedDrawingId(created.id);
    }
    setCurvePoints([]);
    setDraftCursor(null);
    setActiveTool('cursor');
  };

  useEffect(() => {
    if (!indicatorsOpen && !symbolMenuOpen && !layoutMenuOpen && !railLayoutOpen && !fundFlowMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (indicatorsMenuRef.current && !indicatorsMenuRef.current.contains(e.target as Node)) {
        setIndicatorsOpen(false);
      }
      if (symbolMenuRef.current && !symbolMenuRef.current.contains(e.target as Node)) {
        setSymbolMenuOpen(false);
      }
      if (layoutMenuRef.current && !layoutMenuRef.current.contains(e.target as Node)) {
        setLayoutMenuOpen(false);
      }
      if (railLayoutRef.current && !railLayoutRef.current.contains(e.target as Node)) {
        setRailLayoutOpen(false);
      }
      if (fundFlowMenuRef.current && !fundFlowMenuRef.current.contains(e.target as Node)) {
        setFundFlowMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [indicatorsOpen, symbolMenuOpen, layoutMenuOpen, railLayoutOpen, fundFlowMenuOpen]);

  // Sync Groww-style right price scale mode (%, log, auto)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || chartMode !== 'engine') return;
    chart.priceScale('right').applyOptions({
      mode:
        priceScaleMode === 'log'
          ? PriceScaleMode.Logarithmic
          : priceScaleMode === 'pct'
          ? PriceScaleMode.Percentage
          : PriceScaleMode.Normal,
      autoScale,
    });
    requestAnimationFrame(drawOverlays);
  }, [priceScaleMode, autoScale, chartMode]);

  const handleTakeSnapshot = useCallback(() => {
    const chart = chartRef.current;
    if (!chart || chartMode !== 'engine') return;
    try {
      const shot = chart.takeScreenshot();
      const link = document.createElement('a');
      link.download = `${symbol}-${timeframe}-${new Date().toISOString().slice(0, 10)}.png`;
      link.href = shot.toDataURL('image/png');
      link.click();
    } catch {
      // ignore if canvas unavailable
    }
  }, [chartMode, symbol, timeframe]);

  // Live IST clock
  useEffect(() => {
    const tick = () => {
      const now = new Date(Date.now() + 5.5 * 3600 * 1000);
      const hh = String(now.getUTCHours()).padStart(2, '0');
      const mm = String(now.getUTCMinutes()).padStart(2, '0');
      const ss = String(now.getUTCSeconds()).padStart(2, '0');
      setIstClock(`${hh}:${mm}:${ss} UTC+5:30`);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Selected strike row & leg
  const selectedRow = useMemo(() => {
    return (
      chain.rows.find((r) => r.strike === selectedInstrument.strike) ??
      chain.rows.find((r) => r.isAtm) ??
      chain.rows[0]
    );
  }, [chain.rows, selectedInstrument.strike]);

  const selectedLeg = selectedInstrument.type === 'CE' ? selectedRow.ce : selectedRow.pe;
  const selectedInstrumentKey = selectedLeg.instrumentKey;

  const activeFullKeys = selectedInstrument.mode === 'option' && isLiveOptionChain
    ? [...new Set([selectedRow.ce.instrumentKey, selectedRow.pe.instrumentKey].filter((key): key is string => Boolean(key)))]
    : [];
  const activeFullKeyList = activeFullKeys.join(',');

  useEffect(() => {
    if (!activeFullKeyList) return;
    const stream = new EventSource(`/api/market-feed/stream?mode=full&keys=${encodeURIComponent(activeFullKeyList)}`);
    stream.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { type?: string; ticks?: UpstoxMarketTick[] };
        if (payload.type === 'ticks' && payload.ticks) applyMarketTicks(payload.ticks);
      } catch { /* Keep the last verified tick while the local stream reconnects. */ }
    };
    return () => stream.close();
  }, [activeFullKeyList, applyMarketTicks]);

  const sniperPairRequestKey = [symbol, selectedRow.strike, chain.expiryDate, timeframe, range, selectedRow.ce.instrumentKey ?? '', selectedRow.pe.instrumentKey ?? ''].join(':');
  const sniperLevelsBySession = useMemo(() => Object.fromEntries(
    snipperRecords
      .filter((record) => record.symbol === symbol && /^\d{4}-\d{2}-\d{2}$/.test(record.date))
      .map((record) => [record.date, deriveSnipperRecord(record, SNIPPER_FACTOR, snipperFormula).center])
  ), [snipperRecords, symbol, snipperFormula]);
  const [sniperPairHistory, setSniperPairHistory] = useState<{ key: string; ce: Candle[]; pe: Candle[] } | null>(null);
  const [sniperPairLoadState, setSniperPairLoadState] = useState<'idle' | 'loading' | 'ready' | 'unavailable' | 'error'>('idle');
  const [sniperPairLoadMessage, setSniperPairLoadMessage] = useState('Select a live option contract to load synchronized CE/PE candles.');

  useEffect(() => {
    if (chain.source !== 'upstox_live' || !selectedRow.ce.instrumentKey || !selectedRow.pe.instrumentKey) {
      setSniperPairHistory(null);
      setSniperPairLoadState('unavailable');
      setSniperPairLoadMessage(chain.source !== 'upstox_live'
        ? 'Live CE/PE contract keys are unavailable; modelled candles cannot create signals.'
        : 'Live CE/PE contract keys are unavailable; exact broker candles are required.');
      return;
    }
    let active = true;
    setSniperPairLoadState('loading');
    const loadPair = async () => {
      try {
        const fetchSeries = async (instrumentKey: string, optionType: 'CE' | 'PE') => {
          const params = new URLSearchParams({ instrumentKey, interval: timeframe, range, symbol, expiry: chain.expiryDate, strike: String(selectedRow.strike), optionType });
          const response = await fetch(`/api/upstox/contract-candles?${params}`, { cache: 'no-store' });
          const payload = await response.json() as { instrumentKey?: string; source?: string; candles?: Candle[]; error?: string };
          if (!response.ok) throw new Error(payload.error ?? `Contract candles returned HTTP ${response.status}.`);
          if (payload.instrumentKey !== instrumentKey || payload.source !== 'upstox_live' || !Array.isArray(payload.candles)) {
            throw new Error('Contract response did not match the requested Upstox instrument.');
          }
          return payload.candles;
        };
        const [ceCandles, peCandles] = await Promise.all([
          fetchSeries(selectedRow.ce.instrumentKey!, 'CE'),
          fetchSeries(selectedRow.pe.instrumentKey!, 'PE'),
        ]);
        if (!active) return;
        setSniperPairHistory({ key: sniperPairRequestKey, ce: ceCandles, pe: peCandles });
        setSniperPairLoadState('ready');
        setSniperPairLoadMessage('Live CE, PE and underlying candle histories loaded for the selected strike and expiry.');
      } catch (error) {
        if (!active) return;
        setSniperPairHistory(null);
        setSniperPairLoadState('error');
        setSniperPairLoadMessage(error instanceof Error ? error.message : 'Could not synchronize the option candles.');
      }
    };
    void loadPair();
    const timer = window.setInterval(() => void loadPair(), 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, [chain.source, selectedRow.strike, selectedRow.ce.instrumentKey, selectedRow.pe.instrumentKey, sniperPairRequestKey, timeframe, range, symbol, chain.expiryDate]);

  // Live NSE/BSE option contract candles from Upstox v2
  const [liveOptionCandles, setLiveOptionCandles] = useState<Candle[] | null>(null);
  const [liveOptCandlesKey, setLiveOptCandlesKey] = useState<string | null>(null);

  useEffect(() => {
    if (selectedInstrument.mode !== 'option' || !selectedInstrumentKey) {
      setLiveOptionCandles(null);
      setLiveOptCandlesKey(null);
      return;
    }

    let active = true;
    const reqKey = `${selectedInstrumentKey}:${timeframe}:${range}`;
    const loadContractCandles = async () => {
      try {
        const resp = await fetch(
          `/api/upstox/contract-candles?instrumentKey=${encodeURIComponent(
            selectedInstrumentKey
          )}&interval=${encodeURIComponent(timeframe)}&range=${encodeURIComponent(range)}`
        );
        if (!resp.ok) {
          if (active) {
            setLiveOptionCandles(null);
            setLiveOptCandlesKey(null);
          }
          return;
        }
        const json = (await resp.json()) as { candles?: Candle[] };
        if (active && Array.isArray(json.candles) && json.candles.length > 0) {
          setLiveOptionCandles(json.candles);
          setLiveOptCandlesKey(reqKey);
        }
      } catch {
        // retain last candles
      }
    };

    loadContractCandles();
    const id = window.setInterval(loadContractCandles, 5000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [selectedInstrument.mode, selectedInstrumentKey, timeframe, range]);

  const activeOptReqKey =
    selectedInstrument.mode === 'option' && selectedInstrumentKey
      ? `${selectedInstrumentKey}:${timeframe}:${range}`
      : null;

  const optionCandles = useMemo(() => {
    if (selectedInstrument.mode !== 'option') return [];
    if (liveOptionCandles && liveOptionCandles.length > 0 && liveOptCandlesKey === activeOptReqKey) {
      return liveOptionCandles;
    }
    return buildOptionCandlesFromSpot(
      spotCandles,
      selectedRow.strike,
      selectedInstrument.type,
      selectedLeg.iv || 12,
      chain.daysToExpiry
    );
  }, [
    selectedInstrument.mode,
    selectedInstrument.type,
    selectedRow.strike,
    selectedLeg.iv,
    spotCandles,
    chain.daysToExpiry,
    liveOptionCandles,
    liveOptCandlesKey,
    activeOptReqKey,
  ]);

  const sniperPairInput = useMemo<SniperPairInput | null>(() => {
    if (!snipperRecord || !selectedRow.ce.instrumentKey || !selectedRow.pe.instrumentKey || !sniperPairHistory || sniperPairHistory.key !== sniperPairRequestKey) return null;
    const intervalSeconds = INTERVAL_SECONDS[timeframe];
    const isLiveWindow = nseMarketPhase(new Date(), chain.expiryDate).indexOptionsOpen;
    const derived = deriveSnipperRecord(snipperRecord, SNIPPER_FACTOR, snipperFormula);
    const sniperLevel = derived.sniper;
    const spotReference = spotCandles.at(-1)?.close;
    const levelSource = Number.isFinite(spotReference) && Math.abs(sniperLevel - Number(spotReference)) <= Math.max(100, Math.abs(Number(spotReference)) * 0.2)
      ? 'underlying'
      : 'premium';
    const marketTickSeconds = (key: string | undefined) => {
      const tick = key ? marketTicks[key] : undefined;
      if (!tick || !tick.lastTradeTime) return undefined;
      const time = tick.lastTradeTime > 1_000_000_000_000 ? Math.floor(tick.lastTradeTime / 1000) : Math.floor(tick.lastTradeTime);
      return { time, price: tick.ltp };
    };
    return {
      symbol: symbol as 'NIFTY50' | 'BANKNIFTY' | 'SENSEX',
      strike: selectedRow.strike,
      expiry: chain.expiryDate,
      sniperLevel,
      levelSource,
      levelSet: { sniper: derived.sniper, high1: derived.high1, low1: derived.low1, high2: derived.high2, low2: derived.low2 },
      premiumSniperLevel: derived.sniper,
      sniperLevelsBySession,
      premiumSniperLevelsBySession: Object.fromEntries(snipperRecords.filter((row) => row.symbol === symbol).map((row) => {
        const levels = deriveSnipperRecord(row, SNIPPER_FACTOR, snipperFormula);
        return [row.date, levels.sniper];
      })),
      levelSetsBySession: Object.fromEntries(snipperRecords.filter((row) => row.symbol === symbol).map((row) => {
        const levels = deriveSnipperRecord(row, SNIPPER_FACTOR, snipperFormula);
        return [row.date, { sniper: levels.sniper, high1: levels.high1, low1: levels.low1, high2: levels.high2, low2: levels.low2 }];
      })),
      settings: { ...sniperSettings, confirmationTimeframeSeconds: intervalSeconds },
      touchTolerance: 0.5,
      timeframeSeconds: intervalSeconds,
      asOfSeconds: Math.floor(Date.now() / 1000),
      ...(isLiveWindow ? { maxStaleSeconds: intervalSeconds * 3 } : {}),
      liveTicks: { CE: marketTickSeconds(selectedRow.ce.instrumentKey), PE: marketTickSeconds(selectedRow.pe.instrumentKey) },
      ce: {
        symbol: symbol as 'NIFTY50' | 'BANKNIFTY' | 'SENSEX',
        strike: selectedRow.strike,
        expiry: chain.expiryDate,
        optionType: 'CE',
        instrumentKey: selectedRow.ce.instrumentKey,
        lotSize: chain.lotSize ?? symbolMeta.lotSize,
        source: 'upstox_live',
        candles: sniperPairHistory.ce,
      },
      pe: {
        symbol: symbol as 'NIFTY50' | 'BANKNIFTY' | 'SENSEX',
        strike: selectedRow.strike,
        expiry: chain.expiryDate,
        optionType: 'PE',
        instrumentKey: selectedRow.pe.instrumentKey,
        lotSize: chain.lotSize ?? symbolMeta.lotSize,
        source: 'upstox_live',
        candles: sniperPairHistory.pe,
      },
      underlying: {
        symbol: symbol as 'NIFTY50' | 'BANKNIFTY' | 'SENSEX',
        source: historySource === 'calibrated_archive' || historySource === null ? 'modelled_from_spot' : 'historical',
        candles: spotCandles,
      },
    };
  }, [selectedInstrument.mode, snipperRecord, snipperRecords, sniperLevelsBySession, selectedRow.strike, selectedRow.ce.instrumentKey, selectedRow.pe.instrumentKey, sniperPairHistory, sniperPairRequestKey, timeframe, chain.expiryDate, chain.lotSize, symbolMeta.lotSize, snipperFormula, symbol, spotCandles, historySource, sniperSettings, marketTicks]);

  const sniperPairResult = useMemo<SniperEngineResult>(() => sniperPairInput
    ? analyzeSniperPair(sniperPairInput)
    : {
        readiness: { ready: false, reason: sniperPairLoadState === 'error' ? sniperPairLoadMessage : historySource === 'calibrated_archive' ? 'Real underlying candles are required; generated history is excluded.' : 'Waiting for both exact-contract Upstox histories and a saved SNIPPER level.', commonBars: 0, droppedUnalignedBars: 0, source: 'historical' },
        bars: [], timeframeSeconds: INTERVAL_SECONDS[timeframe], strategyMode: sniperSettings.strategyMode, lifecycle: { CE: 'WATCHING', PE: 'WATCHING' }, signals: [],
      }, [sniperPairInput, sniperPairLoadState, sniperPairLoadMessage, historySource, timeframe]);
  const sniperPairBacktest = useMemo(() => backtestSniperPair(sniperPairResult, {
    lotSize: chain.lotSize ?? symbolMeta.lotSize,
    lots: 1,
    slippagePoints: sniperSettings.slippagePoints,
    brokeragePerOrderRs: sniperSettings.brokeragePerOrderRs,
    rewardRisk: sniperSettings.rewardRisk,
    trailingStopLoss: sniperSettings.trailingStopLoss,
    trailingStopBufferPoints: sniperSettings.trailingStopBufferPoints,
    maximumDailyTrades: sniperSettings.maximumDailyTrades,
    maximumDailyLossRs: sniperSettings.maximumDailyLossRs,
    cooldownSeconds: sniperSettings.cooldownSeconds,
  }), [sniperPairResult, chain.lotSize, symbolMeta.lotSize, sniperSettings]);
  const managedSniperReplay = useMemo(() => manageSniperPositions(sniperPairResult, {
    ...positionRiskSettings,
    policy: profitPolicy,
    reversalPolicy,
    lotSize: chain.lotSize ?? symbolMeta.lotSize,
    brokeragePerOrderRs: sniperSettings.brokeragePerOrderRs,
    slippagePoints: sniperSettings.slippagePoints,
    target1RewardRisk: sniperSettings.target1RewardRisk,
    target2RewardRisk: sniperSettings.target2RewardRisk,
    maximumDailyTrades: sniperSettings.maximumDailyTrades,
    maximumDailyLossRs: sniperSettings.maximumDailyLossRs,
    cooldownSeconds: sniperSettings.cooldownSeconds,
    trailingBufferPoints: sniperSettings.trailingStopBufferPoints,
  }), [sniperPairResult, chain.lotSize, symbolMeta.lotSize, sniperSettings, profitPolicy, reversalPolicy, positionRiskSettings]);
  const sniperModeComparisons = useMemo(() => (['AGGRESSIVE', 'BALANCED', 'CONSERVATIVE'] as const).map((mode) => {
    const result = sniperPairInput ? analyzeSniperPair({ ...sniperPairInput, settings: { ...sniperPairInput.settings, strategyMode: mode } }) : sniperPairResult;
    return { mode, result, replay: backtestSniperPair(result, { lotSize: chain.lotSize ?? symbolMeta.lotSize, lots: 1, slippagePoints: sniperSettings.slippagePoints, brokeragePerOrderRs: sniperSettings.brokeragePerOrderRs, rewardRisk: sniperSettings.rewardRisk, trailingStopLoss: sniperSettings.trailingStopLoss, trailingStopBufferPoints: sniperSettings.trailingStopBufferPoints, maximumDailyTrades: sniperSettings.maximumDailyTrades, maximumDailyLossRs: sniperSettings.maximumDailyLossRs, cooldownSeconds: sniperSettings.cooldownSeconds }) };
  }), [sniperPairInput, sniperPairResult, chain.lotSize, symbolMeta.lotSize, sniperSettings]);

  // Actionable CE / PE Option Signals derived from Morning Star, Evening Star, Hammer, Shooting Star, Engulfing!
  const spotPatterns = useMemo(() => detectCandlePatterns(spotCandles), [spotCandles]);
  const optionPatterns = useMemo(
    () => (selectedInstrument.mode === 'option' ? detectCandlePatterns(optionCandles) : []),
    [selectedInstrument.mode, optionCandles]
  );
  const actionableSignals = useMemo(
    () => buildActionableOptionSignals(
      spotCandles,
      chain,
      activeLotSize,
      selectedRow.strike,
      sniperPairHistory?.key === sniperPairRequestKey
        ? { CE: sniperPairHistory.ce, PE: sniperPairHistory.pe }
        : undefined
    ),
    [spotCandles, chain, activeLotSize, selectedRow.strike, sniperPairHistory, sniperPairRequestKey]
  );
  const latestActionable = actionableSignals[0] ?? null;

  const optionDailyLevels = useMemo(
    () => (selectedInstrument.mode === 'option' ? computeLastNDaysLevels(optionCandles, 5) : []),
    [selectedInstrument.mode, optionCandles]
  );

  const optEma20 = useMemo(
    () =>
      selectedInstrument.mode === 'option'
        ? computeEMA(optionCandles.map((c) => c.close), 9)
        : [],
    [selectedInstrument.mode, optionCandles]
  );
  const optEma50 = useMemo(
    () =>
      selectedInstrument.mode === 'option'
        ? computeEMA(optionCandles.map((c) => c.close), 21)
        : [],
    [selectedInstrument.mode, optionCandles]
  );
  const optVwap = useMemo(
    () =>
      selectedInstrument.mode === 'option'
        ? computeSessionVWAP(optionCandles, timeframe === '1d')
        : [],
    [selectedInstrument.mode, optionCandles, timeframe]
  );

  const liveSpotCandles = useMemo(
    () => liveSpotTick?.symbol === symbol && (marketFeedStatus === 'live' || marketFeedStatus === 'polling')
      ? withRealtimeCandle(spotCandles, liveSpotTick.price, liveSpotTick.time, timeframe)
      : spotCandles,
    [spotCandles, liveSpotTick, symbol, timeframe, marketFeedStatus]
  );
  const liveOptionCandlesForChart = useMemo(
    () => {
      const tick = selectedInstrumentKey ? marketTicks[selectedInstrumentKey] : undefined;
      return selectedInstrument.mode === 'option' && (marketFeedStatus === 'live' || marketFeedStatus === 'polling') && tick
        ? withRealtimeCandle(optionCandles, tick.ltp, tick.lastTradeTime ?? Date.now(), timeframe)
        : optionCandles;
    },
    [optionCandles, selectedInstrument.mode, selectedInstrumentKey, marketTicks, timeframe, marketFeedStatus]
  );
  const activeCandles = selectedInstrument.mode === 'option' ? liveOptionCandlesForChart : liveSpotCandles;
  useEffect(() => {
    if (!pendingSniperPairJump || selectedInstrument.mode !== 'option' || selectedInstrument.strike !== pendingSniperPairJump.strike || selectedInstrument.type !== pendingSniperPairJump.optionType || activeCandles.length === 0) return;
    const index = activeCandles.findIndex((candle) => candle.time === pendingSniperPairJump.candleTime);
    if (index < 0) return;
    chartRef.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, index - 24), to: Math.min(activeCandles.length + 6, index + 16) });
    setPendingSniperPairJump(null);
  }, [pendingSniperPairJump, selectedInstrument.mode, selectedInstrument.strike, selectedInstrument.type, activeCandles]);
  const activeDailyLevels =
    selectedInstrument.mode === 'option'
      ? optionDailyLevels
      : dailyLevels.filter((level) => level.rank <= 5);
  const fiveDayProfile = useMemo(() => {
    if (selectedInstrument.mode !== 'spot' || !historySource || historySource === 'calibrated_archive') return null;
    const sessions = dailyLevels.filter((level) => level.rank <= 5).sort((a, b) => a.rank - b.rank);
    if (sessions.length < 5) return null;
    const startIndex = Math.min(...sessions.map((session) => session.startIndex));
    const endIndex = Math.max(...sessions.map((session) => session.endIndex));
    const profile = computeRangeVolumeProfile(spotCandles, startIndex, endIndex, 40, 70);
    return profile ? { ...profile, sessionCount: sessions.length } : null;
  }, [selectedInstrument.mode, historySource, dailyLevels, spotCandles]);
  const fiveDayProfileTitle = fiveDayProfile
    ? `Five sessions · POC ${fiveDayProfile.poc.toLocaleString('en-IN', { maximumFractionDigits: 2 })} · VAH ${fiveDayProfile.vah.toLocaleString('en-IN', { maximumFractionDigits: 2 })} · VAL ${fiveDayProfile.val.toLocaleString('en-IN', { maximumFractionDigits: 2 })}${volumeEstimated ? ' · volume estimated' : ''}`
    : 'Five-session profile unavailable. It needs five real sessions of candle history.';
  const activeEma20 = selectedInstrument.mode === 'option' ? optEma20 : ema20;
  const activeEma50 = selectedInstrument.mode === 'option' ? optEma50 : ema50;
  const activeVwap = selectedInstrument.mode === 'option' ? optVwap : vwap;
  const sessionReferences = useMemo<SessionReferenceLevel[]>(
    () => computeSessionReferenceLevels(
      activeCandles,
      activeDailyLevels,
      selectedInstrument.mode === 'spot' ? sniperLevelsBySession : {}
    ),
    [activeCandles, activeDailyLevels, selectedInstrument.mode, sniperLevelsBySession]
  );

  const activeTitle =
    selectedInstrument.mode === 'option'
      ? `${symbolMeta.shortName} ${chain.expiryLabel} ${selectedRow.strike} ${
          selectedInstrument.type === 'CE' ? 'Call' : 'Put'
        }`
      : `${symbolMeta.displayName} · Spot`;

  const recentFundflowStrike = useMemo(() => {
    if (!snipperRecord || chain.rows.length === 0) return null;
    return chain.rows.reduce((nearest, row) =>
      Math.abs(row.strike - snipperRecord.fundFlow) < Math.abs(nearest.strike - snipperRecord.fundFlow)
        ? row
        : nearest
    , chain.rows[0]).strike;
  }, [chain.rows, snipperRecord]);

  const showSnipperOptionMark =
    Boolean(snipperRecord) &&
    selectedInstrument.mode === 'option' &&
    selectedRow.strike === recentFundflowStrike;
  const trackedSnipper = useMemo(
    () => (snipperRecord ? deriveSnipperRecord(snipperRecord, SNIPPER_FACTOR, snipperFormula) : null),
    [snipperRecord, snipperFormula]
  );
  const snipperDateTag = useMemo(
    () =>
      snipperRecord
        ? new Date(`${snipperRecord.date}T00:00:00`).toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
          })
        : '',
    [snipperRecord]
  );
  const ffOppDisplay = useMemo(
    () => (snipperRecord ? buildFundFlowOppositeDisplay(snipperRecord) : null),
    [snipperRecord]
  );
  const selectedFormulaMeta = SNIPPER_FORMULAS[snipperFormula];
  const centerTag = trackedSnipper ? `${selectedFormulaMeta.shortLabel} ${trackedSnipper.centerLabel}` : 'SNIPPER Pivot';
  const fundflowLines = useMemo(
    () => {
      if (selectedInstrument.mode !== 'spot') return [];
      if (SYMBOL_CATALOG[symbol].category === 'commodity') {
        if (historySource === 'calibrated_archive') return [];
        const latestDaily = activeDailyLevels.find((level) => level.rank === 1);
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
        const input = latestDaily?.dateKey === today
          ? activeDailyLevels.find((level) => level.rank === 2)
          : latestDaily;
        if (!input) return [];
        const pivot = classicPivotLevels(input);
        return [
          { price: pivot.r2, label: `R2 PIVOT · ${input.shortLabel}`, color: '#0F766E', rgb: '15, 118, 110', dash: [], width: 1.8 },
          { price: pivot.r1, label: 'R1 PIVOT', color: '#D97706', rgb: '217, 119, 6', dash: [], width: 2.2 },
          { price: pivot.pivot, label: 'DAILY PIVOT', color: '#4F46E5', rgb: '79, 70, 229', dash: [], width: 1.6 },
          { price: pivot.s1, label: 'S1 PIVOT', color: '#D97706', rgb: '217, 119, 6', dash: [], width: 2.2 },
          { price: pivot.s2, label: `S2 PIVOT · ${input.shortLabel}`, color: '#0F766E', rgb: '15, 118, 110', dash: [], width: 1.8 },
        ];
      }
      if (!trackedSnipper || !snipperRecord) return [];
      return [
            { price: trackedSnipper.high1, label: 'H1 TARGET', color: '#0F766E', rgb: '15, 118, 110', dash: [], width: 1.8 },
            { price: trackedSnipper.high2, label: 'H2 CE TRIGGER', color: '#D97706', rgb: '217, 119, 6', dash: [], width: 2.2 },
            { price: trackedSnipper.center, label: centerTag, color: '#4F46E5', rgb: '79, 70, 229', dash: [], width: 1.6 },
            { price: trackedSnipper.low2, label: 'L2 PE TRIGGER', color: '#D97706', rgb: '217, 119, 6', dash: [], width: 2.2 },
            { price: trackedSnipper.low1, label: 'L1 TARGET', color: '#0F766E', rgb: '15, 118, 110', dash: [], width: 1.8 },
      ];
    },
    [trackedSnipper, snipperRecord, centerTag, selectedInstrument.mode, symbol, activeDailyLevels, historySource]
  );
  const squareEntryBasis = trackedSnipper?.potential === 'CE'
    ? snipperRecord?.ce
    : trackedSnipper?.potential === 'PE'
    ? snipperRecord?.pe
    : undefined;
  const squareLevels = squareTradeLevels(squareEntryBasis ?? 0);

  const maxOi = useMemo(
    () => Math.max(1, ...chain.rows.flatMap((r) => [r.ce.oi, r.pe.oi])),
    [chain.rows]
  );

  const oiSentiment = useMemo(() => {
    const total = Math.max(1, chain.totalCallOi + chain.totalPutOi);
    const callPct = Math.round((chain.totalCallOi / total) * 100);
    const putPct = 100 - callPct;
    const bias: 'bullish' | 'bearish' | 'neutral' =
      putPct >= 55 ? 'bullish' : callPct >= 55 ? 'bearish' : 'neutral';
    return { callPct, putPct, bias };
  }, [chain.totalCallOi, chain.totalPutOi]);

  const detectedTraps = useMemo(
    () => detectMarketTraps(activeCandles, activeDailyLevels, 12),
    [activeCandles, activeDailyLevels]
  );

  const fairValueGaps = useMemo(() => {
    if (activeCandles.length < 5) return [];
    const atr14 = computeATR(activeCandles, 14);
    return detectFairValueGaps(activeCandles, atr14, 0.25);
  }, [activeCandles]);

  const handleSelectOptionStrike = (strike: number, type: 'CE' | 'PE') => {
    const row = chain.rows.find((r) => r.strike === strike) ?? selectedRow;
    const leg = type === 'CE' ? row.ce : row.pe;
    if (chartCount >= 2 && activePaneIndex > 0) {
      setExtraPaneOptions((prev) => ({
        ...prev,
        [activePaneIndex]: {
          symbol,
          strike,
          type,
          expiryLabel: chain.expiryLabel,
          instrumentKey: leg.instrumentKey,
          iv: leg.iv,
          daysToExpiry: chain.daysToExpiry,
        },
      }));
      return;
    }
    setSelectedInstrument({ mode: 'option', strike, type });
  };

  // Open the paper ticket for an exact option-chain contract; live submission stays disabled.
  const openOrderTicket = (
    strike: number,
    optionType: 'CE' | 'PE',
    side: 'BUY' | 'SELL',
    extra?: { suggestedSl?: number; suggestedTarget?: number; signalReason?: string }
  ) => {
    if (side === 'SELL') {
      setInstantNotice({ ok: false, text: 'Paper option selling is not enabled. Use the Paper Orders ledger to close an open paper buy.' });
      window.setTimeout(() => setInstantNotice(null), 4000);
      return;
    }
    const row = chain.rows.find((r) => r.strike === strike) ?? selectedRow;
    const leg = optionType === 'CE' ? row.ce : row.pe;
    const tick = leg.instrumentKey ? marketTicks[leg.instrumentKey] : undefined;
    const quoteTime = tick?.lastTradeTime
      ? (tick.lastTradeTime > 1e12 ? tick.lastTradeTime : tick.lastTradeTime * 1000)
      : undefined;
    setOrderDraft({
      symbol,
      contractLabel: `${symbolMeta.shortName} ${chain.expiryLabel} ${row.strike} ${
        optionType === 'CE' ? 'Call' : 'Put'
      }`,
      instrumentKey: leg.instrumentKey,
      expiryDate: chain.expiryDate,
      strike: row.strike,
      optionType,
      side,
      ltp: leg.ltp,
      delta: leg.delta,
      spotPrice,
      source: chain.source,
      quoteTime,
      bid: leg.bid,
      ask: leg.ask,
      changePct: leg.changePct,
      lotSize: activeLotSize,
      suggestedSl: extra?.suggestedSl,
      suggestedTarget: extra?.suggestedTarget,
      signalReason: extra?.signalReason,
    });
  };

  const instantPaperBuy = async (strike: number, optionType: 'CE' | 'PE') => {
    const row = chain.rows.find((r) => r.strike === strike) ?? selectedRow;
    const leg = optionType === 'CE' ? row.ce : row.pe;
    const lots = Math.max(1, Math.min(50, Math.round(oneClickSettings.lots || 1)));
    const qty = activeLotSize * lots;

    if (lots > oneClickSettings.confirmAboveLots) {
      openOrderTicket(strike, optionType, 'BUY', {
        signalReason: `1-Click safety cap (${lots}L > ${oneClickSettings.confirmAboveLots}L) · Review before placing`,
      });
      return;
    }

    const tick = leg.instrumentKey ? marketTicks[leg.instrumentKey] : undefined;
    const tickTimeMs = tick?.lastTradeTime
      ? (tick.lastTradeTime > 1e12 ? tick.lastTradeTime : tick.lastTradeTime * 1000)
      : 0;
    const tickFresh = Boolean(tick && tick.ltp > 0 && tickTimeMs > 0 && Date.now() - tickTimeMs <= 2_000);

    if (chain.source === 'upstox_live' && (!leg.instrumentKey || !tickFresh)) {
      setInstantNotice({ ok: false, text: 'No fresh broker tick for this contract. Wait for TICK LIVE, then try again.' });
      window.setTimeout(() => setInstantNotice(null), 4_000);
      return;
    }

    const price = chain.source === 'upstox_live'
      ? (tick?.ask && tick.ask > 0 ? tick.ask : tick?.ltp ?? 0)
      : (leg.ask && leg.ask > 0 ? leg.ask : leg.ltp);
    if (!Number.isFinite(price) || price <= 0) {
      setInstantNotice({ ok: false, text: 'This contract has no usable buy price yet.' });
      window.setTimeout(() => setInstantNotice(null), 4_000);
      return;
    }

    try {
      await createDurableManualPaperOrder({
        symbol,
        contractLabel: `${symbolMeta.shortName} ${chain.expiryLabel} ${row.strike} ${optionType === 'CE' ? 'Call' : 'Put'}`,
        instrumentKey: leg.instrumentKey,
        strike: row.strike,
        optionType,
        expiryDate: chain.expiryDate,
        lotSize: activeLotSize,
        lots,
        quantity: qty,
        entrySpot: spotPrice,
        delta: leg.delta,
        entryPrice: Number(price.toFixed(2)),
        priceSource: chain.source === 'upstox_live' ? 'upstox_live' : 'spot_delta_estimate',
        quoteTime: tickTimeMs || undefined,
        dataStatus: chain.source === 'upstox_live' ? 'LIVE_BROKER' : 'ESTIMATED_OPTION',
      });
      const slTag = oneClickSettings.stopLossPts > 0 ? ` · SL -${oneClickSettings.stopLossPts}` : '';
      const tgtTag = oneClickSettings.targetPts > 0 ? ` · TGT +${oneClickSettings.targetPts}` : '';
      setInstantNotice({
        ok: true,
        text: `Paper buy · ${lots}L (${qty} qty) ${row.strike} ${optionType} @ ₹${price.toFixed(2)} (${oneClickSettings.product} ${oneClickSettings.orderType}${slTag}${tgtTag})`,
      });
      window.setTimeout(() => setInstantNotice(null), 4_500);
    } catch (error) {
      setInstantNotice({ ok: false, text: error instanceof Error ? error.message : 'Paper buy could not be saved.' });
      window.setTimeout(() => setInstantNotice(null), 4_000);
    }
  };

  const handleChainBuy = (strike: number, optionType: 'CE' | 'PE') => {
    if (chainBuyMode === 'instant') {
      instantPaperBuy(strike, optionType);
    } else {
      openOrderTicket(strike, optionType, 'BUY');
    }
  };

  // Chart refs
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const tvContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const snipperPriceLineRef = useRef<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']> | null>(null);
  const squarePriceLinesRef = useRef<Array<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>>>([]);

  const overlayStateRef = useRef({
    candles: activeCandles,
    dailyLevels: activeDailyLevels,
    sessionReferences,
    showSessionReferences,
    fiveDayProfile,
    showFiveDayProfile,
    volumeEstimated,
    highlightedDayKey,
    volumeProfile,
    orderBlocks,
    fairValueGaps,
    overlays,
    mode: selectedInstrument.mode,
    focusedSignal,
    focusedTrade,
    showMsr,
    supportStrike,
    resistanceStrike,
    maxPain: chain.maxPain,
    drawings,
    selectedDrawingId,
    draftStart,
    draftCursor,
    curvePoints,
    activeTool,
    fundflowLines,
    showSnipperLevels,
    syncedCrosshair,
    showFrvp,
    frvpRange,
    frvpAnchorStart,
    frvpHover,
    plainMode,
  });

  useEffect(() => {
    overlayStateRef.current = {
      candles: activeCandles,
      dailyLevels: activeDailyLevels,
      sessionReferences,
      showSessionReferences,
      fiveDayProfile,
      showFiveDayProfile,
      volumeEstimated,
      highlightedDayKey,
      volumeProfile,
      orderBlocks,
      fairValueGaps,
      overlays,
      mode: selectedInstrument.mode,
      focusedSignal,
      focusedTrade,
      showMsr,
      supportStrike,
      resistanceStrike,
      maxPain: chain.maxPain,
      drawings,
      selectedDrawingId,
      draftStart,
      draftCursor,
      curvePoints,
      activeTool,
      fundflowLines,
      showSnipperLevels,
      syncedCrosshair,
      showFrvp,
      frvpRange,
      frvpAnchorStart,
      frvpHover,
      plainMode,
    };
  }, [
    activeCandles,
    activeDailyLevels,
    sessionReferences,
    showSessionReferences,
    fiveDayProfile,
    showFiveDayProfile,
    volumeEstimated,
    highlightedDayKey,
    volumeProfile,
    orderBlocks,
    fairValueGaps,
    overlays,
    selectedInstrument.mode,
    focusedSignal,
    focusedTrade,
    showMsr,
    supportStrike,
    resistanceStrike,
    chain.maxPain,
    drawings,
    selectedDrawingId,
    draftStart,
    draftCursor,
    curvePoints,
    activeTool,
    fundflowLines,
    showSnipperLevels,
    syncedCrosshair,
    showFrvp,
    frvpRange,
    frvpAnchorStart,
    frvpHover,
    plainMode,
  ]);

  const timeToX = (chart: IChartApi, t: number): number | null => {
    const shifted = (t + IST_OFFSET_SEC) as UTCTimestamp;
    const direct = chart.timeScale().timeToCoordinate(shifted);
    if (direct !== null) return direct;
    // Fallback to nearest bar logical index
    const bars = overlayStateRef.current.candles;
    if (bars.length === 0) return null;
    let nearest = 0;
    let best = Infinity;
    for (let i = 0; i < bars.length; i++) {
      const d = Math.abs(bars[i].time - t);
      if (d < best) {
        best = d;
        nearest = i;
      }
    }
    return chart.timeScale().logicalToCoordinate(nearest as never);
  };

  const drawOverlays = () => {
    const canvas = overlayCanvasRef.current;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const container = chartContainerRef.current;
    if (!canvas || !chart || !series || !container) return;

    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const st = overlayStateRef.current;
    if (st.candles.length === 0 || st.plainMode) return;

    const plotWidth = Math.max(0, width - (chart.priceScale('right').width() || 62));
    const plotHeight = Math.max(0, height - 26);
    const timeScale = chart.timeScale();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotWidth, plotHeight);
    ctx.clip();

    // Helper: draw crisp rounded padded label pill (clean solid look, zero harsh edges)
    const drawPill = (
      text: string,
      x: number,
      baselineY: number,
      bg: string,
      textColor: string,
      borderColor?: string,
      paddingX = 7
    ) => {
      const tw = ctx.measureText(text).width;
      const padX = paddingX;
      const boxH = 17;
      const boxW = tw + padX * 2;
      const rx = Math.max(4, Math.min(plotWidth - boxW - 4, x));
      const ry = Math.max(4, Math.min(plotHeight - boxH - 4, baselineY - boxH + 4));
      const r = 4;
      ctx.beginPath();
      ctx.moveTo(rx + r, ry);
      ctx.lineTo(rx + boxW - r, ry);
      ctx.quadraticCurveTo(rx + boxW, ry, rx + boxW, ry + r);
      ctx.lineTo(rx + boxW, ry + boxH - r);
      ctx.quadraticCurveTo(rx + boxW, ry + boxH, rx + boxW - r, ry + boxH);
      ctx.lineTo(rx + r, ry + boxH);
      ctx.quadraticCurveTo(rx, ry + boxH, rx, ry + boxH - r);
      ctx.lineTo(rx, ry + r);
      ctx.quadraticCurveTo(rx, ry, rx + r, ry);
      ctx.closePath();
      ctx.fillStyle = bg;
      ctx.fill();
      if (borderColor) {
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
      ctx.fillStyle = textColor;
      ctx.fillText(text, rx + padX, ry + 12);
    };

    // Track used pill Y coordinates to keep every right-side label cleanly separated
    const usedRightYs: number[] = [];
    const reserveRightY = (rawY: number) => {
      const minY = 20;
      const maxY = Math.max(minY, plotHeight - 6);
      const base = Math.max(minY, Math.min(maxY, rawY));
      const minGap = 18;
      const isFree = (candidate: number) =>
        candidate >= minY &&
        candidate <= maxY &&
        usedRightYs.every((prev) => Math.abs(prev - candidate) >= minGap);

      let chosen = base;
      if (!isFree(base)) {
        let found = false;
        for (let step = 1; step <= 18; step++) {
          const offset = step * minGap;
          const up = base - offset;
          const down = base + offset;
          const preferDown = base < plotHeight / 2;
          const first = preferDown ? down : up;
          const second = preferDown ? up : down;
          if (isFree(first)) {
            chosen = first;
            found = true;
            break;
          }
          if (isFree(second)) {
            chosen = second;
            found = true;
            break;
          }
        }
        if (!found) {
          chosen = Math.max(minY, Math.min(maxY, base));
        }
      }
      usedRightYs.push(chosen);
      return chosen;
    };

    // Fair Value Gaps (FVG) — Subtle translucent imbalance zones
    if (st.overlays.fvg && st.fairValueGaps.length > 0) {
      const visibleFvgs = st.fairValueGaps.filter((g) => !g.filled).slice(-10);
      for (const fvg of visibleFvgs) {
        const yTop = series.priceToCoordinate(fvg.top);
        const yBot = series.priceToCoordinate(fvg.bottom);
        const xStart = timeScale.logicalToCoordinate(fvg.startIndex as never);
        if (yTop === null || yBot === null) continue;
        const left = Math.max(0, xStart ?? 0);
        const widthBox = plotWidth - left;
        if (widthBox <= 6) continue;
        const topPx = Math.min(yTop, yBot);
        const hPx = Math.max(3, Math.abs(yBot - yTop));
        const isBull = fvg.type === 'bullish';
        ctx.fillStyle = isBull ? 'rgba(0, 179, 134, 0.08)' : 'rgba(235, 91, 60, 0.08)';
        ctx.fillRect(left, topPx, widthBox, hPx);
        ctx.strokeStyle = isBull ? 'rgba(0, 179, 134, 0.36)' : 'rgba(235, 91, 60, 0.36)';
        ctx.lineWidth = 0.75;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(left, topPx, widthBox, hPx);
        ctx.setLineDash([]);
        if (hPx >= 11) {
          ctx.font = '600 9px "JetBrains Mono", monospace';
          ctx.fillStyle = isBull ? 'rgba(4, 120, 87, 0.85)' : 'rgba(185, 28, 28, 0.85)';
          ctx.fillText(isBull ? 'FVG+' : 'FVG-', left + 5, topPx + Math.min(11, hPx - 1));
        }
      }
    }

    // Order Blocks on Spot Chart (solid borders)
    if (st.mode === 'spot' && st.overlays.orderBlocks) {
      for (const ob of st.orderBlocks.slice(-14)) {
        const yTop = series.priceToCoordinate(ob.high);
        const yBot = series.priceToCoordinate(ob.low);
        const xStart = timeScale.logicalToCoordinate(ob.startIndex as never);
        const xEnd =
          ob.mitigated && ob.mitigatedIndex !== undefined
            ? timeScale.logicalToCoordinate(ob.mitigatedIndex as never)
            : plotWidth;
        if (yTop === null || yBot === null) continue;
        const left = Math.max(0, xStart ?? 0);
        const right = Math.min(plotWidth, xEnd ?? plotWidth);
        if (right <= left) continue;

        const isBull = ob.type === 'bullish';
        ctx.fillStyle = isBull ? 'rgba(0, 179, 134, 0.09)' : 'rgba(235, 91, 60, 0.09)';
        ctx.fillRect(left, Math.min(yTop, yBot), right - left, Math.max(3, Math.abs(yBot - yTop)));
        ctx.strokeStyle = isBull ? 'rgba(0, 179, 134, 0.5)' : 'rgba(235, 91, 60, 0.5)';
        ctx.lineWidth = ob.mitigated ? 0.75 : 1.05;
        ctx.setLineDash([]);
        ctx.strokeRect(left, Math.min(yTop, yBot), right - left, Math.max(3, Math.abs(yBot - yTop)));
      }
    }

    // M, S, R horizontal levels on Spot Chart (clean thin Groww lines, muted right tags)
    if (st.mode === 'spot' && st.showMsr) {
      const msrLevels = [
        { price: st.resistanceStrike, tag: `R · ${st.resistanceStrike.toLocaleString('en-IN')}`, color: '#C94126', bg: 'rgba(255,255,255,0.92)', border: 'rgba(201,65,38,0.28)' },
        { price: st.supportStrike, tag: `S · ${st.supportStrike.toLocaleString('en-IN')}`, color: '#008B68', bg: 'rgba(255,255,255,0.92)', border: 'rgba(0,139,104,0.28)' },
        { price: st.maxPain, tag: `MP · ${st.maxPain.toLocaleString('en-IN')}`, color: '#9A5B00', bg: 'rgba(255,255,255,0.92)', border: 'rgba(154,91,0,0.28)' },
      ];
      for (const lv of msrLevels) {
        const y = series.priceToCoordinate(lv.price);
        if (y === null || y < 8 || y > plotHeight - 6) continue;
        ctx.beginPath();
        ctx.strokeStyle = lv.color;
        ctx.globalAlpha = 0.38;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;

        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        const tw = ctx.measureText(lv.tag).width;
        drawPill(lv.tag, plotWidth - tw - 18, reserveRightY(y + 4), lv.bg, lv.color, lv.border);
      }
    }

    // Fixed five-session profile: aggregate POC plus 70% value-area high/low.
    if (st.mode === 'spot' && st.showFiveDayProfile && st.fiveDayProfile) {
      const profile = st.fiveDayProfile;
      if (!st.showFrvp && !st.overlays.volumeProfile) {
        const maxBarW = Math.min(110, plotWidth * 0.14);
        for (const bin of profile.bins) {
          const yHigh = series.priceToCoordinate(bin.priceHigh);
          const yLow = series.priceToCoordinate(bin.priceLow);
          if (yHigh === null || yLow === null) continue;
          const barWidth = (bin.volume / profile.maxBinVolume) * maxBarW;
          const top = Math.min(yHigh, yLow) + 0.5;
          const barHeight = Math.max(2, Math.abs(yLow - yHigh) - 1);
          ctx.fillStyle = bin.isPoc
            ? 'rgba(67, 56, 202, 0.68)'
            : bin.isValueArea
            ? 'rgba(15, 118, 110, 0.24)'
            : 'rgba(100, 116, 139, 0.12)';
          ctx.fillRect(plotWidth - barWidth - 3, top, barWidth, barHeight);
        }
      }

      const volumeSuffix = st.volumeEstimated ? ' EST' : '';
      const fiveDayLines = [
        { price: profile.poc, label: `5D POC${volumeSuffix} ${profile.poc.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`, color: '#F97316', bg: 'rgba(255, 247, 237, 0.97)', border: 'rgba(249, 115, 22, 0.9)', width: 2, dash: [] as number[] },
        { price: profile.vah, label: `5D VAH${volumeSuffix} ${profile.vah.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`, color: '#0F766E', bg: 'rgba(240, 253, 250, 0.97)', border: 'rgba(94, 234, 212, 0.9)', width: 1.4, dash: [] },
        { price: profile.val, label: `5D VAL${volumeSuffix} ${profile.val.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`, color: '#D97706', bg: 'rgba(255, 247, 237, 0.97)', border: 'rgba(253, 186, 116, 0.9)', width: 1.4, dash: [] },
      ];
      for (const level of fiveDayLines) {
        const y = series.priceToCoordinate(level.price);
        if (y === null || y < 8 || y > plotHeight - 6) continue;
        ctx.beginPath();
        ctx.strokeStyle = level.color;
        ctx.globalAlpha = level.width > 1.5 ? 0.94 : 0.78;
        ctx.lineWidth = level.width;
        ctx.setLineDash(level.dash);
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.font = '700 9px "JetBrains Mono", monospace';
        const labelWidth = ctx.measureText(level.label).width;
        drawPill(level.label, plotWidth - labelWidth - 12, reserveRightY(y + 4), level.bg, level.color, level.border, 3);
      }
    }

    // Fixed Range Volume Profile (FRVP) with Buy/Sell split + solid POC/VAH/VAL lines
    // Keep the fixed five-session profile as the single active volume profile
    // unless the user explicitly switches to FRVP.
    if (!st.showFiveDayProfile && (st.showFrvp || st.overlays.volumeProfile) && st.candles.length > 5) {
      const visRng = timeScale.getVisibleLogicalRange();
      const startIdx = st.frvpRange
        ? st.frvpRange.from
        : Math.max(0, Math.floor(visRng?.from ?? Math.max(0, st.candles.length - 100)));
      const endIdx = st.frvpRange
        ? st.frvpRange.to
        : Math.min(st.candles.length - 1, Math.ceil(visRng?.to ?? st.candles.length - 1));
      const frvp = computeRangeVolumeProfile(st.candles, startIdx, endIdx, 30, 70);
      if (frvp && frvp.maxBinVolume > 0) {
        const xFromRaw = timeScale.logicalToCoordinate(frvp.startIndex as never);
        const xToRaw = timeScale.logicalToCoordinate(frvp.endIndex as never);
        const xLeft = st.frvpRange ? Math.max(0, Math.min(plotWidth, Math.min(xFromRaw ?? 0, xToRaw ?? plotWidth))) : plotWidth - Math.min(160, plotWidth * 0.16);
        const xRight = st.frvpRange ? Math.max(xLeft + 10, Math.min(plotWidth, Math.max(xFromRaw ?? 0, xToRaw ?? plotWidth))) : plotWidth;
        const maxBarW = st.frvpRange
          ? Math.max(40, Math.min(160, (xRight - xLeft) * 0.72))
          : Math.min(148, plotWidth * 0.16);

        if (st.frvpRange) {
          ctx.fillStyle = 'rgba(79, 70, 229, 0.045)';
          ctx.fillRect(xLeft, 0, xRight - xLeft, plotHeight);
          ctx.strokeStyle = 'rgba(79, 70, 229, 0.55)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(xLeft, 0);
          ctx.lineTo(xLeft, plotHeight);
          ctx.moveTo(xRight, 0);
          ctx.lineTo(xRight, plotHeight);
          ctx.stroke();
        }

        for (const bin of frvp.bins) {
          const yH = series.priceToCoordinate(bin.priceHigh);
          const yL = series.priceToCoordinate(bin.priceLow);
          if (yH === null || yL === null) continue;
          const totalW = (bin.volume / frvp.maxBinVolume) * maxBarW;
          const buyFrac = bin.volume > 0 ? bin.buyVolume / bin.volume : 0.5;
          const buyW = totalW * buyFrac;
          const sellW = totalW - buyW;
          const top = Math.min(yH, yL) + 0.5;
          const h = Math.max(2, Math.abs(yL - yH) - 1);
          const baseRight = st.frvpRange ? xLeft + totalW : plotWidth;

          if (bin.isPoc) {
            ctx.fillStyle = 'rgba(79, 70, 229, 0.58)';
            ctx.fillRect(baseRight - totalW, top, totalW, h);
          } else {
            const alpha = bin.isValueArea ? 0.34 : 0.14;
            ctx.fillStyle = `rgba(0, 179, 134, ${alpha})`;
            ctx.fillRect(baseRight - totalW, top, buyW, h);
            ctx.fillStyle = `rgba(235, 91, 60, ${alpha})`;
            ctx.fillRect(baseRight - sellW, top, sellW, h);
          }
        }

        const vpLines = [
          { price: frvp.poc, label: `POC ${frvp.poc.toFixed(1)}`, color: '#F97316', bg: '#FFF7ED', border: '#FDBA74', width: 1.7 },
          { price: frvp.vah, label: `VAH ${frvp.vah.toFixed(1)}`, color: '#047857', bg: '#D1FAE5', border: '#6EE7B7', width: 1.15 },
          { price: frvp.val, label: `VAL ${frvp.val.toFixed(1)}`, color: '#B91C1C', bg: '#FEE2E2', border: '#FCA5A5', width: 1.15 },
        ];
        for (const vl of vpLines) {
          const vy = series.priceToCoordinate(vl.price);
          if (vy === null || vy < 8 || vy > plotHeight - 6) continue;
          ctx.beginPath();
          ctx.strokeStyle = vl.color;
          ctx.globalAlpha = vl.width > 1.4 ? 0.92 : 0.65;
          ctx.lineWidth = vl.width;
          ctx.setLineDash([]);
          ctx.moveTo(st.frvpRange ? xLeft : 0, vy);
          ctx.lineTo(plotWidth, vy);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.font = '600 10px "JetBrains Mono", monospace';
          const tw = ctx.measureText(vl.label).width;
          drawPill(vl.label, plotWidth - tw - 22, reserveRightY(vy + 4), vl.bg, vl.color, vl.border);
        }
      }
    }

    // SNIPPER / Fundflow Levels (H2, H1, SNIPPER Pivot/FF, L2, L1)
    if (st.mode === 'spot' && st.showSnipperLevels && st.fundflowLines.length > 0) {
      for (const level of st.fundflowLines) {
        const y = series.priceToCoordinate(level.price);
        if (y === null || y < 8 || y > plotHeight - 6) continue;
        const isCenter = level.label.includes('SNIPPER');
        ctx.beginPath();
        ctx.strokeStyle = level.color;
        ctx.globalAlpha = isCenter ? 0.95 : 0.88;
        ctx.lineWidth = isCenter ? 2 : Math.max(1.5, level.width ?? 1.5);
        ctx.setLineDash([]);
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;

        const tag = `${level.label} ${level.price.toLocaleString('en-IN', { maximumFractionDigits: 1 })}`;
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tag).width;
        const pillBg = isCenter
          ? 'rgba(238, 242, 255, 0.97)'
          : level.color === '#0F766E'
          ? 'rgba(240, 253, 250, 0.97)'
          : 'rgba(255, 247, 237, 0.97)';
        drawPill(
          tag,
          plotWidth - tw - 18,
          reserveRightY(y + 4),
          pillBg,
          level.color,
          `rgba(${level.rgb}, 0.55)`
        );
      }
    }

    // Two-session reversal map: observed High/Low plus session POC, VAH, VAL
    // and the persisted SNIPPER level when one exists for that session.
    if (st.showSessionReferences && st.sessionReferences.length > 0) {
      const referenceLines = st.sessionReferences.flatMap((session) => [
        { price: session.high, label: `${session.shortLabel} HIGH`, color: '#047857', bg: 'rgba(236, 253, 245, 0.97)', dash: [], width: session.rank === 1 ? 1.5 : 1 },
        { price: session.low, label: `${session.shortLabel} LOW`, color: '#B91C1C', bg: 'rgba(254, 242, 242, 0.97)', dash: [], width: session.rank === 1 ? 1.5 : 1 },
        ...(session.sniper !== null ? [{ price: session.sniper, label: `${session.shortLabel} SNIPPER`, color: '#4338CA', bg: 'rgba(238, 242, 255, 0.97)', dash: [], width: 2 }] : []),
        ...(session.poc !== null ? [{ price: session.poc, label: `${session.shortLabel} POC`, color: '#F97316', bg: 'rgba(255, 247, 237, 0.97)', dash: [], width: 1.8 }] : []),
        ...(session.vah !== null ? [{ price: session.vah, label: `${session.shortLabel} VAH`, color: '#0F766E', bg: 'rgba(240, 253, 250, 0.97)', dash: [], width: 1.2 }] : []),
        ...(session.val !== null ? [{ price: session.val, label: `${session.shortLabel} VAL`, color: '#D97706', bg: 'rgba(255, 247, 237, 0.97)', dash: [], width: 1.2 }] : []),
      ]);
      for (const level of referenceLines) {
        const y = series.priceToCoordinate(level.price);
        if (y === null || y < 8 || y > plotHeight - 6) continue;
        ctx.beginPath();
        ctx.strokeStyle = level.color;
        ctx.globalAlpha = level.width >= 1.8 ? 0.9 : 0.7;
        ctx.lineWidth = level.width;
        ctx.setLineDash(level.dash);
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        const text = `${level.label} ${level.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
        ctx.font = '700 9px "JetBrains Mono", monospace';
        const textWidth = ctx.measureText(text).width;
        drawPill(text, plotWidth - textWidth - 12, reserveRightY(y + 4), level.bg, level.color, `${level.color}55`, 4);
      }
    }

    // Dated High & Low Lines — Clean Groww style (Today + Prev Day by default, or focused day)
    if (st.overlays.dailyLevels && st.dailyLevels.length > 0 && (!st.showSessionReferences || st.highlightedDayKey)) {
      const ordered = [...st.dailyLevels]
        .filter((d) => (st.highlightedDayKey ? d.dateKey === st.highlightedDayKey : d.rank <= 1))
        .sort((a, b) => a.rank - b.rank);
      for (const day of ordered) {
        const isHl = st.highlightedDayKey !== null && st.highlightedDayKey === day.dateKey;
        const alpha = isHl ? 0.95 : day.rank === 1 ? 0.78 : 0.52;

        const drawLevel = (price: number, kind: 'High' | 'Low', rgb: string, hex: string) => {
          const y = series.priceToCoordinate(price);
          if (y === null || y < 8 || y > plotHeight - 6) return;
          const xStart = Math.max(0, timeScale.logicalToCoordinate(day.startIndex as never) ?? 0);

          ctx.beginPath();
          ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
          ctx.lineWidth = isHl ? 1.75 : day.rank === 1 ? 1.25 : 0.95;
          ctx.setLineDash([]);
          ctx.moveTo(xStart, y);
          ctx.lineTo(plotWidth, y);
          ctx.stroke();
          ctx.setLineDash([]);

          const fmtPrice =
            st.mode === 'option'
              ? `₹${price.toFixed(1)}`
              : price.toLocaleString('en-IN', { maximumFractionDigits: 0 });
          const text = `${day.shortLabel} ${kind} · ${fmtPrice}`;
          ctx.font = '500 9.5px "JetBrains Mono", monospace';
          const tw = ctx.measureText(text).width;
          drawPill(
            text,
            plotWidth - tw - 18,
            reserveRightY(y + 4),
            'rgba(255,255,255,0.95)',
            hex,
            `rgba(${rgb}, ${isHl ? 0.55 : 0.28})`
          );
        };

        drawLevel(day.high, 'High', '4, 120, 87', '#047857');
        drawLevel(day.low, 'Low', '185, 28, 28', '#B91C1C');
      }
    }

    // Inspected Signal / Trade Bracket on Spot
    if (st.mode === 'spot' && st.overlays.tradeBrackets && (st.focusedTrade || st.focusedSignal)) {
      const box = st.focusedTrade
        ? {
            s: st.focusedTrade.entryIndex,
            e: st.focusedTrade.exitIndex,
            entry: st.focusedTrade.entryPrice,
            sl: st.focusedTrade.stopLoss,
            tp: st.focusedTrade.takeProfit,
          }
        : {
            s: st.focusedSignal!.barIndex,
            e: Math.min(st.candles.length - 1, st.focusedSignal!.barIndex + 18),
            entry: st.focusedSignal!.entryPrice,
            sl: st.focusedSignal!.stopLoss,
            tp: st.focusedSignal!.takeProfit,
          };

      const yE = series.priceToCoordinate(box.entry);
      const yS = series.priceToCoordinate(box.sl);
      const yT = series.priceToCoordinate(box.tp);
      const x1 = Math.max(0, timeScale.logicalToCoordinate(box.s as never) ?? 0);
      const x2 = Math.min(plotWidth, Math.max(x1 + 56, timeScale.logicalToCoordinate(box.e as never) ?? plotWidth));
      if (yE !== null && yS !== null && yT !== null) {
        ctx.fillStyle = 'rgba(0, 208, 156, 0.14)';
        ctx.fillRect(x1, Math.min(yE, yT), x2 - x1, Math.abs(yT - yE));
        ctx.fillStyle = 'rgba(235, 91, 60, 0.13)';
        ctx.fillRect(x1, Math.min(yE, yS), x2 - x1, Math.abs(yS - yE));
      }
    }

    // Render User Manual Drawings (Trendlines, Horizontal Lines, Rectangles, Measure, Multi-Point Curves)
    const drawHandle = (hx: number, hy: number, color: string) => {
      ctx.beginPath();
      ctx.arc(hx, hy, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.stroke();
    };

    const drawTextTag = (text: string, tx: number, ty: number, color: string) => {
      if (!text.trim()) return;
      ctx.font = '600 10.5px "Inter", system-ui, sans-serif';
      const tw = ctx.measureText(text).width;
      const bx = Math.max(4, Math.min(plotWidth - tw - 16, tx));
      const by = Math.max(14, Math.min(plotHeight - 10, ty));
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.strokeStyle = hexToRgba(color, 0.55);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by - 13, tw + 12, 18, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(text, bx + 6, by);
    };

    const renderDrawing = (d: ManualDrawing, isDraft = false) => {
      const isSelected = !isDraft && d.id === st.selectedDrawingId;
      const lw = isDraft ? 1.5 : d.lineWidth ?? 1.8;
      const dashed = d.lineStyle === 'dashed';

      if (d.tool === 'curve') {
        const pts = d.points && d.points.length > 0 ? d.points : [d.p1];
        const coords = pts
          .map((pt) => {
            const cx = timeToX(chart, pt.time);
            const cy = series.priceToCoordinate(pt.price);
            return cx !== null && cy !== null ? { x: Number(cx), y: Number(cy) } : null;
          })
          .filter((p): p is { x: number; y: number } => p !== null);
        if (coords.length === 0) return;

        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isSelected ? lw + 0.8 : lw;
        ctx.setLineDash(dashed ? [6, 4] : []);
        ctx.moveTo(coords[0].x, coords[0].y);
        if (coords.length === 2) {
          ctx.lineTo(coords[1].x, coords[1].y);
        } else if (coords.length >= 3) {
          for (let i = 1; i < coords.length - 1; i++) {
            const xc = (coords[i].x + coords[i + 1].x) / 2;
            const yc = (coords[i].y + coords[i + 1].y) / 2;
            ctx.quadraticCurveTo(coords[i].x, coords[i].y, xc, yc);
          }
          const last = coords[coords.length - 1];
          const prev = coords[coords.length - 2];
          ctx.quadraticCurveTo(prev.x, prev.y, last.x, last.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        if (isDraft || isSelected) {
          coords.forEach((pt, idx) => {
            drawHandle(pt.x, pt.y, d.color);
            if (isDraft) {
              ctx.font = '700 9px "JetBrains Mono", monospace';
              ctx.fillStyle = d.color;
              ctx.fillText(String(idx + 1), pt.x + 7, pt.y - 6);
            }
          });
        }
        if (d.label) {
          const mid = coords[Math.floor(coords.length / 2)];
          drawTextTag(d.label, mid.x + 8, mid.y - 10, d.color);
        }
        ctx.restore();
        return;
      }

      const y1 = series.priceToCoordinate(d.p1.price);
      if (y1 === null) return;

      if (d.tool === 'hline') {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isSelected ? lw + 0.8 : lw;
        ctx.setLineDash(dashed ? [6, 4] : []);
        ctx.moveTo(0, y1);
        ctx.lineTo(plotWidth, y1);
        ctx.stroke();
        ctx.setLineDash([]);

        const tag = d.label ? `${d.label} · ${d.p1.price.toFixed(2)}` : d.p1.price.toFixed(2);
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tag).width;
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.roundRect(plotWidth - tw - 12, y1 - 9, tw + 12, 18, 3);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(tag, plotWidth - tw - 6, y1 + 3.5);

        if (isSelected) {
          drawHandle(Math.min(plotWidth - 80, Math.max(40, plotWidth * 0.25)), y1, d.color);
          drawHandle(Math.min(plotWidth - 80, Math.max(40, plotWidth * 0.65)), y1, d.color);
        }
        ctx.restore();
        return;
      }

      if (!d.p2) return;
      const x1 = timeToX(chart, d.p1.time);
      const x2 = timeToX(chart, d.p2.time);
      const y2 = series.priceToCoordinate(d.p2.price);
      if (x1 === null || x2 === null || y2 === null) return;

      ctx.save();
      if (d.tool === 'trendline') {
        ctx.beginPath();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isSelected ? lw + 0.8 : lw;
        ctx.setLineDash(dashed ? [6, 4] : []);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);
        if (isSelected) {
          drawHandle(x1, y1, d.color);
          drawHandle(x2, y2, d.color);
        } else {
          ctx.fillStyle = d.color;
          ctx.beginPath();
          ctx.arc(x1, y1, 3, 0, Math.PI * 2);
          ctx.arc(x2, y2, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        if (d.label) {
          drawTextTag(d.label, (x1 + x2) / 2 - 20, (y1 + y2) / 2 - 10, d.color);
        }
      } else if (d.tool === 'rect') {
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(4, Math.abs(x2 - x1));
        const rh = Math.max(4, Math.abs(y2 - y1));
        ctx.fillStyle = hexToRgba(d.color, isSelected ? 0.2 : 0.14);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isSelected ? lw + 0.5 : lw;
        ctx.setLineDash(dashed ? [6, 4] : []);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.setLineDash([]);
        if (isSelected) {
          drawHandle(x1, y1, d.color);
          drawHandle(x2, y2, d.color);
        }
        if (d.label) {
          drawTextTag(d.label, rx + 6, ry + 16, d.color);
        }
      } else if (d.tool === 'measure') {
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(4, Math.abs(x2 - x1));
        const rh = Math.max(4, Math.abs(y2 - y1));
        const diff = d.p2.price - d.p1.price;
        const pct = d.p1.price > 0 ? (diff / d.p1.price) * 100 : 0;
        const up = diff >= 0;
        const mColor = up ? '#00B386' : '#EB5B3C';
        ctx.fillStyle = up ? 'rgba(0, 179, 134, 0.13)' : 'rgba(235, 91, 60, 0.13)';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = mColor;
        ctx.lineWidth = isSelected ? 1.8 : 1.25;
        ctx.strokeRect(rx, ry, rw, rh);

        const label = `${d.label ? `${d.label} · ` : ''}${up ? '+' : ''}${diff.toFixed(2)} (${up ? '+' : ''}${pct.toFixed(2)}%)`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width;
        const lx = rx + rw / 2 - tw / 2;
        const ly = ry + rh / 2 + 4;
        ctx.fillStyle = up ? '#008B68' : '#C94126';
        ctx.fillRect(lx - 5, ly - 11, tw + 10, 15);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(label, lx, ly);
        if (isSelected) {
          drawHandle(x1, y1, mColor);
          drawHandle(x2, y2, mColor);
        }
      }
      ctx.restore();
    };

    for (const d of st.drawings) {
      renderDrawing(d, false);
    }
    if (st.activeTool === 'curve' && st.curvePoints.length > 0) {
      const previewPts = st.draftCursor ? [...st.curvePoints, st.draftCursor] : st.curvePoints;
      renderDrawing(
        {
          id: 'draft-curve',
          tool: 'curve',
          p1: previewPts[0],
          points: previewPts,
          color: DRAWING_TOOL_COLORS[st.activeTool],
          lineWidth: 2,
          lineStyle: 'solid',
        },
        true
      );
    } else if (st.draftStart && st.draftCursor && st.activeTool !== 'cursor' && st.activeTool !== 'hline') {
      renderDrawing(
        {
          id: 'draft',
          tool: st.activeTool,
          p1: st.draftStart,
          p2: st.draftCursor,
          color: DRAWING_TOOL_COLORS[st.activeTool],
        },
        true
      );
    }

    // Drawing guide: keep the chart price and the current spot/premium visible
    // while the user is placing a line, zone, path or measurement.
    if (st.activeTool !== 'cursor' && st.draftCursor) {
      const guideY = series.priceToCoordinate(st.draftCursor.price);
      if (guideY !== null && guideY >= 0 && guideY <= plotHeight) {
        const guideColor = DRAWING_TOOL_COLORS[st.activeTool];
        ctx.strokeStyle = `${guideColor}99`;
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(0, guideY);
        ctx.lineTo(plotWidth, guideY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = '700 9px "JetBrains Mono", monospace';
        const cursorLabel = `PRICE ${formatPrice(st.draftCursor.price)}`;
        const currentPrice = st.candles.at(-1)?.close;
        const marketLabel = `${st.mode === 'spot' ? 'SPOT' : 'PREMIUM'} ${currentPrice ? formatPrice(currentPrice) : '—'}`;
        const cursorWidth = ctx.measureText(cursorLabel).width;
        drawPill(cursorLabel, plotWidth - cursorWidth - 18, reserveRightY(guideY + 4), '#FFF7ED', '#C2410C', '#FDBA74');
        const marketWidth = ctx.measureText(marketLabel).width;
        drawPill(marketLabel, plotWidth - marketWidth - 18, 25, '#EFF6FF', '#1D4ED8', '#93C5FD');

        ctx.font = '600 9px "JetBrains Mono", monospace';
        const timeLabel = `${DRAWING_TOOL_LABELS[st.activeTool]} · ${formatIstDateTime(st.draftCursor.time)}`;
        drawPill(timeLabel, 8, 25, '#F8FAFC', guideColor, `${guideColor}55`);
      }
    }

    // Live FRVP anchor picking guide line & shaded preview band
    if (st.frvpHover) {
      const hx = st.frvpHover.x;
      if (st.frvpAnchorStart !== null) {
        const ax = timeScale.logicalToCoordinate(st.frvpAnchorStart as never);
        if (ax !== null) {
          const rx = Math.min(ax, hx);
          const rw = Math.max(2, Math.abs(hx - ax));
          ctx.fillStyle = 'rgba(79, 70, 229, 0.09)';
          ctx.fillRect(rx, 0, rw, plotHeight);
          ctx.strokeStyle = '#4F46E5';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(ax, 0);
          ctx.lineTo(ax, plotHeight);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = '#4338CA';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, 0);
      ctx.lineTo(hx, plotHeight);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Mirrored crosshair from split opposite chart pane (P2 / P3 / P4)
    if (st.syncedCrosshair && st.syncedCrosshair.source !== 'main' && st.candles.length > 0) {
      const targetTs = st.syncedCrosshair.time;
      let nearestIdx = -1;
      let bestDiff = Infinity;
      for (let i = 0; i < st.candles.length; i++) {
        const diff = Math.abs(st.candles[i].time - targetTs);
        if (diff < bestDiff) {
          bestDiff = diff;
          nearestIdx = i;
        }
      }
      if (nearestIdx >= 0 && bestDiff <= 7200) {
        const matched = st.candles[nearestIdx];
        const shifted = (matched.time + IST_OFFSET_SEC) as UTCTimestamp;
        const sx =
          timeScale.timeToCoordinate(shifted) ??
          timeScale.logicalToCoordinate(nearestIdx as never);
        if (sx !== null && sx >= 0 && sx <= plotWidth) {
          ctx.strokeStyle = 'rgba(79, 70, 229, 0.72)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, plotHeight);
          ctx.stroke();

          const sy = series.priceToCoordinate(matched.close);
          if (sy !== null && sy >= 0 && sy <= plotHeight) {
            ctx.strokeStyle = 'rgba(79, 70, 229, 0.32)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, sy);
            ctx.lineTo(plotWidth, sy);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.fillStyle = '#4F46E5';
            ctx.beginPath();
            ctx.arc(sx, sy, 3.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 1.4;
            ctx.stroke();
          } else {
            ctx.setLineDash([]);
          }

          const badge = formatIstDateTime(matched.time);
          ctx.font = '600 9.5px "JetBrains Mono", monospace';
          const btw = ctx.measureText(badge).width;
          const bx = Math.max(4, Math.min(plotWidth - btw - 14, sx - (btw + 12) / 2));
          const by = Math.max(20, plotHeight - 6);
          ctx.fillStyle = '#312E81';
          ctx.beginPath();
          ctx.roundRect(bx, by - 14, btw + 12, 16, 4);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(badge, bx + 6, by - 3);
        }
      }
    }

    ctx.restore();
  };

  // Mount crisp Groww white TradingView chart
  useEffect(() => {
    if (chartMode !== 'engine' || !chartContainerRef.current) return;
    const container = chartContainerRef.current;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#44475B',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#F6F7F9' },
        horzLines: { color: '#F6F7F9' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#B4B9C5', labelBackgroundColor: '#1E2233' },
        horzLine: { color: '#B4B9C5', labelBackgroundColor: '#1E2233' },
      },
      rightPriceScale: {
        borderColor: '#ECEDF0',
        scaleMargins: { top: 0.12, bottom: 0.14 },
        autoScale: true,
      },
      timeScale: {
        borderColor: '#ECEDF0',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 10,
        barSpacing: 7.5,
        minBarSpacing: 1.5,
        fixLeftEdge: false,
        fixRightEdge: false,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
      kineticScroll: {
        mouse: true,
        touch: true,
      },
    });

    const removeChartZoom = installChartZoom(container, chart);
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00B386',
      downColor: '#EB5B3C',
      borderVisible: false,
      wickUpColor: '#00B386',
      wickDownColor: '#EB5B3C',
      priceFormat: { type: 'price', precision: 2, minMove: 0.05 },
      autoscaleInfoProvider: (base: () => import('lightweight-charts').AutoscaleInfo | null) => {
        const info = base();
        const st = overlayStateRef.current;
        if (!info?.priceRange || !st.overlays.dailyLevels) return info;
        const prices = levelsInsidePriceDomain(
          st.dailyLevels.flatMap(d => [d.high, d.low]),
          candlePriceBounds(st.candles)
        );
        if (prices.length) {
          info.priceRange.minValue = Math.min(info.priceRange.minValue, ...prices);
          info.priceRange.maxValue = Math.max(info.priceRange.maxValue, ...prices);
        }
        return info;
      },
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });

    const ema20Series = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ema50Series = chart.addSeries(LineSeries, {
      color: '#5367F5',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const vwapSeries = chart.addSeries(LineSeries, {
      color: '#7C3AED',
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;
    ema20SeriesRef.current = ema20Series;
    ema50SeriesRef.current = ema50Series;
    vwapSeriesRef.current = vwapSeries;
    markersPluginRef.current = markersPlugin;

    let rangeRaf = 0;
    const handleRange = () => {
      if (rangeRaf) cancelAnimationFrame(rangeRaf);
      rangeRaf = requestAnimationFrame(() => {
        drawOverlays();
      });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRange);
    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoveredCandle((prev) => (prev === null ? prev : null));
        setSyncedCrosshair((prev) => (prev?.source === 'main' ? null : prev));
        return;
      }
      const ts = Number(param.time) - IST_OFFSET_SEC;
      if (!Number.isFinite(ts)) return;
      const found = overlayStateRef.current.candles.find((c) => Math.abs(c.time - ts) < 5) ?? null;
      const syncTime = found ? found.time : ts;
      setHoveredCandle((prev) => (prev?.time === found?.time ? prev : found));
      setSyncedCrosshair((prev) =>
        prev && prev.source === 'main' && prev.time === syncTime ? prev : { time: syncTime, source: 'main' }
      );
    });

    const handleMouseLeave = () => {
      setHoveredCandle((prev) => (prev === null ? prev : null));
      setSyncedCrosshair((prev) => (prev?.source === 'main' ? null : prev));
    };
    container.addEventListener('mouseleave', handleMouseLeave);

    // TradingView-style 2D click-and-drag panning + interactive drawing selection & dragging
    let panState: {
      pointerId: number;
      startY: number;
      startFrom: number;
      startTo: number;
      height: number;
      unlocked: boolean;
      moved: boolean;
    } | null = null;

    let drawDrag: {
      pointerId: number;
      drawingId: string;
      mode: 'p1' | 'p2' | 'curvePoint' | 'move';
      curveIndex?: number;
      startX: number;
      startY: number;
      startLogical: number;
      startPrice: number;
      snapshot: ManualDrawing;
    } | null = null;

    const coordToPoint = (px: number, py: number): ManualDrawingPoint | null => {
      const bars = overlayStateRef.current.candles;
      if (bars.length === 0) return null;
      const price = candleSeries.coordinateToPrice(py);
      if (price === null || !Number.isFinite(price)) return null;
      const logical = chart.timeScale().coordinateToLogical(px);
      let time = bars[bars.length - 1].time;
      if (logical !== null && Number.isFinite(logical)) {
        const idx = Math.max(0, Math.min(bars.length - 1, Math.round(logical)));
        time = bars[idx].time;
      }
      return { time, price: Number(price.toFixed(2)) };
    };

    const shiftPoint = (pt: ManualDrawingPoint, dLogical: number, dPrice: number): ManualDrawingPoint => {
      const bars = overlayStateRef.current.candles;
      let nextTime = pt.time;
      if (bars.length > 0 && dLogical !== 0) {
        let bestIdx = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < bars.length; i++) {
          const diff = Math.abs(bars[i].time - pt.time);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = i;
          }
        }
        const targetIdx = Math.max(0, Math.min(bars.length - 1, bestIdx + dLogical));
        nextTime = bars[targetIdx].time;
      }
      return { time: nextTime, price: Number((pt.price + dPrice).toFixed(2)) };
    };

    const hitTestDrawing = (
      px: number,
      py: number
    ): { drawing: ManualDrawing; mode: 'p1' | 'p2' | 'curvePoint' | 'move'; curveIndex?: number } | null => {
      const list = [...drawingsRef.current].reverse();
      // Pass 1: anchor handles
      for (const d of list) {
        if (d.tool === 'curve' && d.points) {
          for (let i = 0; i < d.points.length; i++) {
            const hx = timeToX(chart, d.points[i].time);
            const hy = candleSeries.priceToCoordinate(d.points[i].price);
            if (hx !== null && hy !== null && Math.hypot(px - hx, py - hy) <= 10) {
              return { drawing: d, mode: 'curvePoint', curveIndex: i };
            }
          }
          continue;
        }
        const y1 = candleSeries.priceToCoordinate(d.p1.price);
        if (d.tool === 'hline') {
          if (y1 !== null && Math.abs(py - y1) <= 8) return { drawing: d, mode: 'p1' };
          continue;
        }
        if (d.p2) {
          const x1 = timeToX(chart, d.p1.time);
          const x2 = timeToX(chart, d.p2.time);
          const y2 = candleSeries.priceToCoordinate(d.p2.price);
          if (x1 !== null && y1 !== null && Math.hypot(px - x1, py - y1) <= 10) return { drawing: d, mode: 'p1' };
          if (x2 !== null && y2 !== null && Math.hypot(px - x2, py - y2) <= 10) return { drawing: d, mode: 'p2' };
        }
      }
      // Pass 2: bodies
      for (const d of list) {
        if (d.tool === 'curve' && d.points && d.points.length >= 2) {
          for (let i = 0; i < d.points.length - 1; i++) {
            const x1 = timeToX(chart, d.points[i].time);
            const y1 = candleSeries.priceToCoordinate(d.points[i].price);
            const x2 = timeToX(chart, d.points[i + 1].time);
            const y2 = candleSeries.priceToCoordinate(d.points[i + 1].price);
            if (x1 !== null && y1 !== null && x2 !== null && y2 !== null && distToSegment(px, py, x1, y1, x2, y2) <= 9) {
              return { drawing: d, mode: 'move' };
            }
          }
          continue;
        }
        if (!d.p2) continue;
        const x1 = timeToX(chart, d.p1.time);
        const x2 = timeToX(chart, d.p2.time);
        const y1 = candleSeries.priceToCoordinate(d.p1.price);
        const y2 = candleSeries.priceToCoordinate(d.p2.price);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
        if (d.tool === 'trendline') {
          if (distToSegment(px, py, x1, y1, x2, y2) <= 8) return { drawing: d, mode: 'move' };
        } else if (d.tool === 'rect' || d.tool === 'measure') {
          const rx = Math.min(x1, x2);
          const ry = Math.min(y1, y2);
          if (px >= rx - 5 && px <= rx + Math.abs(x2 - x1) + 5 && py >= ry - 5 && py <= ry + Math.abs(y2 - y1) + 5) {
            return { drawing: d, mode: 'move' };
          }
        }
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (overlayStateRef.current.activeTool !== 'cursor' || frvpPickingRef.current) return;
      const rect = container.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const plotW = chart.timeScale().width();
      if (px > plotW) return;

      const hit = hitTestDrawing(px, py);
      if (hit) {
        e.stopPropagation();
        e.preventDefault();
        setSelectedDrawingId(hit.drawing.id);
        const startLogical = chart.timeScale().coordinateToLogical(px) ?? 0;
        const startPrice = candleSeries.coordinateToPrice(py) ?? hit.drawing.p1.price;
        drawDrag = {
          pointerId: e.pointerId,
          drawingId: hit.drawing.id,
          mode: hit.mode,
          curveIndex: hit.curveIndex,
          startX: px,
          startY: py,
          startLogical: Number.isFinite(startLogical) ? Number(startLogical) : 0,
          startPrice: Number.isFinite(startPrice) ? Number(startPrice) : hit.drawing.p1.price,
          snapshot: JSON.parse(JSON.stringify(hit.drawing)) as ManualDrawing,
        };
        return;
      }

      const vr = chart.priceScale('right').getVisibleRange();
      if (!vr || !Number.isFinite(vr.from) || !Number.isFinite(vr.to) || vr.to <= vr.from) return;
      panState = {
        pointerId: e.pointerId,
        startY: e.clientY,
        startFrom: vr.from,
        startTo: vr.to,
        height: Math.max(80, rect.height - 28),
        unlocked: false,
        moved: false,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (drawDrag && e.pointerId === drawDrag.pointerId) {
        const rect = container.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const snap = drawDrag.snapshot;
        let updated: ManualDrawing = snap;
        if (drawDrag.mode === 'p1') {
          const pt = coordToPoint(px, py);
          if (!pt) return;
          updated = { ...snap, p1: snap.tool === 'hline' ? { ...snap.p1, price: pt.price } : pt };
        } else if (drawDrag.mode === 'p2') {
          const pt = coordToPoint(px, py);
          if (!pt) return;
          updated = { ...snap, p2: pt };
        } else if (drawDrag.mode === 'curvePoint' && typeof drawDrag.curveIndex === 'number' && snap.points) {
          const pt = coordToPoint(px, py);
          if (!pt) return;
          const nextPts = snap.points.map((p, i) => (i === drawDrag!.curveIndex ? pt : p));
          updated = { ...snap, p1: nextPts[0], points: nextPts };
        } else if (drawDrag.mode === 'move') {
          const curLogical = chart.timeScale().coordinateToLogical(px);
          const curPrice = candleSeries.coordinateToPrice(py);
          if (curLogical === null || curPrice === null || !Number.isFinite(curPrice)) return;
          const dLogical = Math.round(Number(curLogical) - drawDrag.startLogical);
          const dPrice = Number(curPrice) - drawDrag.startPrice;
          if (snap.tool === 'curve' && snap.points) {
            const nextPts = snap.points.map((p) => shiftPoint(p, dLogical, dPrice));
            updated = { ...snap, p1: nextPts[0], points: nextPts };
          } else {
            updated = {
              ...snap,
              p1: shiftPoint(snap.p1, dLogical, dPrice),
              p2: snap.p2 ? shiftPoint(snap.p2, dLogical, dPrice) : undefined,
            };
          }
        }
        const nextList = drawingsRef.current.map((d) => (d.id === drawDrag!.drawingId ? updated : d));
        drawingsRef.current = nextList;
        setDrawings(nextList);
        return;
      }

      if (!panState || e.pointerId !== panState.pointerId) return;
      const dy = e.clientY - panState.startY;
      if (Math.abs(dy) >= 4) panState.moved = true;
      if (!panState.unlocked && Math.abs(dy) < 4) return;
      if (!panState.unlocked) {
        panState.unlocked = true;
        chart.priceScale('right').applyOptions({ autoScale: false });
        setAutoScale((prev) => (prev ? false : prev));
      }
      const span = panState.startTo - panState.startFrom;
      const deltaPrice = (dy / panState.height) * span;
      chart.priceScale('right').setVisibleRange({
        from: panState.startFrom + deltaPrice,
        to: panState.startTo + deltaPrice,
      });
      if (rangeRaf) cancelAnimationFrame(rangeRaf);
      rangeRaf = requestAnimationFrame(drawOverlays);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (drawDrag && e.pointerId === drawDrag.pointerId) {
        persistDrawings(drawingsRef.current);
        drawDrag = null;
        return;
      }
      if (panState && e.pointerId === panState.pointerId) {
        if (!panState.moved && selectedDrawingIdRef.current) {
          setSelectedDrawingId(null);
        }
        panState = null;
      }
    };

    container.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    let fittedOnce = container.clientWidth > 0 && container.clientHeight > 0;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: rect.width, height: rect.height });
        if (!fittedOnce) {
          fittedOnce = true;
          chart.timeScale().fitContent();
        }
        requestAnimationFrame(drawOverlays);
      }
    });
    ro.observe(container);

    return () => {
      if (rangeRaf) cancelAnimationFrame(rangeRaf);
      container.removeEventListener('mouseleave', handleMouseLeave);
      container.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRange);
      removeChartZoom();
      chart.remove();
    };
  }, [chartMode]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#111C2C' : '#FFFFFF' },
        textColor: isDark ? '#94A3B8' : '#334155',
      },
      grid: {
        vertLines: { color: isDark ? '#1A293D' : '#EEF2F7' },
        horzLines: { color: isDark ? '#1A293D' : '#EEF2F7' },
      },
      rightPriceScale: { borderColor: isDark ? '#243449' : '#E2E8F0' },
      timeScale: { borderColor: isDark ? '#243449' : '#E2E8F0' },
      crosshair: {
        vertLine: { color: isDark ? '#475569' : '#94A3B8', labelBackgroundColor: isDark ? '#172437' : '#0F172A' },
        horzLine: { color: isDark ? '#475569' : '#94A3B8', labelBackgroundColor: isDark ? '#172437' : '#0F172A' },
      },
    });
    requestAnimationFrame(drawOverlays);
  }, [isDark]);

  // Populate active candles & markers
  useEffect(() => {
    if (chartMode !== 'engine') return;
    const cs = candleSeriesRef.current;
    const vs = volSeriesRef.current;
    const e20 = ema20SeriesRef.current;
    const e50 = ema50SeriesRef.current;
    const vw = vwapSeriesRef.current;
    const chart = chartRef.current;
    if (!cs || !vs || !e20 || !e50 || !vw || !chart) return;

    const shift = (t: number) => (t + IST_OFFSET_SEC) as UTCTimestamp;

    cs.setData(
      activeCandles.map((c) => ({
        time: shift(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    vs.setData(
      !plainMode && overlays.volume
        ? activeCandles.map((c, idx) => {
            const start = Math.max(0, idx - 19);
            let sum = 0;
            let count = 0;
            for (let k = start; k <= idx; k++) {
              const v = activeCandles[k].volume;
              if (v > 0) {
                sum += v;
                count += 1;
              }
            }
            const avg = count > 0 ? sum / count : 0;
            const isSpike = avg > 0 && c.volume >= avg * 1.6;
            const isUp = c.close >= c.open;
            const color = isSpike
              ? isUp
                ? 'rgba(0, 179, 134, 0.52)'
                : 'rgba(235, 91, 60, 0.48)'
              : isUp
              ? 'rgba(0, 179, 134, 0.28)'
              : 'rgba(235, 91, 60, 0.26)';
            return {
              time: shift(c.time),
              value: c.volume,
              color,
            };
          })
        : []
    );

    e20.setData(
      !plainMode && overlays.ema20
        ? activeCandles
            .map((c, idx) => (activeEma20[idx] !== null ? { time: shift(c.time), value: activeEma20[idx]! } : null))
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        : []
    );

    e50.setData(
      !plainMode && overlays.ema50
        ? activeCandles
            .map((c, idx) => (activeEma50[idx] !== null ? { time: shift(c.time), value: activeEma50[idx]! } : null))
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        : []
    );

    vw.setData(
      !plainMode && overlays.vwap ? activeCandles.map((c, idx) => ({ time: shift(c.time), value: activeVwap[idx] })) : []
    );

    // Deduplicate markers per candle timestamp (max 1 crisp marker per bar: Trap > Strategy > Pattern)
    const markerByTime = new Map<number, SeriesMarker<Time>>();
    if (!plainMode) {
      if (selectedInstrument.mode === 'option' && showPatternsOnChart) {
        for (const p of optionPatterns.slice(-12)) {
          const ts = shift(p.time);
          markerByTime.set(Number(ts), {
            time: ts,
            position: p.bias === 'bullish' ? 'belowBar' : 'aboveBar',
            color: p.bias === 'bullish' ? '#00B386' : p.bias === 'bearish' ? '#EB5B3C' : '#D97706',
            shape: p.bias === 'bullish' ? 'arrowUp' : p.bias === 'bearish' ? 'arrowDown' : 'circle',
            text: p.shortTag,
            size: 1,
          });
        }
        const pairLabels: Record<SniperPairSignal['type'], string> = {
          SNIPER_BREAKOUT: 'BRK', SNIPER_RECLAIM: 'REC', SNIPER_SUPPORT_BOUNCE: 'BNC',
          SNIPER_RESISTANCE_REJECTION: 'REJ', SNIPER_BEAR_TRAP: 'BTR',
          SNIPER_BULL_TRAP: 'UTR', MOMENTUM_TRANSFER: 'XFER', SNIPER_INVALIDATED: 'INV',
        };
        for (const signal of sniperPairResult.signals.filter((item) => item.strike === selectedInstrument.strike && item.optionType === selectedInstrument.type).slice(-12)) {
          const ts = shift(signal.candleTime);
          markerByTime.set(Number(ts), {
            time: ts,
            position: signal.bias === 'bullish' ? 'belowBar' : 'aboveBar',
            color: signal.provisional ? '#D97706' : signal.type.includes('TRAP') ? '#D97706' : signal.type === 'SNIPER_INVALIDATED' ? '#B91C1C' : signal.bias === 'bullish' ? '#008B68' : '#C94126',
            shape: signal.provisional ? 'circle' : signal.bias === 'bullish' ? 'arrowUp' : 'arrowDown',
            text: signal.provisional ? 'EARLY' : pairLabels[signal.type],
            size: 1,
          });
        }
      } else if (selectedInstrument.mode === 'spot') {
        if (showPatternsOnChart) {
          for (const p of spotPatterns.filter((x) => x.bias !== 'neutral').slice(-10)) {
            const ts = shift(p.time);
            markerByTime.set(Number(ts), {
              time: ts,
              position: p.bias === 'bullish' ? 'belowBar' : 'aboveBar',
              color: p.bias === 'bullish' ? '#00B386' : '#EB5B3C',
              shape: p.bias === 'bullish' ? 'arrowUp' : 'arrowDown',
              text: `${p.shortTag} ${p.bias === 'bullish' ? 'CE' : 'PE'}`,
              size: 1,
            });
          }
        }
        if (overlays.signals) {
          const enabled = new Set(enabledStrategies);
          for (const s of signals.filter((sig) => enabled.has(sig.strategyId)).slice(-12)) {
            const ts = shift(s.time);
            markerByTime.set(Number(ts), {
              time: ts,
              position: s.direction === 'long' ? 'belowBar' : 'aboveBar',
              color: s.strategyId === 'vwap_orb' ? '#5367F5' : s.direction === 'long' ? '#008B68' : '#C94126',
              shape: 'circle',
              text: s.strategyId === 'vwap_orb' ? 'OR' : s.strategyId === 'order_blocks' ? 'OB' : 'SN',
              size: 1,
            });
          }
        }
      }

      if (selectedInstrument.mode === 'option' && managedSniperReplay.events.length) {
        const managementLabels: Record<string, string> = { ENTRY: 'E', TARGET_1: 'T1', TARGET_2: 'T2', BREAK_EVEN: 'BE', STOP_MOVED: 'TR', REVERSAL_EXIT: 'REV', INVALIDATION: 'INV', EXIT: 'X' };
        for (const event of managedSniperReplay.events.slice(-24)) {
          const matching = activeCandles.find((bar) => bar.time === event.time || bar.time + INTERVAL_SECONDS[timeframe] === event.time);
          if (!matching) continue;
          const ts = shift(matching.time);
          const isEntry = event.kind === 'ENTRY';
          const isExit = ['EXIT', 'REVERSAL_EXIT', 'INVALIDATION'].includes(event.kind);
          markerByTime.set(Number(ts), { time: ts, position: isEntry ? 'belowBar' : 'aboveBar', color: isEntry ? '#008B68' : isExit ? '#B91C1C' : '#4F46E5', shape: isEntry ? 'arrowUp' : isExit ? 'arrowDown' : 'circle', text: managementLabels[event.kind] ?? 'M', size: 1 });
        }
      }

      if (showTraps && detectedTraps.length > 0) {
        for (const t of detectedTraps.slice(0, 6)) {
          const ts = shift(t.time);
          markerByTime.set(Number(ts), {
            time: ts,
            position: t.kind === 'bull_trap' ? 'aboveBar' : 'belowBar',
            color: t.kind === 'bull_trap' ? '#C94126' : '#047857',
            shape: t.kind === 'bull_trap' ? 'arrowDown' : 'arrowUp',
            text: t.shortTag,
            size: 1,
          });
        }
      }
    }
    const markers = Array.from(markerByTime.values()).sort((a, b) => Number(a.time) - Number(b.time));
    markersPluginRef.current?.setMarkers(markers);

    // Only fit the visible window when the instrument, timeframe, or range actually changes.
    // Background polls, overlay toggles, and strategy toggles MUST preserve the user's zoom & pan!
    const viewportKey = `${symbol}:${timeframe}:${range}:${selectedInstrument.mode}:${selectedInstrument.strike}:${selectedInstrument.type}`;
    const bounds = candlePriceBounds(activeCandles);
    const visiblePriceRange = chart.priceScale('right').getVisibleRange();
    const viewportChanged = lastViewportKeyRef.current !== viewportKey;
    const detachedPriceRange = isDetachedPriceRange(visiblePriceRange, bounds);
    if (
      activeCandles.length > 0 &&
      !focusedSignal &&
      !focusedTrade &&
      viewportChanged
    ) {
      lastViewportKeyRef.current = viewportKey;
      // Never inherit a manually panned price axis from another instrument.
      setAutoScale(true);
      chart.priceScale('right').applyOptions({ autoScale: true });
      const visibleBars = SESSION_BARS[timeframe] * RANGE_SESSIONS[range];
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, activeCandles.length - visibleBars),
        to: activeCandles.length + 8,
      });
    } else if (activeCandles.length > 0 && detachedPriceRange) {
      // Recover from a stale/manual range without disturbing a valid user zoom.
      setAutoScale(true);
      chart.priceScale('right').applyOptions({ autoScale: true });
    }

    requestAnimationFrame(() => {
      if (viewportChanged || detachedPriceRange) {
        chart.priceScale('right').applyOptions({ autoScale: true });
      }
      drawOverlays();
    });
  }, [
    activeCandles,
    activeEma20,
    activeEma50,
    activeVwap,
    signals,
    enabledStrategies,
    optionPatterns,
    sniperPairResult.signals,
    managedSniperReplay.events,
    spotPatterns,
    showPatternsOnChart,
    overlays,
    selectedInstrument.mode,
    selectedInstrument.strike,
    selectedInstrument.type,
    symbol,
    timeframe,
    range,
    focusedSignal,
    focusedTrade,
    chartMode,
    plainMode,
    showTraps,
    detectedTraps,
    fiveDayProfile,
    showFiveDayProfile,
    volumeEstimated,
  ]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || chartMode !== 'engine') return;

    if (snipperPriceLineRef.current) {
      series.removePriceLine(snipperPriceLineRef.current);
      snipperPriceLineRef.current = null;
    }
    for (const line of squarePriceLinesRef.current) series.removePriceLine(line);
    squarePriceLinesRef.current = [];
    if (!plainMode && showSnipperLevels && showSnipperOptionMark) {
      snipperPriceLineRef.current = series.createPriceLine({
        price: trackedSnipper?.sniper ?? 0,
        color: '#4F46E5',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `${snipperDateTag} SNIPPER`,
      });
      if (squareLevels && selectedInstrument.type === trackedSnipper?.potential) {
        squarePriceLinesRef.current = [
          series.createPriceLine({ price: squareLevels.target1, color: '#059669', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: false, title: 'Target 1' }),
          series.createPriceLine({ price: squareLevels.target2, color: '#047857', lineWidth: 2, lineStyle: LineStyle.Solid, axisLabelVisible: false, title: 'Target 2' }),
          series.createPriceLine({ price: squareLevels.stop1, color: '#DC2626', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: false, title: 'Stop 1' }),
          series.createPriceLine({ price: squareLevels.stop2, color: '#B91C1C', lineWidth: 2, lineStyle: LineStyle.Solid, axisLabelVisible: false, title: 'Stop 2' }),
        ];
      }
    }

    if (!plainMode && selectedInstrument.mode === 'option') {
      const pairSetup = sniperPairResult.signals
        .filter((signal) => signal.strike === selectedInstrument.strike && signal.optionType === selectedInstrument.type && signal.bias === 'bullish' && signal.lifecycle === 'ENTRY_CONFIRMED')
        .at(-1);
      if (pairSetup) {
        squarePriceLinesRef.current.push(
          series.createPriceLine({ price: pairSetup.invalidationLevel, color: '#B91C1C', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: `SNIPER SL ${pairSetup.invalidationLevel.toFixed(2)}` }),
          series.createPriceLine({ price: pairSetup.targetPrice, color: '#047857', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: `SNIPER TARGET ${pairSetup.targetPrice.toFixed(2)}` }),
        );
      }
    }

    // Highlight Trigger / Target / SL / SNIPPER lines when launched from 5-Minute Pair Rule
    if (
      !plainMode &&
      activePairHighlight &&
      selectedInstrument.mode === 'option' &&
      symbol === activePairHighlight.symbol &&
      selectedInstrument.strike === activePairHighlight.strike &&
      selectedInstrument.type === 'CE'
    ) {
      const addLine = (price: number | undefined, color: string, title: string, width = 2) => {
        if (!price || price <= 0) return;
        squarePriceLinesRef.current.push(
          series.createPriceLine({
            price,
            color,
            lineWidth: width as 1 | 2 | 3 | 4,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: false,
            title,
          })
        );
      };
      addLine(activePairHighlight.sniper, '#4F46E5', `SNIPPER ${activePairHighlight.sniper?.toFixed(2)}`);
      addLine(activePairHighlight.ceTrigger, '#D97706', `TRIGGER ${activePairHighlight.ceTrigger.toFixed(2)}`);
      if (activePairHighlight.entrySide === 'CE') {
        addLine(activePairHighlight.target, '#047857', `TARGET ${activePairHighlight.target?.toFixed(2)}`);
        addLine(activePairHighlight.stop, '#B91C1C', `SL ${activePairHighlight.stop?.toFixed(2)}`);
      }
    }

    return () => {
      if (snipperPriceLineRef.current) {
        series.removePriceLine(snipperPriceLineRef.current);
      }
      for (const line of squarePriceLinesRef.current) series.removePriceLine(line);
      squarePriceLinesRef.current = [];
      snipperPriceLineRef.current = null;
    };
  }, [chartMode, plainMode, showSnipperLevels, showSnipperOptionMark, trackedSnipper?.sniper, trackedSnipper?.potential, squareLevels?.target1, squareLevels?.target2, squareLevels?.stop1, squareLevels?.stop2, snipperDateTag, selectedInstrument.type, selectedInstrument.mode, selectedInstrument.strike, symbol, activePairHighlight, sniperPairResult.signals]);

  useEffect(() => {
    if (chartMode === 'engine') requestAnimationFrame(drawOverlays);
  }, [highlightedDayKey, overlays, activeDailyLevels, focusedSignal, focusedTrade, chartMode, showMsr, drawings, selectedDrawingId, draftStart, draftCursor, curvePoints, fundflowLines, showSnipperLevels, showSessionReferences, sessionReferences, syncedCrosshair, showFrvp, frvpRange, frvpAnchorStart, frvpHover, fairValueGaps, plainMode, fiveDayProfile, showFiveDayProfile, volumeEstimated]);

  useEffect(() => {
    if (chartMode !== 'engine' || !chartRef.current || spotCandles.length === 0) return;
    if (!focusedSignal && !focusedTrade) return;
    setSelectedInstrument((prev) =>
      prev.mode === 'spot' ? prev : { mode: 'spot', strike: chain.atmStrike, type: 'CE' }
    );
    const startIdx = focusedTrade ? focusedTrade.entryIndex : focusedSignal!.barIndex;
    const endIdx = focusedTrade
      ? focusedTrade.exitIndex
      : Math.min(spotCandles.length - 1, focusedSignal!.barIndex + 18);
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, startIdx - 18),
      to: Math.min(spotCandles.length + 6, endIdx + 18),
    });
    requestAnimationFrame(drawOverlays);
  }, [focusedSignal, focusedTrade, chartMode, spotCandles.length, chain.atmStrike]);

  // TradingView Live Embed
  useEffect(() => {
    if (chartMode !== 'tradingview' || !tvContainerRef.current) return;
    const container = tvContainerRef.current;
    container.innerHTML = '';
    container.style.width = '100%';
    container.style.height = '100%';
    setTvEmbedError(false);
    const widgetHost = document.createElement('div');
    widgetHost.className = 'tradingview-widget-container__widget w-full';
    widgetHost.style.height = 'calc(100% - 32px)';
    container.appendChild(widgetHost);
    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.async = true;
    script.type = 'text/javascript';
    script.textContent = JSON.stringify({
      autosize: true,
      symbol: symbolMeta.tradingViewSymbol,
      interval: timeframe === '5m' ? '5' : timeframe === '15m' ? '15' : timeframe === '1h' ? '60' : 'D',
      timezone: 'Asia/Kolkata',
      theme: 'light',
      style: '1',
      locale: 'en',
      backgroundColor: '#FFFFFF',
      gridColor: '#F3F4F6',
      allow_symbol_change: true,
      save_image: false,
      studies: ['STD;VWAP'],
      support_host: 'https://www.tradingview.com',
    });
    let active = true;
    const embedTimeout = window.setTimeout(() => {
      if (active && !widgetHost.querySelector('iframe')) setTvEmbedError(true);
    }, 20_000);
    script.onerror = () => {
      if (active) setTvEmbedError(true);
    };
    container.appendChild(script);
    return () => {
      active = false;
      window.clearTimeout(embedTimeout);
      container.innerHTML = '';
    };
  }, [chartMode, symbolMeta.tradingViewSymbol, timeframe]);

  // Mouse interaction layer when manual drawing tool is active
  const getPointFromEvent = (e: React.MouseEvent<HTMLDivElement>): ManualDrawingPoint | null => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!chart || !series || activeCandles.length === 0) return null;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const price = series.coordinateToPrice(y);
    if (price === null || !Number.isFinite(price)) return null;

    const logical = chart.timeScale().coordinateToLogical(x);
    let time = activeCandles[activeCandles.length - 1].time;
    if (logical !== null && Number.isFinite(logical)) {
      const idx = Math.max(0, Math.min(activeCandles.length - 1, Math.round(logical)));
      time = activeCandles[idx].time;
      const candle = activeCandles[idx];
      setHoveredCandle((previous) => (previous?.time === candle.time ? previous : candle));
    }
    return { time, price: Number(price.toFixed(2)) };
  };

  const handleDrawClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (frvpPicking) {
      const chart = chartRef.current;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!chart || activeCandles.length === 0) return;
      const logical = chart.timeScale().coordinateToLogical(e.clientX - rect.left);
      const idx =
        logical !== null && Number.isFinite(logical)
          ? Math.max(0, Math.min(activeCandles.length - 1, Math.round(logical)))
          : activeCandles.length - 1;
      if (frvpAnchorStart === null) {
        setFrvpAnchorStart(idx);
      } else {
        setFrvpRange({ from: Math.min(frvpAnchorStart, idx), to: Math.max(frvpAnchorStart, idx) });
        setFrvpAnchorStart(null);
        setFrvpPicking(false);
        setFrvpHover(null);
        setShowFrvp(true);
      }
      return;
    }
    if (activeTool === 'cursor') return;
    const pt = getPointFromEvent(e);
    if (!pt) return;

    if (activeTool === 'hline') {
      const created: ManualDrawing = {
        id: `dr-${Date.now()}`,
        tool: 'hline',
        p1: pt,
        color: DRAWING_TOOL_COLORS.hline,
        lineWidth: 2,
        lineStyle: 'solid',
      };
      persistDrawings([...drawingsRef.current, created]);
      setSelectedDrawingId(created.id);
      setActiveTool('cursor');
      setDraftCursor(null);
      return;
    }

    if (activeTool === 'curve') {
      setCurvePoints((prev) => [...prev, pt]);
      setDraftCursor(pt);
      return;
    }

    if (!draftStart) {
      setDraftStart(pt);
      setDraftCursor(pt);
    } else {
      const created: ManualDrawing = {
        id: `dr-${Date.now()}`,
        tool: activeTool,
        p1: draftStart,
        p2: pt,
        color: DRAWING_TOOL_COLORS[activeTool],
        lineWidth: 2,
        lineStyle: 'solid',
      };
      persistDrawings([...drawingsRef.current, created]);
      setSelectedDrawingId(created.id);
      setDraftStart(null);
      setDraftCursor(null);
      setActiveTool('cursor');
    }
  };

  const handleDrawMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (frvpPicking) {
      const chart = chartRef.current;
      const series = candleSeriesRef.current;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!chart || !series || activeCandles.length === 0) return;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const logical = chart.timeScale().coordinateToLogical(x);
      const idx =
        logical !== null && Number.isFinite(logical)
          ? Math.max(0, Math.min(activeCandles.length - 1, Math.round(logical)))
          : activeCandles.length - 1;
      const price = series.coordinateToPrice(y);
      const bar = activeCandles[idx];
      if (bar) {
        setFrvpHover({
          idx,
          x,
          y,
          time: bar.time,
          price: price !== null && Number.isFinite(price) ? Number(price.toFixed(2)) : bar.close,
        });
        setHoveredCandle((prev) => (prev?.time === bar.time ? prev : bar));
      }
      return;
    }
    if (activeTool !== 'cursor') {
      const pt = getPointFromEvent(e);
      if (pt) setDraftCursor(pt);
    }
    if (activeTool === 'curve' && curvePoints.length > 0) {
      return;
    }
    if (!draftStart || activeTool === 'cursor' || activeTool === 'hline') return;
  };

  const handleOpenFundFlowLayout = (targetSym: SymbolId) => {
    const rec = [...snipperRecords]
      .filter((r) => r.symbol === targetSym)
      .sort((a, b) => a.date.localeCompare(b.date))
      .at(-1);
    const derived = rec ? deriveSnipperRecord(rec, SNIPPER_FACTOR, snipperFormula) : null;
    const step = SYMBOL_CATALOG[targetSym].strikeStep || 50;
    const baseSpot =
      quotes.find((q) => q.id === targetSym)?.price ||
      (targetSym === symbol ? chain.spotPrice : rec?.fundFlow || 0);
    const strike = rec
      ? Math.round(rec.fundFlow / step) * step
      : Math.round((baseSpot || 25000) / step) * step;
    const ceBasis = rec?.ce ?? 0;
    const peBasis = rec?.pe ?? 0;
    const ceSq = ceBasis > 0 ? squareTradeLevels(ceBasis) : null;
    const peSq = peBasis > 0 ? squareTradeLevels(peBasis) : null;
    const sameSymRow = targetSym === symbol ? chain.rows.find((r) => Math.abs(r.strike - strike) < step / 2) : undefined;
    const expiryLbl = targetSym === symbol ? chain.expiryLabel : fallbackExpiry.label;
    const dte = targetSym === symbol ? chain.daysToExpiry : fallbackExpiry.daysToExpiry;

    onSymbolChange(targetSym);
    setSelectedInstrument({ mode: 'spot', strike, type: 'CE' });
    setShowSnipperLevels(true);
    setPlainMode(false);
    setChartCount(3);
    setFundFlowLayoutActive(true);
    setActivePaneIndex(0);
    setFundFlowMenuOpen(false);
    setExtraPaneOptions({
      1: {
        symbol: targetSym,
        strike,
        type: 'CE',
        expiryLabel: expiryLbl,
        instrumentKey: sameSymRow?.ce.instrumentKey,
        iv: sameSymRow?.ce.iv,
        daysToExpiry: dte,
        pairLevels: {
          sniper: derived?.sniper,
          trigger: ceBasis > 0 ? ceBasis : undefined,
          target: ceSq?.target1,
          stop: ceSq?.stop1,
          label: `FF ${strike} CE`,
        },
      },
      2: {
        symbol: targetSym,
        strike,
        type: 'PE',
        expiryLabel: expiryLbl,
        instrumentKey: sameSymRow?.pe.instrumentKey,
        iv: sameSymRow?.pe.iv,
        daysToExpiry: dte,
        pairLevels: {
          sniper: derived?.sniper,
          trigger: peBasis > 0 ? peBasis : undefined,
          target: peSq?.target1,
          stop: peSq?.stop1,
          label: `FF ${strike} PE`,
        },
      },
    });
    window.setTimeout(() => {
      const c = chartContainerRef.current;
      if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
        chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
      }
      requestAnimationFrame(drawOverlays);
    }, 160);
  };

  // Keep every symbol change on the same path. This avoids a stale option/spot
  // selection when the header ticker and the symbol menu are clicked quickly.
  const handleSelectMarketSymbol = (nextSymbol: SymbolId) => {
    const nextMeta = SYMBOL_CATALOG[nextSymbol];
    const nextQuote = quotes.find((quote) => quote.id === nextSymbol);
    const nextSpot = nextQuote?.price ?? nextMeta.basePrice;
    const nextStep = nextMeta.strikeStep || 50;
    onSymbolChange(nextSymbol);
    setSelectedInstrument({
      mode: 'spot',
      strike: Math.round(nextSpot / nextStep) * nextStep,
      type: 'CE',
    });
    setSymbolMenuOpen(false);
    setFundFlowMenuOpen(false);
  };

  const handleRemovePane = (paneIdx: 1 | 2 | 3) => {
    const replacement = nextPaneKey.current++;
    setPaneKeys(keys => [...keys.filter((_, index) => index !== paneIdx - 1), replacement]);
    setExtraPaneOptions((prev) => {
      const next: Record<number, AssignedOptionContract | null> = { ...prev };
      if (paneIdx === 1) {
        next[1] = prev[2] ?? null;
        next[2] = prev[3] ?? null;
        delete next[3];
      } else if (paneIdx === 2) {
        next[2] = prev[3] ?? null;
        delete next[3];
      } else {
        delete next[3];
      }
      return next;
    });
    setChartCount((prev) => {
      const next = Math.max(1, prev - 1) as 1 | 2 | 3 | 4;
      if (next < 3) setFundFlowLayoutActive(false);
      if (activePaneIndex >= next) setActivePaneIndex(0);
      return next;
    });
    window.setTimeout(() => {
      const c = chartContainerRef.current;
      if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
        chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
      }
      requestAnimationFrame(drawOverlays);
    }, 140);
  };

  const selectedDrawing = useMemo(
    () => drawings.find((d) => d.id === selectedDrawingId) ?? null,
    [drawings, selectedDrawingId]
  );

  const handleCrosshairTimeChange = useCallback((time: number | null, source: string) => {
    if (time !== null && !Number.isFinite(time)) return;
    setSyncedCrosshair((prev) => {
      if (time === null) return prev?.source === source ? null : prev;
      if (prev && prev.source === source && prev.time === time) return prev;
      return { time, source };
    });
  }, []);

  const syncedCandle = useMemo(() => {
    if (!syncedCrosshair || syncedCrosshair.source === 'main' || activeCandles.length === 0) return null;
    let nearest: Candle | null = null;
    let bestDiff = Infinity;
    for (const c of activeCandles) {
      const d = Math.abs(c.time - syncedCrosshair.time);
      if (d < bestDiff) {
        bestDiff = d;
        nearest = c;
      }
    }
    return bestDiff <= 7200 ? nearest : null;
  }, [syncedCrosshair, activeCandles]);

  const activeBar = hoveredCandle ?? syncedCandle ?? activeCandles[activeCandles.length - 1] ?? null;
  const barDiff = activeBar ? activeBar.close - activeBar.open : 0;
  const barDiffPct = activeBar && activeBar.open > 0 ? (barDiff / activeBar.open) * 100 : 0;
  const activeBarVolRatio = useMemo(() => {
    if (!activeBar || activeBar.volume <= 0 || activeCandles.length === 0) return null;
    const idx = activeCandles.findIndex((c) => c.time === activeBar.time);
    const end = idx >= 0 ? idx : activeCandles.length - 1;
    const start = Math.max(0, end - 19);
    let sum = 0;
    let count = 0;
    for (let k = start; k <= end; k++) {
      const v = activeCandles[k].volume;
      if (v > 0) {
        sum += v;
        count += 1;
      }
    }
    const avg = count > 0 ? sum / count : 0;
    return avg > 0 ? activeBar.volume / avg : null;
  }, [activeBar, activeCandles]);
  const liveBid =
    selectedInstrument.mode === 'option'
      ? selectedLeg.bid ?? Math.max(0.05, selectedLeg.ltp - 0.45)
      : selectedRow.ce.bid ?? selectedRow.ce.ltp;
  const liveAsk =
    selectedInstrument.mode === 'option'
      ? selectedLeg.ask ?? selectedLeg.ltp + 0.45
      : selectedRow.ce.ask ?? selectedRow.ce.ltp;

  const focusBarIndex = (barIndex: number) => {
    if (!chartRef.current || spotCandles.length === 0) return;
    setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, barIndex - 26),
      to: Math.min(spotCandles.length + 6, barIndex + 18),
    });
    requestAnimationFrame(drawOverlays);
  };

  const adjustChartZoom = (direction: 'in' | 'out') => {
    const chart = chartRef.current;
    if (!chart || activeCandles.length === 0) return;
    const current = chart.timeScale().getVisibleLogicalRange();
    if (!current) {
      chart.timeScale().fitContent();
      return;
    }
    const center = (current.from + current.to) / 2;
    const halfSpan = Math.max(8, (current.to - current.from) / 2 * (direction === 'in' ? 0.78 : 1.28));
    const maxTo = activeCandles.length + 8;
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, center - halfSpan),
      to: Math.min(maxTo, center + halfSpan),
    });
    requestAnimationFrame(drawOverlays);
  };

  const jumpToSniperPairSignal = (signal: SniperPairSignal) => {
    setSelectedInstrument({ mode: 'option', strike: signal.strike, type: signal.optionType });
    setPendingSniperPairJump(signal);
  };

  const atmInsertIndex = chain.rows.findIndex((r) => r.strike > spotPrice);
  const orderCounts = useMemo(() => {
    const counts = { all: orders.length, active: 0, complete: 0, attention: 0 };
    for (const order of orders) {
      const group = orderGroup(order.status);
      if (group !== 'other') counts[group]++;
    }
    return counts;
  }, [orders]);
  const visibleOrders = useMemo(() => {
    const query = orderQuery.trim().toLowerCase();
    return [...orders]
      .filter((order) => orderFilter === 'all' || orderGroup(order.status) === orderFilter)
      .filter((order) => !query || `${order.tradingSymbol} ${order.orderId} ${order.transactionType} ${order.status}`.toLowerCase().includes(query))
      .sort((a, b) => Date.parse(b.orderTimestamp) - Date.parse(a.orderTimestamp));
  }, [orders, orderFilter, orderQuery]);
  const chainGreeksGridTemplate = chainExpanded
    ? showOi
      ? '56px 56px 56px minmax(76px, .75fr) minmax(100px, 1fr) minmax(108px, .95fr) minmax(100px, 1fr) minmax(76px, .75fr) 56px 56px 56px'
      : '56px 56px 56px minmax(120px, 1fr) minmax(130px, 1.1fr) minmax(120px, 1fr) 56px 56px 56px'
    : undefined;
  const panelWidthClass =
    rightPanel === 'chain' && chainExpanded
      ? 'w-[min(58vw,920px)] max-w-[62vw]'
      : layoutMode === 'split'
      ? rightPanel === 'chain' && showGreeks
        ? 'w-[650px] max-w-[54vw]'
        : rightPanel === 'chain'
        ? 'w-[450px] max-w-[44vw]'
        : rightPanel === 'orders'
        ? 'w-[430px] max-w-[46vw]'
        : 'w-[376px] max-w-[40vw]'
      : rightPanel === 'chain' && showGreeks
      ? 'w-[640px] max-w-[54vw]'
      : rightPanel === 'chain'
      ? 'w-[436px] max-w-[44vw]'
      : rightPanel === 'orders'
      ? 'w-[410px] max-w-[46vw]'
      : 'w-[356px] max-w-[40vw]';

  const applyLayout = (mode: 'standard' | 'wide' | 'split') => {
    setLayoutMode(mode);
    if (mode === 'wide') {
      setRightPanel(null);
    } else if (rightPanel === null) {
      setRightPanel(mode === 'split' ? 'signals' : 'chain');
    }
    window.setTimeout(() => {
      const container = chartContainerRef.current;
      if (chartRef.current && container && container.clientWidth > 0 && container.clientHeight > 0) {
        chartRef.current.applyOptions({ width: container.clientWidth, height: container.clientHeight });
      }
      requestAnimationFrame(drawOverlays);
    }, 180);
  };

  const extraSymbols = (['NIFTY50', 'BANKNIFTY', 'SENSEX', 'INDIAVIX', 'CRUDEOIL', 'GOLD', 'USDINR'] as SymbolId[]).filter((s) => s !== symbol);

  const filteredGuideItems = useMemo(() => {
    const q = guideQuery.trim().toLowerCase();
    if (!q) return SIGNAL_GUIDE_ITEMS;
    return SIGNAL_GUIDE_ITEMS.filter(
      (item) =>
        item.tag.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.bias.toLowerCase().includes(q) ||
        item.meaningEn.toLowerCase().includes(q) ||
        item.meaningTe.toLowerCase().includes(q)
    );
  }, [guideQuery]);

  const vixRegime = useMemo(() => {
    if (symbol !== 'INDIAVIX') return null;
    if (spotPrice < 13) return { label: 'Calm Market', te: 'శాంత మార్కెట్', tone: 'bg-[#EBFCF7] text-[#008B68] border-[#A7F3D0]', hint: 'Option premiums stay low; breakout moves often start suddenly.' };
    if (spotPrice < 18) return { label: 'Normal Volatility', te: 'సాధారణ మార్కెట్', tone: 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]', hint: 'Ideal balanced regime for directional option buying and algo signals.' };
    if (spotPrice < 24) return { label: 'Elevated Fear', te: 'ఎక్కువ ఊగిసలాట', tone: 'bg-[#FFF5E8] text-[#9A5B00] border-[#FCD34D]', hint: 'Wider swings — consider smaller lot size and wider SL buffer.' };
    return { label: 'High Panic', te: 'అధిక భయం', tone: 'bg-[#FEF2F0] text-[#B91C1C] border-[#FECACA]', hint: 'Extreme volatility and SL hunting risk. Trade reduced lots carefully.' };
  }, [symbol, spotPrice]);

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col h-screen w-screen bg-[var(--nd-surface)] text-[var(--nd-ink)] overflow-hidden'
          : 'flex flex-col h-[calc(100vh-48px)] max-md:h-[calc(100vh-104px)] min-h-[460px] bg-[var(--nd-surface)] text-[var(--nd-ink)] overflow-hidden relative'
      }
    >
      {/* Top Live Market Ticker Strip — hidden in Fullscreen Hide-All mode */}
      {!fullscreen && (
      <div className="h-8 px-2.5 border-b border-[var(--nd-border)] bg-[var(--nd-surface)] flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px] font-mono tabular-nums">
        {(quotes.length > 0
          ? quotes
          : ALL_SYMBOL_IDS.map((id) => ({
              id,
              label: SYMBOL_CATALOG[id].shortName,
              price: SYMBOL_CATALOG[id].basePrice,
              change: 0,
              changePct: 0,
              switchable: true,
              live: false,
            }))
        ).map((q) => {
          const isCurrent = q.id === symbol;
          const up = q.change >= 0;
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => handleSelectMarketSymbol(q.id as SymbolId)}
              className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer px-2 py-0.5 rounded transition-colors ${
                isCurrent
                  ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-ink)] font-semibold ring-1 ring-[var(--nd-accent)]/35'
                  : 'text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
              }`}
            >
              <span
                aria-label={q.live ? 'Live quote' : 'Fallback price'}
                title={q.live ? 'Live market quote' : 'Live quote unavailable; fallback price shown'}
                className={`h-1.5 w-1.5 rounded-full ${q.live ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-amber)]'}`}
              />
              <span className="font-sans font-semibold">{q.label}</span>
              <span>{formatPrice(q.price)}</span>
              <span className={up ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>
                {up ? '+' : ''}
                {q.change.toFixed(2)} ({up ? '+' : ''}
                {q.changePct.toFixed(2)}%)
              </span>
            </button>
          );
        })}
      </div>
      )}

      {/* Main Split Terminal Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden max-md:flex-col">
        {/* LEFT: Primary Chart + Vertical Drawing Toolbar */}
        <div className="flex-1 min-w-0 flex flex-col border-r border-[var(--nd-border)] max-md:border-r-0">
          {/* Chart Toolbar — Clean 2-Row Horizontal Bar */}
          <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface)] relative z-30 flex flex-col">
            {/* Row 1: Primary Symbol, Timeframe, View Actions & Chart Controls */}
            <div className="min-h-10 px-2.5 py-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setWatchlistOpen((v) => !v)}
                title={watchlistOpen ? 'Hide watchlist' : 'Show watchlist'}
                aria-label={watchlistOpen ? 'Hide watchlist' : 'Show watchlist'}
                className={`hidden md:inline-flex items-center justify-center h-7 w-7 rounded-md border cursor-pointer transition-colors shrink-0 ${
                  watchlistOpen
                    ? 'border-[var(--nd-accent)] bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                    : 'border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
                }`}
              >
                <PanelLeft className="w-3.5 h-3.5" />
              </button>
              {/* Clickable Symbol Switcher Dropdown */}
              <div
                className="relative z-[60] shrink-0"
                ref={symbolMenuRef}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => setSymbolMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={symbolMenuOpen}
                  className="flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-accent-soft)] hover:border-[var(--nd-accent)]/50 text-xs font-semibold text-[var(--nd-ink)] cursor-pointer transition-colors max-w-[210px] whitespace-nowrap"
                  title="Switch market symbol (Indices, VIX, Crude Oil, Gold, USD/INR)"
                >
                  <span className="truncate">{activeTitle}</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--nd-muted)]" />
                </button>

                {symbolMenuOpen && (
                  <div role="menu" className="absolute top-[calc(100%+6px)] left-0 w-[min(18rem,calc(100vw-1.5rem))] max-h-[min(28rem,calc(100vh-8rem))] overflow-y-auto p-2 bg-[var(--nd-surface)] border border-[var(--nd-border-strong)] rounded-xl shadow-2xl z-[80] space-y-2 nd-pop-in">
                    {selectedInstrument.mode === 'option' && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
                          setSymbolMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] text-xs font-semibold text-left hover:opacity-90 cursor-pointer"
                      >
                        ← Back to {symbolMeta.displayName} Spot
                      </button>
                    )}

                    <div>
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">
                        F&amp;O Indices (Option Chain)
                      </div>
                      <div className="space-y-0.5">
                        {OPTION_SYMBOL_IDS.map((id) => {
                          const q = quotes.find((item) => item.id === id);
                          const price = q?.live ? q.price : SYMBOL_CATALOG[id].basePrice;
                          const pct = q?.live ? q.changePct : 0;
                          const active = symbol === id && selectedInstrument.mode === 'spot';
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => handleSelectMarketSymbol(id)}
                              className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs cursor-pointer transition-colors ${
                                active ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] font-semibold' : 'hover:bg-[var(--nd-surface-hover)] text-[var(--nd-ink)]'
                              }`}
                            >
                              <div className="text-left">
                                <div>{SYMBOL_CATALOG[id].shortName}</div>
                                <div className="text-[10px] text-[var(--nd-muted)] font-normal">Lot {SYMBOL_CATALOG[id].lotSize}</div>
                              </div>
                              <div className="text-right font-mono tabular-nums">
                                <div>{formatPrice(price)}</div>
                                <div className={`text-[10px] ${pct >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                  {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="border-t border-[var(--nd-border)] pt-1.5">
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">
                        Volatility &amp; Macro Watch
                      </div>
                      <div className="space-y-0.5">
                        {ALL_SYMBOL_IDS.filter((id) => !SYMBOL_CATALOG[id].hasOptions).map((id) => {
                          const q = quotes.find((item) => item.id === id);
                          const price = q?.live ? q.price : SYMBOL_CATALOG[id].basePrice;
                          const pct = q?.live ? q.changePct : 0;
                          const active = symbol === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => handleSelectMarketSymbol(id)}
                              className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs cursor-pointer transition-colors ${
                                active ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)] font-semibold' : 'hover:bg-[var(--nd-surface-hover)] text-[var(--nd-ink)]'
                              }`}
                            >
                              <div className="text-left">
                                <div>{SYMBOL_CATALOG[id].displayName}</div>
                                <div className="text-[10px] text-[var(--nd-muted)] font-normal capitalize">{SYMBOL_CATALOG[id].category}</div>
                              </div>
                              <div className="text-right font-mono tabular-nums">
                                <div>{formatPrice(price)}</div>
                                <div className={`text-[10px] ${pct >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                  {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {selectedInstrument.mode === 'option' && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' })
                  }
                  className="px-2 py-1 text-[11px] font-medium text-[var(--nd-accent)] bg-[var(--nd-accent-soft)] rounded hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Spot
                </button>
              )}

              <span className="text-[var(--nd-border-strong)] shrink-0" aria-hidden="true">|</span>

              <div className="flex items-center gap-0.5 shrink-0">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => onTimeframeChange(tf)}
                    className={`px-2 py-1 text-[11px] font-mono rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                      timeframe === tf
                        ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] font-semibold'
                        : 'text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>

              <span className="text-[var(--nd-border-strong)] shrink-0" aria-hidden="true">|</span>

              {/* Indicators Popover */}
              <div className="relative shrink-0" ref={indicatorsMenuRef}>
                <button
                  type="button"
                  onClick={() => setIndicatorsOpen((v) => !v)}
                  title="Show or hide chart layers (I)"
                  aria-label="Show or hide chart layers (I)"
                  className="flex items-center gap-1 h-7 px-2 text-[11px] font-medium text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)] rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Layers</span>
                  <ChevronDown className="w-3 h-3" />
                </button>

                {indicatorsOpen && (
                  <div className="absolute top-[calc(100%+6px)] left-0 w-[min(20rem,calc(100vw-1.5rem))] p-2 bg-[var(--nd-surface)] border border-[var(--nd-border-strong)] rounded-xl shadow-xl z-[80] space-y-1.5 text-xs nd-pop-in">
                    <div className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">Quick view</div>
                    {onSetOverlays && (
                      <div className="p-1 bg-[var(--nd-surface-muted)] rounded-lg grid grid-cols-2 gap-0.5 text-[10px] font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            setPlainMode(false);
                            setShowFrvp(false);
                            setShowPatternsOnChart(false);
                            setShowTraps(false);
                            setShowMsr(false);
                            onSetOverlays({
                              dailyLevels: true,
                              volumeProfile: false,
                              orderBlocks: false,
                              fvg: false,
                              ema20: false,
                              ema50: false,
                              vwap: false,
                              signals: false,
                              volume: false,
                              tradeBrackets: true,
                            });
                          }}
                          className="py-1 rounded-md hover:bg-[var(--nd-surface)] text-[var(--nd-ink)] cursor-pointer transition-colors"
                        >
                          Clean
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPlainMode(false);
                            setShowFrvp(false);
                            setShowPatternsOnChart(false);
                            setShowTraps(false);
                            setShowMsr(false);
                            onSetOverlays({
                              dailyLevels: true,
                              volumeProfile: false,
                              orderBlocks: true,
                              fvg: true,
                              ema20: true,
                              ema50: false,
                              vwap: true,
                              signals: true,
                              volume: false,
                              tradeBrackets: true,
                            });
                          }}
                          className="py-1 rounded-md hover:bg-[var(--nd-surface)] text-[var(--nd-accent)] cursor-pointer transition-colors"
                        >
                          Levels
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPlainMode(false);
                            setShowFrvp(true);
                            setShowPatternsOnChart(true);
                            setShowTraps(true);
                            setShowMsr(true);
                            onSetOverlays({
                              dailyLevels: true,
                              volumeProfile: true,
                              orderBlocks: true,
                              fvg: true,
                              ema20: true,
                              ema50: true,
                              vwap: true,
                              signals: true,
                              volume: true,
                              tradeBrackets: true,
                            });
                          }}
                          className="py-1 rounded-md hover:bg-[var(--nd-surface)] text-[var(--nd-info)] cursor-pointer transition-colors"
                        >
                          All layers
                        </button>
                        <button
                          type="button"
                          onClick={() => setPlainMode(true)}
                          className="py-1 rounded-md hover:bg-[var(--nd-surface)] text-[var(--nd-danger)] cursor-pointer transition-colors"
                        >
                          Hide all
                        </button>
                      </div>
                    )}
                    <div className="space-y-0.5 pt-0.5 max-h-72 overflow-y-auto">
                    {[
                      { label: SYMBOL_CATALOG[symbol].category === 'commodity' ? 'Daily pivots' : 'SNIPPER levels', checked: showSnipperLevels, toggle: () => setShowSnipperLevels((v) => !v) },
                      { label: 'High / Low', checked: overlays.dailyLevels, toggle: () => onToggleOverlay('dailyLevels') },
                      { label: '2-session levels', checked: showSessionReferences, toggle: () => setShowSessionReferences((v) => !v) },
                      { label: 'FVG zones', checked: overlays.fvg, toggle: () => onToggleOverlay('fvg') },
                      { label: 'Trap markers', checked: showTraps, toggle: () => setShowTraps((v) => !v) },
                      { label: 'Max pain / S / R', checked: showMsr, toggle: () => setShowMsr((v) => !v) },
                      { label: 'CE / PE signals', checked: showPatternsOnChart, toggle: () => setShowPatternsOnChart((v) => !v) },
                      { label: 'Order blocks', checked: overlays.orderBlocks, toggle: () => onToggleOverlay('orderBlocks') },
                      { label: '5-day profile', checked: showFiveDayProfile, toggle: () => { if (!showFiveDayProfile) setShowFrvp(false); setShowFiveDayProfile(!showFiveDayProfile); } },
                      { label: 'Range profile', checked: showFrvp, toggle: () => { if (!showFrvp) setShowFiveDayProfile(false); setShowFrvp(!showFrvp); } },
                      { label: 'Volume bars', checked: overlays.volume, toggle: () => onToggleOverlay('volume') },
                      { label: 'EMA 20', checked: overlays.ema20, toggle: () => onToggleOverlay('ema20') },
                      { label: 'EMA 50', checked: overlays.ema50, toggle: () => onToggleOverlay('ema50') },
                      { label: 'VWAP', checked: overlays.vwap, toggle: () => onToggleOverlay('vwap') },
                      { label: 'Strategy signals', checked: overlays.signals, toggle: () => onToggleOverlay('signals') },
                    ].map((opt) => (
                      <label
                        key={opt.label}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[var(--nd-surface-hover)] cursor-pointer text-[var(--nd-ink)]"
                      >
                        <span>{opt.label}</span>
                        <input
                          type="checkbox"
                          checked={opt.checked}
                          onChange={opt.toggle}
                          className="w-3.5 h-3.5 accent-[var(--nd-accent)] cursor-pointer"
                        />
                      </label>
                    ))}
                    </div>
                    <div className="border-t border-[var(--nd-border)] pt-1.5 px-2 text-[10px] text-[var(--nd-muted)]">
                      Shortcuts: <kbd className="rounded bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] px-1 text-[var(--nd-body)]">I</kbd> layers · <kbd className="rounded bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] px-1 text-[var(--nd-body)]">E</kbd> hide all · <kbd className="rounded bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] px-1 text-[var(--nd-body)]">F</kbd> full · <kbd className="rounded bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] px-1 text-[var(--nd-body)]">R</kbd> refresh
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab('algo')}
                title="Open Algo Desk to review auto-execution and risk settings"
                className={`hidden sm:inline-flex items-center rounded border px-1.5 py-1 text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  tradingMode === 'live'
                    ? algoArmed ? 'border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]' : 'border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[var(--nd-muted)]'
                    : algoArmed ? 'border-[var(--nd-accent)]/40 bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[var(--nd-muted)]'
                }`}
              >
                {tradingMode === 'paper' ? 'PAPER' : 'LIVE'} · {algoArmed ? 'AUTO ON' : 'AUTO OFF'}
              </button>
              </div>

              {/* Right Cluster of Row 1: Layout, News, Hide All & Chart Tools */}
              <div className="flex flex-wrap items-center gap-1">
              {/* One-Click Fund Flow 3-Layout Explorer (Top: Index, Bottom: CE & PE) */}
              <div className="relative shrink-0" ref={fundFlowMenuRef}>
                <button
                  type="button"
                  onClick={() => setFundFlowMenuOpen((v) => !v)}
                  title="One-click Fund Flow 3-layout: Index Spot + Call (CE) + Put (PE)"
                  className={`flex items-center gap-1 h-7 px-2 text-[11px] font-semibold rounded-md border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    fundFlowLayoutActive
                      ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)] border-[var(--nd-info)]/40'
                      : 'bg-[var(--nd-surface)] text-[var(--nd-ink)] border-[var(--nd-border-strong)] hover:bg-[var(--nd-surface-hover)]'
                  }`}
                >
                  <Compass className="w-3.5 h-3.5 text-[var(--nd-info)]" />
                  <span>Fund Flow</span>
                  <ChevronDown className="w-3 h-3 text-[var(--nd-muted)]" />
                </button>
                {fundFlowMenuOpen && (
                  <div className="absolute top-[calc(100%+6px)] right-0 w-[min(15.5rem,calc(100vw-1.5rem))] p-1.5 bg-[var(--nd-surface)] border border-[var(--nd-border-strong)] rounded-xl shadow-xl z-[80] space-y-1 text-xs nd-pop-in">
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">
                      3-Chart Fund Flow (Spot + CE + PE)
                    </div>
                    {OPTION_SYMBOL_IDS.map((sid) => {
                      const rec = [...snipperRecords]
                        .filter((r) => r.symbol === sid)
                        .sort((a, b) => a.date.localeCompare(b.date))
                        .at(-1);
                      return (
                        <button
                          key={sid}
                          type="button"
                          onClick={() => handleOpenFundFlowLayout(sid)}
                          className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--nd-info-soft)] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <div>
                            <div className="font-semibold text-[var(--nd-ink)]">{SYMBOL_CATALOG[sid].shortName}</div>
                            <div className="text-[10px] text-[var(--nd-muted)]">
                              {rec ? `FF ${rec.fundFlow.toLocaleString('en-IN')} · ${rec.date.slice(5)}` : 'Uses ATM strike'}
                            </div>
                          </div>
                          <span className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-[var(--nd-info-soft)] text-[var(--nd-info)]">
                            Open 3
                          </span>
                        </button>
                      );
                    })}
                    {chartCount > 1 && (
                      <div className="border-t border-[var(--nd-border)] pt-1 mt-1">
                        <button
                          type="button"
                          onClick={() => {
                            handleRemovePane((chartCount - 1) as 1 | 2 | 3);
                            setFundFlowMenuOpen(false);
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] font-medium text-[var(--nd-danger)] hover:bg-[var(--nd-danger-soft)] cursor-pointer"
                        >
                          Remove 1 Layout ({chartCount} → {chartCount - 1})
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Compact News Sentiment Badge inside Terminal */}
              {newsPulse && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('news')}
                  title={`${newsPulse.verdict} across ${newsPulse.totalArticles} headlines — click to open News`}
                  className={`hidden md:inline-flex items-center gap-1 h-7 px-2 text-[10.5px] font-semibold rounded-md border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    newsPulse.verdict.toLowerCase().includes('bull')
                      ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] border-[var(--nd-accent)]/35 hover:opacity-90'
                      : newsPulse.verdict.toLowerCase().includes('bear')
                      ? 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)] border-[var(--nd-danger)]/35 hover:opacity-90'
                      : 'bg-[var(--nd-surface-muted)] text-[var(--nd-body)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)]'
                  }`}
                >
                  <Newspaper className="w-3 h-3" />
                  <span>
                    {newsPulse.verdict.toLowerCase().includes('bull')
                      ? `Bull ${newsPulse.bullishPct}%`
                      : newsPulse.verdict.toLowerCase().includes('bear')
                      ? `Bear ${newsPulse.bearishPct}%`
                      : 'Neutral'}
                  </span>
                </button>
              )}

              {(focusedSignal || focusedTrade || highlightedDayKey) && (
                <button
                  type="button"
                  onClick={() => {
                    onClearFocus();
                    setHighlightedDayKey(null);
                  }}
                  className="h-7 px-2 text-[11px] font-medium text-[var(--nd-body)] bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded hover:bg-[var(--nd-surface-hover)] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Reset Focus
                </button>
              )}

              {/* Plain Mode Eye Toggle (Shortcut: E) */}
              <button
                type="button"
                onClick={() => setPlainMode((v) => !v)}
                title={plainMode ? 'Show Indicators & Markings (E)' : 'Plain Clean Chart — Hide All Markings (E)'}
                aria-label={plainMode ? 'Show markings' : 'Hide all markings'}
                className={`flex items-center gap-1 h-7 px-2 text-[11px] font-semibold rounded-md border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  plainMode
                    ? 'bg-[var(--nd-ink)] text-[var(--nd-surface)] border-[var(--nd-ink)]'
                    : 'bg-[var(--nd-surface)] text-[var(--nd-ink)] border-[var(--nd-border-strong)] hover:bg-[var(--nd-surface-hover)]'
                }`}
              >
                {plainMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span className="hidden lg:inline">{plainMode ? 'Show all' : 'Hide all'}</span>
              </button>

              {/* Clean Multi-Chart Layout Dropdown */}
              <div className="relative shrink-0" ref={layoutMenuRef}>
                <button
                  type="button"
                  onClick={() => setLayoutMenuOpen((v) => !v)}
                  className="flex items-center gap-1 h-7 px-2 text-[11px] font-semibold rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] cursor-pointer whitespace-nowrap shrink-0"
                  title="Choose chart layout (1, 2 Side, 3 Grid, 4 Quad)"
                >
                  {chartCount === 1 ? (
                    <Square className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                  ) : chartCount === 2 ? (
                    <Columns2 className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                  ) : (
                    <LayoutGrid className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                  )}
                  <span className="hidden sm:inline">
                    {chartCount === 1 ? '1 Chart' : chartCount === 2 ? '2 Side' : chartCount === 3 ? '3 Grid' : '4 Quad'}
                  </span>
                  <ChevronDown className="w-3 h-3 text-[var(--nd-muted)]" />
                </button>

                {layoutMenuOpen && (
                  <div className="absolute top-[calc(100%+6px)] right-0 w-[min(14.5rem,calc(100vw-1.5rem))] p-1.5 bg-[var(--nd-surface)] border border-[var(--nd-border-strong)] rounded-xl shadow-xl z-[80] space-y-1 text-xs nd-pop-in">
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">
                      Chart Layout
                    </div>
                    {([
                      { cnt: 1 as const, label: '1 Single Chart', desc: 'Full focus main chart' },
                      { cnt: 2 as const, label: '2 Side-by-Side', desc: 'Split 2 charts evenly' },
                      { cnt: 3 as const, label: '3 Asymmetric Grid', desc: 'Main + 2 stacked panes' },
                      { cnt: 4 as const, label: '4 Quad Grid', desc: 'Watch 4 symbols / strikes' },
                    ]).map((opt) => (
                      <button
                        key={opt.cnt}
                        type="button"
                        onClick={() => {
                          setFundFlowLayoutActive(false);
                          setChartCount(opt.cnt);
                          if (opt.cnt === 1) setActivePaneIndex(0);
                          setLayoutMenuOpen(false);
                          window.setTimeout(() => {
                            const c = chartContainerRef.current;
                            if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
                              chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
                            }
                            requestAnimationFrame(drawOverlays);
                          }, 140);
                        }}
                        className={`w-full px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                          chartCount === opt.cnt
                            ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] font-semibold'
                            : 'text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)]'
                        }`}
                      >
                        <div>{opt.label}</div>
                        <div className="text-[10px] font-normal text-[var(--nd-muted)]">{opt.desc}</div>
                      </button>
                    ))}
                    <div className="border-t border-[var(--nd-border)] pt-1 mt-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (rightPanel === null) {
                            setRightPanel('chain');
                            setLayoutMode('standard');
                          } else {
                            setRightPanel(null);
                            setLayoutMode('wide');
                          }
                          setLayoutMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)] cursor-pointer"
                      >
                        {rightPanel === null ? 'Show Right Dock Panel' : 'Hide Right Dock Panel'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {!fullscreen && rightPanel === null && (
                <button
                  type="button"
                  onClick={() => setRightPanel('chain')}
                  title="Open Option Chain / Signals / Positions panel"
                  className="flex items-center gap-1 h-7 px-2 text-[11px] font-semibold text-[var(--nd-accent)] bg-[var(--nd-accent-soft)] hover:opacity-90 rounded border border-[var(--nd-accent)]/35 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <PanelRightOpen className="w-3.5 h-3.5" />
                  <span>Chain</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setChartMode(chartMode === 'engine' ? 'tradingview' : 'engine')}
                className={`hidden xl:flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  chartMode === 'tradingview'
                    ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] border-[var(--nd-accent)]/40'
                    : 'text-[var(--nd-body)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                }`}
              >
                <ExternalLink className="w-3 h-3" />
                {chartMode === 'tradingview' ? 'Engine' : 'TV'}
              </button>

              <span className="hidden lg:inline text-[var(--nd-border-strong)] shrink-0" aria-hidden="true">|</span>

              {chartMode === 'engine' && (
                <button
                  type="button"
                  onClick={handleTakeSnapshot}
                  title="Download PNG chart snapshot"
                  aria-label="Download chart snapshot"
                  className="hidden lg:flex h-7 w-7 items-center justify-center text-[var(--nd-muted)] hover:text-[var(--nd-ink)] rounded hover:bg-[var(--nd-surface-hover)] cursor-pointer shrink-0"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('niftydesk:undo-drawing'))}
                disabled={!canUndoDrawing}
                title="Undo chart drawing (Ctrl/Cmd+Z)"
                aria-label="Undo chart drawing"
                className="hidden md:inline-flex shrink-0 h-7 w-7 items-center justify-center text-[var(--nd-muted)] hover:text-[var(--nd-ink)] disabled:opacity-35 disabled:cursor-not-allowed rounded hover:bg-[var(--nd-surface-hover)] cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('niftydesk:redo-drawing'))}
                disabled={!canRedoDrawing}
                title="Redo chart drawing (Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z)"
                aria-label="Redo chart drawing"
                className="hidden md:inline-flex shrink-0 h-7 w-7 items-center justify-center text-[var(--nd-muted)] hover:text-[var(--nd-ink)] disabled:opacity-35 disabled:cursor-not-allowed rounded hover:bg-[var(--nd-surface-hover)] cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onRefresh}
                title="Refresh candles (R)"
                aria-label="Refresh candles"
                className="inline-flex shrink-0 h-7 w-7 items-center justify-center text-[var(--nd-body)] hover:text-[var(--nd-accent)] rounded hover:bg-[var(--nd-surface-hover)] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <div className="hidden xl:flex items-center rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => adjustChartZoom('out')}
                  title="Zoom chart out"
                  aria-label="Zoom chart out"
                  className="h-6.5 w-6 text-[13px] font-semibold leading-none text-[var(--nd-body)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] cursor-pointer"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => {
                    lastViewportKeyRef.current = `${symbol}:${timeframe}:${range}:${selectedInstrument.mode}:${selectedInstrument.strike}:${selectedInstrument.type}`;
                    chartRef.current?.timeScale().fitContent();
                    requestAnimationFrame(drawOverlays);
                  }}
                  title="Fit / reset chart zoom"
                  aria-label="Fit chart"
                  className="h-6.5 px-1.5 text-[10px] font-medium text-[var(--nd-body)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] border-x border-[var(--nd-border)] cursor-pointer"
                >
                  Fit
                </button>
                <button
                  type="button"
                  onClick={() => adjustChartZoom('in')}
                  title="Zoom chart in"
                  aria-label="Zoom chart in"
                  className="h-6.5 w-6 text-[13px] font-semibold leading-none text-[var(--nd-body)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] cursor-pointer"
                >
                  +
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  onFullscreenChange?.(!fullscreen);
                  window.setTimeout(() => {
                    const c = chartContainerRef.current;
                    if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
                      chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
                    }
                    requestAnimationFrame(drawOverlays);
                  }, 120);
                }}
                title={fullscreen ? 'Exit Full Screen (F or Esc)' : 'Full Screen Hide All (F)'}
                aria-label={fullscreen ? 'Exit Full Screen' : 'Full Screen Hide All'}
                className={`flex items-center gap-1 h-7 px-2 text-[11px] font-semibold rounded-md border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  fullscreen
                    ? 'bg-[var(--nd-ink)] text-[var(--nd-surface)] border-[var(--nd-ink)]'
                    : 'text-[var(--nd-ink)] border-[var(--nd-border-strong)] bg-[var(--nd-surface)] hover:bg-[var(--nd-surface-hover)]'
                }`}
              >
                {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span>{fullscreen ? 'Exit' : 'Full'}</span>
                <kbd className={`text-[9px] font-mono px-1 rounded ${fullscreen ? 'bg-[var(--nd-surface)]/20 text-[var(--nd-surface)]' : 'bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border border-[var(--nd-border)]'}`}>
                  F
                </kbd>
              </button>
              </div>
            </div>

            {/* Row 2: Compact Strategy Mode, Source & Quick Overlay Strip */}
            <div className="h-8 px-2.5 border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)]/60 flex items-center justify-between gap-2 relative z-20">
              <div className="flex items-center gap-1.5 min-w-0">
                {historySource && (
                  <span
                    title={`Chart candle source: ${historySource.replaceAll('_', ' ')}`}
                    className={`hidden sm:inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap shrink-0 ${
                      historySource === 'upstox_live' || historySource === 'yahoo_live'
                        ? 'text-[var(--nd-accent)] bg-[var(--nd-accent-soft)]'
                        : 'text-[var(--nd-amber)] bg-[var(--nd-amber-soft)]'
                    }`}
                  >
                    {selectedInstrument.mode === 'option' && (!liveOptionCandles?.length || liveOptCandlesKey !== activeOptReqKey)
                      ? 'Simulated option candles'
                      : historySource === 'upstox_live'
                      ? 'Upstox'
                      : historySource === 'yahoo_live'
                      ? 'Yahoo · delayed'
                      : historySource === 'calibrated_archive'
                      ? 'Simulated'
                      : 'CSV'}
                  </span>
                )}

                <label className="flex items-center gap-1 rounded border border-[var(--nd-border)] bg-[var(--nd-surface)] px-1.5 py-0.5 text-[10px] text-[var(--nd-muted)] whitespace-nowrap shrink-0">
                  <span className="hidden md:inline">Mode</span>
                  <select
                    aria-label="Sniper strategy mode"
                    value={sniperSettings.strategyMode}
                    onChange={(event) => setSniperSettings((current) => ({ ...current, strategyMode: event.target.value as SniperStrategySettings['strategyMode'] }))}
                    className="bg-transparent font-semibold text-[var(--nd-ink)] outline-none cursor-pointer"
                  >
                    <option value="AGGRESSIVE">Aggressive</option>
                    <option value="BALANCED">Balanced</option>
                    <option value="CONSERVATIVE">Conservative</option>
                  </select>
                </label>

                <details className="relative shrink-0">
                  <summary className="cursor-pointer list-none rounded border border-[var(--nd-border)] bg-[var(--nd-surface)] hover:bg-[var(--nd-surface-hover)] px-2 py-0.5 text-[10px] font-semibold text-[var(--nd-body)] transition-colors whitespace-nowrap">
                    Rules
                  </summary>
                  <div className="fixed sm:absolute left-2 sm:left-0 top-20 sm:top-7 z-[80] grid w-64 grid-cols-2 gap-2 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] p-3 shadow-xl text-[10px] nd-pop-in">
                    {([
                      ['Touch ± points', 'touchTolerancePoints', 0, 20, 0.1],
                      ['Touch tolerance %', 'touchTolerancePercent', 0, 5, 0.01],
                      ['Wick rejection', 'wickRejectionThreshold', 0, 1, 0.01],
                      ['SL buffer', 'stopLossBufferPoints', 0, 50, 0.05],
                      ['Reward / risk', 'rewardRisk', 0.5, 10, 0.1],
                      ['Target 1 RR', 'target1RewardRisk', 0.5, 10, 0.1],
                      ['Target 2 RR', 'target2RewardRisk', 0.5, 20, 0.1],
                      ['Trailing buffer', 'trailingStopBufferPoints', 0, 50, 0.05],
                      ['Max trades / day', 'maximumDailyTrades', 1, 50, 1],
                      ['Max loss ₹', 'maximumDailyLossRs', 0, 100000, 100],
                      ['Cooldown seconds', 'cooldownSeconds', 0, 86400, 60],
                      ['Brokerage / order ₹', 'brokeragePerOrderRs', 0, 1000, 1],
                      ['Slippage points', 'slippagePoints', 0, 100, 0.05],
                    ] as const).map(([label, key, min, max, step]) => (
                      <label key={key} className="grid gap-0.5 text-[var(--nd-muted)]">
                        {label}
                        <input
                          type="number"
                          min={min}
                          max={max}
                          step={step}
                          value={sniperSettings[key]}
                          onChange={(event) => {
                            const next = Number(event.target.value);
                            try { setSniperSettings((current) => resolveSniperStrategySettings({ ...current, [key]: next })); } catch { /* keep last valid saved setting */ }
                          }}
                          className="nd-input w-full rounded px-1.5 py-1 text-[10px]"
                        />
                      </label>
                    ))}
                    <label className="col-span-2 flex items-center gap-1 text-[var(--nd-body)]"><input type="checkbox" checked={sniperSettings.wickBasedTouch} onChange={(event) => setSniperSettings((current) => ({ ...current, wickBasedTouch: event.target.checked }))} /> Require wick rejection</label>
                    <label className="col-span-2 flex items-center gap-1 text-[var(--nd-body)]"><input type="checkbox" checked={sniperSettings.candleCloseConfirmation} onChange={(event) => setSniperSettings((current) => ({ ...current, candleCloseConfirmation: event.target.checked }))} /> Require candle close confirmation</label>
                    <label className="col-span-2 flex items-center gap-1 text-[var(--nd-body)]"><input type="checkbox" checked={sniperSettings.reclaimRequiresClose} onChange={(event) => setSniperSettings((current) => ({ ...current, reclaimRequiresClose: event.target.checked }))} /> Reclaim must close above level</label>
                    <label className="col-span-2 flex items-center gap-1 text-[var(--nd-body)]"><input type="checkbox" checked={sniperSettings.momentumConfirmation} onChange={(event) => setSniperSettings((current) => ({ ...current, momentumConfirmation: event.target.checked }))} /> Require directional momentum filter</label>
                    <label className="col-span-2 flex items-center gap-1 text-[var(--nd-body)]"><input type="checkbox" disabled={sniperSettings.strategyMode === 'CONSERVATIVE'} checked={sniperSettings.strategyMode === 'CONSERVATIVE' || sniperSettings.oppositeMomentumConfirmation} onChange={(event) => setSniperSettings((current) => ({ ...current, oppositeMomentumConfirmation: event.target.checked }))} /> Confirm opposite option momentum{sniperSettings.strategyMode === 'CONSERVATIVE' ? ' · required' : ''}</label>
                    <label className="col-span-2 flex items-center gap-1 text-[var(--nd-body)]"><input type="checkbox" checked={sniperSettings.trailingStopLoss} onChange={(event) => setSniperSettings((current) => ({ ...current, trailingStopLoss: event.target.checked }))} /> Paper trailing stop</label>
                    <label className="col-span-2 grid gap-0.5 text-[var(--nd-muted)]">Stop-loss method<select value={sniperSettings.stopLossMethod} onChange={(event) => setSniperSettings((current) => ({ ...current, stopLossMethod: event.target.value as SniperStrategySettings['stopLossMethod'] }))} className="nd-input rounded px-1.5 py-1 text-[10px]"><option value="setup_wick">Setup wick</option><option value="sniper_level">SNIPPER level + buffer</option><option value="fixed_buffer">Fixed buffer</option></select></label>
                    <p className="col-span-2 text-[9px] text-[var(--nd-muted)]">Saved on this browser. Current chart timeframe is used for confirmation.</p>
                  </div>
                </details>

                <span className="text-[var(--nd-border-strong)] shrink-0" aria-hidden="true">|</span>

                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPlainMode(false);
                      setShowSnipperLevels((v) => !v);
                    }}
                    title="Toggle SNIPPER Fundflow markings (H1, H2, Pivot, L2, L1)"
                    className={`px-2 py-0.5 text-[10.5px] font-semibold rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors border ${
                      showSnipperLevels && !plainMode
                        ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)] border-[var(--nd-info)]/35'
                        : 'border-transparent text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    SNIPPER
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlainMode(false);
                      onToggleOverlay('fvg');
                    }}
                    title="Toggle Fair Value Gaps (FVG+ / FVG-)"
                    className={`px-2 py-0.5 text-[10.5px] font-semibold rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors border ${
                      overlays.fvg && !plainMode
                        ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] border-[var(--nd-accent)]/35'
                        : 'border-transparent text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    FVG
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlainMode(false);
                      setShowTraps((v) => !v);
                    }}
                    title="Toggle Bull Trap & Bear Trap candle markers"
                    className={`flex items-center gap-1 px-2 py-0.5 text-[10.5px] font-semibold rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors border ${
                      showTraps && !plainMode
                        ? 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)] border-[var(--nd-danger)]/35'
                        : 'border-transparent text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>Traps</span>
                    {detectedTraps.length > 0 && (
                      <span className="font-mono text-[9.5px] opacity-80">{detectedTraps.length}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlainMode(false);
                      if (!showFrvp) setShowFiveDayProfile(false);
                      setShowFrvp(!showFrvp);
                    }}
                    title="Toggle Fixed Range Volume Profile (FRVP)"
                    className={`px-2 py-0.5 text-[10.5px] font-semibold rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors border ${
                      showFrvp && !plainMode
                        ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)] border-[var(--nd-info)]/35'
                        : 'border-transparent text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    FRVP
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlainMode(false);
                      if (!showFiveDayProfile) setShowFrvp(false);
                      setShowFiveDayProfile(!showFiveDayProfile);
                    }}
                    title={fiveDayProfileTitle}
                    className={`px-2 py-0.5 text-[10.5px] font-semibold rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors border ${
                      showFiveDayProfile && !plainMode
                        ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] border-[var(--nd-accent)]/35'
                        : 'border-transparent text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    5D VP
                  </button>
                  {showFiveDayProfile && selectedInstrument.mode === 'spot' && (
                    <span
                      className={`hidden md:inline text-[10px] font-mono tabular-nums whitespace-nowrap shrink-0 px-1.5 ${
                        fiveDayProfile ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'
                      }`}
                      title={fiveDayProfileTitle}
                    >
                      {fiveDayProfile ? `POC ${fiveDayProfile.poc.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '5D n/a'}
                    </span>
                  )}
                  {showFrvp && !plainMode && (
                    <button
                      type="button"
                      onClick={() => {
                        if (frvpRange) {
                          setFrvpRange(null);
                          setFrvpAnchorStart(null);
                          setFrvpPicking(false);
                        } else {
                          setFrvpPicking((v) => !v);
                          setFrvpAnchorStart(null);
                        }
                      }}
                      title="Click 2 candles to anchor Fixed Range Volume Profile"
                      className={`px-1.5 py-0.5 text-[10px] font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                        frvpPicking
                          ? 'bg-[var(--nd-info)] text-white border-[var(--nd-info)]'
                          : frvpRange
                          ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)] border-[var(--nd-info)]/35'
                          : 'text-[var(--nd-muted)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)]'
                      }`}
                    >
                      {frvpPicking ? (frvpAnchorStart === null ? 'Click Start' : 'Click End') : frvpRange ? 'Clear' : 'Anchor'}
                    </button>
                  )}
                  {showSnipperOptionMark && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold text-[var(--nd-accent)] whitespace-nowrap shrink-0">
                      {snipperDateTag} SN {trackedSnipper?.sniper.toFixed(3)}
                    </span>
                  )}
                </div>
              </div>

              {ffOppDisplay && selectedInstrument.mode === 'spot' && (
                <button
                  type="button"
                  onClick={() => setStrategyDrawerOpen((v) => !v)}
                  title={`${FUNDFLOW_OPPOSITE_STRATEGY_ID} (${ffOppDisplay.formulaLabel}) · Session ${ffOppDisplay.sessionDate}${ffOppDisplay.expiry ? ` · Expiry ${ffOppDisplay.expiry}` : ''} · Spot FF ${ffOppDisplay.fundFlow} · Prem SNIPPER ${ffOppDisplay.premiumSnipper.toFixed(3)} · Opposite threshold ${ffOppDisplay.oppositeThreshold?.toFixed(3)}`}
                  className="hidden lg:inline-flex items-center gap-2 text-[10px] font-mono tabular-nums text-[var(--nd-amber)] hover:text-[var(--nd-ink)] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <span className="font-sans font-semibold">FF OPP</span>
                  <span>FF {ffOppDisplay.fundFlow.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                  <span className="text-[var(--nd-muted)]">·</span>
                  <span>H2 {ffOppDisplay.h2.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</span>
                  <span className="text-[var(--nd-muted)]">·</span>
                  <span>L2 {ffOppDisplay.l2.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</span>
                  <span className="hidden xl:inline text-[var(--nd-muted)]">·</span>
                  <span className="hidden xl:inline">SN {ffOppDisplay.premiumSnipper.toFixed(2)} (+8)</span>
                </button>
              )}
            </div>
          </div>

          {/* Chart Body with Optional Collapsible Watchlist + Drawing Toolbar + Multi-Chart Grid */}
          <div className="flex-1 flex min-h-0 bg-[var(--nd-surface)]">
            {watchlistOpen && !fullscreen && (
              <aside
                aria-label="Market watchlist"
                className="hidden md:flex w-44 shrink-0 flex-col border-r border-[var(--nd-border)] bg-[var(--nd-surface-muted)] overflow-y-auto"
              >
                <div className="px-2.5 py-2 border-b border-[var(--nd-border)] flex items-center justify-between text-[11px] font-semibold text-[var(--nd-ink)]">
                  <span>Watchlist</span>
                  <button
                    type="button"
                    onClick={() => setWatchlistOpen(false)}
                    className="p-0.5 text-[var(--nd-muted)] hover:text-[var(--nd-ink)] cursor-pointer"
                    aria-label="Close watchlist"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="divide-y divide-[var(--nd-border)]">
                  {(quotes.length > 0 ? quotes : ALL_SYMBOL_IDS.map((id) => ({
                    id,
                    label: SYMBOL_CATALOG[id].shortName,
                    price: SYMBOL_CATALOG[id].basePrice,
                    change: 0,
                    changePct: 0,
                    switchable: true,
                    live: false,
                  }))).map((q) => {
                    const active = q.id === symbol;
                    const up = q.change >= 0;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => handleSelectMarketSymbol(q.id as SymbolId)}
                        className={`w-full px-2.5 py-2 text-left cursor-pointer transition-colors ${
                          active ? 'bg-[var(--nd-accent-soft)]' : 'hover:bg-[var(--nd-surface-hover)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold text-[var(--nd-ink)]">{q.label}</span>
                          {!q.live && <span className="text-[9px] text-[var(--nd-amber)]">prev</span>}
                        </div>
                        <div className="mt-0.5 flex items-baseline justify-between font-mono text-[10px] tabular-nums">
                          <span className="text-[var(--nd-body)]">{formatPrice(q.price)}</span>
                          <span className={up ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>
                            {up ? '+' : ''}{q.changePct.toFixed(2)}%
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </aside>
            )}
            {/* Sleek Vertical Manual Drawing Tools — hidden in Fullscreen Hide-All mode */}
            {chartMode === 'engine' && !fullscreen && (
              <div className="w-[38px] shrink-0 border-r border-[var(--nd-border)] bg-[var(--nd-surface)] flex flex-col items-center py-2 gap-1 z-20">
                {[
                  { id: 'cursor' as const, title: 'Select / pan', Icon: MousePointer2 },
                  { id: 'trendline' as const, title: 'Trend line · click twice', Icon: Slash },
                  { id: 'hline' as const, title: 'Price level · click once', Icon: Minus },
                  { id: 'curve' as const, title: 'Freehand path · Enter to finish', Icon: Spline },
                  { id: 'rect' as const, title: 'Zone · click two corners', Icon: Square },
                  { id: 'measure' as const, title: 'Measure · click twice', Icon: Ruler },
                ].map(({ id, title, Icon }) => {
                  const active = activeTool === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      title={title}
                      aria-label={title}
                      onClick={() => {
                        setActiveTool(id);
                        setDraftStart(null);
                        setDraftCursor(null);
                        setCurvePoints([]);
                      }}
                      className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EBFCF7] text-[#008B68]'
                          : 'text-[#44475B] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}

                {activeTool !== 'cursor' && (
                  <div
                    className="w-8 rounded-md border px-0.5 py-1 text-center text-[8px] font-semibold leading-tight"
                    style={{ color: DRAWING_TOOL_COLORS[activeTool], borderColor: `${DRAWING_TOOL_COLORS[activeTool]}66`, backgroundColor: `${DRAWING_TOOL_COLORS[activeTool]}12` }}
                    title={`${DRAWING_TOOL_LABELS[activeTool]} drawing · price stays visible on the chart`}
                  >
                    {DRAWING_TOOL_LABELS[activeTool]}
                  </div>
                )}

                <div className="w-5 border-t border-[var(--nd-border)] my-1" />

                <button
                  type="button"
                  title="Undo last drawing"
                  aria-label="Undo last drawing"
                  disabled={drawings.length === 0}
                  onClick={() => persistDrawings(drawings.slice(0, -1))}
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Clear all drawings"
                  aria-label="Clear all drawings"
                  disabled={drawings.length === 0}
                  onClick={() => {
                    persistDrawings([]);
                    setDraftStart(null);
                  }}
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--nd-body)] hover:bg-[var(--nd-danger-soft)] hover:text-[var(--nd-danger)] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Chart-First Main Grid (1 to 4 charts, Strategy drawer lives collapsed below) */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            <div
              className={`flex-1 min-w-0 min-h-[260px] bg-[var(--nd-border)] grid gap-px overflow-y-auto md:overflow-hidden ${
                chartCount === 1
                  ? 'grid-cols-1 grid-rows-1'
                  : chartCount === 2
                  ? 'grid-cols-1 auto-rows-[minmax(300px,1fr)] md:grid-cols-2 md:grid-rows-1'
                  : chartCount === 3
                  ? fundFlowLayoutActive
                    ? 'grid-cols-1 auto-rows-[minmax(300px,1fr)] md:grid-cols-2 md:grid-rows-[minmax(0,1.15fr)_minmax(0,1fr)]'
                    : 'grid-cols-1 auto-rows-[minmax(300px,1fr)] md:grid-cols-2 md:grid-rows-2 lg:grid-cols-3'
                  : 'grid-cols-1 auto-rows-[minmax(300px,1fr)] sm:grid-cols-2 md:grid-rows-2'
              }`}
            >
              <div
                onMouseDown={() => setActivePaneIndex(0)}
                className={`flex flex-col min-w-0 min-h-[280px] md:min-h-0 bg-[var(--nd-surface)] ${
                  chartCount === 3
                    ? fundFlowLayoutActive
                      ? 'md:col-span-2'
                      : 'lg:col-span-2 lg:row-span-2'
                    : ''
                } ${chartCount > 1 && activePaneIndex === 0 ? 'ring-2 ring-inset ring-[var(--nd-accent)]' : ''}`}
              >
                <div
                  className={`h-8 px-2.5 border-b border-[var(--nd-border)] flex items-center justify-between gap-2 shrink-0 ${
                    activePaneIndex === 0 && chartCount > 1 ? 'bg-[var(--nd-accent-soft)]' : 'bg-[var(--nd-surface-muted)]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wide shrink-0 ${
                      chartCount > 1 && activePaneIndex === 0 ? 'bg-[var(--nd-accent)] text-white' : 'bg-[var(--nd-border)] text-[var(--nd-body)]'
                    }`}>
                      SPOT
                    </span>
                    <span className="truncate text-xs font-semibold text-[var(--nd-ink)]">{activeTitle}</span>
                    <span className="hidden sm:inline text-[10px] text-[var(--nd-muted)] whitespace-nowrap">{timeframe} · Engine</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] tabular-nums">
                    <span className={historySource === 'upstox_live' ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'}>
                      {historySource === 'upstox_live' ? 'UPSTOX' : historySource === 'yahoo_live' ? 'YAHOO' : 'SIMULATED'}
                    </span>
                    {activeBar && <span className="font-semibold text-[var(--nd-ink)]">{formatPrice(activeBar.close)}</span>}
                    {chartCount > 1 && (
                      <span className="hidden md:inline rounded bg-[var(--nd-surface)] border border-[var(--nd-border)] px-1.5 py-0.5 text-[var(--nd-muted)]">click to focus</span>
                    )}
                  </div>
                </div>
                <div className="relative flex-1 min-w-0 min-h-[240px] bg-[var(--nd-surface)]">
                  {chartMode === 'engine' ? (
                    <>
                      <div ref={chartContainerRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing" />
                      <canvas
                        ref={overlayCanvasRef}
                        className="absolute inset-0 w-full h-full pointer-events-none z-10"
                      />
                      {!loading && activeCandles.length === 0 && (
                        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[var(--nd-surface)]/95 px-6 text-center">
                          <AlertTriangle className="h-6 w-6 text-[var(--nd-amber)] mb-2" />
                          <p className="text-sm font-semibold text-[var(--nd-ink)]">Chart candles unavailable</p>
                          <p className="mt-1 max-w-md text-xs text-[var(--nd-muted)]">
                            No verified candles were returned for {activeTitle} ({timeframe}). Source: {historySource ?? 'unavailable'}.
                          </p>
                          <button
                            type="button"
                            onClick={onRefresh}
                            className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] px-3 py-1.5 text-xs font-medium text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] cursor-pointer"
                          >
                            <RefreshCw className="h-3.5 w-3.5" /> Retry
                          </button>
                        </div>
                      )}

                      {/* Floating TradingView-style Drawing Properties Toolbar when a drawing is selected */}
                      {selectedDrawing && activeTool === 'cursor' && (
                        <div
                          onMouseDown={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                          className="absolute top-9 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 bg-white/95 backdrop-blur border border-[#D0D5DD] rounded-xl shadow-lg max-w-[96%]"
                        >
                          <div className="flex items-center gap-1">
                            {DRAWING_PALETTE.map(({ color, label, meaning }) => (
                              <button
                                key={color}
                                type="button"
                                onClick={() => updateDrawing(selectedDrawing.id, { color })}
                                title={`${label}: ${meaning}`}
                                aria-label={`${label} color: ${meaning}`}
                                className={`w-4 h-4 rounded-full cursor-pointer border transition-transform ${
                                  selectedDrawing.color === color ? 'scale-115 border-[#1E2233] ring-1 ring-offset-1 ring-[#1E2233]' : 'border-white/80'
                                }`}
                                style={{ backgroundColor: color }}
                              />
                            ))}
                          </div>
                          <span className="h-4 w-px bg-[#E5E7EB]" />
                          <div className="flex items-center gap-0.5 text-[10px] font-mono">
                            {[1, 2, 3].map((w) => (
                              <button
                                key={w}
                                type="button"
                                onClick={() => updateDrawing(selectedDrawing.id, { lineWidth: w })}
                                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                  (selectedDrawing.lineWidth ?? 2) === w
                                    ? 'bg-[#1E2233] text-white font-semibold'
                                    : 'text-[#44475B] hover:bg-[#F3F4F6]'
                                }`}
                              >
                                {w}px
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              updateDrawing(selectedDrawing.id, {
                                lineStyle: selectedDrawing.lineStyle === 'dashed' ? 'solid' : 'dashed',
                              })
                            }
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                              selectedDrawing.lineStyle === 'dashed'
                                ? 'bg-[#EEF2FF] text-[#4338CA]'
                                : 'text-[#44475B] hover:bg-[#F3F4F6]'
                            }`}
                          >
                            {selectedDrawing.lineStyle === 'dashed' ? 'Dash' : 'Solid'}
                          </button>
                          <span className="h-4 w-px bg-[#E5E7EB]" />
                          <input
                            type="text"
                            value={selectedDrawing.label ?? ''}
                            onChange={(e) => updateDrawing(selectedDrawing.id, { label: e.target.value })}
                            placeholder="Add text..."
                            className="w-24 sm:w-28 px-2 py-0.5 text-[11px] rounded border border-[#D0D5DD] bg-white text-[#1E2233] focus:outline-none focus:border-[#5367F5]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              persistDrawings(drawingsRef.current.filter((d) => d.id !== selectedDrawing.id));
                              setSelectedDrawingId(null);
                            }}
                            title="Delete selected drawing"
                            className="p-1 rounded text-[#C94126] hover:bg-[#FEF2F2] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedDrawingId(null)}
                            title="Done editing"
                            className="p-1 rounded text-[#667085] hover:bg-[#F3F4F6] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Multi-Point Curve finish pill */}
                      {activeTool === 'curve' && curvePoints.length > 0 && (
                        <div className="absolute top-10 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1 bg-[#1E2233] text-white text-[11px] font-medium rounded-full shadow-lg">
                          <span>Curve: {curvePoints.length} pt{curvePoints.length > 1 ? 's' : ''}</span>
                          <button
                            type="button"
                            onClick={finishCurveDrawing}
                            disabled={curvePoints.length < 2}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#00B386] text-white text-[10px] font-semibold cursor-pointer disabled:opacity-40"
                          >
                            <Check className="w-3 h-3" /> Finish
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCurvePoints([]);
                              setDraftCursor(null);
                              setActiveTool('cursor');
                            }}
                            className="text-white/75 hover:text-white cursor-pointer"
                            title="Cancel curve"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Transparent click/move layer while drawing tool or FRVP Anchor is active */}
                      {(activeTool !== 'cursor' || frvpPicking) && (
                        <div
                          onClick={handleDrawClick}
                          onDoubleClick={() => {
                            if (activeTool === 'curve' && curvePoints.length >= 2) finishCurveDrawing();
                          }}
                          onMouseMove={handleDrawMove}
                          onMouseLeave={() => setFrvpHover(null)}
                          className="absolute inset-0 z-25 cursor-crosshair"
                          title={
                            frvpPicking
                              ? frvpAnchorStart === null
                                ? 'Click first bar for FRVP range'
                                : 'Click second bar to finish FRVP range'
                              : activeTool === 'curve'
                              ? 'Click points 1, 2, 3, 4, 5… Double-click or press Enter to finish'
                              : draftStart
                              ? 'Click second point to finish drawing'
                              : 'Click chart to place drawing'
                          }
                        >
                          {frvpPicking && frvpHover && (
                            <>
                              <div
                                className="pointer-events-none absolute bottom-1 z-30 -translate-x-1/2 rounded bg-[#1E2233] px-2 py-0.5 font-mono text-[10px] font-semibold text-white shadow-md whitespace-nowrap"
                                style={{ left: Math.max(58, Math.min(frvpHover.x, (chartContainerRef.current?.clientWidth ?? 600) - 120)) }}
                              >
                                {formatIstDateTime(frvpHover.time)} IST
                              </div>
                              <div
                                className="pointer-events-none absolute z-30 rounded-md border border-[#4338CA]/40 bg-white/95 px-2 py-1 font-mono text-[10px] text-[#1E2233] shadow-md whitespace-nowrap"
                                style={{
                                  left: Math.min(frvpHover.x + 14, (chartContainerRef.current?.clientWidth ?? 600) - 190),
                                  top: Math.max(12, frvpHover.y - 34),
                                }}
                              >
                                <span className="font-semibold text-[#4338CA]">
                                  {frvpAnchorStart === null ? 'FRVP Start' : 'FRVP End'}
                                </span>{' '}
                                · {formatIstDateTime(frvpHover.time)} · ₹{frvpHover.price.toFixed(2)}
                              </div>
                            </>
                          )}
                        </div>
                      )}

                  {/* Top-Left Unboxed Groww OHLC Readout */}
                  <div className="absolute top-2 left-3 z-20 flex flex-col gap-1.5 pointer-events-none">
                    <div className="flex flex-wrap items-center gap-x-2.5 text-[11px] font-mono tabular-nums">
                      <span className="font-sans font-semibold text-[#1E2233]">
                        {activeTitle} · {timeframe}
                      </span>
                      {activeBar && (
                        <>
                          <span className="text-[#7C7E8C]">
                            O <span className={barDiff >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>{activeBar.open.toFixed(2)}</span>
                          </span>
                          <span className="text-[#7C7E8C]">
                            H <span className="text-[#00B386]">{activeBar.high.toFixed(2)}</span>
                          </span>
                          <span className="text-[#7C7E8C]">
                            L <span className="text-[#EB5B3C]">{activeBar.low.toFixed(2)}</span>
                          </span>
                          <span className="text-[#7C7E8C]">
                            C <span className={barDiff >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>{activeBar.close.toFixed(2)} ({barDiff >= 0 ? '+' : ''}{barDiffPct.toFixed(2)}%)</span>
                          </span>
                          {activeBar.volume > 0 && (
                            <span className="text-[#44475B]">
                              Vol <span className="font-semibold">{formatOiCompact(activeBar.volume)}</span>
                              {activeBarVolRatio !== null && (
                                <span
                                  className={`ml-1 px-1 rounded text-[9px] font-semibold ${
                                    activeBarVolRatio >= 1.6
                                      ? barDiff >= 0
                                        ? 'bg-[#D1FAE5] text-[#047857]'
                                        : 'bg-[#FEE2E2] text-[#B91C1C]'
                                      : 'bg-[#F3F4F6] text-[#667085]'
                                  }`}
                                >
                                  {activeBarVolRatio.toFixed(1)}× avg
                                </span>
                              )}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </>
                  ) : (
                    <div className="relative h-full min-h-0 w-full">
                      <div ref={tvContainerRef} className="tradingview-widget-container h-full min-h-0 w-full" />
                      {tvEmbedError && (
                        <div role="alert" className="absolute inset-0 z-20 grid place-items-center bg-white/95 px-6 text-center">
                          <div className="max-w-sm">
                            <p className="text-sm font-semibold text-[#1E2233]">TradingView could not load</p>
                            <p className="mt-1 text-xs leading-relaxed text-[#667085]">The chart provider did not respond. Switch to Engine to keep using live candles, SNIPPER levels, and the 5D profile.</p>
                            <button type="button" onClick={() => setChartMode('engine')} className="mt-3 rounded-lg bg-[#008B68] px-3 py-2 text-xs font-semibold text-white hover:bg-[#006F55]">Open Engine chart</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

              {/* Extra Multi-Chart Panes (2, 3, or 4 charts at a time — click any pane to target it from Option Chain, or × to remove) */}
              {chartCount >= 2 && (
                <MiniChartPane
                  key={paneKeys[0]}
                  paneLabel={fundFlowLayoutActive ? 'CE' : 'CHART 2'}
                  defaultSymbol={extraSymbols[0]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  assignedOption={extraPaneOptions[1] ?? null}
                  isActive={activePaneIndex === 1}
                  plainMode={plainMode}
                  showLevels={overlays.dailyLevels}
                  showReferenceLevels={showSessionReferences}
                  showTraps={showTraps}
                  sniperPairLevel={snipperRecord ? deriveSnipperRecord(snipperRecord, SNIPPER_FACTOR, snipperFormula).sniper : undefined}
                  sniperPairSignals={sniperPairResult.signals}
                  syncedCrosshairTime={
                    syncedCrosshair && syncedCrosshair.source !== (fundFlowLayoutActive ? 'CE' : 'CHART 2')
                      ? syncedCrosshair.time
                      : null
                  }
                  onCrosshairTimeChange={handleCrosshairTimeChange}
                  onActivate={() => setActivePaneIndex(1)}
                  onClearOption={() => setExtraPaneOptions((prev) => ({ ...prev, 1: null }))}
                  onRemovePane={() => handleRemovePane(1)}
                />
              )}
              {chartCount >= 3 && (
                <MiniChartPane
                  key={paneKeys[1]}
                  paneLabel={fundFlowLayoutActive ? 'PE' : 'CHART 3'}
                  defaultSymbol={extraSymbols[1]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  assignedOption={extraPaneOptions[2] ?? null}
                  isActive={activePaneIndex === 2}
                  plainMode={plainMode}
                  showLevels={overlays.dailyLevels}
                  showReferenceLevels={showSessionReferences}
                  showTraps={showTraps}
                  sniperPairLevel={snipperRecord ? deriveSnipperRecord(snipperRecord, SNIPPER_FACTOR, snipperFormula).sniper : undefined}
                  sniperPairSignals={sniperPairResult.signals}
                  syncedCrosshairTime={
                    syncedCrosshair && syncedCrosshair.source !== (fundFlowLayoutActive ? 'PE' : 'CHART 3')
                      ? syncedCrosshair.time
                      : null
                  }
                  onCrosshairTimeChange={handleCrosshairTimeChange}
                  onActivate={() => setActivePaneIndex(2)}
                  onClearOption={() => setExtraPaneOptions((prev) => ({ ...prev, 2: null }))}
                  onRemovePane={() => handleRemovePane(2)}
                />
              )}
              {chartCount >= 4 && (
                <MiniChartPane
                  key={paneKeys[2]}
                  paneLabel="CHART 4"
                  defaultSymbol={extraSymbols[2]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  assignedOption={extraPaneOptions[3] ?? null}
                  isActive={activePaneIndex === 3}
                  plainMode={plainMode}
                  showLevels={overlays.dailyLevels}
                  showReferenceLevels={showSessionReferences}
                  showTraps={showTraps}
                  sniperPairLevel={snipperRecord ? deriveSnipperRecord(snipperRecord, SNIPPER_FACTOR, snipperFormula).sniper : undefined}
                  sniperPairSignals={sniperPairResult.signals}
                  syncedCrosshairTime={syncedCrosshair && syncedCrosshair.source !== 'CHART 4' ? syncedCrosshair.time : null}
                  onCrosshairTimeChange={handleCrosshairTimeChange}
                  onActivate={() => setActivePaneIndex(3)}
                  onClearOption={() => setExtraPaneOptions((prev) => ({ ...prev, 3: null }))}
                  onRemovePane={() => handleRemovePane(3)}
                />
              )}
            </div>
          </div>

          {/* Bottom Groww Time-Range, IST Clock & Price-Scale Mode Footer */}
          <div className="h-8 px-2.5 border-t border-[var(--nd-border)] bg-[var(--nd-surface)] flex items-center justify-between gap-3 overflow-x-auto no-scrollbar whitespace-nowrap text-[11px] font-mono tabular-nums text-[var(--nd-body)]">
            <div className="flex items-center gap-1 shrink-0">
              {RANGES.map((r) => {
                const switchesToHourly = (r === '3mo' || r === '6mo' || r === '1y') && (timeframe === '5m' || timeframe === '15m');
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => onRangeChange(r)}
                    title={switchesToHourly ? `Load ${r} of history with 1-hour candles (minute bars are not available that far back)` : `Load ${r} of candle history`}
                    className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
                      range === r
                        ? 'text-[var(--nd-accent)] font-semibold bg-[var(--nd-accent-soft)]'
                        : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
              {frvpPicking && (
                <span className="ml-2 font-sans text-[var(--nd-info)] font-medium">
                  FRVP: click {frvpAnchorStart === null ? 'start' : 'end'} candle
                </span>
              )}
              {!frvpPicking && activeTool !== 'cursor' && (
                <span className="ml-2 font-sans text-[var(--nd-info)] font-medium">
                  Drawing: {activeTool}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-[var(--nd-muted)] shrink-0">
              <span className="hidden sm:inline">{istClock}</span>
              <span className="hidden 2xl:inline" title="Cash continuous trading ends at 15:30 IST. CAS order entry runs until 15:40, then matching continues until 15:45. Non-expiring index options trade through 15:45; expiring index contracts stop at 15:30.">
                {marketPhase.cash === 'cas'
                  ? `Cash CAS to 15:40 · F&O ${marketPhase.indexOptionsOpen ? 'open' : 'closed'}`
                  : marketPhase.cash === 'matching'
                  ? `CAS matching to 15:45 · F&O ${marketPhase.indexOptionsOpen ? 'open' : 'closed'}`
                  : marketPhase.cash === 'continuous'
                  ? 'Cash continuous · CAS 15:30–15:40'
                  : 'Cash closed · CAS 15:40'}
              </span>
              <span className="text-[var(--nd-border-strong)] hidden sm:inline" aria-hidden="true">|</span>
              <div className="flex items-center gap-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setPriceScaleMode((m) => (m === 'pct' ? 'normal' : 'pct'))}
                  title="Toggle Percentage price scale"
                  className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                    priceScaleMode === 'pct'
                      ? 'bg-[var(--nd-ink)] text-[var(--nd-surface)] font-semibold'
                      : 'text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  %
                </button>
                <button
                  type="button"
                  onClick={() => setPriceScaleMode((m) => (m === 'log' ? 'normal' : 'log'))}
                  title="Toggle Logarithmic price scale"
                  className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                    priceScaleMode === 'log'
                      ? 'bg-[var(--nd-ink)] text-[var(--nd-surface)] font-semibold'
                      : 'text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  log
                </button>
                <button
                  type="button"
                  onClick={() => setAutoScale((v) => !v)}
                  title="Toggle Auto-fit price scale"
                  className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                    autoScale
                      ? 'text-[var(--nd-accent)] font-semibold bg-[var(--nd-accent-soft)]'
                      : 'text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  auto
                </button>
              </div>
            </div>
          </div>

          {/* Collapsible Bottom Strategy & Signals Drawer (keeps chart dominant by default) */}
          {!fullscreen && (
            <div className="shrink-0 border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)]">
              <button
                type="button"
                onClick={() => setStrategyDrawerOpen((v) => !v)}
                className="w-full h-8 px-3 flex items-center justify-between gap-3 text-[11px] hover:bg-[var(--nd-surface-hover)] cursor-pointer"
                aria-expanded={strategyDrawerOpen}
              >
                <div className="flex items-center gap-3 min-w-0 overflow-x-auto no-scrollbar font-mono tabular-nums whitespace-nowrap">
                  <span className="font-sans font-semibold text-[var(--nd-ink)]">Strategy &amp; Levels</span>
                  <span className="text-[var(--nd-muted)]">Spot <b className="text-[var(--nd-ink)]">{formatPrice(spotPrice)}</b></span>
                  {ffOppDisplay && (
                    <>
                      <span className="text-[var(--nd-amber)]">Spot FF <b>{formatPrice(ffOppDisplay.fundFlow)}</b></span>
                      <span className="text-[var(--nd-muted)]">Prem SNIPPER <b className="text-[var(--nd-ink)]">{ffOppDisplay.premiumSnipper.toFixed(3)}</b></span>
                      <span className="text-[var(--nd-accent)]">H1 <b>{formatPrice(ffOppDisplay.h1)}</b></span>
                      <span className="text-[var(--nd-accent)]">H2 <b>{formatPrice(ffOppDisplay.h2)}</b></span>
                      <span className="text-[var(--nd-danger)]">L2 <b>{formatPrice(ffOppDisplay.l2)}</b></span>
                      <span className="text-[var(--nd-danger)]">L1 <b>{formatPrice(ffOppDisplay.l1)}</b></span>
                    </>
                  )}
                  {volumeProfile?.poc > 0 && (
                    <span className="text-[var(--nd-muted)]">POC <b className="text-[var(--nd-ink)]">{formatPrice(volumeProfile.poc)}</b></span>
                  )}
                  <span className="font-sans text-[10px] text-[var(--nd-muted)]">
                    Formula: {selectedFormulaMeta.shortLabel}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[10px] text-[var(--nd-muted)]">
                  <span className={sniperPairResult.readiness.ready ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'}>
                    {sniperPairResult.readiness.ready ? 'Pair ready' : 'Pair pending'}
                  </span>
                  {strategyDrawerOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
                </div>
              </button>
              {strategyDrawerOpen && (
                <div className="max-h-72 overflow-y-auto border-t border-[var(--nd-border)] bg-[var(--nd-surface)] p-3 space-y-3">
                  {ffOppDisplay && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] border-b border-[var(--nd-border)] pb-2">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-[var(--nd-ink)]">
                          {ffOppDisplay.strategyName} <span className="font-normal text-[var(--nd-muted)]">· {ffOppDisplay.strategyId} · {ffOppDisplay.formulaId}</span>
                        </div>
                        <div className="text-[10px] text-[var(--nd-muted)] font-mono tabular-nums">
                          Session {ffOppDisplay.sessionDate}
                          {ffOppDisplay.inputDate ? ` (from ${ffOppDisplay.inputDate})` : ''}
                          {ffOppDisplay.expiry ? ` · Expiry ${ffOppDisplay.expiry}` : ''}
                          {' · '}Prev close {ffOppDisplay.previousClose.toFixed(2)}
                          {' · '}Ref CE {ffOppDisplay.cePremium.toFixed(2)} / PE {ffOppDisplay.pePremium.toFixed(2)}
                          {' · '}Opposite threshold {ffOppDisplay.oppositeThreshold?.toFixed(3)}
                        </div>
                      </div>
                      <span className="text-[10px] text-[var(--nd-muted)]">
                        CE {sniperPairResult.lifecycle.CE} · PE {sniperPairResult.lifecycle.PE} · {marketFeedStatus === 'live' ? 'Live feed' : marketFeedStatus === 'polling' ? 'Polling feed' : 'Feed unavailable'}
                      </span>
                    </div>
                  )}
                  <FundFlowPhase3Panel
                    compact
                    sessionDate={snipperRecord?.date}
                    hasPersistedPrep={Boolean(snipperRecord)}
                    prepExpiry={snipperRecord?.expiry ?? null}
                    prepFundFlow={snipperRecord?.fundFlow ?? null}
                  />
                </div>
              )}
            </div>
          )}
        </div>
        </div>
        </div>

        {/* Desktop Drag Handle to Resize Option Chain Panel */}
        {!fullscreen && rightPanel !== null && !chainExpanded && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize side panel"
            onPointerDown={handleStartChainResize}
            className="hidden md:block w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-[var(--nd-accent)]/40 transition-colors"
          />
        )}

        {/* RIGHT: Clean Broker-Style Dock Drawer */}
        {!fullscreen && rightPanel !== null && (
          <aside
            style={
              !chainExpanded && typeof window !== 'undefined' && window.innerWidth >= 768
                ? { width: rightPanel === 'chain' && showGreeks ? Math.max(chainWidth, 560) : chainWidth }
                : undefined
            }
            className={`${chainExpanded ? panelWidthClass : 'w-full md:max-w-[62vw]'} shrink-0 bg-[var(--nd-surface)] border-l border-[var(--nd-border)] flex flex-col max-md:w-full max-md:max-w-none max-md:flex-1 max-md:min-h-0 max-md:border-l-0 max-md:border-t`}
          >
            {/* Minimal Single-Title Drawer Header */}
            <div className="h-9 px-3 border-b border-[var(--nd-border)] bg-[var(--nd-surface)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[12.5px] font-semibold text-[var(--nd-ink)] truncate">
                  {rightPanel === 'chain'
                    ? symbolMeta.hasOptions
                      ? 'Option Chain'
                      : 'Market Info'
                    : rightPanel === 'signals'
                    ? 'Signals & Traps'
                    : rightPanel === 'positions'
                    ? 'Positions'
                    : rightPanel === 'orders'
                    ? 'Orders'
                    : rightPanel === 'levels'
                    ? '5-Day H/L'
                    : 'Trend Strategies'}
                </h2>
                {rightPanel === 'signals' && actionableSignals.length > 0 && (
                  <span className="text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
                    {actionableSignals.length}
                  </span>
                )}
                {rightPanel === 'positions' && positions.length > 0 && (
                  <span className="text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
                    {positions.length}
                  </span>
                )}
                {rightPanel === 'orders' && orders.length > 0 && (
                  <span className="text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
                    {orders.length}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {(rightPanel === 'positions' || rightPanel === 'orders') && (
                  <button
                    type="button"
                    onClick={loadAccountData}
                    title="Refresh account"
                    aria-label="Refresh account"
                    className="p-1 text-[var(--nd-muted)] hover:text-[var(--nd-ink)] rounded hover:bg-[var(--nd-surface-hover)] cursor-pointer transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${accountLoading ? 'animate-spin' : ''}`} />
                  </button>
                )}
                {rightPanel === 'chain' && symbolMeta.hasOptions && (
                  <button
                    type="button"
                    onClick={() => setChainExpanded((expanded) => !expanded)}
                    title={chainExpanded ? 'Use compact option chain' : 'Expand option chain'}
                    aria-label={chainExpanded ? 'Collapse option chain' : 'Expand option chain'}
                    aria-pressed={chainExpanded}
                    className={`p-1 rounded-md cursor-pointer transition-colors ${
                      chainExpanded
                        ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                        : 'text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    {chainExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRightPanel(null);
                    setLayoutMode('wide');
                  }}
                  title="Collapse panel for wider chart"
                  aria-label="Close panel"
                  className="p-1 text-[var(--nd-muted)] hover:text-[var(--nd-ink)] rounded hover:bg-[var(--nd-surface-hover)] cursor-pointer transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* 1. OPTION CHAIN (or Market Info card for VIX / Crude / Gold / USDINR) */}
            {rightPanel === 'chain' && !symbolMeta.hasOptions && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                <div className="p-3 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--nd-ink)]">{symbolMeta.displayName}</span>
                    <span className="px-1.5 py-0.5 rounded bg-[var(--nd-surface)] border border-[var(--nd-border)] text-[10px] uppercase text-[var(--nd-muted)]">
                      {symbolMeta.category}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-lg font-bold text-[var(--nd-ink)]">{formatPrice(spotPrice)}</span>
                    <span className={`text-xs font-semibold ${spotChange >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                      {spotChange >= 0 ? '+' : ''}{spotChange.toFixed(2)} ({spotChange >= 0 ? '+' : ''}{spotChangePct.toFixed(2)}%)
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--nd-body)] leading-relaxed">
                    {symbol === 'INDIAVIX'
                      ? 'Measures expected 30-day NIFTY volatility. Watch before buying options or running algo trades.'
                      : symbol === 'CRUDEOIL'
                      ? 'WTI Crude benchmark (USD/bbl). Spikes affect inflation, energy stocks, and BankNifty sentiment.'
                      : symbol === 'GOLD'
                      ? 'COMEX Gold futures (USD/oz). Safe-haven rallies often signal cautious equity risk sentiment.'
                      : 'USD/INR exchange rate. A rising rupee drag often supports IT/pharma and pressures banks.'}
                  </p>
                </div>

                {vixRegime && (
                  <div className={`p-3 rounded-lg border ${vixRegime.tone} space-y-1`}>
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{vixRegime.label}</span>
                      <span>{vixRegime.te}</span>
                    </div>
                    <p className="text-[11px] opacity-90 leading-relaxed">{vixRegime.hint}</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-semibold text-[var(--nd-muted)] uppercase tracking-wide">
                    Jump to F&amp;O Option Chain
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {OPTION_SYMBOL_IDS.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSymbolChange(id)}
                        className="w-full px-3 py-2 rounded-lg border border-[var(--nd-border)] hover:border-[var(--nd-accent)] hover:bg-[var(--nd-accent-soft)] flex items-center justify-between text-xs font-semibold text-[var(--nd-ink)] cursor-pointer transition-colors"
                      >
                        <span>{SYMBOL_CATALOG[id].displayName}</span>
                        <span className="text-[10px] text-[var(--nd-accent)]">Open Chain →</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {rightPanel === 'chain' && symbolMeta.hasOptions && (
              <div className="flex-1 flex flex-col min-h-0">
                {/* Compact Subheader: Index Dropdown + Expiry + Buy Mode + OI/Greeks + Settings */}
                <div className="px-3 py-2 border-b border-[var(--nd-border)] bg-[var(--nd-surface)] flex flex-wrap items-center justify-between gap-1.5 shrink-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <select
                      value={symbol}
                      onChange={(e) => onSymbolChange(e.target.value as SymbolId)}
                      aria-label="Select Index"
                      className="text-[12.5px] font-semibold text-[var(--nd-ink)] bg-transparent focus:outline-none cursor-pointer"
                    >
                      {OPTION_SYMBOL_IDS.map((id) => (
                        <option key={id} value={id}>{SYMBOL_CATALOG[id].shortName}</option>
                      ))}
                    </select>
                    <span className="text-[var(--nd-border-strong)]" aria-hidden="true">·</span>
                    <span className="text-[10.5px] text-[var(--nd-muted)] whitespace-nowrap">
                      {chain.expiryLabel} · {chain.daysToExpiry}D
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <div className="flex items-center gap-0.5 rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-0.5" role="group" aria-label="Option chain buy mode">
                      <button
                        type="button"
                        onClick={() => setChainBuyMode('standard')}
                        aria-pressed={chainBuyMode === 'standard'}
                        title="Standard: review contract, lots and price before saving the paper buy"
                        className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold cursor-pointer transition-colors ${chainBuyMode === 'standard' ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'}`}
                      >Std</button>
                      <button
                        type="button"
                        onClick={() => setChainBuyMode('instant')}
                        aria-pressed={chainBuyMode === 'instant'}
                        title={`Instant: place a ${oneClickSettings.lots}-lot (${oneClickSettings.lots * activeLotSize} qty) ${oneClickSettings.product} ${oneClickSettings.orderType} paper buy at freshest ask/LTP`}
                        className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${chainBuyMode === 'instant' ? 'bg-[var(--nd-accent)] text-white shadow-xs' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'}`}
                      >
                        1-Click{chainBuyMode === 'instant' || oneClickSettings.lots > 1 ? ` · ${oneClickSettings.lots}L` : ''}
                      </button>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showOi}
                      onClick={() => setShowOi((v) => !v)}
                      title="Show / Hide Put & Call OI columns and depth bars"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                        showOi
                          ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)] border-[var(--nd-info)]/35'
                          : 'bg-[var(--nd-surface)] text-[var(--nd-muted)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)]'
                      }`}
                    >
                      <span>OI</span>
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showGreeks}
                      onClick={() => setShowGreeks((v) => !v)}
                      title="Toggle Greeks columns (IV, Delta, Theta)"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                        showGreeks
                          ? 'bg-[var(--nd-ink)] text-[var(--nd-surface)] border-[var(--nd-ink)]'
                          : 'bg-[var(--nd-surface)] text-[var(--nd-body)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)]'
                      }`}
                    >
                      <span>Greeks</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      title="1-Click lots, product, SL/Target & chain settings"
                      aria-label="1-Click and chain settings"
                      className={`p-1 rounded-md cursor-pointer transition-colors ${
                        chainBuyMode === 'instant'
                          ? 'text-[var(--nd-accent)] bg-[var(--nd-accent-soft)] hover:opacity-90'
                          : 'text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                      }`}
                    >
                      <Settings className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Compact Strike Filter + Jump-to-ATM Bar */}
                <div className="px-3 py-1.5 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] flex items-center gap-1.5 shrink-0">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={chainStrikeQuery}
                    onChange={(e) => setChainStrikeQuery(e.target.value)}
                    placeholder="Filter strike (e.g. 24500)..."
                    aria-label="Filter option chain strike"
                    className="nd-input flex-1 min-w-0 rounded-md px-2 py-1 text-[11px] font-mono tabular-nums"
                  />
                  {chainStrikeQuery && (
                    <button
                      type="button"
                      onClick={() => setChainStrikeQuery('')}
                      className="px-1.5 py-1 rounded text-[10px] font-medium text-[var(--nd-muted)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setChainStrikeQuery('');
                      window.requestAnimationFrame(() => {
                        atmRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      });
                    }}
                    title="Jump to At-The-Money (ATM) spot strike"
                    className="px-2 py-1 rounded-md border border-[var(--nd-accent)]/40 bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] text-[10px] font-semibold cursor-pointer hover:opacity-90 whitespace-nowrap"
                  >
                    ATM
                  </button>
                </div>

                {/* Compact Put/Call OI Sentiment Strip */}
                {showOi && (
                <div className="px-3 py-1.5 border-b border-[var(--nd-border)] bg-[var(--nd-surface)] space-y-1 shrink-0">
                  <div className="flex items-center justify-between text-[10px] font-medium">
                    <span className="text-[var(--nd-danger)] font-mono tabular-nums">
                      CE {formatOiCompact(chain.totalCallOi)} ({oiSentiment.callPct}%)
                    </span>
                    <span
                      className={`text-[10px] font-semibold ${
                        oiSentiment.bias === 'bullish'
                          ? 'text-[var(--nd-accent)]'
                          : oiSentiment.bias === 'bearish'
                          ? 'text-[var(--nd-danger)]'
                          : 'text-[var(--nd-muted)]'
                      }`}
                    >
                      {oiSentiment.bias === 'bullish'
                        ? 'Put Heavy · Bullish'
                        : oiSentiment.bias === 'bearish'
                        ? 'Call Heavy · Bearish'
                        : 'Balanced'}
                    </span>
                    <span className="text-[var(--nd-accent)] font-mono tabular-nums">
                      PE {formatOiCompact(chain.totalPutOi)} ({oiSentiment.putPct}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full overflow-hidden flex bg-[var(--nd-surface-hover)]">
                    <div
                      className="h-full bg-[#EB5B3C] transition-all duration-300"
                      style={{ width: `${oiSentiment.callPct}%` }}
                    />
                    <div
                      className="h-full bg-[#00B386] transition-all duration-300"
                      style={{ width: `${oiSentiment.putPct}%` }}
                    />
                  </div>
                  {chartCount > 1 && (
                    <div className="text-[10px] text-[var(--nd-info)] pt-0.5">
                      Click any CE/PE strike to load into pane: <b>{activePaneIndex === 0 ? 'Main' : `P${activePaneIndex + 1}`}</b>
                    </div>
                  )}
                </div>
                )}

                {snipperRecord && recentFundflowStrike !== null && (
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--nd-border)] bg-[var(--nd-amber-soft)] px-3 py-1 text-[10px] shrink-0">
                    <span className="font-semibold text-[var(--nd-amber)]">Fundflow · {snipperDateTag}</span>
                    <span className="font-mono tabular-nums text-[var(--nd-ink)]">{formatPrice(snipperRecord.fundFlow)}</span>
                    <span className="font-mono tabular-nums font-semibold text-[var(--nd-amber)]">Nearest {formatPrice(recentFundflowStrike)}</span>
                  </div>
                )}

                {instantNotice && (
                  <div
                    role="status"
                    className={`px-3 py-1.5 text-[10.5px] font-medium border-b shrink-0 ${
                      instantNotice.ok
                        ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] border-[var(--nd-accent)]/30'
                        : 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)] border-[var(--nd-danger)]/30'
                    }`}
                  >
                    {instantNotice.text}
                  </div>
                )}

                {/* Column Headers + Tabular Strike Matrix with ITM Shading, Inline OI Depth Bars & Hover-Only B/S */}
                <div className="flex-1 flex flex-col min-h-0 overflow-x-auto">
                  <div className={showGreeks ? (chainExpanded ? (showOi ? 'min-w-[800px]' : 'min-w-[680px]') : showOi ? 'min-w-[610px]' : 'min-w-[480px]') + ' flex-1 flex flex-col min-h-0' : 'flex-1 flex flex-col min-h-0'}>
                    {showGreeks ? (
                      <div
                        className={`grid ${chainExpanded ? '' : showOi ? 'grid-cols-[42px_40px_42px_66px_74px_92px_74px_66px_42px_40px_42px]' : 'grid-cols-[42px_40px_42px_78px_96px_78px_42px_40px_42px]'} items-center px-2 py-2 border-b border-[var(--nd-border)] text-[10px] text-[var(--nd-muted)] bg-[var(--nd-surface-muted)] font-semibold uppercase tracking-wide shrink-0`}
                        style={chainExpanded ? { gridTemplateColumns: chainGreeksGridTemplate } : undefined}
                      >
                        <span className="text-center">Θ</span>
                        <span className="text-center">Δ</span>
                        <span className="text-center">IV</span>
                        {showOi && <span className="text-right pr-2">CE OI</span>}
                        <span className="text-right pr-2">CE LTP</span>
                        <span className="text-center text-[var(--nd-ink)] normal-case font-semibold">{chain.expiryLabel}</span>
                        <span className="text-left pl-2">PE LTP</span>
                        {showOi && <span className="text-left pl-2">PE OI</span>}
                        <span className="text-center">IV</span>
                        <span className="text-center">Δ</span>
                        <span className="text-center">Θ</span>
                      </div>
                    ) : (
                      <div className={`grid ${showOi ? 'grid-cols-[1fr_1fr_100px_1fr_1fr]' : 'grid-cols-[1fr_108px_1fr]'} items-center px-2.5 py-2 border-b border-[var(--nd-border)] text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)] bg-[var(--nd-surface-muted)] shrink-0`}>
                        {showOi && <span className="text-right pr-2">Call OI</span>}
                        <span className="text-right pr-2">Call LTP</span>
                        <span className="text-center text-[var(--nd-ink)] normal-case font-semibold">{chain.expiryLabel}</span>
                        <span className="text-left pl-2">Put LTP</span>
                        {showOi && <span className="text-left pl-2">Put OI</span>}
                      </div>
                    )}

                    {/* Compact Tabular Strikes List */}
                    <div className="flex-1 overflow-y-auto divide-y divide-[var(--nd-border)]/70">
                      {chain.rows
                        .filter((r) => !chainStrikeQuery.trim() || String(r.strike).includes(chainStrikeQuery.trim()))
                        .map((row, idx, filteredRows) => {
                        const ceActive =
                          selectedInstrument.mode === 'option' &&
                          selectedInstrument.strike === row.strike &&
                          selectedInstrument.type === 'CE';
                        const peActive =
                          selectedInstrument.mode === 'option' &&
                          selectedInstrument.strike === row.strike &&
                          selectedInstrument.type === 'PE';
                        const cePct = row.ce.changePct ?? 0;
                        const pePct = row.pe.changePct ?? 0;
                        const ceOiBar = Math.max(3, Math.round((row.ce.oi / maxOi) * 100));
                        const peOiBar = Math.max(3, Math.round((row.pe.oi / maxOi) * 100));
                        const ceShare = Math.round((row.ce.oi / Math.max(1, row.ce.oi + row.pe.oi)) * 100);
                        const peShare = 100 - ceShare;
                        const isSupport = showMsr && row.strike === supportStrike;
                        const isResist = showMsr && row.strike === resistanceStrike;
                        const isMaxPain = showMsr && row.strike === chain.maxPain;
                        const isRecentFundflow = row.strike === recentFundflowStrike;
                        const isCeItm = row.strike < spotPrice;
                        const isPeItm = row.strike > spotPrice;
                        const showAtmHere =
                          !chainStrikeQuery.trim()
                            ? idx === atmInsertIndex
                            : idx > 0 && filteredRows[idx - 1].strike < spotPrice && row.strike >= spotPrice;

                        const rowBg =
                          ceActive || peActive
                            ? 'bg-[var(--nd-accent-soft)]'
                            : isRecentFundflow
                            ? 'bg-[var(--nd-amber-soft)]/55'
                            : row.isAtm
                            ? 'bg-[var(--nd-surface-hover)]/65'
                            : 'hover:bg-[var(--nd-surface-hover)]';

                        return (
                          <div key={row.strike}>
                            {showAtmHere && (
                              <div
                                ref={atmRowRef}
                                className="relative flex items-center justify-center py-1 bg-[var(--nd-surface-muted)] nd-divider-glow"
                              >
                                <div className="absolute inset-x-3 h-px bg-[var(--nd-accent)]/40" />
                                <div className="relative px-2.5 py-0.5 rounded-md bg-[var(--nd-ink)] text-[var(--nd-surface)] text-[10.5px] font-mono tabular-nums font-semibold shadow-sm">
                                  {formatPrice(spotPrice)}{' '}
                                  <span className="opacity-45 mx-1">|</span>
                                  <span className={spotChange >= 0 ? 'text-[#10B981]' : 'text-[#F87171]'}>
                                    {spotChange >= 0 ? '+' : ''}
                                    {spotChange.toFixed(2)} ({spotChangePct.toFixed(2)}%)
                                  </span>
                                </div>
                              </div>
                            )}

                            {showGreeks ? (
                              <div
                                className={`group grid ${chainExpanded ? '' : showOi ? 'grid-cols-[42px_40px_42px_66px_74px_92px_74px_66px_42px_40px_42px]' : 'grid-cols-[42px_40px_42px_78px_96px_78px_42px_40px_42px]'} items-center px-2 py-1.5 font-mono tabular-nums text-[10.5px] transition-colors ${rowBg}`}
                                style={chainExpanded ? { gridTemplateColumns: chainGreeksGridTemplate } : undefined}
                              >
                                <span className="text-center text-[9.5px] text-[var(--nd-muted)]" style={isCeItm ? { backgroundColor: 'var(--nd-itm-ce)' } : undefined}>{row.ce.theta.toFixed(1)}</span>
                                <span className="text-center text-[9.5px] text-[var(--nd-body)]" style={isCeItm ? { backgroundColor: 'var(--nd-itm-ce)' } : undefined}>{row.ce.delta.toFixed(2)}</span>
                                <span className="text-center text-[9.5px] text-[var(--nd-body)]" style={isCeItm ? { backgroundColor: 'var(--nd-itm-ce)' } : undefined}>{row.ce.iv.toFixed(1)}</span>
                                {showOi && (
                                  <div className="relative text-right pr-2 py-0.5 leading-tight overflow-hidden" style={isCeItm ? { backgroundColor: 'var(--nd-itm-ce)' } : undefined}>
                                    <span className="nd-oi-bar-ce absolute inset-y-0 right-0 pointer-events-none" style={{ width: `${ceOiBar}%` }} aria-hidden="true" />
                                    <div className="relative text-[10.5px] text-[var(--nd-ink)]">{formatOiCompact(row.ce.oi)}</div>
                                    <div className="relative text-[9px] text-[var(--nd-danger)]">{ceShare}%</div>
                                  </div>
                                )}
                                <div className="relative flex items-center justify-end pr-2 py-0.5" style={isCeItm ? { backgroundColor: 'var(--nd-itm-ce)' } : undefined}>
                                  <button
                                    type="button"
                                    onClick={() => handleSelectOptionStrike(row.strike, 'CE')}
                                    className="text-right cursor-pointer leading-tight"
                                  >
                                    <div className="text-[11px] font-medium text-[var(--nd-ink)]">₹{row.ce.ltp.toFixed(1)}</div>
                                    <div className={`text-[9px] ${cePct >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                      {cePct >= 0 ? '+' : ''}{cePct.toFixed(1)}%
                                    </div>
                                  </button>
                                  <div className="flex items-center gap-0.5 absolute left-0 pl-0.5 font-sans opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                                    <button
                                      type="button"
                                      title={`${chainBuyMode === 'instant' ? 'Instant' : 'Standard'} paper buy ${row.strike} CE`}
                                      aria-label={`${chainBuyMode === 'instant' ? 'Instant' : 'Standard'} paper buy ${row.strike} CE`}
                                      onClick={() => handleChainBuy(row.strike, 'CE')}
                                      className={`w-4 h-4 rounded text-white text-[9px] font-bold cursor-pointer active:scale-95 transition-transform shadow-sm ${chainBuyMode === 'instant' ? 'bg-[#00B386]' : 'bg-[#4F46E5]'}`}
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      title={`Sell ${row.strike} CE`}
                                      onClick={() => openOrderTicket(row.strike, 'CE', 'SELL')}
                                      className="w-4 h-4 rounded bg-[#EB5B3C] text-white text-[9px] font-bold cursor-pointer active:scale-95 transition-transform shadow-sm"
                                    >
                                      S
                                    </button>
                                  </div>
                                </div>

                                {/* Center Strike with Dual OI Bars & Flanking R/S/M/FF */}
                                <div className="flex flex-col items-center justify-center px-1">
                                  <span
                                    className={`text-[11px] font-semibold px-1.5 rounded ${
                                      isMaxPain
                                        ? 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'
                                        : isRecentFundflow
                                        ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)]'
                                        : 'text-[var(--nd-ink)]'
                                    }`}
                                  >
                                    {row.strike.toLocaleString('en-IN')}
                                  </span>
                                  <div className="mt-0.5 flex items-center gap-1 w-full justify-center">
                                    {isResist ? (
                                      <span className="text-[8px] font-sans font-bold text-[var(--nd-danger)] leading-none">R</span>
                                    ) : isRecentFundflow ? (
                                      <span className="text-[8px] font-sans font-bold text-[var(--nd-amber)] leading-none">FF</span>
                                    ) : (
                                      <span className="w-2" />
                                    )}
                                    {showOi && (
                                    <div className="w-11 h-[3px] flex items-center gap-0.5">
                                      <div className="flex-1 h-full flex justify-end bg-[var(--nd-surface-hover)] rounded-l overflow-hidden">
                                        <span className="h-full bg-[#EB5B3C]" style={{ width: `${ceOiBar}%` }} />
                                      </div>
                                      <div className="flex-1 h-full flex justify-start bg-[var(--nd-surface-hover)] rounded-r overflow-hidden">
                                        <span className="h-full bg-[#00B386]" style={{ width: `${peOiBar}%` }} />
                                      </div>
                                    </div>
                                    )}
                                    {isSupport ? (
                                      <span className="text-[8px] font-sans font-bold text-[var(--nd-accent)] leading-none">S</span>
                                    ) : isMaxPain ? (
                                      <span className="text-[8px] font-sans font-bold text-[var(--nd-amber)] leading-none">M</span>
                                    ) : (
                                      <span className="w-2" />
                                    )}
                                  </div>
                                </div>

                                <div className="relative flex items-center justify-start pl-2 py-0.5" style={isPeItm ? { backgroundColor: 'var(--nd-itm-pe)' } : undefined}>
                                  <button
                                    type="button"
                                    onClick={() => handleSelectOptionStrike(row.strike, 'PE')}
                                    className="text-left cursor-pointer leading-tight"
                                  >
                                    <div className="text-[11px] font-medium text-[var(--nd-ink)]">₹{row.pe.ltp.toFixed(1)}</div>
                                    <div className={`text-[9px] ${pePct >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                      {pePct >= 0 ? '+' : ''}{pePct.toFixed(1)}%
                                    </div>
                                  </button>
                                  <div className="flex items-center gap-0.5 absolute right-0 pr-0.5 font-sans opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                                    <button
                                      type="button"
                                      title={`${chainBuyMode === 'instant' ? 'Instant' : 'Standard'} paper buy ${row.strike} PE`}
                                      aria-label={`${chainBuyMode === 'instant' ? 'Instant' : 'Standard'} paper buy ${row.strike} PE`}
                                      onClick={() => handleChainBuy(row.strike, 'PE')}
                                      className={`w-4 h-4 rounded text-white text-[9px] font-bold cursor-pointer active:scale-95 transition-transform shadow-sm ${chainBuyMode === 'instant' ? 'bg-[#00B386]' : 'bg-[#4F46E5]'}`}
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      title={`Sell ${row.strike} PE`}
                                      onClick={() => openOrderTicket(row.strike, 'PE', 'SELL')}
                                      className="w-4 h-4 rounded bg-[#EB5B3C] text-white text-[9px] font-bold cursor-pointer active:scale-95 transition-transform shadow-sm"
                                    >
                                      S
                                    </button>
                                  </div>
                                </div>
                                {showOi && (
                                  <div className="relative text-left pl-2 py-0.5 leading-tight overflow-hidden" style={isPeItm ? { backgroundColor: 'var(--nd-itm-pe)' } : undefined}>
                                    <span className="nd-oi-bar-pe absolute inset-y-0 left-0 pointer-events-none" style={{ width: `${peOiBar}%` }} aria-hidden="true" />
                                    <div className="relative text-[10.5px] text-[var(--nd-ink)]">{formatOiCompact(row.pe.oi)}</div>
                                    <div className="relative text-[9px] text-[var(--nd-accent)]">{peShare}%</div>
                                  </div>
                                )}
                                <span className="text-center text-[9.5px] text-[var(--nd-body)]" style={isPeItm ? { backgroundColor: 'var(--nd-itm-pe)' } : undefined}>{row.pe.iv.toFixed(1)}</span>
                                <span className="text-center text-[9.5px] text-[var(--nd-body)]" style={isPeItm ? { backgroundColor: 'var(--nd-itm-pe)' } : undefined}>{row.pe.delta.toFixed(2)}</span>
                                <span className="text-center text-[9.5px] text-[var(--nd-muted)]" style={isPeItm ? { backgroundColor: 'var(--nd-itm-pe)' } : undefined}>{row.pe.theta.toFixed(1)}</span>
                              </div>
                            ) : (
                              <div
                                className={`group grid ${showOi ? 'grid-cols-[1fr_1fr_100px_1fr_1fr]' : 'grid-cols-[1fr_108px_1fr]'} items-center px-2.5 py-1.5 font-mono tabular-nums transition-colors ${rowBg}`}
                              >
                                {/* Call OI with Proportional Depth Bar */}
                                {showOi && (
                                  <div className="relative text-right pr-2 py-0.5 leading-tight overflow-hidden rounded-l-sm" style={isCeItm ? { backgroundColor: 'var(--nd-itm-ce)' } : undefined}>
                                    <span className="nd-oi-bar-ce absolute inset-y-0 right-0 pointer-events-none" style={{ width: `${ceOiBar}%` }} aria-hidden="true" />
                                    <div className="relative text-[11.5px] text-[var(--nd-ink)]">{formatOiCompact(row.ce.oi)}</div>
                                    <div className="relative text-[9.5px] text-[var(--nd-danger)]">{ceShare}%</div>
                                  </div>
                                )}

                                {/* Call LTP + Smooth Hover-Only B/S */}
                                <div className="relative flex items-center justify-end pr-2 py-0.5" style={isCeItm ? { backgroundColor: 'var(--nd-itm-ce)' } : undefined}>
                                  <button
                                    type="button"
                                    onClick={() => handleSelectOptionStrike(row.strike, 'CE')}
                                    className="text-right cursor-pointer leading-tight"
                                  >
                                    <div className="text-[11.5px] font-medium text-[var(--nd-ink)]">₹{row.ce.ltp.toFixed(1)}</div>
                                    <div className={`text-[9.5px] ${cePct >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                      {cePct >= 0 ? '+' : ''}{cePct.toFixed(1)}%
                                    </div>
                                  </button>
                                  <div className="flex items-center gap-0.5 absolute left-0 pl-0.5 font-sans opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                                    <button
                                      type="button"
                                      title={`${chainBuyMode === 'instant' ? 'Instant' : 'Standard'} paper buy ${row.strike} CE`}
                                      aria-label={`${chainBuyMode === 'instant' ? 'Instant' : 'Standard'} paper buy ${row.strike} CE`}
                                      onClick={() => handleChainBuy(row.strike, 'CE')}
                                      className={`w-4.5 h-4.5 rounded text-white text-[9.5px] font-bold cursor-pointer active:scale-95 transition-transform shadow-sm ${chainBuyMode === 'instant' ? 'bg-[#00B386] hover:bg-[#009A72]' : 'bg-[#4F46E5] hover:bg-[#4338CA]'}`}
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      title={`Sell ${row.strike} CE`}
                                      onClick={() => openOrderTicket(row.strike, 'CE', 'SELL')}
                                      className="w-4.5 h-4.5 rounded bg-[#EB5B3C] hover:bg-[#D44A2D] text-white text-[9.5px] font-bold cursor-pointer active:scale-95 transition-transform shadow-sm"
                                    >
                                      S
                                    </button>
                                  </div>
                                </div>

                                {/* Center Strike + Dual Bars */}
                                <div className="flex flex-col items-center justify-center px-1">
                                  <span
                                    className={`text-[11.5px] font-semibold px-1.5 rounded ${
                                      isMaxPain
                                        ? 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'
                                        : isRecentFundflow
                                        ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)]'
                                        : 'text-[var(--nd-ink)]'
                                    }`}
                                  >
                                    {row.strike.toLocaleString('en-IN')}
                                  </span>
                                  <div className="mt-0.5 flex items-center gap-1 w-full justify-center">
                                    {isResist ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[var(--nd-danger)] leading-none">R</span>
                                    ) : isRecentFundflow ? (
                                      <span className="text-[8px] font-sans font-bold text-[var(--nd-amber)] leading-none">FF</span>
                                    ) : (
                                      <span className="w-2.5" />
                                    )}
                                    {showOi && (
                                    <div className="w-11 h-[3px] flex items-center gap-0.5">
                                      <div className="flex-1 h-full flex justify-end bg-[var(--nd-surface-hover)] rounded-l overflow-hidden">
                                        <span className="h-full bg-[#EB5B3C]" style={{ width: `${ceOiBar}%` }} />
                                      </div>
                                      <div className="flex-1 h-full flex justify-start bg-[var(--nd-surface-hover)] rounded-r overflow-hidden">
                                        <span className="h-full bg-[#00B386]" style={{ width: `${peOiBar}%` }} />
                                      </div>
                                    </div>
                                    )}
                                    {isSupport ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[var(--nd-accent)] leading-none">S</span>
                                    ) : isMaxPain ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[var(--nd-amber)] leading-none">M</span>
                                    ) : (
                                      <span className="w-2.5" />
                                    )}
                                  </div>
                                </div>

                                {/* Put LTP + Smooth Hover-Only B/S */}
                                <div className="relative flex items-center justify-start pl-2 py-0.5" style={isPeItm ? { backgroundColor: 'var(--nd-itm-pe)' } : undefined}>
                                  <button
                                    type="button"
                                    onClick={() => handleSelectOptionStrike(row.strike, 'PE')}
                                    className="text-left cursor-pointer leading-tight"
                                  >
                                    <div className="text-[11.5px] font-medium text-[var(--nd-ink)]">₹{row.pe.ltp.toFixed(1)}</div>
                                    <div className={`text-[9.5px] ${pePct >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                      {pePct >= 0 ? '+' : ''}{pePct.toFixed(1)}%
                                    </div>
                                  </button>
                                  <div className="flex items-center gap-0.5 absolute right-0 pr-0.5 font-sans opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                                    <button
                                      type="button"
                                      title={`${chainBuyMode === 'instant' ? 'Instant' : 'Standard'} paper buy ${row.strike} PE`}
                                      aria-label={`${chainBuyMode === 'instant' ? 'Instant' : 'Standard'} paper buy ${row.strike} PE`}
                                      onClick={() => handleChainBuy(row.strike, 'PE')}
                                      className={`w-4.5 h-4.5 rounded text-white text-[9.5px] font-bold cursor-pointer active:scale-95 transition-transform shadow-sm ${chainBuyMode === 'instant' ? 'bg-[#00B386] hover:bg-[#009A72]' : 'bg-[#4F46E5] hover:bg-[#4338CA]'}`}
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      title={`Sell ${row.strike} PE`}
                                      onClick={() => openOrderTicket(row.strike, 'PE', 'SELL')}
                                      className="w-4.5 h-4.5 rounded bg-[#EB5B3C] hover:bg-[#D44A2D] text-white text-[9.5px] font-bold cursor-pointer active:scale-95 transition-transform shadow-sm"
                                    >
                                      S
                                    </button>
                                  </div>
                                </div>

                                {/* Put OI with Proportional Depth Bar */}
                                {showOi && (
                                  <div className="relative text-left pl-2 py-0.5 leading-tight overflow-hidden rounded-r-sm" style={isPeItm ? { backgroundColor: 'var(--nd-itm-pe)' } : undefined}>
                                    <span className="nd-oi-bar-pe absolute inset-y-0 left-0 pointer-events-none" style={{ width: `${peOiBar}%` }} aria-hidden="true" />
                                    <div className="relative text-[11.5px] text-[var(--nd-ink)]">{formatOiCompact(row.pe.oi)}</div>
                                    <div className="relative text-[9.5px] text-[var(--nd-accent)]">{peShare}%</div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {liveChainError && !liveChainLoading && (
                  <div role="status" className="flex items-center justify-between gap-2 border-t border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] px-3 py-1.5 text-[10.5px] leading-snug text-[var(--nd-amber)] shrink-0">
                    <span className="min-w-0 truncate">
                      Modelled chain (Upstox session expired).
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('snipper')}
                      className="shrink-0 font-semibold text-[var(--nd-amber)] hover:underline cursor-pointer"
                    >
                      Reconnect
                    </button>
                  </div>
                )}

                {/* Compact Footer: Paper execution and chain context */}
                <div className="px-3 py-1.5 border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[10px] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="inline-flex items-center gap-1 rounded bg-[var(--nd-accent-soft)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--nd-accent)] whitespace-nowrap"><Zap className="w-2.5 h-2.5" />Paper ready</span>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono text-[10px] text-[var(--nd-muted)] tabular-nums shrink-0">
                    <span className={isLiveOptionChain ? 'text-[var(--nd-accent)] font-semibold' : 'text-[var(--nd-muted)]'}>
                      {isLiveOptionChain ? 'Live' : 'Model'}
                    </span>
                    {isLiveOptionChain && (() => {
                      const openNow = isIstMarketOpenNow();
                      const label = !openNow
                        ? 'CLOSED'
                        : marketFeedStatus === 'live'
                        ? 'TICK LIVE'
                        : marketFeedStatus === 'polling'
                        ? 'REST LIVE'
                        : 'POLLING';
                      const liveTone = openNow && marketFeedStatus === 'live';
                      return (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                            !openNow
                              ? 'bg-[var(--qa-bg-secondary)] border border-[var(--qa-border)] text-[var(--qa-text-secondary)]'
                              : liveTone
                              ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                              : 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'
                          }`}
                          title={
                            !openNow
                              ? 'Market closed — showing last verified broker quotes.'
                              : marketFeedStatus === 'live'
                              ? 'Upstox WebSocket ticks are updating the option chain.'
                              : marketFeedStatus === 'polling'
                              ? 'Verified Upstox REST quote refresh is updating this chain while websocket authorization is throttled.'
                              : 'Showing the last verified quote while the Upstox WebSocket reconnects.'
                          }
                        >
                          {label}
                        </span>
                      );
                    })()}
                    <span>·</span>
                    <span>PCR {chain.pcr.toFixed(2)}</span>
                    <span>·</span>
                    <span>MP {chain.maxPain}</span>
                  </div>
                </div>
              </div>
            )}

            {/* 2. DETECTED BULL/BEAR TRAPS + ACTIONABLE CANDLE PATTERN SIGNALS */}
            {rightPanel === 'signals' && (
              <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
                {detectedTraps.length > 0 && (
                  <div className="space-y-1.5 pb-2 border-b border-[var(--nd-border)]">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[var(--nd-ink)]">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[var(--nd-danger)]" />
                        Liquidity Traps ({detectedTraps.length})
                      </span>
                      <span className="text-[10px] font-normal text-[var(--nd-muted)]">Sweep &amp; Rejection</span>
                    </div>
                    {detectedTraps.slice(0, 4).map((trap) => {
                      const isBearTrap = trap.kind === 'bear_trap';
                      return (
                        <div
                          key={trap.id}
                          className={`p-2 rounded-lg border text-[11px] space-y-1 ${
                            isBearTrap
                              ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]/35'
                              : 'bg-[var(--nd-danger-soft)] border-[var(--nd-danger)]/35'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-bold ${isBearTrap ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                              {trap.label} · {trap.levelLabel}
                            </span>
                            <span className="font-mono text-[10px] text-[var(--nd-body)]">
                              {trap.wickPct}% wick · {trap.volumeRatio}× vol
                            </span>
                          </div>
                          <p className="text-[10px] text-[var(--nd-body)] leading-relaxed">{trap.explanation}</p>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-mono text-[var(--nd-muted)]">
                              {formatIstDateTime(trap.time)}
                            </span>
                            <button
                              type="button"
                              onClick={() => focusBarIndex(trap.barIndex)}
                              className="nd-btn-secondary px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer"
                            >
                              Jump to Candle
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <section className="rounded-xl border border-[var(--nd-info)]/30 bg-[var(--nd-info-soft)]/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--nd-ink)]">Premium Sniper · PAPER replay</div>
                      <div className="text-[10px] text-[var(--nd-muted)]">Monitored contracts: {selectedRow.strike} CE/PE · expiry {chain.expiryDate} · Reference inputs: {snipperRecord?.ceStrike} CE / {snipperRecord?.peStrike} PE · completed synchronized candles only</div>
                    </div>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${sniperPairResult.readiness.ready ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'}`}>
                      {sniperPairResult.readiness.ready
                        ? `${sniperPairResult.readiness.commonBars} synced`
                        : sniperPairLoadState === 'loading'
                          ? 'Loading exact pair'
                          : sniperPairLoadState === 'error' || sniperPairLoadState === 'unavailable' || !snipperRecord
                            ? 'Blocked'
                            : 'Waiting for synchronized bars'}
                    </span>
                  </div>
                  {!sniperPairResult.readiness.ready && <p className="text-[10px] leading-relaxed text-[var(--nd-muted)]">{sniperPairResult.readiness.reason}</p>}
                  <div className="grid grid-cols-3 gap-1">
                    {sniperModeComparisons.map(({ mode, result, replay }) => <div key={mode} className={`rounded border p-1.5 ${mode === sniperSettings.strategyMode ? 'border-[var(--nd-info)]/50 bg-[var(--nd-info-soft)]' : 'border-[var(--nd-border)] bg-[var(--nd-surface)]'}`}>
                      <div className="text-[9px] font-semibold text-[var(--nd-body)]">{mode}</div>
                      <div className="text-[9px] text-[var(--nd-muted)]">{result.signals.length} signals · {replay.trades.length} trades</div>
                      <div className={`font-mono text-[10px] font-semibold tabular-nums ${replay.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>₹{replay.netPnlRs.toFixed(0)}</div>
                      {mode === 'AGGRESSIVE' && <div className="text-[8px] text-[var(--nd-amber)]">OHLC only · no intrabar replay</div>}
                    </div>)}
                  </div>
                  <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-2 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[10px] font-semibold text-[var(--nd-ink)]">Active Trade Management · PAPER replay</div>
                      <div className="flex gap-1">
                        <select aria-label="Profit protection policy" value={profitPolicy} onChange={(event) => setProfitPolicy(event.target.value as ProfitProtectionPolicy)} className="nd-input rounded px-1 py-1 text-[9px]"><option value="ORIGINAL_FIXED">Fixed SL / targets</option><option value="BREAK_EVEN">Cost-adjusted break-even</option><option value="TARGET_TRAIL">Target trailing</option><option value="ATR_TRAIL">ATR trailing</option><option value="SWING_LOW_TRAIL">Swing-low trailing</option><option value="REVERSAL_EXIT">Momentum deterioration</option></select>
                        <select aria-label="Opposite-side reversal policy" value={reversalPolicy} onChange={(event) => setReversalPolicy(event.target.value as ReversalPolicy)} className="nd-input rounded px-1 py-1 text-[9px]"><option value="HOLD_EXISTING">Hold existing</option><option value="EXIT_ON_CONFIRMED_REVERSAL">Exit on reversal</option><option value="EXIT_AND_REEVALUATE">Exit + reevaluate</option><option value="EXIT_ON_OWN_INVALIDATION">Own invalidation</option></select>
                      </div>
                    </div>
                    <details className="text-[9px] text-[var(--nd-muted)]"><summary className="cursor-pointer font-semibold text-[var(--nd-body)]">Exit thresholds</summary><div className="mt-1 grid grid-cols-3 gap-1">{([['Break-even at R', 'breakEvenAtR', 0.25, 5, 0.25], ['ATR period', 'atrPeriod', 2, 30, 1], ['ATR multiplier', 'atrMultiplier', 0.25, 5, 0.25], ['Swing lookback', 'swingLookback', 1, 20, 1], ['Max holding bars', 'maxHoldingBars', 1, 100, 1]] as const).map(([label, key, min, max, step]) => <label key={key}>{label}<input type="number" min={min} max={max} step={step} value={positionRiskSettings[key]} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && value >= min && value <= max) setPositionRiskSettings((current) => ({ ...current, [key]: value })); }} className="nd-input w-full rounded px-1 py-0.5 text-[9px]" /></label>)}</div><p className="mt-1 text-[8px]">Saved in this browser. Stops update after a completed candle and apply on the next candle.</p></details>
                    {managedSniperReplay.openPosition ? (() => { const position = managedSniperReplay.openPosition!; const oppositeSignal = sniperPairResult.signals.filter((signal) => signal.optionType !== position.side && !signal.provisional).at(-1); return <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[9px] text-[var(--nd-muted)] sm:grid-cols-4"><div><b className="text-[var(--nd-body)]">{selectedRow.strike} {position.side}</b> · entry {formatIstDateTime(position.entryTime)} @ ₹{position.entryPrice.toFixed(2)}</div><div>Mark ₹{position.currentPrice.toFixed(2)} · net open ₹{position.unrealizedNetPnlRs.toFixed(2)}</div><div>SL ₹{position.initialStop.toFixed(2)} → ₹{position.currentStop.toFixed(2)}{position.breakEvenActive ? ' · BE on' : ''}</div><div>T1 ₹{position.target1.toFixed(2)} · T2 ₹{position.target2.toFixed(2)} · T1 {position.target1Reached ? 'hit' : 'waiting'}</div><div>MFE {position.mfePoints.toFixed(2)} · MAE {position.maePoints.toFixed(2)} points</div><div>Opposite: {oppositeSignal ? `${oppositeSignal.optionType} confirmed ${formatIstDateTime(oppositeSignal.confirmationTime ?? oppositeSignal.timestamp)}` : 'no confirmed reversal'}</div><div>Exit eligible: {position.exitEligible ? 'yes' : 'no'} · reversal eligible: {position.reversalEligible ? 'yes' : 'no'}</div><div>Daily loss budget ₹{Math.max(0, sniperSettings.maximumDailyLossRs + Math.min(0, managedSniperReplay.netPnlRs)).toFixed(0)}</div></div>; })() : <div className="text-[9px] text-[var(--nd-muted)]">No position open at the end of the available replay · {managedSniperReplay.trades.length} completed · {managedSniperReplay.blockedSignals.length} blocked. {managedSniperReplay.trades.at(-1) ? `Last exit: ${managedSniperReplay.trades.at(-1)?.exitReason.replaceAll('_', ' ')} at ${formatIstDateTime(managedSniperReplay.trades.at(-1)!.exitTime)}.` : managedSniperReplay.note}</div>}
                    {managedSniperReplay.events.length > 0 && <div className="flex flex-wrap gap-1">{managedSniperReplay.events.slice(-8).map((event, index) => <span key={`${event.time}:${event.kind}:${index}`} className={`rounded px-1.5 py-0.5 text-[8px] ${event.kind === 'EXIT' || event.kind === 'REVERSAL_EXIT' ? 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]' : event.kind === 'ENTRY' ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-info-soft)] text-[var(--nd-info)]'}`}>{event.kind.replaceAll('_', ' ')} · {formatIstDateTime(event.time)} · ₹{event.price.toFixed(2)}</span>)}</div>}
                  </div>
                  {managedSniperReplay.trades.length > 0 && <div className="grid grid-cols-4 gap-1 rounded border border-[var(--nd-border)] bg-[var(--nd-surface)] p-1.5 text-center text-[9px] font-mono tabular-nums"><div><div className="font-sans text-[var(--nd-muted)]">Managed net</div><b className={managedSniperReplay.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>₹{managedSniperReplay.netPnlRs.toFixed(0)}</b></div><div><div className="font-sans text-[var(--nd-muted)]">Trades</div><b className="text-[var(--nd-ink)]">{managedSniperReplay.trades.length}</b></div><div><div className="font-sans text-[var(--nd-muted)]">Max DD</div><b className="text-[var(--nd-danger)]">₹{managedSniperReplay.maxDrawdownRs.toFixed(0)}</b></div><div><div className="font-sans text-[var(--nd-muted)]">Costs</div><b className="text-[var(--nd-ink)]">₹{(managedSniperReplay.totalBrokerageRs + managedSniperReplay.totalSlippageRs + managedSniperReplay.totalStatutoryChargesRs).toFixed(0)}</b></div></div>}
                  <div className="grid grid-cols-5 gap-1 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-2 text-center font-mono tabular-nums">
                    <div><div className="font-sans text-[9px] text-[var(--nd-muted)]">Signals</div><div className="text-[11px] font-semibold text-[var(--nd-ink)]">{sniperPairResult.signals.length}</div></div>
                    <div><div className="font-sans text-[9px] text-[var(--nd-muted)]">Paper trades</div><div className="text-[11px] font-semibold text-[var(--nd-ink)]">{sniperPairBacktest.trades.length}</div></div>
                    <div><div className="font-sans text-[9px] text-[var(--nd-muted)]">Net P&amp;L*</div><div className={`text-[11px] font-semibold ${sniperPairBacktest.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>₹{sniperPairBacktest.netPnlRs.toFixed(0)}</div></div>
                    <div><div className="font-sans text-[9px] text-[var(--nd-muted)]">Win rate</div><div className="text-[11px] font-semibold text-[var(--nd-ink)]">{sniperPairBacktest.winRatePct.toFixed(0)}%</div></div>
                    <div><div className="font-sans text-[9px] text-[var(--nd-muted)]">Max DD</div><div className="text-[11px] font-semibold text-[var(--nd-danger)]">₹{sniperPairBacktest.maxDrawdownRs.toFixed(0)}</div></div>
                  </div>
                  {sniperPairBacktest.trades.slice(-4).reverse().map((trade) => {
                    const sourceSignal = sniperPairResult.signals.find((signal) => signal.id === trade.signalId);
                    return <div key={`${trade.signalId}:${trade.entryTime}`} className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-2 text-[9px] text-[var(--nd-muted)]">
                      <div className="flex items-center justify-between gap-1 font-semibold text-[var(--nd-body)]">
                        <span>{sourceSignal?.strike ?? selectedRow.strike} {trade.optionType} · {trade.exitReason.toUpperCase()}</span>
                        <span className={trade.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>₹{trade.netPnlRs.toFixed(0)}</span>
                      </div>
                      <div>Entry {formatIstDateTime(trade.entryTime)} ₹{trade.entryPrice.toFixed(2)}</div>
                      <div>Exit {formatIstDateTime(trade.exitTime)} ₹{trade.exitPrice.toFixed(2)} · MFE {trade.mfePoints.toFixed(2)} · MAE {trade.maePoints.toFixed(2)}</div>
                    </div>;
                  })}
                  {sniperPairResult.signals.slice(-8).reverse().map((signal) => (
                    <div key={signal.id} className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-semibold text-[var(--nd-ink)]">{signal.type.replaceAll('_', ' ')}</span>
                        <span className="flex items-center gap-1"><span className={`rounded px-1.5 py-0.5 text-[8px] font-semibold ${signal.type === 'SNIPER_INVALIDATED' ? 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]' : signal.provisional ? 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]' : 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'}`}>{signal.type === 'SNIPER_INVALIDATED' ? 'INVALIDATED' : signal.provisional ? 'EARLY WARNING' : 'CONFIRMED'}</span><span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${signal.optionType === 'CE' ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'}`}>BUY {signal.optionType} · {signal.strike}</span></span>
                      </div>
                      <div className="text-[9px] text-[var(--nd-muted)]">Setup {formatIstDateTime(signal.setupDetectedAt)} · candle {formatIstDateTime(signal.setupCandleOpenTime)} · {signal.provisional ? `PROVISIONAL tick ${formatIstDateTime(signal.timestamp)}` : `confirmed ${formatIstDateTime(signal.confirmationTime ?? signal.timestamp)} · delay ${signal.confirmationDelaySeconds}s`} · {signal.expiry} · SNIPER {signal.sniperLevel.toFixed(2)}</div>
                      <p className="text-[10px] leading-relaxed text-[var(--nd-body)]">{signal.confirmationReason}</p>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[9px] text-[var(--nd-muted)]">Spot trigger ₹{signal.triggerPrice.toFixed(2)} · Spot SL ₹{signal.invalidationLevel.toFixed(2)} · Spot T1 ₹{signal.target1Price.toFixed(2)} · Spot T2 ₹{signal.targetPrice.toFixed(2)} · opposite {signal.oppositeOption.optionType} {signal.oppositeOption.changePct3Bars.toFixed(1)}%</span>
                        <button type="button" onClick={() => jumpToSniperPairSignal(signal)} className="nd-btn-secondary shrink-0 rounded px-2 py-1 text-[9px] font-semibold cursor-pointer">Jump</button>
                      </div>
                    </div>
                  ))}
                  {sniperPairResult.readiness.ready && sniperPairResult.signals.length === 0 && <p className="text-[10px] text-[var(--nd-muted)]">No confirmed synchronized setup on the completed candles.</p>}
                  <p className="text-[9px] leading-relaxed text-[var(--nd-muted)]">Replay: next candle open, 0.10 point slippage each way, ₹30 per order; estimated NSE exchange, SEBI, stamp duty, STT and GST charges are deducted separately. Same-bar stop/target resolves to stop. Broker rounding may differ; historical results are not a guarantee.</p>
                </section>

                {actionableSignals.length === 0 ? (
                  <p className="text-xs text-[#7C7E8C] py-8 text-center">
                    No reversal candle patterns detected on this window yet.
                  </p>
                ) : (
                  actionableSignals.map((sig) => {
                    const isCe = sig.optionType === 'CE';
                    return (
                      <div
                        key={sig.id}
                        className="nd-card-interactive p-3 rounded-xl space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-[var(--nd-ink)]">{sig.pattern}</div>
                            <div className="text-[10px] text-[var(--nd-muted)] font-mono">
                              HISTORICAL SIGNAL · setup {formatIstDateTime(sig.time)} · eligible {formatIstDateTime(sig.optionEntryTime)} · exact option candle
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                              isCe ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
                            }`}
                          >
                            {sig.strike} {sig.optionType}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono tabular-nums bg-[var(--nd-surface-muted)] rounded-lg p-2">
                          <div>
                            <div className="text-[var(--nd-muted)] font-sans">Entry</div>
                            <div className="font-semibold text-[var(--nd-ink)]">₹{sig.optionEntry.toFixed(1)}</div>
                          </div>
                          <div>
                            <div className="text-[var(--nd-muted)] font-sans">SL</div>
                            <div className="font-semibold text-[var(--nd-danger)]">₹{sig.optionSl.toFixed(1)}</div>
                          </div>
                          <div>
                            <div className="text-[var(--nd-muted)] font-sans">Target</div>
                            <div className="font-semibold text-[var(--nd-accent)]">₹{sig.optionTarget1.toFixed(1)}</div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[10px] text-[var(--nd-muted)] font-mono tabular-nums">
                          <span>Risk ₹{sig.riskRsPerLot}/lot ({sig.lotSize})</span>
                          <span>Δ {sig.delta} · 1:{sig.rrRatio}</span>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => focusBarIndex(sig.barIndex)}
                            className="nd-btn-secondary py-1.5 text-[11px] font-medium rounded-lg cursor-pointer"
                          >
                            View Chart
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openOrderTicket(sig.strike, sig.optionType, 'BUY', {
                                suggestedSl: sig.optionSl,
                                suggestedTarget: sig.optionTarget1,
                                signalReason: `${sig.pattern} (${sig.optionType})`,
                              })
                            }
                            className={`py-1.5 text-[11px] font-semibold text-white rounded-lg cursor-pointer transition-opacity hover:opacity-90 ${
                              isCe ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-danger)]'
                            }`}
                          >
                            Trade {sig.optionType}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* 3. LIVE UPSTOX POSITIONS */}
            {rightPanel === 'positions' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {positions.length === 0 ? (
                  <div className="py-10 text-center space-y-1">
                    <p className="text-xs font-medium text-[var(--nd-ink)]">No open Upstox positions</p>
                    <p className="text-[11px] text-[var(--nd-muted)]">
                      Trades placed from the Chain or Signals panel will appear live here.
                    </p>
                  </div>
                ) : (
                  positions.map((p) => (
                    <div key={`${p.instrumentToken}-${p.product}`} className="nd-card-interactive p-3 rounded-lg space-y-1">
                      <div className="flex justify-between text-xs font-semibold text-[var(--nd-ink)]">
                        <span className="truncate">{p.tradingSymbol}</span>
                        <span className={`font-mono tabular-nums ${p.pnl >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                          {formatInr(p.pnl)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
                        <span>Qty {p.quantity} ({p.product})</span>
                        <span>Avg fill ₹{p.averagePrice.toFixed(2)} · Current LTP ₹{p.lastPrice.toFixed(2)}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 4. LIVE UPSTOX ORDER BOOK */}
            {rightPanel === 'orders' && (
              <div className="flex min-h-0 flex-1 flex-col bg-[var(--nd-canvas)]">
                <div className="shrink-0 border-b border-[var(--nd-border)] bg-[var(--nd-surface)] px-3.5 pt-2.5 pb-2.5">
                  <div className="mb-2.5 flex items-end justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-semibold tracking-[-0.01em] text-[var(--nd-ink)]">Today’s order book</h3>
                      <p className="mt-0.5 text-[10.5px] text-[var(--nd-muted)]">Broker updates automatically while this panel is open.</p>
                    </div>
                    <span className={`shrink-0 text-[10px] font-medium ${orderStreamState === 'live' ? 'text-[var(--nd-accent)]' : orderStreamState === 'connecting' || orderStreamState === 'reconnecting' || accountLoading ? 'text-[var(--nd-info)]' : accountError ? 'text-[var(--nd-danger)]' : 'text-[var(--nd-amber)]'}`}>
                      {orderStreamState === 'live' ? 'Live updates' : orderStreamState === 'connecting' ? 'Connecting…' : orderStreamState === 'reconnecting' ? 'Reconnecting…' : accountError ? 'Needs attention' : 'Polling fallback'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 divide-x divide-[var(--nd-border)] rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]">
                    {[
                      { label: 'Orders', value: orderCounts.all, tone: 'text-[var(--nd-ink)]' },
                      { label: 'Active', value: orderCounts.active, tone: 'text-[var(--nd-amber)]' },
                      { label: 'Complete', value: orderCounts.complete, tone: 'text-[var(--nd-accent)]' },
                    ].map((item) => (
                      <div key={item.label} className="px-2.5 py-1.5">
                        <div className="text-[10px] text-[var(--nd-muted)]">{item.label}</div>
                        <div className={`mt-0.5 text-base font-semibold leading-none font-mono tabular-nums ${item.tone}`}>{item.value}</div>
                      </div>
                    ))}
                  </div>

                  <label className="mt-2.5 flex h-8 items-center gap-2 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] px-2.5 text-[var(--nd-muted)] focus-within:border-[var(--nd-accent)]">
                    <Search className="h-3.5 w-3.5 shrink-0" />
                    <input
                      value={orderQuery}
                      onChange={(event) => setOrderQuery(event.target.value)}
                      placeholder="Search symbol, order ID, side…"
                      aria-label="Search orders"
                      className="min-w-0 flex-1 bg-transparent text-xs text-[var(--nd-ink)] outline-none placeholder:text-[var(--nd-muted)]"
                    />
                    {orderQuery && <button type="button" onClick={() => setOrderQuery('')} className="rounded px-1 text-[10px] text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] cursor-pointer">Clear</button>}
                  </label>

                  <div className="mt-2.5 grid grid-cols-4 gap-0.5 rounded-lg bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] p-0.5" role="tablist" aria-label="Filter orders">
                    {([
                      ['all', 'All', orderCounts.all],
                      ['active', 'Active', orderCounts.active],
                      ['complete', 'Complete', orderCounts.complete],
                      ['attention', 'Attention', orderCounts.attention],
                    ] as const).map(([id, label, count]) => (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={orderFilter === id}
                        onClick={() => setOrderFilter(id)}
                        className={`flex min-w-0 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium transition-colors cursor-pointer ${orderFilter === id ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'}`}
                      >
                        <span className="truncate">{label}</span>
                        <span className="font-mono tabular-nums opacity-80">{count}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  {accountError ? (
                    <div className="rounded-xl border border-[var(--nd-danger)]/35 bg-[var(--nd-surface)] p-4">
                      <div className="text-xs font-semibold text-[var(--nd-danger)]">Order book could not refresh</div>
                      <p className="mt-1 text-[11px] leading-5 text-[var(--nd-body)]">{accountError}</p>
                      <button type="button" onClick={() => void loadAccountData()} className="nd-btn-primary mt-3 rounded-md px-3 py-1.5 text-[11px] font-semibold cursor-pointer">Try again</button>
                    </div>
                  ) : orders.length === 0 ? (
                    <div className="flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--nd-border-strong)] bg-[var(--nd-surface)] px-5 text-center">
                      <div className="grid h-9 w-9 place-items-center rounded-full bg-[var(--nd-surface-muted)] text-[var(--nd-muted)]"><FileText className="h-4 w-4" /></div>
                      <p className="mt-2.5 text-xs font-semibold text-[var(--nd-ink)]">No orders for this session</p>
                      <p className="mt-1 max-w-[230px] text-[11px] leading-5 text-[var(--nd-muted)]">Orders from Upstox will appear here with their current fill and status.</p>
                      <button type="button" onClick={() => void loadAccountData()} className="nd-btn-secondary mt-3 rounded-md px-3 py-1.5 text-[11px] font-semibold cursor-pointer">Refresh order book</button>
                    </div>
                  ) : visibleOrders.length === 0 ? (
                    <div className="py-10 text-center">
                      <p className="text-xs font-semibold text-[var(--nd-ink)]">No matching orders</p>
                      <p className="mt-1 text-[11px] text-[var(--nd-muted)]">Change the filter or search another order.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {visibleOrders.map((order) => {
                        const group = orderGroup(order.status);
                        const timestamp = Date.parse(order.orderTimestamp);
                        const timeLabel = Number.isFinite(timestamp)
                          ? new Date(timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
                          : 'Time unavailable';
                        return (
                          <article key={order.orderId} className="nd-card-interactive overflow-hidden rounded-lg">
                            <div className="flex gap-2.5 p-2.5">
                              <div className={`w-0.5 shrink-0 rounded-full ${group === 'complete' ? 'bg-[var(--nd-accent)]' : group === 'attention' ? 'bg-[var(--nd-danger)]' : group === 'active' ? 'bg-[var(--nd-amber)]' : 'bg-[var(--nd-muted)]'}`} />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-semibold tracking-[-0.01em] text-[var(--nd-ink)]">{order.tradingSymbol}</div>
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${order.transactionType === 'BUY' ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'}`}>{order.transactionType}</span>
                                      <span className="text-[10px] text-[var(--nd-muted)]">{order.product}</span>
                                    </div>
                                  </div>
                                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold capitalize ${orderStatusTone(order.status)}`}>{order.status.toLowerCase().replace(/_/g, ' ')}</span>
                                </div>

                                <div className="mt-3 grid grid-cols-3 border-t border-[#F0F2F5] pt-2.5">
                                  <div>
                                    <div className="text-[9px] text-[#98A1AE]">Quantity</div>
                                    <div className="mt-0.5 text-[11px] font-semibold tabular-nums text-[#344054]">{order.quantity}</div>
                                  </div>
                                  <div>
                                      <div className="text-[9px] text-[#98A1AE]">{group === 'complete' ? 'Fill' : 'Limit / request'}</div>
                                      <div className="mt-0.5 text-[11px] font-semibold tabular-nums text-[#344054]">{group === 'complete' && Number(order.averagePrice) > 0 ? formatInr(Number(order.averagePrice)) : order.orderType === 'MARKET' || order.price <= 0 ? 'Market' : formatInr(order.price)}</div>
                                      {group === 'complete' && Number(order.averagePrice) > 0 && order.price > 0 && Math.abs(order.price - Number(order.averagePrice)) >= 0.01 && <div className="mt-0.5 text-[9px] text-[#98A1AE]">Requested {formatInr(order.price)}</div>}
                                  </div>
                                  <div>
                                    <div className="text-[9px] text-[#98A1AE]">Order type</div>
                                    <div className="mt-0.5 text-[11px] font-semibold text-[#344054]">{order.orderType}</div>
                                  </div>
                                </div>

                                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#F0F2F5] pt-2 text-[9px] text-[#98A1AE]">
                                  <span>{timeLabel}</span>
                                  <span className="truncate font-mono">ID {order.orderId}</span>
                                </div>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 5. 5-DAY HIGH / LOW */}
            {rightPanel === 'levels' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#7C7E8C] pb-1">
                  <span>Click any day to highlight</span>
                  {highlightedDayKey && (
                    <button
                      type="button"
                      onClick={() => setHighlightedDayKey(null)}
                      className="text-[#00B386] font-medium cursor-pointer"
                    >
                      All
                    </button>
                  )}
                </div>
                {activeDailyLevels.map((d) => {
                  const selected = highlightedDayKey === d.dateKey;
                  return (
                    <button
                      key={d.dateKey}
                      type="button"
                      onClick={() => setHighlightedDayKey(selected ? null : d.dateKey)}
                      className={`w-full p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        selected ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]' : 'bg-[var(--nd-surface)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)]'
                      }`}
                    >
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[var(--nd-ink)]">{d.label}</span>
                        <span className="font-mono text-[var(--nd-muted)] tabular-nums">{d.rangePts.toFixed(1)} pts</span>
                      </div>
                      <div className="mt-1 flex justify-between text-xs font-mono tabular-nums">
                        <span className="text-[var(--nd-accent)]">High {d.high.toFixed(2)}</span>
                        <span className="text-[var(--nd-danger)]">Low {d.low.toFixed(2)}</span>
                      </div>
                    </button>
                  );
                })}
                <div className="pt-2 border-t border-[var(--nd-border)] text-[11px] text-[var(--nd-muted)]">
                  OI Levels: S {supportStrike} · R {resistanceStrike} · MP {chain.maxPain} ({formatOiCompact(chain.totalPutOi)} PE / {formatOiCompact(chain.totalCallOi)} CE)
                </div>
              </div>
            )}

            {/* 6. 3 TREND STRATEGIES */}
            {rightPanel === 'strategies' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                <div className="space-y-2">
                  {TREND_STRATEGY_IDS.map((id) => {
                    const meta = STRATEGY_META[id];
                    const active = enabledStrategies.includes(id);
                    const stat = backtest.byStrategy.find((s) => s.strategyId === id);
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onToggleStrategy(id)}
                        className={`w-full p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          active ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]' : 'bg-[var(--nd-surface)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-[var(--nd-ink)]">{meta.shortName}</span>
                          <span className="text-[11px] font-mono text-[var(--nd-body)] tabular-nums">
                            {stat && stat.trades > 0 ? `${stat.winRate.toFixed(0)}% WR` : '—'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--nd-muted)]">
                          {meta.category} · Target {meta.expectedRR}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('backtest')}
                  className="nd-btn-primary w-full py-2 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Open Historical Backtest
                </button>
              </div>
            )}
          </aside>
        )}

        {/* Signature Groww Far-Right Vertical Icon Rail */}
        {!fullscreen && (
          <nav
            aria-label="Terminal tools"
            className="w-[56px] shrink-0 bg-[var(--nd-surface)] border-l border-[var(--nd-border)] flex flex-col items-center justify-between py-2 select-none z-20"
          >
            <div className="flex flex-col items-center gap-1 w-full px-1">
              {([
                { id: 'positions' as const, label: 'Positions', Icon: Briefcase, count: positions.length },
                { id: 'chain' as const, label: symbolMeta.hasOptions ? 'Chain' : 'Info', Icon: Layers, count: 0 },
                { id: 'orders' as const, label: 'Orders', Icon: FileText, count: orders.length },
                { id: 'signals' as const, label: 'Signals', Icon: Zap, count: actionableSignals.length },
                { id: 'levels' as const, label: '5D H/L', Icon: BarChart2, count: 0 },
                { id: 'strategies' as const, label: 'Trend', Icon: TrendingUp, count: 0 },
              ]).map(({ id, label, Icon, count }) => {
                const active = rightPanel === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      const next = active ? null : id;
                      setRightPanel(next);
                      setLayoutMode(next === null ? 'wide' : 'standard');
                    }}
                    title={active ? `Hide ${label}` : `Open ${label}`}
                    className={`relative w-full py-2 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                        : 'text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    <Icon className="w-4 h-4 stroke-[1.75]" />
                    <span className="text-[9.5px] font-medium leading-none tracking-tight whitespace-nowrap">
                      {label}
                    </span>
                    {count > 0 && (
                      <span
                        className={`absolute top-1 right-1 min-w-[14px] h-[14px] px-0.5 rounded-full text-[8.5px] font-mono font-bold tabular-nums flex items-center justify-center text-white ${
                          id === 'signals' ? 'bg-[var(--nd-info)]' : 'bg-[var(--nd-accent)]'
                        }`}
                      >
                        {count > 99 ? '99+' : count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Bottom Pinned Layout Selector */}
            <div className="relative w-full px-1" ref={railLayoutRef}>
              <button
                type="button"
                onClick={() => setRailLayoutOpen((v) => !v)}
                title="Switch chart layout"
                className={`w-full py-2 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  railLayoutOpen
                    ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                    : 'text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                }`}
              >
                <LayoutGrid className="w-4 h-4 stroke-[1.75]" />
                <span className="text-[9.5px] font-medium leading-none">Layout</span>
              </button>
              {railLayoutOpen && (
                <div className="nd-pop-in absolute bottom-0 right-[60px] w-48 p-1.5 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl shadow-xl z-50 space-y-0.5 text-xs">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">
                    Chart Split
                  </div>
                  {([
                    { cnt: 1 as const, label: '1 Single Chart' },
                    { cnt: 2 as const, label: '2 Side-by-Side' },
                    { cnt: 3 as const, label: '3 Grid (Main + 2)' },
                    { cnt: 4 as const, label: '4 Quad Grid' },
                  ]).map((opt) => (
                    <button
                      key={opt.cnt}
                      type="button"
                      onClick={() => {
                        setFundFlowLayoutActive(false);
                        setChartCount(opt.cnt);
                        if (opt.cnt === 1) setActivePaneIndex(0);
                        setRailLayoutOpen(false);
                        window.setTimeout(() => {
                          const c = chartContainerRef.current;
                          if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
                            chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
                          }
                          requestAnimationFrame(drawOverlays);
                        }, 140);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                        chartCount === opt.cnt
                          ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] font-semibold'
                          : 'text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </nav>
        )}

      </div>

      {/* Floating Groww Order Ticket connected to live Upstox order placement */}
      {orderDraft && (
        <OrderTicketModal
          draft={orderDraft}
          onClose={() => setOrderDraft(null)}
          onNavigateSettings={() => { setOrderDraft(null); onNavigateTab('settings'); }}
          onOrderPlaced={() => {
            setOrderDraft(null);
            // Show the canonical durable position immediately after a paper
            // fill. The signal ledger is observation-only and does not prove
            // that the execution lifecycle completed.
            onNavigateTab('positions');
          }}
        />
      )}

      {/* Chain & 1-Click Quick Order Settings Modal */}
      {settingsOpen && (
        <ChainSettingsModal
          showMsr={showMsr}
          onToggleMsr={() => setShowMsr((v) => !v)}
          showGreeks={showGreeks}
          onToggleGreeks={() => setShowGreeks((v) => !v)}
          oneClick={oneClickSettings}
          onChangeOneClick={handleChangeOneClick}
          lotSize={activeLotSize}
          symbolShortName={symbolMeta.shortName}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* Bilingual Chart Signal Definitions Modal (English + తెలుగు) */}
      {guideModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setGuideModalOpen(false)}
        >
          <div
            className="nd-pop-in w-full max-w-2xl max-h-[82vh] bg-[var(--nd-surface)] rounded-2xl border border-[var(--nd-border)] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[var(--nd-border)] flex items-center justify-between bg-[var(--nd-surface-muted)]">
              <div>
                <h2 className="text-sm font-bold text-[var(--nd-ink)]">
                  Chart Signal Dictionary · సిగ్నల్ అర్థాలు (English + తెలుగు)
                </h2>
                <p className="text-[11px] text-[var(--nd-muted)]">
                  Hover any Option Chain strike row to reveal instant Buy (B) and Sell (S) buttons.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideModalOpen(false)}
                aria-label="Close signal guide"
                className="p-1.5 rounded-lg text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2 border-b border-[var(--nd-border)]">
              <input
                type="text"
                value={guideQuery}
                onChange={(e) => setGuideQuery(e.target.value)}
                placeholder="Search tag or meaning (e.g. ENG+, Hammer, POC, తెలుగు)..."
                className="nd-input w-full px-3 py-1.5 text-xs rounded-lg focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
              {filteredGuideItems.map((item) => {
                const badgeClass =
                  item.bias === 'CE'
                    ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] border-[var(--nd-accent)]/35'
                    : item.bias === 'PE'
                    ? 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)] border-[var(--nd-danger)]/35'
                    : item.bias === 'Level'
                    ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)] border-[var(--nd-info)]/35'
                    : 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)] border-[var(--nd-amber)]/35';
                return (
                  <div
                    key={item.tag}
                    className="nd-card-interactive p-2.5 rounded-lg space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold shrink-0 ${badgeClass}`}>
                          {item.tag}
                        </span>
                        <span className="text-xs font-semibold text-[var(--nd-ink)] truncate">{item.title}</span>
                      </div>
                      <span className="text-[9px] font-bold uppercase text-[var(--nd-muted)] shrink-0">{item.bias}</span>
                    </div>
                    <p className="text-[11px] text-[var(--nd-body)] leading-snug">{item.meaningEn}</p>
                    <p className="text-[11px] text-[var(--nd-info)] leading-snug">{item.meaningTe}</p>
                    <div className="pt-1 border-t border-[var(--nd-border)] space-y-0.5 text-[10px]">
                      <div className="text-[var(--nd-accent)] font-medium">Action: {item.actionEn}</div>
                      <div className="text-[var(--nd-muted)]">{item.actionTe}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
