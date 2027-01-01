import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Link2, CheckCircle2, ShieldAlert, X } from 'lucide-react';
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
import { computeLastNDaysLevels } from './engine/indicators';
import { runBacktest } from './engine/backtester';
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
import { BrandLogo } from './components/BrandLogo';
import { HostedLoginGate } from './components/HostedLoginGate';
import { readSnipperRecords, SNIPPER_RECORD_EVENT, type SnipperRecord } from './engine/snipper';
import type { AlgoMode } from './types/algo';

type ActiveTab = 'landing' | 'terminal' | 'orders' | 'positions' | 'outcomes' | 'performance' | 'automation' | 'settings' | 'algo' | 'backtest' | 'strategies' | 'history' | 'snipper' | 'gift' | 'news' | 'guide';
const ACTIVE_TABS: ActiveTab[] = ['landing', 'terminal', 'orders', 'positions', 'outcomes', 'performance', 'automation', 'settings', 'backtest', 'strategies', 'history', 'snipper', 'gift', 'news', 'guide'];
const SYMBOL_IDS: SymbolId[] = ALL_SYMBOL_IDS;
const TIMEFRAME_IDS: TimeframeId[] = ['5m', '15m', '1h', '1d'];
const RANGE_IDS: RangeId[] = ['5d', '1mo', '3mo', '6mo', '1y'];

function readActiveTabFromUrl(): ActiveTab {
  const requested = window.location.hash.slice(1);
  if (requested === 'data' || requested === 'algo') return 'settings';
  if (requested === 'signals') return 'outcomes';
  return ACTIVE_TABS.includes(requested as ActiveTab) ? (requested as ActiveTab) : 'landing';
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
  const [authState, setAuthState] = useState<'checking' | 'authenticated' | 'login-required'>('checking');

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

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'terminal', label: 'Terminal' },
    { id: 'orders', label: 'Orders' },
    { id: 'positions', label: 'Positions' },
    { id: 'outcomes', label: 'Signals' },
    { id: 'performance', label: 'Performance' },
    { id: 'automation', label: 'Automation' },
    { id: 'settings', label: 'Settings' },
    { id: 'backtest', label: 'Backtest' },
    { id: 'history', label: '15Y Context' },
    { id: 'snipper', label: 'SNIPPER' },
    { id: 'gift', label: 'GIFT Nifty' },
    { id: 'news', label: 'News' },
    { id: 'guide', label: 'Guide' },
  ];

  const hideChrome = activeTab === 'terminal' && terminalFullscreen;

  if (authState === 'login-required') {
    return <HostedLoginGate onAuthenticated={() => window.location.reload()} />;
  }

  if (authState === 'checking') {
    return <div className="min-h-screen bg-[#0D1321]" />;
  }

  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] text-sm text-[#667085]">Loading view…</div>}>
    <div className="min-h-screen min-w-0 flex flex-col overflow-x-hidden bg-[#F8F9FB] text-[#1E2233]">
      {/* Clean White Groww-style Top Bar */}
      {!hideChrome && (
      <header className="sticky top-0 z-40 h-auto min-h-[60px] px-4 py-2 lg:py-0 lg:h-[60px] lg:px-6 bg-white/95 backdrop-blur-md border-b border-[#E6E9EF] flex flex-wrap items-center justify-between gap-x-3 gap-y-1 lg:flex-nowrap lg:gap-6">
        <button
          type="button"
          onClick={() => navigateToTab('landing')}
          className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#1E2233] whitespace-nowrap shrink-0 cursor-pointer group"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          <BrandLogo size={28} className="transition-transform duration-200 group-hover:scale-105" />
          <span>NiftyDesk</span>
        </button>

        <div className="nd-nav-scroll order-3 w-full min-w-0 lg:order-none lg:w-auto" aria-label="Primary navigation">
        <nav className="flex min-w-0 items-center gap-3 overflow-x-auto no-scrollbar sm:gap-4 lg:gap-5 xl:gap-7">
          {navItems.map((item) => {
            const isActive =
              activeTab === item.id || (item.id === 'backtest' && activeTab === 'strategies');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToTab(item.id)}
                className={`relative py-[15px] text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer lg:py-[19px] lg:text-[13px] xl:text-sm ${
                  isActive ? 'text-[#00B386]' : 'text-[#44475B] hover:text-[#1E2233]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {item.label}
                  {item.id === 'settings' && algoState.armed && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        algoState.mode === 'live' ? 'bg-[#EB5B3C]' : 'bg-[#00B386]'
                      }`}
                      aria-label={algoState.mode === 'live' ? 'Live algo armed' : 'Paper algo running'}
                    />
                  )}
                </span>
                {isActive && (
                  <span
                    className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#00B386] rounded-t"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>
        </div>

        <div className="shrink-0 flex items-center gap-2.5">
          {/* Global Paper / Live Trading Switch (Strongly Highlighted) */}
          <div
            className={`inline-flex items-center p-0.5 rounded-lg border transition-colors ${
              algoState.mode === 'paper'
                ? 'border-[#00B386]/50 bg-[#EBFCF7]'
                : 'border-[#EB5B3C]/60 bg-[#FEF2F0]'
            }`}
            role="group"
            aria-label="Global Trading Mode"
          >
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => requestModeChange('paper')}
              className={`px-3 py-1 text-[11px] font-bold tracking-wide rounded-md transition-all cursor-pointer whitespace-nowrap ${
                algoState.mode === 'paper'
                  ? 'bg-[#00B386] text-white shadow-sm'
                  : 'text-[#667085] hover:text-[#008B68]'
              }`}
            >
              PAPER
            </button>
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => requestModeChange('live')}
              className={`px-3 py-1 text-[11px] font-bold tracking-wide rounded-md transition-all cursor-pointer whitespace-nowrap ${
                algoState.mode === 'live'
                  ? 'bg-[#C94126] text-white shadow-sm'
                  : 'text-[#667085] hover:text-[#C94126]'
              }`}
            >
              LIVE
            </button>
          </div>

          <button
            type="button"
            onClick={() => navigateToTab('automation')}
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              upstoxVerified === 'connected'
                ? 'bg-[#EBFCF7] border-[#CFEFE5] text-[#008B68]'
                : 'bg-[#FFF8E8] border-[#F6D98A] text-[#8A6500]'
            }`}
            title={
              upstoxVerified === 'connected'
                ? 'Upstox session verified and active'
                : upstoxVerified === 'expired'
                ? 'Daily Upstox session expired — click to reconnect'
                : 'Upstox not connected'
            }
          >
            {upstoxVerified === 'connected' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
            )}
            <span>
              {upstoxVerified === 'connected'
                ? 'Upstox Live'
                : upstoxVerified === 'expired'
                ? 'Session Expired'
                : 'Upstox Off'}
            </span>
          </button>
          {upstoxVerified !== 'connected' && (
            <button
              type="button"
              onClick={() => upstoxStatus?.hasApiKey && upstoxStatus.hasApiSecret ? void handleConnectUpstox() : navigateToTab('automation')}
              disabled={upstoxConnecting}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold text-[#5367F5] bg-[#F3F5FF] border border-[#DCE2FF] hover:bg-[#EAEFFF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{upstoxConnecting ? 'Connecting…' : upstoxStatus?.hasApiKey && upstoxStatus.hasApiSecret ? upstoxVerified === 'expired' ? 'Reconnect' : 'Connect Upstox' : 'Configure Upstox'}</span>
              <span className="sm:hidden">{upstoxVerified === 'expired' ? 'Reconnect' : 'Upstox'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => navigateToTab(activeTab === 'landing' ? 'terminal' : 'backtest')}
            className="inline-flex px-3 sm:px-4 py-2 text-[11px] sm:text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="hidden sm:inline">{activeTab === 'landing' ? 'Open Terminal' : 'View Backtest'}</span>
            <span className="sm:hidden">{activeTab === 'landing' ? 'Terminal' : 'Backtest'}</span>
          </button>
        </div>
      </header>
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
            <div className="px-4 py-2 border-b border-[#EB5B3C]/40 bg-[#FEF2F0] flex items-center justify-between gap-3 text-xs text-[#C94126]">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Could not load market data: {error}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchHistory(symbol, timeframe, range)}
                className="px-2.5 py-0.5 font-semibold border border-[#EB5B3C]/50 rounded hover:bg-[#EB5B3C]/10 cursor-pointer"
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
        <main className="flex-1 min-w-0 w-full overflow-x-hidden px-4 lg:px-6 py-4">
          {error && (
            <div className="mb-4 px-4 py-3 rounded-lg border border-[#EB5B3C]/40 bg-[#FEF2F0] flex flex-wrap items-center justify-between gap-3 text-sm text-[#C94126]">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Could not load market data: {error}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchHistory(symbol, timeframe, range)}
                className="px-3 py-1 text-xs font-semibold border border-[#EB5B3C]/50 rounded-md hover:bg-[#EB5B3C]/10 cursor-pointer"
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

          {activeTab === 'automation' && <AutomationView />}

          {activeTab === 'settings' && (
            <SettingsView
              onStatusChange={(armed, mode) => setAlgoState({ armed, mode })}
              onNavigateTab={(tab) => navigateToTab(tab)}
              onRequestModeChange={requestModeChange}
              globalMode={algoState.mode}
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

      {/* Mandatory Confirmation Modal when switching Global Mode from PAPER -> LIVE */}
      {liveSwitchOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-[#1E2233]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="live-mode-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#F6C8BF] shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F6C8BF] bg-[#FEF2F0] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#C94126]">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <h2 id="live-mode-title" className="text-base font-semibold">
                  Confirm Switch to LIVE Trading
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setLiveSwitchOpen(false)}
                className="p-1 text-[#7A271A] hover:bg-white/60 rounded cursor-pointer"
                aria-label="Cancel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-[#344054]">
              <p className="leading-relaxed">
                You are switching NiftyDesk from <b>Paper Mode (dry-run)</b> to <b>LIVE Real-Money Mode</b>. Any orders placed from Terminal or an armed Algo will send real trades to your connected Upstox account.
              </p>
              <div className="rounded-lg bg-[#F8F9FB] border border-[#ECEDF0] p-3 space-y-1 text-[11px] text-[#475467]">
                <div>• Auto-execution stays <b>DISARMED</b> until you click Arm Live Algo.</div>
                <div>• Daily Loss Limit &amp; Daily Profit Lock remain active.</div>
                <div>• Upstox session must be connected before live orders fire.</div>
              </div>
              <label className="flex items-start gap-2.5 cursor-pointer pt-1 text-[#1E2233] font-medium">
                <input
                  type="checkbox"
                  checked={liveSwitchChecked}
                  onChange={(e) => setLiveSwitchChecked(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#C94126] cursor-pointer"
                />
                <span>I understand real money is at risk and want to switch to LIVE trading mode.</span>
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLiveSwitchOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-[#475467] bg-[#F3F4F6] hover:bg-[#E5E7EB] rounded-lg cursor-pointer"
                >
                  Stay on Paper
                </button>
                <button
                  type="button"
                  disabled={!liveSwitchChecked || modeBusy}
                  onClick={() => void applyGlobalMode('live')}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#C94126] hover:bg-[#B3351C] rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  {modeBusy ? 'Switching…' : 'Confirm LIVE Mode'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
    </Suspense>
  );
}
