import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertCircle, BriefcaseBusiness, RefreshCw } from 'lucide-react';
import { formatInr, formatIstDateTime } from '../engine/indicators';
import { applyManualPaperTicks, MANUAL_PAPER_ORDERS_EVENT, readManualPaperOrders, resolveManualPaperOrderKeys, type ManualPaperOrder } from '../engine/manualPaperOrders';
import type { UpstoxPositionRecord } from '../types/trading';
import type { AlgoPosition, AlgoStatusResponse } from '../types/algo';
import type { UpstoxMarketTick } from '../utils/upstoxFeed';

export function BrokerPositionsView() {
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
      const [brokerResponse, algoResponse, canonicalResponse] = await Promise.all([
        fetch('/api/upstox/positions', { cache: 'no-store' }),
        fetch('/api/algo/status', { cache: 'no-store' }),
        fetch('/api/algo/execution/positions', { cache: 'no-store' }),
      ]);
      const brokerData = await brokerResponse.json().catch(() => ({})) as { connected?: boolean; positions?: UpstoxPositionRecord[]; error?: string };
      const algoData = await algoResponse.json().catch(() => ({})) as AlgoStatusResponse;
      const canonicalData = await canonicalResponse.json().catch(() => ({})) as { positions?: Array<Record<string, unknown>> };
      if (!brokerResponse.ok) throw new Error(brokerData.error ?? `Positions returned ${brokerResponse.status}`);
      setConnected(brokerData.connected === true);
      setBrokerPositions(Array.isArray(brokerData.positions) ? brokerData.positions.filter((position) => Number(position.quantity) !== 0) : []);
      setAlgoPositions(Array.isArray(algoData.positions) ? algoData.positions : []);
      setCanonicalPositions(Array.isArray(canonicalData.positions) ? canonicalData.positions : []);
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
    const timer = window.setInterval(() => void load(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(MANUAL_PAPER_ORDERS_EVENT, syncPaper);
      window.removeEventListener('storage', syncPaper);
    };
  }, [load]);

  const paperTickKeys = useMemo(
    () => [...new Set(paperOrders.filter((order) => order.status === 'open' && order.instrumentKey).map((order) => order.instrumentKey as string))],
    [paperOrders]
  );

  useEffect(() => {
    if (!paperTickKeys.length) return;
    let active = true;
    let backendFeedState: 'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable' = 'connecting';
    let pollTimer: number | null = null;
    const stream = new EventSource(`/api/market-feed/stream?mode=full&keys=${encodeURIComponent(paperTickKeys.join(','))}`);
    stream.onopen = () => { if (active) setPaperFeedState('connecting'); };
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
      } catch { /* Keep the last verified mark if a stream packet is malformed. */ }
    };
    stream.onerror = () => { if (active) { backendFeedState = 'reconnecting'; setPaperFeedState('reconnecting'); } };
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
          setPaperFeedState('polling');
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

  const openAlgo = useMemo(() => algoPositions.filter((position) => position.status === 'open'), [algoPositions]);
  const openPaper = paperOrders.filter((order) => order.status === 'open');
  const paperMtm = openPaper.reduce((sum, order) => sum + (order.dataStatus === 'LIVE_BROKER' ? (order.currentPrice - order.entryPrice) * order.quantity : 0), 0);
  const brokerMtm = brokerPositions.reduce((sum, position) => sum + position.pnl, 0);
  const algoMtm = openAlgo.reduce((sum, position) => sum + position.netPnlRs, 0);
  const totalOpenPnl = brokerMtm + algoMtm + paperMtm;
  const paperAwaitingTicks = openPaper.filter((order) => order.dataStatus !== 'LIVE_BROKER').length;

  return (
    <main className="mx-auto min-w-0 w-full max-w-[1500px] space-y-5 overflow-x-hidden px-4 py-5 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E6E9EF] pb-4">
        <div><div className="flex items-center gap-2"><BriefcaseBusiness className="h-5 w-5 text-[#00A67D]" /><h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">Positions</h1></div><p className="mt-1 text-sm text-[#667085]">Current open exposure only. Closed trades and order history are shown under Orders.</p></div>
        <div className="flex items-center gap-2 text-[11px] text-[#667085]"><span className={`rounded-full px-2.5 py-1 font-semibold ${connected === true ? 'bg-[#EBFCF7] text-[#007457]' : connected === false ? 'bg-[#FFF8E8] text-[#8A6500]' : 'bg-[#F3F4F6] text-[#667085]'}`}>{loading ? 'Refreshing…' : connected ? 'Upstox connected' : 'Upstox unavailable'}</span><button type="button" onClick={() => void load()} disabled={loading} className="rounded-md border border-[#D8DCE3] p-2 hover:bg-white disabled:opacity-50" aria-label="Refresh positions"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /></button><span className="hidden sm:inline">{updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}` : 'Waiting for data'}</span></div>
      </header>
      {error && <div role="alert" className="flex items-center gap-2 rounded-lg border border-[#F6C8BF] bg-[#FEF2F0] px-4 py-3 text-xs text-[#C94126]"><AlertCircle className="h-4 w-4" />{error}</div>}
      <section className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[#E6E9EF] bg-[#E6E9EF] sm:grid-cols-2 lg:grid-cols-4">
        <div className="bg-[#F7FCFA] px-4 py-3">
          <div className="text-[11px] font-semibold text-[#007457]">Total open P&amp;L</div>
          <div className={`mt-1 font-mono text-xl font-bold tabular-nums ${totalOpenPnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{formatInr(totalOpenPnl)}</div>
          <div className="mt-0.5 text-[10px] text-[#667085]">Unrealized · live marks only</div>
        </div>
        {[['Broker open', brokerPositions.length, brokerMtm], ['Algo paper open', openAlgo.length, algoMtm], ['Chain paper open', openPaper.length, paperMtm]].map(([label, count, pnl]) => <div key={String(label)} className="bg-white px-4 py-3"><div className="text-[11px] text-[#667085]">{label}</div><div className="mt-1 flex items-end justify-between gap-2"><strong className="text-xl tabular-nums text-[#1E2233]">{count}</strong><span className={`font-mono text-xs font-semibold tabular-nums ${Number(pnl) >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{formatInr(Number(pnl))}</span></div></div>)}
      </section>
      {paperAwaitingTicks > 0 && <p className="-mt-3 text-[10px] text-[#946200]">{paperAwaitingTicks} open paper position{paperAwaitingTicks === 1 ? '' : 's'} waiting for a fresh broker tick; excluded from the total.</p>}

      <section className="overflow-hidden rounded-xl border border-[#E6E9EF] bg-white"><div className="border-b border-[#EEF0F3] px-4 py-3"><div className="flex items-center gap-2"><Activity className="h-4 w-4 text-[#00A67D]" /><h2 className="text-sm font-semibold text-[#1E2233]">Upstox positions</h2></div><p className="mt-0.5 text-[11px] text-[#667085]">Current broker quantity, average price, last price and broker P&amp;L.</p></div>{brokerPositions.length ? <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-xs"><thead className="bg-[#F8F9FB] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5 font-medium">Contract</th><th className="px-3 py-2.5 text-right font-medium">Qty</th><th className="px-3 py-2.5 text-right font-medium">Avg</th><th className="px-3 py-2.5 text-right font-medium">Last</th><th className="px-4 py-2.5 text-right font-medium">P&amp;L</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{brokerPositions.map((position) => <tr key={`${position.instrumentToken}-${position.product}`}><td className="px-4 py-3 font-semibold text-[#1E2233]">{position.tradingSymbol || 'Contract unavailable'}<div className="mt-0.5 text-[10px] text-[#7C8796]">{position.product} · {position.instrumentToken || 'instrument unavailable'}</div></td><td className="px-3 py-3 text-right font-mono tabular-nums">{position.quantity}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(position.averagePrice)}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(position.lastPrice)}</td><td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${position.pnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{formatInr(position.pnl)}</td></tr>)}</tbody></table></div> : <div className="px-5 py-10 text-center text-xs text-[#7C8796]">{connected === false ? 'Broker positions unavailable.' : 'No open Upstox positions.'}</div>}</section>

      <section className="overflow-hidden rounded-xl border border-[#D8E8FF] bg-white"><div className="border-b border-[#EAF0F8] bg-[#F8FBFF] px-4 py-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold text-[#1E2233]">Open paper positions</h2><p className="mt-0.5 text-[11px] text-[#667085]">The backend shares one broker quote cache. Fresh ticks mark live P&amp;L; older verified broker quotes remain visible as stale marks.</p></div><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${paperFeedState === 'live' ? 'bg-[#EBFCF7] text-[#007457]' : paperFeedState === 'polling' ? 'bg-[#FFF8E8] text-[#946200]' : 'bg-[#F3F4F6] text-[#667085]'}`}>{paperFeedState === 'live' ? 'Tick live' : paperFeedState === 'polling' ? 'REST live' : paperFeedState === 'reconnecting' ? 'Reconnecting' : 'Tick unavailable'}</span></div></div>{openAlgo.length || openPaper.length ? <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left text-xs"><thead className="bg-[#FBFCFE] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5 font-medium">Source / contract</th><th className="px-3 py-2.5 text-right font-medium">Qty</th><th className="px-3 py-2.5 text-right font-medium">Entry</th><th className="px-3 py-2.5 text-right font-medium">Current</th><th className="px-3 py-2.5 text-right font-medium">P&amp;L</th><th className="px-4 py-2.5 text-right font-medium">Last tick</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{openAlgo.map((position) => <tr key={`algo-${position.id}`}><td className="px-4 py-3"><div className="font-semibold text-[#1E2233]">{position.tradingSymbol}</div><div className="mt-0.5 text-[10px] text-[#7C8796]">Algo paper · {position.strategyName} · {formatIstDateTime(Math.floor(position.entryTime / 1000))}</div></td><td className="px-3 py-3 text-right font-mono tabular-nums">{position.quantity}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(position.entryOptionPrice)}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(position.currentOptionPrice)}</td><td className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${position.netPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{formatInr(position.netPnlRs)}</td><td className="px-4 py-3 text-right text-[10px] text-[#667085]">worker mark</td></tr>)}{openPaper.map((order) => { const hasMark = order.dataStatus === 'LIVE_BROKER' || order.dataStatus === 'STALE'; const fresh = order.dataStatus === 'LIVE_BROKER'; const pnl = hasMark ? (order.currentPrice - order.entryPrice) * order.quantity : null; const age = order.lastTickAt ? Math.max(0, Math.round((Date.now() - order.lastTickAt) / 1000)) : null; return <tr key={`chain-${order.id}`}><td className="px-4 py-3"><div className="font-semibold text-[#1E2233]">{order.contractLabel}</div><div className="mt-0.5 text-[10px] text-[#7C8796]">Chain paper · {formatIstDateTime(Math.floor(order.entryTime / 1000))}</div></td><td className="px-3 py-3 text-right font-mono tabular-nums">{order.quantity}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(order.entryPrice)}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{hasMark ? formatInr(order.currentPrice) : '—'}</td><td className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${pnl == null ? 'text-[#667085]' : pnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{pnl == null ? 'Unavailable' : formatInr(pnl)}</td><td className={`px-4 py-3 text-right text-[10px] ${fresh ? 'text-[#667085]' : 'text-[#946200]'}`}>{hasMark ? `${fresh ? 'live' : `stale${age !== null ? ` · ${age}s` : ''}`} · ${order.lastTickAt ? new Date(order.lastTickAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : 'broker quote'}` : 'Awaiting quote'}</td></tr>;})}</tbody></table></div> : <div className="px-5 py-10 text-center text-xs text-[#7C8796]">No open paper positions.</div>}<div className="border-t border-[#EAF0F8] px-4 py-2.5 text-[10px] text-[#7C8796]">Closed paper and Algo records are not positions. Open <a href="#orders" className="font-semibold text-[#008B68] hover:underline">Orders</a> to review order history.</div></section>
      <section className="overflow-hidden rounded-xl border border-[#D8E8FF] bg-white"><div className="border-b border-[#EAF0F8] bg-[#F8FBFF] px-4 py-3"><h2 className="text-sm font-semibold text-[#1E2233]">Unified paper positions</h2><p className="mt-0.5 text-[11px] text-[#667085]">Authoritative positions from durable fills. A missing mark is shown as unavailable, never zero.</p></div>{canonicalPositions.length ? <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-[#FBFCFE] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5">Contract</th><th className="px-3 py-2.5 text-right">Qty</th><th className="px-3 py-2.5 text-right">Entry</th><th className="px-3 py-2.5 text-right">Current</th><th className="px-4 py-2.5 text-right">State</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{canonicalPositions.map((position, index) => <tr key={String(position.positionId ?? index)}><td className="px-4 py-3 font-semibold text-[#1E2233]">{String(position.tradingSymbol ?? 'Contract unavailable')}<div className="mt-0.5 text-[10px] font-normal text-[#7C8796]">{String(position.mode ?? 'PAPER')} · {String(position.priceBasis ?? 'price basis unavailable')}</div></td><td className="px-3 py-3 text-right font-mono tabular-nums">{String(position.quantity ?? 0)}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{formatInr(Number(position.entryPrice ?? 0))}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{position.currentPrice == null ? '—' : formatInr(Number(position.currentPrice))}</td><td className="px-4 py-3 text-right"><span className="rounded-full bg-[#EBFCF7] px-2 py-1 text-[10px] font-semibold text-[#007457]">{String(position.state ?? position.status ?? 'UNKNOWN')}</span></td></tr>)}</tbody></table></div> : <div className="px-5 py-10 text-center text-xs text-[#7C8796]">No durable paper positions recorded yet.</div>}</section>
    </main>
  );
}
