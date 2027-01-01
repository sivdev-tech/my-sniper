import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { formatInr, formatIstDateTime } from '../engine/indicators';
import {
  applyManualPaperTicks,
  exitAllManualPaperOrders,
  exitManualPaperOrder,
  MANUAL_PAPER_ORDERS_EVENT,
  readManualPaperOrders,
  resolveManualPaperOrderKeys,
  type ManualPaperOrder,
} from '../engine/manualPaperOrders';
import type { AlgoPosition, AlgoStatusResponse } from '../types/algo';
import type { UpstoxPositionRecord } from '../types/trading';
import type { UpstoxMarketTick } from '../utils/upstoxFeed';

const STALE_QUOTE_MS = 60_000;

type LedgerId = 'broker' | 'canonical' | 'algo' | 'browser';
type LedgerFilter = 'all' | LedgerId;
type SideFilter = 'all' | 'CE' | 'PE';

const LEDGER_META: Record<LedgerId, { label: string; short: string; hint: string }> = {
  broker: { label: 'Upstox Broker', short: 'Upstox', hint: 'Exchange-reported P&L' },
  canonical: { label: 'SQLite Paper', short: 'SQLite', hint: 'Canonical durable DB' },
  algo: { label: 'Legacy Algo', short: 'Algo', hint: 'Legacy engine' },
  browser: { label: 'Browser Paper', short: 'Browser', hint: 'Local browser storage' },
};

interface NormalizedPosition {
  id: string;
  ledger: LedgerId;
  contract: string;
  optType: 'CE' | 'PE' | null;
  sub: string;
  timestampMs: number;
  quantity: number;
  entryPrice: number;
  currentPrice: number | null;
  pnl: number | null;
  mtmAvailable: boolean;
  freshness: string;
  isStale: boolean;
}

interface GroupedPosition {
  groupKey: string;
  ledger: LedgerId;
  contract: string;
  optType: 'CE' | 'PE' | null;
  fills: NormalizedPosition[];
  totalQty: number;
  avgEntry: number;
  capitalDeployed: number;
  latestPrice: number | null;
  totalPnl: number | null;
  allLive: boolean;
  hasAnyPrice: boolean;
  pctMove: number | null;
  freshnessSummary: string;
}

function formatAge(timestampMs: number | undefined): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return 'time unavailable';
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

function formatCompactInr(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_00_00_000) return `${sign}₹${(abs / 1_00_00_000).toFixed(2)}Cr`;
  if (abs >= 1_00_000) return `${sign}₹${(abs / 1_00_000).toFixed(2)}L`;
  return formatInr(value);
}

function formatSignedInr(value: number): string {
  return `${value > 0 ? '+' : ''}${formatInr(value)}`;
}

export function BrokerPositionsView() {
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [groupMode, setGroupMode] = useState<'grouped' | 'fills'>('grouped');
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('all');
  const [sideFilter, setSideFilter] = useState<SideFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [showClosedCanonical, setShowClosedCanonical] = useState(false);
  const [exitQuantity, setExitQuantity] = useState('');
  const [exitBusy, setExitBusy] = useState(false);
  const [exitNotice, setExitNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmExitAll, setConfirmExitAll] = useState(false);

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
      const brokerData = (await brokerRes.json().catch(() => ({}))) as {
        connected?: boolean;
        positions?: UpstoxPositionRecord[];
        error?: string;
      };
      const algoData = (await algoRes.json().catch(() => ({}))) as AlgoStatusResponse;
      const canonicalData = (await canonicalRes.json().catch(() => ({}))) as {
        positions?: Array<Record<string, unknown>>;
      };
      if (brokerRes.ok) {
        setConnected(brokerData.connected === true);
        setBrokerPositions(
          Array.isArray(brokerData.positions)
            ? brokerData.positions.filter((p) => Number(p.quantity) !== 0)
            : [],
        );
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
    () =>
      [
        ...new Set(
          paperOrders
            .filter((o) => o.status === 'open' && o.instrumentKey)
            .map((o) => o.instrumentKey as string),
        ),
      ],
    [paperOrders],
  );

  useEffect(() => {
    if (!paperTickKeys.length) return;
    let active = true;
    let backendFeedState: 'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable' = 'connecting';
    const stream = new EventSource(
      `/api/market-feed/stream?mode=full&keys=${encodeURIComponent(paperTickKeys.join(','))}`,
    );
    const applyTicks = (ticks: UpstoxMarketTick[]) => {
      if (!active || !ticks.length) return;
      setPaperOrders((current) => applyManualPaperTicks(current, ticks));
    };
    stream.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as {
          type?: string;
          state?: typeof backendFeedState;
          ticks?: UpstoxMarketTick[];
          cached?: UpstoxMarketTick[];
        };
        if (payload.type === 'status' && payload.state) {
          backendFeedState = payload.state;
          setPaperFeedState(
            payload.state === 'live'
              ? 'live'
              : payload.state === 'reconnecting'
              ? 'reconnecting'
              : 'polling',
          );
        }
        if (payload.cached) applyTicks(payload.cached);
        if (payload.ticks) applyTicks(payload.ticks);
      } catch {
        /* ignore malformed tick */
      }
    };
    stream.onerror = () => {
      if (active) {
        backendFeedState = 'reconnecting';
        setPaperFeedState('reconnecting');
      }
    };
    const pollFallback = async () => {
      if (!active || backendFeedState === 'live' || backendFeedState === 'polling') return;
      try {
        const res = await fetch(
          `/api/market-feed/quotes?keys=${encodeURIComponent(paperTickKeys.join(','))}`,
          { cache: 'no-store' },
        );
        const payload = (await res.json()) as {
          ticks?: UpstoxMarketTick[];
          feed?: { state?: typeof backendFeedState };
        };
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
    return () => {
      active = false;
      window.clearInterval(pollTimer);
      stream.close();
    };
  }, [paperTickKeys]);

  const openAlgo = useMemo(() => algoPositions.filter((p) => p.status === 'open'), [algoPositions]);
  const openCanonical = useMemo(
    () =>
      canonicalPositions.filter(
        (p) => String(p.state ?? p.status ?? '').toLowerCase() === 'open',
      ),
    [canonicalPositions],
  );
  const closedCanonical = useMemo(
    () =>
      canonicalPositions.filter(
        (p) => String(p.state ?? p.status ?? '').toLowerCase() !== 'open',
      ),
    [canonicalPositions],
  );
  const openPaper = useMemo(() => paperOrders.filter((o) => o.status === 'open'), [paperOrders]);

  const allNormalized = useMemo<NormalizedPosition[]>(() => {
    const list: NormalizedPosition[] = [];
    for (const p of brokerPositions) {
      const contract = p.tradingSymbol || 'Contract unavailable';
      list.push({
        id: `broker:${p.instrumentToken}-${p.product}`,
        ledger: 'broker',
        contract,
        optType: detectOptType(contract),
        sub: `${p.product} · ${p.instrumentToken || 'Token unavailable'}`,
        timestampMs: Date.now(),
        quantity: Number(p.quantity),
        entryPrice: Number(p.averagePrice),
        currentPrice: p.lastPrice > 0 ? Number(p.lastPrice) : null,
        pnl: Number(p.pnl),
        mtmAvailable: true,
        freshness: 'Exchange reported',
        isStale: false,
      });
    }
    for (let idx = 0; idx < openCanonical.length; idx++) {
      const pos = openCanonical[idx];
      const contract = String(pos.tradingSymbol ?? 'Contract unavailable');
      const hasLive = pos.currentPrice != null && Number(pos.currentPrice) > 0;
      list.push({
        id: `canonical:${String(pos.positionId ?? idx)}`,
        ledger: 'canonical',
        contract,
        optType: detectOptType(contract),
        sub: `${String(pos.mode ?? 'PAPER')} · ${String(pos.priceBasis ?? 'basis unavailable')}`,
        timestampMs: Number(pos.openedAt ?? Date.now()),
        quantity: Number(pos.quantity ?? 0),
        entryPrice: Number(pos.entryPrice ?? pos.entryOptionPrice ?? 0),
        currentPrice: hasLive ? Number(pos.currentPrice) : null,
        pnl: pos.netPnlRs != null ? Number(pos.netPnlRs) : null,
        mtmAvailable: hasLive,
        freshness: hasLive ? 'Live mark' : 'Mark unavailable',
        isStale: !hasLive,
      });
    }
    for (const pos of openAlgo) {
      const feedLive = paperFeedState === 'live' || paperFeedState === 'polling';
      list.push({
        id: `algo:${pos.id}`,
        ledger: 'algo',
        contract: pos.tradingSymbol,
        optType: detectOptType(pos.tradingSymbol),
        sub: `${pos.strategyName} · ${formatIstDateTime(Math.floor(pos.entryTime / 1000))}`,
        timestampMs: pos.entryTime,
        quantity: pos.quantity,
        entryPrice: pos.entryOptionPrice,
        currentPrice: pos.currentOptionPrice > 0 ? pos.currentOptionPrice : null,
        pnl: pos.netPnlRs,
        mtmAvailable: feedLive,
        freshness: feedLive ? `Live · ${paperFeedState}` : `Stale · ${paperFeedState}`,
        isStale: !feedLive,
      });
    }
    for (const o of openPaper) {
      const isFresh =
        o.dataStatus === 'LIVE_BROKER' &&
        Boolean(o.lastTickAt) &&
        Date.now() - (o.lastTickAt ?? 0) <= STALE_QUOTE_MS;
      const hasPriorQuote = o.dataStatus === 'LIVE_BROKER' || o.dataStatus === 'STALE';
      const pnl = hasPriorQuote ? (o.currentPrice - o.entryPrice) * o.quantity : null;
      list.push({
        id: `browser:${o.id}`,
        ledger: 'browser',
        contract: o.contractLabel,
        optType: detectOptType(o.contractLabel),
        sub: formatIstDateTime(Math.floor(o.entryTime / 1000)),
        timestampMs: o.entryTime,
        quantity: o.quantity,
        entryPrice: o.entryPrice,
        currentPrice: hasPriorQuote ? o.currentPrice : null,
        pnl,
        mtmAvailable: isFresh && pnl != null,
        freshness: isFresh
          ? `Live · ${formatAge(o.lastTickAt)}`
          : hasPriorQuote
          ? `Stale · ${formatAge(o.lastTickAt)}`
          : 'No quote',
        isStale: !isFresh,
      });
    }
    return list;
  }, [brokerPositions, openCanonical, openAlgo, openPaper, paperFeedState]);

  const ledgerCounts = useMemo(() => {
    const counts: Record<LedgerFilter, number> = {
      all: allNormalized.length,
      broker: 0,
      canonical: 0,
      algo: 0,
      browser: 0,
    };
    for (const p of allNormalized) counts[p.ledger] += 1;
    return counts;
  }, [allNormalized]);

  const filteredPositions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allNormalized.filter((p) => {
      if (ledgerFilter !== 'all' && p.ledger !== ledgerFilter) return false;
      if (sideFilter !== 'all' && p.optType !== sideFilter) return false;
      if (q) {
        const hay = `${p.contract} ${p.sub} ${LEDGER_META[p.ledger].label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allNormalized, ledgerFilter, sideFilter, searchQuery]);

  const groupedPositions = useMemo<GroupedPosition[]>(() => {
    const map = new Map<string, NormalizedPosition[]>();
    for (const pos of filteredPositions) {
      const key = `${pos.ledger}::${pos.contract}`;
      const existing = map.get(key);
      if (existing) existing.push(pos);
      else map.set(key, [pos]);
    }
    const groups: GroupedPosition[] = [];
    for (const [groupKey, fills] of map.entries()) {
      const sortedFills = [...fills].sort((a, b) => b.timestampMs - a.timestampMs);
      const totalQty = sortedFills.reduce((sum, f) => sum + f.quantity, 0);
      const capitalDeployed = sortedFills.reduce((sum, f) => sum + Math.abs(f.quantity) * f.entryPrice, 0);
      const avgEntry = Math.abs(totalQty) > 0 ? capitalDeployed / Math.abs(totalQty) : 0;
      const latestWithPrice = sortedFills.find((f) => f.currentPrice != null && f.currentPrice > 0) ?? null;
      const latestPrice = latestWithPrice?.currentPrice ?? null;
      const pnlKnown = sortedFills.filter((f) => f.pnl != null);
      const totalPnl = pnlKnown.length
        ? pnlKnown.reduce((sum, f) => sum + (f.pnl ?? 0), 0)
        : null;
      const allLive = sortedFills.every((f) => f.mtmAvailable);
      const hasAnyPrice = latestPrice != null && latestPrice > 0;
      const pctMove = avgEntry > 0 && latestPrice != null ? ((latestPrice - avgEntry) / avgEntry) * 100 : null;
      const freshnessSummary = allLive
        ? sortedFills[0].freshness
        : sortedFills.some((f) => f.currentPrice != null)
        ? sortedFills[0].freshness
        : 'No quote';

      groups.push({
        groupKey,
        ledger: sortedFills[0].ledger,
        contract: sortedFills[0].contract,
        optType: sortedFills[0].optType,
        fills: sortedFills,
        totalQty,
        avgEntry,
        capitalDeployed,
        latestPrice,
        totalPnl,
        allLive,
        hasAnyPrice,
        pctMove,
        freshnessSummary,
      });
    }
    return groups.sort((a, b) => b.capitalDeployed - a.capitalDeployed);
  }, [filteredPositions]);

  // Portfolio-level summary stats
  const brokerMtm = brokerPositions.length
    ? brokerPositions.reduce((sum, p) => sum + p.pnl, 0)
    : null;

  const totalCapital = useMemo(
    () => allNormalized.reduce((sum, p) => sum + Math.abs(p.quantity) * p.entryPrice, 0),
    [allNormalized],
  );
  const ceCapital = useMemo(
    () =>
      allNormalized
        .filter((p) => p.optType === 'CE')
        .reduce((sum, p) => sum + Math.abs(p.quantity) * p.entryPrice, 0),
    [allNormalized],
  );
  const peCapital = useMemo(
    () =>
      allNormalized
        .filter((p) => p.optType === 'PE')
        .reduce((sum, p) => sum + Math.abs(p.quantity) * p.entryPrice, 0),
    [allNormalized],
  );
  const totalSideCapital = ceCapital + peCapital;
  const cePct = totalSideCapital > 0 ? Math.round((ceCapital / totalSideCapital) * 100) : 0;
  const pePct = totalSideCapital > 0 ? 100 - cePct : 0;

  const lastKnownStats = useMemo(() => {
    const withPnl = filteredPositions.filter((p) => p.pnl != null);
    if (!withPnl.length) return { total: null as number | null, allLive: false, cost: 0 };
    const total = withPnl.reduce((sum, p) => sum + (p.pnl ?? 0), 0);
    const cost = withPnl.reduce((sum, p) => sum + Math.abs(p.quantity) * p.entryPrice, 0);
    return { total, allLive: withPnl.every((p) => p.mtmAvailable), cost };
  }, [filteredPositions]);

  const hasUnavailableMtm = allNormalized.some((p) => !p.mtmAvailable);
  const distinctContracts = useMemo(() => {
    const keys = new Set(allNormalized.map((p) => `${p.ledger}::${p.contract}`));
    return keys.size;
  }, [allNormalized]);

  const selectedGroup = useMemo(
    () => (selectedGroupKey ? groupedPositions.find((g) => g.groupKey === selectedGroupKey) ?? null : null),
    [groupedPositions, selectedGroupKey],
  );

  const actionHint = (group: GroupedPosition): string => {
    if (group.ledger === 'browser') return group.allLive ? 'Fresh broker quote verified' : 'Fresh broker quote required';
    if (group.ledger === 'canonical') return 'SQLite paper exit';
    if (group.ledger === 'algo') return 'Legacy algo paper exit (full position)';
    return 'Exit live positions directly in Upstox';
  };

  const openExitDialog = (group: GroupedPosition) => {
    setExitNotice(null);
    setExitQuantity(String(group.totalQty));
    setSelectedGroupKey(group.groupKey);
  };

  const openExitForFill = (fill: NormalizedPosition) => {
    const match = groupedPositions.find((g) => g.fills.some((f) => f.id === fill.id));
    if (match) openExitDialog(match);
  };

  const executeExit = async () => {
    if (!selectedGroup) return;
    const quantity = Number(exitQuantity);
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > selectedGroup.totalQty) {
      setExitNotice({ ok: false, text: 'Enter a valid whole-number exit quantity.' });
      return;
    }
    if (selectedGroup.ledger === 'browser' && quantity !== selectedGroup.totalQty) {
      const lotSize = Math.max(1, paperOrders.find((order) => `browser:${order.id}` === selectedGroup.fills[0]?.id)?.lotSize ?? 1);
      if (quantity % lotSize !== 0) {
        setExitNotice({ ok: false, text: `Partial exits must use whole lots of ${lotSize}.` });
        return;
      }
    }
    setExitBusy(true);
    setExitNotice(null);
    try {
      if (selectedGroup.ledger === 'browser') {
        let remaining = quantity;
        const fills = [...selectedGroup.fills].sort((a, b) => b.timestampMs - a.timestampMs);
        for (const fill of fills) {
          if (remaining <= 0) break;
          const take = Math.min(remaining, fill.quantity);
          if (take > 0) exitManualPaperOrder(fill.id.replace(/^browser:/, ''), take);
          remaining -= take;
        }
        if (remaining > 0) throw new Error('The position changed while the exit was being prepared. Refresh and retry.');
        setExitNotice({ ok: true, text: `Exited ${quantity.toLocaleString('en-IN')} units in browser paper.` });
        setSelectedGroupKey(null);
        return;
      }
      if (selectedGroup.ledger === 'algo') {
        let closedCount = 0;
        for (const fill of selectedGroup.fills) {
          const id = fill.id.replace(/^algo:/, '');
          const response = await fetch('/api/algo/close-position', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id }),
          });
          const payload = await response.json().catch(() => ({})) as { error?: string };
          if (!response.ok) throw new Error(payload.error ?? `Algo close returned ${response.status}`);
          closedCount += 1;
        }
        setExitNotice({ ok: true, text: `Squared off ${closedCount} legacy algo paper position${closedCount === 1 ? '' : 's'}.` });
        setSelectedGroupKey(null);
        await load();
        return;
      }
      if (selectedGroup.ledger !== 'canonical') {
        throw new Error(actionHint(selectedGroup));
      }
      const positionId = selectedGroup.fills[0]?.id.replace(/^canonical:/, '');
      const response = await fetch('/api/algo/execution/exit-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `exit-${crypto.randomUUID()}` },
        body: JSON.stringify({ positionId, quantity, confirmed: true, idempotencyKey: `exit-${crypto.randomUUID()}` }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? `Paper exit returned ${response.status}`);
      setExitNotice({ ok: true, text: `Exited ${quantity.toLocaleString('en-IN')} units from SQLite paper.` });
      setSelectedGroupKey(null);
      await load();
    } catch (cause) {
      setExitNotice({ ok: false, text: cause instanceof Error ? cause.message : 'Paper exit failed.' });
    } finally {
      setExitBusy(false);
    }
  };

  const exitAllBrowserPaper = () => {
    if (!openPaper.length) return;
    setConfirmExitAll(false);
    try {
      const result = exitAllManualPaperOrders();
      setExitNotice({ ok: true, text: `Squared off ${result.exited.length} browser-paper position${result.exited.length === 1 ? '' : 's'}.` });
    } catch (cause) {
      setExitNotice({ ok: false, text: cause instanceof Error ? cause.message : 'Exit All was blocked — a fresh live broker quote is required.' });
    }
  };

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <main className="mx-auto min-w-0 w-full max-w-[1520px] space-y-3.5 overflow-x-hidden px-3 py-3 lg:px-5 nd-reveal">
      {/* Header Row */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">
            Positions
          </h1>
          <p className="text-xs text-[var(--nd-muted)] mt-0.5">
            {distinctContracts} net {distinctContracts === 1 ? 'contract' : 'contracts'}
            <span className="mx-1.5" aria-hidden="true">·</span>
            {allNormalized.length} open {allNormalized.length === 1 ? 'fill' : 'fills'}
            <span className="mx-1.5" aria-hidden="true">·</span>
            Updated {updatedAt ? new Date(updatedAt).toLocaleTimeString('en-IN', { hour12: false }) : '—'}
            <span className="mx-1.5" aria-hidden="true">·</span>
            Closed trades in{' '}
            <a href="#orders" className="text-[var(--nd-accent)] font-medium hover:underline">
              Orders
            </a>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {openPaper.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmExitAll((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--nd-danger)] hover:brightness-95 cursor-pointer whitespace-nowrap"
            >
              Square Off All Paper ({openPaper.length})
            </button>
          )}
          <a
            href="#terminal"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] px-3 py-1.5 text-xs font-medium text-[var(--nd-body)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] transition-colors whitespace-nowrap"
          >
            Terminal
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] px-3 py-1.5 text-xs font-medium text-[var(--nd-body)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)] cursor-pointer transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </header>

      {confirmExitAll && openPaper.length > 0 && (
        <div
          role="alertdialog"
          aria-label="Confirm exit all browser paper positions"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] px-4 py-3 text-xs"
        >
          <span className="text-[var(--nd-ink)]">
            Square off all <b>{openPaper.length}</b> open Browser Paper {openPaper.length === 1 ? 'position' : 'positions'}? Uses fresh broker quotes only and never sends a live order.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmExitAll(false)}
              className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] px-3 py-1.5 font-medium text-[var(--nd-body)] hover:text-[var(--nd-ink)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={exitAllBrowserPaper}
              className="rounded-lg bg-[var(--nd-danger)] px-3 py-1.5 font-semibold text-white hover:brightness-95 cursor-pointer"
            >
              Confirm Square Off All
            </button>
          </div>
        </div>
      )}

      {exitNotice && !selectedGroup && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
            exitNotice.ok
              ? 'border-[var(--nd-accent)]/40 bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
              : 'border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
          }`}
        >
          <span>{exitNotice.text}</span>
          <button
            type="button"
            onClick={() => setExitNotice(null)}
            aria-label="Dismiss notice"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Portfolio KPI Summary Strip — Flat single-elevation hairline grid */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-px overflow-hidden rounded-xl border border-[var(--nd-border)] bg-[var(--nd-border)]">
        <div className="bg-[var(--nd-surface)] px-4 py-3.5 col-span-2 sm:col-span-1">
          <div className="text-[11px] font-medium text-[var(--nd-muted)]">Upstox Live MTM</div>
          <div
            className={`mt-1 font-mono text-xl font-semibold tabular-nums leading-tight ${
              connected === false || brokerMtm == null
                ? 'text-[var(--nd-ink)]'
                : brokerMtm >= 0
                ? 'text-[var(--nd-accent)]'
                : 'text-[var(--nd-danger)]'
            }`}
          >
            {connected === false ? 'Session Off' : brokerMtm == null ? 'Flat' : formatSignedInr(brokerMtm)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--nd-muted)]">
            {brokerPositions.length} live exchange {brokerPositions.length === 1 ? 'leg' : 'legs'}
          </div>
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] font-medium text-[var(--nd-muted)]">Capital Deployed</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums leading-tight text-[var(--nd-ink)]">
            {totalCapital > 0 ? formatCompactInr(totalCapital) : '₹0'}
          </div>
          <div className="mt-1 text-[11px] text-[var(--nd-muted)] font-mono tabular-nums">
            {formatInr(totalCapital)}
          </div>
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] font-medium text-[var(--nd-muted)]">
            {lastKnownStats.allLive ? 'Filtered MTM' : 'Last Known P&L'}
          </div>
          {lastKnownStats.total != null ? (
            <>
              <div
                className={`mt-1 font-mono text-xl font-semibold tabular-nums leading-tight ${
                  lastKnownStats.total >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                }`}
              >
                {formatSignedInr(lastKnownStats.total)}
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-[var(--nd-muted)]">
                {lastKnownStats.cost > 0
                  ? `${lastKnownStats.total >= 0 ? '+' : ''}${((lastKnownStats.total / lastKnownStats.cost) * 100).toFixed(1)}%`
                  : '—'}
                <span className="mx-1.5 font-sans" aria-hidden="true">·</span>
                <span className={`font-sans ${lastKnownStats.allLive ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'}`}>
                  {lastKnownStats.allLive ? 'Live quote' : 'Stale mark'}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums leading-tight text-[var(--nd-muted)]">
                —
              </div>
              <div className="mt-1 text-[11px] text-[var(--nd-muted)]">No open exposure</div>
            </>
          )}
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5">
          <div className="text-[11px] font-medium text-[var(--nd-muted)]">Open Exposure</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums leading-tight text-[var(--nd-ink)]">
            {distinctContracts}{' '}
            <span className="font-sans text-xs font-normal text-[var(--nd-muted)]">
              ({allNormalized.length} {allNormalized.length === 1 ? 'fill' : 'fills'})
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--nd-muted)]">
            Feed: {paperFeedState}
          </div>
        </div>

        <div className="bg-[var(--nd-surface)] px-4 py-3.5 col-span-2 lg:col-span-1 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--nd-muted)]">
            <span>Directional Mix</span>
            {totalSideCapital > 0 && (
              <span className="font-mono tabular-nums text-[var(--nd-body)]">
                {cePct}% CE / {pePct}% PE
              </span>
            )}
          </div>
          {totalSideCapital > 0 ? (
            <div className="my-2">
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--nd-surface-muted)]">
                <div
                  className="h-full bg-[var(--nd-accent)] transition-[width] duration-300"
                  style={{ width: `${cePct}%` }}
                />
                <div
                  className="h-full bg-[var(--nd-danger)] transition-[width] duration-300"
                  style={{ width: `${pePct}%` }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--nd-muted)]">
                <span>CE {formatCompactInr(ceCapital)}</span>
                <span>PE {formatCompactInr(peCapital)}</span>
              </div>
            </div>
          ) : (
            <div className="my-2 text-xs text-[var(--nd-muted)]">No directional option exposure</div>
          )}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--nd-danger)]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {hasUnavailableMtm && (
        <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-amber-soft)] px-3.5 py-2 text-[11.5px] text-[var(--nd-amber)] flex flex-wrap items-center justify-between gap-2">
          <span>
            Some open positions lack a fresh live quote and are marked{' '}
            <strong>Live MTM Unavailable</strong> — never defaulted to ₹0.00. Last known marks appear separately for reference.
          </span>
        </div>
      )}

      {/* Filter & View Control Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Ledger Tabs */}
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-0.5 overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                ['all', 'All'],
                ['broker', 'Upstox'],
                ['canonical', 'SQLite'],
                ['algo', 'Algo'],
                ['browser', 'Browser'],
              ] as const
            ).map(([key, label]) => {
              const active = ledgerFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLedgerFilter(key)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                      : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  <span>{label}</span>
                  <span className={`font-mono text-[10.5px] tabular-nums ${active ? 'text-[var(--nd-accent)]' : 'opacity-70'}`}>
                    {ledgerCounts[key]}
                  </span>
                </button>
              );
            })}
          </div>

          {/* CE / PE Filter */}
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-0.5">
            {(['all', 'CE', 'PE'] as const).map((side) => {
              const active = sideFilter === side;
              return (
                <button
                  key={side}
                  type="button"
                  onClick={() => setSideFilter(side)}
                  className={`rounded-md px-2 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                      : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  {side === 'all' ? 'Both' : side}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--nd-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search contract…"
              className="nd-input rounded-lg pl-8 pr-3 py-1 text-xs w-44 sm:w-52"
            />
          </div>

          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-0.5">
            <button
              type="button"
              onClick={() => setGroupMode('grouped')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                groupMode === 'grouped'
                  ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                  : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
              }`}
            >
              Grouped
            </button>
            <button
              type="button"
              onClick={() => setGroupMode('fills')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                groupMode === 'fills'
                  ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                  : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
              }`}
            >
              Fills ({filteredPositions.length})
            </button>
          </div>

          <div className="inline-flex items-center rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              title="Table view"
              className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                viewMode === 'table'
                  ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                  : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              aria-label="Card view"
              title="Card view"
              className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                viewMode === 'cards'
                  ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                  : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Main Positions View */}
      {filteredPositions.length === 0 ? (
        <section className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] px-6 py-12 text-center space-y-2.5">
          <div className="mx-auto w-10 h-10 rounded-full bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] flex items-center justify-center text-[var(--nd-muted)]">
            <BriefcaseBusiness className="w-5 h-5" />
          </div>
          <p className="text-sm font-semibold text-[var(--nd-ink)]">
            {allNormalized.length === 0 ? 'All ledgers are flat' : 'No matching positions'}
          </p>
          <p className="text-xs text-[var(--nd-muted)] max-w-md mx-auto">
            {allNormalized.length === 0
              ? connected === false
                ? 'Upstox broker session is disconnected. Reconnect to inspect live exchange positions.'
                : 'No open positions across Upstox Broker, SQLite Paper, Legacy Algo, or Browser Paper.'
              : 'Try clearing the ledger filter, side filter, or search text to view open exposure.'}
          </p>
          {allNormalized.length === 0 ? (
            <a
              href="#terminal"
              className="nd-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
            >
              Open Terminal
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          ) : (
            <button
              type="button"
              onClick={() => {
                setLedgerFilter('all');
                setSideFilter('all');
                setSearchQuery('');
              }}
              className="nd-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </section>
      ) : viewMode === 'table' ? (
        <section className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs border-collapse">
              <thead className="nd-table-head">
                <tr>
                  <th className="px-4 py-2.5">Instrument</th>
                  <th className="px-3 py-2.5 text-right">Qty</th>
                  <th className="px-3 py-2.5 text-right">Avg Entry</th>
                  <th className="px-3 py-2.5 text-right">LTP / Last</th>
                  <th className="px-3 py-2.5 text-right">Deployed</th>
                  <th className="px-3 py-2.5 text-right">MTM / Last Known</th>
                  <th className="px-4 py-2.5 text-right">Quote Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nd-border)]">
                {groupMode === 'grouped'
                  ? groupedPositions.flatMap((group) => {
                      const isExpanded = Boolean(expandedGroups[group.groupKey]);
                      const hasMulti = group.fills.length > 1;
                      const pnlPositive = group.totalPnl != null && group.totalPnl >= 0;
                      const mainRow = (
                        <tr
                          key={group.groupKey}
                          onClick={hasMulti ? () => toggleGroup(group.groupKey) : undefined}
                          className={`nd-table-row ${hasMulti ? 'cursor-pointer' : ''}`}
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-start gap-2">
                              <span className="mt-0.5 text-[var(--nd-muted)] shrink-0 w-4">
                                {hasMulti ? (
                                  isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )
                                ) : null}
                              </span>
                              <div className="min-w-0">
                                <div className="font-semibold text-[var(--nd-ink)] whitespace-nowrap">
                                  {group.contract}
                                </div>
                                <div className="mt-0.5 text-[11px] text-[var(--nd-muted)] whitespace-nowrap">
                                  <span>{LEDGER_META[group.ledger].label}</span>
                                  {group.optType && (
                                    <>
                                      <span className="mx-1.5" aria-hidden="true">·</span>
                                      <span className={group.optType === 'CE' ? 'text-[var(--nd-accent)] font-medium' : 'text-[var(--nd-danger)] font-medium'}>
                                        {group.optType === 'CE' ? 'Call' : 'Put'}
                                      </span>
                                    </>
                                  )}
                                  <span className="mx-1.5" aria-hidden="true">·</span>
                                  <span>
                                    {group.fills.length} {group.fills.length === 1 ? 'fill' : 'fills'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-[var(--nd-ink)]">
                            {group.totalQty.toLocaleString('en-IN')}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--nd-body)]">
                            {formatInr(group.avgEntry)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--nd-ink)]">
                            {group.latestPrice != null ? formatInr(group.latestPrice) : '—'}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--nd-muted)]">
                            {formatCompactInr(group.capitalDeployed)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums">
                            {group.allLive && group.totalPnl != null ? (
                              <div>
                                <div className={`font-semibold ${pnlPositive ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                  {formatSignedInr(group.totalPnl)}
                                </div>
                                {group.pctMove != null && (
                                  <div className={`text-[10.5px] ${group.pctMove >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                    {group.pctMove >= 0 ? '+' : ''}{group.pctMove.toFixed(1)}%
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div>
                                <div className="font-sans text-[11px] font-medium text-[var(--nd-amber)]">
                                  Live MTM Unavailable
                                </div>
                                {group.totalPnl != null && (
                                  <div className={`text-[10.5px] ${pnlPositive ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                    Last {formatSignedInr(group.totalPnl)}
                                    {group.pctMove != null ? ` (${group.pctMove >= 0 ? '+' : ''}${group.pctMove.toFixed(1)}%)` : ''}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2">
                              <span className="font-mono text-[10.5px] text-[var(--nd-muted)]">
                                {group.freshnessSummary}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedGroupKey(group.groupKey);
                                }}
                                className="rounded border border-[var(--qa-border-strong)] bg-[var(--qa-bg-secondary)] hover:bg-[var(--qa-surface-hover)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--qa-text-body)] hover:text-[var(--qa-text-primary)] cursor-pointer transition-colors"
                              >
                                Inspect
                              </button>
                              {group.ledger !== 'broker' ? (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); openExitDialog(group); }}
                                  className="rounded border border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--nd-danger)] hover:brightness-95 cursor-pointer transition-colors"
                                >
                                  Square Off
                                </button>
                              ) : (
                                <span className="rounded border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--nd-muted)]">
                                  Exit in Upstox
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );

                      if (!hasMulti || !isExpanded) return [mainRow];

                      const subRows = group.fills.map((fill) => {
                        const fillPos = fill.pnl != null && fill.pnl >= 0;
                        const fillPct =
                          fill.entryPrice > 0 && fill.currentPrice != null
                            ? ((fill.currentPrice - fill.entryPrice) / fill.entryPrice) * 100
                            : null;
                        return (
                          <tr
                            key={fill.id}
                            className="bg-[var(--nd-surface-muted)]/60 text-[11.5px]"
                          >
                            <td className="py-2 pl-10 pr-4 text-[var(--nd-muted)]">
                              <span className="font-medium text-[var(--nd-body)]">Fill</span>
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span>{fill.sub}</span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--nd-body)]">
                              {fill.quantity.toLocaleString('en-IN')}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--nd-muted)]">
                              {formatInr(fill.entryPrice)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--nd-muted)]">
                              {fill.currentPrice != null ? formatInr(fill.currentPrice) : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--nd-muted)]">
                              {formatCompactInr(Math.abs(fill.quantity) * fill.entryPrice)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {fill.pnl != null ? (
                                <span className={fillPos ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>
                                  {fill.mtmAvailable ? '' : 'Last '}
                                  {formatSignedInr(fill.pnl)}
                                  {fillPct != null ? ` (${fillPct >= 0 ? '+' : ''}${fillPct.toFixed(1)}%)` : ''}
                                </span>
                              ) : (
                                <span className="text-[var(--nd-muted)]">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2 text-right font-mono text-[10px] text-[var(--nd-muted)] whitespace-nowrap">
                              {fill.freshness}
                            </td>
                          </tr>
                        );
                      });
                      return [mainRow, ...subRows];
                    })
                  : filteredPositions.map((pos) => {
                      const posPositive = pos.pnl != null && pos.pnl >= 0;
                      const pctMove =
                        pos.entryPrice > 0 && pos.currentPrice != null
                          ? ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100
                          : null;
                      return (
                        <tr key={pos.id} className="nd-table-row">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[var(--nd-ink)]">{pos.contract}</div>
                            <div className="mt-0.5 text-[11px] text-[var(--nd-muted)]">
                              {LEDGER_META[pos.ledger].label}
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              {pos.sub}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-[var(--nd-ink)]">
                            {pos.quantity.toLocaleString('en-IN')}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--nd-body)]">
                            {formatInr(pos.entryPrice)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--nd-ink)]">
                            {pos.currentPrice != null ? formatInr(pos.currentPrice) : '—'}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--nd-muted)]">
                            {formatCompactInr(Math.abs(pos.quantity) * pos.entryPrice)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums">
                            {pos.mtmAvailable && pos.pnl != null ? (
                              <div>
                                <div className={`font-semibold ${posPositive ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                  {formatSignedInr(pos.pnl)}
                                </div>
                                {pctMove != null && (
                                  <div className={`text-[10.5px] ${pctMove >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                    {pctMove >= 0 ? '+' : ''}{pctMove.toFixed(1)}%
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div>
                                <div className="font-sans text-[11px] font-medium text-[var(--nd-amber)]">
                                  Live MTM Unavailable
                                </div>
                                {pos.pnl != null && (
                                  <div className={`text-[10.5px] ${posPositive ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                                    Last {formatSignedInr(pos.pnl)}
                                    {pctMove != null ? ` (${pctMove >= 0 ? '+' : ''}${pctMove.toFixed(1)}%)` : ''}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2">
                              <span className="font-mono text-[10.5px] text-[var(--nd-muted)]">
                                {pos.freshness}
                              </span>
                              {pos.ledger !== 'broker' ? (
                                <button
                                  type="button"
                                  onClick={() => openExitForFill(pos)}
                                  className="rounded border border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--nd-danger)] hover:brightness-95 cursor-pointer transition-colors"
                                >
                                  Square Off
                                </button>
                              ) : (
                                <span className="rounded border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--nd-muted)]">
                                  Exit in Upstox
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        /* Clean Card View — Hairline borders, no loud orange top stripes */
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {groupMode === 'grouped'
            ? groupedPositions.map((group) => {
                const pnlPositive = group.totalPnl != null && group.totalPnl >= 0;
                const barWidth =
                  group.pctMove == null ? 0 : Math.min(100, Math.max(6, Math.abs(group.pctMove) * 2));
                const isExpanded = Boolean(expandedGroups[group.groupKey]);
                const hasMulti = group.fills.length > 1;
                return (
                  <article
                    key={group.groupKey}
                    className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 flex flex-col gap-3 hover:border-[var(--nd-border-strong)] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] text-[var(--nd-muted)]">
                          {LEDGER_META[group.ledger].label}
                          {group.optType && (
                            <>
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span className={group.optType === 'CE' ? 'text-[var(--nd-accent)] font-medium' : 'text-[var(--nd-danger)] font-medium'}>
                                {group.optType}
                              </span>
                            </>
                          )}
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          {group.fills.length} {group.fills.length === 1 ? 'fill' : 'fills'}
                        </div>
                        <h3 className="mt-1 text-sm font-semibold text-[var(--nd-ink)] truncate">
                          {group.contract}
                        </h3>
                      </div>

                      <div className="text-right shrink-0 font-mono tabular-nums">
                        {group.allLive && group.totalPnl != null ? (
                          <div className={`text-base font-semibold leading-tight ${pnlPositive ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                            {formatSignedInr(group.totalPnl)}
                          </div>
                        ) : group.totalPnl != null ? (
                          <div>
                            <div className={`text-base font-semibold leading-tight ${pnlPositive ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                              {formatSignedInr(group.totalPnl)}
                            </div>
                            <div className="font-sans text-[10px] font-medium text-[var(--nd-amber)]">
                              Last known · stale
                            </div>
                          </div>
                        ) : (
                          <div className="font-sans text-[11px] font-medium text-[var(--nd-amber)]">
                            Unavailable
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--nd-muted)]">
                        <span>{group.freshnessSummary}</span>
                        {group.pctMove != null && (
                          <span className={`font-semibold ${group.pctMove >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                            {group.pctMove >= 0 ? '+' : ''}{group.pctMove.toFixed(1)}%
                          </span>
                        )}
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--nd-surface-muted)] overflow-hidden">
                        {group.pctMove != null && (
                          <div
                            className={`h-full rounded-full transition-[width] duration-300 ${
                              group.pctMove >= 0 ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-danger)]'
                            }`}
                            style={{ width: `${barWidth}%` }}
                          />
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2 pt-2.5 border-t border-[var(--nd-border)] font-mono tabular-nums text-[11px]">
                      <div>
                        <div className="font-sans text-[10px] text-[var(--nd-muted)]">Qty</div>
                        <div className="font-semibold text-[var(--nd-ink)]">{group.totalQty.toLocaleString('en-IN')}</div>
                      </div>
                      <div>
                        <div className="font-sans text-[10px] text-[var(--nd-muted)]">Avg</div>
                        <div className="font-semibold text-[var(--nd-body)]">{formatInr(group.avgEntry)}</div>
                      </div>
                      <div>
                        <div className="font-sans text-[10px] text-[var(--nd-muted)]">Last</div>
                        <div className="font-semibold text-[var(--nd-ink)]">{group.latestPrice != null ? formatInr(group.latestPrice) : '—'}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-sans text-[10px] text-[var(--nd-muted)]">Value</div>
                        <div className="font-semibold text-[var(--nd-body)]">{formatCompactInr(group.capitalDeployed)}</div>
                      </div>
                    </div>

                    <div className="pt-1 flex items-center justify-between gap-2">
                      {hasMulti ? (
                        <button
                          type="button"
                          onClick={() => toggleGroup(group.groupKey)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--nd-accent)] hover:underline cursor-pointer"
                        >
                          {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          {isExpanded ? 'Hide fills' : `Show ${group.fills.length} fills`}
                        </button>
                      ) : <span />}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedGroupKey(group.groupKey)}
                          className="text-[11px] font-medium text-[var(--qa-text-secondary)] hover:text-[var(--qa-text-primary)] hover:underline cursor-pointer"
                        >
                          Details
                        </button>
                        {group.ledger !== 'broker' ? (
                          <button
                            type="button"
                            onClick={() => openExitDialog(group)}
                            className="rounded-md border border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--nd-danger)] hover:brightness-95 cursor-pointer transition-colors"
                          >
                            Square Off
                          </button>
                        ) : (
                          <span className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-2 py-1 text-[10px] text-[var(--nd-muted)]">
                            Exit in Upstox
                          </span>
                        )}
                      </div>
                    </div>
                    {hasMulti && isExpanded && (
                      <div className="mt-1 divide-y divide-[var(--nd-border)] border-t border-[var(--nd-border)]">
                        {group.fills.map((fill) => (
                          <div key={fill.id} className="flex items-center justify-between py-1.5 text-[11px] font-mono tabular-nums">
                            <span className="font-sans text-[var(--nd-muted)] truncate pr-2">
                              {fill.quantity} @ {formatInr(fill.entryPrice)} · {fill.sub}
                            </span>
                            <span className={fill.pnl != null && fill.pnl >= 0 ? 'text-[var(--nd-accent)] shrink-0' : 'text-[var(--nd-danger)] shrink-0'}>
                              {fill.pnl != null ? formatSignedInr(fill.pnl) : '—'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })
            : filteredPositions.map((pos) => {
                const pnlPositive = pos.pnl != null && pos.pnl >= 0;
                const pctMove =
                  pos.entryPrice > 0 && pos.currentPrice != null
                    ? ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100
                    : null;
                const barWidth =
                  pctMove == null ? 0 : Math.min(100, Math.max(6, Math.abs(pctMove) * 2));
                return (
                  <article
                    key={pos.id}
                    className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 flex flex-col gap-3 hover:border-[var(--nd-border-strong)] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] text-[var(--nd-muted)]">
                          {LEDGER_META[pos.ledger].label}
                          {pos.optType && (
                            <>
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span className={pos.optType === 'CE' ? 'text-[var(--nd-accent)] font-medium' : 'text-[var(--nd-danger)] font-medium'}>
                                {pos.optType}
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="mt-1 text-sm font-semibold text-[var(--nd-ink)] truncate">{pos.contract}</h3>
                        <p className="text-[11px] text-[var(--nd-muted)] truncate">{pos.sub}</p>
                      </div>
                      <div className="text-right shrink-0 font-mono tabular-nums">
                        {pos.pnl != null ? (
                          <div>
                            <div className={`text-base font-semibold leading-tight ${pnlPositive ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                              {formatSignedInr(pos.pnl)}
                            </div>
                            {!pos.mtmAvailable && (
                              <div className="font-sans text-[10px] font-medium text-[var(--nd-amber)]">
                                Last known · stale
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="font-sans text-[11px] font-medium text-[var(--nd-amber)]">
                            Unavailable
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--nd-muted)]">
                        <span>{pos.freshness}</span>
                        {pctMove != null && (
                          <span className={`font-semibold ${pctMove >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                            {pctMove >= 0 ? '+' : ''}{pctMove.toFixed(1)}%
                          </span>
                        )}
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--nd-surface-muted)] overflow-hidden">
                        {pctMove != null && (
                          <div
                            className={`h-full rounded-full transition-[width] duration-300 ${
                              pctMove >= 0 ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-danger)]'
                            }`}
                            style={{ width: `${barWidth}%` }}
                          />
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-[var(--nd-border)] font-mono tabular-nums text-[11px]">
                      <div>
                        <div className="font-sans text-[10px] text-[var(--nd-muted)]">Qty</div>
                        <div className="font-semibold text-[var(--nd-ink)]">{pos.quantity.toLocaleString('en-IN')}</div>
                      </div>
                      <div>
                        <div className="font-sans text-[10px] text-[var(--nd-muted)]">Entry</div>
                        <div className="font-semibold text-[var(--nd-body)]">{formatInr(pos.entryPrice)}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-sans text-[10px] text-[var(--nd-muted)]">Last</div>
                        <div className="font-semibold text-[var(--nd-ink)]">{pos.currentPrice != null ? formatInr(pos.currentPrice) : '—'}</div>
                      </div>
                    </div>

                    <div className="pt-1 flex items-center justify-end gap-2">
                      {pos.ledger !== 'broker' ? (
                        <button
                          type="button"
                          onClick={() => openExitForFill(pos)}
                          className="rounded-md border border-[var(--nd-danger)]/40 bg-[var(--nd-danger-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--nd-danger)] hover:brightness-95 cursor-pointer transition-colors"
                        >
                          Square Off
                        </button>
                      ) : (
                        <span className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-2 py-1 text-[10px] text-[var(--nd-muted)]">
                          Exit in Upstox
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
        </section>
      )}

      {/* Optional Closed SQLite Records Accordion (Preserves canonical ledger visibility) */}
      {closedCanonical.length > 0 && (
        <section className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowClosedCanonical((v) => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)] cursor-pointer transition-colors"
          >
            <span>Canonical SQLite closed records ({closedCanonical.length})</span>
            {showClosedCanonical ? <ChevronDown className="w-4 h-4 text-[var(--nd-muted)]" /> : <ChevronRight className="w-4 h-4 text-[var(--nd-muted)]" />}
          </button>
          {showClosedCanonical && (
            <div className="overflow-x-auto border-t border-[var(--nd-border)]">
              <table className="w-full min-w-[700px] text-left text-xs border-collapse">
                <thead className="nd-table-head">
                  <tr>
                    <th className="px-4 py-2">Contract</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Entry</th>
                    <th className="px-3 py-2 text-right">Exit</th>
                    <th className="px-4 py-2 text-right">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--nd-border)]">
                  {closedCanonical.map((pos, idx) => {
                    const netPnl = pos.netPnlRs != null ? Number(pos.netPnlRs) : null;
                    return (
                      <tr key={String(pos.positionId ?? idx)} className="nd-table-row">
                        <td className="px-4 py-2">
                          <div className="font-medium text-[var(--nd-ink)]">{String(pos.tradingSymbol ?? 'Contract unavailable')}</div>
                          <div className="text-[10.5px] text-[var(--nd-muted)]">{String(pos.mode ?? 'PAPER')} · {String(pos.priceBasis ?? 'basis unavailable')}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{String(pos.quantity ?? 0)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatInr(Number(pos.entryPrice ?? pos.entryOptionPrice ?? 0))}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{pos.exitOptionPrice != null ? formatInr(Number(pos.exitOptionPrice)) : '—'}</td>
                        <td className={`px-4 py-2 text-right font-mono font-semibold tabular-nums ${netPnl == null ? 'text-[var(--nd-muted)]' : netPnl >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                          {netPnl == null ? 'Unavailable' : formatSignedInr(netPnl)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Slide-over Position Details Drawer */}
      {selectedGroup && (
        <div
          className="fixed inset-0 z-[70] flex justify-end bg-black/50 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Position details"
          onClick={() => setSelectedGroupKey(null)}
        >
          <aside
            className="w-full max-w-md h-full bg-[var(--qa-surface)] border-l border-[var(--qa-border-strong)] shadow-2xl flex flex-col qa-drawer-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-[var(--qa-border)] bg-[var(--qa-bg-secondary)]">
              <div className="min-w-0">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--qa-brand)]">
                  {LEDGER_META[selectedGroup.ledger].label}
                  {selectedGroup.optType ? ` · ${selectedGroup.optType === 'CE' ? 'Call' : 'Put'}` : ''}
                </div>
                <h2 className="mt-0.5 text-sm font-semibold text-[var(--qa-text-primary)] truncate">
                  {selectedGroup.contract}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedGroupKey(null)}
                aria-label="Close position details"
                className="p-1 rounded-md text-[var(--qa-text-secondary)] hover:text-[var(--qa-text-primary)] hover:bg-[var(--qa-surface-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg border border-[var(--qa-border)] bg-[var(--qa-bg-secondary)] p-3">
                  <div className="text-[10.5px] text-[var(--qa-text-secondary)]">Net Quantity</div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[var(--qa-text-primary)]">
                    {selectedGroup.totalQty.toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--qa-border)] bg-[var(--qa-bg-secondary)] p-3">
                  <div className="text-[10.5px] text-[var(--qa-text-secondary)]">Deployed Capital</div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[var(--qa-text-primary)]">
                    {formatCompactInr(selectedGroup.capitalDeployed)}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--qa-border)] bg-[var(--qa-bg-secondary)] p-3">
                  <div className="text-[10.5px] text-[var(--qa-text-secondary)]">Weighted Avg Entry</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--qa-text-primary)]">
                    {formatInr(selectedGroup.avgEntry)}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--qa-border)] bg-[var(--qa-bg-secondary)] p-3">
                  <div className="text-[10.5px] text-[var(--qa-text-secondary)]">LTP / Last Mark</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--qa-text-primary)]">
                    {selectedGroup.latestPrice != null ? formatInr(selectedGroup.latestPrice) : 'Unavailable'}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-[var(--qa-border)] bg-[var(--qa-bg-secondary)] p-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--qa-text-secondary)]">MTM / Last Known</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      selectedGroup.totalPnl == null
                        ? 'text-[var(--qa-warn)]'
                        : selectedGroup.totalPnl >= 0
                        ? 'text-[var(--qa-bull)]'
                        : 'text-[var(--qa-bear)]'
                    }`}
                  >
                    {selectedGroup.allLive && selectedGroup.totalPnl != null
                      ? formatSignedInr(selectedGroup.totalPnl)
                      : selectedGroup.totalPnl != null
                      ? `Last ${formatSignedInr(selectedGroup.totalPnl)}`
                      : 'Live MTM Unavailable'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--qa-text-secondary)]">Quote Freshness</span>
                  <span className="font-mono text-[11px] text-[var(--qa-text-body)]">{selectedGroup.freshnessSummary}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--qa-text-secondary)]">Ledger</span>
                  <span className="text-[11px] text-[var(--qa-text-body)]">{LEDGER_META[selectedGroup.ledger].hint}</span>
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--qa-text-secondary)] mb-2">
                  Underlying Fills ({selectedGroup.fills.length})
                </div>
                <div className="divide-y divide-[var(--qa-border)] rounded-lg border border-[var(--qa-border)] overflow-hidden">
                  {selectedGroup.fills.map((fill) => (
                    <div key={fill.id} className="p-3 bg-[var(--qa-surface)] text-xs space-y-1">
                      <div className="flex items-center justify-between font-mono tabular-nums">
                        <span className="font-semibold text-[var(--qa-text-primary)]">
                          {fill.quantity.toLocaleString('en-IN')} @ {formatInr(fill.entryPrice)}
                        </span>
                        <span className={fill.pnl != null && fill.pnl >= 0 ? 'text-[var(--qa-bull)]' : fill.pnl != null ? 'text-[var(--qa-bear)]' : 'text-[var(--qa-text-secondary)]'}>
                          {fill.pnl != null ? `${fill.mtmAvailable ? '' : 'Last '}${formatSignedInr(fill.pnl)}` : '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--qa-text-secondary)]">
                        <span className="truncate">{fill.sub}</span>
                        <span className="font-mono shrink-0">{fill.freshness}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-[var(--qa-border)] bg-[var(--qa-bg-secondary)] space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--qa-text-secondary)]">{actionHint(selectedGroup)}</span>
                <a href="#terminal" className="inline-flex items-center gap-1 font-semibold text-[var(--qa-brand)] hover:underline">
                  Open Terminal <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              </div>
              {selectedGroup.ledger !== 'broker' ? (
                <div className="rounded-lg border border-[var(--qa-border)] bg-[var(--qa-surface)] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--qa-text-primary)]">
                      {selectedGroup.ledger === 'algo' ? 'Square off legacy algo paper' : 'Square off paper position'}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--qa-text-secondary)]">PAPER ONLY</span>
                  </div>
                  <p className="text-[10.5px] text-[var(--qa-text-secondary)]">
                    {selectedGroup.ledger === 'algo'
                      ? 'Closes the full open legacy algo paper position at the latest recorded mark. No live order is sent.'
                      : 'Uses the current fresh broker quote. No live order is sent. Partial exits must use whole lots.'}
                  </p>
                  <div className="flex gap-2">
                    {selectedGroup.ledger !== 'algo' && (
                      <input aria-label="Exit quantity" inputMode="numeric" value={exitQuantity} onChange={(e) => setExitQuantity(e.target.value)} className="nd-input min-w-0 flex-1 rounded-md px-2 py-1.5 text-xs" />
                    )}
                    <button type="button" disabled={exitBusy} onClick={() => void executeExit()} className={`rounded-md bg-[var(--nd-danger)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer ${selectedGroup.ledger === 'algo' ? 'w-full' : ''}`}>
                      {exitBusy ? 'Squaring off…' : 'Confirm Square Off'}
                    </button>
                  </div>
                  {exitNotice && <div role="status" className={exitNotice.ok ? 'text-[var(--qa-bull)]' : 'text-[var(--qa-bear)]'}>{exitNotice.text}</div>}
                </div>
              ) : (
                <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-3 text-[11px] text-[var(--nd-muted)]">
                  Live Upstox broker exits are locked inside this app. Square off live exchange legs directly inside your Upstox app or web terminal.
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
