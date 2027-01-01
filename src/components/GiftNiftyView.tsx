import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertCircle, ArrowDownRight, ArrowUpRight, Clock3, RefreshCw } from 'lucide-react';
import type { GiftBias, GiftNiftySnapshot, GiftPremarketBacktestRow } from '../engine/giftNifty';

interface GiftNiftyQuote {
  price: number;
  previousClose: number;
  niftyPreviousClose: number;
  open: number;
  high: number;
  low: number;
  netChange: number;
  exchangeTimestamp?: string;
  quoteTimestamp: string;
  source: string;
  sourceDelaySeconds: number;
}

interface GiftNiftyResponse {
  connected: boolean;
  error?: string;
  quote?: GiftNiftyQuote;
  source?: string;
  sourceDelaySeconds?: number;
  snapshots?: GiftNiftySnapshot[];
  tracking?: {
    enabled: boolean;
    storage: string;
    lastError: string | null;
    lastCapturedAt: string | null;
    hourlySnapshots: number;
    premarketSnapshots: number;
  };
  backtest?: {
    rows: GiftPremarketBacktestRow[];
    sampleCount: number;
    correctCount: number;
    directionalCount: number;
    directionalCorrectCount: number;
    directionalAccuracy: number | null;
  };
  checkedAt?: string;
}

const inr = (value: number) => value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const signed = (value: number, digits = 2) => `${value > 0 ? '+' : ''}${value.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const timeLabel = (value?: string) => {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Timestamp unavailable';
  return new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
};
const biasLabel = (bias: GiftBias) => bias === 'up' ? 'Positive' : bias === 'down' ? 'Negative' : 'Flat';
const biasTone = (bias: GiftBias) => bias === 'up' ? 'text-[var(--nd-accent)] bg-[var(--nd-accent-soft)]' : bias === 'down' ? 'text-[var(--nd-danger)] bg-[var(--nd-danger-soft)]' : 'text-[var(--nd-muted)] bg-[var(--nd-surface-hover)]';

function SnapshotChart({ snapshots }: { snapshots: GiftNiftySnapshot[] }) {
  const points = useMemo(() => {
    const ordered = [...snapshots].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt)).slice(-36);
    if (ordered.length < 2) return [];
    const prices = ordered.map((item) => item.giftPrice);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const spread = Math.max(1, max - min);
    return ordered.map((item, index) => ({
      x: 18 + (index / (ordered.length - 1)) * 604,
      y: 150 - ((item.giftPrice - min) / spread) * 118,
      item,
    }));
  }, [snapshots]);
  if (points.length < 2) {
    return <div className="grid h-[180px] place-items-center text-xs text-[var(--nd-muted)]">Hourly trace starts after the local tracker saves its first snapshots.</div>;
  }
  const path = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  return (
    <svg viewBox="0 0 640 180" className="h-[180px] w-full" role="img" aria-label="Saved GIFT Nifty hourly snapshots">
      {[32, 91, 150].map((y) => <line key={y} x1="18" x2="622" y1={y} y2={y} stroke="var(--nd-border)" strokeDasharray="3 5" />)}
      <path d={path} fill="none" stroke="var(--nd-accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((point) => <circle key={point.item.id} cx={point.x} cy={point.y} r="2.5" fill={point.item.kind === 'premarket' ? 'var(--nd-amber)' : 'var(--nd-accent)'} />)}
    </svg>
  );
}

export function GiftNiftyView() {
  const [data, setData] = useState<GiftNiftyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async (quiet = false) => {
      if (quiet) setRefreshing(true);
      else setLoading(true);
      try {
        const response = await fetch('/api/gift-nifty/overview', { cache: 'no-store' });
        const payload = await response.json() as GiftNiftyResponse;
        if (active) setData(payload);
      } catch {
        if (active) setData({ connected: false, error: 'Could not reach the local market-data service.' });
      } finally {
        if (active) { setLoading(false); setRefreshing(false); }
      }
    };
    void load();
    const timer = window.setInterval(() => void load(true), 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const quote = data?.quote;
  const snapshots = data?.snapshots ?? [];
  const backtest = data?.backtest;
  const hourly = snapshots.filter((snapshot) => snapshot.kind === 'hourly').slice(0, 12);
  const latestPremarket = snapshots.find((snapshot) => snapshot.kind === 'premarket');

  return (
    <main className="mx-auto flex w-full max-w-[1480px] flex-1 flex-col gap-3 px-3 py-3 sm:px-4 lg:px-5 nd-reveal">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-2.5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">GIFT Nifty</h1>
          <p className="mt-0.5 max-w-2xl text-xs text-[var(--nd-muted)]">Overnight futures context (basis-unadjusted). Current quote and 9:14 snapshot are tracked separately with timestamps.</p>
        </div>
        <button type="button" onClick={() => { setRefreshing(true); void fetch('/api/gift-nifty/overview', { cache: 'no-store' }).then((response) => response.json()).then((payload: GiftNiftyResponse) => setData(payload)).catch(() => setData((current) => ({ ...current, connected: false, error: 'Could not refresh GIFT Nifty data.' }))).finally(() => setRefreshing(false)); }} className="nd-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer">
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </header>

      <section className="grid gap-3 xl:grid-cols-[minmax(0,1.55fr)_minmax(310px,.8fr)]">
        <article className="nd-panel overflow-hidden rounded-xl">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--nd-border)] px-4 py-4">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-semibold text-[var(--nd-muted)]"><Activity className="h-3.5 w-3.5 text-[var(--nd-accent)]" /> GIFT NIFTY futures</div>
              {quote ? (
                <>
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-[32px] font-semibold font-mono tracking-tight tabular-nums text-[var(--nd-ink)] sm:text-[40px]">{inr(quote.price)}</span>
                    <span className={`text-sm font-semibold font-mono tabular-nums ${quote.netChange >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>{signed(quote.netChange)} ({signed(quote.netChange / quote.previousClose * 100)}%)</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--nd-muted)]">Quote time {timeLabel(quote.exchangeTimestamp ?? quote.quoteTimestamp)}</p>
                </>
              ) : (
                <div className="mt-3 text-lg font-semibold text-[var(--nd-muted)]">{loading ? 'Loading GIFT Nifty…' : 'Quote unavailable'}</div>
              )}
            </div>
            {quote && (
              <div className="min-w-[180px] rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-3.5 py-2.5">
                <div className="text-[10px] font-medium text-[var(--nd-muted)]">Raw indication vs prior NIFTY close</div>
                <div className={`mt-1 text-lg font-semibold font-mono tabular-nums ${quote.price - quote.niftyPreviousClose >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>{signed(quote.price - quote.niftyPreviousClose)} pts</div>
                <div className="mt-0.5 text-[10.5px] text-[var(--nd-muted)]">{signed((quote.price - quote.niftyPreviousClose) / quote.niftyPreviousClose * 100)}% · basis not adjusted</div>
              </div>
            )}
          </div>

          {quote ? (
            <div className="grid grid-cols-2 gap-y-2 border-b border-[var(--nd-border)] px-4 py-3 text-xs sm:grid-cols-4">
              <div><div className="text-[10px] text-[var(--nd-muted)]">Previous GIFT close</div><div className="mt-0.5 font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{inr(quote.previousClose)}</div></div>
              <div><div className="text-[10px] text-[var(--nd-muted)]">Previous NIFTY close</div><div className="mt-0.5 font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{inr(quote.niftyPreviousClose)}</div></div>
              <div><div className="text-[10px] text-[var(--nd-muted)]">Session high</div><div className="mt-0.5 font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{quote.high ? inr(quote.high) : '—'}</div></div>
              <div><div className="text-[10px] text-[var(--nd-muted)]">Session low</div><div className="mt-0.5 font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{quote.low ? inr(quote.low) : '—'}</div></div>
            </div>
          ) : data?.error ? (
            <div className="flex items-start gap-2 px-4 py-4 text-xs text-[var(--nd-danger)]"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{data.error}</div>
          ) : null}

          <div className="px-4 py-3">
            <div className="mb-1 flex items-center justify-between text-[10px] text-[var(--nd-muted)]"><span>Saved overnight snapshots</span><span className="font-mono">{snapshots.length} points</span></div>
            <SnapshotChart snapshots={snapshots} />
          </div>
        </article>

        <article className="flex flex-col rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Premarket read</h2>
              <p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">A measured reference, not a trade signal.</p>
            </div>
            {quote && <span className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${biasTone(quote.price - quote.niftyPreviousClose > Math.max(5, quote.niftyPreviousClose * .001) ? 'up' : quote.price - quote.niftyPreviousClose < -Math.max(5, quote.niftyPreviousClose * .001) ? 'down' : 'flat')}`}>{biasLabel(quote.price - quote.niftyPreviousClose > Math.max(5, quote.niftyPreviousClose * .001) ? 'up' : quote.price - quote.niftyPreviousClose < -Math.max(5, quote.niftyPreviousClose * .001) ? 'down' : 'flat')}</span>}
          </div>
          <div className="nd-card-interactive mt-3.5 flex-1 rounded-lg p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--nd-muted)]"><Clock3 className="h-3.5 w-3.5" /> 9:14 snapshot</div>
            {latestPremarket ? (
              <>
                <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{inr(latestPremarket.giftPrice)}</div>
                <p className="mt-1 text-xs text-[var(--nd-body)]">{signed(latestPremarket.rawGapPoints)} points against prior NIFTY close</p>
                <p className="mt-2.5 text-[10px] text-[var(--nd-muted)]">Saved {timeLabel(latestPremarket.capturedAt)}</p>
              </>
            ) : (
              <p className="mt-2.5 text-xs leading-5 text-[var(--nd-muted)]">No 9:14 snapshot saved yet. The local tracker captures it automatically on weekdays.</p>
            )}
          </div>
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] px-3 py-2 text-[10.5px] leading-4 text-[var(--nd-muted)]">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--nd-accent)]" />
            GIFT futures can trade above or below cash because of carry and contract basis. The raw point gap is context only.
          </div>
        </article>
      </section>

      <section className="grid gap-3 xl:grid-cols-[minmax(0,1.1fr)_minmax(330px,.9fr)]">
        <article className="nd-panel overflow-hidden rounded-xl">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] px-4 py-3">
            <div><h2 className="text-sm font-semibold text-[var(--nd-ink)]">9:14 direction review</h2><p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">Compared with the actual NIFTY cash open on matched sessions.</p></div>
            {backtest && <div className="text-right"><div className="text-xl font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{backtest.directionalAccuracy === null ? '—' : `${backtest.directionalAccuracy}%`}</div><div className="text-[10px] text-[var(--nd-muted)]">direction match · {backtest.directionalCount} calls</div></div>}
          </div>
          <div className="grid grid-cols-3 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2.5 text-center">
            <div><div className="text-[10px] text-[var(--nd-muted)]">Matched days</div><div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{backtest?.sampleCount ?? 0}</div></div>
            <div className="border-x border-[var(--nd-border)]"><div className="text-[10px] text-[var(--nd-muted)]">Direction calls</div><div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{backtest?.directionalCount ?? 0}</div></div>
            <div><div className="text-[10px] text-[var(--nd-muted)]">Correct calls</div><div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-[var(--nd-accent)]">{backtest?.directionalCorrectCount ?? 0}</div></div>
          </div>
          <div className="max-h-[340px] overflow-auto">
            {backtest?.rows.length ? (
              <table className="w-full min-w-[590px] text-left text-[11px]">
                <thead className="nd-table-head sticky top-0 text-[10px]"><tr><th className="px-4 py-2 font-semibold">Date</th><th className="px-3 py-2 font-semibold">GIFT @ 9:14</th><th className="px-3 py-2 font-semibold">Indication</th><th className="px-3 py-2 font-semibold">NIFTY open</th><th className="px-3 py-2 font-semibold">Actual gap</th><th className="px-4 py-2 text-right font-semibold">Result</th></tr></thead>
                <tbody>{backtest.rows.map((row) => <tr key={row.date} className="nd-table-row last:border-0"><td className="px-4 py-2 font-medium text-[var(--nd-ink)]">{new Date(`${row.date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</td><td className="px-3 py-2 font-mono tabular-nums text-[var(--nd-body)]">{inr(row.giftAt914)}</td><td className={`px-3 py-2 font-semibold ${row.indicatedBias === 'up' ? 'text-[var(--nd-accent)]' : row.indicatedBias === 'down' ? 'text-[var(--nd-danger)]' : 'text-[var(--nd-muted)]'}`}>{biasLabel(row.indicatedBias)} <span className="font-mono font-normal tabular-nums">{signed(row.indicatedGap)}</span></td><td className="px-3 py-2 font-mono tabular-nums text-[var(--nd-body)]">{inr(row.actualNiftyOpen)}</td><td className="px-3 py-2 font-mono tabular-nums text-[var(--nd-body)]">{signed(row.actualGap)}</td><td className={`px-4 py-2 text-right font-semibold ${row.correct ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>{row.correct ? 'Match' : 'Miss'}</td></tr>)}</tbody>
              </table>
            ) : (
              <div className="px-5 py-8 text-center"><div className="mx-auto grid h-8 w-8 place-items-center rounded-full bg-[var(--nd-surface-muted)] text-[var(--nd-muted)]"><Clock3 className="h-4 w-4" /></div><p className="mt-2.5 text-xs font-semibold text-[var(--nd-ink)]">Historical 9:14 sample unavailable</p><p className="mx-auto mt-1 max-w-md text-[11px] leading-5 text-[var(--nd-muted)]">Upstox minute candles and NIFTY daily opens are required. The page will show matched sessions when both feeds return them.</p></div>
            )}
          </div>
        </article>

        <article className="nd-panel overflow-hidden rounded-xl">
          <div className="flex items-center justify-between border-b border-[var(--nd-border)] px-4 py-3">
            <div><h2 className="text-sm font-semibold text-[var(--nd-ink)]">Overnight checkpoints</h2><p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">Hourly after the NSE cash close through GIFT close.</p></div>
            <span className="rounded-md bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] px-2 py-0.5 text-[10px] font-mono font-medium text-[var(--nd-muted)]">{data?.tracking?.hourlySnapshots ?? 0} saved</span>
          </div>
          <div className="max-h-[340px] overflow-auto p-2.5">
            {hourly.length ? hourly.map((snapshot) => (
              <div key={snapshot.id} className="nd-row-hover flex items-center justify-between gap-3 border-b border-[var(--nd-border)] px-2.5 py-2.5 last:border-0 rounded">
                <div className="min-w-0"><div className="text-xs font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{inr(snapshot.giftPrice)}</div><div className="mt-0.5 text-[10px] text-[var(--nd-muted)]">{timeLabel(snapshot.capturedAt)}</div></div>
                <div className="shrink-0 text-right"><span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${biasTone(snapshot.bias)}`}>{snapshot.bias === 'up' ? <ArrowUpRight className="h-3 w-3" /> : snapshot.bias === 'down' ? <ArrowDownRight className="h-3 w-3" /> : null}{biasLabel(snapshot.bias)}</span><div className="mt-0.5 text-[10px] font-mono tabular-nums text-[var(--nd-muted)]">{signed(snapshot.rawGapPoints)} pts vs cash close</div></div>
              </div>
            )) : <div className="px-4 py-8 text-center text-[11px] leading-5 text-[var(--nd-muted)]">The local server saves hourly checkpoints automatically. The first one is at 15:45 IST on a weekday.</div>}
          </div>
          {data?.tracking && <div className="border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-2 text-[10px] text-[var(--nd-muted)]">{data.tracking.enabled ? 'Local tracking on' : 'Tracking unavailable on hosted storage'} · {data.tracking.premarketSnapshots} morning snapshots</div>}
        </article>
      </section>

      <footer className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-3.5 py-2.5 text-[10px] leading-4 text-[var(--nd-muted)]">
        <span>Source: {data?.source ?? 'Upstox Global Index'} · provider reports about {data?.sourceDelaySeconds ?? 120}s data latency{data?.checkedAt ? ` · checked ${timeLabel(data.checkedAt)}` : ''}</span>
        <span>Raw futures-to-cash gap; contract basis is not adjusted. Historical match rate is descriptive, not a forecast guarantee.</span>
      </footer>
    </main>
  );
}
