import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertCircle, CheckCircle2, RefreshCw, TrendingDown, TrendingUp, X } from 'lucide-react';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';
import { MANUAL_PAPER_ORDERS_EVENT, readManualPaperOrders, writeManualPaperOrders, type ManualPaperOrder } from '../engine/manualPaperOrders';
import type { OptionChainSnapshot, SymbolId } from '../types/trading';
import type { AlgoPosition, AlgoStatusResponse } from '../types/algo';

type OutcomeFilter = 'all' | 'wins' | 'losses' | 'open';
type LedgerSignal = { id: string; strategyId?: string; strategyName?: string; time?: number; timestamp?: number; source?: string; reason?: string; confirmationReason?: string; confirmationStatus?: string; ledgerStatus: string; ledgerSource: string };

export function SignalOutcomesView() {
  const [status, setStatus] = useState<AlgoStatusResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<OutcomeFilter>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [manualOrders, setManualOrders] = useState<ManualPaperOrder[]>([]);
  const [ledgerSignals, setLedgerSignals] = useState<LedgerSignal[]>([]);

  useEffect(() => {
    let active = true;
    const sync = () => { if (active) setManualOrders(readManualPaperOrders()); };
    sync();
    window.addEventListener(MANUAL_PAPER_ORDERS_EVENT, sync);
    window.addEventListener('storage', sync);
    const timer = window.setInterval(async () => {
      const current = readManualPaperOrders();
      if (!current.some((order) => order.status === 'open')) { sync(); return; }
      const groups = [...new Set(current.filter((order) => order.status === 'open').map((order) => `${order.symbol}|${order.expiryDate || 'auto'}`))];
      const chains = await Promise.all(groups.map(async (group) => {
        const [symbol, expiry] = group.split('|');
        try {
          const response = await fetch(`/api/upstox/options?symbol=${encodeURIComponent(symbol)}&expiry=${encodeURIComponent(expiry)}`, { cache: 'no-store' });
          if (!response.ok) return [group, null] as const;
          const result = await response.json() as { connected?: boolean; chain?: OptionChainSnapshot };
          return [group, result.connected && result.chain ? result.chain : null] as const;
        } catch { return [group, null] as const; }
      }));
      const chainMap = new Map(chains);
      const next = current.map((order) => {
        if (order.status !== 'open') return order;
        const chain = chainMap.get(`${order.symbol}|${order.expiryDate || 'auto'}`);
        const row = chain?.rows.find((item) => item.strike === order.strike);
        const leg = row?.[order.optionType === 'CE' ? 'ce' : 'pe'];
        if (chain?.source === 'upstox_live' && leg && leg.ltp > 0) {
          return { ...order, currentPrice: leg.ltp, currentSpot: chain.spotPrice, priceSource: 'upstox_live' as const, dataStatus: 'LIVE_BROKER' as const };
        }
        return { ...order, dataStatus: 'STALE' as const };
      });
      if (active) {
        setManualOrders(next);
        try { writeManualPaperOrders(next); } catch { /* Retain in-memory marks if browser storage is temporarily unavailable. */ }
      }
    }, 8000);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener(MANUAL_PAPER_ORDERS_EVENT, sync); window.removeEventListener('storage', sync); };
  }, []);

  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    const load = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setRefreshing(true);
      try {
        const response = await fetch('/api/algo/status', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error(`Algo service returned ${response.status}`);
        const data = (await response.json()) as AlgoStatusResponse;
        const ledgerResponse = await fetch('/api/algo/signals', { cache: 'no-store', signal: controller.signal });
        if (ledgerResponse.ok) {
          const ledger = await ledgerResponse.json() as { signals?: LedgerSignal[] };
          if (active) setLedgerSignals(ledger.signals ?? []);
        }
        if (active) { setStatus(data); setError(''); }
      } catch (err) {
        if (active && !controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load signal outcomes.');
      } finally {
        if (active && !controller.signal.aborted) { setLoading(false); setRefreshing(false); }
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => { active = false; window.clearInterval(timer); request?.abort(); };
  }, [refreshTick]);

  const positions = useMemo(() => [...(status?.positions ?? [])].sort((a, b) => (b.exitTime ?? b.entryTime) - (a.exitTime ?? a.entryTime)), [status]);
  const closed = positions.filter((position) => position.status === 'closed');
  const wins = closed.filter((position) => position.netPnlRs > 0).length;
  const losses = closed.filter((position) => position.netPnlRs < 0).length;
  const net = closed.reduce((sum, position) => sum + position.netPnlRs, 0);
  const visible = positions.filter((position) => {
    if (filter === 'open') return position.status === 'open';
    if (filter === 'wins') return position.status === 'closed' && position.netPnlRs > 0;
    if (filter === 'losses') return position.status === 'closed' && position.netPnlRs < 0;
    return true;
  });

  const outcome = (position: AlgoPosition) => position.status === 'open' ? 'Open' : position.netPnlRs > 0 ? 'Win' : position.netPnlRs < 0 ? 'Loss' : 'Flat';

  const closeManualOrder = (id: string) => {
    const next = readManualPaperOrders().map((order) => order.id === id && order.status === 'open'
      ? { ...order, status: 'closed' as const, exitPrice: order.currentPrice, exitTime: Date.now() }
      : order);
    writeManualPaperOrders(next);
    setManualOrders(next);
  };
  const openManualCount = manualOrders.filter((order) => order.status === 'open').length;
  const manualRealized = manualOrders.filter((order) => order.status === 'closed').reduce((sum, order) => sum + ((order.exitPrice ?? order.currentPrice) - order.entryPrice) * order.quantity, 0);

  return <main className="mx-auto w-full max-w-[1500px] space-y-5 px-4 py-5 lg:px-6">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E6E9EF] pb-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">Signal outcomes</h1>
        <p className="mt-1 text-sm text-[#667085]">Persistent strategy signals and paper trade lifecycle, with source labels.</p>
      </div>
      <div className="flex items-center gap-2 text-xs text-[#667085]">
        <span className={`rounded-md border px-2 py-1 font-semibold ${status?.config.mode === 'live' ? 'border-[#F6C8BF] bg-[#FEF2F0] text-[#C94126]' : 'border-[#BFECE0] bg-[#EBFCF7] text-[#008B68]'}`}>
          {status?.config.mode === 'live' ? 'LIVE' : 'PAPER'} {status?.config.armed ? '· AUTO ON' : '· AUTO OFF'}
        </span>
        <button type="button" onClick={() => setRefreshTick((tick) => tick + 1)} aria-label="Refresh signal outcomes" className="rounded p-1 hover:bg-[#F3F4F6]">
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
        <span>{status?.istLabel ?? (loading ? 'Loading…' : '—')}</span>
      </div>
    </header>

    {error && <div role="alert" className="flex items-center gap-2 rounded-lg border border-[#F6C8BF] bg-[#FEF2F0] px-4 py-3 text-xs text-[#C94126]"><AlertCircle className="h-4 w-4" />{error}</div>}
    {status?.backgroundExecution === false && <div role="status" className="flex items-start gap-2 rounded-lg border border-[#F6D98A] bg-[#FFF8E8] px-4 py-3 text-xs text-[#765800]"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>Hosted Vercel does not keep a durable paper-trade ledger or run an always-on scanner. For automatic paper entries, use the persistent local server and arm Paper Algo once; it scans through the market session and keeps this outcome history there.</span></div>}

    <section className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[#E6E9EF] bg-[#E6E9EF] md:grid-cols-4">
      {[
        { label: 'Closed trades', value: String(closed.length), sub: `${positions.filter((p) => p.status === 'open').length} open`, icon: CheckCircle2 },
        { label: 'Wins', value: String(wins), sub: `${closed.length ? (wins / closed.length * 100).toFixed(1) : '0.0'}% of closed`, icon: TrendingUp },
        { label: 'Losses', value: String(losses), sub: `${closed.length ? (losses / closed.length * 100).toFixed(1) : '0.0'}% of closed`, icon: TrendingDown },
        { label: 'Net realized', value: formatInr(net), sub: 'After recorded brokerage', icon: Activity },
      ].map(({ label, value, sub, icon: Icon }) => <div key={label} className="bg-white px-4 py-4">
        <div className="flex items-center justify-between text-xs text-[#667085]"><span>{label}</span><Icon className="h-4 w-4" /></div>
        <div className={`mt-2 font-mono text-xl font-semibold tabular-nums ${label === 'Net realized' ? net > 0 ? 'text-[#008B68]' : net < 0 ? 'text-[#C94126]' : 'text-[#1E2233]' : 'text-[#1E2233]'}`}>{value}</div>
        <div className="mt-1 text-[11px] text-[#8A93A2]">{sub}</div>
      </div>)}
    </section>

    <section className="overflow-hidden rounded-xl border border-[#E6E9EF] bg-white">
      <div className="border-b border-[#ECEDF0] px-4 py-3"><h2 className="text-sm font-semibold text-[#1E2233]">Persistent signal ledger</h2><p className="mt-0.5 text-[11px] text-[#667085]">SQLite signals are separate from browser-local manual simulations.</p></div>
      {ledgerSignals.length ? <div className="max-h-[360px] overflow-auto"><table className="w-full min-w-[760px] text-xs"><thead className="sticky top-0 bg-[#F8F9FB] text-left text-[#667085]"><tr><th className="px-4 py-2">Time</th><th className="px-4 py-2">Strategy</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Data</th><th className="px-4 py-2">Reason</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{ledgerSignals.map((signal) => <tr key={signal.id}><td className="whitespace-nowrap px-4 py-2.5 font-mono text-[#667085]">{formatIstDateTime(signal.time ?? signal.timestamp ?? 0)}</td><td className="px-4 py-2.5 font-semibold text-[#1E2233]">{signal.strategyName ?? signal.strategyId ?? 'Strategy'}<div className="mt-0.5 text-[10px] font-normal text-[#7C7E8C]">{signal.strategyId}</div></td><td className="px-4 py-2.5 text-[#344054]">{signal.ledgerStatus}</td><td className="px-4 py-2.5 text-[#667085]">{signal.ledgerSource}</td><td className="max-w-[420px] truncate px-4 py-2.5 text-[#667085]">{signal.confirmationReason ?? signal.reason ?? signal.id}</td></tr>)}</tbody></table></div> : <div className="px-4 py-6 text-xs text-[#7C7E8C]">No persistent signals recorded yet.</div>}
    </section>

    <section className="overflow-hidden rounded-xl border border-[#E6E9EF] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEDF0] px-4 py-3">
        <div><h2 className="text-sm font-semibold text-[#1E2233]">Trade ledger</h2><p className="mt-0.5 text-[11px] text-[#667085]">Outcome is marked only after a trade closes.</p></div>
        <div className="flex gap-1 rounded-lg bg-[#F3F4F6] p-1" role="group" aria-label="Filter trade outcomes">
          {(['all', 'wins', 'losses', 'open'] as const).map((option) => <button key={option} type="button" onClick={() => setFilter(option)} className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize ${filter === option ? 'bg-white text-[#1E2233] shadow-sm' : 'text-[#667085] hover:text-[#1E2233]'}`}>{option}</button>)}
        </div>
      </div>
      {visible.length ? <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-xs">
          <thead className="bg-[#F8F9FB] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5 font-medium">Entry time / contract</th><th className="px-3 py-2.5 font-medium">Setup</th><th className="px-3 py-2.5 font-medium">Side</th><th className="px-3 py-2.5 text-right font-medium">Spot entry → exit</th><th className="px-3 py-2.5 text-right font-medium">Option entry → exit</th><th className="px-3 py-2.5 text-right font-medium">Net P&amp;L</th><th className="px-4 py-2.5 text-right font-medium">Result</th></tr></thead>
          <tbody className="divide-y divide-[#F0F1F4]">
            {visible.map((position) => <tr key={position.id} className="hover:bg-[#FAFBFC]">
              <td className="px-4 py-3"><div className="font-medium text-[#1E2233]">{position.tradingSymbol}</div><div className="mt-0.5 text-[10px] text-[#7C8796]">{formatIstDateTime(position.entryTime)} · {position.mode.toUpperCase()}</div></td>
              <td className="px-3 py-3 text-[#344054]">{position.strategyName}<div className="mt-0.5 max-w-[260px] truncate text-[10px] text-[#7C8796]" title={position.signalReason}>{position.signalReason}</div></td>
              <td className="px-3 py-3 font-semibold text-[#344054]">{position.optionType}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-[#344054]">{formatPrice(position.entrySpot)} → {position.exitSpot ? formatPrice(position.exitSpot) : '—'}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-[#344054]">₹{position.entryOptionPrice.toFixed(2)} → {position.exitOptionPrice ? `₹${position.exitOptionPrice.toFixed(2)}` : '—'}</td>
              <td className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${position.netPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{position.status === 'open' ? `MTM ${formatInr(position.netPnlRs)}` : formatInr(position.netPnlRs)}<div className="mt-0.5 text-[10px] font-normal text-[#7C8796]">{position.rMultiple >= 0 ? '+' : ''}{position.rMultiple.toFixed(2)}R · {position.exitReason?.replaceAll('_', ' ') ?? 'running'}</div></td>
              <td className="px-4 py-3 text-right"><span className={`rounded-md px-2 py-1 text-[10px] font-semibold ${position.status === 'open' ? 'bg-[#F3F4F6] text-[#667085]' : position.netPnlRs > 0 ? 'bg-[#EBFCF7] text-[#008B68]' : position.netPnlRs < 0 ? 'bg-[#FEF2F0] text-[#C94126]' : 'bg-[#FFF8E8] text-[#8A6500]'}`}>{outcome(position)}</span></td>
            </tr>)}
          </tbody>
        </table>
      </div> : <div className="px-5 py-12 text-center"><div className="text-sm font-semibold text-[#344054]">{loading ? 'Loading trade history…' : 'No trades match this filter'}</div><p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#7C8796]">Arm Paper Algo on the persistent local server to record qualifying setups, simulated entries, exits, and their outcomes here.</p></div>}
    </section>

    <section className="overflow-hidden rounded-xl border border-[#D8E8FF] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAF0F8] bg-[#F8FBFF] px-4 py-3">
        <div><h2 className="text-sm font-semibold text-[#1E2233]">Option chain paper buys</h2><p className="mt-0.5 text-[11px] text-[#667085]">Saved in this browser only · {openManualCount} open · realized gross {formatInr(manualRealized)}</p></div>
        <span className="rounded-md border border-[#CFE0F6] bg-white px-2 py-1 text-[10px] font-semibold text-[#486581]">EXCLUDES FEES</span>
      </div>
      {manualOrders.length ? <div className="overflow-x-auto">
        <table className="w-full min-w-[920px] text-left text-xs">
          <thead className="bg-[#F8F9FB] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5 font-medium">Contract / entry</th><th className="px-3 py-2.5 text-right font-medium">Lots / qty</th><th className="px-3 py-2.5 text-right font-medium">Entry</th><th className="px-3 py-2.5 text-right font-medium">Mark</th><th className="px-3 py-2.5 text-right font-medium">Gross P&amp;L</th><th className="px-4 py-2.5 text-right font-medium">Action</th></tr></thead>
          <tbody className="divide-y divide-[#F0F1F4]">{manualOrders.map((order) => {
            const exitPrice = order.status === 'closed' ? order.exitPrice ?? order.currentPrice : order.currentPrice;
            const pnl = (exitPrice - order.entryPrice) * order.quantity;
            return <tr key={order.id} className="hover:bg-[#FAFBFC]">
              <td className="px-4 py-3"><div className="font-semibold text-[#1E2233]">{order.contractLabel}</div><div className="mt-0.5 text-[10px] text-[#7C8796]">{formatIstDateTime(Math.floor(order.entryTime / 1000))} · {order.expiryDate ?? 'expiry n/a'}</div></td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-[#344054]">{order.lots} lot · {order.quantity}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-[#344054]">₹{order.entryPrice.toFixed(2)}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-[#344054]">₹{exitPrice.toFixed(2)}<div className="mt-0.5 text-[10px] font-sans text-[#7C8796]">{order.status === 'closed' ? 'closed mark' : order.dataStatus === 'STALE' ? 'STALE · last mark' : order.dataStatus === 'LIVE_BROKER' ? 'Upstox live' : 'estimated simulation · separate'}</div></td>
              <td className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${pnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{order.status === 'open' ? 'MTM ' : ''}{formatInr(pnl)}</td>
              <td className="px-4 py-3 text-right">{order.status === 'open' ? <button type="button" disabled={order.dataStatus === 'STALE'} onClick={() => closeManualOrder(order.id)} title={order.dataStatus === 'STALE' ? 'Close is blocked until a fresh Upstox option quote is available.' : undefined} className="inline-flex items-center gap-1 rounded-md border border-[#D8DCE3] px-2.5 py-1.5 text-[10px] font-semibold text-[#344054] hover:border-[#C94126] hover:text-[#C94126] disabled:cursor-not-allowed disabled:opacity-40"><X className="h-3 w-3" />{order.dataStatus === 'STALE' ? 'Quote stale' : 'Close paper'}</button> : <span className="rounded-md bg-[#F3F4F6] px-2 py-1 text-[10px] font-semibold text-[#667085]">Closed</span>}</td>
            </tr>;
          })}</tbody>
        </table>
      </div> : <div className="px-5 py-9 text-center"><div className="text-sm font-semibold text-[#344054]">No option chain paper buys yet</div><p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#7C8796]">Use Buy Paper on a CE or PE row in the option chain. Positions placed in this browser appear here.</p></div>}
      <div className="border-t border-[#EAF0F8] px-4 py-2.5 text-[10px] leading-relaxed text-[#7C8796]">Broker-disconnected positions retain the last mark and are marked stale. They are kept separate from the persistent server PAPER ledger and do not contribute to its metrics.</div>
    </section>
  </main>;
}
