import { useCallback, useEffect, useRef, useState } from 'react';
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

type NumericFieldKey =
  | 'lots'
  | 'maxTradesPerDay'
  | 'maxDailyLossRs'
  | 'dailyProfitLockRs'
  | 'maxPremiumPerTradeRs'
  | 'paperCapital'
  | 'slippagePoints'
  | 'riskPerTradePct'
  | 'maxRiskPerTradeRs'
  | 'maxOpenRiskRs'
  | 'maxConcurrentPositions'
  | 'maxConsecutiveLosses'
  | 'slBufferPts'
  | 'cooldownBarsAfterSl';

const NUMERIC_RULES: Record<NumericFieldKey, { min: number; max: number; integer?: boolean }> = {
  lots: { min: 1, max: 25, integer: true },
  maxTradesPerDay: { min: 1, max: 25, integer: true },
  maxDailyLossRs: { min: 500, max: 500000 },
  dailyProfitLockRs: { min: 0, max: 500000 },
  maxPremiumPerTradeRs: { min: 1000, max: 1000000 },
  paperCapital: { min: 10000, max: 10000000 },
  slippagePoints: { min: 0, max: 10 },
  riskPerTradePct: { min: 0.1, max: 10 },
  maxRiskPerTradeRs: { min: 500, max: 1000000 },
  maxOpenRiskRs: { min: 500, max: 2000000 },
  maxConcurrentPositions: { min: 1, max: 10, integer: true },
  maxConsecutiveLosses: { min: 1, max: 25, integer: true },
  slBufferPts: { min: 0, max: 40 },
  cooldownBarsAfterSl: { min: 0, max: 12, integer: true },
};

const NUMERIC_KEYS = Object.keys(NUMERIC_RULES) as NumericFieldKey[];

function clampNumericValue(key: NumericFieldKey, raw: number): number {
  const { min, max, integer } = NUMERIC_RULES[key];
  const clamped = Math.max(min, Math.min(max, raw));
  return integer ? Math.round(clamped) : Math.round(clamped * 100) / 100;
}

function configToNumInputs(cfg: AlgoConfig): Record<NumericFieldKey, string> {
  return {
    lots: String(cfg.lots),
    maxTradesPerDay: String(cfg.maxTradesPerDay),
    maxDailyLossRs: String(cfg.maxDailyLossRs),
    dailyProfitLockRs: String(cfg.dailyProfitLockRs),
    maxPremiumPerTradeRs: String(cfg.maxPremiumPerTradeRs),
    paperCapital: String(cfg.paperCapital),
    slippagePoints: String(cfg.slippagePoints),
    riskPerTradePct: String(cfg.riskPerTradePct),
    maxRiskPerTradeRs: String(cfg.maxRiskPerTradeRs),
    maxOpenRiskRs: String(cfg.maxOpenRiskRs),
    maxConcurrentPositions: String(cfg.maxConcurrentPositions),
    maxConsecutiveLosses: String(cfg.maxConsecutiveLosses),
    slBufferPts: String(cfg.slBufferPts),
    cooldownBarsAfterSl: String(cfg.cooldownBarsAfterSl),
  };
}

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
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [evalSymbol, setEvalSymbol] = useState<SymbolId>('NIFTY50');
  const [evalTimeframe, setEvalTimeframe] = useState<'5m' | '15m'>('5m');
  const [evalBusy, setEvalBusy] = useState(false);
  const [evalResult, setEvalResult] = useState<StrategyEvalResponse | null>(null);
  const [numInputs, setNumInputs] = useState<Record<NumericFieldKey, string> | null>(null);

  // Refs keep polling callbacks stable so changing `dirty` never triggers
  // fetchStatus(true) and overwrites the user's unsaved edits.
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const applyServerStatus = useCallback((data: AlgoStatusResponse, forceDraft = false) => {
    setStatus(data);
    onStatusChangeRef.current?.(data.config.armed, data.config.mode);
    if (forceDraft || !dirtyRef.current) {
      setDraft(data.config);
      setNumInputs(configToNumInputs(data.config));
      dirtyRef.current = false;
      setDirty(false);
    }
  }, []);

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

  const handleNumericChange = (key: NumericFieldKey, raw: string) => {
    dirtyRef.current = true;
    setDirty(true);
    setNumInputs((prev) => (prev ? { ...prev, [key]: raw } : prev));
    const trimmed = raw.trim();
    if (trimmed === '') return;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      setDraft((prev) => (prev ? { ...prev, [key]: parsed } : prev));
    }
  };

  const handleNumericBlur = (key: NumericFieldKey) => {
    if (!draft || !numInputs) return;
    const trimmed = (numInputs[key] ?? '').trim();
    const parsed = Number(trimmed);
    const resolved =
      trimmed === '' || !Number.isFinite(parsed)
        ? draft[key]
        : clampNumericValue(key, parsed);
    setDraft((prev) => (prev ? { ...prev, [key]: resolved } : prev));
    setNumInputs((prev) => (prev ? { ...prev, [key]: String(resolved) } : prev));
  };

  const handleSaveConfig = async () => {
    if (!draft || !numInputs) return;
    const nextDraft: AlgoConfig = { ...draft };
    for (const key of NUMERIC_KEYS) {
      const trimmed = (numInputs[key] ?? '').trim();
      const parsed = Number(trimmed);
      nextDraft[key] =
        trimmed === '' || !Number.isFinite(parsed)
          ? clampNumericValue(key, draft[key])
          : clampNumericValue(key, parsed);
    }
    setDraft(nextDraft);
    setNumInputs(configToNumInputs(nextDraft));
    await callAction('config', nextDraft, 'All trading & risk settings saved.', true);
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
      'Kill switch turned ON. Automated entries stopped. Existing Upstox positions stay with your broker.',
      true
    );
    setLiveConsent(false);
  };

  const handleClearKillSwitch = async () => {
    if (!status) return;
    await callAction(
      'config',
      { ...status.config, killSwitch: false },
      'Kill switch turned OFF. You can now arm paper auto-trading.',
      true
    );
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
    dirtyRef.current = true;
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
  const killSwitchOn = status.config.killSwitch;
  const openLegacyPaper = positions.filter((p) => p.status === 'open' && p.mode === 'paper');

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
              disabled={busy || summary.riskHalted || killSwitchOn}
              title={killSwitchOn ? 'Turn Kill Switch OFF first' : undefined}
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
              Stop &amp; Kill Switch
            </button>
          )}
        </div>
      </div>

      {/* Prominent Kill Switch Control — Always visible (never buried in Advanced Rules) */}
      <section
        aria-label="Kill switch control"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3.5 ${
          killSwitchOn
            ? 'border-[var(--nd-danger)]/45 bg-[var(--nd-danger-soft)]'
            : 'border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)]'
        }`}
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            {killSwitchOn ? (
              <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--nd-danger)]" />
            ) : (
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--nd-accent)]" />
            )}
            <span className={`text-sm font-semibold ${killSwitchOn ? 'text-[var(--nd-danger)]' : 'text-[var(--nd-accent)]'}`}>
              Kill Switch: {killSwitchOn ? 'ON — All new entries blocked' : 'OFF — Ready to arm'}
            </span>
          </div>
          <p className="text-xs text-[var(--nd-body)]">
            {killSwitchOn
              ? openLegacyPaper.length > 0
                ? `Close ${openLegacyPaper.length} open legacy algo paper position${openLegacyPaper.length === 1 ? '' : 's'} before turning the kill switch OFF.`
                : 'Click "Turn Kill Switch OFF" to allow manual paper trades or arm paper auto-trading.'
              : 'Turn the kill switch ON at any time to immediately disarm automation and block all new entries.'}
          </p>
          <p className="text-[11px] text-[var(--nd-muted)]">
            Live Upstox auto-execution is currently locked server-side in this release (<code className="font-mono">serverSafety.ts</code>). Paper auto-trading runs safely on real market data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {killSwitchOn && openLegacyPaper.length > 0 && (
            <a
              href="#positions"
              className="rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] px-3 py-2 text-xs font-medium text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)]"
            >
              Open Positions →
            </a>
          )}
          {killSwitchOn ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleClearKillSwitch()}
              className="rounded-lg bg-[var(--nd-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--nd-accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Updating…' : 'Turn Kill Switch OFF'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleKillSwitch()}
              className="rounded-lg bg-[var(--nd-danger)] px-4 py-2 text-xs font-semibold text-white hover:brightness-95 disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Stopping…' : 'Turn Kill Switch ON'}
            </button>
          )}
        </div>
      </section>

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
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)] text-xs text-[var(--nd-accent)]">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Daily Profit Target ({formatInr(status.config.dailyProfitLockRs)}) locked for {summary.sessionDate}! Trading is paused to protect your gains.
          </div>
          <button
            type="button"
            onClick={() => void callAction('reset-paper', {}, 'Profit lock cleared for a fresh paper run.', true)}
            className="px-3 py-1.5 font-semibold bg-[var(--nd-surface)] border border-[var(--nd-accent)]/35 rounded-lg hover:bg-[var(--nd-surface-hover)] cursor-pointer"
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

      {/* ONE Unified Trading, Risk & Strategy Settings Card — nothing hidden, nothing duplicated */}
      <section aria-label="All trading settings" className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl divide-y divide-[var(--nd-border)]">
        {/* Section Header & Save Bar */}
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">All Trading Settings</h2>
              {dirty ? (
                <span className="rounded-md bg-[var(--nd-amber-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--nd-amber)]">
                  Unsaved changes
                </span>
              ) : (
                <span className="rounded-md bg-[var(--nd-surface-muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--nd-muted)]">
                  All saved
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">
              Every mode, risk limit, protection rule, and strategy setting in one place.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void callAction('reset-paper', {}, 'Paper ledger cleared for a fresh run.', true)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[var(--nd-body)] bg-[var(--nd-surface)] border border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)] rounded-lg cursor-pointer disabled:opacity-50"
              title="Clear paper positions and daily loss halt"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Paper
            </button>
            <button
              type="button"
              onClick={() => void handleSaveConfig()}
              disabled={busy || !dirty}
              className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:opacity-40 ${
                dirty ? 'bg-[var(--nd-accent)] hover:bg-[var(--nd-accent-hover)]' : 'bg-[var(--nd-ink)]'
              }`}
            >
              {busy ? 'Saving…' : dirty ? 'Save Settings' : 'Saved'}
            </button>
          </div>
        </div>

        {/* 1. Execution, Mode & Market */}
        <div className="p-5 space-y-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--nd-muted)]">
            1. Mode &amp; Order Execution
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-[var(--nd-muted)] block">Trading Mode</span>
              <div className="grid grid-cols-2 p-0.5 bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg">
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

            <div className="space-y-1.5 md:col-span-2 lg:col-span-1">
              <span className="text-[11px] font-medium text-[var(--nd-muted)] block">When signal arrives</span>
              <div className="grid grid-cols-2 p-0.5 bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg">
                <button
                  type="button"
                  onClick={() => handlePaperExecutionPolicy(false)}
                  disabled={busy}
                  className={`rounded-md px-2 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    !draft.acceptAllSignals ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  Review first
                </button>
                <button
                  type="button"
                  onClick={() => handlePaperExecutionPolicy(true)}
                  disabled={busy || draft.mode !== 'paper'}
                  className={`rounded-md px-2 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    draft.acceptAllSignals ? 'bg-[var(--nd-accent)] text-white shadow-xs' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  Auto PAPER
                </button>
              </div>
            </div>

            <label className="space-y-1.5 block">
              <span className="text-[11px] font-medium text-[var(--nd-muted)]">Lots / Trade</span>
              <input
                type="number"
                min={1}
                max={25}
                value={numInputs?.lots ?? String(draft.lots)}
                onChange={(e) => handleNumericChange('lots', e.target.value)}
                onBlur={() => handleNumericBlur('lots')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-3 py-1.5 text-sm font-mono font-semibold tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded-lg text-[var(--nd-ink)] focus:outline-none focus:border-[var(--nd-accent)]"
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-[11px] font-medium text-[var(--nd-muted)]">Timeframe</span>
              <select
                value={draft.timeframe}
                onChange={(e) => updateDraft('timeframe', e.target.value as '5m' | '15m')}
                className="w-full px-3 py-1.5 text-sm bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded-lg text-[var(--nd-ink)]"
              >
                <option value="5m">5 min</option>
                <option value="15m">15 min</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--nd-muted)] mr-1">Indices:</span>
              {ALL_SYMBOLS.map((sym) => {
                const active = draft.symbols.includes(sym);
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => toggleSymbol(sym)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)] text-[var(--nd-accent)]'
                        : 'bg-[var(--nd-surface)] border-[var(--nd-border)] text-[var(--nd-muted)] hover:border-[var(--nd-border-strong)]'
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

            <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--nd-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.manualPaperEnabled}
                onChange={(event) => updateDraft('manualPaperEnabled', event.target.checked)}
                disabled={busy || draft.mode !== 'paper'}
                className="w-4 h-4 accent-[var(--nd-accent)] cursor-pointer"
              />
              <span>Allow manual paper tickets</span>
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Trading permission readiness">
            {[
              ['Observation', true, 'Live monitoring'],
              ['Manual paper', draft.manualPaperEnabled && !draft.killSwitch && draft.mode === 'paper', 'Reviewed tickets'],
              ['Auto paper', draft.armed && draft.acceptAllSignals && !draft.killSwitch && draft.mode === 'paper', 'Strategy entries'],
              ['Live Upstox', false, 'Locked in serverSafety.ts'],
            ].map(([label, ready, detail]) => (
              <div key={String(label)} className={`rounded-lg border px-2.5 py-1.5 ${ready ? 'border-[var(--nd-accent)]/40 bg-[var(--nd-accent-soft)]' : 'border-[var(--nd-border)] bg-[var(--nd-surface-muted)]'}`}>
                <div className="text-[10.5px] font-semibold text-[var(--nd-ink)]">{String(label)}</div>
                <div className={`text-[10px] font-medium ${ready ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-muted)]'}`}>{ready ? 'READY' : 'BLOCKED'} · {String(detail)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* 2. Capital, Risk Limits & Position Sizing */}
        <div className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--nd-muted)]">
              2. Risk &amp; Capital Limits
            </span>
            <span className="text-[11px] font-mono text-[var(--nd-muted)]">
              Window: {minutesToClock(draft.entryStartMinutes)} – {minutesToClock(draft.entryCutoffMinutes)} IST · Sq-Off {minutesToClock(draft.autoSquareOffMinutes)}
            </span>
          </div>
          {isArmed && (
            <p className="text-[11px] text-[var(--nd-amber)]">
              Automation is currently armed. Tightening limits works immediately; turn automation OFF first before loosening risk limits.
            </p>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Daily Loss (₹)</span>
              <input
                type="number"
                min={500}
                step={500}
                value={numInputs?.maxDailyLossRs ?? String(draft.maxDailyLossRs)}
                onChange={(e) => handleNumericChange('maxDailyLossRs', e.target.value)}
                onBlur={() => handleNumericBlur('maxDailyLossRs')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] font-medium text-[var(--nd-accent)]">Daily Profit Lock (₹)</span>
              <input
                type="number"
                min={0}
                step={500}
                value={numInputs?.dailyProfitLockRs ?? String(draft.dailyProfitLockRs)}
                onChange={(e) => handleNumericChange('dailyProfitLockRs', e.target.value)}
                onBlur={() => handleNumericBlur('dailyProfitLockRs')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                aria-label="Daily Profit Lock in rupees"
                className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold tabular-nums bg-[var(--nd-accent-soft)] border border-[var(--nd-accent)]/40 rounded-lg text-[var(--nd-accent)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Trades / Day</span>
              <input
                type="number"
                min={1}
                max={25}
                value={numInputs?.maxTradesPerDay ?? String(draft.maxTradesPerDay)}
                onChange={(e) => handleNumericChange('maxTradesPerDay', e.target.value)}
                onBlur={() => handleNumericBlur('maxTradesPerDay')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Premium (₹)</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={numInputs?.maxPremiumPerTradeRs ?? String(draft.maxPremiumPerTradeRs)}
                onChange={(e) => handleNumericChange('maxPremiumPerTradeRs', e.target.value)}
                onBlur={() => handleNumericBlur('maxPremiumPerTradeRs')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Paper Capital (₹)</span>
              <input
                type="number"
                min={10000}
                max={10000000}
                step={10000}
                value={numInputs?.paperCapital ?? String(draft.paperCapital)}
                onChange={(e) => handleNumericChange('paperCapital', e.target.value)}
                onBlur={() => handleNumericBlur('paperCapital')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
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
                value={numInputs?.slippagePoints ?? String(draft.slippagePoints)}
                onChange={(e) => handleNumericChange('slippagePoints', e.target.value)}
                onBlur={() => handleNumericBlur('slippagePoints')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Risk Sizing</span>
              <select
                value={draft.riskSizingMode}
                onChange={(e) => updateDraft('riskSizingMode', e.target.value as AlgoConfig['riskSizingMode'])}
                className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              >
                <option value="fixed_lot">Fixed lots</option>
                <option value="risk_percent">Risk %</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Risk / Trade (%)</span>
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.1}
                value={numInputs?.riskPerTradePct ?? String(draft.riskPerTradePct)}
                onChange={(e) => handleNumericChange('riskPerTradePct', e.target.value)}
                onBlur={() => handleNumericBlur('riskPerTradePct')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Risk / Trade (₹)</span>
              <input
                type="number"
                min={500}
                step={500}
                value={numInputs?.maxRiskPerTradeRs ?? String(draft.maxRiskPerTradeRs)}
                onChange={(e) => handleNumericChange('maxRiskPerTradeRs', e.target.value)}
                onBlur={() => handleNumericBlur('maxRiskPerTradeRs')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Open Risk (₹)</span>
              <input
                type="number"
                min={500}
                step={500}
                value={numInputs?.maxOpenRiskRs ?? String(draft.maxOpenRiskRs)}
                onChange={(e) => handleNumericChange('maxOpenRiskRs', e.target.value)}
                onBlur={() => handleNumericBlur('maxOpenRiskRs')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Open Positions</span>
              <input
                type="number"
                min={1}
                max={10}
                value={numInputs?.maxConcurrentPositions ?? String(draft.maxConcurrentPositions)}
                onChange={(e) => handleNumericChange('maxConcurrentPositions', e.target.value)}
                onBlur={() => handleNumericBlur('maxConcurrentPositions')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Max Loss Streak</span>
              <input
                type="number"
                min={1}
                max={25}
                value={numInputs?.maxConsecutiveLosses ?? String(draft.maxConsecutiveLosses)}
                onChange={(e) => handleNumericChange('maxConsecutiveLosses', e.target.value)}
                onBlur={() => handleNumericBlur('maxConsecutiveLosses')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              />
            </label>
          </div>
        </div>

        {/* 3. Stop-Loss & Entry Protection */}
        <div className="p-5 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--nd-muted)] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
            3. Stop-Loss &amp; Entry Protection
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--nd-ink)]">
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
                className="w-4 h-4 accent-[var(--nd-accent)] cursor-pointer"
              />
              <span>Candle-Close Confirm</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--nd-ink)]">
              <input
                type="checkbox"
                checked={draft.breakevenAtOneR}
                onChange={(e) => updateDraft('breakevenAtOneR', e.target.checked)}
                className="w-4 h-4 accent-[var(--nd-accent)] cursor-pointer"
              />
              <span>Move SL to Breakeven at +1R</span>
            </label>

            <label className="inline-flex items-center gap-2 text-[var(--nd-body)]">
              <span>SL Buffer</span>
              <input
                type="number"
                min={0}
                max={40}
                step={1}
                value={numInputs?.slBufferPts ?? String(draft.slBufferPts)}
                onChange={(e) => handleNumericChange('slBufferPts', e.target.value)}
                onBlur={() => handleNumericBlur('slBufferPts')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-16 px-2 py-1 font-mono text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded-md text-[var(--nd-ink)]"
              />
              <span className="text-[var(--nd-muted)]">pts</span>
            </label>

            <label className="inline-flex items-center gap-2 text-[var(--nd-body)]">
              <span>Cooldown after SL</span>
              <input
                type="number"
                min={0}
                max={12}
                value={numInputs?.cooldownBarsAfterSl ?? String(draft.cooldownBarsAfterSl)}
                onChange={(e) => handleNumericChange('cooldownBarsAfterSl', e.target.value)}
                onBlur={() => handleNumericBlur('cooldownBarsAfterSl')}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveConfig(); }}
                className="w-14 px-2 py-1 font-mono text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border-strong)] rounded-md text-[var(--nd-ink)]"
              />
              <span className="text-[var(--nd-muted)]">bars</span>
            </label>
          </div>
        </div>

        {/* 4. Strategies & Sniper Exit Policy */}
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--nd-muted)]">
              4. Active Strategies ({draft.strategies.length}) &amp; Sniper Rules
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('backtest')}
              className="text-xs font-semibold text-[var(--nd-info)] hover:underline cursor-pointer"
            >
              Tune in Backtest →
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {ALL_ALGO_STRATEGY_IDS.map((id) => {
              const meta = ALGO_STRATEGY_CATALOG[id];
              const checked = draft.strategies.includes(id);
              return (
                <label
                  key={id}
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]/40'
                      : 'bg-[var(--nd-surface)] border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleStrategy(id)}
                    className="mt-0.5 accent-[var(--nd-accent)] cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--nd-ink)]">
                      <span>{meta.shortName}</span>
                      <span className="rounded bg-[var(--nd-surface-muted)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--nd-muted)]">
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Sniper Confirmation</span>
              <select
                value={draft.sniperStrategyMode}
                onChange={(event) => updateDraft('sniperStrategyMode', event.target.value as AlgoConfig['sniperStrategyMode'])}
                className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              >
                <option value="AGGRESSIVE">Aggressive (warning only)</option>
                <option value="BALANCED">Balanced (completed candle)</option>
                <option value="CONSERVATIVE">Conservative (high break)</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Sniper Exit Policy</span>
              <select
                value={draft.sniperExitPolicy}
                onChange={(event) => updateDraft('sniperExitPolicy', event.target.value as AlgoConfig['sniperExitPolicy'])}
                className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              >
                <option value="ORIGINAL_FIXED">Fixed stop / target</option>
                <option value="BREAK_EVEN">Cost-adjusted break-even</option>
                <option value="TARGET_TRAIL">Target trailing stop</option>
                <option value="ATR_TRAIL">ATR trailing stop</option>
                <option value="SWING_LOW_TRAIL">Swing-low trail</option>
                <option value="REVERSAL_EXIT">Momentum exit</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--nd-muted)]">Opposite-Side Policy</span>
              <select
                value={draft.sniperReversalPolicy}
                onChange={(event) => updateDraft('sniperReversalPolicy', event.target.value as AlgoConfig['sniperReversalPolicy'])}
                className="w-full px-2.5 py-1.5 text-xs bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[var(--nd-ink)]"
              >
                <option value="HOLD_EXISTING">Hold existing</option>
                <option value="EXIT_ON_CONFIRMED_REVERSAL">Exit on reversal</option>
                <option value="EXIT_AND_REEVALUATE">Exit &amp; re-evaluate</option>
                <option value="EXIT_ON_OWN_INVALIDATION">Exit on invalidation</option>
              </select>
            </label>
          </div>

          {draft.mode === 'live' && !isArmed && (
            <div className="p-3.5 rounded-lg border border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] space-y-2 text-[11px] text-[var(--nd-danger)]">
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                Live Broker Authorization (currently locked server-side)
              </div>
              <p className="text-[var(--nd-body)]">
                Live Upstox orders are hard-blocked by <code className="font-mono">serverSafety.ts</code> in this release. When unlocked in a controlled deployment, real multi-leg GTT brackets will follow these exact risk caps.
              </p>
              <label className="flex items-start gap-2 cursor-pointer pt-0.5 text-[var(--nd-ink)]">
                <input
                  type="checkbox"
                  checked={liveConsent}
                  onChange={(e) => setLiveConsent(e.target.checked)}
                  className="mt-0.5 accent-[var(--nd-danger)] cursor-pointer"
                />
                <span>I understand live orders carry real capital risk and respect these daily limits.</span>
              </label>
            </div>
          )}
        </div>
      </section>

      {/* Activity, Backtest Check & Logs */}
      <div className="space-y-5">
        <div className="space-y-5">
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
