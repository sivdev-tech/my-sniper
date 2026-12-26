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
  Settings,
  MousePointer2,
  Minus,
  Square,
  Ruler,
  Undo2,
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
import { OrderTicketModal } from './OrderTicketModal';
import { ChainSettingsModal } from './ChainSettingsModal';
import { MiniChartPane, type AssignedOptionContract } from './MiniChartPane';
import { detectMarketTraps } from '../engine/traps';
import {
  deriveSnipperRecord,
  readSnipperFormula,
  SNIPPER_FACTOR,
  SNIPPER_FORMULA_EVENT,
  squareTradeLevels,
  type SnipperFormulaId,
  type SnipperRecord,
} from '../engine/snipper';
import { SIGNAL_GUIDE_ITEMS } from '../data/signalGuide';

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
  onNavigateTab: (tab: 'backtest' | 'strategies' | 'algo' | 'snipper' | 'news') => void;
  fullscreen?: boolean;
  onFullscreenChange?: (next: boolean) => void;
  tradingMode?: 'paper' | 'live';
  onRequestModeChange?: (mode: 'paper' | 'live') => void;
}

type RightPanelMode = 'chain' | 'signals' | 'positions' | 'orders' | 'levels' | 'strategies' | null;

const IST_OFFSET_SEC = 5.5 * 3600;
const TIMEFRAMES: TimeframeId[] = ['5m', '15m', '1h', '1d'];
const RANGES: RangeId[] = ['5d', '1mo', '3mo', '6mo', '1y'];
const DRAWING_COLORS = ['#5367F5', '#00B386', '#EB5B3C', '#D97706', '#1E2233', '#9333EA'];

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
  onRequestModeChange,
}: GrowwTerminalProps) {
  const symbolMeta = SYMBOL_CATALOG[symbol];
  const activeQuote = quotes.find((q) => q.id === symbol) ?? null;
  const [snipperFormula, setSnipperFormula] = useState<SnipperFormulaId>(readSnipperFormula);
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

  const fallbackExpiry = useMemo(() => getUpcomingExpiries()[0], []);

  // Live Upstox Option Chain (auto resolves real nearest expiry + real lot size for F&O indices only)
  const [liveChain, setLiveChain] = useState<OptionChainSnapshot | null>(null);
  const [liveChainLoading, setLiveChainLoading] = useState(false);
  const [liveChainError, setLiveChainError] = useState('');

  useEffect(() => {
    setLiveChain(null);
    if (!symbolMeta.hasOptions) {
      setLiveChainLoading(false);
      setLiveChainError('');
      return;
    }
    let active = true;
    const loadChain = async (initial = false) => {
      if (initial) setLiveChainLoading(true);
      try {
        const resp = await fetch(
          `/api/upstox/options?symbol=${encodeURIComponent(symbol)}&expiry=auto`
        );
        const json = (await resp.json()) as {
          connected?: boolean;
          error?: string;
          chain?: OptionChainSnapshot;
        };
        if (active) {
          if (resp.ok && json.connected && json.chain) {
            setLiveChain(json.chain);
            setLiveChainError('');
          } else {
            setLiveChain(null);
            setLiveChainError(json.error ?? `Upstox returned HTTP ${resp.status}.`);
          }
        }
      } catch {
        if (active) {
          setLiveChain(null);
          setLiveChainError('Could not reach the Upstox option feed.');
        }
      } finally {
        if (active && initial) setLiveChainLoading(false);
      }
    };
    loadChain(true);
    const id = window.setInterval(() => loadChain(false), 3000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [symbol, symbolMeta.hasOptions]);

  const spotPrice =
    activeQuote?.live && activeQuote.price > 0
      ? activeQuote.price
      : liveChain?.spotPrice ?? spotCandles[spotCandles.length - 1]?.close ?? symbolMeta.basePrice;
  const spotChange = activeQuote?.live ? activeQuote.change : 0;
  const spotChangePct = activeQuote?.live ? activeQuote.changePct : 0;
  const prevSpotClose = spotPrice - spotChange;

  const fallbackChain = useMemo(
    () => buildOptionChain(symbol, spotPrice, fallbackExpiry, 'modelled_from_spot', prevSpotClose),
    [symbol, spotPrice, fallbackExpiry, prevSpotClose]
  );

  const chain = liveChain ?? fallbackChain;
  const isLiveOptionChain = chain.source === 'upstox_live';
  const activeLotSize = chain.lotSize ?? symbolMeta.lotSize;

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
  const [showMsr, setShowMsr] = useState(true);
  const [showGreeks, setShowGreeks] = useState(false);
  const [showOi, setShowOi] = useState(true);
  const [newsPulse, setNewsPulse] = useState<{
    verdict: string;
    bullishPct: number;
    bearishPct: number;
    netScore: number;
    totalArticles: number;
  } | null>(null);
  const [plainMode, setPlainMode] = useState(false);
  const [showTraps, setShowTraps] = useState(true);
  const [showSnipperLevels, setShowSnipperLevels] = useState(true);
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
  const [instantTrade, setInstantTrade] = useState(false);
  const [instantLots, setInstantLots] = useState(1);
  const [instantNotice, setInstantNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const indicatorsMenuRef = useRef<HTMLDivElement>(null);
  const [symbolMenuOpen, setSymbolMenuOpen] = useState(false);
  const symbolMenuRef = useRef<HTMLDivElement>(null);
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [guideQuery, setGuideQuery] = useState('');
  const [chartMode, setChartMode] = useState<'engine' | 'tradingview'>('engine');
  const [showPatternsOnChart, setShowPatternsOnChart] = useState(false);
  const [priceScaleMode, setPriceScaleMode] = useState<'normal' | 'log' | 'pct'>('normal');
  const [autoScale, setAutoScale] = useState(true);
  const [highlightedDayKey, setHighlightedDayKey] = useState<string | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const [istClock, setIstClock] = useState('');

  // Keyboard shortcuts: F = Fullscreen toggle, E = Plain Mode (Eye) toggle, Escape = Exit fullscreen/menus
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
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Enter' && curvePointsRef.current.length >= 2) {
        e.preventDefault();
        const pts = curvePointsRef.current;
        persistDrawings([
          ...drawingsRef.current,
          { id: `dr-${Date.now()}`, tool: 'curve', p1: pts[0], points: pts, color: '#5367F5', lineWidth: 2, lineStyle: 'solid' },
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
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen, onFullscreenChange, fundFlowMenuOpen, railLayoutOpen, layoutMenuOpen, indicatorsOpen, symbolMenuOpen, symbol]);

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

  const loadAccountData = useCallback(async () => {
    setAccountLoading(true);
    try {
      const [pRes, oRes] = await Promise.all([
        fetch('/api/upstox/positions'),
        fetch('/api/upstox/orders'),
      ]);
      if (pRes.ok) {
        const pj = (await pRes.json()) as { positions?: UpstoxPositionRecord[] };
        setPositions(pj.positions ?? []);
      }
      if (oRes.ok) {
        const oj = (await oRes.json()) as { orders?: UpstoxOrderRecord[] };
        setOrders(oj.orders ?? []);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setAccountLoading(false);
    }
  }, []);

  useEffect(() => {
    if (rightPanel === 'positions' || rightPanel === 'orders') {
      loadAccountData();
    }
  }, [rightPanel, loadAccountData]);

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
  const drawingsRef = useRef<ManualDrawing[]>([]);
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
  }, [storageKey]);

  const persistDrawings = (next: ManualDrawing[]) => {
    drawingsRef.current = next;
    setDrawings(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  };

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
        color: '#5367F5',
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

  // Actionable CE / PE Option Signals derived from Morning Star, Evening Star, Hammer, Shooting Star, Engulfing!
  const spotPatterns = useMemo(() => detectCandlePatterns(spotCandles), [spotCandles]);
  const optionPatterns = useMemo(
    () => (selectedInstrument.mode === 'option' ? detectCandlePatterns(optionCandles) : []),
    [selectedInstrument.mode, optionCandles]
  );
  const actionableSignals = useMemo(
    () => buildActionableOptionSignals(spotCandles, chain, activeLotSize),
    [spotCandles, chain, activeLotSize]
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

  const activeCandles = selectedInstrument.mode === 'option' ? optionCandles : spotCandles;
  const activeDailyLevels =
    selectedInstrument.mode === 'option'
      ? optionDailyLevels
      : dailyLevels.filter((level) => level.rank <= 2);
  const activeEma20 = selectedInstrument.mode === 'option' ? optEma20 : ema20;
  const activeEma50 = selectedInstrument.mode === 'option' ? optEma50 : ema50;
  const activeVwap = selectedInstrument.mode === 'option' ? optVwap : vwap;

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
  const centerTag = trackedSnipper ? `SNIPPER ${trackedSnipper.centerLabel}` : 'SNIPPER Pivot';
  const fundflowLines = useMemo(
    () =>
      trackedSnipper && snipperRecord
        ? trackedSnipper.potential === 'CE'
          ? [
              { price: trackedSnipper.high1, label: 'H1 T2', color: '#047857', rgb: '4, 120, 87', dash: [], width: 1.6 },
              { price: trackedSnipper.high2, label: 'H2 T1', color: '#00B386', rgb: '0, 179, 134', dash: [], width: 1.9 },
              { price: trackedSnipper.center, label: centerTag, color: '#4F46E5', rgb: '79, 70, 229', dash: [], width: 1.4 },
              { price: trackedSnipper.low2, label: 'L2 SL', color: '#EB5B3C', rgb: '235, 91, 60', dash: [], width: 1.8 },
              { price: trackedSnipper.low1, label: 'L1', color: '#B91C1C', rgb: '185, 28, 28', dash: [], width: 1.6 },
            ]
          : trackedSnipper.potential === 'PE'
          ? [
              { price: trackedSnipper.high1, label: 'H1', color: '#B91C1C', rgb: '185, 28, 28', dash: [], width: 1.6 },
              { price: trackedSnipper.high2, label: 'H2 SL', color: '#EB5B3C', rgb: '235, 91, 60', dash: [], width: 1.8 },
              { price: trackedSnipper.center, label: centerTag, color: '#4F46E5', rgb: '79, 70, 229', dash: [], width: 1.4 },
              { price: trackedSnipper.low2, label: 'L2 T1', color: '#00B386', rgb: '0, 179, 134', dash: [], width: 1.9 },
              { price: trackedSnipper.low1, label: 'L1 T2', color: '#047857', rgb: '4, 120, 87', dash: [], width: 1.6 },
            ]
          : [
              { price: trackedSnipper.high1, label: 'H1', color: '#047857', rgb: '4, 120, 87', dash: [], width: 1.6 },
              { price: trackedSnipper.high2, label: 'H2', color: '#00B386', rgb: '0, 179, 134', dash: [], width: 1.8 },
              { price: trackedSnipper.center, label: centerTag, color: '#4F46E5', rgb: '79, 70, 229', dash: [], width: 1.4 },
              { price: trackedSnipper.low2, label: 'L2', color: '#EB5B3C', rgb: '235, 91, 60', dash: [], width: 1.8 },
              { price: trackedSnipper.low1, label: 'L1', color: '#B91C1C', rgb: '185, 28, 28', dash: [], width: 1.6 },
            ]
        : [],
    [trackedSnipper, snipperRecord, centerTag]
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

  // Instant 1-click option trade executor (fires live Upstox market order when Instant Trade is ON)
  const executeInstantTrade = async (
    strike: number,
    optionType: 'CE' | 'PE',
    side: 'BUY' | 'SELL'
  ) => {
    const row = chain.rows.find((r) => r.strike === strike) ?? selectedRow;
    const leg = optionType === 'CE' ? row.ce : row.pe;
    if (!leg.instrumentKey) {
      setInstantNotice({ ok: false, text: `No live Upstox key for ${strike} ${optionType}. Connect Upstox on SNIPPER tab.` });
      window.setTimeout(() => setInstantNotice(null), 4000);
      return;
    }
    const qty = Math.max(1, instantLots) * activeLotSize;
    try {
      const resp = await fetch('/api/upstox/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmed: true,
          instrumentToken: leg.instrumentKey,
          quantity: qty,
          transactionType: side,
          orderType: 'MARKET',
          product: 'I',
          price: 0,
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; orderId?: string; error?: string };
      if (!resp.ok || !json.ok) {
        setInstantNotice({ ok: false, text: json.error ?? 'Order rejected by Upstox.' });
      } else {
        setInstantNotice({
          ok: true,
          text: `${side} ${qty} ${strike} ${optionType} sent (#${json.orderId ?? 'OK'})`,
        });
        loadAccountData();
      }
    } catch {
      setInstantNotice({ ok: false, text: 'Network error sending instant order.' });
    }
    window.setTimeout(() => setInstantNotice(null), 4500);
  };

  // Open Order Ticket helper (routes to instant execution when Instant Mode is ON)
  const openOrderTicket = (
    strike: number,
    optionType: 'CE' | 'PE',
    side: 'BUY' | 'SELL',
    extra?: { suggestedSl?: number; suggestedTarget?: number; signalReason?: string },
    bypassInstant = false
  ) => {
    if (instantTrade && !bypassInstant && !extra?.suggestedSl) {
      void executeInstantTrade(strike, optionType, side);
      return;
    }
    const row = chain.rows.find((r) => r.strike === strike) ?? selectedRow;
    const leg = optionType === 'CE' ? row.ce : row.pe;
    setOrderDraft({
      symbol,
      contractLabel: `${symbolMeta.shortName} ${chain.expiryLabel} ${row.strike} ${
        optionType === 'CE' ? 'Call' : 'Put'
      }`,
      instrumentKey: leg.instrumentKey,
      strike: row.strike,
      optionType,
      side,
      ltp: leg.ltp,
      bid: leg.bid,
      ask: leg.ask,
      changePct: leg.changePct,
      lotSize: activeLotSize,
      suggestedSl: extra?.suggestedSl,
      suggestedTarget: extra?.suggestedTarget,
      signalReason: extra?.signalReason,
    });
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
      borderColor?: string
    ) => {
      const tw = ctx.measureText(text).width;
      const padX = 7;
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
      let y = Math.max(22, Math.min(plotHeight - 8, rawY));
      for (let i = 0; i < 10; i++) {
        const hit = usedRightYs.find((prev) => Math.abs(prev - y) < 20);
        if (hit === undefined) break;
        y = y < plotHeight / 2 ? hit + 20 : hit - 20;
        y = Math.max(22, Math.min(plotHeight - 8, y));
      }
      usedRightYs.push(y);
      return y;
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

    // Fixed Range Volume Profile (FRVP) with Buy/Sell split + solid POC/VAH/VAL lines
    if ((st.showFrvp || st.overlays.volumeProfile) && st.candles.length > 5) {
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
          { price: frvp.poc, label: `POC ${frvp.poc.toFixed(1)}`, color: '#4338CA', bg: '#E0E7FF', border: '#A5B4FC', width: 1.7 },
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
        ctx.setLineDash(isCenter ? [6, 3] : []);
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
          : level.color === '#047857' || level.color === '#00B386'
          ? 'rgba(236, 253, 245, 0.97)'
          : 'rgba(254, 242, 242, 0.97)';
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

    // Dated High & Low Lines — Clean Groww style (Today + Prev Day by default, or focused day)
    if (st.overlays.dailyLevels && st.dailyLevels.length > 0) {
      const ordered = [...st.dailyLevels]
        .filter((d) => (st.highlightedDayKey ? d.dateKey === st.highlightedDayKey : d.rank <= 2))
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
          ctx.setLineDash(day.rank === 1 || isHl ? [] : [5, 4]);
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
          color: '#5367F5',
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
          color: '#5367F5',
        },
        true
      );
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

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00B386',
      downColor: '#EB5B3C',
      borderVisible: false,
      wickUpColor: '#00B386',
      wickDownColor: '#EB5B3C',
      priceFormat: { type: 'price', precision: 2, minMove: 0.05 },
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

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: rect.width, height: rect.height });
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
      chart.remove();
    };
  }, [chartMode]);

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
    if (
      activeCandles.length > 0 &&
      !focusedSignal &&
      !focusedTrade &&
      lastViewportKeyRef.current !== viewportKey
    ) {
      lastViewportKeyRef.current = viewportKey;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, activeCandles.length - 115),
        to: activeCandles.length + 8,
      });
    }

    requestAnimationFrame(drawOverlays);
  }, [
    activeCandles,
    activeEma20,
    activeEma50,
    activeVwap,
    signals,
    enabledStrategies,
    optionPatterns,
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
          series.createPriceLine({ price: squareLevels.target1, color: '#059669', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Target 1' }),
          series.createPriceLine({ price: squareLevels.target2, color: '#047857', lineWidth: 2, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Target 2' }),
          series.createPriceLine({ price: squareLevels.stop1, color: '#DC2626', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Stop 1' }),
          series.createPriceLine({ price: squareLevels.stop2, color: '#B91C1C', lineWidth: 2, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Stop 2' }),
        ];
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
            axisLabelVisible: true,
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
  }, [chartMode, plainMode, showSnipperLevels, showSnipperOptionMark, trackedSnipper?.sniper, trackedSnipper?.potential, squareLevels?.target1, squareLevels?.target2, squareLevels?.stop1, squareLevels?.stop2, snipperDateTag, selectedInstrument.type, selectedInstrument.mode, selectedInstrument.strike, symbol, activePairHighlight]);

  useEffect(() => {
    if (chartMode === 'engine') requestAnimationFrame(drawOverlays);
  }, [highlightedDayKey, overlays, activeDailyLevels, focusedSignal, focusedTrade, chartMode, showMsr, drawings, selectedDrawingId, draftStart, draftCursor, curvePoints, fundflowLines, showSnipperLevels, syncedCrosshair, showFrvp, frvpRange, frvpAnchorStart, frvpHover, fairValueGaps, plainMode]);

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
    const widgetHost = document.createElement('div');
    widgetHost.className = 'tradingview-widget-container__widget h-full w-full';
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
    container.appendChild(script);
    return () => {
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
        color: '#5367F5',
        lineWidth: 2,
        lineStyle: 'solid',
      };
      persistDrawings([...drawingsRef.current, created]);
      setSelectedDrawingId(created.id);
      setActiveTool('cursor');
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
        color: '#5367F5',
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
    if (activeTool === 'curve' && curvePoints.length > 0) {
      const pt = getPointFromEvent(e);
      if (pt) setDraftCursor(pt);
      return;
    }
    if (!draftStart || activeTool === 'cursor' || activeTool === 'hline') return;
    const pt = getPointFromEvent(e);
    if (pt) setDraftCursor(pt);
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

  const handleRemovePane = (paneIdx: 1 | 2 | 3) => {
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

  const isRangeDisabled = (r: RangeId) => {
    if (timeframe === '5m' && (r === '3mo' || r === '6mo' || r === '1y')) return true;
    if (timeframe === '15m' && (r === '6mo' || r === '1y')) return true;
    if (timeframe === '1h' && r === '1y') return true;
    return false;
  };

  const focusBarIndex = (barIndex: number) => {
    if (!chartRef.current || spotCandles.length === 0) return;
    setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, barIndex - 26),
      to: Math.min(spotCandles.length + 6, barIndex + 18),
    });
    requestAnimationFrame(drawOverlays);
  };

  const atmInsertIndex = chain.rows.findIndex((r) => r.strike > spotPrice);
  const panelWidthClass =
    layoutMode === 'split'
      ? rightPanel === 'chain' && showGreeks
        ? 'w-[650px] max-w-[54vw]'
        : rightPanel === 'chain'
        ? 'w-[450px] max-w-[44vw]'
        : 'w-[376px] max-w-[40vw]'
      : rightPanel === 'chain' && showGreeks
      ? 'w-[640px] max-w-[54vw]'
      : rightPanel === 'chain'
      ? 'w-[436px] max-w-[44vw]'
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
          ? 'fixed inset-0 z-50 flex flex-col h-screen w-screen bg-white overflow-hidden'
          : 'flex flex-col h-[calc(100vh-60px)] min-h-[580px] bg-white overflow-hidden relative'
      }
    >
      {/* Groww Top Live Market Ticker Strip — hidden in Fullscreen Hide-All mode */}
      {!fullscreen && (
      <div className="h-9 px-3 border-b border-[#ECEDF0] bg-white flex items-center gap-3 overflow-x-auto no-scrollbar text-xs font-mono tabular-nums">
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
              onClick={() => onSymbolChange(q.id as SymbolId)}
              className={`flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer px-2 py-0.5 rounded transition-colors ${
                isCurrent ? 'bg-[#EBFCF7] text-[#1E2233] font-semibold' : 'text-[#44475B] hover:bg-[#F3F4F6]'
              }`}
            >
              <span
                aria-label={q.live ? 'Live quote' : 'Fallback price'}
                title={q.live ? 'Live market quote' : 'Live quote unavailable; fallback price shown'}
                className={`h-1.5 w-1.5 rounded-full ${q.live ? 'bg-[#00B386]' : 'bg-[#D97706]'}`}
              />
              <span className="font-sans font-semibold">{q.label}</span>
              <span>{formatPrice(q.price)}</span>
              <span className={up ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>
                {up ? '+' : ''}
                {q.change.toFixed(2)} ({up ? '+' : ''}
                {q.changePct.toFixed(2)}%)
              </span>
            </button>
          );
        })}
      </div>
      )}

      {/* Main Groww Split Terminal Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT: Primary White TradingView Chart + Vertical Drawing Toolbar */}
        <div className="flex-1 min-w-0 flex flex-col border-r border-[#ECEDF0]">
          {/* Chart Toolbar */}
          <div className="h-11 px-3 border-b border-[#ECEDF0] bg-white flex items-center justify-between gap-2 relative z-30">
            <div className="flex items-center gap-2 min-w-0">
              {/* Clickable Symbol Switcher Dropdown */}
              <div className="relative" ref={symbolMenuRef}>
                <button
                  type="button"
                  onClick={() => setSymbolMenuOpen((v) => !v)}
                  className="flex items-center gap-1 px-2 py-1 rounded-md border border-[#ECEDF0] bg-[#F8F9FB] hover:bg-[#EBFCF7] hover:border-[#00D09C]/60 text-xs font-semibold text-[#1E2233] cursor-pointer transition-colors max-w-[230px]"
                  title="Switch market symbol (Indices, VIX, Crude Oil, Gold, USD/INR)"
                >
                  <span className="truncate">{activeTitle}</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[#667085]" />
                </button>

                {symbolMenuOpen && (
                  <div className="absolute top-9 left-0 w-72 p-2 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-50 space-y-2">
                    {selectedInstrument.mode === 'option' && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
                          setSymbolMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#EBFCF7] text-[#008B68] text-xs font-semibold text-left hover:bg-[#D4F6EC] cursor-pointer"
                      >
                        ← Back to {symbolMeta.displayName} Spot
                      </button>
                    )}

                    <div>
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
                        F&O Indices (Option Chain)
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
                              onClick={() => {
                                onSymbolChange(id);
                                setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
                                setSymbolMenuOpen(false);
                              }}
                              className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs cursor-pointer ${
                                active ? 'bg-[#EBFCF7] text-[#008B68] font-semibold' : 'hover:bg-[#F8F9FB] text-[#1E2233]'
                              }`}
                            >
                              <div className="text-left">
                                <div>{SYMBOL_CATALOG[id].shortName}</div>
                                <div className="text-[10px] text-[#7C7E8C] font-normal">Lot {SYMBOL_CATALOG[id].lotSize}</div>
                              </div>
                              <div className="text-right font-mono tabular-nums">
                                <div>{formatPrice(price)}</div>
                                <div className={`text-[10px] ${pct >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}`}>
                                  {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="border-t border-[#ECEDF0] pt-1.5">
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
                        Volatility & Macro Watch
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
                              onClick={() => {
                                onSymbolChange(id);
                                setSymbolMenuOpen(false);
                              }}
                              className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs cursor-pointer ${
                                active ? 'bg-[#EEF2FF] text-[#4338CA] font-semibold' : 'hover:bg-[#F8F9FB] text-[#1E2233]'
                              }`}
                            >
                              <div className="text-left">
                                <div>{SYMBOL_CATALOG[id].displayName}</div>
                                <div className="text-[10px] text-[#7C7E8C] font-normal capitalize">{SYMBOL_CATALOG[id].category}</div>
                              </div>
                              <div className="text-right font-mono tabular-nums">
                                <div>{formatPrice(price)}</div>
                                <div className={`text-[10px] ${pct >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}`}>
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
              {historySource && (
                <span
                  title={`Chart candle source: ${historySource.replaceAll('_', ' ')}`}
                  className={`rounded px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap ${
                    historySource === 'upstox_live' || historySource === 'yahoo_live'
                      ? 'bg-[#E9F8F2] text-[#008C6A]'
                      : 'bg-[#FFF5E8] text-[#9A5B00]'
                  }`}
                >
                  {historySource === 'upstox_live'
                    ? 'Upstox candles'
                    : historySource === 'yahoo_live'
                    ? 'Yahoo candles'
                    : historySource === 'calibrated_archive'
                    ? 'Archive candles'
                    : 'CSV candles'}
                </span>
              )}
              {showSnipperOptionMark && (
                <span className="px-2 py-0.5 text-[10px] font-semibold text-[#008C6A] bg-[#E9F8F2] rounded whitespace-nowrap shrink-0">
                  {snipperDateTag} SNIPPER {trackedSnipper?.sniper.toFixed(3)}
                </span>
              )}
              {selectedInstrument.mode === 'option' && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' })
                  }
                  className="px-2 py-0.5 text-[11px] font-medium text-[#008B68] bg-[#EBFCF7] rounded hover:bg-[#D4F6EC] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Spot Chart
                </button>
              )}

              <span className="text-[#E5E7EB]" aria-hidden="true">|</span>

              <div className="flex items-center gap-0.5">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => onTimeframeChange(tf)}
                    className={`px-2 py-1 text-xs font-mono rounded cursor-pointer whitespace-nowrap shrink-0 ${
                      timeframe === tf
                        ? 'bg-[#EBFCF7] text-[#008B68] font-semibold'
                        : 'text-[#44475B] hover:bg-[#F3F4F6]'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>

              <span className="text-[#E5E7EB]" aria-hidden="true">|</span>

              {/* Indicators Popover */}
              <div className="relative" ref={indicatorsMenuRef}>
                <button
                  type="button"
                  onClick={() => setIndicatorsOpen((v) => !v)}
                  className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#44475B] hover:bg-[#F3F4F6] rounded cursor-pointer whitespace-nowrap shrink-0"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Indicators</span>
                  <ChevronDown className="w-3 h-3" />
                </button>

                {indicatorsOpen && (
                  <div className="absolute top-9 left-0 w-64 p-2 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-50 space-y-1.5 text-xs">
                    {onSetOverlays && (
                      <div className="p-1 bg-[#F3F4F6] rounded-lg grid grid-cols-3 gap-0.5 text-[10px] font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            setPlainMode(false);
                            setShowFrvp(false);
                            setShowPatternsOnChart(false);
                            setShowTraps(true);
                            setShowMsr(true);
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
                          className="py-1 rounded-md hover:bg-white text-[#1E2233] cursor-pointer transition-colors"
                        >
                          Clean
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPlainMode(false);
                            setShowFrvp(false);
                            setShowPatternsOnChart(false);
                            setShowTraps(true);
                            setShowMsr(true);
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
                          className="py-1 rounded-md hover:bg-white text-[#008B68] cursor-pointer transition-colors"
                        >
                          FVG + H/L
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
                          className="py-1 rounded-md hover:bg-white text-[#4338CA] cursor-pointer transition-colors"
                        >
                          Full Pro
                        </button>
                      </div>
                    )}
                    <div className="space-y-0.5 pt-0.5">
                    {[
                      { label: 'SNIPPER Levels (H1/H2/L1/L2)', checked: showSnipperLevels, toggle: () => setShowSnipperLevels((v) => !v) },
                      { label: 'Dated High / Low', checked: overlays.dailyLevels, toggle: () => onToggleOverlay('dailyLevels') },
                      { label: 'Fair Value Gaps (FVG)', checked: overlays.fvg, toggle: () => onToggleOverlay('fvg') },
                      { label: 'Bull / Bear Traps', checked: showTraps, toggle: () => setShowTraps((v) => !v) },
                      { label: 'Max Pain / S / R', checked: showMsr, toggle: () => setShowMsr((v) => !v) },
                      { label: 'CE/PE Pattern Signals', checked: showPatternsOnChart, toggle: () => setShowPatternsOnChart((v) => !v) },
                      { label: 'Trend Order Blocks', checked: overlays.orderBlocks, toggle: () => onToggleOverlay('orderBlocks') },
                      { label: 'Fixed Range Vol Profile', checked: showFrvp, toggle: () => setShowFrvp((v) => !v) },
                      { label: 'Volume Bars', checked: overlays.volume, toggle: () => onToggleOverlay('volume') },
                      { label: 'EMA 20 / 9', checked: overlays.ema20, toggle: () => onToggleOverlay('ema20') },
                      { label: 'EMA 50 / 21', checked: overlays.ema50, toggle: () => onToggleOverlay('ema50') },
                      { label: 'Session VWAP', checked: overlays.vwap, toggle: () => onToggleOverlay('vwap') },
                      { label: 'Strategy Signals', checked: overlays.signals, toggle: () => onToggleOverlay('signals') },
                    ].map((opt) => (
                      <label
                        key={opt.label}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[#F8F9FB] cursor-pointer text-[#1E2233]"
                      >
                        <span>{opt.label}</span>
                        <input
                          type="checkbox"
                          checked={opt.checked}
                          onChange={opt.toggle}
                          className="w-3.5 h-3.5 accent-[#00B386] cursor-pointer"
                        />
                      </label>
                    ))}
                    </div>
                  </div>
                )}
              </div>

              <span className="text-[#E5E7EB] hidden lg:inline" aria-hidden="true">|</span>

              {/* Quick Controls: SNIPPER, FVG, Traps, FRVP, Anchor */}
              <div className="hidden lg:flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setPlainMode(false);
                    setShowSnipperLevels((v) => !v);
                  }}
                  title="Toggle SNIPPER Fundflow markings (H1, H2, Pivot, L2, L1)"
                  className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap transition-colors ${
                    showSnipperLevels && !plainMode
                      ? 'bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]'
                      : 'text-[#667085] hover:bg-[#F3F4F6]'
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
                  className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap transition-colors ${
                    overlays.fvg && !plainMode
                      ? 'bg-[#EBFCF7] text-[#008B68] border border-[#00B386]/40'
                      : 'text-[#667085] hover:bg-[#F3F4F6]'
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
                  className={`flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap transition-colors ${
                    showTraps && !plainMode
                      ? 'bg-[#FEF2F0] text-[#C94126] border border-[#F8B4AA]'
                      : 'text-[#667085] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <AlertTriangle className="w-3 h-3" />
                  <span>Traps</span>
                  {detectedTraps.length > 0 && (
                    <span className="font-mono text-[9px] px-1 rounded bg-white/80">
                      {detectedTraps.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlainMode(false);
                    setShowFrvp((v) => !v);
                  }}
                  title="Toggle Fixed Range Volume Profile (FRVP)"
                  className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap ${
                    showFrvp && !plainMode ? 'bg-[#E0E7FF] text-[#4338CA]' : 'text-[#667085] hover:bg-[#F3F4F6]'
                  }`}
                >
                  FRVP
                </button>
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
                    className={`px-1.5 py-1 text-[10px] font-medium rounded border cursor-pointer whitespace-nowrap ${
                      frvpPicking
                        ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                        : frvpRange
                        ? 'bg-[#EEF2FF] text-[#4338CA] border-[#A5B4FC]'
                        : 'text-[#667085] border-[#ECEDF0] hover:bg-[#F3F4F6]'
                    }`}
                  >
                    {frvpPicking
                      ? frvpAnchorStart === null
                        ? 'Click Start'
                        : 'Click End'
                      : frvpRange
                      ? 'Clear'
                      : 'Anchor'}
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* One-Click Fund Flow 3-Layout Explorer (Top: Index, Bottom: CE & PE) */}
              <div className="relative" ref={fundFlowMenuRef}>
                <button
                  type="button"
                  onClick={() => setFundFlowMenuOpen((v) => !v)}
                  title="One-click Fund Flow 3-layout: Index Spot + Call (CE) + Put (PE)"
                  className={`flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    fundFlowLayoutActive
                      ? 'bg-[#EEF2FF] text-[#3730A3] border-[#A5B4FC]'
                      : 'bg-white text-[#1E2233] border-[#D0D5DD] hover:bg-[#F5F7FF]'
                  }`}
                >
                  <Compass className="w-3.5 h-3.5 text-[#4F46E5]" />
                  <span>Fund Flow</span>
                  <ChevronDown className="w-3 h-3 text-[#667085]" />
                </button>
                {fundFlowMenuOpen && (
                  <div className="absolute top-9 right-0 w-60 p-1.5 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-50 space-y-1 text-xs">
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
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
                          className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[#EEF2FF] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <div>
                            <div className="font-semibold text-[#1E2233]">{SYMBOL_CATALOG[sid].shortName}</div>
                            <div className="text-[10px] text-[#667085]">
                              {rec ? `FF ${rec.fundFlow.toLocaleString('en-IN')} · ${rec.date.slice(5)}` : 'Uses ATM strike'}
                            </div>
                          </div>
                          <span className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA]">
                            Open 3
                          </span>
                        </button>
                      );
                    })}
                    {chartCount > 1 && (
                      <div className="border-t border-[#ECEDF0] pt-1 mt-1">
                        <button
                          type="button"
                          onClick={() => {
                            handleRemovePane((chartCount - 1) as 1 | 2 | 3);
                            setFundFlowMenuOpen(false);
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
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
                  className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-semibold rounded-md border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    newsPulse.verdict.toLowerCase().includes('bull')
                      ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0] hover:bg-[#D1FAE5]'
                      : newsPulse.verdict.toLowerCase().includes('bear')
                      ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA] hover:bg-[#FEE2E2]'
                      : 'bg-[#F8F9FB] text-[#44475B] border-[#D0D5DD] hover:bg-[#EEF2F6]'
                  }`}
                >
                  <Newspaper className="w-3 h-3" />
                  <span>
                    {newsPulse.verdict.toLowerCase().includes('bull')
                      ? `Bull ${newsPulse.bullishPct}%`
                      : newsPulse.verdict.toLowerCase().includes('bear')
                      ? `Bear ${newsPulse.bearishPct}%`
                      : 'News Neutral'}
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
                  className="px-2 py-1 text-[11px] font-medium text-[#44475B] bg-[#F3F4F6] rounded hover:bg-[#E5E7EB] cursor-pointer"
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
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  plainMode
                    ? 'bg-[#1E2233] text-white border-[#1E2233] shadow-xs'
                    : 'bg-white text-[#1E2233] border-[#D0D5DD] hover:bg-[#F8F9FB]'
                }`}
              >
                {plainMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{plainMode ? 'Plain ON' : 'Plain'}</span>
              </button>

              {/* Clean Multi-Chart Layout Dropdown */}
              <div className="relative" ref={layoutMenuRef}>
                <button
                  type="button"
                  onClick={() => setLayoutMenuOpen((v) => !v)}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#D0D5DD] bg-white text-[#1E2233] hover:bg-[#F8F9FB] cursor-pointer whitespace-nowrap shrink-0"
                  title="Choose chart layout (1, 2 Side, 3 Grid, 4 Quad)"
                >
                  {chartCount === 1 ? (
                    <Square className="w-3.5 h-3.5 text-[#008B68]" />
                  ) : chartCount === 2 ? (
                    <Columns2 className="w-3.5 h-3.5 text-[#008B68]" />
                  ) : (
                    <LayoutGrid className="w-3.5 h-3.5 text-[#008B68]" />
                  )}
                  <span>
                    {chartCount === 1 ? '1 Chart' : chartCount === 2 ? '2 Side' : chartCount === 3 ? '3 Grid' : '4 Quad'}
                  </span>
                  <ChevronDown className="w-3 h-3 text-[#667085]" />
                </button>

                {layoutMenuOpen && (
                  <div className="absolute top-9 right-0 w-56 p-1.5 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-50 space-y-1 text-xs">
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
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
                            ? 'bg-[#EBFCF7] text-[#008B68] font-semibold'
                            : 'text-[#1E2233] hover:bg-[#F8F9FB]'
                        }`}
                      >
                        <div>{opt.label}</div>
                        <div className="text-[10px] font-normal text-[#7C7E8C]">{opt.desc}</div>
                      </button>
                    ))}
                    <div className="border-t border-[#ECEDF0] pt-1 mt-1">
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
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-[#44475B] hover:bg-[#F8F9FB] cursor-pointer"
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
                  className="flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#008B68] bg-[#EBFCF7] hover:bg-[#D4F6EC] rounded border border-[#A7F3D0] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <PanelRightOpen className="w-3.5 h-3.5" />
                  <span>Chain</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setChartMode(chartMode === 'engine' ? 'tradingview' : 'engine')}
                className={`hidden xl:flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                  chartMode === 'tradingview'
                    ? 'bg-[#EBFCF7] text-[#008B68] border-[#00D09C]/60'
                    : 'text-[#44475B] border-[#ECEDF0] hover:bg-[#F8F9FB]'
                }`}
              >
                <ExternalLink className="w-3 h-3" />
                {chartMode === 'tradingview' ? 'Engine' : 'TV'}
              </button>
              {chartMode === 'engine' && (
                <button
                  type="button"
                  onClick={handleTakeSnapshot}
                  title="Download PNG chart snapshot"
                  aria-label="Download chart snapshot"
                  className="hidden sm:flex p-1.5 text-[#667085] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onRefresh}
                title="Refresh live data"
                aria-label="Refresh live data"
                className="p-1.5 text-[#7C7E8C] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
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
                className="px-1.5 py-1 text-[10px] font-medium text-[#44475B] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
              >
                Fit
              </button>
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
                className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border cursor-pointer whitespace-nowrap shrink-0 ${
                  fullscreen
                    ? 'bg-[#1E2233] text-white border-[#1E2233]'
                    : 'text-[#1E2233] border-[#D0D5DD] hover:bg-[#F3F4F6]'
                }`}
              >
                {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span>{fullscreen ? 'Exit' : 'Full'}</span>
                <kbd className={`text-[9px] font-mono px-1 rounded ${fullscreen ? 'bg-white/20 text-white' : 'bg-[#F3F4F6] text-[#667085]'}`}>
                  F
                </kbd>
              </button>
            </div>
          </div>

          {/* Chart Body with Left Manual Drawing Toolbar + Optional 1-4 Multi-Chart Grid */}
          <div className="flex-1 flex min-h-0 bg-white">
            {/* Sleek Groww/TradingView Vertical Manual Drawing Tools — hidden in Fullscreen Hide-All mode */}
            {chartMode === 'engine' && !fullscreen && (
              <div className="w-[38px] shrink-0 border-r border-[#ECEDF0] bg-white flex flex-col items-center py-2 gap-1 z-20">
                {[
                  { id: 'cursor' as const, title: 'Select / Drag / Pan', Icon: MousePointer2 },
                  { id: 'trendline' as const, title: 'Trendline (click 2 points)', Icon: Slash },
                  { id: 'hline' as const, title: 'Horizontal Line (click price)', Icon: Minus },
                  { id: 'curve' as const, title: 'Multi-Point Curve / Path (P1→P2→P3→… double-click or Enter to finish)', Icon: Spline },
                  { id: 'rect' as const, title: 'Zone Rectangle (click 2 corners)', Icon: Square },
                  { id: 'measure' as const, title: 'Measure Move (click 2 points)', Icon: Ruler },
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

                <div className="w-5 border-t border-[#ECEDF0] my-1" />

                <button
                  type="button"
                  title="Undo last drawing"
                  aria-label="Undo last drawing"
                  disabled={drawings.length === 0}
                  onClick={() => persistDrawings(drawings.slice(0, -1))}
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[#44475B] hover:bg-[#F3F4F6] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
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
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[#44475B] hover:bg-[#FEF2F0] hover:text-[#EB5B3C] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Main Chart Grid (1 to 4 charts at a time, responsive on mobile) */}
            <div
              className={`flex-1 min-w-0 min-h-0 bg-[#D0D5DD] grid gap-px overflow-y-auto md:overflow-hidden ${
                chartCount === 1
                  ? 'grid-cols-1 grid-rows-1'
                  : chartCount === 2
                  ? 'grid-cols-1 md:grid-cols-2 md:grid-rows-1'
                  : chartCount === 3
                  ? fundFlowLayoutActive
                    ? 'grid-cols-1 md:grid-cols-2 md:grid-rows-[1.15fr_1fr]'
                    : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 md:grid-rows-2'
                  : 'grid-cols-1 md:grid-cols-2 md:grid-rows-2'
              }`}
            >
              <div
                onMouseDown={() => setActivePaneIndex(0)}
                className={`flex flex-col min-w-0 min-h-[260px] md:min-h-0 bg-white ${
                  chartCount === 3
                    ? fundFlowLayoutActive
                      ? 'md:col-span-2'
                      : 'lg:col-span-2 lg:row-span-2'
                    : ''
                } ${chartCount > 1 && activePaneIndex === 0 ? 'ring-2 ring-inset ring-[#00B386]' : ''}`}
              >
                <div className="relative flex-1 min-w-0 min-h-0 bg-white">
                  {chartMode === 'engine' ? (
                    <>
                      <div ref={chartContainerRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing" />
                      <canvas
                        ref={overlayCanvasRef}
                        className="absolute inset-0 w-full h-full pointer-events-none z-10"
                      />

                      {/* Floating TradingView-style Drawing Properties Toolbar when a drawing is selected */}
                      {selectedDrawing && activeTool === 'cursor' && (
                        <div
                          onMouseDown={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                          className="absolute top-9 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 bg-white/95 backdrop-blur border border-[#D0D5DD] rounded-xl shadow-lg max-w-[96%]"
                        >
                          <div className="flex items-center gap-1">
                            {DRAWING_COLORS.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                onClick={() => updateDrawing(selectedDrawing.id, { color: hex })}
                                title={`Color ${hex}`}
                                className={`w-4 h-4 rounded-full cursor-pointer border transition-transform ${
                                  selectedDrawing.color === hex ? 'scale-115 border-[#1E2233] ring-1 ring-offset-1 ring-[#1E2233]' : 'border-white/80'
                                }`}
                                style={{ backgroundColor: hex }}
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
                    <div ref={tvContainerRef} className="tradingview-widget-container w-full h-full" />
                  )}
                </div>

              </div>

              {/* Extra Multi-Chart Panes (2, 3, or 4 charts at a time — click any pane to target it from Option Chain, or × to remove) */}
              {chartCount >= 2 && (
                <MiniChartPane
                  paneLabel={fundFlowLayoutActive ? 'CE' : 'P2'}
                  defaultSymbol={extraSymbols[0]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  assignedOption={extraPaneOptions[1] ?? null}
                  isActive={activePaneIndex === 1}
                  plainMode={plainMode}
                  showLevels={overlays.dailyLevels}
                  showTraps={showTraps}
                  syncedCrosshairTime={
                    syncedCrosshair && syncedCrosshair.source !== (fundFlowLayoutActive ? 'CE' : 'P2')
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
                  paneLabel={fundFlowLayoutActive ? 'PE' : 'P3'}
                  defaultSymbol={extraSymbols[1]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  assignedOption={extraPaneOptions[2] ?? null}
                  isActive={activePaneIndex === 2}
                  plainMode={plainMode}
                  showLevels={overlays.dailyLevels}
                  showTraps={showTraps}
                  syncedCrosshairTime={
                    syncedCrosshair && syncedCrosshair.source !== (fundFlowLayoutActive ? 'PE' : 'P3')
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
                  paneLabel="P4"
                  defaultSymbol={extraSymbols[2]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  assignedOption={extraPaneOptions[3] ?? null}
                  isActive={activePaneIndex === 3}
                  plainMode={plainMode}
                  showLevels={overlays.dailyLevels}
                  showTraps={showTraps}
                  syncedCrosshairTime={syncedCrosshair && syncedCrosshair.source !== 'P4' ? syncedCrosshair.time : null}
                  onCrosshairTimeChange={handleCrosshairTimeChange}
                  onActivate={() => setActivePaneIndex(3)}
                  onClearOption={() => setExtraPaneOptions((prev) => ({ ...prev, 3: null }))}
                  onRemovePane={() => handleRemovePane(3)}
                />
              )}
            </div>
          </div>

          {/* Bottom Groww Time-Range, IST Clock & Price-Scale Mode Footer */}
          {!fullscreen && (
          <div className="h-8 px-3 border-t border-[#ECEDF0] bg-white flex items-center justify-between text-[11px] font-mono tabular-nums text-[#44475B]">
            <div className="flex items-center gap-1.5">
              {RANGES.map((r) => {
                const disabled = isRangeDisabled(r);
                return (
                  <button
                    key={r}
                    type="button"
                    disabled={disabled}
                    onClick={() => onRangeChange(r)}
                    className={`px-1.5 py-0.5 rounded transition-colors ${
                      range === r
                        ? 'text-[#008B68] font-semibold bg-[#EBFCF7]'
                        : disabled
                        ? 'text-[#D5D8DF] cursor-not-allowed'
                        : 'hover:text-[#1E2233] cursor-pointer'
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
              {frvpPicking && (
                <span className="ml-2 font-sans text-[#4338CA] font-medium">
                  FRVP: click {frvpAnchorStart === null ? 'start' : 'end'} candle
                </span>
              )}
              {!frvpPicking && activeTool !== 'cursor' && (
                <span className="ml-2 font-sans text-[#5367F5] font-medium">
                  Drawing: {activeTool} (click chart to place)
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5 text-[#44475B]">
              <span className="hidden sm:inline">{istClock}</span>
              <span className="text-[#E5E7EB] hidden sm:inline" aria-hidden="true">|</span>
              <div className="flex items-center gap-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setPriceScaleMode((m) => (m === 'pct' ? 'normal' : 'pct'))}
                  title="Toggle Percentage price scale"
                  className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                    priceScaleMode === 'pct'
                      ? 'bg-[#1E2233] text-white font-semibold'
                      : 'text-[#667085] hover:bg-[#F3F4F6] hover:text-[#1E2233]'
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
                      ? 'bg-[#1E2233] text-white font-semibold'
                      : 'text-[#667085] hover:bg-[#F3F4F6] hover:text-[#1E2233]'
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
                      ? 'text-[#008B68] font-semibold bg-[#EBFCF7]'
                      : 'text-[#667085] hover:bg-[#F3F4F6] hover:text-[#1E2233]'
                  }`}
                >
                  auto
                </button>
              </div>
            </div>
          </div>
          )}
        </div>

        {/* RIGHT: Clean Groww-Style Dock Drawer */}
        {!fullscreen && rightPanel !== null && (
          <aside className={`${panelWidthClass} shrink-0 bg-white border-l border-[#ECEDF0] flex flex-col transition-all duration-150`}>
            {/* Minimal Single-Title Drawer Header (matches Groww Terminal) */}
            <div className="h-10 px-4 border-b border-[#ECEDF0] bg-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[13px] font-semibold text-[#1E2233] truncate">
                  {rightPanel === 'chain'
                    ? symbolMeta.hasOptions
                      ? 'Chain'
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
                  <span className="text-[11px] font-mono text-[#667085] tabular-nums">
                    {actionableSignals.length}
                  </span>
                )}
                {rightPanel === 'positions' && positions.length > 0 && (
                  <span className="text-[11px] font-mono text-[#667085] tabular-nums">
                    {positions.length}
                  </span>
                )}
                {rightPanel === 'orders' && orders.length > 0 && (
                  <span className="text-[11px] font-mono text-[#667085] tabular-nums">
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
                    className="p-1 text-[#7C7E8C] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${accountLoading ? 'animate-spin' : ''}`} />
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
                  className="p-1 text-[#7C7E8C] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 1. GROWW OPTION CHAIN (or Market Info card for VIX / Crude / Gold / USDINR) */}
            {rightPanel === 'chain' && !symbolMeta.hasOptions && (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="p-3.5 rounded-xl border border-[#ECEDF0] bg-[#F8F9FB] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#1E2233]">{symbolMeta.displayName}</span>
                    <span className="px-1.5 py-0.5 rounded bg-white border border-[#ECEDF0] text-[10px] uppercase text-[#667085]">
                      {symbolMeta.category}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-xl font-bold text-[#1E2233]">{formatPrice(spotPrice)}</span>
                    <span className={`text-xs font-semibold ${spotChange >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}`}>
                      {spotChange >= 0 ? '+' : ''}{spotChange.toFixed(2)} ({spotChange >= 0 ? '+' : ''}{spotChangePct.toFixed(2)}%)
                    </span>
                  </div>
                  <p className="text-[11px] text-[#44475B] leading-relaxed">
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
                  <div className={`p-3.5 rounded-xl border ${vixRegime.tone} space-y-1`}>
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{vixRegime.label}</span>
                      <span>{vixRegime.te}</span>
                    </div>
                    <p className="text-[11px] opacity-90 leading-relaxed">{vixRegime.hint}</p>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-[#667085] uppercase tracking-wide">
                    Jump to F&O Option Chain
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {OPTION_SYMBOL_IDS.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSymbolChange(id)}
                        className="w-full px-3 py-2 rounded-lg border border-[#ECEDF0] hover:border-[#00B386] hover:bg-[#EBFCF7] flex items-center justify-between text-xs font-semibold text-[#1E2233] cursor-pointer transition-colors"
                      >
                        <span>{SYMBOL_CATALOG[id].displayName}</span>
                        <span className="text-[10px] text-[#008B68]">Open Chain →</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {rightPanel === 'chain' && symbolMeta.hasOptions && (
              <div className="flex-1 flex flex-col min-h-0">
                {/* Groww-Style Subheader: Index Dropdown + Expiry + Greeks Pill Switch + Settings Gear */}
                <div className="px-4 py-2.5 border-b border-[#F2F4F7] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <select
                      value={symbol}
                      onChange={(e) => onSymbolChange(e.target.value as SymbolId)}
                      aria-label="Select Index"
                      className="text-[13px] font-semibold text-[#1E2233] bg-transparent focus:outline-none cursor-pointer"
                    >
                      {OPTION_SYMBOL_IDS.map((id) => (
                        <option key={id} value={id}>{SYMBOL_CATALOG[id].shortName}</option>
                      ))}
                    </select>
                    <span className="text-[#D0D5DD]" aria-hidden="true">·</span>
                    <span className="text-[11px] text-[#667085] whitespace-nowrap">
                      {chain.expiryLabel} · {chain.daysToExpiry} DTE
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showOi}
                      onClick={() => setShowOi((v) => !v)}
                      title="Show / Hide Put & Call OI columns and bars"
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold border transition-colors cursor-pointer ${
                        showOi
                          ? 'bg-[#EEF2FF] text-[#3730A3] border-[#A5B4FC]'
                          : 'bg-white text-[#667085] border-[#D0D5DD] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      <span>OI</span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          showOi ? 'bg-[#4F46E5]' : 'bg-[#CBD5E1]'
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showGreeks}
                      onClick={() => setShowGreeks((v) => !v)}
                      title="Toggle Greeks columns (IV, Delta, Theta)"
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold border transition-colors cursor-pointer ${
                        showGreeks
                          ? 'bg-[#1E2233] text-white border-[#1E2233]'
                          : 'bg-white text-[#44475B] border-[#D0D5DD] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      <span>Greeks</span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          showGreeks ? 'bg-[#00D09C]' : 'bg-[#CBD5E1]'
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      title="Chain settings (M, S, R & Greeks)"
                      aria-label="Chain settings"
                      className="p-1.5 rounded-lg text-[#44475B] hover:bg-[#F3F4F6] hover:text-[#1E2233] cursor-pointer"
                    >
                      <Settings className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Compact Put/Call OI Sentiment Strip (hidden when OI toggle is OFF) */}
                {showOi && (
                <div className="px-4 py-2 border-b border-[#F2F4F7] bg-white space-y-1 shrink-0">
                  <div className="flex items-center justify-between text-[10.5px] font-medium">
                    <span className="text-[#C94126] font-mono tabular-nums">
                      Call OI {formatOiCompact(chain.totalCallOi)} ({oiSentiment.callPct}%)
                    </span>
                    <span
                      className={`text-[10.5px] font-semibold ${
                        oiSentiment.bias === 'bullish'
                          ? 'text-[#008B68]'
                          : oiSentiment.bias === 'bearish'
                          ? 'text-[#C94126]'
                          : 'text-[#667085]'
                      }`}
                    >
                      {oiSentiment.bias === 'bullish'
                        ? 'Put Heavy · Bullish'
                        : oiSentiment.bias === 'bearish'
                        ? 'Call Heavy · Bearish'
                        : 'Balanced'}
                    </span>
                    <span className="text-[#008B68] font-mono tabular-nums">
                      Put OI {formatOiCompact(chain.totalPutOi)} ({oiSentiment.putPct}%)
                    </span>
                  </div>
                  <div className="w-full h-1 rounded-full overflow-hidden flex bg-[#F2F4F7]">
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
                    <div className="text-[10px] text-[#4338CA] pt-0.5">
                      Click any CE/PE strike to load into pane: <b>{activePaneIndex === 0 ? 'Main' : `P${activePaneIndex + 1}`}</b>
                    </div>
                  )}
                </div>
                )}

                {snipperRecord && recentFundflowStrike !== null && (
                  <div className="flex items-center justify-between gap-2 border-b border-[#E0E7FF] bg-[#F6F8FF] px-4 py-1.5 text-[10.5px] shrink-0">
                    <span className="font-medium text-[#4353C8]">Fundflow · {snipperDateTag}</span>
                    <span className="font-mono tabular-nums text-[#344054]">{formatPrice(snipperRecord.fundFlow)}</span>
                    <span className="font-mono tabular-nums font-medium text-[#4353C8]">Nearest {formatPrice(recentFundflowStrike)}</span>
                  </div>
                )}

                {instantNotice && (
                  <div
                    role="status"
                    className={`px-4 py-1.5 text-[10.5px] font-medium border-b shrink-0 ${
                      instantNotice.ok
                        ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                        : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                    }`}
                  >
                    {instantNotice.text}
                  </div>
                )}

                {/* Airy Groww Column Headers */}
                <div className="flex-1 flex flex-col min-h-0 overflow-x-auto">
                  <div className={showGreeks ? (showOi ? 'min-w-[610px] flex-1 flex flex-col min-h-0' : 'min-w-[480px] flex-1 flex flex-col min-h-0') : 'flex-1 flex flex-col min-h-0'}>
                    {showGreeks ? (
                      <div className={`grid ${showOi ? 'grid-cols-[42px_40px_42px_66px_74px_92px_74px_66px_42px_40px_42px]' : 'grid-cols-[42px_40px_42px_78px_96px_78px_42px_40px_42px]'} items-center px-2.5 py-2.5 border-b border-[#ECEDF0] text-[10.5px] text-[#7C7E8C] bg-white font-medium shrink-0`}>
                        <span className="text-center">Theta</span>
                        <span className="text-center">Delta</span>
                        <span className="text-center">IV</span>
                        {showOi && <span className="text-right pr-2">Call OI</span>}
                        <span className="text-right pr-2">Call LTP</span>
                        <span className="text-center text-[#1E2233] font-semibold">{chain.expiryLabel}</span>
                        <span className="text-left pl-2">Put LTP</span>
                        {showOi && <span className="text-left pl-2">Put OI</span>}
                        <span className="text-center">IV</span>
                        <span className="text-center">Delta</span>
                        <span className="text-center">Theta</span>
                      </div>
                    ) : (
                      <div className={`grid ${showOi ? 'grid-cols-[1fr_1fr_104px_1fr_1fr]' : 'grid-cols-[1fr_112px_1fr]'} items-center px-3 py-2.5 border-b border-[#ECEDF0] text-[11px] font-medium text-[#7C7E8C] bg-white shrink-0`}>
                        {showOi && <span className="text-right pr-2">Call OI</span>}
                        <span className="text-right pr-2">Call LTP</span>
                        <span className="text-center text-[#1E2233] font-semibold">{chain.expiryLabel}</span>
                        <span className="text-left pl-2">Put LTP</span>
                        {showOi && <span className="text-left pl-2">Put OI</span>}
                      </div>
                    )}

                    {/* Spacious Tabular Strikes List */}
                    <div className="flex-1 overflow-y-auto divide-y divide-[#F4F5F7]">
                      {chain.rows.map((row, idx) => {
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
                        const ceOiBar = Math.max(5, Math.round((row.ce.oi / maxOi) * 100));
                        const peOiBar = Math.max(5, Math.round((row.pe.oi / maxOi) * 100));
                        const ceShare = Math.round((row.ce.oi / Math.max(1, row.ce.oi + row.pe.oi)) * 100);
                        const peShare = 100 - ceShare;
                        const isSupport = showMsr && row.strike === supportStrike;
                        const isResist = showMsr && row.strike === resistanceStrike;
                        const isMaxPain = showMsr && row.strike === chain.maxPain;
                        const isRecentFundflow = row.strike === recentFundflowStrike;

                        const rowBg =
                          ceActive || peActive
                            ? 'bg-[#EBFCF7]'
                            : isRecentFundflow
                            ? 'bg-[#F3F5FF]'
                            : row.isAtm
                            ? 'bg-[#FAFBFC]'
                            : 'hover:bg-[#F9FAFB]';

                        return (
                          <div key={row.strike}>
                            {idx === atmInsertIndex && (
                              <div className="relative flex items-center justify-center py-1 bg-white">
                                <div className="absolute inset-x-4 h-px bg-[#ECEDF0]" />
                                <div className="relative px-3 py-1 rounded-md bg-[#1E2233] text-white text-[10.5px] font-mono tabular-nums font-medium shadow-xs">
                                  {formatPrice(spotPrice)}{' '}
                                  <span className="opacity-50 mx-1">|</span>
                                  <span className={spotChange >= 0 ? 'text-[#00D09C]' : 'text-[#FF8A75]'}>
                                    {spotChange >= 0 ? '+' : ''}
                                    {spotChange.toFixed(2)} ({spotChangePct.toFixed(2)}%)
                                  </span>
                                </div>
                              </div>
                            )}

                            {showGreeks ? (
                              <div
                                className={`group grid ${showOi ? 'grid-cols-[42px_40px_42px_66px_74px_92px_74px_66px_42px_40px_42px]' : 'grid-cols-[42px_40px_42px_78px_96px_78px_42px_40px_42px]'} items-center px-2.5 py-2.5 font-mono tabular-nums text-[11px] transition-colors ${rowBg}`}
                              >
                                <span className="text-center text-[10px] text-[#7C7E8C]">{row.ce.theta.toFixed(1)}</span>
                                <span className="text-center text-[10px] text-[#44475B]">{row.ce.delta.toFixed(2)}</span>
                                <span className="text-center text-[10px] text-[#44475B]">{row.ce.iv.toFixed(1)}</span>
                                {showOi && (
                                  <div className="text-right pr-2 leading-tight">
                                    <div className="text-[11px] text-[#1E2233]">{formatOiCompact(row.ce.oi)}</div>
                                    <div className="text-[9.5px] text-[#C94126]">{ceShare}%</div>
                                  </div>
                                )}
                                <div className="relative flex items-center justify-end pr-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSelectOptionStrike(row.strike, 'CE')}
                                    className="text-right cursor-pointer leading-tight"
                                  >
                                    <div className="text-[11.5px] font-medium text-[#1E2233]">₹{row.ce.ltp.toFixed(1)}</div>
                                    <div className={`text-[9.5px] ${cePct >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                                      {cePct >= 0 ? '+' : ''}{cePct.toFixed(1)}%
                                    </div>
                                  </button>
                                  <div className="hidden group-hover:flex items-center gap-0.5 absolute left-0 bg-white/95 pl-0.5 font-sans">
                                    <button
                                      type="button"
                                      title={`${instantTrade ? 'Instant ' : ''}Buy ${row.strike} CE`}
                                      onClick={() => openOrderTicket(row.strike, 'CE', 'BUY')}
                                      className="w-4 h-4 rounded bg-[#00B386] text-white text-[9px] font-bold cursor-pointer"
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      title={`${instantTrade ? 'Instant ' : ''}Sell ${row.strike} CE`}
                                      onClick={() => openOrderTicket(row.strike, 'CE', 'SELL')}
                                      className="w-4 h-4 rounded bg-[#EB5B3C] text-white text-[9px] font-bold cursor-pointer"
                                    >
                                      S
                                    </button>
                                  </div>
                                </div>

                                {/* Center Strike with Groww Dual Strength Bars & Flanking R/S/M/FF */}
                                <div className="flex flex-col items-center justify-center px-1">
                                  <span
                                    className={`text-[11.5px] font-semibold px-1.5 rounded ${
                                      isMaxPain
                                        ? 'bg-[#FEF3C7] text-[#9A5B00]'
                                        : isRecentFundflow
                                        ? 'bg-[#E0E7FF] text-[#3730A3]'
                                        : 'text-[#1E2233]'
                                    }`}
                                  >
                                    {row.strike.toLocaleString('en-IN')}
                                  </span>
                                  <div className="mt-1 flex items-center gap-1 w-full justify-center">
                                    {isResist ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[#C94126] leading-none">R</span>
                                    ) : isRecentFundflow ? (
                                      <span className="text-[8px] font-sans font-bold text-[#4338CA] leading-none">FF</span>
                                    ) : (
                                      <span className="w-2" />
                                    )}
                                    {showOi && (
                                    <div className="w-12 h-[3px] flex items-center gap-0.5">
                                      <div className="flex-1 h-full flex justify-end bg-[#F2F4F7] rounded-l overflow-hidden">
                                        <span className="h-full bg-[#EB5B3C]" style={{ width: `${ceOiBar}%` }} />
                                      </div>
                                      <div className="flex-1 h-full flex justify-start bg-[#F2F4F7] rounded-r overflow-hidden">
                                        <span className="h-full bg-[#00B386]" style={{ width: `${peOiBar}%` }} />
                                      </div>
                                    </div>
                                    )}
                                    {isSupport ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[#008B68] leading-none">S</span>
                                    ) : isMaxPain ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[#9A5B00] leading-none">M</span>
                                    ) : (
                                      <span className="w-2" />
                                    )}
                                  </div>
                                </div>

                                <div className="relative flex items-center justify-start pl-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSelectOptionStrike(row.strike, 'PE')}
                                    className="text-left cursor-pointer leading-tight"
                                  >
                                    <div className="text-[11.5px] font-medium text-[#1E2233]">₹{row.pe.ltp.toFixed(1)}</div>
                                    <div className={`text-[9.5px] ${pePct >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                                      {pePct >= 0 ? '+' : ''}{pePct.toFixed(1)}%
                                    </div>
                                  </button>
                                  <div className="hidden group-hover:flex items-center gap-0.5 absolute right-0 bg-white/95 pr-0.5 font-sans">
                                    <button
                                      type="button"
                                      title={`${instantTrade ? 'Instant ' : ''}Buy ${row.strike} PE`}
                                      onClick={() => openOrderTicket(row.strike, 'PE', 'BUY')}
                                      className="w-4 h-4 rounded bg-[#00B386] text-white text-[9px] font-bold cursor-pointer"
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      title={`${instantTrade ? 'Instant ' : ''}Sell ${row.strike} PE`}
                                      onClick={() => openOrderTicket(row.strike, 'PE', 'SELL')}
                                      className="w-4 h-4 rounded bg-[#EB5B3C] text-white text-[9px] font-bold cursor-pointer"
                                    >
                                      S
                                    </button>
                                  </div>
                                </div>
                                {showOi && (
                                  <div className="text-left pl-2 leading-tight">
                                    <div className="text-[11px] text-[#1E2233]">{formatOiCompact(row.pe.oi)}</div>
                                    <div className="text-[9.5px] text-[#008B68]">{peShare}%</div>
                                  </div>
                                )}
                                <span className="text-center text-[10px] text-[#44475B]">{row.pe.iv.toFixed(1)}</span>
                                <span className="text-center text-[10px] text-[#44475B]">{row.pe.delta.toFixed(2)}</span>
                                <span className="text-center text-[10px] text-[#7C7E8C]">{row.pe.theta.toFixed(1)}</span>
                              </div>
                            ) : (
                              <div
                                className={`group grid ${showOi ? 'grid-cols-[1fr_1fr_104px_1fr_1fr]' : 'grid-cols-[1fr_112px_1fr]'} items-center px-3 py-2.5 font-mono tabular-nums transition-colors ${rowBg}`}
                              >
                                {/* Call OI */}
                                {showOi && (
                                  <div className="text-right pr-2 leading-tight">
                                    <div className="text-[12px] text-[#1E2233]">{formatOiCompact(row.ce.oi)}</div>
                                    <div className="text-[10px] text-[#C94126]">{ceShare}% share</div>
                                  </div>
                                )}

                                {/* Call LTP + Hover B/S */}
                                <div className="relative flex items-center justify-end pr-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSelectOptionStrike(row.strike, 'CE')}
                                    className="text-right cursor-pointer leading-tight"
                                  >
                                    <div className="text-[12px] font-medium text-[#1E2233]">₹{row.ce.ltp.toFixed(1)}</div>
                                    <div className={`text-[10px] ${cePct >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                                      {cePct >= 0 ? '+' : ''}{cePct.toFixed(1)}%
                                    </div>
                                  </button>
                                  <div className="hidden group-hover:flex items-center gap-0.5 absolute left-0 bg-white/95 font-sans">
                                    <button
                                      type="button"
                                      title={`${instantTrade ? 'Instant ' : ''}Buy ${row.strike} CE`}
                                      onClick={() => openOrderTicket(row.strike, 'CE', 'BUY')}
                                      className="w-4.5 h-4.5 rounded bg-[#00B386] hover:bg-[#009A72] text-white text-[9.5px] font-bold cursor-pointer"
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      title={`${instantTrade ? 'Instant ' : ''}Sell ${row.strike} CE`}
                                      onClick={() => openOrderTicket(row.strike, 'CE', 'SELL')}
                                      className="w-4.5 h-4.5 rounded bg-[#EB5B3C] hover:bg-[#D44A2D] text-white text-[9.5px] font-bold cursor-pointer"
                                    >
                                      S
                                    </button>
                                  </div>
                                </div>

                                {/* Center Strike + Groww Dual Bars */}
                                <div className="flex flex-col items-center justify-center px-1">
                                  <span
                                    className={`text-[12px] font-semibold px-1.5 rounded ${
                                      isMaxPain
                                        ? 'bg-[#FEF3C7] text-[#9A5B00]'
                                        : isRecentFundflow
                                        ? 'bg-[#E0E7FF] text-[#3730A3]'
                                        : 'text-[#1E2233]'
                                    }`}
                                  >
                                    {row.strike.toLocaleString('en-IN')}
                                  </span>
                                  <div className="mt-1 flex items-center gap-1 w-full justify-center">
                                    {isResist ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[#C94126] leading-none">R</span>
                                    ) : isRecentFundflow ? (
                                      <span className="text-[8px] font-sans font-bold text-[#4338CA] leading-none">FF</span>
                                    ) : (
                                      <span className="w-2.5" />
                                    )}
                                    {showOi && (
                                    <div className="w-12 h-[3px] flex items-center gap-0.5">
                                      <div className="flex-1 h-full flex justify-end bg-[#F2F4F7] rounded-l overflow-hidden">
                                        <span className="h-full bg-[#EB5B3C]" style={{ width: `${ceOiBar}%` }} />
                                      </div>
                                      <div className="flex-1 h-full flex justify-start bg-[#F2F4F7] rounded-r overflow-hidden">
                                        <span className="h-full bg-[#00B386]" style={{ width: `${peOiBar}%` }} />
                                      </div>
                                    </div>
                                    )}
                                    {isSupport ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[#008B68] leading-none">S</span>
                                    ) : isMaxPain ? (
                                      <span className="text-[8.5px] font-sans font-bold text-[#9A5B00] leading-none">M</span>
                                    ) : (
                                      <span className="w-2.5" />
                                    )}
                                  </div>
                                </div>

                                {/* Put LTP + Hover B/S */}
                                <div className="relative flex items-center justify-start pl-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSelectOptionStrike(row.strike, 'PE')}
                                    className="text-left cursor-pointer leading-tight"
                                  >
                                    <div className="text-[12px] font-medium text-[#1E2233]">₹{row.pe.ltp.toFixed(1)}</div>
                                    <div className={`text-[10px] ${pePct >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                                      {pePct >= 0 ? '+' : ''}{pePct.toFixed(1)}%
                                    </div>
                                  </button>
                                  <div className="hidden group-hover:flex items-center gap-0.5 absolute right-0 bg-white/95 font-sans">
                                    <button
                                      type="button"
                                      title={`${instantTrade ? 'Instant ' : ''}Buy ${row.strike} PE`}
                                      onClick={() => openOrderTicket(row.strike, 'PE', 'BUY')}
                                      className="w-4.5 h-4.5 rounded bg-[#00B386] hover:bg-[#009A72] text-white text-[9.5px] font-bold cursor-pointer"
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      title={`${instantTrade ? 'Instant ' : ''}Sell ${row.strike} PE`}
                                      onClick={() => openOrderTicket(row.strike, 'PE', 'SELL')}
                                      className="w-4.5 h-4.5 rounded bg-[#EB5B3C] hover:bg-[#D44A2D] text-white text-[9.5px] font-bold cursor-pointer"
                                    >
                                      S
                                    </button>
                                  </div>
                                </div>

                                {/* Put OI */}
                                {showOi && (
                                  <div className="text-left pl-2 leading-tight">
                                    <div className="text-[12px] text-[#1E2233]">{formatOiCompact(row.pe.oi)}</div>
                                    <div className="text-[10px] text-[#008B68]">{peShare}% share</div>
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
                  <div role="status" className="flex items-center justify-between gap-2 border-t border-[#F2D7A5] bg-[#FFFBEB] px-3.5 py-1.5 text-[10.5px] leading-snug text-[#92400E] shrink-0">
                    <span className="min-w-0 truncate">
                      Modelled chain (Upstox session expired).
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('snipper')}
                      className="shrink-0 font-semibold text-[#B45309] hover:underline cursor-pointer"
                    >
                      Reconnect
                    </button>
                  </div>
                )}

                {/* Compact Footer: Instant Trade, Lots, PCR & Max Pain */}
                <div className="px-3.5 py-2 border-t border-[#ECEDF0] bg-[#FAFBFC] text-[10.5px] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setInstantTrade((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                        instantTrade
                          ? 'bg-[#EB5B3C] text-white'
                          : 'bg-white text-[#44475B] border border-[#D0D5DD] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      <Zap className="w-2.5 h-2.5" />
                      {instantTrade ? 'Instant ON' : 'Instant OFF'}
                    </button>
                    <label className="inline-flex items-center gap-1 text-[10px] text-[#667085]">
                      <span>Lots</span>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={instantLots}
                        onChange={(e) => setInstantLots(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                        className="w-10 px-1 py-0.5 rounded border border-[#D0D5DD] bg-white text-center font-mono text-[10px] font-semibold text-[#1E2233]"
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[10px] text-[#667085] tabular-nums shrink-0">
                    <span className={isLiveOptionChain ? 'text-[#008B68] font-medium' : 'text-[#667085]'}>
                      {isLiveOptionChain ? 'Live' : 'Model'}
                    </span>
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
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {detectedTraps.length > 0 && (
                  <div className="space-y-2 pb-2.5 border-b border-[#ECEDF0]">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#1E2233]">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#C94126]" />
                        Liquidity Traps ({detectedTraps.length})
                      </span>
                      <span className="text-[10px] font-normal text-[#7C7E8C]">Sweep &amp; Rejection</span>
                    </div>
                    {detectedTraps.slice(0, 4).map((trap) => {
                      const isBearTrap = trap.kind === 'bear_trap';
                      return (
                        <div
                          key={trap.id}
                          className={`p-2.5 rounded-xl border text-[11px] space-y-1.5 ${
                            isBearTrap
                              ? 'bg-[#ECFDF5]/60 border-[#A7F3D0]'
                              : 'bg-[#FEF2F2]/70 border-[#FECACA]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-bold ${isBearTrap ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>
                              {trap.label} · {trap.levelLabel}
                            </span>
                            <span className="font-mono text-[10px] text-[#475467]">
                              {trap.wickPct}% wick · {trap.volumeRatio}× vol
                            </span>
                          </div>
                          <p className="text-[10px] text-[#344054] leading-relaxed">{trap.explanation}</p>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-mono text-[#667085]">
                              {formatIstDateTime(trap.time)}
                            </span>
                            <button
                              type="button"
                              onClick={() => focusBarIndex(trap.barIndex)}
                              className="px-2 py-0.5 rounded bg-white border border-[#D0D5DD] text-[10px] font-semibold text-[#1E2233] hover:bg-[#F3F4F6] cursor-pointer"
                            >
                              Jump to Candle
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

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
                        className="p-3 rounded-xl border border-[#ECEDF0] bg-white hover:border-[#D0D5DD] transition-colors space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-[#1E2233]">{sig.pattern}</div>
                            <div className="text-[10px] text-[#7C7E8C] font-mono">
                              {formatIstDateTime(sig.time)}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                              isCe ? 'bg-[#EBFCF7] text-[#008B68]' : 'bg-[#FEF2F0] text-[#C94126]'
                            }`}
                          >
                            {sig.strike} {sig.optionType}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono tabular-nums bg-[#F8F9FB] rounded-lg p-2">
                          <div>
                            <div className="text-[#7C7E8C] font-sans">Entry</div>
                            <div className="font-semibold text-[#1E2233]">₹{sig.optionEntry.toFixed(1)}</div>
                          </div>
                          <div>
                            <div className="text-[#7C7E8C] font-sans">SL</div>
                            <div className="font-semibold text-[#EB5B3C]">₹{sig.optionSl.toFixed(1)}</div>
                          </div>
                          <div>
                            <div className="text-[#7C7E8C] font-sans">Target</div>
                            <div className="font-semibold text-[#00B386]">₹{sig.optionTarget1.toFixed(1)}</div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[10px] text-[#7C7E8C] font-mono tabular-nums">
                          <span>Risk ₹{sig.riskRsPerLot}/lot ({sig.lotSize})</span>
                          <span>Δ {sig.delta} · 1:{sig.rrRatio}</span>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => focusBarIndex(sig.barIndex)}
                            className="py-1.5 text-[11px] font-medium text-[#44475B] bg-[#F3F4F6] hover:bg-[#E5E7EB] rounded-lg cursor-pointer"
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
                            className={`py-1.5 text-[11px] font-semibold text-white rounded-lg cursor-pointer ${
                              isCe
                                ? 'bg-[#00B386] hover:bg-[#009E76]'
                                : 'bg-[#EB5B3C] hover:bg-[#D54B2E]'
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
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
                {positions.length === 0 ? (
                  <div className="py-10 text-center space-y-1">
                    <p className="text-xs font-medium text-[#1E2233]">No open Upstox positions</p>
                    <p className="text-[11px] text-[#7C7E8C]">
                      Trades placed from the Chain or Signals panel will appear live here.
                    </p>
                  </div>
                ) : (
                  positions.map((p) => (
                    <div key={`${p.instrumentToken}-${p.product}`} className="p-3 rounded-lg border border-[#ECEDF0] space-y-1">
                      <div className="flex justify-between text-xs font-semibold text-[#1E2233]">
                        <span className="truncate">{p.tradingSymbol}</span>
                        <span className={p.pnl >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>
                          {formatInr(p.pnl)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px] font-mono text-[#7C7E8C] tabular-nums">
                        <span>Qty {p.quantity} ({p.product})</span>
                        <span>Avg ₹{p.averagePrice.toFixed(2)} · LTP ₹{p.lastPrice.toFixed(2)}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 4. LIVE UPSTOX ORDER BOOK */}
            {rightPanel === 'orders' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
                {orders.length === 0 ? (
                  <div className="py-10 text-center space-y-1">
                    <p className="text-xs font-medium text-[#1E2233]">No Upstox orders today</p>
                    <p className="text-[11px] text-[#7C7E8C]">
                      Executed, open, and rejected broker orders appear here.
                    </p>
                  </div>
                ) : (
                  orders.map((o) => (
                    <div key={o.orderId} className="p-3 rounded-lg border border-[#ECEDF0] space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#1E2233] truncate">{o.tradingSymbol}</span>
                        <span
                          className={`font-semibold ${
                            o.transactionType === 'BUY' ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                          }`}
                        >
                          {o.transactionType}
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px] font-mono text-[#7C7E8C] tabular-nums">
                        <span>Qty {o.quantity} · ₹{o.price.toFixed(2)}</span>
                        <span className="capitalize">{o.status}</span>
                      </div>
                    </div>
                  ))
                )}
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
                      className={`w-full p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                        selected ? 'bg-[#EBFCF7] border-[#00D09C]' : 'bg-white border-[#ECEDF0] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#1E2233]">{d.label}</span>
                        <span className="font-mono text-[#7C7E8C] tabular-nums">{d.rangePts.toFixed(1)} pts</span>
                      </div>
                      <div className="mt-1.5 flex justify-between text-xs font-mono tabular-nums">
                        <span className="text-[#008B68]">High {d.high.toFixed(2)}</span>
                        <span className="text-[#C94126]">Low {d.low.toFixed(2)}</span>
                      </div>
                    </button>
                  );
                })}
                <div className="pt-2 border-t border-[#ECEDF0] text-[11px] text-[#7C7E8C]">
                  OI Levels: S {supportStrike} · R {resistanceStrike} · MP {chain.maxPain} ({formatOiCompact(chain.totalPutOi)} PE / {formatOiCompact(chain.totalCallOi)} CE)
                </div>
              </div>
            )}

            {/* 6. 3 TREND STRATEGIES */}
            {rightPanel === 'strategies' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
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
                        className={`w-full p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                          active ? 'bg-[#EBFCF7] border-[#00D09C]' : 'bg-white border-[#ECEDF0] hover:bg-[#F8F9FB]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-[#1E2233]">{meta.shortName}</span>
                          <span className="text-[11px] font-mono text-[#44475B] tabular-nums">
                            {stat && stat.trades > 0 ? `${stat.winRate.toFixed(0)}% WR` : '—'}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-[#7C7E8C]">
                          {meta.category} · Target {meta.expectedRR}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('backtest')}
                  className="w-full py-2 text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg cursor-pointer"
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
            className="w-[58px] shrink-0 bg-white border-l border-[#ECEDF0] flex flex-col items-center justify-between py-2 select-none z-20"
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
                        ? 'bg-[#EBFCF7] text-[#008B68]'
                        : 'text-[#667085] hover:bg-[#F3F4F6] hover:text-[#1E2233]'
                    }`}
                  >
                    <Icon className="w-4 h-4 stroke-[1.75]" />
                    <span className="text-[9.5px] font-medium leading-none tracking-tight whitespace-nowrap">
                      {label}
                    </span>
                    {count > 0 && (
                      <span
                        className={`absolute top-1 right-1.5 min-w-[14px] h-[14px] px-0.5 rounded-full text-[8.5px] font-mono font-bold tabular-nums flex items-center justify-center ${
                          id === 'signals'
                            ? 'bg-[#4F46E5] text-white'
                            : 'bg-[#00B386] text-white'
                        }`}
                      >
                        {count > 99 ? '99+' : count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Bottom Pinned Layout Selector (matches Groww Terminal) */}
            <div className="relative w-full px-1" ref={railLayoutRef}>
              <button
                type="button"
                onClick={() => setRailLayoutOpen((v) => !v)}
                title="Switch chart layout"
                className={`w-full py-2 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  railLayoutOpen
                    ? 'bg-[#EBFCF7] text-[#008B68]'
                    : 'text-[#667085] hover:bg-[#F3F4F6] hover:text-[#1E2233]'
                }`}
              >
                <LayoutGrid className="w-4 h-4 stroke-[1.75]" />
                <span className="text-[9.5px] font-medium leading-none">Layout</span>
              </button>
              {railLayoutOpen && (
                <div className="absolute bottom-0 right-[62px] w-52 p-1.5 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-50 space-y-0.5 text-xs">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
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
                          ? 'bg-[#EBFCF7] text-[#008B68] font-semibold'
                          : 'text-[#1E2233] hover:bg-[#F8F9FB]'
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
          onOrderPlaced={() => {
            setRightPanel('orders');
            loadAccountData();
          }}
        />
      )}

      {/* Groww Settings Modal (M,S,R and Greeks toggles) */}
      {settingsOpen && (
        <ChainSettingsModal
          showMsr={showMsr}
          onToggleMsr={() => setShowMsr((v) => !v)}
          showGreeks={showGreeks}
          onToggleGreeks={() => setShowGreeks((v) => !v)}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* Bilingual Chart Signal Definitions Modal (English + తెలుగు) */}
      {guideModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#1E2233]/40 flex items-center justify-center p-4"
          onClick={() => setGuideModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] bg-white rounded-2xl border border-[#ECEDF0] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex items-center justify-between bg-[#F8F9FB]">
              <div>
                <h2 className="text-sm font-bold text-[#1E2233]">
                  Chart Signal Dictionary · సిగ్నల్ అర్థాలు (English + తెలుగు)
                </h2>
                <p className="text-[11px] text-[#667085]">
                  Hover any Option Chain strike row to reveal instant Buy (B) and Sell (S) buttons.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideModalOpen(false)}
                aria-label="Close signal guide"
                className="p-1.5 rounded-lg text-[#667085] hover:bg-[#E5E7EB] hover:text-[#1E2233] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-2.5 border-b border-[#ECEDF0]">
              <input
                type="text"
                value={guideQuery}
                onChange={(e) => setGuideQuery(e.target.value)}
                placeholder="Search tag or meaning (e.g. ENG+, Hammer, POC, తెలుగు)..."
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D0D5DD] focus:outline-none focus:border-[#00B386]"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {filteredGuideItems.map((item) => {
                const badgeClass =
                  item.bias === 'CE'
                    ? 'bg-[#EBFCF7] text-[#008B68] border-[#A7F3D0]'
                    : item.bias === 'PE'
                    ? 'bg-[#FEF2F0] text-[#C94126] border-[#F8B4AA]'
                    : item.bias === 'Level'
                    ? 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]'
                    : 'bg-[#FFF5E8] text-[#9A5B00] border-[#FCD34D]';
                return (
                  <div
                    key={item.tag}
                    className="p-3 rounded-xl border border-[#ECEDF0] bg-white space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold shrink-0 ${badgeClass}`}>
                          {item.tag}
                        </span>
                        <span className="text-xs font-semibold text-[#1E2233] truncate">{item.title}</span>
                      </div>
                      <span className="text-[9px] font-bold uppercase text-[#7C7E8C] shrink-0">{item.bias}</span>
                    </div>
                    <p className="text-[11px] text-[#44475B] leading-snug">{item.meaningEn}</p>
                    <p className="text-[11px] text-[#4338CA] leading-snug">{item.meaningTe}</p>
                    <div className="pt-1 border-t border-[#F2F4F7] space-y-0.5 text-[10px]">
                      <div className="text-[#008B68] font-medium">Action: {item.actionEn}</div>
                      <div className="text-[#667085]">{item.actionTe}</div>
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
