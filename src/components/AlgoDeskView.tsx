import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  Link2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALGO_STRATEGY_CATALOG,
  ALL_ALGO_STRATEGY_IDS,
  type AlgoConfig,
  type AlgoMode,
  type AlgoStatusResponse,
  type AlgoStrategyId,
  type StrategyEvalResponse,
} from '../types/algo';
import { SYMBOL_CATALOG, type SymbolId } from '../types/trading';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';

const ALL_SYMBOLS: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX'];

interface AlgoDeskViewProps {
  onStatusChange?: (armed: boolean, mode: AlgoMode) => void;
  onNavigateTab: (tab: 'backtest' | 'snipper') => void;
  onRequestModeChange?: (mode: AlgoMode) => void;
  globalMode?: AlgoMode;
}

export function AlgoDeskView({ onStatusChange, onNavigateTab, onRequestModeChange, globalMode }: AlgoDeskViewProps) {
  const [status, setStatus] = useState<AlgoStatusResponse | null>(null);
  const [draft, setDraft] = useState<AlgoConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [liveConsent, setLiveConsent] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [evalSymbol, setEvalSymbol] = useState<SymbolId>('NIFTY50');
  const [evalTimeframe, setEvalTimeframe] = useState<'5m' | '15m'>('5m');
  const [evalBusy, setEvalBusy] = useState(false);
  const [evalResult, setEvalResult] = useState<StrategyEvalResponse | null>(null);
  const [profitLockInput, setProfitLockInput] = useState('');
  const applyServerStatus = useCallback(
    (data: AlgoStatusResponse, forceDraft = false) => {
      setStatus(data);
      onStatusChange?.(data.config.armed, data.config.mode);
      if (forceDraft || !dirty) {
        setDraft(data.config);
        setDirty(false);
      }
    },
    [dirty, onStatusChange]
  );

  useEffect(() => {
    if (!globalMode || !draft || draft.mode === globalMode) return;
    setDraft((prev) => (prev ? { ...prev, mode: globalMode } : prev));
  }, [globalMode, draft?.mode]);

  const fetchStatus = useCallback(
    async (forceDraft = false) => {
      try {
        const resp = await fetch('/api/algo/status', { cache: 'no-store' });
        if (!resp.ok) throw new Error(`Server returned HTTP ${resp.status}`);
        const data = (await resp.json()) as AlgoStatusResponse;
        applyServerStatus(data, forceDraft);
      } catch (err) {
        setNotice({
          tone: 'err',
          text: err instanceof Error ? err.message : 'Unable to reach Algo engine.',
        });
      } finally {
        setLoading(false);
      }
    },
    [applyServerStatus]
  );

  useEffect(() => {
    void fetchStatus(true);
    const id = window.setInterval(() => {
      void fetchStatus(false);
    }, 8000);
    return () => window.clearInterval(id);
  }, [fetchStatus]);

  useEffect(() => {
    if (draft && !dirty) {
      setProfitLockInput(String(draft.dailyProfitLockRs));
    }
  }, [draft?.dailyProfitLockRs, dirty]);

  const callAction = async (
    endpoint: string,
    body?: object,
    successMsg?: string,
    forceDraft = true
  ) => {
    setBusy(true);
    setNotice(null);
    try {
      const resp = await fetch(`/api/algo/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      const data = (await resp.json()) as AlgoStatusResponse & { error?: string };
      if (!resp.ok) {
        setNotice({ tone: 'err', text: data.error ?? 'Request failed.' });
        return null;
      }
      applyServerStatus(data, forceDraft);
      if (successMsg) setNotice({ tone: 'ok', text: successMsg });
      return data;
    } catch {
      setNotice({ tone: 'err', text: 'Connection error while talking to the Algo server.' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!draft) return;
    const trimmed = profitLockInput.trim();
    if (!trimmed || !Number.isFinite(Number(trimmed))) {
      setNotice({ tone: 'warn', text: 'Enter a Daily Profit Lock amount before saving.' });
      return;
    }
    const nextDraft = {
      ...draft,
      dailyProfitLockRs: Math.max(0, Number(trimmed)),
    };
    setDraft(nextDraft);
    await callAction('config', nextDraft, 'Algo strategy & risk settings saved.', true);
  };

  const handleScanNow = async () => {
    setScanning(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/algo/scan-now', { method: 'POST' });
      const data = (await resp.json()) as AlgoStatusResponse & { error?: string };
      if (!resp.ok) throw new Error(data.error ?? 'Scan failed.');
      applyServerStatus(data, false);
      setNotice({ tone: 'ok', text: data.lastScanNote });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Scan failed.' });
    } finally {
      setScanning(false);
    }
  };

  const handleArm = async () => {
    if (!draft) return;
    if (dirty) {
      const saved = await callAction('config', draft, undefined, true);
      if (!saved) return;
    }
    const mode = draft.mode;
    if (mode === 'live' && !liveConsent) {
      setNotice({ tone: 'warn', text: 'Check the live trading authorization box before arming.' });
      return;
    }
    await callAction(
      'arm',
      { mode, confirmed: mode === 'live' ? liveConsent : true },
      mode === 'live'
        ? 'Live auto-execution armed. Server is now monitoring every 15 seconds.'
        : 'Paper auto-trading armed. Server is dry-running your strategy with live data.',
      true
    );
    setLiveConsent(false);
  };

  const handleKillSwitch = async () => {
    await callAction(
      'stop',
      {},
      'Kill switch activated. All automated entries stopped. Existing Upstox positions stay with your broker.',
      true
    );
    setLiveConsent(false);
  };

  const handleRunEval = async () => {
    setEvalBusy(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/algo/evaluate-strategies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: evalSymbol, timeframe: evalTimeframe }),
      });
      const data = (await resp.json()) as StrategyEvalResponse & { error?: string };
      if (!resp.ok) throw new Error(data.error ?? 'Past data test failed.');
      setEvalResult(data);
      const keepCount = data.rows.filter((r) => r.verdict === 'keep').length;
      const dropCount = data.rows.filter((r) => r.verdict === 'drop').length;
      setNotice({
        tone: 'ok',
        text: `Tested ${data.rows.length} strategies on ${data.candleCount} ${evalSymbol} ${evalTimeframe} bars (${data.source.replaceAll('_', ' ')}) · ${keepCount} keep, ${dropCount} weak.`,
      });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Past data test failed.' });
    } finally {
      setEvalBusy(false);
    }
  };

  const handleKeepWinning = async () => {
    if (!evalResult) return;
    const winners = evalResult.rows.filter((r) => r.verdict === 'keep').map((r) => r.strategyId);
    const nonDroppers = evalResult.rows.filter((r) => r.verdict !== 'drop').map((r) => r.strategyId);
    const target = winners.length > 0 ? winners : nonDroppers;
    if (target.length === 0) {
      setNotice({ tone: 'warn', text: 'No strategies showed positive or neutral performance in this window. Try another index or timeframe.' });
      return;
    }
    await callAction(
      'keep-winning',
      { strategyIds: target },
      winners.length > 0
        ? `Kept ${target.length} winning strategies and removed weak ones from active rules.`
        : `Removed losing strategies; kept ${target.length} watch-list strategies.`,
      true
    );
  };

  const updateDraft = <K extends keyof AlgoConfig>(key: K, value: AlgoConfig[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setDirty(true);
    if (key === 'mode') setLiveConsent(false);
  };

  const handleInstantToggle = async <K extends keyof AlgoConfig>(
    key: K,
    value: AlgoConfig[K],
    label: string
  ) => {
    if (!draft) return;
    const nextConfig: AlgoConfig = { ...draft, [key]: value };
    setDraft(nextConfig);
    await callAction('config', nextConfig, label, true);
  };

  const handlePaperExecutionPolicy = (enabled: boolean) => {
    if (!draft) return;
    if (draft.mode !== 'paper') {
      setNotice({ tone: 'warn', text: 'Switch the mode to Paper before enabling automatic paper entries.' });
      return;
    }
    const patternStrategies = ALL_ALGO_STRATEGY_IDS.filter((id) => id.startsWith('pattern_'));
    const nextStrategies = enabled
      ? Array.from(new Set([...draft.strategies, ...patternStrategies]))
      : draft.strategies;
    const nextConfig = { ...draft, strategies: nextStrategies, acceptAllSignals: enabled };
    setDraft(nextConfig);
    void callAction(
      'config',
      nextConfig,
      enabled
        ? 'Paper auto-entry is ON. Pattern strategies are enabled for fresh paper signals.'
        : 'Paper auto-entry is OFF. Signals remain available for review.',
      true
    );
  };

  const toggleSymbol = (sym: SymbolId) => {
    if (!draft) return;
    const exists = draft.symbols.includes(sym);
    if (exists && draft.symbols.length === 1) return;
    updateDraft('symbols', exists ? draft.symbols.filter((s) => s !== sym) : [...draft.symbols, sym]);
  };

  const toggleStrategy = (id: AlgoStrategyId) => {
    if (!draft) return;
    const exists = draft.strategies.includes(id);
    if (exists && draft.strategies.length === 1) return;
    updateDraft('strategies', exists ? draft.strategies.filter((s) => s !== id) : [...draft.strategies, id]);
  };

  if (loading || !status || !draft) {
    return (
      <div className="p-10 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl text-center text-sm text-[var(--nd-muted)]">
        Loading Algo Trading Desk…
      </div>
    );
  }

  const { summary, positions, logs, candidates } = status;
  const openPositions = positions.filter((p) => p.status === 'open');
  const closedPositions = positions.filter((p) => p.status === 'closed');
  const isArmed = status.config.armed;
  const isLive = status.config.mode === 'live';

  const minutesToClock = (min: number) => {
    const total = 9 * 60 + 15 + min;
    const hh = String(Math.floor(total / 60)).padStart(2, '0');
    const mm = String(total % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  };

  return (
    <div className="space-y-5">
      {/* Header & Global Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--nd-border)] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--nd-ink)]">
              Algo Trading Desk
            </h1>
            <span
              className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                isArmed
                  ? isLive
                    ? 'bg-[var(--nd-danger-soft)] border-[#F6C8BF] text-[var(--nd-danger)]'
                    : 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]/35 text-[var(--nd-accent)]'
                  : 'bg-[var(--nd-surface-muted)] border-[var(--nd-border)] text-[var(--nd-muted)]'
              }`}
            >
              {isArmed ? (isLive ? 'LIVE ARMED' : 'PAPER ARMED') : 'DISARMED'}
            </span>
            {status.pairAutoArmedSymbol && (
              <span className="px-2 py-0.5 text-[11px] font-semibold rounded border bg-[var(--nd-amber-soft)] border-[var(--nd-amber)]/35 text-[var(--nd-amber)]">
                5m Pair Armed: {status.pairAutoArmedSymbol}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-[var(--nd-muted)]">
            Runs backtested strategies on the server so qualifying setups are captured automatically without manual delays.
            <span className="ml-2 font-mono text-xs text-[var(--nd-muted)]">{status.istLabel}</span>
            <span className="mx-1.5 text-[var(--nd-border-strong)]">·</span>
            <span className={status.marketOpen ? 'text-[var(--nd-accent)] font-medium' : 'text-[var(--nd-amber)] font-medium'}>
              {status.marketOpen ? 'Strategy session open' : 'Strategy session closed'}
            </span>
          </p>
          <p className="mt-1 text-[11px] text-[var(--nd-muted)]">Local worker: <b className={status.worker?.running ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>{status.worker?.running ? 'running without browser' : 'not running'}</b> · Store: <b>{status.worker?.storage ?? (status.durableStorage ? 'local' : 'unavailable')}</b> · Upstox token: <b>{status.hasUpstoxToken ? 'configured; freshness validated per scan' : 'not configured'}</b></p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleScanNow()}
            disabled={scanning || busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[var(--nd-ink)] bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-lg hover:bg-[var(--nd-surface-hover)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning…' : 'Scan Now'}
          </button>

          {!isArmed ? (
            <button
              type="button"
              onClick={() => void handleArm()}
              disabled={busy || summary.riskHalted}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 cursor-pointer ${
                draft.mode === 'live'
                  ? 'bg-[var(--nd-danger)] hover:bg-[#B3351C]'
                  : 'bg-[var(--nd-accent)] hover:bg-[var(--nd-accent-hover)]'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              {draft.mode === 'live' ? 'Arm Live Algo' : 'Start Paper Trading'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleKillSwitch()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[var(--nd-danger)] hover:bg-[#D1482A] rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Kill Switch
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border text-xs ${
            notice.tone === 'ok'
              ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]/35 text-[var(--nd-accent)]'
              : notice.tone === 'warn'
              ? 'bg-[var(--nd-amber-soft)] border-[var(--nd-amber)]/35 text-[var(--nd-amber)]'
              : 'bg-[var(--nd-danger-soft)] border-[#F6C8BF] text-[var(--nd-danger)]'
          }`}
        >
          <span className="flex items-center gap-2">
            {notice.tone === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {status.backgroundExecution === false && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] px-4 py-3 text-xs text-[#765800]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Hosted Algo automation is paused: this deployment has no durable paper state or always-on scanner. Start the project’s persistent local server for paper execution, or connect durable storage and a scheduled worker before enabling hosted automation.
          </span>
        </div>
      )}

      {summary.riskHalted && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[#F6C8BF] bg-[var(--nd-danger-soft)] text-xs text-[var(--nd-danger)]">
          <div className="flex items-center gap-2 font-medium">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            Daily loss limit hit for {summary.sessionDate}. Auto-execution is halted to protect capital.
          </div>
          <button
            type="button"
            onClick={() => void callAction('reset-paper', {}, 'Paper trades and daily halt cleared.', true)}
            className="px-3 py-1.5 font-semibold bg-[var(--nd-surface)] border border-[#F6C8BF] rounded-lg hover:bg-[var(--nd-danger-soft)] cursor-pointer"
          >
            Reset Paper Run
          </button>
        </div>
      )}

      {summary.profitLocked && !summary.riskHalted && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] text-xs text-[#047857]">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Daily Profit Target ({formatInr(status.config.dailyProfitLockRs)}) locked for {summary.sessionDate}! Trading is paused to protect your gains.
          </div>
          <button
            type="button"
            onClick={() => void callAction('reset-paper', {}, 'Profit lock cleared for a fresh paper run.', true)}
            className="px-3 py-1.5 font-semibold bg-[var(--nd-surface)] border border-[#6EE7B7] rounded-lg hover:bg-[#F0FDF4] cursor-pointer"
          >
            Reset Paper Run
          </button>
        </div>
      )}

      {/* KPI Strip: Account Balance & Performance */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-px bg-[var(--nd-border)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] text-[var(--nd-muted)]">Paper Balance</div>
          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[var(--nd-ink)]">
            {formatInr(summary.paperBalanceRs)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
            Base {formatInr(status.config.paperCapital)}
          </div>
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] text-[var(--nd-muted)]">Upstox Balance</div>
          <div
            className={`mt-1 text-lg font-mono font-semibold tabular-nums ${
              status.availableMargin !== null ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'
            }`}
          >
            {status.availableMargin !== null ? formatInr(status.availableMargin) : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--nd-muted)]">
            {status.availableMargin !== null ? (
              <span>
                {status.hasStaticIp ? `Ready · ${status.accountMask || 'Upstox'}` : 'Static IP needed'}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onNavigateTab('snipper')}
                className="inline-flex items-center gap-1 font-semibold text-[var(--nd-info)] hover:underline cursor-pointer"
              >
                <Link2 className="w-3 h-3" />
                {status.hasUpstoxToken ? 'Session expired' : 'Connect Upstox'}
              </button>
            )}
          </div>
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] text-[var(--nd-muted)]">Daily P&amp;L</div>
          <div
            className={`mt-1 text-lg font-mono font-semibold tabular-nums ${
              summary.dailyPnlRs > 0
                ? 'text-[var(--nd-accent)]'
                : summary.dailyPnlRs < 0
                ? 'text-[var(--nd-danger)]'
                : 'text-[var(--nd-ink)]'
            }`}
          >
            {formatInr(summary.dailyPnlRs)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
            Cap {formatInr(status.config.maxDailyLossRs)}
          </div>
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] text-[var(--nd-muted)]">Trades Today</div>
          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[var(--nd-ink)]">
            {summary.tradesToday} / {status.config.maxTradesPerDay}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
            {summary.winsToday}W · {summary.lossesToday}L closed
          </div>
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] text-[var(--nd-muted)]">Open Positions</div>
          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[var(--nd-ink)]">
            {summary.openCount}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
            MTM {formatInr(summary.unrealizedPnlRs)}
          </div>
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] text-[var(--nd-muted)]">Cumulative Win Rate</div>
          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[var(--nd-ink)]">
            {summary.totalClosed > 0 ? `${summary.winRatePct.toFixed(1)}%` : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
            {summary.totalClosed} closed · {formatInr(summary.cumulativePnlRs)}
          </div>
        </div>
      </div>

      {/* Simplified Hands-Off Algo Execution Pipeline */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            step: '1',
            title: 'Auto Signal Scan',
            detail: `${draft.symbols.length} index · ${draft.strategies.length} strategies · ${draft.timeframe}`,
            active: isArmed,
          },
          {
            step: '2',
            title: 'Entry Confirmation',
            detail: draft.acceptAllSignals
              ? draft.candleCloseConfirm
                ? 'Every eligible PAPER signal · candle-close ON'
                : 'Every eligible PAPER signal · instant trigger'
              : 'Strict filter · Manual review only',
            active: draft.acceptAllSignals,
          },
          {
            step: '3',
            title: 'Risk & SL Guard',
            detail: `${draft.lots} lot · Buffer ${draft.slBufferPts} pts · CD ${draft.cooldownBarsAfterSl}b`,
            active: true,
          },
          {
            step: '4',
            title: 'Auto Exit & Lock',
            detail: `Lock ${formatInr(draft.dailyProfitLockRs)} · Max Loss ${formatInr(draft.maxDailyLossRs)}`,
            active: summary.profitLocked || summary.riskHalted,
          },
        ].map((stage) => (
          <div
            key={stage.step}
            className={`rounded-xl border px-4 py-3 ${
              stage.active
                ? 'border-[var(--nd-accent)]/35 bg-[#F5FCF9]'
                : 'border-[var(--nd-border)] bg-[var(--nd-surface)]'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--nd-ink)]">
              <span
                className={`inline-flex h-5 w-5 items-center justify-center rounded-md text-[10px] font-bold ${
                  stage.active ? 'bg-[var(--nd-accent)] text-white' : 'bg-[#EEF0F4] text-[var(--nd-muted)]'
                }`}
              >
                {stage.step}
              </span>
              <span>{stage.title}</span>
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#5A6272]">
              {stage.detail}
            </div>
          </div>
        ))}
      </section>

      {/* Simple Algo Discipline Controls: the only place for quick paper settings */}
      <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Paper trading controls</h2>
              <span className="rounded-full bg-[var(--nd-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--nd-accent)]">SAFE MODE</span>
            </div>
            <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-[var(--nd-muted)]">
              Choose whether signals wait for your review or automatically open a PAPER position. The kill switch, fresh-data check, entry window, risk limits and duplicate-position guard still apply.
            </p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:min-w-[340px]">
            <span className="text-[11px] font-medium text-[var(--nd-muted)]">When a qualifying signal appears</span>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-1">
              <button
                type="button"
                onClick={() => handlePaperExecutionPolicy(false)}
                disabled={busy}
                className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  !draft.acceptAllSignals ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-sm' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                }`}
              >
                Review first
              </button>
              <button
                type="button"
                onClick={() => handlePaperExecutionPolicy(true)}
                disabled={busy || draft.mode !== 'paper'}
                className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  draft.acceptAllSignals ? 'bg-[var(--nd-accent)] text-white shadow-sm' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                }`}
              >
                Execute every PAPER signal
              </button>
            </div>
            <span className="text-[10px] text-[var(--nd-muted)]">
              {draft.acceptAllSignals ? 'ON · eligible signals create paper positions automatically' : 'OFF · no automatic paper entries'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-3 py-2.5">
          <div>
            <div className="text-xs font-semibold text-[var(--nd-ink)]">Manual paper entries</div>
            <div className="text-[10px] text-[var(--nd-muted)]">Independent permission for reviewed CE/PE tickets. It does not arm automatic strategy execution.</div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--nd-ink)]">
            <input
              type="checkbox"
              checked={draft.manualPaperEnabled}
              onChange={(event) => updateDraft('manualPaperEnabled', event.target.checked)}
              disabled={busy || draft.mode !== 'paper'}
            />
            {draft.manualPaperEnabled ? 'Enabled' : 'Disabled'}
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Trading permission readiness">
          {[
            ['Observation', true, 'Monitoring only'],
            ['Manual paper', draft.manualPaperEnabled && !draft.killSwitch && draft.mode === 'paper', 'Reviewed entries'],
            ['Automatic paper', draft.armed && draft.acceptAllSignals && !draft.killSwitch && draft.mode === 'paper', 'Strategy entries'],
            ['Live broker', false, 'Disabled in release'],
          ].map(([label, ready, detail]) => (
            <div key={String(label)} className={`rounded-lg border px-2.5 py-2 ${ready ? 'border-[var(--nd-accent)]/40 bg-[var(--nd-accent-soft)]' : 'border-[var(--nd-border)] bg-[var(--nd-surface)]'}`}>
              <div className="text-[10px] font-semibold text-[var(--nd-ink)]">{String(label)}</div>
              <div className={`mt-0.5 text-[10px] font-medium ${ready ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-muted)]'}`}>{ready ? 'READY' : 'BLOCKED'} · {String(detail)}</div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 border-t border-[var(--nd-border)] pt-4">
          <div className="flex flex-wrap items-end gap-3.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--nd-muted)]">Max Daily Loss (₹)</span>
              <input
                type="number"
                min={500}
                step={500}
                value={draft.maxDailyLossRs}
                onChange={(e) =>
                  updateDraft('maxDailyLossRs', Math.max(500, Number(e.target.value) || 500))
                }
                className="w-32 px-3 py-2 text-sm font-mono font-semibold tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded-lg text-[var(--nd-ink)] focus:outline-none focus:border-[var(--nd-accent)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[#047857]">Daily Profit Lock (₹)</span>
              <input
                type="number"
                min={0}
                step={500}
                value={profitLockInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setProfitLockInput(raw);
                  if (raw.trim() === '') {
                    setDirty(true);
                    return;
                  }
                  const value = Number(raw);
                  if (Number.isFinite(value)) updateDraft('dailyProfitLockRs', Math.max(0, value));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveConfig();
                }}
                aria-label="Daily Profit Lock in rupees"
                className="w-32 px-3 py-2 text-sm font-mono font-semibold tabular-nums bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg text-[#047857] focus:outline-none focus:border-[var(--nd-accent)]"
              />
              <span className="block text-[10px] text-[var(--nd-muted)]">Press Enter or Save Settings</span>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--nd-muted)]">Lots / Trade</span>
              <input
                type="number"
                min={1}
                max={25}
                value={draft.lots}
                onChange={(e) => updateDraft('lots', Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
                className="w-20 px-3 py-2 text-sm font-mono font-semibold tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded-lg text-[var(--nd-ink)] focus:outline-none focus:border-[var(--nd-accent)]"
              />
            </label>

            <div className="space-y-1">
              <span className="text-[11px] font-medium text-[var(--nd-muted)] block">Mode</span>
              <div className="inline-flex p-0.5 bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg">
                {(['paper', 'live'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      if (onRequestModeChange) onRequestModeChange(m);
                      else updateDraft('mode', m);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                      draft.mode === m
                        ? m === 'live'
                          ? 'bg-[var(--nd-danger)] text-white'
                          : 'bg-[var(--nd-surface)] text-[var(--nd-accent)] border border-[var(--nd-border)] shadow-xs'
                        : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    {m === 'paper' ? 'Paper' : 'Live Upstox'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="px-3.5 py-2 text-xs font-medium text-[var(--nd-body)] bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] hover:bg-[#EEF0F4] rounded-lg cursor-pointer"
            >
              {showAdvanced ? 'Hide Advanced' : 'Advanced Rules'}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveConfig()}
              disabled={busy || !dirty}
              className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:opacity-40 ${
                dirty ? 'bg-[var(--nd-accent)] hover:bg-[var(--nd-accent-hover)]' : 'bg-[#1E2233]'
              }`}
            >
              {dirty ? 'Save Settings' : 'Saved'}
            </button>
          </div>
        </div>

        {/* Anti-Stop-Loss Hunting Protection Strip */}
        <div className="pt-3 border-t border-[var(--nd-border)] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-[var(--nd-ink)] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[var(--nd-accent)]" />
              Anti-SL-Hunting:
            </span>
            <label className="flex items-center gap-1.5 cursor-pointer text-[var(--nd-body)]">
              <input
                type="checkbox"
                checked={draft.candleCloseConfirm}
                disabled={busy}
                onChange={(e) =>
                  void handleInstantToggle(
                    'candleCloseConfirm',
                    e.target.checked,
                    e.target.checked
                      ? 'Candle-Close Confirm ON and saved.'
                      : 'Candle-Close Confirm OFF and saved.'
                  )
                }
                className="accent-[var(--nd-accent)] cursor-pointer"
              />
              <span>Candle-Close Confirm</span>
            </label>
            <label className="flex items-center gap-1.5 text-[var(--nd-body)]">
              <span>SL Buffer</span>
              <input
                type="number"
                min={0}
                max={40}
                step={1}
                value={draft.slBufferPts}
                onChange={(e) => updateDraft('slBufferPts', Math.max(0, Math.min(40, Number(e.target.value) || 0)))}
                className="w-14 px-2 py-0.5 font-mono text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded text-[var(--nd-ink)]"
              />
              <span className="text-[var(--nd-muted)]">pts</span>
            </label>
            <label className="flex items-center gap-1.5 text-[var(--nd-body)]">
              <span>Cooldown after SL</span>
              <input
                type="number"
                min={0}
                max={12}
                value={draft.cooldownBarsAfterSl}
                onChange={(e) => updateDraft('cooldownBarsAfterSl', Math.max(0, Math.min(12, Number(e.target.value) || 0)))}
                className="w-12 px-2 py-0.5 font-mono text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded text-[var(--nd-ink)]"
              />
              <span className="text-[var(--nd-muted)]">bars</span>
            </label>
          </div>
          <span className="text-[11px] text-[var(--nd-muted)]">
            Active: {draft.strategies.length} strategies · {draft.enabledPatterns.length} patterns · {draft.timeframe} · Sq-Off {minutesToClock(draft.autoSquareOffMinutes)} IST
          </span>
        </div>
      </section>

      {/* Main 2-column Desk */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Advanced Strategy & Risk Settings (collapsible for clean focus) */}
        {showAdvanced && (
        <section className="xl:col-span-4 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-[var(--nd-border)] pb-3">
            <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Strategy &amp; Risk Rules</h2>
            {dirty && (
              <span className="text-[11px] font-medium text-[var(--nd-amber)]">Unsaved</span>
            )}
          </div>

          {/* Execution Mode */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--nd-body)]">Execution Mode</div>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg">
              {(['paper', 'live'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => updateDraft('mode', m)}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    draft.mode === m
                      ? m === 'live'
                        ? 'bg-[var(--nd-danger)] text-white'
                        : 'bg-[var(--nd-surface)] text-[var(--nd-accent)] shadow-sm border border-[var(--nd-border)]'
                      : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  {m === 'paper' ? 'Paper (Dry-Run)' : 'Live (Upstox GTT)'}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[var(--nd-muted)]">
              {draft.mode === 'paper'
                ? 'Simulates fills, SL, target, and brokerage using real market data with zero capital risk.'
                : 'Sends real multi-leg intraday GTT bracket orders via Upstox v3 when guards pass.'}
            </p>
          </div>

          {/* Indices */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--nd-body)]">Indices</span>
              <span className="text-[11px] text-[var(--nd-muted)]">Multi-index scan</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {ALL_SYMBOLS.map((sym) => {
                const active = draft.symbols.includes(sym);
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => toggleSymbol(sym)}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)] text-[var(--nd-accent)]'
                        : 'bg-[var(--nd-surface)] border-[var(--nd-border)] text-[var(--nd-muted)] hover:border-[#CBD0D8]'
                    }`}
                  >
                    {SYMBOL_CATALOG[sym].shortName}
                    <span className="ml-1.5 font-mono text-[10px] opacity-75">
                      L{SYMBOL_CATALOG[sym].lotSize}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Strategies */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--nd-body)]">Active Strategies</span>
              <button
                type="button"
                onClick={() => onNavigateTab('backtest')}
                className="text-[11px] font-semibold text-[var(--nd-info)] hover:underline cursor-pointer"
              >
                Tune in Backtest
              </button>
            </div>
            <div className="space-y-1.5">
              {ALL_ALGO_STRATEGY_IDS.map((id) => {
                const meta = ALGO_STRATEGY_CATALOG[id];
                const checked = draft.strategies.includes(id);
                return (
                  <label
                    key={id}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#F8FCFA] border-[var(--nd-accent)]/35'
                        : 'bg-[var(--nd-surface)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleStrategy(id)}
                      className="mt-0.5 accent-[var(--nd-accent)] cursor-pointer"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--nd-ink)]">
                        <span>{meta.shortName}</span>
                        <span className="rounded bg-[var(--nd-surface-muted)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--nd-muted)]">{meta.version}</span>
                        <span className="text-[9px] font-normal uppercase tracking-wide text-[var(--nd-amber)]">{meta.validation}</span>
                        <span className="text-[10px] font-normal text-[var(--nd-muted)]">
                          {meta.timeframes}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--nd-muted)] leading-snug mt-0.5">
                        {meta.summary}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
            {draft.strategies.includes('fundflow_opposite_premium_sniper') && (
              <div className="mt-3 rounded-xl border border-[#F3D5A6] bg-[#FFFBF3] p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-[#7A4B00]">Fund Flow Opposite Premium Sniper · v1.0.0</div>
                    <p className="mt-1 text-[11px] leading-snug text-[var(--nd-amber)]">Previous close → nearest 100 Fund Flow → exact reference CE/PE premiums → H2/L2. A CE setup needs rising monitored CE plus falling monitored PE at or below Snipper + 8; PE is symmetric.</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#FFF0C2] px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-[var(--nd-amber)]">Research only</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[10px] text-[#6B5A3B] sm:grid-cols-4">
                  <span><b className="text-[#7A4B00]">H1</b> FF + Snipper</span>
                  <span><b className="text-[#7A4B00]">H2</b> FF + 26.11%</span>
                  <span><b className="text-[#7A4B00]">L2</b> FF − 26.11%</span>
                  <span><b className="text-[#7A4B00]">L1</b> FF − Snipper</span>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#F3D5A6] pt-3">
                  <label className="text-[11px] font-medium text-[#7A4B00]">Confirmation</label>
                  <select value={draft.sniperStrategyMode} onChange={(event) => updateDraft('sniperStrategyMode', event.target.value as AlgoConfig['sniperStrategyMode'])} className="rounded-lg border border-[#EBCB93] bg-[var(--nd-surface)] px-2.5 py-1.5 text-[11px] text-[#5E4300]">
                    <option value="AGGRESSIVE">Aggressive · provisional</option>
                    <option value="BALANCED">Balanced · completed 5m</option>
                    <option value="CONSERVATIVE">Conservative · next close</option>
                  </select>
                  <span className="text-[10px] text-[var(--nd-amber)]">No auto orders, paper fills, or Telegram trading alerts in Phase 1.</span>
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3 pt-3 border-t border-[var(--nd-border)]">
              <label className="space-y-1 block">
                <span className="text-[11px] text-[var(--nd-muted)]">Dual Sniper confirmation</span>
                <select value={draft.sniperStrategyMode} onChange={(event) => updateDraft('sniperStrategyMode', event.target.value as AlgoConfig['sniperStrategyMode'])} className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]">
                  <option value="AGGRESSIVE">Aggressive warnings (no auto-entry)</option>
                  <option value="BALANCED">Balanced candle confirmation</option>
                  <option value="CONSERVATIVE">Conservative high-break confirmation</option>
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="text-[11px] text-[var(--nd-muted)]">Dual Sniper exit policy</span>
                <select value={draft.sniperExitPolicy} onChange={(event) => updateDraft('sniperExitPolicy', event.target.value as AlgoConfig['sniperExitPolicy'])} className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]">
                  <option value="ORIGINAL_FIXED">Original fixed stop / target</option>
                  <option value="BREAK_EVEN">Cost-adjusted break-even</option>
                  <option value="TARGET_TRAIL">Target trailing stop</option>
                  <option value="ATR_TRAIL">ATR trailing stop</option>
                  <option value="SWING_LOW_TRAIL">Completed swing-low trail</option>
                  <option value="REVERSAL_EXIT">Momentum deterioration exit</option>
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="text-[11px] text-[var(--nd-muted)]">Opposite-side policy</span>
                <select value={draft.sniperReversalPolicy} onChange={(event) => updateDraft('sniperReversalPolicy', event.target.value as AlgoConfig['sniperReversalPolicy'])} className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]">
                  <option value="HOLD_EXISTING">Hold existing</option>
                  <option value="EXIT_ON_CONFIRMED_REVERSAL">Exit on confirmed reversal</option>
                  <option value="EXIT_AND_REEVALUATE">Exit and reevaluate opposite entry</option>
                  <option value="EXIT_ON_OWN_INVALIDATION">Exit on own invalidation</option>
                </select>
              </label>
            </div>
          </div>

          {/* Numeric Risk Limits */}
          <div className="grid grid-cols-2 gap-3 pt-1 border-t border-[var(--nd-border)]">
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Risk sizing</span>
              <select value={draft.riskSizingMode} onChange={(e) => updateDraft('riskSizingMode', e.target.value as AlgoConfig['riskSizingMode'])} className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"><option value="fixed_lot">Fixed lots, risk capped</option><option value="risk_percent">Risk percentage</option></select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Risk per trade (%)</span>
              <input type="number" min={0.1} max={10} step={0.1} value={draft.riskPerTradePct} onChange={(e) => updateDraft('riskPerTradePct', Math.max(0.1, Number(e.target.value) || 0.1))} className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]" />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Maximum risk / trade (₹)</span>
              <input type="number" min={500} step={500} value={draft.maxRiskPerTradeRs} onChange={(e) => updateDraft('maxRiskPerTradeRs', Math.max(500, Number(e.target.value) || 500))} className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]" />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Maximum open risk (₹)</span>
              <input type="number" min={500} step={500} value={draft.maxOpenRiskRs} onChange={(e) => updateDraft('maxOpenRiskRs', Math.max(500, Number(e.target.value) || 500))} className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]" />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max concurrent positions</span>
              <input type="number" min={1} max={10} value={draft.maxConcurrentPositions} onChange={(e) => updateDraft('maxConcurrentPositions', Math.max(1, Number(e.target.value) || 1))} className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]" />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max consecutive losses</span>
              <input type="number" min={1} max={25} value={draft.maxConsecutiveLosses} onChange={(e) => updateDraft('maxConsecutiveLosses', Math.max(1, Number(e.target.value) || 1))} className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]" />
            </label>
            <label className="col-span-2 flex items-center gap-2 text-[11px] font-semibold text-[var(--nd-danger)]">
              <input type="checkbox" checked={draft.killSwitch} onChange={(e) => updateDraft('killSwitch', e.target.checked)} className="accent-[#C94126]" />
              Kill switch — blocks all new PAPER entries until explicitly cleared while disarmed.
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Timeframe</span>
              <select
                value={draft.timeframe}
                onChange={(e) => updateDraft('timeframe', e.target.value as '5m' | '15m')}
                className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              >
                <option value="5m">5 min</option>
                <option value="15m">15 min</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Lots / Trade</span>
              <input
                type="number"
                min={1}
                max={25}
                value={draft.lots}
                onChange={(e) => updateDraft('lots', Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Trades / Day</span>
              <input
                type="number"
                min={1}
                max={25}
                value={draft.maxTradesPerDay}
                onChange={(e) =>
                  updateDraft('maxTradesPerDay', Math.max(1, Number(e.target.value) || 1))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Daily Loss (₹)</span>
              <input
                type="number"
                min={500}
                step={500}
                value={draft.maxDailyLossRs}
                onChange={(e) =>
                  updateDraft('maxDailyLossRs', Math.max(500, Number(e.target.value) || 500))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Premium (₹)</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={draft.maxPremiumPerTradeRs}
                onChange={(e) =>
                  updateDraft('maxPremiumPerTradeRs', Math.max(1000, Number(e.target.value) || 1000))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Slippage (pts)</span>
              <input
                type="number"
                min={0}
                max={10}
                step={0.5}
                value={draft.slippagePoints}
                onChange={(e) =>
                  updateDraft('slippagePoints', Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block col-span-2">
              <span className="text-[11px] text-[var(--nd-muted)]">Paper Virtual Capital (₹)</span>
              <input
                type="number"
                min={10000}
                max={10000000}
                step={10000}
                value={draft.paperCapital}
                onChange={(e) =>
                  updateDraft('paperCapital', Math.max(10000, Number(e.target.value) || 100000))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
          </div>

          <div className="flex items-center justify-between text-[11px] text-[var(--nd-muted)] bg-[var(--nd-surface-muted)] px-3 py-2 rounded-lg border border-[var(--nd-border)]">
            <span>Entry window (IST)</span>
            <span className="font-mono text-[var(--nd-ink)]">
              {minutesToClock(draft.entryStartMinutes)} – {minutesToClock(draft.entryCutoffMinutes)} · SqOff {minutesToClock(draft.autoSquareOffMinutes)}
            </span>
          </div>

          <label className="flex items-center justify-between text-xs text-[var(--nd-body)] cursor-pointer">
            <span>Move SL to Breakeven at +1R</span>
            <input
              type="checkbox"
              checked={draft.breakevenAtOneR}
              onChange={(e) => updateDraft('breakevenAtOneR', e.target.checked)}
              className="w-4 h-4 accent-[var(--nd-accent)] cursor-pointer"
            />
          </label>

          {draft.mode === 'live' && !isArmed && (
            <div className="p-3 rounded-lg border border-[#F6C8BF] bg-[var(--nd-danger-soft)] space-y-2 text-[11px] text-[#7A271A]">
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                Live Broker Authorization Required
              </div>
              <p>
                Orders place real Upstox multi-leg GTT brackets (`ENTRY`, `STOPLOSS`, `TARGET`). Stops can slip in fast markets and the full option premium is at risk.
              </p>
              <label className="flex items-start gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={liveConsent}
                  onChange={(e) => setLiveConsent(e.target.checked)}
                  className="mt-0.5 accent-[#C94126] cursor-pointer"
                />
                <span>I authorize automatic live Upstox orders within these exact daily risk caps.</span>
              </label>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleSaveConfig()}
              disabled={busy || !dirty}
              className="flex-1 py-2 text-xs font-semibold text-white bg-[#1E2233] hover:bg-[#2F354D] rounded-lg disabled:opacity-40 cursor-pointer"
            >
              Save Rules
            </button>
            <button
              type="button"
              onClick={() => void callAction('reset-paper', {}, 'Paper ledger cleared for a fresh run.', true)}
              disabled={busy}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-[var(--nd-muted)] bg-[var(--nd-surface)] border border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)] rounded-lg cursor-pointer"
              title="Clear paper positions and daily loss halt"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Paper
            </button>
          </div>
        </section>
        )}

        {/* Right: Positions + Signals + Past Win-Rate Tester */}
        <div className={`${showAdvanced ? 'xl:col-span-8' : 'xl:col-span-12'} space-y-5`}>
          {/* Past Data Strategy Win-Rate Tester */}
          <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-[var(--nd-info)]" />
                <div>
                  <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Test Strategies on Past Data</h2>
                  <p className="text-[11px] text-[var(--nd-muted)]">
                    Ranks strategies by 1-month win rate and net P&amp;L so you can drop losing rules. Past results do not guarantee future profits.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={evalSymbol}
                  onChange={(e) => setEvalSymbol(e.target.value as SymbolId)}
                  aria-label="Test index"
                  className="px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
                >
                  {ALL_SYMBOLS.map((sym) => (
                    <option key={sym} value={sym}>
                      {SYMBOL_CATALOG[sym].shortName}
                    </option>
                  ))}
                </select>
                <select
                  value={evalTimeframe}
                  onChange={(e) => setEvalTimeframe(e.target.value as '5m' | '15m')}
                  aria-label="Test timeframe"
                  className="px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
                >
                  <option value="5m">5m</option>
                  <option value="15m">15m</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleRunEval()}
                  disabled={evalBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#5367F5] hover:bg-[#4458E0] rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${evalBusy ? 'animate-spin' : ''}`} />
                  {evalBusy ? 'Testing…' : 'Run Past Test'}
                </button>
                {evalResult && (
                  <button
                    type="button"
                    onClick={() => void handleKeepWinning()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--nd-danger)] bg-[var(--nd-danger-soft)] border border-[#F6C8BF] hover:bg-[#FCE5E0] rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Keep Winning Only
                  </button>
                )}
              </div>
            </div>

            {!evalResult ? (
              <div className="px-5 py-6 text-center text-xs text-[var(--nd-muted)]">
                Click <b className="text-[var(--nd-ink)]">Run Past Test</b> to see the <b>Success Ratio % Bar</b> for every strategy and candlestick pattern on 1 month of {SYMBOL_CATALOG[evalSymbol].shortName} {evalTimeframe} candles — then check only the accurate ones and click Save.
              </div>
            ) : (
              <div className="divide-y divide-[var(--nd-border)]">
                {/* Strategy Accuracy % Bars with inline checkboxes */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-b border-[var(--nd-border)]">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Run</th>
                        <th className="px-3 py-2.5 font-medium">Strategy</th>
                        <th className="px-3 py-2.5 font-medium w-44">Accuracy % Bar</th>
                        <th className="px-3 py-2.5 font-medium text-right">Trades</th>
                        <th className="px-3 py-2.5 font-medium text-right">PF</th>
                        <th className="px-3 py-2.5 font-medium text-right">Net P&amp;L</th>
                        <th className="px-4 py-2.5 font-medium text-right">Verdict</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--nd-border)] font-mono tabular-nums">
                      {evalResult.rows.map((row) => {
                        const checked = draft.strategies.includes(row.strategyId);
                        const barColor =
                          row.trades === 0
                            ? 'bg-[#D0D5DD]'
                            : row.winRate >= 55
                            ? 'bg-[var(--nd-accent)]'
                            : row.winRate >= 45
                            ? 'bg-[#D97706]'
                            : 'bg-[var(--nd-danger)]';
                        return (
                          <tr key={row.strategyId} className="hover:bg-[var(--nd-surface-hover)]">
                            <td className="px-4 py-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleStrategy(row.strategyId)}
                                className="w-4 h-4 accent-[var(--nd-accent)] cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-2.5 font-sans">
                              <div className="font-semibold text-[var(--nd-ink)]">{row.strategyName}</div>
                              <div className="text-[10px] text-[var(--nd-muted)]">{row.note}</div>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-2">
                                <div className="flex-1 h-2 bg-[#ECEFF3] rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${barColor}`}
                                    style={{ width: `${row.trades > 0 ? Math.max(4, Math.min(100, row.winRate)) : 0}%` }}
                                  />
                                </div>
                                <span className="w-11 text-right font-semibold text-[var(--nd-ink)]">
                                  {row.trades > 0 ? `${row.winRate.toFixed(0)}%` : '—'}
                                </span>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right text-[var(--nd-body)]">
                              {row.trades} <span className="text-[#9CA3AF]">({row.wins}W/{row.losses}L)</span>
                            </td>
                            <td className="px-3 py-2.5 text-right text-[var(--nd-ink)]">
                              {row.trades > 0 ? row.profitFactor.toFixed(2) : '—'}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-semibold ${
                                row.trades === 0
                                  ? 'text-[var(--nd-muted)]'
                                  : row.netPnlRs >= 0
                                  ? 'text-[var(--nd-accent)]'
                                  : 'text-[var(--nd-danger)]'
                              }`}
                            >
                              {row.trades > 0 ? formatInr(row.netPnlRs) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-sans">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  row.verdict === 'keep'
                                    ? 'bg-[#D1FAE5] text-[#047857]'
                                    : row.verdict === 'drop'
                                    ? 'bg-[#FEE2E2] text-[var(--nd-danger)]'
                                    : 'bg-[#FEF3C7] text-[var(--nd-amber)]'
                                }`}
                              >
                                {row.verdict === 'keep' ? 'Keep' : row.verdict === 'drop' ? 'Drop' : 'Watch'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Candlestick Pattern Accuracy % Bars */}
                {evalResult.patternStats && evalResult.patternStats.length > 0 && (
                  <div className="p-4 bg-[var(--nd-surface-muted)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-[var(--nd-ink)]">
                          Candlestick Signal Accuracy % (with {draft.slBufferPts}pt SL Buffer{draft.candleCloseConfirm ? ' + Candle-Close SL' : ''})
                        </h3>
                        <p className="text-[11px] text-[var(--nd-muted)]">
                          Check only the signals you trust, then click Save Settings above.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {evalResult.patternStats.map((ps) => {
                        const enabled = draft.enabledPatterns.includes(ps.tag);
                        const barColor =
                          ps.trades === 0
                            ? 'bg-[#D0D5DD]'
                            : ps.winRate >= 52
                            ? 'bg-[var(--nd-accent)]'
                            : ps.winRate >= 42
                            ? 'bg-[#D97706]'
                            : 'bg-[var(--nd-danger)]';
                        return (
                          <label
                            key={ps.tag}
                            className={`flex flex-col gap-1.5 p-3 rounded-lg border cursor-pointer bg-[var(--nd-surface)] ${
                              enabled ? 'border-[#A7F3D0]' : 'border-[var(--nd-border)] opacity-75'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={enabled}
                                  onChange={() => {
                                    const next = enabled
                                      ? draft.enabledPatterns.filter((x) => x !== ps.tag)
                                      : [...draft.enabledPatterns, ps.tag];
                                    updateDraft('enabledPatterns', next);
                                  }}
                                  className="w-3.5 h-3.5 accent-[var(--nd-accent)] cursor-pointer"
                                />
                                <span
                                  className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                                    ps.optionType === 'CE'
                                      ? 'bg-[#D1FAE5] text-[#047857]'
                                      : 'bg-[#FEE2E2] text-[var(--nd-danger)]'
                                  }`}
                                >
                                  {ps.tag}
                                </span>
                                <span className="text-[11px] font-semibold text-[var(--nd-ink)] truncate">
                                  {ps.name}
                                </span>
                              </div>
                              <span className="font-mono text-xs font-bold text-[var(--nd-ink)]">
                                {ps.trades > 0 ? `${ps.winRate.toFixed(0)}%` : '—'}
                              </span>
                            </div>
                            <div className="h-1.5 bg-[#ECEFF3] rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${barColor}`}
                                style={{ width: `${ps.trades > 0 ? Math.max(4, Math.min(100, ps.winRate)) : 0}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px] font-mono text-[var(--nd-muted)]">
                              <span>{ps.wins}W / {ps.losses}L ({ps.trades} trades)</span>
                              <span className={ps.netPoints >= 0 ? 'text-[#047857] font-semibold' : 'text-[var(--nd-danger)] font-semibold'}>
                                {ps.netPoints >= 0 ? '+' : ''}{ps.netPoints.toFixed(0)} pts
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Detected Signals */}
          <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[var(--nd-accent)]" />
                <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Detected Strategy Signals</h2>
              </div>
              <span className="text-[11px] text-[var(--nd-muted)]">
                {status.lastScanAt
                  ? `Last scan ${formatIstDateTime(status.lastScanAt)}`
                  : status.lastScanNote}
              </span>
            </div>

            {candidates.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-[var(--nd-muted)]">
                No signals cached yet. Click <b className="text-[var(--nd-ink)]">Scan Now</b> to evaluate your selected strategies on the latest market candles.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-b border-[var(--nd-border)]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Signal (IST)</th>
                      <th className="px-3 py-2.5 font-medium">Index / Side</th>
                      <th className="px-3 py-2.5 font-medium">Strategy</th>
                      <th className="px-3 py-2.5 font-medium text-right">Entry</th>
                      <th className="px-3 py-2.5 font-medium text-right">SL / Target</th>
                      <th className="px-4 py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nd-border)] font-mono tabular-nums">
                    {candidates.map((cand) => (
                      <tr key={cand.id} className="hover:bg-[var(--nd-surface-hover)]">
                        <td className="px-4 py-2.5 text-[var(--nd-muted)] whitespace-nowrap">
                          {formatIstDateTime(cand.time)}
                          {cand.isFresh && (
                            <span className="ml-1.5 text-[10px] font-sans font-semibold text-[var(--nd-accent)]">
                              Fresh
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-sans font-semibold whitespace-nowrap">
                          <span className="text-[var(--nd-ink)]">{SYMBOL_CATALOG[cand.symbol].shortName}</span>
                          <span
                            className={`ml-1.5 ${
                              cand.optionType === 'CE' ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                            }`}
                          >
                            {cand.optionType}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-sans text-[var(--nd-body)]">
                          <div>{cand.strategyName}</div>
                          <div className="text-[10px] text-[var(--nd-muted)] truncate max-w-[220px]">
                            {cand.reason}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-[var(--nd-ink)]">
                          {formatPrice(cand.entrySpot)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span className="text-[var(--nd-danger)]">{formatPrice(cand.stopSpot)}</span>
                          <span className="mx-1 text-[var(--nd-border-strong)]">/</span>
                          <span className="text-[var(--nd-accent)]">{formatPrice(cand.targetSpot)}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={busy || draft.mode !== 'paper' || !cand.isFresh}
                            onClick={() =>
                              void callAction(
                                'simulate-trade',
                                { candidateId: cand.id },
                                `Opened paper test trade for ${cand.symbol} ${cand.optionType}.`,
                                false
                              )
                            }
                            className="px-2.5 py-1 text-[11px] font-sans font-semibold text-[var(--nd-accent)] bg-[var(--nd-accent-soft)] border border-[var(--nd-accent)]/35 rounded hover:bg-[var(--nd-accent-soft)]/80 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            {draft.mode !== 'paper' ? 'Paper mode only' : cand.isFresh ? 'Test Paper' : 'Stale signal'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Active & Closed Positions */}
          <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">
                Automated Positions ({openPositions.length} open · {closedPositions.length} closed)
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('snipper')}
                className="text-[11px] font-semibold text-[var(--nd-accent)] hover:underline cursor-pointer"
              >
                Open 5m Pair Watch →
              </button>
            </div>

            {positions.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-[var(--nd-muted)]">
                No automated positions yet. Arm Paper Mode or click <b className="text-[var(--nd-ink)]">Test Paper</b> on any detected signal to verify execution and trailing rules.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[340px]">
                <table className="w-full text-xs text-left">
                  <thead className="sticky top-0 bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-b border-[var(--nd-border)] z-10">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Mode / Contract</th>
                      <th className="px-3 py-2.5 font-medium">Strategy</th>
                      <th className="px-3 py-2.5 font-medium text-right">Qty</th>
                      <th className="px-3 py-2.5 font-medium text-right">Opt Entry / LTP</th>
                      <th className="px-3 py-2.5 font-medium text-right">Spot SL / Tgt</th>
                      <th className="px-3 py-2.5 font-medium text-right">Net P&amp;L</th>
                      <th className="px-4 py-2.5 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nd-border)] font-mono tabular-nums">
                    {positions.map((pos) => (
                      <tr key={pos.id} className="hover:bg-[var(--nd-surface-hover)]">
                        <td className="px-4 py-2.5 font-sans">
                          <div className="flex items-center gap-1.5 font-semibold text-[var(--nd-ink)]">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded ${
                                pos.mode === 'live'
                                  ? 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
                                  : 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                              }`}
                            >
                              {pos.mode.toUpperCase()}
                            </span>
                            <span>{pos.tradingSymbol}</span>
                          </div>
                          <div className="text-[10px] text-[var(--nd-muted)] mt-0.5">
                            {formatIstDateTime(pos.entryTime)}
                            {pos.brokerOrderId ? ` · GTT ${pos.brokerOrderId}` : ''}
                            {pos.priceSource === 'spot_delta_sim' ? ' · Delta est.' : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-sans text-[var(--nd-body)]">
                          {pos.strategyName}
                          {pos.breakevenArmed && (
                            <div className="text-[10px] text-[var(--nd-accent)] font-medium">BE armed</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[var(--nd-body)]">{pos.quantity}</td>
                        <td className="px-3 py-2.5 text-right text-[var(--nd-ink)]">
                          ₹{pos.entryOptionPrice.toFixed(1)} → ₹{pos.currentOptionPrice.toFixed(1)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span className="text-[var(--nd-danger)]">{formatPrice(pos.stopSpot)}</span>
                          <span className="mx-1 text-[var(--nd-border-strong)]">/</span>
                          <span className="text-[var(--nd-accent)]">{formatPrice(pos.targetSpot)}</span>
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-semibold ${
                            pos.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                          }`}
                        >
                          {formatInr(pos.netPnlRs)}
                          <div className="text-[10px] font-normal text-[var(--nd-muted)]">
                            {pos.rMultiple >= 0 ? '+' : ''}
                            {pos.rMultiple.toFixed(2)}R
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-sans">
                          {pos.status === 'open' && pos.mode === 'paper' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void callAction('close-position', { id: pos.id }, 'Paper position closed.', false)
                              }
                              className="px-2.5 py-1 text-[11px] font-semibold text-[var(--nd-danger)] bg-[var(--nd-danger-soft)] border border-[#F6C8BF] rounded hover:bg-[#FCE5E0] cursor-pointer"
                            >
                              Close
                            </button>
                          ) : (
                            <span className="capitalize text-[var(--nd-muted)]">
                              {pos.status === 'open'
                                ? 'Open (Broker)'
                                : pos.exitReason?.replaceAll('_', ' ') ?? 'Closed'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Decision & Audit Log */}
          <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Execution &amp; Decision Log</h2>
              <span className="text-[11px] text-[var(--nd-muted)]">
                Every entry, skip reason, and risk halt recorded here
              </span>
            </div>
            <div className="max-h-[260px] overflow-y-auto divide-y divide-[var(--nd-border)]">
              {logs.map((entry) => (
                <div key={entry.id} className="px-5 py-2.5 flex items-start gap-3 text-xs">
                  <span className="font-mono text-[11px] text-[var(--nd-muted)] whitespace-nowrap shrink-0 tabular-nums pt-0.5">
                    {formatIstDateTime(entry.time)}
                  </span>
                  <span
                    className={`uppercase text-[10px] font-semibold w-12 shrink-0 pt-0.5 ${
                      entry.level === 'trade'
                        ? 'text-[var(--nd-accent)]'
                        : entry.level === 'risk' || entry.level === 'error'
                        ? 'text-[var(--nd-danger)]'
                        : entry.level === 'skip'
                        ? 'text-[var(--nd-amber)]'
                        : 'text-[var(--nd-muted)]'
                    }`}
                  >
                    {entry.level}
                  </span>
                  <span className="text-[var(--nd-body)] leading-relaxed">{entry.message}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
