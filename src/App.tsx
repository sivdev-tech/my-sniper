import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Bell,
  BriefcaseBusiness,
  ChevronDown,
  FileText,
  FlaskConical,
  Globe,
  HelpCircle,
  Keyboard,
  LineChart,
  Link2,
  Menu,
  Newspaper,
  Search,
  Settings2,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  ALL_SYMBOL_IDS,
  DEFAULT_STRATEGY_PARAMS,
  OPTION_SYMBOL_IDS,
  SYMBOL_CATALOG,
  TREND_STRATEGY_IDS,
  type Candle,
  type HistoryResponse,
  type OverlayVisibility,
  type PairLaunchPayload,
  type RangeId,
  type StrategyId,
  type StrategyParameters,
  type StrategySignal,
  type SymbolId,
  type TickerQuote,
  type TimeframeId,
  type TradeRecord,
  type UpstoxStatus,
} from './types/trading';
import { runStrategyAnalysis } from './engine/strategies';
import { computeLastNDaysLevels, formatPrice } from './engine/indicators';
import { runBacktest } from './engine/backtester';
import { isIstMarketOpenNow } from './engine/strategyDisplay';
import {
  applyThemePreference,
  readThemePreference,
  saveThemePreference,
  type ThemePreference,
} from './lib/theme';
import {
  applyDensityPreference,
  readDensityPreference,
  saveDensityPreference,
  type DensityMode,
} from './lib/density';
const LandingView = lazy(() => import('./components/LandingView').then((m) => ({ default: m.LandingView })));
const GrowwTerminal = lazy(() => import('./components/GrowwTerminal').then((m) => ({ default: m.GrowwTerminal })));
const StrategyLabView = lazy(() => import('./components/StrategyLabView').then((m) => ({ default: m.StrategyLabView })));
const BacktestView = lazy(() => import('./components/BacktestView').then((m) => ({ default: m.BacktestView })));
const SnipperValueView = lazy(() => import('./components/SnipperValueView').then((m) => ({ default: m.SnipperValueView })));
const AutomationView = lazy(() => import('./components/AutomationView').then((m) => ({ default: m.AutomationView })));
const BrokerOrdersView = lazy(() => import('./components/BrokerOrdersView').then((m) => ({ default: m.BrokerOrdersView })));
const BrokerPositionsView = lazy(() => import('./components/BrokerPositionsView').then((m) => ({ default: m.BrokerPositionsView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })));
const GuideView = lazy(() => import('./components/GuideView').then((m) => ({ default: m.GuideView })));
const NewsPulseView = lazy(() => import('./components/NewsPulseView').then((m) => ({ default: m.NewsPulseView })));
const GiftNiftyView = lazy(() => import('./components/GiftNiftyView').then((m) => ({ default: m.GiftNiftyView })));
const SignalOutcomesView = lazy(() => import('./components/SignalOutcomesView').then((m) => ({ default: m.SignalOutcomesView })));
const PerformanceView = lazy(() => import('./components/PerformanceView').then((m) => ({ default: m.PerformanceView })));
const LongHistoryView = lazy(() => import('./components/LongHistoryView').then((m) => ({ default: m.LongHistoryView })));
const FundFlowResearchPanel = lazy(() => import('./components/FundFlowResearchPanel').then((m) => ({ default: m.FundFlowResearchPanel })));
const AiIntelligenceView = lazy(() => import('./components/AiIntelligenceView').then((m) => ({ default: m.AiIntelligenceView })));
import { BrandLogo } from './components/BrandLogo';
import { CommandPalette, type PaletteTab } from './components/CommandPalette';
import { HostedLoginGate } from './components/HostedLoginGate';
import { ShortcutGuideModal } from './components/ShortcutGuideModal';
import { ThemeToggle } from './components/ThemeToggle';
import { readSnipperRecords, SNIPPER_RECORD_EVENT, type SnipperRecord } from './engine/snipper';
import type { AlgoMode } from './types/algo';

type ActiveTab =
  | 'landing'
  | 'terminal'
  | 'orders'
  | 'positions'
  | 'outcomes'
  | 'performance'
  | 'research'
  | 'automation'
  | 'settings'
  | 'algo'
  | 'backtest'
  | 'strategies'
  | 'history'
  | 'snipper'
  | 'gift'
  | 'news'
  | 'ai-intelligence'
  | 'guide';

const ACTIVE_TABS: ActiveTab[] = [
  'landing',
  'terminal',
  'orders',
  'positions',
  'outcomes',
  'performance',
  'research',
  'automation',
  'settings',
  'backtest',
  'strategies',
  'history',
  'snipper',
  'gift',
  'news',
  'ai-intelligence',
  'guide',
];
const SYMBOL_IDS: SymbolId[] = ALL_SYMBOL_IDS;
const TIMEFRAME_IDS: TimeframeId[] = ['5m', '15m', '1h', '1d'];
const RANGE_IDS: RangeId[] = ['5d', '1mo', '3mo', '6mo', '1y'];

function readActiveTabFromUrl(): ActiveTab {
  const requested = window.location.hash.slice(1);
  if (requested === 'data' || requested === 'algo') return 'settings';
  if (requested === 'signals') return 'outcomes';
  if (requested === 'help') return 'guide';
  if (requested === 'landing') return 'terminal';
  return ACTIVE_TABS.includes(requested as ActiveTab) ? (requested as ActiveTab) : 'terminal';
}

function readSessionSetting<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const saved = window.sessionStorage.getItem(key) as T | null;
    return saved && allowed.includes(saved) ? saved : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>(readActiveTabFromUrl);
  const [snipperRecords, setSnipperRecords] = useState<SnipperRecord[]>(() => readSnipperRecords());
  const [symbol, setSymbol] = useState<SymbolId>(() => readSessionSetting('niftydesk.symbol', SYMBOL_IDS, 'NIFTY50'));
  const [timeframe, setTimeframe] = useState<TimeframeId>(() => readSessionSetting('niftydesk.timeframe', TIMEFRAME_IDS, '5m'));
  const [range, setRange] = useState<RangeId>(() => readSessionSetting('niftydesk.range', RANGE_IDS, '5d'));

  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [quotes, setQuotes] = useState<TickerQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [upstoxStatus, setUpstoxStatus] = useState<UpstoxStatus | null>(null);
  const [upstoxVerified, setUpstoxVerified] = useState<'connected' | 'expired' | 'disconnected' | 'error' | null>(null);
  const [upstoxConnecting, setUpstoxConnecting] = useState(false);
  const [terminalFullscreen, setTerminalFullscreen] = useState(false);
  const quotesRequestRef = useRef<AbortController | null>(null);
  const historyRequestRef = useRef<AbortController | null>(null);
  const historyRequestIdRef = useRef(0);
  const [algoState, setAlgoState] = useState<{ armed: boolean; mode: AlgoMode }>({
    armed: false,
    mode: 'paper',
  });
  const [liveSwitchOpen, setLiveSwitchOpen] = useState(false);
  const [liveSwitchChecked, setLiveSwitchChecked] = useState(false);
  const [modeBusy, setModeBusy] = useState(false);
  const [themePref, setThemePref] = useState<ThemePreference>(() => readThemePreference());
  const [effectiveTheme, setEffectiveTheme] = useState<'light' | 'dark'>(() =>
    applyThemePreference(readThemePreference())
  );
  const [density, setDensity] = useState<DensityMode>(() => {
    const initial = readDensityPreference();
    applyDensityPreference(initial);
    return initial;
  });
  const [openMenu, setOpenMenu] = useState<'analytics' | 'insights' | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifEvents, setNotifEvents] = useState<Array<{ id: string; title: string; detail: string; tone: 'ok' | 'warn' | 'err' }>>([]);
  const navMenuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const [authState, setAuthState] = useState<'checking' | 'authenticated' | 'login-required'>('checking');

  const handleThemeChange = useCallback((next: ThemePreference) => {
    setThemePref(next);
    setEffectiveTheme(saveThemePreference(next));
  }, []);

  const handleDensityChange = useCallback((next: DensityMode) => {
    setDensity(next);
    saveDensityPreference(next);
  }, []);

  useEffect(() => {
    if (themePref !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setEffectiveTheme(applyThemePreference('system'));
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [themePref]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (navMenuRef.current && !navMenuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpenMenu(null);
        setMobileMoreOpen(false);
        setNotifOpen(false);
        setCmdPaletteOpen((prev) => !prev);
        return;
      }
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (!typing && e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setMobileMoreOpen(false);
        setNotifOpen(false);
        setCmdPaletteOpen(false);
        setShortcutsOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!notifOpen) return;
    let active = true;
    fetch('/api/automation/status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { latestSignals?: Array<Record<string, unknown>>; recentErrors?: Array<Record<string, unknown>> } | null) => {
        if (!active || !data) return;
        const next: Array<{ id: string; title: string; detail: string; tone: 'ok' | 'warn' | 'err' }> = [];
        for (const err of (data.recentErrors ?? []).slice(0, 3)) {
          const payload = err.payload as Record<string, unknown> | undefined;
          next.push({
            id: String(err.eventId ?? Math.random()),
            title: String(err.category ?? 'WORKER_EVENT'),
            detail: String(payload?.reason ?? payload?.message ?? 'Check Automation Center for details.'),
            tone: 'err',
          });
        }
        for (const sig of (data.latestSignals ?? []).slice(0, 3)) {
          const payload = sig.payload as Record<string, unknown> | undefined;
          next.push({
            id: String(sig.eventId ?? Math.random()),
            title: `${String(sig.category ?? 'SIGNAL')} · ${String(payload?.optionType ?? 'obs')}`,
            detail: `Observed ${sig.eventTime ? new Date(Number(sig.eventTime) * 1000).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) + ' IST' : 'recently'}`,
            tone: 'ok',
          });
        }
        setNotifEvents(next);
      })
      .catch(() => { /* keep real runtime status items only */ });
    return () => { active = false; };
  }, [notifOpen]);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/session')
      .then((response) => response.json())
      .then((data: { configured?: boolean; authenticated?: boolean }) => {
        if (!active) return;
        setAuthState(data.configured && !data.authenticated ? 'login-required' : 'authenticated');
      })
      .catch(() => {
        if (active) setAuthState('authenticated');
      });
    return () => { active = false; };
  }, []);

  const [params, setParams] = useState<StrategyParameters>(DEFAULT_STRATEGY_PARAMS);
  const [enabledStrategies, setEnabledStrategies] = useState<StrategyId[]>([
    'vwap_orb',
    'sniper',
  ]);
  const [overlays, setOverlays] = useState<OverlayVisibility>({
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

  const [focusedSignal, setFocusedSignal] = useState<StrategySignal | null>(null);
  const [focusedTrade, setFocusedTrade] = useState<TradeRecord | null>(null);
  const [pairLaunch, setPairLaunch] = useState<PairLaunchPayload | null>(null);

  const navigateToTab = useCallback((tab: ActiveTab, replace = false) => {
    const canonicalTab = tab === 'algo' ? 'settings' : tab;
    setActiveTab(canonicalTab);
    const url = new URL(window.location.href);
    url.hash = canonicalTab === 'landing' ? '' : canonicalTab;
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    if (!replace && nextUrl === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
    if (replace) window.history.replaceState({ tab: canonicalTab }, '', nextUrl);
    else window.history.pushState({ tab: canonicalTab }, '', nextUrl);
  }, []);

  useEffect(() => {
    const syncTabFromUrl = () => setActiveTab(readActiveTabFromUrl());
    window.addEventListener('popstate', syncTabFromUrl);
    window.addEventListener('hashchange', syncTabFromUrl);
    return () => {
      window.removeEventListener('popstate', syncTabFromUrl);
      window.removeEventListener('hashchange', syncTabFromUrl);
    };
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem('niftydesk.symbol', symbol);
      window.sessionStorage.setItem('niftydesk.timeframe', timeframe);
      window.sessionStorage.setItem('niftydesk.range', range);
    } catch {
      // Keep app navigation usable when storage is unavailable.
    }
  }, [symbol, timeframe, range]);

  const fetchHistory = useCallback(
    async (sym: SymbolId, tf: TimeframeId, rng: RangeId, silent = false) => {
      const requestId = ++historyRequestIdRef.current;
      historyRequestRef.current?.abort();
      const controller = new AbortController();
      historyRequestRef.current = controller;
      if (!silent) {
        setLoading(true);
        setError(null);
        setFocusedSignal(null);
        setFocusedTrade(null);
      }
      try {
        const requestRange = rng === '5d' ? '1mo' : rng;
        const resp = await fetch(
          `/api/nifty/history?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(
            tf
          )}&range=${encodeURIComponent(requestRange)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        if (!resp.ok) {
          throw new Error(`Server responded with ${resp.status}`);
        }
        const data = (await resp.json()) as HistoryResponse;
        if (requestId !== historyRequestIdRef.current) return;
        const sessions = rng === '5d' ? computeLastNDaysLevels(data.candles, 5) : [];
        const firstVisibleIndex = sessions.length === 5
          ? Math.min(...sessions.map((session) => session.startIndex))
          : 0;
        setHistory({
          ...data,
          range: rng,
          candles: rng === '5d' ? data.candles.slice(firstVisibleIndex) : data.candles,
        });
        if (silent) setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!silent && requestId === historyRequestIdRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to load NIFTY historical data.');
        }
      } finally {
        if (!silent && requestId === historyRequestIdRef.current) setLoading(false);
        if (requestId === historyRequestIdRef.current) historyRequestRef.current = null;
      }
    },
    []
  );

  const fetchQuotes = useCallback(async () => {
    quotesRequestRef.current?.abort();
    const controller = new AbortController();
    quotesRequestRef.current = controller;
    try {
      const resp = await fetch('/api/nifty/quotes', { cache: 'no-store', signal: controller.signal });
      if (!resp.ok) return;
      const data = (await resp.json()) as { quotes?: TickerQuote[] };
      if (Array.isArray(data.quotes)) {
        setQuotes(data.quotes);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      // Keep last known live quotes on transient network issues
    }
  }, []);

  const fetchUpstoxStatus = useCallback(async () => {
    try {
      const [statusResp, verifyResp] = await Promise.all([
        fetch('/api/upstox/status'),
        fetch('/api/upstox/verify', { cache: 'no-store' }),
      ]);
      if (statusResp.ok) {
        const data = (await statusResp.json()) as UpstoxStatus;
        setUpstoxStatus(data);
      }
      if (verifyResp.ok) {
        const v = (await verifyResp.json()) as { state?: 'connected' | 'expired' | 'disconnected' | 'error' };
        if (v.state) setUpstoxVerified(v.state);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleConnectUpstox = useCallback(async () => {
    setUpstoxConnecting(true);
    try {
      const resp = await fetch('/api/upstox/auth-url', { method: 'POST' });
      const json = (await resp.json()) as { authUrl?: string; error?: string };
      if (resp.ok && json.authUrl) {
        window.location.href = json.authUrl;
        return;
      }
      navigateToTab('automation');
    } catch {
      navigateToTab('automation');
    } finally {
      setUpstoxConnecting(false);
    }
  }, [navigateToTab]);

  useEffect(() => {
    if (activeTab !== 'landing' && activeTab !== 'terminal' && activeTab !== 'backtest' && activeTab !== 'strategies') return;
    fetchHistory(symbol, timeframe, range);
  }, [activeTab, symbol, timeframe, range, fetchHistory]);

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void fetchQuotes();
    };
    refreshWhenVisible();
    const ms = activeTab === 'terminal' ? 3000 : 12000;
    const quoteTimer = window.setInterval(refreshWhenVisible, ms);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(quoteTimer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      quotesRequestRef.current?.abort();
    };
  }, [fetchQuotes, activeTab]);

  useEffect(() => {
    fetchUpstoxStatus();
    const id = window.setInterval(fetchUpstoxStatus, 30000);
    return () => window.clearInterval(id);
  }, [fetchUpstoxStatus]);

  useEffect(() => {
    if (activeTab !== 'snipper' && activeTab !== 'terminal') return;
    let active = true;
    const syncAlgoMode = async () => {
      try {
        const resp = await fetch('/api/algo/status', { cache: 'no-store' });
        if (!resp.ok) return;
        const data = (await resp.json()) as { config?: { armed?: boolean; mode?: AlgoMode } };
        if (active && data.config?.mode) {
          setAlgoState({ armed: Boolean(data.config.armed), mode: data.config.mode });
        }
      } catch {
        // ignore
      }
    };
    void syncAlgoMode();
    const timer = window.setInterval(() => void syncAlgoMode(), 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [activeTab]);

  const applyGlobalMode = useCallback(async (nextMode: AlgoMode) => {
    setModeBusy(true);
    try {
      const resp = await fetch('/api/algo/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: nextMode }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { config?: { armed?: boolean; mode?: AlgoMode } };
        setAlgoState({ armed: Boolean(data.config?.armed), mode: data.config?.mode ?? nextMode });
      }
    } catch {
      // ignore transient network error
    } finally {
      setModeBusy(false);
      setLiveSwitchOpen(false);
      setLiveSwitchChecked(false);
    }
  }, []);

  const requestModeChange = useCallback(
    (nextMode: AlgoMode) => {
      if (nextMode === algoState.mode) return;
      if (nextMode === 'live') {
        setLiveSwitchChecked(false);
        setLiveSwitchOpen(true);
      } else {
        void applyGlobalMode('paper');
      }
    },
    [algoState.mode, applyGlobalMode]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const upstoxResult = params.get('upstox');
    if (upstoxResult === 'connected') {
      fetchUpstoxStatus();
      fetchHistory(symbol, timeframe, range, true);
      if (window.location.hash !== '#automation') {
        navigateToTab('snipper', true);
        const url = new URL(window.location.href);
        url.searchParams.delete('upstox');
        window.history.replaceState({ tab: 'snipper' }, '', `${url.pathname}${url.search}${url.hash}`);
      }
    }
  }, [fetchUpstoxStatus, fetchHistory, navigateToTab, symbol, timeframe, range]);

  useEffect(() => {
    if (activeTab !== 'snipper' && activeTab !== 'terminal') return;
    let active = true;
    const refreshSnipperRecords = () => {
      void fetch('/api/snipper/records', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((json: { records?: SnipperRecord[] } | null) => {
          if (active && json && Array.isArray(json.records) && json.records.length > 0) setSnipperRecords(json.records);
        })
        .catch(() => { /* Keep local seed/cache fallback */ });
    };
    refreshSnipperRecords();
    const refreshTimer = window.setInterval(refreshSnipperRecords, 60_000);
    const updateRecord = (event: Event) => {
      const records = (event as CustomEvent<SnipperRecord[]>).detail;
      if (Array.isArray(records)) setSnipperRecords(records);
    };
    window.addEventListener(SNIPPER_RECORD_EVENT, updateRecord);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
      window.removeEventListener(SNIPPER_RECORD_EVENT, updateRecord);
    };
  }, [activeTab]);

  // Fast silent candle refresh while viewing the live Groww terminal
  useEffect(() => {
    if (activeTab !== 'terminal') return;
    const histTimer = window.setInterval(() => {
      fetchHistory(symbol, timeframe, range, true);
    }, 8000);
    return () => window.clearInterval(histTimer);
  }, [activeTab, symbol, timeframe, range, fetchHistory]);

  const handleTimeframeChange = (tf: TimeframeId) => {
    setTimeframe(tf);
    if ((tf === '5m' || tf === '15m') && (range === '3mo' || range === '6mo' || range === '1y')) {
      setRange('1mo');
    }
  };

  const handleRangeChange = (nextRange: RangeId) => {
    if ((nextRange === '3mo' || nextRange === '6mo' || nextRange === '1y') && (timeframe === '5m' || timeframe === '15m')) {
      setTimeframe('1h');
    }
    setRange(nextRange);
  };

  const candles = history?.candles ?? [];
  const symbolMeta = SYMBOL_CATALOG[symbol];

  const analysis = useMemo(() => {
    return runStrategyAnalysis(candles, timeframe, params);
  }, [candles, timeframe, params]);

  const backtest = useMemo(() => {
    return runBacktest(
      candles,
      analysis.signals,
      params,
      history?.lotSize ?? symbolMeta.lotSize,
      enabledStrategies
    );
  }, [candles, analysis.signals, params, history?.lotSize, symbolMeta.lotSize, enabledStrategies]);

  const toggleStrategy = (id: StrategyId) => {
    setEnabledStrategies((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleOverlay = (key: keyof OverlayVisibility) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleInspectSignal = (sig: StrategySignal) => {
    setFocusedTrade(null);
    setFocusedSignal(sig);
    navigateToTab('terminal');
  };

  const handleInspectTrade = (trade: TradeRecord) => {
    setFocusedSignal(null);
    setFocusedTrade(trade);
    navigateToTab('terminal');
  };

  const handleDeployToAlgo = useCallback(async () => {
    const algoTf: '5m' | '15m' = timeframe === '15m' ? '15m' : '5m';
    const nextStrategies =
      enabledStrategies.length > 0
        ? enabledStrategies
        : [...TREND_STRATEGY_IDS];
    const algoSymbol = (OPTION_SYMBOL_IDS as readonly string[]).includes(symbol) ? symbol : 'NIFTY50';
    try {
      await fetch('/api/algo/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paper',
          armed: false,
          symbols: [algoSymbol],
          strategies: nextStrategies,
          timeframe: algoTf,
          lots: Math.max(1, Math.min(25, params.lots)),
          breakevenAtOneR: params.breakevenAtOneR,
          brokeragePerTrade: params.brokeragePerTrade,
          slippagePoints: params.slippagePoints,
          strategyParams: {
            orbMinutes: params.orbMinutes,
            orbVolumeMultiplier: params.orbVolumeMultiplier,
            obDisplacementAtr: params.obDisplacementAtr,
            sniperSwingLength: params.sniperSwingLength,
            sniperTargetRR: params.sniperTargetRR,
            sniperRequireEmaFilter: params.sniperRequireEmaFilter,
          },
        }),
      });
    } catch {
      // Navigate to Algo Desk even if config sync fails so the user sees live state.
    }
    navigateToTab('settings');
  }, [enabledStrategies, navigateToTab, params, symbol, timeframe]);

  const analyticsTabs: Array<{ id: ActiveTab; label: string; desc: string }> = [
    { id: 'performance', label: 'Performance', desc: 'Separated execution ledgers & curves' },
    { id: 'backtest', label: 'Backtest', desc: 'Estimated spot/delta simulation' },
    { id: 'strategies', label: 'Strategy Lab', desc: 'Tune ORB, Sniper & OB parameters' },
    { id: 'research', label: 'Actual Option Research', desc: 'Persisted CE/PE candle replay' },
    { id: 'ai-intelligence', label: 'AI Intelligence', desc: 'ML readiness, adapters & safety gates' },
    { id: 'history', label: '15-Year Context', desc: 'Long-term daily regime archive' },
  ];
  const insightTabs: Array<{ id: ActiveTab; label: string; desc: string }> = [
    { id: 'snipper', label: 'SNIPPER Levels', desc: 'Formulas, ladders & session inputs' },
    { id: 'gift', label: 'GIFT Nifty', desc: 'Premarket futures & 9:14 indication' },
    { id: 'news', label: 'News', desc: 'Headline feed & sentiment overview' },
  ];
  const isAnalyticsActive = analyticsTabs.some((t) => t.id === activeTab) || activeTab === 'strategies';
  const isInsightsActive = insightTabs.some((t) => t.id === activeTab);
  const marketOpenNow = isIstMarketOpenNow();
  const hasAnyLiveQuote = quotes.some((q) => q.live);
  const hideChrome = activeTab === 'terminal' && terminalFullscreen;

  const selectTab = (tab: ActiveTab) => {
    setOpenMenu(null);
    setMobileMoreOpen(false);
    navigateToTab(tab);
  };

  if (authState === 'login-required') {
    return (
      <HostedLoginGate
        onAuthenticated={() => {
          setAuthState('authenticated');
          void fetchUpstoxStatus();
          void fetchQuotes();
        }}
      />
    );
  }

  if (authState === 'checking') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[var(--qa-bg)] text-[var(--qa-text-secondary)]">
        <BrandLogo size={38} />
        <div className="text-sm font-bold tracking-tight text-[var(--qa-text-primary)]" style={{ fontFamily: 'var(--font-display)' }}>
          QuantAxis
        </div>
        <div className="text-[11px]">One Platform. Every Market.</div>
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen flex-col items-center justify-center gap-2.5 bg-[var(--qa-bg)] text-[var(--qa-text-secondary)]">
          <BrandLogo size={30} />
          <div className="text-xs">Loading QuantAxis workspace…</div>
        </div>
      }
    >
    <div className="min-h-screen min-w-0 flex flex-col overflow-x-hidden bg-[var(--nd-canvas)] text-[var(--nd-ink)] pb-14 md:pb-0">
      {/* QuantAxis Global Trading Shell Header */}
      {!hideChrome && (
      <header className="sticky top-0 z-40 h-12 px-2.5 sm:px-3 lg:px-4 bg-[var(--nd-surface)] border-b border-[var(--nd-border)] flex items-center justify-between gap-2 lg:gap-3">
        <div className="flex items-center gap-2 lg:gap-4 min-w-0 shrink" ref={navMenuRef}>
          <button
            type="button"
            onClick={() => selectTab('terminal')}
            title="QuantAxis — One Platform. Every Market."
            className="inline-flex items-center gap-1.5 lg:gap-2 text-[14.5px] font-bold tracking-tight text-[var(--nd-ink)] whitespace-nowrap shrink-0 cursor-pointer"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            <BrandLogo size={24} />
            <span className="hidden sm:inline">QuantAxis</span>
          </button>

          <nav className="hidden md:flex items-center gap-0.5 lg:gap-1 min-w-0" aria-label="Primary navigation">
            {([
              ['terminal', 'Terminal'],
              ['orders', 'Orders'],
              ['positions', 'Positions'],
              ['outcomes', 'Signals'],
            ] as const).map(([id, label]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectTab(id)}
                  className={`relative px-2 xl:px-2.5 h-12 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-[var(--nd-accent)] font-semibold' : 'text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  {label}
                  {active && <span className="absolute bottom-0 left-1.5 right-1.5 h-[2px] bg-[var(--nd-accent)]" aria-hidden="true" />}
                </button>
              );
            })}

            {/* Analytics Menu */}
            <div className="relative shrink-0">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'analytics'}
                onClick={() => setOpenMenu((m) => (m === 'analytics' ? null : 'analytics'))}
                className={`relative inline-flex items-center gap-0.5 px-2 xl:px-2.5 h-12 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  isAnalyticsActive ? 'text-[var(--nd-accent)] font-semibold' : 'text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
                }`}
              >
                <span>Analytics</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
                {isAnalyticsActive && <span className="absolute bottom-0 left-1.5 right-1.5 h-[2px] bg-[var(--nd-accent)]" aria-hidden="true" />}
              </button>
              {openMenu === 'analytics' && (
                <div role="menu" className="absolute top-full left-0 mt-1 w-60 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] p-1 shadow-xl z-50 nd-pop-in">
                  {analyticsTabs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      onClick={() => selectTab(item.id)}
                      className={`w-full rounded-md px-2.5 py-2 text-left cursor-pointer transition-colors ${
                        activeTab === item.id ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'hover:bg-[var(--nd-surface-hover)] text-[var(--nd-ink)]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{item.label}</div>
                      <div className="text-[11px] text-[var(--nd-muted)]">{item.desc}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Market Insights Menu */}
            <div className="relative shrink-0">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'insights'}
                onClick={() => setOpenMenu((m) => (m === 'insights' ? null : 'insights'))}
                className={`relative inline-flex items-center gap-0.5 px-2 xl:px-2.5 h-12 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  isInsightsActive ? 'text-[var(--nd-accent)] font-semibold' : 'text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
                }`}
              >
                <span className="2xl:hidden">Intel</span>
                <span className="hidden 2xl:inline">Market Intelligence</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
                {isInsightsActive && <span className="absolute bottom-0 left-1.5 right-1.5 h-[2px] bg-[var(--nd-accent)]" aria-hidden="true" />}
              </button>
              {openMenu === 'insights' && (
                <div role="menu" className="absolute top-full left-0 mt-1 w-60 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] p-1 shadow-xl z-50 nd-pop-in">
                  {insightTabs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      onClick={() => selectTab(item.id)}
                      className={`w-full rounded-md px-2.5 py-2 text-left cursor-pointer transition-colors ${
                        activeTab === item.id ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'hover:bg-[var(--nd-surface-hover)] text-[var(--nd-ink)]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{item.label}</div>
                      <div className="text-[11px] text-[var(--nd-muted)]">{item.desc}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {([
              ['automation', 'Automation'],
              ['settings', 'Settings'],
            ] as const).map(([id, label]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectTab(id)}
                  className={`hidden lg:inline-flex items-center relative px-2 xl:px-2.5 h-12 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-[var(--nd-accent)] font-semibold' : 'text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  {label}
                  {active && <span className="absolute bottom-0 left-1.5 right-1.5 h-[2px] bg-[var(--nd-accent)]" aria-hidden="true" />}
                </button>
              );
            })}

            {/* Tablet-only More trigger so Automation/Settings never collide at 768px-1023px */}
            <button
              type="button"
              onClick={() => setMobileMoreOpen(true)}
              className="inline-flex lg:hidden items-center gap-1 px-2 h-12 text-xs font-medium text-[var(--nd-body)] hover:text-[var(--nd-ink)] whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="More navigation links"
            >
              <Menu className="h-3.5 w-3.5" />
              <span>More</span>
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setCmdPaletteOpen(true)}
            className="inline-flex items-center gap-1.5 h-8 px-2 xl:px-2.5 rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] hover:border-[var(--nd-border-strong)] text-[11px] text-[var(--nd-muted)] hover:text-[var(--nd-ink)] cursor-pointer transition-colors whitespace-nowrap shrink-0"
            title="Quick jump (Ctrl+K / ⌘K)"
            aria-label="Open quick jump command palette"
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden 2xl:inline">Jump</span>
            <span className="hidden xl:inline nd-kbd">⌘K</span>
          </button>

          <div className="hidden 2xl:flex items-center gap-1.5 text-[11px] text-[var(--nd-muted)] px-2 border-r border-[var(--nd-border)] whitespace-nowrap shrink-0">
            <span className={marketOpenNow ? 'text-[var(--nd-accent)] font-medium' : 'text-[var(--nd-muted)]'}>
              {marketOpenNow ? 'Market open' : 'Market closed'}
            </span>
            <span aria-hidden="true">·</span>
            <span className={algoState.mode === 'paper' ? 'text-[var(--nd-accent)] font-semibold' : 'text-[var(--nd-danger)] font-semibold'}>
              {algoState.mode.toUpperCase()} {algoState.armed ? 'Armed' : 'Disarmed'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => selectTab('automation')}
            className={`hidden sm:inline-flex items-center gap-1.5 h-8 px-2 lg:px-2.5 rounded-md border text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              upstoxVerified === 'connected'
                ? 'border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                : 'border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'
            }`}
            title={
              upstoxVerified === 'connected'
                ? 'Upstox broker session authenticated'
                : upstoxVerified === 'expired'
                ? 'Upstox session expired — open Automation to reconnect'
                : 'Upstox not connected'
            }
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${upstoxVerified === 'connected' ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-amber)]'}`} />
            <span className="hidden xl:inline">
              {upstoxVerified === 'connected' ? 'Upstox Auth' : upstoxVerified === 'expired' ? 'Token Expired' : 'Upstox Off'}
            </span>
            <span className="xl:hidden">
              {upstoxVerified === 'connected' ? 'Auth' : upstoxVerified === 'expired' ? 'Expired' : 'Off'}
            </span>
          </button>

          {upstoxVerified !== 'connected' && (
            <button
              type="button"
              onClick={() =>
                upstoxStatus?.hasApiKey && upstoxStatus.hasApiSecret
                  ? void handleConnectUpstox()
                  : selectTab('automation')
              }
              disabled={upstoxConnecting}
              title="Reconnect Upstox session"
              className="hidden sm:inline-flex items-center gap-1 h-8 px-2 xl:px-2.5 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] hover:bg-[var(--nd-surface-hover)] text-[11px] font-semibold text-[var(--nd-ink)] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors"
            >
              <Link2 className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden xl:inline">{upstoxConnecting ? 'Connecting…' : 'Reconnect'}</span>
            </button>
          )}

          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              title="Notifications & session status"
              aria-label="Open notifications"
              className={`inline-flex items-center justify-center relative w-8 h-8 rounded-md border transition-colors cursor-pointer shrink-0 ${
                notifOpen
                  ? 'border-[var(--nd-accent)]/40 bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                  : 'border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)]'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              {upstoxVerified !== 'connected' && (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--qa-warn)]" aria-hidden="true" />
              )}
            </button>
            {notifOpen && (
              <div
                role="dialog"
                aria-label="Notification Center"
                className="absolute right-0 top-full mt-1.5 w-80 max-w-[92vw] rounded-xl border border-[var(--qa-border-strong)] bg-[var(--qa-surface)] shadow-2xl overflow-hidden z-50 nd-pop-in"
              >
                <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--qa-border)] bg-[var(--qa-bg-secondary)]">
                  <span className="text-xs font-semibold text-[var(--qa-text-primary)]">Notifications</span>
                  <button
                    type="button"
                    onClick={() => { setNotifOpen(false); selectTab('automation'); }}
                    className="text-[11px] font-medium text-[var(--qa-brand)] hover:underline cursor-pointer"
                  >
                    Automation →
                  </button>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-[var(--qa-border)]">
                  <div className="px-3.5 py-2.5 text-xs">
                    <div className="font-semibold text-[var(--qa-text-primary)]">
                      Broker: {upstoxVerified === 'connected' ? 'Upstox Connected' : upstoxVerified === 'expired' ? 'Upstox Session Expired' : 'Upstox Disconnected'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--qa-text-secondary)]">
                      {marketOpenNow ? 'Regular NSE session open' : 'Market closed — observation safe mode'} · {algoState.mode.toUpperCase()} {algoState.armed ? 'Armed' : 'Disarmed'}
                    </div>
                  </div>
                  {notifEvents.length === 0 ? (
                    <div className="px-3.5 py-4 text-center text-[11px] text-[var(--qa-text-secondary)]">
                      No additional observation alerts.
                    </div>
                  ) : (
                    notifEvents.map((ev) => (
                      <div key={ev.id} className="px-3.5 py-2.5 text-xs">
                        <div className={`font-semibold ${ev.tone === 'err' ? 'text-[var(--qa-bear)]' : 'text-[var(--qa-bull)]'}`}>
                          {ev.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--qa-text-secondary)]">{ev.detail}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title="Keyboard shortcuts (?)"
            aria-label="Open keyboard shortcuts"
            className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] transition-colors cursor-pointer shrink-0"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => selectTab('guide')}
            title="Help & Signal Guide"
            aria-label="Help and signal guide"
            className={`hidden md:inline-flex items-center justify-center w-8 h-8 rounded-md border transition-colors cursor-pointer shrink-0 ${
              activeTab === 'guide'
                ? 'border-[var(--nd-accent)]/40 bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                : 'border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)]'
            }`}
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>

          <ThemeToggle value={themePref} onChange={handleThemeChange} compact />
        </div>
      </header>
      )}

      {/* Multi-Asset Global Ticker & Status Strip (non-terminal views) */}
      {!hideChrome && activeTab !== 'terminal' && (
        <div className="h-8 px-3 lg:px-4 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] flex items-center justify-between gap-4 overflow-x-auto no-scrollbar text-[11px] font-mono tabular-nums">
          <div className="flex items-center gap-3.5 shrink-0">
            <span className="font-sans text-[10px] font-semibold uppercase tracking-wider text-[var(--qa-brand)] whitespace-nowrap">
              Indices &amp; Options
            </span>
            {(quotes.length > 0 ? quotes.slice(0, 4) : OPTION_SYMBOL_IDS.map((id) => ({
              id,
              label: SYMBOL_CATALOG[id].shortName,
              price: SYMBOL_CATALOG[id].basePrice,
              change: 0,
              changePct: 0,
              live: false,
            }))).map((q) => {
              const up = q.change >= 0;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    setSymbol(q.id as SymbolId);
                    selectTab('terminal');
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer text-[var(--nd-body)] hover:text-[var(--nd-ink)]"
                >
                  <span className="font-sans font-semibold">{q.label}</span>
                  <span>{formatPrice(q.price)}</span>
                  <span className={up ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>
                    {up ? '+' : ''}{q.changePct.toFixed(2)}%
                  </span>
                  {!q.live && <span className="font-sans text-[10px] text-[var(--nd-amber)]">prev</span>}
                </button>
              );
            })}
            <span className="h-3.5 w-px bg-[var(--qa-border-strong)]" aria-hidden="true" />
            <span className="hidden lg:inline-flex items-center gap-2 font-sans text-[10px] text-[var(--qa-text-secondary)] whitespace-nowrap">
              <button type="button" onClick={() => selectTab('snipper')} className="hover:text-[var(--qa-text-primary)] cursor-pointer">
                Commodities
              </button>
              <span aria-hidden="true">·</span>
              <span className="opacity-70" title="Forex integration coming soon">Forex · Soon</span>
              <span aria-hidden="true">·</span>
              <span className="opacity-70" title="Crypto integration coming soon">Crypto · Soon</span>
              <span aria-hidden="true">·</span>
              <span className="opacity-70" title="International markets coming soon">Global · Soon</span>
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-2 font-sans text-[10px] text-[var(--nd-muted)] whitespace-nowrap shrink-0">
            <span>{hasAnyLiveQuote ? (marketOpenNow ? 'Fresh quotes' : 'Previous-session quotes') : 'Quotes unavailable'}</span>
            <span aria-hidden="true">·</span>
            <span>{algoState.mode === 'paper' ? 'Paper mode · Live trading disabled' : 'Live mode requested'}</span>
          </div>
        </div>
      )}

      {activeTab === 'landing' && (
        <LandingView
          history={history}
          dailyLevels={analysis.dailyLevels}
          backtest={backtest}
          onNavigate={(tab) => navigateToTab(tab === 'options' ? 'terminal' : tab === 'data' ? 'snipper' : tab)}
        />
      )}

      {activeTab === 'terminal' && (
        <div className="flex-1 flex flex-col">
          {error && (
            <div className="px-3.5 py-2 border-b border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] flex items-center justify-between gap-3 text-xs text-[var(--nd-danger)]">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Could not load market data: {error}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchHistory(symbol, timeframe, range)}
                className="px-2.5 py-0.5 font-semibold border border-[var(--nd-danger)]/45 rounded hover:bg-[var(--nd-danger)]/10 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}
          <GrowwTerminal
            snipperRecords={snipperRecords}
            quotes={quotes}
            symbol={symbol}
            onSymbolChange={setSymbol}
            timeframe={timeframe}
            onTimeframeChange={handleTimeframeChange}
            range={range}
            onRangeChange={handleRangeChange}
            spotCandles={candles}
            historySource={history?.source ?? null}
            volumeEstimated={history?.volumeEstimated ?? false}
            loading={loading}
            onRefresh={() => {
              fetchHistory(symbol, timeframe, range);
              fetchQuotes();
            }}
            dailyLevels={analysis.dailyLevels}
            volumeProfile={analysis.volumeProfile}
            orderBlocks={analysis.orderBlocks}
            ema20={analysis.ema20}
            ema50={analysis.ema50}
            vwap={analysis.vwap}
            signals={analysis.signals}
            enabledStrategies={enabledStrategies}
            onToggleStrategy={toggleStrategy}
            overlays={overlays}
            onToggleOverlay={toggleOverlay}
            onSetOverlays={setOverlays}
            backtest={backtest}
            focusedSignal={focusedSignal}
            focusedTrade={focusedTrade}
            pairLaunch={pairLaunch}
            onClearPairLaunch={() => setPairLaunch(null)}
            onClearFocus={() => {
              setFocusedSignal(null);
              setFocusedTrade(null);
            }}
            onNavigateTab={(tab) => navigateToTab(tab)}
            fullscreen={terminalFullscreen}
            onFullscreenChange={setTerminalFullscreen}
            tradingMode={algoState.mode}
            algoArmed={algoState.armed}
            onRequestModeChange={requestModeChange}
            theme={effectiveTheme}
          />
        </div>
      )}

      {activeTab === 'snipper' && (
        <SnipperValueView
          onOpenTerminal={(sym) => {
            setSymbol(sym);
            navigateToTab('terminal');
          }}
          onLaunchPair={(payload) => {
            setSymbol(payload.symbol);
            setPairLaunch(payload);
            navigateToTab('terminal');
          }}
        />
      )}

      {activeTab === 'gift' && <GiftNiftyView />}

      {activeTab !== 'landing' && activeTab !== 'terminal' && activeTab !== 'snipper' && activeTab !== 'gift' && (
        <main className="flex-1 min-w-0 w-full overflow-x-hidden px-3 lg:px-5 py-3">
          {error && (
            <div className="mb-3 px-3.5 py-2.5 rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--nd-danger)]">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Could not load market data: {error}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchHistory(symbol, timeframe, range)}
                className="px-3 py-1 text-xs font-semibold border border-[var(--nd-danger)]/45 rounded-md hover:bg-[var(--nd-danger)]/10 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {activeTab === 'news' && (
            <NewsPulseView onOpenTerminal={() => navigateToTab('terminal')} />
          )}

          {activeTab === 'strategies' && (
            <StrategyLabView
              params={params}
              onParamsChange={setParams}
              enabledStrategies={enabledStrategies}
              onToggleStrategy={toggleStrategy}
              backtest={backtest}
              signals={analysis.signals}
              onInspectSignal={handleInspectSignal}
            />
          )}

          {activeTab === 'orders' && <BrokerOrdersView />}

          {activeTab === 'positions' && <BrokerPositionsView />}

          {activeTab === 'performance' && <PerformanceView />}

          {activeTab === 'research' && (
            <div className="mx-auto w-full max-w-[1500px] space-y-4">
              <div className="border-b border-[var(--nd-border)] pb-3">
                <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">Actual Option Research</h1>
                <p className="mt-1 text-xs text-[var(--nd-muted)]">Persisted CE/PE candle replay kept strictly separate from estimated backtests and paper execution P&amp;L.</p>
              </div>
              <FundFlowResearchPanel />
            </div>
          )}

          {activeTab === 'ai-intelligence' && <AiIntelligenceView />}

          {activeTab === 'automation' && <AutomationView />}

          {activeTab === 'settings' && (
            <SettingsView
              onStatusChange={(armed, mode) => setAlgoState({ armed, mode })}
              onNavigateTab={(tab) => navigateToTab(tab)}
              onRequestModeChange={requestModeChange}
              globalMode={algoState.mode}
              themePreference={themePref}
              onThemeChange={handleThemeChange}
              density={density}
              onDensityChange={handleDensityChange}
            />
          )}

          {activeTab === 'outcomes' && <SignalOutcomesView />}

          {activeTab === 'guide' && (
            <GuideView onNavigateTab={(tab) => navigateToTab(tab)} />
          )}

          {activeTab === 'backtest' && (
            <BacktestView
              symbol={history?.displayName ?? symbolMeta.displayName}
              lotSize={history?.lotSize ?? symbolMeta.lotSize}
              backtest={backtest}
              params={params}
              enabledStrategies={enabledStrategies}
              onToggleStrategy={toggleStrategy}
              onParamsChange={setParams}
              onInspectTrade={handleInspectTrade}
              onDeployToAlgo={() => void handleDeployToAlgo()}
            />
          )}

          {activeTab === 'history' && <LongHistoryView />}
        </main>
      )}

      {/* Mobile Bottom Navigation (Terminal, Orders, Positions, Signals, More) */}
      {!hideChrome && (
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 h-14 border-t border-[var(--nd-border)] bg-[var(--nd-surface)] flex items-center justify-around md:hidden"
        >
          {([
            ['terminal', 'Terminal', LineChart],
            ['orders', 'Orders', FileText],
            ['positions', 'Positions', BriefcaseBusiness],
            ['outcomes', 'Signals', Activity],
          ] as const).map(([id, label, Icon]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => selectTab(id)}
                className={`flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] font-medium cursor-pointer ${
                  active ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-muted)]'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMoreOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] font-medium cursor-pointer ${
              isAnalyticsActive || isInsightsActive || activeTab === 'automation' || activeTab === 'settings' || activeTab === 'guide'
                ? 'text-[var(--nd-accent)]'
                : 'text-[var(--nd-muted)]'
            }`}
          >
            <Menu className="h-4 w-4" />
            <span>More</span>
          </button>
        </nav>
      )}

      {/* Mobile More Sheet */}
      {mobileMoreOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 md:hidden flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="More navigation"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="rounded-t-2xl border-t border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 space-y-3.5 max-h-[82vh] overflow-y-auto nd-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">More</h2>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="p-1.5 rounded-md text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] cursor-pointer"
                aria-label="Close menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--nd-border)]">
              <span className="text-xs font-medium text-[var(--nd-body)]">Appearance</span>
              <ThemeToggle value={themePref} onChange={handleThemeChange} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {([
                ['performance', 'Performance', BarChart3],
                ['backtest', 'Backtest', TrendingUp],
                ['strategies', 'Strategy Lab', FlaskConical],
                ['research', 'Option Research', BarChart3],
                ['history', '15Y Context', LineChart],
                ['snipper', 'SNIPPER', Activity],
                ['gift', 'GIFT Nifty', Globe],
                ['news', 'News', Newspaper],
                ['automation', 'Automation', Settings2],
                ['settings', 'Settings', Settings2],
                ['guide', 'Help / Guide', HelpCircle],
              ] as const).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectTab(id)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium cursor-pointer ${
                    activeTab === id
                      ? 'border-[var(--nd-accent)] bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                      : 'border-[var(--nd-border)] text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Modal when switching Global Mode from PAPER -> LIVE */}
      {liveSwitchOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="live-mode-title"
        >
          <div className="w-full max-w-md rounded-xl bg-[var(--nd-surface)] border border-[var(--nd-danger)]/40 shadow-2xl overflow-hidden nd-pop-in">
            <div className="px-4 py-3 border-b border-[var(--nd-danger)]/30 bg-[var(--nd-danger-soft)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[var(--nd-danger)]">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <h2 id="live-mode-title" className="text-sm font-semibold">
                  Confirm Switch to LIVE Trading
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setLiveSwitchOpen(false)}
                className="p-1 text-[var(--nd-danger)] hover:bg-[var(--nd-surface)]/40 rounded cursor-pointer"
                aria-label="Cancel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs text-[var(--nd-body)]">
              <p className="leading-relaxed">
                You are switching QuantAxis from <b className="text-[var(--nd-ink)]">Paper Mode (dry-run)</b> to <b className="text-[var(--nd-ink)]">LIVE Real-Money Mode</b>. Any orders placed from Terminal or an armed Algo will send real trades to your connected Upstox account.
              </p>
              <div className="rounded-lg bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] p-3 space-y-1 text-[11px] text-[var(--nd-muted)]">
                <div>• Auto-execution stays <b className="text-[var(--nd-ink)]">DISARMED</b> until you click Arm Live Algo.</div>
                <div>• Daily Loss Limit &amp; Daily Profit Lock remain active.</div>
                <div>• Upstox session must be connected before live orders fire.</div>
              </div>
              <label className="flex items-start gap-2.5 cursor-pointer pt-1 text-[var(--nd-ink)] font-medium">
                <input
                  type="checkbox"
                  checked={liveSwitchChecked}
                  onChange={(e) => setLiveSwitchChecked(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#C94126] cursor-pointer"
                />
                <span>I understand real money is at risk and want to switch to LIVE trading mode.</span>
              </label>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setLiveSwitchOpen(false)}
                  className="nd-btn-secondary px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer"
                >
                  Stay on Paper
                </button>
                <button
                  type="button"
                  disabled={!liveSwitchChecked || modeBusy}
                  onClick={() => void applyGlobalMode('live')}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#C94126] hover:bg-[#B3351C] rounded-lg disabled:opacity-40 cursor-pointer transition-colors"
                >
                  {modeBusy ? 'Switching…' : 'Confirm LIVE Mode'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <CommandPalette
        open={cmdPaletteOpen}
        onClose={() => setCmdPaletteOpen(false)}
        onSelectTab={(tab: PaletteTab) => selectTab(tab)}
        onSelectSymbol={(sym) => setSymbol(sym)}
        onThemeChange={handleThemeChange}
        onReconnectUpstox={() =>
          upstoxStatus?.hasApiKey && upstoxStatus.hasApiSecret
            ? void handleConnectUpstox()
            : selectTab('automation')
        }
        onOpenShortcuts={() => setShortcutsOpen(true)}
        currentTab={activeTab}
        currentSymbol={symbol}
        themePreference={themePref}
      />

      <ShortcutGuideModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
    </Suspense>
  );
}
