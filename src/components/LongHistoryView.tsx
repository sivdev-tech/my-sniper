import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Database, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  LineSeries,
  type IChartApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { computeATR, computeSMA, formatPrice } from '../engine/indicators';
import { OPTION_SYMBOL_IDS, SYMBOL_CATALOG, type Candle, type SymbolId } from '../types/trading';

type ArchiveRange = '1y' | '3y' | '5y' | '10y' | '15y';

interface LongHistoryResponse {
  symbol: SymbolId;
  displayName: string;
  source: string;
  sourceNote: string;
  lastUpdated: string;
  candles: Candle[];
}

const RANGES: Array<{ id: ArchiveRange; label: string; bars: number }> = [
  { id: '1y', label: '1Y', bars: 252 },
  { id: '3y', label: '3Y', bars: 756 },
  { id: '5y', label: '5Y', bars: 1260 },
  { id: '10y', label: '10Y', bars: 2520 },
  { id: '15y', label: '15Y', bars: 3780 },
];

const symbols = OPTION_SYMBOL_IDS;
const dateLabel = (time: number) => new Date(time * 1000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const signedPct = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;

export function LongHistoryView() {
  const [symbol, setSymbol] = useState<SymbolId>('NIFTY50');
  const [range, setRange] = useState<ArchiveRange>('15y');
  const [response, setResponse] = useState<LongHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const load = async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else {
      setLoading(true);
      setResponse(null);
    }
    setError('');
    try {
      const res = await fetch(`/api/nifty/long-history?symbol=${encodeURIComponent(symbol)}`);
      const json = (await res.json()) as LongHistoryResponse & { error?: string };
      if (!res.ok || !Array.isArray(json.candles)) throw new Error(json.error || `History request failed (${res.status}).`);
      setResponse(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load long-term history.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void load();
    // load is intentionally recreated for each symbol; this effect only follows symbol changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const candles = response?.candles ?? [];
  const selectedRange = RANGES.find((item) => item.id === range) ?? RANGES[RANGES.length - 1];
  const visible = useMemo(() => candles.slice(-selectedRange.bars), [candles, selectedRange]);
  const closes = candles.map((candle) => candle.close);
  const sma200 = useMemo(() => computeSMA(closes, 200), [candles]);
  const atr14 = useMemo(() => computeATR(candles, 14), [candles]);
  const stats = useMemo(() => {
    if (candles.length < 2 || visible.length < 2) return null;
    const latest = candles[candles.length - 1];
    const sma = sma200.at(-1) ?? null;
    const atr = atr14.at(-1) ?? null;
    const first = visible[0];
    let highWater = visible[0].close;
    let maxDrawdown = 0;
    for (const candle of visible) {
      highWater = Math.max(highWater, candle.close);
      if (highWater > 0) maxDrawdown = Math.min(maxDrawdown, (candle.close / highWater - 1) * 100);
    }
    const returns: number[] = [];
    for (let i = Math.max(1, candles.length - 20); i < candles.length; i++) {
      returns.push(Math.log(candles[i].close / candles[i - 1].close));
    }
    const mean = returns.reduce((sum, value) => sum + value, 0) / Math.max(returns.length, 1);
    const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(returns.length - 1, 1);
    return {
      latest,
      sma,
      atrPct: atr && latest.close ? (atr / latest.close) * 100 : null,
      realizedVol: Math.sqrt(variance * 252) * 100,
      rangeReturn: (latest.close / first.close - 1) * 100,
      maxDrawdown,
      trendUp: sma !== null && latest.close >= sma,
    };
  }, [candles, visible, sma200, atr14]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || visible.length < 2) return;
    const dark = document.documentElement.classList.contains('dark');
    const chart = createChart(host, {
      width: host.clientWidth,
      height: 520,
      layout: { background: { type: ColorType.Solid, color: dark ? '#0F172A' : '#FFFFFF' }, textColor: dark ? '#94A3B8' : '#667085', fontFamily: 'Inter, sans-serif' },
      grid: { vertLines: { color: dark ? '#1E293B' : '#F3F5F7' }, horzLines: { color: dark ? '#1E293B' : '#F0F2F4' } },
      rightPriceScale: { borderColor: dark ? '#1E293B' : '#E6E9EF', scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: dark ? '#1E293B' : '#E6E9EF', timeVisible: false, rightOffset: 5 },
      crosshair: { vertLine: { color: '#64748B', width: 1, style: 2 }, horzLine: { color: '#64748B', width: 1, style: 2 } },
    });
    chartRef.current = chart;
    const price = chart.addSeries(CandlestickSeries, {
      upColor: '#00A77B', downColor: '#E45745', borderVisible: false,
      wickUpColor: '#00A77B', wickDownColor: '#E45745', priceLineVisible: true,
    });
    price.setData(visible.map((candle) => ({
      time: candle.time as UTCTimestamp,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    })));
    const firstIndex = candles.length - visible.length;
    const average = chart.addSeries(LineSeries, { color: '#6853D8', lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: '200D SMA' });
    average.setData(visible.flatMap((candle, index) => {
      const value = sma200[firstIndex + index];
      return value == null ? [] : [{ time: candle.time as UTCTimestamp, value }];
    }));
    chart.timeScale().fitContent();
    const resize = new ResizeObserver(() => chart.applyOptions({ width: host.clientWidth }));
    resize.observe(host);
    return () => {
      resize.disconnect();
      chart.remove();
      if (chartRef.current === chart) chartRef.current = null;
    };
  }, [candles, visible, sma200]);

  return <main className="mx-auto w-full max-w-[1600px] space-y-3 px-3 py-3 lg:px-5 nd-reveal">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-3">
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--nd-muted)]">Separate long-term research</div>
        <h1 className="mt-0.5 text-xl font-semibold tracking-tight text-[var(--nd-ink)]">15-Year Market Context</h1>
        <p className="mt-0.5 text-xs text-[var(--nd-muted)]">Daily index history for regime, volatility, and drawdown context around option setups.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={symbol} onChange={(event) => setSymbol(event.target.value as SymbolId)} className="nd-input px-3 py-1.5 text-xs font-semibold">
          {symbols.map((id) => <option key={id} value={id}>{SYMBOL_CATALOG[id].displayName}</option>)}
        </select>
        <button type="button" onClick={() => void load(true)} disabled={refreshing || loading} className="nd-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>
    </header>

    <section className="nd-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs text-[var(--nd-body)]">
      <div className="flex items-start gap-2"><Database className="mt-0.5 h-4 w-4 shrink-0 text-[var(--nd-info)]" /><span><strong>Archive cutoff:</strong> {candles.length ? `${dateLabel(candles[0].time)} → ${dateLabel(candles.at(-1)!.time)}` : 'loading archive'} · provider daily spot OHLC (no option premiums or volume)</span></div>
      <div className="flex gap-1 rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-0.5" role="group" aria-label="Historical range">
        {RANGES.map((item) => <button key={item.id} type="button" onClick={() => setRange(item.id)} className={`rounded px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${range === item.id ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'}`}>{item.label}</button>)}
      </div>
    </section>

    {error && <div role="alert" className="flex items-center gap-2 rounded-lg border border-[var(--nd-danger)]/30 bg-[var(--nd-danger)]/5 px-4 py-2.5 text-xs text-[var(--nd-danger)]"><AlertCircle className="h-4 w-4" />{error}<button type="button" onClick={() => void load()} className="ml-auto font-semibold underline cursor-pointer">Retry</button></div>}

    {stats && <section className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[var(--nd-border)] bg-[var(--nd-border)] md:grid-cols-3 xl:grid-cols-5">
      <Metric label="Spot trend vs 200D SMA" value={stats.sma == null ? 'Building…' : stats.trendUp ? 'Above · positive context' : 'Below · defensive context'} sub={stats.sma == null ? 'Needs 200 daily bars' : `SMA ${formatPrice(stats.sma)}`} tone={stats.trendUp ? 'up' : 'down'} icon={stats.trendUp ? TrendingUp : TrendingDown} />
      <Metric label={`${range} spot change`} value={signedPct(stats.rangeReturn)} sub={`${dateLabel(visible[0].time)} → ${dateLabel(stats.latest.time)}`} tone={stats.rangeReturn >= 0 ? 'up' : 'down'} />
      <Metric label="14D ATR / spot" value={stats.atrPct == null ? '—' : `${stats.atrPct.toFixed(2)}%`} sub="Recent daily movement" />
      <Metric label="20D realized volatility" value={`${stats.realizedVol.toFixed(1)}%`} sub="Annualized from daily closes" />
      <Metric label={`${range} max close drawdown`} value={signedPct(stats.maxDrawdown)} sub="Peak-to-trough close basis" tone="down" />
    </section>}

    <section className="nd-panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--nd-border)] px-4 py-2.5">
        <div><h2 className="text-sm font-semibold text-[var(--nd-ink)]">{response?.displayName ?? 'Index'} · Daily candles</h2><p className="text-[11px] text-[var(--nd-muted)]">200-session SMA · {range} view · cutoff {candles.length ? dateLabel(candles.at(-1)!.time) : '—'}</p></div>
        <span className="font-mono text-[11px] text-[var(--nd-muted)] tabular-nums">{loading ? 'Fetching archive…' : `${visible.length.toLocaleString('en-IN')} daily bars`}</span>
      </div>
      <div className="relative min-h-[520px] p-2"><div ref={hostRef} className="h-[520px] w-full" />{loading && <div className="absolute inset-0 grid place-items-center bg-[var(--nd-surface)]/75 text-sm font-medium text-[var(--nd-muted)]">Loading daily market archive…</div>}{!loading && !error && candles.length === 0 && <div className="absolute inset-0 grid place-items-center text-sm text-[var(--nd-muted)]">No archive candles returned.</div>}</div>
    </section>

    <section className="grid gap-3 lg:grid-cols-[1.2fr_0.8fr]">
      <article className="nd-card-interactive rounded-xl p-3.5">
        <h2 className="text-sm font-semibold text-[var(--nd-ink)]">How option buyers can use this</h2>
        <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-[var(--nd-body)]">
          <li>Use the 200D trend as a broad context check; use intraday structure, volatility, and a defined premium risk plan for the actual entry.</li>
          <li>Use ATR and realized volatility to compare whether the current market is quiet or unusually active relative to recent history.</li>
          <li>Use drawdown and long-range swings to stress-test how your intraday rules behave across different market regimes.</li>
        </ul>
      </article>
      <aside className="rounded-xl border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] p-3.5 text-xs leading-relaxed text-[var(--nd-body)]">
        <h2 className="font-semibold text-[var(--nd-amber)]">What this history can and cannot tell you</h2>
        <p className="mt-1.5">This archive is daily index spot data, matching the Newtrade project’s 15-year market-history approach. It does not contain historical option premiums, implied volatility, strike selection, expiry decay, or bid/ask spreads, so it cannot produce a valid 15-year option-buying win rate or premium P&amp;L.</p>
        <p className="mt-1.5 text-[var(--nd-muted)]">Source note: {response?.sourceNote ?? 'Waiting for provider data.'}</p>
      </aside>
    </section>
  </main>;
}

function Metric({ label, value, sub, tone = 'neutral', icon: Icon }: { label: string; value: string; sub: string; tone?: 'neutral' | 'up' | 'down'; icon?: typeof TrendingUp }) {
  const color = tone === 'up' ? 'text-[var(--nd-accent)]' : tone === 'down' ? 'text-[var(--nd-danger)]' : 'text-[var(--nd-ink)]';
  return <div className="bg-[var(--nd-surface)] px-3.5 py-2.5"><div className="flex items-center justify-between gap-2 text-[11px] text-[var(--nd-muted)]"><span>{label}</span>{Icon && <Icon className={`h-3.5 w-3.5 ${color}`} />}</div><div className={`mt-1.5 text-sm font-semibold tabular-nums ${color}`}>{value}</div><div className="mt-0.5 text-[10px] text-[var(--nd-muted)]">{sub}</div></div>;
}
