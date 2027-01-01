import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { backtestDailyPivotTouches, classicPivotLevels } from '../engine/pivots';
import { SYMBOL_CATALOG, type Candle, type HistoryResponse, type SymbolId } from '../types/trading';

export type CommoditySymbolId = Extract<SymbolId, 'CRUDEOIL' | 'GOLD'>;

interface CommodityPivotViewProps {
  symbol: CommoditySymbolId;
}

interface PivotState {
  candles: Candle[];
  source: HistoryResponse['source'] | null;
  sourceNote: string;
  loading: boolean;
  error: string | null;
}

const candleDate = (time: number) =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(time * 1000));

const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const candleDateKey = (time: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(time * 1000));

const fmt = (price: number) =>
  price.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const sourceLabel: Record<NonNullable<HistoryResponse['source']>, string> = {
  upstox_live: 'Upstox historical',
  yahoo_live: 'Yahoo Finance historical',
  calibrated_archive: 'Generated archive',
  csv_upload: 'Uploaded history',
};

export function CommodityPivotView({ symbol }: CommodityPivotViewProps) {
  const [state, setState] = useState<PivotState>({
    candles: [], source: null, sourceNote: '', loading: true, error: null,
  });

  useEffect(() => {
    const controller = new AbortController();
    setState((current) => ({ ...current, loading: true, error: null }));
    void fetch(`/api/nifty/history?symbol=${encodeURIComponent(symbol)}&interval=1d&range=1y`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`History request failed (${response.status}).`);
        const data = (await response.json()) as HistoryResponse;
        setState({
          candles: Array.isArray(data.candles) ? data.candles : [],
          source: data.source,
          sourceNote: data.sourceNote ?? '',
          loading: false,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          candles: [], source: null, sourceNote: '', loading: false,
          error: error instanceof Error ? error.message : 'Daily commodity history is unavailable.',
        });
      });
    return () => controller.abort();
  }, [symbol]);

  const usable = useMemo(
    () => state.source !== 'calibrated_archive' && state.candles.length >= 2
      ? state.candles.filter((candle) => Number.isFinite(candle.high) && Number.isFinite(candle.low) && Number.isFinite(candle.close))
      : [],
    [state.candles, state.source]
  );

  const current = useMemo(() => {
    if (usable.length === 0) return null;
    const last = usable[usable.length - 1];
    const sourceIndex = usable.length > 1 && candleDateKey(last.time) === todayIst()
      ? usable.length - 2
      : usable.length - 1;
    const input = usable[sourceIndex];
    const levels = classicPivotLevels(input);
    const history = usable.slice(0, sourceIndex + 1);
    return {
      input,
      levels,
      backtest: backtestDailyPivotTouches(history, 20),
      sourceIndex,
    };
  }, [usable]);

  const meta = SYMBOL_CATALOG[symbol];
  const isSyntheticOnly = state.source === 'calibrated_archive';

  return (
    <section className="space-y-4" aria-labelledby="commodity-pivot-title">
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-3.5 sm:px-5">
        <div>
          <h2 id="commodity-pivot-title" className="text-sm font-semibold text-[var(--nd-ink)]">
            {meta.displayName} daily pivots
          </h2>
          <p className="mt-1 text-xs text-[var(--nd-muted)]">
            Classic pivots from the latest completed daily bar · daily OHLC backtest uses the last 20 available sessions.
          </p>
        </div>
        <span className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
          current
            ? 'border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
            : 'border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'
        }`}>
          {state.loading ? 'Loading daily history' : current ? sourceLabel[state.source!] : 'Verified daily data unavailable'}
        </span>
      </header>

      {state.loading ? (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] px-4 py-5 text-sm text-[var(--nd-muted)]">
          <RefreshCw className="h-4 w-4 animate-spin" /> Loading {meta.shortName} daily history…
        </div>
      ) : current ? (
        <>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--nd-border)] bg-[var(--nd-border)] sm:grid-cols-5">
            {[
              { label: 'R2 · outer resistance', value: current.levels.r2, tone: 'text-[var(--nd-accent)]' },
              { label: 'R1 · first resistance', value: current.levels.r1, tone: 'text-[var(--nd-amber)]' },
              { label: 'Pivot', value: current.levels.pivot, tone: 'text-[#4F46E5]' },
              { label: 'S1 · first support', value: current.levels.s1, tone: 'text-[var(--nd-amber)]' },
              { label: 'S2 · outer support', value: current.levels.s2, tone: 'text-[var(--nd-accent)]' },
            ].map((level) => (
              <div key={level.label} className="min-w-0 bg-[var(--nd-surface)] px-3 py-3.5 sm:px-4">
                <div className="text-[10px] text-[var(--nd-muted)]">{level.label}</div>
                <div className={`mt-1 truncate font-mono text-base font-semibold tabular-nums ${level.tone}`}>
                  {fmt(level.value)}
                </div>
              </div>
            ))}
          </div>

          <section className="overflow-hidden rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)]">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--nd-ink)]">Pivot range check</h3>
                <p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">
                  Prior bar: {candleDate(current.input.time)} · H {fmt(current.input.high)} · L {fmt(current.input.low)} · C {fmt(current.input.close)}
                </p>
              </div>
              <span className="text-[11px] text-[var(--nd-muted)]">
                {current.backtest.sessions} completed next sessions
              </span>
            </div>
            {current.backtest.sessions > 0 ? (
              <div className="grid grid-cols-2 gap-px bg-[var(--nd-border)] sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: 'R1 reached', count: current.backtest.touchesR1, tone: 'text-[var(--nd-amber)]' },
                  { label: 'R2 reached', count: current.backtest.touchesR2, tone: 'text-[var(--nd-accent)]' },
                  { label: 'S1 reached', count: current.backtest.touchesS1, tone: 'text-[var(--nd-amber)]' },
                  { label: 'S2 reached', count: current.backtest.touchesS2, tone: 'text-[var(--nd-accent)]' },
                  { label: 'Closed above P', count: current.backtest.closesAbovePivot, tone: 'text-[#4F46E5]' },
                  { label: 'Closed below P', count: current.backtest.closesBelowPivot, tone: 'text-[#4F46E5]' },
                ].map((metric) => (
                  <div key={metric.label} className="bg-[var(--nd-surface)] px-3 py-3">
                    <div className="text-[10px] text-[var(--nd-muted)]">{metric.label}</div>
                    <div className={`mt-1 font-mono text-base font-semibold tabular-nums ${metric.tone}`}>
                      {metric.count}/{current.backtest.sessions}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="px-4 py-4 text-xs text-[var(--nd-muted)]">Not enough completed daily bars to backtest pivots yet.</p>
            )}
            <p className="border-t border-[var(--nd-border)] px-4 py-2.5 text-[11px] text-[var(--nd-muted)]">
              Range-touch counts are descriptive. Daily candles cannot show which level traded first or verify a fill.
            </p>
          </section>

          <section className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] px-4 py-3.5">
            <h3 className="text-xs font-semibold text-[var(--nd-ink)]">Pivot playbook</h3>
            <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
              <p className="rounded-lg border border-[var(--nd-amber)]/35 bg-[#FFF9ED] px-3 py-2 text-[#7C4A03]">
                A completed close above R1 can be checked for continuation toward R2.
              </p>
              <p className="rounded-lg border border-[var(--nd-amber)]/35 bg-[#FFF9ED] px-3 py-2 text-[#7C4A03]">
                A completed close below S1 can be checked for continuation toward S2.
              </p>
            </div>
          </section>
          <p className="text-[10px] text-[var(--nd-muted)]" title={state.sourceNote}>
            Source: {state.sourceNote || (state.source ? sourceLabel[state.source] : 'unavailable')} · levels use the displayed input date.
          </p>
        </>
      ) : (
        <div className="flex items-start gap-3 rounded-xl border border-[var(--nd-amber)]/35 bg-[#FFF9ED] px-4 py-4 text-sm text-[#7C4A03]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-semibold">No verified daily commodity data</div>
            <p className="mt-1 text-xs">
              {state.error || (isSyntheticOnly
                ? 'The available candles are generated archive data, so pivot levels and backtest results are hidden.'
                : 'Refresh after a real historical feed is available. No levels are estimated.')}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
