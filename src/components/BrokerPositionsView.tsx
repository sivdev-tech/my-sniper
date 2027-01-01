import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, BriefcaseBusiness, LayoutGrid, List, RefreshCw, ShieldCheck } from 'lucide-react';
import { formatInr, formatIstDateTime } from '../engine/indicators';
import {
  applyManualPaperTicks,
  MANUAL_PAPER_ORDERS_EVENT,
  readManualPaperOrders,
  resolveManualPaperOrderKeys,
  type ManualPaperOrder,
} from '../engine/manualPaperOrders';
import type { AlgoPosition, AlgoStatusResponse } from '../types/algo';
import type { UpstoxPositionRecord } from '../types/trading';
import type { UpstoxMarketTick } from '../utils/upstoxFeed';

const STALE_QUOTE_MS = 60_000;

function formatAge(timestampMs: number | undefined): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return 'timestamp unavailable';
  const seconds = Math.max(0, Math.round((Date.now() - timestampMs) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m ago`;
  return new Date(timestampMs).toLocaleTimeString('en-IN', { hour12: false });
}

function detectOptType(label: string): 'CE' | 'PE' | null {
  if (/\bCE\b|CALL/i.test(label)) return 'CE';
  if (/\bPE\b|PUT/i.test(label)) return 'PE';
  return null;
}

function ExposureCard({
  ledger,
  contract,
  sub,
  qty,
  entry,
  current,
  pnl,
  mtmAvailable,
  freshness,
}: {
  ledger: string;
  contract: string;
  sub: string;
  qty: string | number;
  entry: number;
  current: number | null;
  pnl: number | null;
  mtmAvailable: boolean;
  freshness?: string;
}) {
  const optType = detectOptType(contract);
  const pctMove = entry > 0 && current != null && current > 0 ? ((current - entry) / entry) * 100 : null;
  const barPct = pctMove == null ? 0 : Math.min(100, Math.max(6, Math.abs(pctMove) * 2.5));
  const profit = pnl != null && pnl >= 0;

  return (
    <article className="nd-card-interactive rounded-xl overflow-hidden flex flex-col">
      <div className={`h-1 w-full ${
        !mtmAvailable
          ? 'bg-[var(--nd-amber)]'
          : pnl == null
          ? 'bg-[var(--nd-border-strong)]'
          : profit
          ? 'bg-[var(--nd-accent)]'
          : 'bg-[var(--nd-danger)]'
      }`} />
      <div className="p-3.5 flex-1 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] text-[var(--nd-muted)]">
                {ledger}
              </span>
              {optType && (
                <span className={`text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded ${
                  optType === 'CE' ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
                }`}>
                  {optType}
                </span>
              )}
            </div>
            <h3 className="mt-1.5 text-sm font-bold text-[var(--nd-ink)] truncate">{contract}</h3>
            <p className="text-[10.5px] text-[var(--nd-muted)] truncate">{sub}</p>
          </div>

          <div className="text-right shrink-0 font-mono tabular-nums">
            <div className="text-[9.5px] font-sans text-[var(--nd-muted)]">MTM / Net</div>
            {mtmAvailable && pnl != null ? (
              <div className={`text-base font-bold leading-tight ${profit ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                {formatInr(pnl)}
              </div>
            ) : (
              <div className="text-[11px] font-sans font-semibold text-[var(--nd-amber)]">Unavailable</div>
            )}
            {pctMove != null && (
              <div className={`text-[10px] font-semibold ${pctMove >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                {pctMove >= 0 ? '+' : ''}{pctMove.toFixed(1)}%
              </div>
            )}
          </div>
        </div>

        {/* Visual Entry -> LTP Move Bar */}
        <div className="space-y-1">
          <div className="h-1.5 w-full rounded-full bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] overflow-hidden">
            {pctMove != null && (
              <div
                className={`h-full rounded-full transition-[width] duration-300 ${pctMove >= 0 ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-danger)]'}`}
                style={{ width: `${barPct}%` }}
              />
            )}
          </div>
          {freshness && (
            <div className="flex justify-between text-[10px] font-mono text-[var(--nd-muted)]">
              <span>{freshness}</span>
              {!mtmAvailable && pnl != null && <span>Last known: {formatInr(pnl)}</span>}
            </div>
          )}
        </div>

        <div className="mt-auto grid grid-cols-3 gap-2 pt-2.5 border-t border-[var(--nd-border)] font-mono tabular-nums text-[11px]">
          <div>
            <div className="font-sans text-[9.5px] text-[var(--nd-muted)]">Qty</div>
            <div className="font-semibold text-[var(--nd-ink)]">{qty}</div>
          </div>
          <div>
            <div className="font-sans text-[9.5px] text-[var(--nd-muted)]">Entry</div>
            <div className="font-semibold text-[var(--nd-body)]">{formatInr(entry)}</div>
          </div>
          <div className="text-right">
            <div className="font-sans text-[9.5px] text-[var(--nd-muted)]">LTP / Exit</div>
            <div className="font-semibold text-[var(--nd-ink)]">{current != null && current > 0 ? formatInr(current) : '—'}</div>
          </div>
        </div>
      </div>
    </article>
  );
}

export function BrokerPositionsView() {
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [brokerPositions, setBrokerPositions] = useState<UpstoxPositionRecord[]>([]);
  const [algoPositions, setAlgoPositions] = useState<AlgoPosition[]>([]);
  const [paperOrders, setPaperOrders] = useState<ManualPaperOrder[]>([]);
  const [canonicalPositions, setCanonicalPositions] = useState<Array<Record<string, unknown>>>([]);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [paperFeedState, setPaperFeedState] = useState<'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable'>('unavailable');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [brokerRes, algoRes, canonicalRes] = await Promise.all([
        fetch('/api/upstox/positions', { cache: 'no-store' }),
        fetch('/api/algo/status', { cache: 'no-store' }),
        fetch('/api/algo/execution/positions', { cache: 'no-store' }),
      ]);
      const brokerData = await brokerRes.json().catch(() => ({})) as { connected?: boolean; positions?: UpstoxPositionRecord[]; error?: string };
      const algoData = await algoRes.json().catch(() => ({})) as AlgoStatusResponse;
      const canonicalData = await canonicalRes.json().catch(() => ({})) as { positions?: Array<Record<string, unknown>> };
      if (brokerRes.ok) {
        setConnected(brokerData.connected === true);
        setBrokerPositions(Array.isArray(brokerData.positions) ? brokerData.positions.filter((p) => Number(p.quantity) !== 0) : []);
      } else {
        setConnected(false);
        setError(brokerData.error ?? `Broker positions returned ${brokerRes.status}`);
      }
      if (algoRes.ok) setAlgoPositions(Array.isArray(algoData.positions) ? algoData.positions : []);
      if (canonicalRes.ok) setCanonicalPositions(Array.isArray(canonicalData.positions) ? canonicalData.positions : []);
      setUpdatedAt(Date.now());
    } catch (cause) {
      setConnected(false);
      setError(cause instanceof Error ? cause.message : 'Could not load positions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const syncPaper = () => {
      const snapshot = readManualPaperOrders();
      setPaperOrders(snapshot);
      void resolveManualPaperOrderKeys(snapshot).then((resolved) => {
        if (active) setPaperOrders(resolved);
      });
    };
    syncPaper();
    window.addEventListener(MANUAL_PAPER_ORDERS_EVENT, syncPaper);
    window.addEventListener('storage', syncPaper);
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(MANUAL_PAPER_ORDERS_EVENT, syncPaper);
      window.removeEventListener('storage', syncPaper);
    };
  }, [load]);

  const paperTickKeys = useMemo(
    () => [...new Set(paperOrders.filter((o) => o.status === 'open' && o.instrumentKey).map((o) => o.instrumentKey as string))],
    [paperOrders],
  );

  useEffect(() => {
    if (!paperTickKeys.length) return;
    let active = true;
    let backendFeedState: 'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable' = 'connecting';
    const stream = new EventSource(`/api/market-feed/stream?mode=full&keys=${encodeURIComponent(paperTickKeys.join(','))}`);
    const applyTicks = (ticks: UpstoxMarketTick[]) => {
      if (!active || !ticks.length) return;
      setPaperOrders((current) => applyManualPaperTicks(current, ticks));
    };
    stream.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { type?: string; state?: typeof backendFeedState; ticks?: UpstoxMarketTick[]; cached?: UpstoxMarketTick[] };
        if (payload.type === 'status' && payload.state) {
          backendFeedState = payload.state;
          setPaperFeedState(payload.state === 'live' ? 'live' : payload.state === 'reconnecting' ? 'reconnecting' : 'polling');
        }
        if (payload.cached) applyTicks(payload.cached);
        if (payload.ticks) applyTicks(payload.ticks);
      } catch { /* ignore malformed tick */ }
    };
    stream.onerror = () => { if (active) { backendFeedState = 'reconnecting'; setPaperFeedState('reconnecting'); } };
    const pollFallback = async () => {
      if (!active || backendFeedState === 'live' || backendFeedState === 'polling') return;
      try {
        const res = await fetch(`/api/market-feed/quotes?keys=${encodeURIComponent(paperTickKeys.join(','))}`, { cache: 'no-store' });
        const payload = await res.json() as { ticks?: UpstoxMarketTick[]; feed?: { state?: typeof backendFeedState } };
        if (payload.feed?.state) backendFeedState = payload.feed.state;
        if (res.ok && payload.ticks?.length) {
          setPaperFeedState('polling');
          applyTicks(payload.ticks);
        }
      } catch {
        if (active) setPaperFeedState('unavailable');
      }
    };
    void pollFallback();
    const pollTimer = window.setInterval(() => void pollFallback(), 3000);
    return () => { active = false; window.clearInterval(pollTimer); stream.close(); };
  }, [paperTickKeys]);

  const openAlgo = useMemo(() => algoPositions.filter((p) => p.status === 'open'), [algoPositions]);
  const openCanonical = useMemo(
    () => canonicalPositions.filter((p) => String(p.state ?? p.status ?? '').toLowerCase() === 'open'),
    [canonicalPositions],
  );
  const openPaper = useMemo(() => paperOrders.filter((o) => o.status === 'open'), [paperOrders]);

  const freshPaper = openPaper.filter((o) => o.dataStatus === 'LIVE_BROKER' && o.lastTickAt && Date.now() - o.lastTickAt <= STALE_QUOTE_MS);
  const stalePaperCount = openPaper.length - freshPaper.length;
  const freshPaperMtm = freshPaper.length
    ? freshPaper.reduce((sum, o) => sum + (o.currentPrice - o.entryPrice) * o.quantity, 0)
    : null;

  const brokerMtm = brokerPositions.length
    ? brokerPositions.reduce((sum, p) => sum + p.pnl, 0)
    : null;

  const algoLiveMtm = openAlgo.length && (paperFeedState === 'live' || paperFeedState === 'polling')
    ? openAlgo.reduce((sum, p) => sum + p.netPnlRs, 0)
    : null;

  const hasUnavailableMtm =
    (openPaper.length > 0 && stalePaperCount > 0) ||
    (openAlgo.length > 0 && algoLiveMtm === null) ||
    (openCanonical.length > 0 && openCanonical.some((p) => p.currentPrice == null));

  const canonicalOpenCount = openCanonical.length;
  const totalOpenPositions = brokerPositions.length + canonicalOpenCount + openAlgo.length + openPaper.length;

  return (
    <main className="mx-auto min-w-0 w-full max-w-[1520px] space-y-4 overflow-x-hidden px-3 py-3 lg:px-5 nd-reveal">
      {/* Risk & Portfolio Exposure Hero */}
      <header className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-stretch">
        <div className="xl:col-span-5 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] nd-hero-mesh p-4 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[var(--nd-accent-soft)] border border-[var(--nd-accent)]/30 flex items-center justify-center shrink-0">
                <BriefcaseBusiness className="h-4 w-4 text-[var(--nd-accent)]" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-[var(--nd-ink)]">Risk &amp; Positions Desk</h1>
                <p className="text-[11px] text-[var(--nd-muted)]">
                  Live open exposure · Closed trades in <a href="#orders" className="text-[var(--nd-accent)] font-medium hover:underline">Orders</a>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="inline-flex p-0.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]">
                <button
                  type="button"
                  onClick={() => setViewMode('cards')}
                  aria-label="Card view"
                  title="Card view"
                  className={`p-1.5 rounded-md cursor-pointer transition-colors ${viewMode === 'cards' ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'}`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  aria-label="Table view"
                  title="Table view"
                  className={`p-1.5 rounded-md cursor-pointer transition-colors ${viewMode === 'table' ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'}`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="nd-btn-secondary inline-flex items-center justify-center w-8 h-8 rounded-lg cursor-pointer"
                aria-label="Refresh positions"
                title="Refresh positions"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 pt-2 border-t border-[var(--nd-border)]/70">
            <div>
              <div className="text-[10.5px] font-medium text-[var(--nd-muted)]">Upstox Broker Live MTM</div>
              <div className={`mt-0.5 font-mono text-2xl font-bold tabular-nums leading-none ${
                connected === false || brokerMtm == null
                  ? 'text-[var(--nd-ink)]'
                  : brokerMtm >= 0
                  ? 'text-[var(--nd-accent)]'
                  : 'text-[var(--nd-danger)]'
              }`}>
                {connected === false ? 'Session Off' : brokerMtm == null ? 'Flat' : formatInr(brokerMtm)}
              </div>
            </div>
            <div className="text-right text-[10.5px] text-[var(--nd-muted)] font-mono tabular-nums space-y-0.5">
              <div className="inline-flex items-center gap-1 text-[var(--nd-accent)] font-sans font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{totalOpenPositions} open across 4 ledgers</span>
              </div>
              <div>Updated {updatedAt ? new Date(updatedAt).toLocaleTimeString('en-IN', { hour12: false }) : '—'} · Feed: {paperFeedState}</div>
            </div>
          </div>
        </div>

        {/* 4 Separated Ledger Exposure Tiles */}
        <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            {
              title: 'Upstox Broker',
              count: brokerPositions.length,
              status: connected === false ? 'Live MTM Unavailable' : brokerMtm == null ? 'Flat' : formatInr(brokerMtm),
              tone: connected === false ? 'text-[var(--nd-amber)]' : brokerMtm == null ? 'text-[var(--nd-muted)]' : brokerMtm >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]',
              stripe: 'bg-[var(--nd-accent)]',
              hint: 'Exchange P&L',
            },
            {
              title: 'SQLite Paper',
              count: canonicalOpenCount,
              status: canonicalOpenCount === 0 ? 'Flat' : 'Active below',
              tone: canonicalOpenCount === 0 ? 'text-[var(--nd-muted)]' : 'text-[var(--nd-info)]',
              stripe: 'bg-[var(--nd-info)]',
              hint: 'Canonical DB',
            },
            {
              title: 'Legacy Algo',
              count: openAlgo.length,
              status: openAlgo.length === 0 ? 'Flat' : algoLiveMtm == null ? 'Live MTM Unavailable' : formatInr(algoLiveMtm),
              tone: openAlgo.length === 0 ? 'text-[var(--nd-muted)]' : algoLiveMtm == null ? 'text-[var(--nd-amber)]' : algoLiveMtm >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]',
              stripe: 'bg-[var(--nd-amber)]',
              hint: 'Legacy engine',
            },
            {
              title: 'Browser Paper',
              count: openPaper.length,
              status: openPaper.length === 0 ? 'Flat' : freshPaperMtm == null ? 'Live MTM Unavailable' : formatInr(freshPaperMtm),
              tone: openPaper.length === 0 ? 'text-[var(--nd-muted)]' : freshPaperMtm == null ? 'text-[var(--nd-amber)]' : freshPaperMtm >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]',
              stripe: 'bg-[var(--nd-border-strong)]',
              hint: 'Local browser',
            },
          ].map((tile) => (
            <div key={tile.title} className="nd-card-interactive rounded-xl overflow-hidden flex flex-col justify-between">
              <div className={`h-0.5 w-full ${tile.stripe}`} />
              <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--nd-body)]">{tile.title}</div>
                  <div className="text-[10px] text-[var(--nd-muted)]">{tile.hint}</div>
                </div>
                <div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-[var(--nd-ink)] leading-none">{tile.count}</div>
                  <div className={`mt-1.5 font-mono text-[11px] font-semibold tabular-nums truncate ${tile.tone}`}>
                    {tile.status}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </header>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--nd-danger)]">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {hasUnavailableMtm && (
        <div className="rounded-lg border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] px-3.5 py-2 text-[11px] text-[var(--nd-amber)]">
          One or more open positions lack a fresh live broker quote and display <b>Live MTM Unavailable</b> instead of ₹0.00.
        </div>
      )}

      {viewMode === 'cards' ? (
        <div className="space-y-4">
          {/* Open Positions Card Grid */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--nd-muted)]">
                Active Exposure Cards ({totalOpenPositions})
              </h2>
              <span className="text-[10.5px] text-[var(--nd-muted)]">Grouped by isolated ledger</span>
            </div>

            {totalOpenPositions === 0 ? (
              <div className="nd-panel rounded-xl px-6 py-12 text-center space-y-1.5">
                <div className="mx-auto w-10 h-10 rounded-full bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] flex items-center justify-center text-[var(--nd-muted)]">
                  <BriefcaseBusiness className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-[var(--nd-ink)]">All ledgers are flat</p>
                <p className="text-xs text-[var(--nd-muted)] max-w-md mx-auto">
                  {connected === false
                    ? 'Upstox broker session is disconnected. Reconnect to inspect live exchange positions.'
                    : 'No open positions across Upstox Broker, Canonical SQLite Paper, Legacy Algo, or Browser Paper.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {brokerPositions.map((p) => (
                  <ExposureCard
                    key={`broker:${p.instrumentToken}-${p.product}`}
                    ledger="Upstox Broker"
                    contract={p.tradingSymbol || 'Contract unavailable'}
                    sub={`${p.product} · ${p.instrumentToken || 'Token unavailable'}`}
                    qty={p.quantity}
                    entry={p.averagePrice}
                    current={p.lastPrice > 0 ? p.lastPrice : null}
                    pnl={p.pnl}
                    mtmAvailable={true}
                    freshness="Exchange reported"
                  />
                ))}
                {canonicalPositions.map((pos, idx) => {
                  const state = String(pos.state ?? pos.status ?? 'UNKNOWN').toUpperCase();
                  const isOpen = state === 'OPEN';
                  const hasLive = pos.currentPrice != null && Number(pos.currentPrice) > 0;
                  const netPnl = pos.netPnlRs != null ? Number(pos.netPnlRs) : null;
                  return (
                    <ExposureCard
                      key={`canonical:${String(pos.positionId ?? idx)}`}
                      ledger={`SQLite · ${state}`}
                      contract={String(pos.tradingSymbol ?? 'Contract unavailable')}
                      sub={`${String(pos.mode ?? 'PAPER')} · ${String(pos.priceBasis ?? 'basis unavailable')}`}
                      qty={String(pos.quantity ?? 0)}
                      entry={Number(pos.entryPrice ?? pos.entryOptionPrice ?? 0)}
                      current={isOpen ? (hasLive ? Number(pos.currentPrice) : null) : pos.exitOptionPrice != null ? Number(pos.exitOptionPrice) : null}
                      pnl={netPnl}
                      mtmAvailable={!isOpen || hasLive}
                      freshness={isOpen ? (hasLive ? 'Live mark' : 'Live mark missing') : 'Closed record'}
                    />
                  );
                })}
                {openAlgo.map((pos) => {
                  const feedLive = paperFeedState === 'live' || paperFeedState === 'polling';
                  return (
                    <ExposureCard
                      key={`algo:${pos.id}`}
                      ledger="Legacy Algo"
                      contract={pos.tradingSymbol}
                      sub={`${pos.strategyName} · ${formatIstDateTime(Math.floor(pos.entryTime / 1000))}`}
                      qty={pos.quantity}
                      entry={pos.entryOptionPrice}
                      current={pos.currentOptionPrice}
                      pnl={pos.netPnlRs}
                      mtmAvailable={feedLive}
                      freshness={`Feed: ${paperFeedState}`}
                    />
                  );
                })}
                {openPaper.map((o) => {
                  const isFresh = o.dataStatus === 'LIVE_BROKER' && Boolean(o.lastTickAt) && Date.now() - (o.lastTickAt ?? 0) <= STALE_QUOTE_MS;
                  const hasPriorQuote = o.dataStatus === 'LIVE_BROKER' || o.dataStatus === 'STALE';
                  const pnl = hasPriorQuote ? (o.currentPrice - o.entryPrice) * o.quantity : null;
                  return (
                    <ExposureCard
                      key={`paper:${o.id}`}
                      ledger="Browser Paper"
                      contract={o.contractLabel}
                      sub={formatIstDateTime(Math.floor(o.entryTime / 1000))}
                      qty={o.quantity}
                      entry={o.entryPrice}
                      current={hasPriorQuote ? o.currentPrice : null}
                      pnl={pnl}
                      mtmAvailable={isFresh && pnl != null}
                      freshness={isFresh ? `live · ${formatAge(o.lastTickAt)}` : hasPriorQuote ? `stale · ${formatAge(o.lastTickAt)}` : 'no quote'}
                    />
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* 1. Upstox Broker */}
          <section className="nd-panel rounded-xl overflow-hidden">
            <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5">
              <h2 className="text-xs font-bold text-[var(--nd-ink)]">Upstox Broker Exposure</h2>
              <p className="text-[11px] text-[var(--nd-muted)]">Live broker quantities, average fill prices, and exchange-reported P&amp;L.</p>
            </div>
            {brokerPositions.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-xs border-collapse">
                  <thead className="nd-table-head">
                    <tr>
                      <th className="px-4 py-2">Contract</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Avg</th>
                      <th className="px-3 py-2 text-right">Last</th>
                      <th className="px-4 py-2 text-right">Broker P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nd-border)]">
                    {brokerPositions.map((p) => (
                      <tr key={`${p.instrumentToken}-${p.product}`} className="nd-table-row">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-[var(--nd-ink)]">{p.tradingSymbol || 'Contract unavailable'}</div>
                          <div className="text-[10px] text-[var(--nd-muted)]">{p.product} · {p.instrumentToken || 'Token unavailable'}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{p.quantity}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatInr(p.averagePrice)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{p.lastPrice > 0 ? formatInr(p.lastPrice) : '—'}</td>
                        <td className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${p.pnl >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                          {formatInr(p.pnl)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-4 py-7 text-center text-xs text-[var(--nd-muted)]">
                {connected === false ? 'Upstox session unavailable — live broker exposure cannot be checked.' : 'No open Upstox broker positions.'}
              </div>
            )}
          </section>

          {/* 2. Canonical SQLite Paper */}
          <section className="nd-panel rounded-xl overflow-hidden">
            <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5">
              <h2 className="text-xs font-bold text-[var(--nd-ink)]">Canonical SQLite Paper Positions</h2>
              <p className="text-[11px] text-[var(--nd-muted)]">Authoritative durable positions from SQLite fills. Missing live marks never default to ₹0.00.</p>
            </div>
            {canonicalPositions.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs border-collapse">
                  <thead className="nd-table-head">
                    <tr>
                      <th className="px-4 py-2">Contract</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Entry</th>
                      <th className="px-3 py-2 text-right">Live / Exit</th>
                      <th className="px-3 py-2 text-right">MTM / Net P&amp;L</th>
                      <th className="px-4 py-2 text-right">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nd-border)]">
                    {canonicalPositions.map((pos, idx) => {
                      const state = String(pos.state ?? pos.status ?? 'UNKNOWN').toUpperCase();
                      const isOpen = state === 'OPEN';
                      const hasLive = pos.currentPrice != null && Number(pos.currentPrice) > 0;
                      const netPnl = pos.netPnlRs != null ? Number(pos.netPnlRs) : null;
                      return (
                        <tr key={String(pos.positionId ?? idx)} className="nd-table-row">
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-[var(--nd-ink)]">{String(pos.tradingSymbol ?? 'Contract unavailable')}</div>
                            <div className="text-[10px] text-[var(--nd-muted)]">
                              {String(pos.mode ?? 'PAPER')} · {String(pos.priceBasis ?? 'basis unavailable')}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{String(pos.quantity ?? 0)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatInr(Number(pos.entryPrice ?? pos.entryOptionPrice ?? 0))}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {isOpen ? (hasLive ? formatInr(Number(pos.currentPrice)) : '—') : pos.exitOptionPrice != null ? formatInr(Number(pos.exitOptionPrice)) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {isOpen && !hasLive ? (
                              <span className="text-[var(--nd-amber)] font-medium">Live MTM Unavailable</span>
                            ) : netPnl == null ? (
                              <span className="text-[var(--nd-muted)]">Unavailable</span>
                            ) : (
                              <span className={`font-semibold ${netPnl >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                {formatInr(netPnl)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[10px] font-semibold uppercase tracking-wide text-[var(--nd-muted)]">{state}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-4 py-7 text-center text-xs text-[var(--nd-muted)]">No durable SQLite paper positions recorded yet.</div>
            )}
          </section>

          {/* 3. Legacy Algo Open Exposure */}
          <section className="nd-panel rounded-xl overflow-hidden">
            <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold text-[var(--nd-ink)]">Legacy Algo Open Positions</h2>
                <p className="text-[11px] text-[var(--nd-muted)]">Separate from canonical SQLite ledger. Closed legacy trades appear in Orders.</p>
              </div>
              <span className="text-[10px] font-mono text-[var(--nd-muted)]">Feed: {paperFeedState}</span>
            </div>
            {openAlgo.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs border-collapse">
                  <thead className="nd-table-head">
                    <tr>
                      <th className="px-4 py-2">Contract</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Entry</th>
                      <th className="px-3 py-2 text-right">Last Known</th>
                      <th className="px-4 py-2 text-right">MTM Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nd-border)]">
                    {openAlgo.map((pos) => {
                      const feedLive = paperFeedState === 'live' || paperFeedState === 'polling';
                      return (
                        <tr key={pos.id} className="nd-table-row">
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-[var(--nd-ink)]">{pos.tradingSymbol}</div>
                            <div className="text-[10px] text-[var(--nd-muted)]">
                              {pos.strategyName} · {formatIstDateTime(Math.floor(pos.entryTime / 1000))}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{pos.quantity}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatInr(pos.entryOptionPrice)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatInr(pos.currentOptionPrice)}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {feedLive ? (
                              <span className={`font-semibold ${pos.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                {formatInr(pos.netPnlRs)}
                              </span>
                            ) : (
                              <div>
                                <div className="text-[var(--nd-amber)] font-semibold">Live MTM Unavailable</div>
                                <div className="text-[10px] text-[var(--nd-muted)]">Last known: {formatInr(pos.netPnlRs)}</div>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-4 py-7 text-center text-xs text-[var(--nd-muted)]">No open legacy Algo positions.</div>
            )}
          </section>

          {/* 4. Legacy Browser Paper */}
          <section className="nd-panel rounded-xl overflow-hidden">
            <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5">
              <h2 className="text-xs font-bold text-[var(--nd-ink)]">Legacy Browser Paper Positions</h2>
              <p className="text-[11px] text-[var(--nd-muted)]">Stored in this browser&apos;s localStorage only. Stale or missing quotes show last-known P&amp;L separately.</p>
            </div>
            {openPaper.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-xs border-collapse">
                  <thead className="nd-table-head">
                    <tr>
                      <th className="px-4 py-2">Contract</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Entry</th>
                      <th className="px-3 py-2 text-right">Quote</th>
                      <th className="px-3 py-2 text-right">MTM / P&amp;L</th>
                      <th className="px-4 py-2 text-right">Quote Age</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nd-border)]">
                    {openPaper.map((o) => {
                      const isFresh = o.dataStatus === 'LIVE_BROKER' && Boolean(o.lastTickAt) && Date.now() - (o.lastTickAt ?? 0) <= STALE_QUOTE_MS;
                      const hasPriorQuote = o.dataStatus === 'LIVE_BROKER' || o.dataStatus === 'STALE';
                      const pnl = hasPriorQuote ? (o.currentPrice - o.entryPrice) * o.quantity : null;
                      return (
                        <tr key={o.id} className="nd-table-row">
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-[var(--nd-ink)]">{o.contractLabel}</div>
                            <div className="text-[10px] text-[var(--nd-muted)]">{formatIstDateTime(Math.floor(o.entryTime / 1000))}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{o.quantity}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatInr(o.entryPrice)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{hasPriorQuote ? formatInr(o.currentPrice) : '—'}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {isFresh && pnl != null ? (
                              <span className={`font-semibold ${pnl >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                {formatInr(pnl)}
                              </span>
                            ) : (
                              <div>
                                <div className="text-[var(--nd-amber)] font-semibold">Live MTM Unavailable</div>
                                {pnl != null && (
                                  <div className="text-[10px] text-[var(--nd-muted)]">
                                    Last known: {formatInr(pnl)}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-[10px] text-[var(--nd-muted)]">
                            {isFresh ? `live · ${formatAge(o.lastTickAt)}` : hasPriorQuote ? `stale · ${formatAge(o.lastTickAt)}` : 'no quote'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-4 py-7 text-center text-xs text-[var(--nd-muted)]">No open legacy browser paper positions.</div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
