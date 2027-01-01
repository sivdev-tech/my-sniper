import { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { formatInr, formatIstDateTime } from '../engine/indicators';

interface PerformancePayload {
  source?: string;
  paper?: { trades?: number; open?: number; realizedPnlRs?: number; unrealizedPnlRs?: number; netPnlRs?: number; winRatePct?: number | null; losses?: number; profitFactor?: number | null; expectancyRs?: number | null; maxDrawdownRs?: number | null; averageDurationSeconds?: number | null };
  breakdown?: { strategy?: Array<{ name: string; trades: number; netPnlRs: number; wins: number }>; optionType?: Array<{ name: string; trades: number; netPnlRs: number; wins: number }> };
  research?: { trades?: number; note?: string };
  observation?: { signals?: number; note?: string };
  ledgerRows?: Array<Record<string, unknown>>;
}

const money = (value: unknown) => value == null || !Number.isFinite(Number(value)) ? '—' : formatInr(Number(value));
const numberValue = (value: unknown, suffix = '') => value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value).toFixed(2)}${suffix}`;

export function PerformanceView() {
  const [payload, setPayload] = useState<PerformancePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/algo/execution/performance', { cache: 'no-store' });
      const data = await response.json().catch(() => ({})) as PerformancePayload & { error?: string };
      if (!response.ok) throw new Error(data.error === 'Unknown API route.' ? 'Performance service is waiting for the approved worker reload.' : data.error ?? `Performance returned ${response.status}`);
      setPayload(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Performance is unavailable.');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 5000); return () => window.clearInterval(timer); }, [load]);
  const paper = payload?.paper;
  const cards = [
    ['Paper net P&L', money(paper?.netPnlRs), Number(paper?.netPnlRs ?? 0) >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'],
    ['Realized', money(paper?.realizedPnlRs), 'text-[#1E2233]'],
    ['Open MTM', money(paper?.unrealizedPnlRs), 'text-[#1E2233]'],
    ['Win rate', numberValue(paper?.winRatePct, '%'), 'text-[#1E2233]'],
  ] as const;
  return <main className="mx-auto w-full max-w-[1500px] min-w-0 space-y-5 overflow-x-hidden px-4 py-5 lg:px-6">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E6E9EF] pb-4">
      <div><div className="flex items-center gap-2"><BarChart3 className="h-5 w-5 text-[#00A67D]" /><h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">Performance</h1></div><p className="mt-1 text-sm text-[#667085]">Ledger-only paper performance. Research and observation never change these totals.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-[#D8DCE3] bg-white px-3 py-2 text-xs font-semibold text-[#344054] disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />Refresh</button>
    </header>
    {error && <div role="alert" className="rounded-lg border border-[#F6C8BF] bg-[#FEF2F0] px-4 py-3 text-xs text-[#C94126]">{error}</div>}
    <section className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[#E6E9EF] bg-[#E6E9EF] sm:grid-cols-2 lg:grid-cols-4">{cards.map(([label, value, tone]) => <article key={label} className="bg-white px-4 py-4"><div className="text-[11px] font-semibold text-[#667085]">{label}</div><div className={`mt-1 font-mono text-xl font-bold tabular-nums ${tone}`}>{value}</div></article>)}</section>
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <article className="rounded-xl border border-[#D8E8FF] bg-[#F8FBFF] p-4"><h2 className="text-sm font-semibold text-[#1E2233]">Paper execution</h2><p className="mt-2 text-2xl font-mono font-bold tabular-nums text-[#1E2233]">{paper?.trades ?? 0} closed</p><p className="mt-1 text-xs text-[#667085]">{paper?.open ?? 0} open position{paper?.open === 1 ? '' : 's'} · source {payload?.source ?? 'unavailable'}</p></article>
      <article className="rounded-xl border border-[#E6E9EF] bg-white p-4"><h2 className="text-sm font-semibold text-[#1E2233]">Historical research</h2><p className="mt-2 text-2xl font-mono font-bold tabular-nums text-[#1E2233]">{payload?.research?.trades ?? 0} trades</p><p className="mt-1 text-xs text-[#667085]">{payload?.research?.note ?? 'Kept separate from paper accounting.'}</p></article>
      <article className="rounded-xl border border-[#E6E9EF] bg-white p-4"><h2 className="text-sm font-semibold text-[#1E2233]">Observation</h2><p className="mt-2 text-2xl font-mono font-bold tabular-nums text-[#1E2233]">{payload?.observation?.signals ?? 0} signals</p><p className="mt-1 text-xs text-[#667085]">{payload?.observation?.note ?? 'No financial P&L is implied.'}</p></article>
    </section>
    <section className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[#E6E9EF] bg-[#E6E9EF] md:grid-cols-4">
      {[['Profit factor', numberValue(paper?.profitFactor)], ['Expectancy', money(paper?.expectancyRs)], ['Max drawdown', money(paper?.maxDrawdownRs)], ['Avg duration', paper?.averageDurationSeconds == null ? '—' : `${Math.round(paper.averageDurationSeconds / 60)} min`]].map(([label, value]) => <div key={label} className="bg-white px-4 py-3"><div className="text-[11px] font-semibold text-[#667085]">{label}</div><div className="mt-1 font-mono text-sm font-bold tabular-nums text-[#1E2233]">{value}</div></div>)}
    </section>
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {([['Strategy', payload?.breakdown?.strategy], ['CE / PE', payload?.breakdown?.optionType]] as const).map(([title, rows]) => <article key={title} className="overflow-hidden rounded-xl border border-[#E6E9EF] bg-white"><div className="border-b border-[#EEF0F3] px-4 py-3"><h2 className="text-sm font-semibold text-[#1E2233]">{title} result</h2></div>{rows?.length ? <div className="divide-y divide-[#F0F1F4]">{rows.map((row) => <div key={row.name} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"><span className="font-semibold text-[#344054]">{row.name}</span><span className="font-mono tabular-nums text-[#667085]">{row.trades} trades · {row.wins} wins · <span className={row.netPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}>{money(row.netPnlRs)}</span></span></div>)}</div> : <div className="px-4 py-4 text-xs text-[#7C8796]">No closed execution records yet.</div>}</article>)}
    </section>
    <section className="overflow-hidden rounded-xl border border-[#E6E9EF] bg-white"><div className="border-b border-[#EEF0F3] px-4 py-3"><h2 className="text-sm font-semibold text-[#1E2233]">Execution ledger</h2><p className="mt-0.5 text-[11px] text-[#667085]">One authoritative SQLite row per paper position. Research signals are excluded.</p></div>{payload?.ledgerRows?.length ? <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left text-xs"><thead className="bg-[#F8F9FB] text-[11px] text-[#667085]"><tr><th className="px-4 py-2.5">Contract</th><th className="px-3 py-2.5">Entry</th><th className="px-3 py-2.5">Exit</th><th className="px-3 py-2.5 text-right">Qty</th><th className="px-3 py-2.5 text-right">Net P&amp;L</th><th className="px-4 py-2.5 text-right">State</th></tr></thead><tbody className="divide-y divide-[#F0F1F4]">{payload.ledgerRows.map((row, index) => <tr key={String(row.positionId ?? index)}><td className="px-4 py-3 font-semibold text-[#1E2233]">{String(row.tradingSymbol ?? 'Contract unavailable')}<div className="mt-0.5 text-[10px] font-normal text-[#7C8796]">{String(row.strategyName ?? row.strategyId ?? row.mode ?? 'PAPER')} · {row.entryTime ? formatIstDateTime(Number(row.entryTime)) : 'time unavailable'}</div></td><td className="px-3 py-3 font-mono tabular-nums">{money(row.entryPrice ?? row.entryOptionPrice)}</td><td className="px-3 py-3 font-mono tabular-nums">{row.exitOptionPrice == null ? '—' : money(row.exitOptionPrice)}</td><td className="px-3 py-3 text-right font-mono tabular-nums">{String(row.quantity ?? 0)}</td><td className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${Number(row.netPnlRs ?? 0) >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>{money(row.netPnlRs)}</td><td className="px-4 py-3 text-right"><span className="rounded-full bg-[#F3F4F6] px-2 py-1 text-[10px] font-semibold text-[#667085]">{String(row.status ?? 'unknown')}</span></td></tr>)}</tbody></table></div> : <div className="px-5 py-12 text-center text-xs text-[#7C8796]">{loading ? 'Loading ledger…' : 'No durable paper executions recorded yet.'}</div>}</section>
  </main>;
}
