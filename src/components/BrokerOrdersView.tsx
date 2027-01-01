import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock3, FileText, RefreshCw, Search } from 'lucide-react';
import { formatInr, formatIstDateTime } from '../engine/indicators';
import { applyManualPaperTicks, MANUAL_PAPER_ORDERS_EVENT, readManualPaperOrders, resolveManualPaperOrderKeys, type ManualPaperOrder } from '../engine/manualPaperOrders';
import type { AlgoPosition, AlgoStatusResponse } from '../types/algo';
import type { UpstoxOrderRecord } from '../types/trading';
import type { UpstoxMarketTick } from '../utils/upstoxFeed';

type OrderFilter = 'all' | 'active' | 'complete';

const isComplete = (status: string) => /complete|filled|executed/i.test(status);
const isActive = (status: string) => /open|pending|trigger|put|validation/i.test(status) && !isComplete(status);

function statusClass(status: string) {
  if (isComplete(status)) return 'bg-[#EBFCF7] text-[#007457]';
  if (isActive(status)) return 'bg-[#FFF8E8] text-[#8A6500]';
  return 'bg-[#FEF2F0] text-[#B42318]';
}

function timeLabel(order: UpstoxOrderRecord) {
  const value = Date.parse(order.exchangeTimestamp || order.orderTimestamp);
  return Number.isFinite(value) ? formatIstDateTime(Math.floor(value / 1000)) : 'Time unavailable';
}

export function BrokerOrdersView() {
  const [orders, setOrders] = useState<UpstoxOrderRecord[]>([]);
  const [algoPositions, setAlgoPositions] = useState<AlgoPosition[]>([]);
  const [paperOrders, setPaperOrders] = useState<ManualPaperOrder[]>([]);
  const [canonicalOrders, setCanonicalOrders] = useState<Array<Record<string, unknown>>>([]);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [paperFeedState, setPaperFeedState] = useState<'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable'>('idle');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [response, algoResponse, canonicalResponse] = await Promise.all([
        fetch('/api/upstox/orders', { cache: 'no-store' }),
        fetch('/api/algo/status', { cache: 'no-store' }),
        fetch('/api/algo/execution/orders', { cache: 'no-store' }),
      ]);
      const data = await response.json().catch(() => ({})) as { connected?: boolean; orders?: UpstoxOrderRecord[]; error?: string };
      const algoData = await algoResponse.json().catch(() => ({})) as AlgoStatusResponse;
      const canonicalData = await canonicalResponse.json().catch(() => ({})) as { orders?: Array<Record<string, unknown>> };
      if (!response.ok) throw new Error(data.error ?? `Order book returned ${response.status}`);
      setConnected(data.connected === true);
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      setAlgoPositions(Array.isArray(algoData.positions) ? algoData.positions : []);
      setCanonicalOrders(Array.isArray(canonicalData.orders) ? canonicalData.orders : []);
      setLastUpdated(Date.now());
    } catch (cause) {
      setConnected(false);
      setError(cause instanceof Error ? cause.message : 'Could not load the order book.');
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

  const paperTickKeys = useMemo(() => [...new Set(paperOrders.filter((order) => order.status === 'open' && order.instrumentKey).map((order) => order.instrumentKey as string))], [paperOrders]);

  useEffect(() => {
    if (!paperTickKeys.length) {
      setPaperFeedState('unavailable');
      return;
    }
    let active = true;
    let backendFeedState: 'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable' = 'connecting';
    let pollTimer: number | null = null;
    const stream = new EventSource(`/api/market-feed/stream?mode=full&keys=${encodeURIComponent(paperTickKeys.join(','))}`);
    setPaperFeedState('connecting');
    stream.onopen = () => { if (active) setPaperFeedState('live'); };
    const applyTicks = (ticks: UpstoxMarketTick[]) => {
      if (!active || !ticks.length) return;
      setPaperOrders((current) => applyManualPaperTicks(current, ticks));
    };
    stream.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { type?: string; state?: typeof backendFeedState; ticks?: UpstoxMarketTick[]; cached?: UpstoxMarketTick[] };
        if (payload.type === 'status' && payload.state) {
          backendFeedState = payload.state;
          setPaperFeedState(payload.state === 'live' ? 'live' : payload.state === 'reconnecting' ? 'reconnecting' : 'connecting');
        }
        if (payload.cached) applyTicks(payload.cached);
        if (payload.ticks) applyTicks(payload.ticks);
      } catch { /* Keep the last verified paper mark if a stream packet is malformed. */ }
    };
    stream.onerror = () => { if (active) setPaperFeedState('reconnecting'); };
    const pollFallback = async () => {
      const currentFeedState = String(backendFeedState);
      if (!active || currentFeedState === 'live' || currentFeedState === 'polling') return;
      try {
        const response = await fetch(`/api/market-feed/quotes?keys=${encodeURIComponent(paperTickKeys.join(','))}`, { cache: 'no-store' });
        const payload = await response.json() as { ticks?: UpstoxMarketTick[]; feed?: { state?: typeof backendFeedState } };
        if (payload.feed?.state) {
          backendFeedState = payload.feed.state;
          setPaperFeedState(payload.feed.state === 'live' ? 'live' : payload.feed.state === 'polling' ? 'polling' : payload.feed.state === 'reconnecting' ? 'reconnecting' : 'unavailable');
        }
        if (response.ok && payload.ticks?.length) {
          setPaperFeedState('reconnecting');
          applyTicks(payload.ticks);
        }
      } catch {
        if (active) setPaperFeedState('unavailable');
      }
    };
    void pollFallback();
    pollTimer = window.setInterval(() => void pollFallback(), 2_500);
    return () => { active = false; if (pollTimer !== null) window.clearInterval(pollTimer); stream.close(); };
  }, [paperTickKeys]);

  const counts = useMemo(() => ({
    all: orders.length,
    active: orders.filter((order) => isActive(order.status)).length,
    complete: orders.filter((order) => isComplete(order.status)).length,
  }), [orders]);

  const visibleOrders = useMemo(() => orders
    .filter((order) => filter === 'all' || (filter === 'active' ? isActive(order.status) : isComplete(order.status)))
    .filter((order) => {
      const text = `${order.tradingSymbol} ${order.orderId} ${order.transactionType} ${order.status}`.toLowerCase();
      return text.includes(query.toLowerCase().trim());
    })
    .sort((a, b) => Date.parse(b.orderTimestamp) - Date.parse(a.orderTimestamp)), [filter, orders, query]);

  const openPaperCount = paperOrders.filter((order) => order.status === 'open').length;
  const closedPaperCount = paperOrders.filter((order) => order.status === 'closed').length;
  const paperRealized = paperOrders.filter((order) => order.status === 'closed').reduce((sum, order) => sum + ((order.exitPrice ?? order.currentPrice) - order.entryPrice) * order.quantity, 0);
  const closedAlgo = useMemo(
    () => algoPositions.filter((position) => position.status === 'closed').sort((a, b) => b.entryTime - a.entryTime),
    [algoPositions]
  );

  return (
    <main className="mx-auto min-w-0 w-full max-w-[1500px] space-y-5 overflow-x-hidden px-4 py-5 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E6E9EF] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-[#00A67D]" />
            <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">Orders</h1>
          </div>
          <p className="mt-1 text-sm text-[#667085]">Order requests, fills and paper order history. Current exposure is shown under Positions.</p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[#667085]">
          <span className={`rounded-full px-2.5 py-1 font-semibold ${connected === true ? 'bg-[#EBFCF7] text-[#007457]' : connected === false ? 'bg-[#FFF8E8] text-[#8A6500]' : 'bg-[#F3F4F6] text-[#667085]'}`}>
            {loading ? 'Connecting…' : connected ? 'Upstox connected' : 'Upstox unavailable'}
          </span>
          <button type="button" onClick={() => void load()} disabled={loading} className="rounded-md border border-[#D8DCE3] p-2 hover:bg-white disabled:opacity-50" aria-label="Refresh orders">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <span className="hidden sm:inline">{lastUpdated ? `Updated ${new Date(lastUpdated).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}` : 'Waiting for data'}</span>
        </div>
      </header>

      {error && <div role="alert" className="flex items-center gap-2 rounded-lg border border-[#F6C8BF] bg-[#FEF2F0] px-4 py-3 text-xs text-[#C94126]"><AlertCircle className="h-4 w-4" />{error}</div>}

      <section className="grid grid-cols-3 overflow-hidden rounded-xl border border-[#E6E9EF] bg-[#E6E9EF]">
        {([['all', 'All orders', counts.all], ['active', 'Active', counts.active], ['complete', 'Complete', counts.complete]] as const).map(([id, label, count]) => (
          <button key={id} type="button" onClick={() => setFilter(id)} className={`bg-white px-3 py-3 text-left transition-colors ${filter === id ? 'ring-2 ring-inset ring-[#00B386]' : 'hover:bg-[#FAFBFC]'}`}>
            <div className="text-[11px] text-[#667085]">{label}</div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-[#1E2233]">{count}</div>
          </button>
        ))}
      </section>

      <section className="overflow-hidden rounded-xl border-2 border-[#BFECE0] bg-white shadow-[0_8px_24px_-20px_rgba(0,163,125,.7)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCEFE9] bg-[#F7FCFA] px-4 py-3">
          <div><h2 className="text-sm font-semibold text-[#1E2233]">Option-chain paper order history</h2><p className="mt-0.5 text-[11px] text-[#667085]">Manual paper order lifecycle. These records are not Upstox broker orders.</p></div>
          <div className="flex items-center gap-2 text-[10px] font-semibold"><span className="rounded-full bg-[#EBFCF7] px-2 py-1 text-[#007457]">{openPaperCount} open</span><span className="rounded-full bg-[#F3F4F6] px-2 py-1 text-[#667085]">{closedPaperCount} closed</span><span className="rounded-full bg-[#F3F4F6] px-2 py-1 text-[#667085]">Realized {formatInr(paperRealized)}</span><span className={`rounded-full px-2 py-1 ${paperFeedState === 'live' || paperFeedState === 'polling' ? 'bg-[#EBFCF7] text-[#007457]' : 'bg-[#FFF8E8] text-[#8A6500]'}`}>{paperFeedState === 'live' ? 'LIVE TICK' : paperFeedState === 'polling' ? 'REST LIVE' : paperFeedState === 'connecting' ? 'Connecting tick…' : 'Tick unavailable'}</span></div>
        </div>
        {paperOrders.length ? <div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left text-xs"><thead className="bg-[#FBFCFE] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5 font-medium">Contract / entry</th><th className="px-3 py-2.5 text-right font-medium">Lots / qty</th><th className="px-3 py-2.5 text-right font-medium">Entry fill</th><th className="px-3 py-2.5 text-right font-medium">Current tick</th><th className="px-3 py-2.5 text-right font-medium">Gross P&amp;L</th><th className="px-4 py-2.5 text-right font-medium">State</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{paperOrders.map((order) => { const hasMark = order.status === 'closed' || order.dataStatus === 'LIVE_BROKER'; const mark = hasMark ? (order.status === 'closed' ? order.exitPrice ?? order.currentPrice : order.currentPrice) : null; const pnl = mark == null ? null : (mark - order.entryPrice) * order.quantity; return <tr key={order.id} className="hover:bg-[#FAFBFC]"><td className="px-4 py-3"><div className="font-semibold text-[#1E2233]">{order.contractLabel}</div><div className="mt-0.5 text-[10px] text-[#7C8796]">{formatIstDateTime(Math.floor(order.entryTime / 1000))} · {order.expiryDate ?? 'expiry unavailable'}</div></td><td className="px-3 py-3 text-right font-mono tabular-nums">{order.lots} lot · {order.quantity}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(order.entryPrice)}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{mark == null ? '—' : formatInr(mark)}<div className="mt-0.5 text-[10px] text-[#7C8796]">{order.status === 'closed' ? 'exit fill' : order.dataStatus === 'LIVE_BROKER' ? `live tick${order.lastTickAt ? ` · ${new Date(order.lastTickAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}` : ''}` : order.dataStatus === 'STALE' ? 'no fresh tick' : 'awaiting tick'}</div></td><td className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${pnl == null ? 'text-[#667085]' : pnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{pnl == null ? 'Unavailable' : `${order.status === 'open' ? 'MTM ' : ''}${formatInr(pnl)}`}</td><td className="px-4 py-3 text-right"><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${order.status === 'open' ? 'bg-[#EBFCF7] text-[#007457]' : 'bg-[#F3F4F6] text-[#667085]'}`}>{order.status === 'open' ? 'Open paper' : 'Closed'}</span></td></tr>;})}</tbody></table></div> : <div className="px-5 py-10 text-center text-xs text-[#7C8796]">No option-chain paper buys found in this browser.</div>}
        <div className="border-t border-[#EAF0F8] px-4 py-2.5 text-[10px] text-[#7C8796]">Same browser ledger as Signals → Option chain paper buys. Refresh if the trade was entered in another browser profile or private window.</div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[#E6E9EF] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF0F3] px-4 py-3">
          <div><h2 className="text-sm font-semibold text-[#1E2233]">Upstox order history</h2><p className="mt-0.5 text-[11px] text-[#667085]">Every broker status appears here. Completed rows use the actual average fill, never the requested price.</p></div>
          <label className="flex h-8 min-w-[210px] items-center gap-2 rounded-lg border border-[#D8DCE3] px-2.5 text-[#8791A1] focus-within:border-[#00B386]">
            <Search className="h-3.5 w-3.5" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search symbol or status" className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[#A2A9B5]" />
          </label>
        </div>
        {visibleOrders.length ? <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left text-xs"><thead className="bg-[#F8F9FB] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5 font-medium">Contract / time</th><th className="px-3 py-2.5 font-medium">Side</th><th className="px-3 py-2.5 text-right font-medium">Qty</th><th className="px-3 py-2.5 text-right font-medium">Fill</th><th className="px-3 py-2.5 text-right font-medium">Requested</th><th className="px-4 py-2.5 text-right font-medium">Status</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{visibleOrders.map((order) => <tr key={order.orderId} className="hover:bg-[#FAFBFC]"><td className="px-4 py-3"><div className="font-semibold text-[#1E2233]">{order.tradingSymbol || 'Contract unavailable'}</div><div className="mt-0.5 text-[10px] text-[#7C8796]">{timeLabel(order)} · {order.orderId || 'Order ID unavailable'}</div></td><td className={`px-3 py-3 font-semibold ${order.transactionType === 'BUY' ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{order.transactionType || '—'}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-[#344054]">{order.filledQuantity || order.quantity || 0}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-[#344054]">{isComplete(order.status) && Number(order.averagePrice) > 0 ? formatInr(Number(order.averagePrice)) : '—'}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-[#667085]">{order.orderType === 'MARKET' || order.price <= 0 ? 'Market' : formatInr(order.price)}</td><td className="px-4 py-3 text-right"><span className={`rounded-full px-2 py-1 text-[10px] font-semibold capitalize ${statusClass(order.status)}`}>{order.status.toLowerCase().replace(/_/g, ' ')}</span></td></tr>)}</tbody></table></div> : <div className="px-5 py-12 text-center"><Clock3 className="mx-auto h-5 w-5 text-[#98A2B3]" /><p className="mt-3 text-sm font-semibold text-[#344054]">{connected === false ? 'Broker order book unavailable' : query ? 'No matching orders' : 'No broker orders for this session'}</p><p className="mt-1 text-xs text-[#7C8796]">Only actual Upstox records appear here.</p></div>}
      </section>

      <section className="overflow-hidden rounded-xl border border-[#D8E8FF] bg-white">
        <div className="border-b border-[#EAF0F8] bg-[#F8FBFF] px-4 py-3"><h2 className="text-sm font-semibold text-[#1E2233]">Unified paper orders</h2><p className="mt-0.5 text-[11px] text-[#667085]">New manual and automated paper entries are committed by the SQLite execution coordinator.</p></div>
        {canonicalOrders.length ? <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-xs"><thead className="bg-[#FBFCFE] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5">Contract / source</th><th className="px-3 py-2.5">Mode</th><th className="px-3 py-2.5 text-right">Qty</th><th className="px-3 py-2.5 text-right">Fill</th><th className="px-4 py-2.5 text-right">State</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{canonicalOrders.map((order, index) => <tr key={String(order.orderId ?? index)}><td className="px-4 py-3 font-semibold text-[#1E2233]">{String(order.tradingSymbol ?? 'Contract unavailable')}<div className="mt-0.5 text-[10px] font-normal text-[#7C8796]">{String(order.source ?? 'UNKNOWN')} · {String(order.orderId ?? 'ID unavailable')}</div></td><td className="px-3 py-3 text-[#344054]">{String(order.mode ?? 'UNKNOWN')}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{String(order.quantity ?? 0)}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(Number(order.fillPrice ?? 0))}</td><td className="px-4 py-3 text-right"><span className="rounded-full bg-[#EBFCF7] px-2 py-1 text-[10px] font-semibold text-[#007457]">{String(order.state ?? 'UNKNOWN')}</span></td></tr>)}</tbody></table></div> : <div className="px-5 py-10 text-center text-xs text-[#7C8796]">No durable paper orders recorded yet.</div>}
      </section>

      <section className="overflow-hidden rounded-xl border border-[#E6E9EF] bg-white">
        <div className="border-b border-[#EEF0F3] px-4 py-3">
          <h2 className="text-sm font-semibold text-[#1E2233]">Completed Algo paper orders</h2>
          <p className="mt-0.5 text-[11px] text-[#667085]">Closed Algo executions belong to order history, not current Positions.</p>
        </div>
        {closedAlgo.length ? <div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left text-xs"><thead className="bg-[#F8F9FB] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5 font-medium">Contract / entry</th><th className="px-3 py-2.5 font-medium">Strategy</th><th className="px-3 py-2.5 text-right font-medium">Entry fill</th><th className="px-3 py-2.5 text-right font-medium">Exit fill</th><th className="px-3 py-2.5 text-right font-medium">Net P&amp;L</th><th className="px-4 py-2.5 text-right font-medium">Status</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{closedAlgo.map((position) => <tr key={`closed-algo-${position.id}`} className="hover:bg-[#FAFBFC]"><td className="px-4 py-3"><div className="font-semibold text-[#1E2233]">{position.tradingSymbol || 'Contract unavailable'}</div><div className="mt-0.5 text-[10px] text-[#7C8796]">{formatIstDateTime(Math.floor(position.entryTime / 1000))} · {position.optionType}</div></td><td className="px-3 py-3 text-[#344054]">{position.strategyName}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(position.entryOptionPrice)}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{position.exitOptionPrice == null ? '—' : formatInr(position.exitOptionPrice)}</td><td className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${position.netPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{formatInr(position.netPnlRs)}</td><td className="px-4 py-3 text-right"><span className="rounded-full bg-[#F3F4F6] px-2 py-1 text-[10px] font-semibold text-[#667085]">Completed</span></td></tr>)}</tbody></table></div> : <div className="px-5 py-10 text-center text-xs text-[#7C8796]">No completed Algo paper orders.</div>}
      </section>

    </main>
  );
}
