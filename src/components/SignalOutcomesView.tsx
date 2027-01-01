import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';
import type { UpstoxOrderRecord } from '../types/trading';
import type { AlgoStatusResponse } from '../types/algo';

type SignalRevision = { revision: number; recordedAt: string; detectedAt: number; status: string; entryPrice: number | null; stopLoss: number | null; targetPrice: number | null; changedFields: string[] };
type LedgerSignal = { id: string; symbol?: string; optionType?: string; strike?: number; expiry?: string; instrumentKey?: string; direction?: 'long' | 'short'; strategyId?: string; strategyName?: string; time?: number; timestamp?: number; source?: string; reason?: string; confirmationReason?: string; confirmationStatus?: string; ledgerStatus: string; ledgerSource: string; updatedAt?: string; entryPrice?: number | null; stopLoss?: number | null; targetPrice?: number | null; outcome?: { status?: string; points?: number | null; optionPoints?: number | null; optionPnlRs?: number | null; pointBasis?: string; exitPrice?: number | null; exitAt?: number | null; source?: string; reason?: string }; revisions?: SignalRevision[] };

type BrokerRealizedTrade = { symbol: string; quantity: number; entryPrice: number; exitPrice: number; points: number; grossPnl: number; entryTime: string; exitTime: string };
const brokerOrderIsComplete = (order: UpstoxOrderRecord) => /complete|filled|executed/i.test(order.status);
const brokerOrderTime = (order: UpstoxOrderRecord) => order.exchangeTimestamp || order.orderTimestamp;

/** Pair only completed BUY/SELL fills from the broker order history. Never uses a live mark as a fill. */
export function pairBrokerFills(orders: UpstoxOrderRecord[]): BrokerRealizedTrade[] {
  const queues = new Map<string, Array<{ quantity: number; price: number; time: string }>>();
  const result: BrokerRealizedTrade[] = [];
  const completed = orders
    .filter((order) => brokerOrderIsComplete(order) && Number(order.averagePrice) > 0)
    .sort((a, b) => Date.parse(brokerOrderTime(a)) - Date.parse(brokerOrderTime(b)));
  for (const order of completed) {
    const symbol = order.tradingSymbol || order.orderId;
    const quantity = Math.max(0, Number(order.filledQuantity || order.quantity || 0));
    const price = Number(order.averagePrice);
    if (!quantity || !Number.isFinite(price)) continue;
    if (order.transactionType.toUpperCase() === 'BUY') {
      queues.set(symbol, [...(queues.get(symbol) ?? []), { quantity, price, time: brokerOrderTime(order) }]);
      continue;
    }
    if (order.transactionType.toUpperCase() !== 'SELL') continue;
    let remaining = quantity;
    const queue = queues.get(symbol) ?? [];
    while (remaining > 0 && queue.length) {
      const entry = queue[0];
      const matched = Math.min(remaining, entry.quantity);
      const points = Number((price - entry.price).toFixed(2));
      result.push({ symbol, quantity: matched, entryPrice: entry.price, exitPrice: price, points, grossPnl: Number((points * matched).toFixed(2)), entryTime: entry.time, exitTime: brokerOrderTime(order) });
      remaining -= matched;
      entry.quantity -= matched;
      if (entry.quantity <= 0) queue.shift();
    }
    queues.set(symbol, queue);
  }
  return result;
}

export function SignalOutcomesView() {
  const [status, setStatus] = useState<AlgoStatusResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [ledgerSignals, setLedgerSignals] = useState<LedgerSignal[]>([]);

  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    const load = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setRefreshing(true);
      try {
        const [response, ledgerResponse] = await Promise.all([
          fetch('/api/algo/status', { cache: 'no-store', signal: controller.signal }),
          fetch('/api/algo/signals', { cache: 'no-store', signal: controller.signal }),
        ]);
        if (!response.ok) throw new Error(`Algo service returned ${response.status}`);
        const data = (await response.json()) as AlgoStatusResponse;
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

  const signalWins = ledgerSignals.filter((signal) => signal.outcome?.status === 'WIN').length;
  const signalLosses = ledgerSignals.filter((signal) => signal.outcome?.status === 'LOSS').length;
  const signalTracking = ledgerSignals.filter((signal) => !signal.outcome || ['OPEN', 'TRACKING'].includes(signal.outcome.status ?? 'TRACKING')).length;
  const signalPoints = ledgerSignals.reduce((sum, signal) => sum + Number(signal.outcome?.optionPoints ?? signal.outcome?.points ?? 0), 0);
  const formatLevel = (value: number | null | undefined) => value == null ? '—' : formatPrice(value);
  const signalOutcomeLabel = (signal: LedgerSignal) => {
    const status = signal.outcome?.status ?? 'TRACKING';
    const points = signal.outcome?.optionPoints ?? signal.outcome?.points;
    const basis = signal.outcome?.optionPoints != null ? 'option pts' : 'spot pts';
    if (status === 'WIN') return `Win · +${formatLevel(points)} ${basis}`;
    if (status === 'LOSS') return `Loss · ${formatLevel(points)} ${basis}`;
    if (status === 'BREAKEVEN') return 'Breakeven · 0 pts';
    if (status === 'OPEN') return 'Open · tracking';
    if (status === 'AMBIGUOUS') return 'Ambiguous · review';
    return 'Tracking · no exit yet';
  };
  const signalOutcomeTone = (signal: LedgerSignal) => {
    const status = signal.outcome?.status;
    return status === 'WIN' ? 'bg-[#EBFCF7] text-[#007457]' : status === 'LOSS' ? 'bg-[#FEF2F0] text-[#B42318]' : status === 'BREAKEVEN' ? 'bg-[#FFF8E8] text-[#8A6500]' : status === 'AMBIGUOUS' ? 'bg-[#F3F4F6] text-[#475467]' : 'bg-[#F8F9FB] text-[#667085]';
  };

  return <main className="mx-auto w-full max-w-[1500px] space-y-5 px-4 py-5 lg:px-6">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E6E9EF] pb-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">Signals</h1>
        <p className="mt-1 text-sm text-[#667085]">One source of truth for generated levels, revisions and observed outcomes.</p>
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
        { label: 'Signals', value: String(ledgerSignals.length), sub: 'Persisted records' },
        { label: 'Wins', value: String(signalWins), sub: `${ledgerSignals.length ? (signalWins / ledgerSignals.length * 100).toFixed(1) : '0.0'}% of all signals` },
        { label: 'Losses', value: String(signalLosses), sub: `${signalTracking} still tracking` },
        { label: 'Observed points', value: `${signalPoints >= 0 ? '+' : ''}${formatPrice(signalPoints)}`, sub: 'Recorded spot / option points' },
      ].map(({ label, value, sub }) => <div key={label} className="bg-white px-4 py-4">
        <div className="text-xs text-[#667085]">{label}</div>
        <div className={`mt-2 font-mono text-xl font-semibold tabular-nums ${label === 'Observed points' ? signalPoints > 0 ? 'text-[#008B68]' : signalPoints < 0 ? 'text-[#C94126]' : 'text-[#1E2233]' : 'text-[#1E2233]'}`}>{value}</div>
        <div className="mt-1 text-[11px] text-[#8A93A2]">{sub}</div>
      </div>)}
    </section>

    <section className="overflow-hidden rounded-xl border border-[#DCE7E4] bg-white shadow-[0_12px_30px_-24px_rgba(15,118,110,0.4)]">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#ECEDF0] bg-[#F7FCFA] px-4 py-4">
        <div><p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#008B68]">One source of truth</p><h2 className="mt-1 text-base font-semibold text-[#1E2233]">Option buyer signal board</h2><p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-[#667085]">Every generated alert keeps its original levels, later revisions, and observed result. Spot trigger levels guide the setup; option-premium profit appears only when the exact CE/PE contract and premium prices are persisted.</p></div>
        <div className="rounded-lg border border-[#CFE9E0] bg-white px-3 py-2 text-right text-[10px] text-[#667085]"><span className="font-semibold text-[#344054]">How to read it</span><br />BUY CE/PE → spot trigger → premium result</div>
      </div>
      {ledgerSignals.length ? <>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="border-b border-[#E6E9EF] bg-[#FBFCFD] text-[10px] font-semibold uppercase tracking-[0.08em] text-[#667085]"><tr><th className="px-4 py-3">Record / time</th><th className="px-3 py-3">Action / contract</th><th className="px-3 py-3">Spot plan</th><th className="px-3 py-3">Premium result</th><th className="px-3 py-3">Outcome</th><th className="px-4 py-3 text-right">Record details</th></tr></thead>
            <tbody className="divide-y divide-[#EEF0F3]">
              {ledgerSignals.map((signal, index) => {
                const revisions = signal.revisions ?? [];
                const hasExactContract = signal.strike != null && Boolean(signal.expiry) && Boolean(signal.optionType);
                const contractLabel = hasExactContract ? `${signal.symbol ?? 'Index'} ${signal.strike} ${signal.optionType} · ${signal.expiry}` : 'Strike / expiry unavailable';
                const optionPoints = signal.outcome?.optionPoints;
                const optionPnl = signal.outcome?.optionPnlRs;
                return <tr key={signal.id} className="align-top transition-colors hover:bg-[#FCFEFD]">
                  <td className="w-[150px] px-4 py-3"><div className="font-mono text-[10px] font-semibold text-[#008B68]">#{String(index + 1).padStart(2, '0')}</div><div className="mt-1 font-medium text-[#344054]">{formatIstDateTime(signal.time ?? signal.timestamp ?? 0)}</div><div className="mt-1 text-[10px] text-[#7C8796]">{signal.strategyName ?? signal.strategyId ?? 'Strategy'} · {signal.ledgerSource}</div></td>
                  <td className="w-[210px] px-3 py-3"><div className="font-semibold text-[#1E2233]">{signal.optionType ? `BUY ${signal.optionType}` : 'Directional signal'} <span className="font-normal text-[#667085]">· {signal.symbol ?? 'Index'}</span></div><div className="mt-1 text-[10px] text-[#667085]">{contractLabel}</div><div className={`mt-2 inline-flex rounded-full px-2 py-1 text-[10px] font-semibold ${hasExactContract ? 'bg-[#EBFCF7] text-[#007457]' : 'bg-[#FFF8E8] text-[#8A6500]'}`}>{hasExactContract ? 'Contract ready' : 'Select contract'}</div></td>
                  <td className="w-[255px] px-3 py-3"><div className="grid grid-cols-3 gap-1 text-[10px]"><div className="rounded border border-[#DCE7E4] bg-[#F7FCFA] px-2 py-1.5"><div className="text-[#667085]">Entry</div><div className="mt-1 font-mono font-semibold tabular-nums text-[#1E2233]">{formatLevel(signal.entryPrice)}</div></div><div className="rounded border border-[#F2C8C1] bg-[#FEF8F7] px-2 py-1.5"><div className="text-[#667085]">SL</div><div className="mt-1 font-mono font-semibold tabular-nums text-[#B42318]">{formatLevel(signal.stopLoss)}</div></div><div className="rounded border border-[#CFE0F6] bg-[#F8FBFF] px-2 py-1.5"><div className="text-[#667085]">Target</div><div className="mt-1 font-mono font-semibold tabular-nums text-[#1D4ED8]">{formatLevel(signal.targetPrice)}</div></div></div><div className="mt-2 text-[10px] text-[#667085]">Risk {signal.entryPrice != null && signal.stopLoss != null ? `${Math.abs(signal.entryPrice - signal.stopLoss).toFixed(2)} pts` : '—'} · Reward {signal.entryPrice != null && signal.targetPrice != null ? `${Math.abs(signal.targetPrice - signal.entryPrice).toFixed(2)} pts` : '—'}</div></td>
                  <td className="w-[175px] px-3 py-3"><div className="font-mono font-semibold tabular-nums text-[#1E2233]">{optionPoints != null ? `${optionPoints >= 0 ? '+' : ''}${optionPoints.toFixed(2)} pts` : 'Not measured'}</div>{optionPnl != null && <div className={`mt-1 font-mono text-[11px] font-semibold tabular-nums ${optionPnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{formatInr(optionPnl)}</div>}<div className="mt-1 text-[10px] text-[#7C8796]">{optionPoints != null ? 'Option premium' : 'Needs option entry + exit'}</div></td>
                  <td className="w-[150px] px-3 py-3"><span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-semibold ${signalOutcomeTone(signal)}`}>{signalOutcomeLabel(signal)}</span><div className="mt-2 text-[10px] text-[#667085]">Spot exit {formatLevel(signal.outcome?.exitPrice)}</div><div className="mt-1 text-[10px] text-[#7C8796]">{signal.outcome?.source === 'PAPER_POSITION' ? 'Paper position' : signal.outcome?.source === 'HISTORICAL_CANDLES' ? 'Observed candles' : 'Awaiting exit'}</div></td>
                  <td className="w-[130px] px-4 py-3 text-right"><details className="text-left"><summary className="cursor-pointer list-none rounded-md border border-[#D8DCE3] px-2 py-1.5 text-center text-[10px] font-semibold text-[#344054] hover:border-[#008B68] hover:text-[#008B68]">{revisions.length} revision{revisions.length === 1 ? '' : 's'} <span aria-hidden>⌄</span></summary><div className="mt-2 w-[290px] rounded-lg border border-[#EAECF0] bg-[#FAFBFC] p-2.5 text-[10px] text-[#667085]"><p className="leading-relaxed text-[#344054]">{signal.confirmationReason ?? signal.reason ?? 'No explanation persisted.'}</p>{revisions.length > 0 && <div className="mt-2 space-y-2 border-l-2 border-[#D7E5E1] pl-2">{revisions.map((revision) => <div key={`${signal.id}:${revision.revision}`}><b className="text-[#344054]">Revision {revision.revision}</b><div className="mt-0.5">{formatIstDateTime(revision.detectedAt)} · {revision.changedFields.join(', ')}</div><div className="mt-0.5 font-mono tabular-nums">{formatLevel(revision.entryPrice)} · {formatLevel(revision.stopLoss)} · {formatLevel(revision.targetPrice)}</div></div>)}</div>}</div></details></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-[#EEF0F3] md:hidden">
          {ledgerSignals.map((signal, index) => {
            const revisions = signal.revisions ?? [];
            const hasExactContract = signal.strike != null && Boolean(signal.expiry) && Boolean(signal.optionType);
            const contractLabel = hasExactContract ? `${signal.symbol ?? 'Index'} ${signal.strike} ${signal.optionType} · ${signal.expiry}` : 'Strike / expiry unavailable';
            const optionPoints = signal.outcome?.optionPoints;
            const optionPnl = signal.outcome?.optionPnlRs;
            return <article key={signal.id} className="p-3">
              <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="flex items-center gap-2"><span className="font-mono text-[10px] font-semibold text-[#008B68]">#{String(index + 1).padStart(2, '0')}</span><h3 className="truncate text-sm font-semibold text-[#1E2233]">{signal.optionType ? `BUY ${signal.optionType}` : 'Directional signal'} · {signal.symbol ?? 'Index'}</h3></div><div className="mt-1 text-[10px] text-[#667085]">{formatIstDateTime(signal.time ?? signal.timestamp ?? 0)} · {signal.strategyName ?? signal.strategyId ?? 'Strategy'}</div></div><span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold ${signalOutcomeTone(signal)}`}>{signalOutcomeLabel(signal)}</span></div>
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[#DCE7E4] bg-[#F7FCFA] px-2.5 py-2"><div><div className="text-[10px] font-semibold text-[#008B68]">Option contract</div><div className="mt-0.5 text-[11px] text-[#344054]">{contractLabel}</div></div><span className={`rounded-full px-2 py-1 text-[9px] font-semibold ${hasExactContract ? 'bg-[#EBFCF7] text-[#007457]' : 'bg-[#FFF8E8] text-[#8A6500]'}`}>{hasExactContract ? 'Ready' : 'Select'}</span></div>
              <div className="mt-2 grid grid-cols-3 gap-1.5"><div className="rounded border border-[#DCE7E4] bg-[#F7FCFA] px-2 py-1.5"><div className="text-[9px] text-[#667085]">Spot entry</div><div className="mt-1 font-mono text-xs font-semibold tabular-nums">{formatLevel(signal.entryPrice)}</div></div><div className="rounded border border-[#F2C8C1] bg-[#FEF8F7] px-2 py-1.5"><div className="text-[9px] text-[#667085]">Spot SL</div><div className="mt-1 font-mono text-xs font-semibold tabular-nums text-[#B42318]">{formatLevel(signal.stopLoss)}</div></div><div className="rounded border border-[#CFE0F6] bg-[#F8FBFF] px-2 py-1.5"><div className="text-[9px] text-[#667085]">Spot target</div><div className="mt-1 font-mono text-xs font-semibold tabular-nums text-[#1D4ED8]">{formatLevel(signal.targetPrice)}</div></div></div>
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[#D8E8FF] bg-[#F8FBFF] px-2.5 py-2"><div><div className="text-[9px] font-semibold uppercase tracking-[0.08em] text-[#486581]">Premium result</div><div className="mt-0.5 font-mono text-xs font-semibold tabular-nums">{optionPoints != null ? `${optionPoints >= 0 ? '+' : ''}${optionPoints.toFixed(2)} pts` : 'Not measured'}</div></div>{optionPnl != null ? <span className={`font-mono text-xs font-semibold ${optionPnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{formatInr(optionPnl)}</span> : <span className="text-[9px] text-[#7C8796]">Needs option prices</span>}</div>
              <details className="mt-2"><summary className="cursor-pointer text-[10px] font-semibold text-[#667085]">View record details · {revisions.length} revision{revisions.length === 1 ? '' : 's'}</summary><div className="mt-2 rounded-lg border border-[#EAECF0] bg-[#FAFBFC] p-2.5 text-[10px] text-[#667085]"><p className="leading-relaxed text-[#344054]">{signal.confirmationReason ?? signal.reason ?? 'No explanation persisted.'}</p><p className="mt-1">{signal.ledgerSource} · Spot exit {formatLevel(signal.outcome?.exitPrice)}</p>{revisions.length > 0 && <div className="mt-2 space-y-2 border-l-2 border-[#D7E5E1] pl-2">{revisions.map((revision) => <div key={`${signal.id}:${revision.revision}`}><b className="text-[#344054]">Revision {revision.revision}</b><div className="mt-0.5">{formatIstDateTime(revision.detectedAt)} · {revision.changedFields.join(', ')}</div><div className="mt-0.5 font-mono tabular-nums">Entry {formatLevel(revision.entryPrice)} · SL {formatLevel(revision.stopLoss)} · Target {formatLevel(revision.targetPrice)}</div></div>)}</div>}</div></details>
            </article>;
          })}
        </div>
      </> : <div className="px-4 py-10 text-center text-xs text-[#7C7E8C]">No persistent signals recorded yet.</div>}
    </section>

  </main>;
}
