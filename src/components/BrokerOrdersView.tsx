import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  RefreshCw,
  Search,
} from 'lucide-react';
import { formatInr, formatIstDateTime } from '../engine/indicators';
import {
  applyManualPaperTicks,
  MANUAL_PAPER_ORDERS_EVENT,
  readManualPaperOrders,
  resolveManualPaperOrderKeys,
  type ManualPaperOrder,
} from '../engine/manualPaperOrders';
import { summarizeOrderStatuses, type OrderLedgerSource } from '../engine/strategyDisplay';
import type { AlgoPosition, AlgoStatusResponse } from '../types/algo';
import type { UpstoxOrderRecord } from '../types/trading';
import type { UpstoxMarketTick } from '../utils/upstoxFeed';

type StatusTab = 'all' | 'open' | 'completed' | 'rejected' | 'cancelled';
type SortKey = 'time' | 'symbol' | 'qty' | 'price' | 'status';

interface UnifiedOrderRow {
  key: string;
  source: OrderLedgerSource;
  orderId: string;
  symbol: string;
  side: string;
  optionType: string;
  strategy: string;
  sessionDate: string;
  timestampMs: number;
  timeText: string;
  quantity: number;
  lots: number | null;
  fillPrice: number | null;
  requestedPrice: number | null;
  exitPrice: number | null;
  pnl: number | null;
  rawStatus: string;
  bucket: 'open' | 'completed' | 'rejected' | 'cancelled';
  details: Array<[string, string]>;
}

const SOURCE_TABS: Array<{ id: OrderLedgerSource; label: string; shortLabel: string; desc: string }> = [
  { id: 'canonical_paper', label: 'Canonical SQLite Paper', shortLabel: 'SQLite Paper', desc: 'Durable paper orders committed by the SQLite execution coordinator.' },
  { id: 'broker', label: 'Upstox Broker', shortLabel: 'Upstox Broker', desc: 'Actual broker orders from Upstox API. Completed rows use average fill price.' },
  { id: 'legacy_algo', label: 'Legacy Algo History', shortLabel: 'Legacy Algo', desc: 'Completed historical Algo Desk positions preserved from the legacy engine state.' },
  { id: 'legacy_browser', label: 'Legacy Browser Paper', shortLabel: 'Browser Paper', desc: 'Manual option-chain paper orders stored in this browser profile only.' },
];

function classifyStatusBucket(status: string): 'open' | 'completed' | 'rejected' | 'cancelled' {
  const s = status.toLowerCase();
  if (/complete|filled|executed|closed/.test(s)) return 'completed';
  if (/reject|fail|error/.test(s)) return 'rejected';
  if (/cancel|expire/.test(s)) return 'cancelled';
  return 'open';
}

function statusBadgeClass(bucket: UnifiedOrderRow['bucket']): string {
  if (bucket === 'completed') return 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] border-[var(--nd-accent)]/30';
  if (bucket === 'open') return 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)] border-[var(--nd-amber)]/30';
  if (bucket === 'rejected') return 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)] border-[var(--nd-danger)]/30';
  return 'bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-[var(--nd-border)]';
}

function sideStripeClass(side: string): string {
  if (side === 'BUY→SELL') return 'bg-[var(--nd-info)]';
  if (side.startsWith('BUY')) return 'bg-[var(--nd-accent)]';
  if (side.startsWith('SELL')) return 'bg-[var(--nd-danger)]';
  return 'bg-[var(--nd-border-strong)]';
}

function detectOptionType(symbol: string, explicit?: string): string {
  const e = (explicit ?? '').toUpperCase();
  if (e === 'CE' || e === 'PE') return e;
  if (/\bCE\b|CALL/i.test(symbol)) return 'CE';
  if (/\bPE\b|PUT/i.test(symbol)) return 'PE';
  return '—';
}

function istDateFromMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms));
  } catch {
    return '';
  }
}

function parseBrokerMs(order: UpstoxOrderRecord): number {
  const raw = Date.parse(order.exchangeTimestamp || order.orderTimestamp);
  return Number.isFinite(raw) ? raw : 0;
}

export function BrokerOrdersView() {
  const [source, setSource] = useState<OrderLedgerSource>('canonical_paper');
  const [statusTab, setStatusTab] = useState<StatusTab>('all');
  const [query, setQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [optionFilter, setOptionFilter] = useState<'all' | 'CE' | 'PE'>('all');
  const [strategyFilter, setStrategyFilter] = useState('all');
  const [sortKey, setSortKey] = useState<SortKey>('time');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [brokerOrders, setBrokerOrders] = useState<UpstoxOrderRecord[]>([]);
  const [algoPositions, setAlgoPositions] = useState<AlgoPosition[]>([]);
  const [paperOrders, setPaperOrders] = useState<ManualPaperOrder[]>([]);
  const [canonicalOrders, setCanonicalOrders] = useState<Array<Record<string, unknown>>>([]);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [brokerError, setBrokerError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [paperFeedState, setPaperFeedState] = useState<'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable'>('idle');

  const copyOrderId = (id: string) => {
    void navigator.clipboard?.writeText(id).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    });
  };

  const load = useCallback(async () => {
    setLoading(true);
    setBrokerError('');
    try {
      const [brokerRes, algoRes, canonicalRes] = await Promise.all([
        fetch('/api/upstox/orders', { cache: 'no-store' }),
        fetch('/api/algo/status', { cache: 'no-store' }),
        fetch('/api/algo/execution/orders', { cache: 'no-store' }),
      ]);
      const brokerData = await brokerRes.json().catch(() => ({})) as { connected?: boolean; orders?: UpstoxOrderRecord[]; error?: string };
      const algoData = await algoRes.json().catch(() => ({})) as AlgoStatusResponse;
      const canonicalData = await canonicalRes.json().catch(() => ({})) as { orders?: Array<Record<string, unknown>> };

      if (brokerRes.ok) {
        setConnected(brokerData.connected === true);
        setBrokerOrders(Array.isArray(brokerData.orders) ? brokerData.orders : []);
      } else {
        setConnected(false);
        setBrokerError(brokerData.error ?? `Broker order book returned ${brokerRes.status}`);
      }
      if (algoRes.ok) {
        setAlgoPositions(Array.isArray(algoData.positions) ? algoData.positions : []);
      }
      if (canonicalRes.ok) {
        setCanonicalOrders(Array.isArray(canonicalData.orders) ? canonicalData.orders : []);
      }
      setLastUpdated(Date.now());
    } catch (cause) {
      setConnected(false);
      setBrokerError(cause instanceof Error ? cause.message : 'Could not load order books.');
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
    const timer = window.setInterval(() => void load(), 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(MANUAL_PAPER_ORDERS_EVENT, syncPaper);
      window.removeEventListener('storage', syncPaper);
    };
  }, [load]);

  const paperTickKeys = useMemo(
    () => [...new Set(paperOrders.filter((order) => order.status === 'open' && order.instrumentKey).map((order) => order.instrumentKey as string))],
    [paperOrders],
  );

  useEffect(() => {
    if (!paperTickKeys.length) {
      setPaperFeedState('unavailable');
      return;
    }
    let active = true;
    let backendFeedState: 'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable' = 'connecting';
    const stream = new EventSource(`/api/market-feed/stream?mode=full&keys=${encodeURIComponent(paperTickKeys.join(','))}`);
    setPaperFeedState('connecting');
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
    stream.onerror = () => { if (active) setPaperFeedState('reconnecting'); };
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

  const rowsBySource = useMemo<Record<OrderLedgerSource, UnifiedOrderRow[]>>(() => {
    const broker: UnifiedOrderRow[] = brokerOrders.map((order) => {
      const ms = parseBrokerMs(order);
      const rawStatus = order.status || 'UNKNOWN';
      const bucket = classifyStatusBucket(rawStatus);
      const fill = bucket === 'completed' && Number(order.averagePrice) > 0 ? Number(order.averagePrice) : null;
      const req = order.orderType === 'MARKET' || order.price <= 0 ? null : Number(order.price);
      return {
        key: `broker:${order.orderId}`,
        source: 'broker',
        orderId: order.orderId || 'Unavailable',
        symbol: order.tradingSymbol || 'Contract unavailable',
        side: (order.transactionType || '—').toUpperCase(),
        optionType: detectOptionType(order.tradingSymbol || ''),
        strategy: order.orderType || 'BROKER',
        sessionDate: istDateFromMs(ms),
        timestampMs: ms,
        timeText: ms > 0 ? formatIstDateTime(Math.floor(ms / 1000)) : 'Time unavailable',
        quantity: Number(order.filledQuantity || order.quantity || 0),
        lots: null,
        fillPrice: fill,
        requestedPrice: req,
        exitPrice: null,
        pnl: null,
        rawStatus,
        bucket,
        details: [
          ['Order ID', order.orderId || '—'],
          ['Product', order.product || '—'],
          ['Order Type', order.orderType || '—'],
          ['Requested Qty', String(order.quantity ?? 0)],
          ['Filled Qty', String(order.filledQuantity ?? 0)],
          ['Average Fill', fill != null ? formatInr(fill) : '—'],
          ['Requested Price', req != null ? formatInr(req) : 'Market'],
          ['Exchange Time', order.exchangeTimestamp || order.orderTimestamp || '—'],
        ],
      };
    });

    const canonical: UnifiedOrderRow[] = canonicalOrders.map((order, idx) => {
      const rawTime = Number(order.createdAt ?? order.updatedAt ?? order.timestamp ?? 0);
      const ms = rawTime > 1e12 ? rawTime : rawTime > 0 ? rawTime * 1000 : Date.parse(String(order.createdAt ?? order.updatedAt ?? '')) || 0;
      const rawStatus = String(order.state ?? order.status ?? 'UNKNOWN');
      const symbol = String(order.tradingSymbol ?? 'Contract unavailable');
      const fill = Number(order.fillPrice ?? order.averagePrice ?? 0);
      const req = Number(order.requestedPrice ?? order.price ?? 0);
      const side = String(order.side ?? order.transactionType ?? (String(order.orderId ?? '').includes(':exit') ? 'SELL' : 'BUY')).toUpperCase();
      return {
        key: `canonical:${String(order.orderId ?? idx)}`,
        source: 'canonical_paper',
        orderId: String(order.orderId ?? `row-${idx}`),
        symbol,
        side,
        optionType: detectOptionType(symbol, String(order.optionType ?? '')),
        strategy: String(order.strategyId ?? order.strategyName ?? order.source ?? 'PAPER'),
        sessionDate: String(order.sessionDate ?? istDateFromMs(ms)),
        timestampMs: ms,
        timeText: ms > 0 ? formatIstDateTime(Math.floor(ms / 1000)) : String(order.sessionDate ?? 'Time unavailable'),
        quantity: Number(order.quantity ?? 0),
        lots: order.lots != null ? Number(order.lots) : null,
        fillPrice: fill > 0 ? fill : null,
        requestedPrice: req > 0 ? req : null,
        exitPrice: null,
        pnl: order.netPnlRs != null ? Number(order.netPnlRs) : null,
        rawStatus,
        bucket: classifyStatusBucket(rawStatus),
        details: [
          ['Order ID', String(order.orderId ?? '—')],
          ['Coordinator Source', String(order.source ?? 'SQLITE')],
          ['Mode', String(order.mode ?? 'PAPER')],
          ['Position ID', String(order.positionId ?? '—')],
          ['Signal ID', String(order.signalId ?? '—')],
          ['Fill Price', fill > 0 ? formatInr(fill) : '—'],
          ['Session Date', String(order.sessionDate ?? '—')],
        ],
      };
    });

    const legacyAlgo: UnifiedOrderRow[] = algoPositions
      .filter((p) => p.status === 'closed')
      .map((pos) => {
        const ms = pos.entryTime > 1e12 ? pos.entryTime : pos.entryTime * 1000;
        const symbol = pos.tradingSymbol || 'Contract unavailable';
        return {
          key: `algo:${pos.id}`,
          source: 'legacy_algo',
          orderId: pos.id,
          symbol,
          side: 'BUY→SELL',
          optionType: detectOptionType(symbol, pos.optionType),
          strategy: pos.strategyName || pos.strategyId || 'Legacy Algo',
          sessionDate: istDateFromMs(ms),
          timestampMs: ms,
          timeText: ms > 0 ? formatIstDateTime(Math.floor(ms / 1000)) : 'Time unavailable',
          quantity: Number(pos.quantity ?? 0),
          lots: pos.lots ?? null,
          fillPrice: pos.entryOptionPrice > 0 ? pos.entryOptionPrice : null,
          requestedPrice: null,
          exitPrice: pos.exitOptionPrice ?? null,
          pnl: Number.isFinite(pos.netPnlRs) ? pos.netPnlRs : null,
          rawStatus: 'CLOSED',
          bucket: 'completed',
          details: [
            ['Position ID', pos.id],
            ['Strategy', pos.strategyName || pos.strategyId],
            ['Entry Price', formatInr(pos.entryOptionPrice)],
            ['Exit Price', pos.exitOptionPrice != null ? formatInr(pos.exitOptionPrice) : '—'],
            ['Exit Reason', pos.exitReason || '—'],
            ['Net P&L', formatInr(pos.netPnlRs)],
            ['Mode', pos.mode.toUpperCase()],
          ],
        };
      });

    const browserPaper: UnifiedOrderRow[] = paperOrders.map((order) => {
      const hasMark = order.status === 'closed' || order.dataStatus === 'LIVE_BROKER';
      const mark = hasMark ? (order.status === 'closed' ? order.exitPrice ?? order.currentPrice : order.currentPrice) : null;
      const pnl = mark == null ? null : (mark - order.entryPrice) * order.quantity;
      const rawStatus = order.status === 'open' ? 'OPEN' : 'CLOSED';
      return {
        key: `paper:${order.id}`,
        source: 'legacy_browser',
        orderId: order.id,
        symbol: order.contractLabel,
        side: 'BUY',
        optionType: detectOptionType(order.contractLabel),
        strategy: 'Manual Chain Paper',
        sessionDate: istDateFromMs(order.entryTime),
        timestampMs: order.entryTime,
        timeText: formatIstDateTime(Math.floor(order.entryTime / 1000)),
        quantity: order.quantity,
        lots: order.lots,
        fillPrice: order.entryPrice,
        requestedPrice: null,
        exitPrice: order.status === 'closed' ? order.exitPrice ?? null : mark,
        pnl,
        rawStatus,
        bucket: order.status === 'open' ? 'open' : 'completed',
        details: [
          ['Order ID', order.id],
          ['Expiry', order.expiryDate ?? 'Unavailable'],
          ['Lots / Qty', `${order.lots} lot · ${order.quantity}`],
          ['Entry Fill', formatInr(order.entryPrice)],
          ['Quote Status', order.status === 'closed' ? 'Exit fill recorded' : order.dataStatus === 'LIVE_BROKER' ? 'Live broker tick' : 'No fresh tick'],
          ['Mark / Exit', mark != null ? formatInr(mark) : 'Unavailable'],
          ['Storage', 'Browser localStorage (not broker / not SQLite)'],
        ],
      };
    });

    return {
      broker,
      canonical_paper: canonical,
      legacy_algo: legacyAlgo,
      legacy_browser: browserPaper,
    };
  }, [brokerOrders, canonicalOrders, algoPositions, paperOrders]);

  const activeRows = rowsBySource[source];
  const sourceSummary = useMemo(
    () => summarizeOrderStatuses(source, activeRows.map((r) => r.rawStatus)),
    [source, activeRows],
  );
  const fillRate = sourceSummary.total > 0 ? Math.round((sourceSummary.completed / sourceSummary.total) * 100) : 0;

  const strategies = useMemo(
    () => [...new Set(activeRows.map((r) => r.strategy).filter(Boolean))].sort(),
    [activeRows],
  );

  const availableDates = useMemo(
    () => [...new Set(activeRows.map((r) => r.sessionDate).filter(Boolean))].sort().reverse(),
    [activeRows],
  );

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = activeRows.filter((row) => {
      if (statusTab !== 'all' && row.bucket !== statusTab) return false;
      if (dateFilter && row.sessionDate !== dateFilter) return false;
      if (optionFilter !== 'all' && row.optionType !== optionFilter) return false;
      if (strategyFilter !== 'all' && row.strategy !== strategyFilter) return false;
      if (q) {
        const hay = `${row.symbol} ${row.orderId} ${row.side} ${row.strategy} ${row.rawStatus}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortKey === 'time') return (a.timestampMs - b.timestampMs) * dir;
      if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
      if (sortKey === 'qty') return (a.quantity - b.quantity) * dir;
      if (sortKey === 'price') return ((a.fillPrice ?? -1) - (b.fillPrice ?? -1)) * dir;
      return a.rawStatus.localeCompare(b.rawStatus) * dir;
    });
  }, [activeRows, statusTab, dateFilter, optionFilter, strategyFilter, query, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'time' ? 'desc' : 'asc');
    }
  };

  const activeSourceMeta = SOURCE_TABS.find((t) => t.id === source)!;
  const totalForBar = Math.max(1, sourceSummary.total);

  return (
    <main className="mx-auto min-w-0 w-full max-w-[1520px] space-y-3.5 overflow-x-hidden px-3 py-3 lg:px-5 nd-reveal">
      {/* Execution Blotter Masthead */}
      <header className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--nd-info-soft)] border border-[var(--nd-info)]/30 flex items-center justify-center shrink-0">
              <FileText className="h-4 w-4 text-[var(--nd-info)]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-[var(--nd-ink)]">
                Execution Blotter
              </h1>
              <p className="text-[11px] text-[var(--nd-muted)] truncate">
                Strictly separated order ledgers · Click any row to open its execution receipt
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] shrink-0">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium ${
              connected === true
                ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]/30 text-[var(--nd-accent)]'
                : 'bg-[var(--nd-amber-soft)] border-[var(--nd-amber)]/30 text-[var(--nd-amber)]'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${connected === true ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-amber)]'}`} />
              {loading ? 'Syncing…' : connected ? 'Upstox Live' : 'Broker Off'}
            </span>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="nd-btn-secondary inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11px] cursor-pointer"
              aria-label="Refresh orders"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <span className="hidden sm:inline font-mono text-[10.5px] text-[var(--nd-muted)] tabular-nums">
              {lastUpdated ? new Date(lastUpdated).toLocaleTimeString('en-IN', { hour12: false }) : '—'}
            </span>
          </div>
        </div>

        {/* Segmented Ledger Switcher + Execution Breakdown Bar */}
        <div className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <nav aria-label="Order ledger source" className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]">
            {SOURCE_TABS.map((tab) => {
              const active = source === tab.id;
              const count = rowsBySource[tab.id].length;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setSource(tab.id);
                    setStatusTab('all');
                    setStrategyFilter('all');
                    setDateFilter('');
                    setExpandedKey(null);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-all whitespace-nowrap ${
                    active
                      ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] font-semibold shadow-xs border border-[var(--nd-border-strong)]'
                      : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)] border border-transparent'
                  }`}
                >
                  <span>{tab.shortLabel}</span>
                  <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded tabular-nums ${
                    active ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-canvas)] text-[var(--nd-muted)]'
                  }`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Fill Rate & Proportion Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 lg:min-w-[340px]">
            <div className="flex-1 space-y-1">
              <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums">
                <span className="font-sans font-medium text-[var(--nd-muted)]">Execution mix</span>
                <span className="text-[var(--nd-ink)] font-semibold">{fillRate}% filled</span>
              </div>
              <div className="h-2 w-full rounded-full overflow-hidden flex bg-[var(--nd-surface-muted)] border border-[var(--nd-border)]">
                <div className="h-full bg-[var(--nd-accent)] transition-[width] duration-300" style={{ width: `${(sourceSummary.completed / totalForBar) * 100}%` }} />
                <div className="h-full bg-[var(--nd-amber)] transition-[width] duration-300" style={{ width: `${(sourceSummary.open / totalForBar) * 100}%` }} />
                <div className="h-full bg-[var(--nd-danger)] transition-[width] duration-300" style={{ width: `${(sourceSummary.rejected / totalForBar) * 100}%` }} />
                <div className="h-full bg-[var(--nd-muted)]/45 transition-[width] duration-300" style={{ width: `${(sourceSummary.cancelled / totalForBar) * 100}%` }} />
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0 font-mono text-[10px] tabular-nums">
              {([
                ['all', 'All', sourceSummary.total, 'text-[var(--nd-ink)]'],
                ['completed', 'Fill', sourceSummary.completed, 'text-[var(--nd-accent)]'],
                ['open', 'Open', sourceSummary.open, 'text-[var(--nd-amber)]'],
                ['rejected', 'Rej', sourceSummary.rejected, 'text-[var(--nd-danger)]'],
                ['cancelled', 'Cxl', sourceSummary.cancelled, 'text-[var(--nd-muted)]'],
              ] as const).map(([id, label, count, tone]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStatusTab(id)}
                  className={`px-2 py-1 rounded-md border text-center cursor-pointer transition-colors ${
                    statusTab === id
                      ? 'bg-[var(--nd-surface-hover)] border-[var(--nd-accent)] font-bold'
                      : 'bg-[var(--nd-surface-muted)] border-[var(--nd-border)] hover:border-[var(--nd-border-strong)]'
                  }`}
                >
                  <div className="text-[9px] font-sans text-[var(--nd-muted)]">{label}</div>
                  <div className={`text-xs font-semibold ${tone}`}>{count}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {source === 'broker' && brokerError && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--nd-danger)]">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{brokerError}</span>
        </div>
      )}

      {/* Blotter Filter Bar + Ticket Table */}
      <section className="nd-panel rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5">
          <div className="min-w-0">
            <h2 className="text-xs font-bold text-[var(--nd-ink)]">{activeSourceMeta.label}</h2>
            <p className="text-[10.5px] text-[var(--nd-muted)]">
              {activeSourceMeta.desc}
              {source === 'legacy_browser' && ` · Tick feed: ${paperFeedState}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="nd-input flex h-8 w-44 sm:w-52 items-center gap-1.5 rounded-lg px-2.5">
              <Search className="h-3.5 w-3.5 text-[var(--nd-muted)] shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search contract or ID…"
                className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--nd-muted)]"
              />
            </label>
            <select
              value={optionFilter}
              onChange={(e) => setOptionFilter(e.target.value as 'all' | 'CE' | 'PE')}
              aria-label="Filter option type"
              className="nd-input h-8 rounded-lg px-2 text-xs cursor-pointer"
            >
              <option value="all">CE &amp; PE</option>
              <option value="CE">CE only</option>
              <option value="PE">PE only</option>
            </select>
            {availableDates.length > 0 && (
              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                aria-label="Filter session date"
                className="nd-input h-8 rounded-lg px-2 text-xs cursor-pointer"
              >
                <option value="">All dates</option>
                {availableDates.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            )}
            {strategies.length > 1 && (
              <select
                value={strategyFilter}
                onChange={(e) => setStrategyFilter(e.target.value)}
                aria-label="Filter strategy"
                className="nd-input h-8 rounded-lg px-2 text-xs max-w-[170px] cursor-pointer"
              >
                <option value="all">All strategies</option>
                {strategies.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
          </div>
        </div>

        {filteredRows.length ? (
          <div className="overflow-x-auto max-h-[62vh]">
            <table className="w-full min-w-[820px] text-left text-xs border-collapse">
              <thead className="nd-table-head sticky top-0 z-10 text-[10.5px] uppercase tracking-wider">
                <tr>
                  <th className="w-1 p-0" aria-hidden="true" />
                  <th className="w-8 px-2 py-2" aria-label="Expand" />
                  <th className="px-3 py-2">
                    <button type="button" onClick={() => toggleSort('symbol')} className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--nd-ink)]">
                      Contract <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2">Side</th>
                  <th className="px-3 py-2">
                    <button type="button" onClick={() => toggleSort('time')} className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--nd-ink)]">
                      Time (IST) <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2 text-right">
                    <button type="button" onClick={() => toggleSort('qty')} className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--nd-ink)] ml-auto">
                      Qty <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2 text-right">
                    <button type="button" onClick={() => toggleSort('price')} className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--nd-ink)] ml-auto">
                      {source === 'legacy_algo' ? 'Entry / Exit' : 'Price'} <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  {source !== 'broker' && <th className="px-3 py-2 text-right">P&amp;L</th>}
                  <th className="px-3 py-2 text-right">
                    <button type="button" onClick={() => toggleSort('status')} className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--nd-ink)] ml-auto">
                      Status <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nd-border)]">
                {filteredRows.map((row) => {
                  const isOpen = expandedKey === row.key;
                  const isCe = row.optionType === 'CE';
                  const isPe = row.optionType === 'PE';
                  return (
                    <Fragment key={row.key}>
                      <tr
                        onClick={() => setExpandedKey(isOpen ? null : row.key)}
                        className={`nd-table-row cursor-pointer ${isOpen ? 'bg-[var(--nd-surface-muted)]' : ''}`}
                      >
                        <td className="w-1 p-0 relative">
                          <div className={`absolute inset-y-0 left-0 w-[3px] ${sideStripeClass(row.side)}`} />
                        </td>
                        <td className="px-2 py-2.5 text-center">
                          <span className="text-[var(--nd-muted)]">
                            {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[var(--nd-ink)]">{row.symbol}</span>
                            {(isCe || isPe) && (
                              <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold ${
                                isCe
                                  ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                                  : 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
                              }`}>
                                {row.optionType}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--nd-muted)]">
                            <span>{row.strategy}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono truncate max-w-[210px]">{row.orderId}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                          <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                            row.side === 'BUY→SELL'
                              ? 'bg-[var(--nd-info-soft)] text-[var(--nd-info)]'
                              : row.side.startsWith('BUY')
                              ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                              : row.side.startsWith('SELL')
                              ? 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
                              : 'bg-[var(--nd-surface-muted)] text-[var(--nd-body)]'
                          }`}>
                            {row.side}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-[var(--nd-body)] whitespace-nowrap">
                          {row.timeText}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--nd-ink)]">
                          <div className="font-semibold">{row.quantity}</div>
                          {row.lots != null && <div className="text-[10px] text-[var(--nd-muted)]">{row.lots} lot</div>}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--nd-ink)]">
                          <div className="font-semibold">
                            {row.fillPrice != null ? formatInr(row.fillPrice) : row.requestedPrice != null ? `${formatInr(row.requestedPrice)} req` : '—'}
                          </div>
                          {source === 'legacy_algo' && row.exitPrice != null && (
                            <div className="text-[10px] text-[var(--nd-muted)]">→ {formatInr(row.exitPrice)}</div>
                          )}
                        </td>
                        {source !== 'broker' && (
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {row.pnl == null ? (
                              <span className="text-[11px] text-[var(--nd-muted)]">—</span>
                            ) : (
                              <span className={`inline-block px-2 py-0.5 rounded font-semibold ${
                                row.pnl >= 0
                                  ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                                  : 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
                              }`}>
                                {formatInr(row.pnl)}
                              </span>
                            )}
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-right">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[9.5px] font-bold uppercase tracking-wide whitespace-nowrap ${statusBadgeClass(row.bucket)}`}>
                            {row.rawStatus.replace(/_/g, ' ')}
                          </span>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-[var(--nd-surface-muted)]">
                          <td colSpan={source !== 'broker' ? 9 : 8} className="px-6 py-3.5">
                            <div className="rounded-lg border border-dashed border-[var(--nd-border-strong)] bg-[var(--nd-surface)] p-3.5 nd-pop-in">
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-dashed border-[var(--nd-border)]">
                                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--nd-muted)]">
                                  Execution Receipt · {activeSourceMeta.shortLabel}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    copyOrderId(row.orderId);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-[10.5px] font-mono text-[var(--nd-body)] cursor-pointer"
                                >
                                  {copiedId === row.orderId ? <Check className="w-3 h-3 text-[var(--nd-accent)]" /> : <Copy className="w-3 h-3" />}
                                  {copiedId === row.orderId ? 'Copied ID' : 'Copy Order ID'}
                                </button>
                              </div>
                              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-2.5 text-[11px]">
                                {row.details.map(([label, val]) => (
                                  <div key={label}>
                                    <dt className="text-[10px] text-[var(--nd-muted)]">{label}</dt>
                                    <dd className="font-mono font-medium text-[var(--nd-ink)] break-all">{val}</dd>
                                  </div>
                                ))}
                              </dl>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-semibold text-[var(--nd-ink)]">
              {source === 'broker' && connected === false
                ? 'Upstox broker order book unavailable'
                : activeRows.length > 0
                ? 'No orders match the active filters'
                : `No ${activeSourceMeta.label.toLowerCase()} records`}
            </p>
            <p className="mt-1 text-xs text-[var(--nd-muted)]">
              {source === 'broker' && connected === false
                ? 'Reconnect Upstox daily session to load broker orders.'
                : activeRows.length > 0
                ? 'Clear search or status filters to view all rows in this ledger.'
                : 'Counts and rows remain strictly scoped to this ledger source.'}
            </p>
          </div>
        )}
        <div className="border-t border-[var(--nd-border)] px-4 py-2 text-[10px] text-[var(--nd-muted)] bg-[var(--nd-surface-muted)] flex flex-wrap justify-between gap-2">
          <span>Showing {filteredRows.length} of {activeRows.length} records in {activeSourceMeta.label}</span>
          <span>Summary counts reflect all rows in this selected ledger source only.</span>
        </div>
      </section>
    </main>
  );
}
