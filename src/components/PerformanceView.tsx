import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { formatInr, formatIstDateTime } from '../engine/indicators';
import type { AlgoPosition, AlgoStatusResponse } from '../types/algo';

interface PerformancePayload {
  source?: string;
  paper?: {
    trades?: number;
    open?: number;
    realizedPnlRs?: number;
    unrealizedPnlRs?: number;
    netPnlRs?: number;
    winRatePct?: number | null;
    losses?: number;
    profitFactor?: number | null;
    expectancyRs?: number | null;
    maxDrawdownRs?: number | null;
    averageDurationSeconds?: number | null;
  };
  breakdown?: {
    strategy?: Array<{ name: string; trades: number; netPnlRs: number; wins: number }>;
    optionType?: Array<{ name: string; trades: number; netPnlRs: number; wins: number }>;
  };
  research?: { trades?: number; note?: string };
  observation?: { signals?: number; note?: string };
  ledgerRows?: Array<Record<string, unknown>>;
}

const money = (value: unknown) => (value == null || !Number.isFinite(Number(value)) ? '—' : formatInr(Number(value)));
const num = (value: unknown, suffix = '') => (value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value).toFixed(2)}${suffix}`);

function EquityCurveSvg({ points, label }: { points: Array<{ label: string; value: number }>; label: string }) {
  if (points.length < 2) {
    return (
      <div className="grid h-44 place-items-center rounded-md border border-dashed border-[var(--nd-border)] text-xs text-[var(--nd-muted)]">
        At least 2 closed trades are needed to plot the {label} equity curve.
      </div>
    );
  }
  const values = points.map((p) => p.value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = Math.max(1, max - min);
  const coords = points.map((p, i) => ({
    x: 24 + (i / (points.length - 1)) * 592,
    y: 146 - ((p.value - min) / span) * 116,
    value: p.value,
    label: p.label,
  }));
  const zeroY = 146 - ((0 - min) / span) * 116;
  const path = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const finalVal = points[points.length - 1].value;
  const stroke = finalVal >= 0 ? 'var(--nd-accent)' : 'var(--nd-danger)';

  return (
    <svg viewBox="0 0 640 168" className="h-44 w-full" role="img" aria-label={`${label} cumulative P&L curve`}>
      <line x1="24" x2="616" y1={zeroY} y2={zeroY} stroke="var(--nd-border-strong)" strokeDasharray="3 4" />
      <path d={path} fill="none" stroke={stroke} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
      {coords.map((c) => (
        <circle key={`${c.label}-${c.x}`} cx={c.x} cy={c.y} r="3" fill={stroke}>
          <title>{`${c.label}: ${formatInr(c.value)}`}</title>
        </circle>
      ))}
      <text x="24" y="18" fontSize="10" fill="var(--nd-muted)" fontFamily="var(--font-mono)">{formatInr(max)}</text>
      <text x="24" y="160" fontSize="10" fill="var(--nd-muted)" fontFamily="var(--font-mono)">{formatInr(min)}</text>
    </svg>
  );
}

export function PerformanceView() {
  const [payload, setPayload] = useState<PerformancePayload | null>(null);
  const [algoPositions, setAlgoPositions] = useState<AlgoPosition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [perfRes, algoRes] = await Promise.all([
        fetch('/api/algo/execution/performance', { cache: 'no-store' }),
        fetch('/api/algo/status', { cache: 'no-store' }),
      ]);
      const data = await perfRes.json().catch(() => ({})) as PerformancePayload & { error?: string };
      const algoData = await algoRes.json().catch(() => ({})) as AlgoStatusResponse;
      if (!perfRes.ok) {
        throw new Error(data.error === 'Unknown API route.' ? 'Performance service is waiting for worker reload.' : data.error ?? `Performance returned ${perfRes.status}`);
      }
      setPayload(data);
      if (algoRes.ok) setAlgoPositions(Array.isArray(algoData.positions) ? algoData.positions : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Performance is unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(timer);
  }, [load]);

  const paper = payload?.paper;
  const legacyClosed = useMemo(
    () => algoPositions.filter((p) => p.status === 'closed').sort((a, b) => a.entryTime - b.entryTime),
    [algoPositions],
  );
  const legacyNetPnl = useMemo(() => legacyClosed.reduce((s, p) => s + Number(p.netPnlRs || 0), 0), [legacyClosed]);
  const legacyWins = useMemo(() => legacyClosed.filter((p) => p.netPnlRs > 0).length, [legacyClosed]);
  const legacyCurve = useMemo(() => {
    let running = 0;
    const pts = [{ label: 'Start', value: 0 }];
    for (const p of legacyClosed) {
      running += Number(p.netPnlRs || 0);
      pts.push({ label: p.tradingSymbol, value: Number(running.toFixed(2)) });
    }
    return pts;
  }, [legacyClosed]);

  const canonicalCurve = useMemo(() => {
    const rows = [...(payload?.ledgerRows ?? [])].filter((r) => String(r.status ?? '').toLowerCase() === 'closed');
    if (!rows.length) return [];
    let running = 0;
    const pts = [{ label: 'Start', value: 0 }];
    for (const r of rows) {
      running += Number(r.netPnlRs ?? 0);
      pts.push({ label: String(r.tradingSymbol ?? 'Trade'), value: Number(running.toFixed(2)) });
    }
    return pts;
  }, [payload]);

  const dailySummary = useMemo(() => {
    const map = new Map<string, { trades: number; wins: number; net: number }>();
    for (const p of legacyClosed) {
      const ms = p.entryTime > 1e12 ? p.entryTime : p.entryTime * 1000;
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms));
      const cur = map.get(date) ?? { trades: 0, wins: 0, net: 0 };
      cur.trades += 1;
      if (p.netPnlRs > 0) cur.wins += 1;
      cur.net += Number(p.netPnlRs || 0);
      map.set(date, cur);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [legacyClosed]);

  return (
    <main className="mx-auto w-full max-w-[1520px] min-w-0 space-y-4 overflow-x-hidden px-4 py-4 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-[var(--nd-accent)]" />
            <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">Performance</h1>
          </div>
          <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
            Canonical SQLite paper execution, legacy Algo history, historical research, and forward observation are never merged.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="nd-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-[var(--nd-danger)]/30 bg-[var(--nd-danger)]/5 px-3.5 py-2.5 text-xs text-[var(--nd-danger)]">
          {error}
        </div>
      )}

      {/* Four Strictly Separated Buckets */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <article className="nd-panel p-4">
          <div className="text-[11px] font-medium text-[var(--nd-muted)]">1. Canonical SQLite Paper</div>
          <div className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${Number(paper?.netPnlRs ?? 0) >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
            {money(paper?.netPnlRs)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--nd-muted)] tabular-nums">
            {paper?.trades ?? 0} closed · {paper?.open ?? 0} open · source {payload?.source ?? 'unavailable'}
          </div>
        </article>
        <article className="nd-panel p-4">
          <div className="text-[11px] font-medium text-[var(--nd-muted)]">2. Legacy Algo History</div>
          <div className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${legacyNetPnl >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
            {legacyClosed.length ? formatInr(legacyNetPnl) : '—'}
          </div>
          <div className="mt-1 text-[11px] text-[var(--nd-muted)] tabular-nums">
            {legacyClosed.length} closed ({legacyWins}W) · preserved separately from SQLite coordinator
          </div>
        </article>
        <article className="nd-panel p-4">
          <div className="text-[11px] font-medium text-[var(--nd-muted)]">3. Historical Research</div>
          <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-[var(--nd-ink)]">
            {payload?.research?.trades ?? 0} <span className="text-xs font-normal text-[var(--nd-muted)]">trades</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--nd-muted)]">
            {payload?.research?.note ?? 'Replay results never alter paper P&L.'}
          </div>
        </article>
        <article className="nd-panel p-4">
          <div className="text-[11px] font-medium text-[var(--nd-muted)]">4. Forward Observation</div>
          <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-[var(--nd-ink)]">
            {payload?.observation?.signals ?? 0} <span className="text-xs font-normal text-[var(--nd-muted)]">signals</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--nd-muted)]">
            {payload?.observation?.note ?? 'Observation-only tracking; no financial P&L.'}
          </div>
        </article>
      </section>

      {/* Canonical SQLite Metrics */}
      <section className="grid grid-cols-2 md:grid-cols-6 gap-px overflow-hidden rounded-lg border border-[var(--nd-border)] bg-[var(--nd-border)]">
        {[
          ['Realized (SQLite)', money(paper?.realizedPnlRs)],
          ['Open MTM (SQLite)', money(paper?.unrealizedPnlRs)],
          ['Win Rate', num(paper?.winRatePct, '%')],
          ['Profit Factor', num(paper?.profitFactor)],
          ['Expectancy', money(paper?.expectancyRs)],
          ['Max Drawdown', money(paper?.maxDrawdownRs)],
        ].map(([label, val]) => (
          <div key={label} className="bg-[var(--nd-surface)] px-3.5 py-2.5">
            <div className="text-[10px] text-[var(--nd-muted)]">{label}</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--nd-ink)]">{val}</div>
          </div>
        ))}
      </section>

      {/* Equity Curves */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <article className="nd-panel p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[var(--nd-ink)]">Canonical SQLite Equity Curve</h2>
            <span className="text-[10px] text-[var(--nd-muted)]">Authoritative coordinator</span>
          </div>
          <EquityCurveSvg points={canonicalCurve} label="canonical SQLite" />
        </article>
        <article className="nd-panel p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[var(--nd-ink)]">Legacy Algo Equity Curve</h2>
            <span className="text-[10px] text-[var(--nd-muted)]">{legacyClosed.length} closed trades</span>
          </div>
          <EquityCurveSvg points={legacyCurve} label="legacy Algo" />
        </article>
      </section>

      {/* Breakdowns & Daily Summary */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <article className="nd-panel overflow-hidden">
          <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5">
            <h2 className="text-xs font-semibold text-[var(--nd-ink)]">SQLite Strategy Breakdown</h2>
          </div>
          {payload?.breakdown?.strategy?.length ? (
            <div className="divide-y divide-[var(--nd-border)]">
              {payload.breakdown.strategy.map((row) => (
                <div key={row.name} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                  <span className="font-medium text-[var(--nd-ink)] truncate">{row.name}</span>
                  <span className="font-mono tabular-nums text-[var(--nd-muted)] whitespace-nowrap">
                    {row.trades}T · {row.wins}W · <span className={row.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>{money(row.netPnlRs)}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-6 text-xs text-[var(--nd-muted)]">No closed SQLite coordinator executions yet.</div>
          )}
        </article>

        <article className="nd-panel overflow-hidden">
          <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5">
            <h2 className="text-xs font-semibold text-[var(--nd-ink)]">SQLite CE / PE Breakdown</h2>
          </div>
          {payload?.breakdown?.optionType?.length ? (
            <div className="divide-y divide-[var(--nd-border)]">
              {payload.breakdown.optionType.map((row) => (
                <div key={row.name} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                  <span className="font-medium text-[var(--nd-ink)]">{row.name}</span>
                  <span className="font-mono tabular-nums text-[var(--nd-muted)] whitespace-nowrap">
                    {row.trades}T · {row.wins}W · <span className={row.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>{money(row.netPnlRs)}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-6 text-xs text-[var(--nd-muted)]">No CE / PE breakdown data yet.</div>
          )}
        </article>

        <article className="nd-panel overflow-hidden">
          <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5">
            <h2 className="text-xs font-semibold text-[var(--nd-ink)]">Legacy Daily P&amp;L Summary</h2>
          </div>
          {dailySummary.length ? (
            <div className="divide-y divide-[var(--nd-border)]">
              {dailySummary.map(([date, stats]) => (
                <div key={date} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                  <span className="font-mono tabular-nums text-[var(--nd-ink)]">{date}</span>
                  <span className="font-mono tabular-nums text-[var(--nd-muted)]">
                    {stats.trades}T · {stats.wins}W · <span className={stats.net >= 0 ? 'text-[var(--nd-accent)] font-semibold' : 'text-[var(--nd-danger)] font-semibold'}>{formatInr(stats.net)}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-6 text-xs text-[var(--nd-muted)]">No closed legacy trades recorded.</div>
          )}
        </article>
      </section>

      {/* Execution Ledger Table */}
      <section className="nd-panel overflow-hidden">
        <div className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5">
          <h2 className="text-xs font-semibold text-[var(--nd-ink)]">Canonical SQLite Execution Ledger</h2>
          <p className="text-[11px] text-[var(--nd-muted)]">Authoritative SQLite rows only. Research and observation records are excluded.</p>
        </div>
        {payload?.ledgerRows?.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs border-collapse">
              <thead className="nd-table-head border-b border-[var(--nd-border)]">
                <tr>
                  <th className="px-4 py-2.5">Contract</th>
                  <th className="px-3 py-2.5 text-right">Entry</th>
                  <th className="px-3 py-2.5 text-right">Exit</th>
                  <th className="px-3 py-2.5 text-right">Qty</th>
                  <th className="px-3 py-2.5 text-right">Net P&amp;L</th>
                  <th className="px-4 py-2.5 text-right">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nd-border)]">
                {payload.ledgerRows.map((row, idx) => (
                  <tr key={String(row.positionId ?? idx)} className="nd-table-row">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-[var(--nd-ink)]">{String(row.tradingSymbol ?? 'Contract unavailable')}</div>
                      <div className="text-[10px] text-[var(--nd-muted)]">
                        {String(row.strategyName ?? row.strategyId ?? row.mode ?? 'PAPER')} · {row.entryTime ? formatIstDateTime(Number(row.entryTime)) : 'time unavailable'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{money(row.entryPrice ?? row.entryOptionPrice)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.exitOptionPrice == null ? '—' : money(row.exitOptionPrice)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{String(row.quantity ?? 0)}</td>
                    <td className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${Number(row.netPnlRs ?? 0) >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
                      {money(row.netPnlRs)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[10px] font-semibold uppercase text-[var(--nd-muted)]">{String(row.status ?? 'unknown')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-4 py-8 text-center text-xs text-[var(--nd-muted)]">
            {loading ? 'Loading SQLite ledger…' : 'No durable SQLite paper executions recorded yet.'}
          </div>
        )}
      </section>
    </main>
  );
}
