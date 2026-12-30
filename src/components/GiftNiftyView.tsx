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
const biasTone = (bias: GiftBias) => bias === 'up' ? 'text-[#087A55] bg-[#E9F8F1]' : bias === 'down' ? 'text-[#B63C2B] bg-[#FFF0ED]' : 'text-[#596579] bg-[#EFF1F5]';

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
    return <div className="grid h-[180px] place-items-center text-xs text-[#8B95A3]">Hourly trace starts after the local tracker saves its first snapshots.</div>;
  }
  const path = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  return (
    <svg viewBox="0 0 640 180" className="h-[180px] w-full" role="img" aria-label="Saved GIFT Nifty hourly snapshots">
      {[32, 91, 150].map((y) => <line key={y} x1="18" x2="622" y1={y} y2={y} stroke="#E9EDF2" strokeDasharray="3 5" />)}
      <path d={path} fill="none" stroke="#337F70" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((point) => <circle key={point.item.id} cx={point.x} cy={point.y} r="2.5" fill={point.item.kind === 'premarket' ? '#D08A16' : '#337F70'} />)}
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
    <main className="mx-auto flex w-full max-w-[1480px] flex-1 flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[27px] font-semibold tracking-[-0.045em] text-[#1E2233]">GIFT Nifty</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-[#737F8E]">Overnight futures context for the next NIFTY cash session, with saved hourly checks and a measured 9:14 opening-gap review.</p>
        </div>
        <button type="button" onClick={() => { setRefreshing(true); void fetch('/api/gift-nifty/overview', { cache: 'no-store' }).then((response) => response.json()).then((payload: GiftNiftyResponse) => setData(payload)).catch(() => setData((current) => ({ ...current, connected: false, error: 'Could not refresh GIFT Nifty data.' }))).finally(() => setRefreshing(false)); }} className="inline-flex items-center gap-2 rounded-lg border border-[#DDE3E9] bg-white px-3 py-2 text-xs font-semibold text-[#405064] hover:border-[#B8C8C5] hover:bg-[#FAFCFB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#17876B]">
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </header>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(310px,.8fr)]">
        <article className="overflow-hidden rounded-2xl border border-[#DDE5E8] bg-white">
          <div className="flex flex-wrap items-start justify-between gap-5 border-b border-[#EDF0F2] px-5 py-5 sm:px-6">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-semibold text-[#7B8794]"><Activity className="h-3.5 w-3.5 text-[#337F70]" /> GIFT NIFTY futures</div>
              {quote ? (
                <>
                  <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-[38px] font-semibold tracking-[-0.055em] tabular-nums text-[#172A35] sm:text-[46px]">{inr(quote.price)}</span>
                    <span className={`text-sm font-semibold tabular-nums ${quote.netChange >= 0 ? 'text-[#087A55]' : 'text-[#B63C2B]'}`}>{signed(quote.netChange)} ({signed(quote.netChange / quote.previousClose * 100)}%)</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#87919E]">Quote time {timeLabel(quote.exchangeTimestamp ?? quote.quoteTimestamp)}</p>
                </>
              ) : (
                <div className="mt-4 text-xl font-semibold text-[#7B8794]">{loading ? 'Loading GIFT Nifty…' : 'Quote unavailable'}</div>
              )}
            </div>
            {quote && (
              <div className="min-w-[190px] rounded-xl bg-[#F4F7F6] px-4 py-3">
                <div className="text-[10px] font-medium text-[#77848E]">Raw indication vs prior NIFTY close</div>
                <div className={`mt-1.5 text-xl font-semibold tabular-nums ${quote.price - quote.niftyPreviousClose >= 0 ? 'text-[#087A55]' : 'text-[#B63C2B]'}`}>{signed(quote.price - quote.niftyPreviousClose)} pts</div>
                <div className="mt-0.5 text-[11px] text-[#77848E]">{signed((quote.price - quote.niftyPreviousClose) / quote.niftyPreviousClose * 100)}% · basis not adjusted</div>
              </div>
            )}
          </div>

          {quote ? (
            <div className="grid grid-cols-2 gap-y-3 border-b border-[#EDF0F2] px-5 py-3.5 text-xs sm:grid-cols-4 sm:px-6">
              <div><div className="text-[10px] text-[#929BA6]">Previous GIFT close</div><div className="mt-1 font-semibold tabular-nums text-[#344054]">{inr(quote.previousClose)}</div></div>
              <div><div className="text-[10px] text-[#929BA6]">Previous NIFTY close</div><div className="mt-1 font-semibold tabular-nums text-[#344054]">{inr(quote.niftyPreviousClose)}</div></div>
              <div><div className="text-[10px] text-[#929BA6]">Session high</div><div className="mt-1 font-semibold tabular-nums text-[#344054]">{quote.high ? inr(quote.high) : '—'}</div></div>
              <div><div className="text-[10px] text-[#929BA6]">Session low</div><div className="mt-1 font-semibold tabular-nums text-[#344054]">{quote.low ? inr(quote.low) : '—'}</div></div>
            </div>
          ) : data?.error ? (
            <div className="flex items-start gap-2 px-5 py-5 text-xs text-[#9F3425]"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{data.error}</div>
          ) : null}

          <div className="px-4 py-3 sm:px-6">
            <div className="mb-1 flex items-center justify-between text-[10px] text-[#8A95A1]"><span>Saved overnight snapshots</span><span>{snapshots.length} points</span></div>
            <SnapshotChart snapshots={snapshots} />
          </div>
        </article>

        <article className="flex flex-col rounded-2xl border border-[#DDE5E8] bg-[#F7F9F8] p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold tracking-[-0.02em] text-[#1E2233]">Premarket read</h2>
              <p className="mt-1 text-[11px] text-[#7E8A96]">A measured reference, not a trade signal.</p>
            </div>
            {quote && <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${biasTone(quote.price - quote.niftyPreviousClose > Math.max(5, quote.niftyPreviousClose * .001) ? 'up' : quote.price - quote.niftyPreviousClose < -Math.max(5, quote.niftyPreviousClose * .001) ? 'down' : 'flat')}`}>{biasLabel(quote.price - quote.niftyPreviousClose > Math.max(5, quote.niftyPreviousClose * .001) ? 'up' : quote.price - quote.niftyPreviousClose < -Math.max(5, quote.niftyPreviousClose * .001) ? 'down' : 'flat')}</span>}
          </div>
          <div className="mt-5 flex-1 rounded-xl border border-[#E4E9E8] bg-white p-4">
            <div className="flex items-center gap-2 text-[11px] font-medium text-[#7F8B96]"><Clock3 className="h-3.5 w-3.5" /> 9:14 snapshot</div>
            {latestPremarket ? (
              <>
                <div className="mt-2 text-2xl font-semibold tabular-nums tracking-[-0.03em] text-[#1E2233]">{inr(latestPremarket.giftPrice)}</div>
                <p className="mt-1 text-xs text-[#6F7B88]">{signed(latestPremarket.rawGapPoints)} points against prior NIFTY close</p>
                <p className="mt-3 text-[10px] text-[#98A1AB]">Saved {timeLabel(latestPremarket.capturedAt)}</p>
              </>
            ) : (
              <p className="mt-3 text-xs leading-5 text-[#75818D]">No 9:14 snapshot saved yet. The local tracker captures it automatically on weekdays.</p>
            )}
          </div>
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-[#EEF3F2] px-3 py-2.5 text-[10px] leading-4 text-[#66757C]">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#67827B]" />
            GIFT futures can trade above or below cash because of carry and contract basis. The raw point gap is context only.
          </div>
        </article>
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(330px,.9fr)]">
        <article className="overflow-hidden rounded-2xl border border-[#DDE5E8] bg-white">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#EDF0F2] px-5 py-4 sm:px-6">
            <div><h2 className="text-sm font-semibold text-[#1E2233]">9:14 direction review</h2><p className="mt-1 text-[11px] text-[#7E8A96]">Compared with the actual NIFTY cash open on matched sessions.</p></div>
            {backtest && <div className="text-right"><div className="text-[22px] font-semibold tracking-[-0.04em] tabular-nums text-[#1E2233]">{backtest.directionalAccuracy === null ? '—' : `${backtest.directionalAccuracy}%`}</div><div className="text-[10px] text-[#8994A0]">direction match · {backtest.directionalCount} calls</div></div>}
          </div>
          <div className="grid grid-cols-3 border-b border-[#EDF0F2] bg-[#FBFCFC] px-5 py-3 text-center sm:px-6">
            <div><div className="text-[10px] text-[#929BA6]">Matched days</div><div className="mt-1 text-sm font-semibold tabular-nums text-[#344054]">{backtest?.sampleCount ?? 0}</div></div>
            <div className="border-x border-[#E8ECEE]"><div className="text-[10px] text-[#929BA6]">Direction calls</div><div className="mt-1 text-sm font-semibold tabular-nums text-[#344054]">{backtest?.directionalCount ?? 0}</div></div>
            <div><div className="text-[10px] text-[#929BA6]">Correct calls</div><div className="mt-1 text-sm font-semibold tabular-nums text-[#087A55]">{backtest?.directionalCorrectCount ?? 0}</div></div>
          </div>
          <div className="max-h-[370px] overflow-auto">
            {backtest?.rows.length ? (
              <table className="w-full min-w-[590px] text-left text-[11px]">
                <thead className="sticky top-0 bg-white text-[10px] text-[#87919D]"><tr className="border-b border-[#EDF0F2]"><th className="px-4 py-2.5 font-medium">Date</th><th className="px-3 py-2.5 font-medium">GIFT @ 9:14</th><th className="px-3 py-2.5 font-medium">Indication</th><th className="px-3 py-2.5 font-medium">NIFTY open</th><th className="px-3 py-2.5 font-medium">Actual gap</th><th className="px-4 py-2.5 text-right font-medium">Result</th></tr></thead>
                <tbody>{backtest.rows.map((row) => <tr key={row.date} className="border-b border-[#F0F2F4] last:border-0"><td className="px-4 py-2.5 font-medium text-[#465363]">{new Date(`${row.date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</td><td className="px-3 py-2.5 tabular-nums text-[#465363]">{inr(row.giftAt914)}</td><td className={`px-3 py-2.5 font-semibold ${row.indicatedBias === 'up' ? 'text-[#087A55]' : row.indicatedBias === 'down' ? 'text-[#B63C2B]' : 'text-[#7C8794]'}`}>{biasLabel(row.indicatedBias)} <span className="font-normal tabular-nums">{signed(row.indicatedGap)}</span></td><td className="px-3 py-2.5 tabular-nums text-[#465363]">{inr(row.actualNiftyOpen)}</td><td className="px-3 py-2.5 tabular-nums text-[#465363]">{signed(row.actualGap)}</td><td className={`px-4 py-2.5 text-right font-semibold ${row.correct ? 'text-[#087A55]' : 'text-[#B63C2B]'}`}>{row.correct ? 'Match' : 'Miss'}</td></tr>)}</tbody>
              </table>
            ) : (
              <div className="px-6 py-9 text-center"><div className="mx-auto grid h-9 w-9 place-items-center rounded-full bg-[#F0F4F3] text-[#687A76]"><Clock3 className="h-4 w-4" /></div><p className="mt-3 text-xs font-semibold text-[#465363]">Historical 9:14 sample unavailable</p><p className="mx-auto mt-1 max-w-md text-[11px] leading-5 text-[#88939E]">Upstox minute candles and NIFTY daily opens are required. The page will show matched sessions when both feeds return them.</p></div>
            )}
          </div>
        </article>

        <article className="overflow-hidden rounded-2xl border border-[#DDE5E8] bg-white">
          <div className="flex items-center justify-between border-b border-[#EDF0F2] px-5 py-4 sm:px-6">
            <div><h2 className="text-sm font-semibold text-[#1E2233]">Overnight checkpoints</h2><p className="mt-1 text-[11px] text-[#7E8A96]">Hourly after the NSE cash close through GIFT close.</p></div>
            <span className="rounded-full bg-[#F1F5F4] px-2.5 py-1 text-[10px] font-medium text-[#63736E]">{data?.tracking?.hourlySnapshots ?? 0} saved</span>
          </div>
          <div className="max-h-[370px] overflow-auto p-3">
            {hourly.length ? hourly.map((snapshot) => (
              <div key={snapshot.id} className="flex items-center justify-between gap-3 border-b border-[#F0F2F4] px-3 py-3 last:border-0">
                <div className="min-w-0"><div className="text-xs font-semibold tabular-nums text-[#344054]">{inr(snapshot.giftPrice)}</div><div className="mt-1 text-[10px] text-[#909AA5]">{timeLabel(snapshot.capturedAt)}</div></div>
                <div className="shrink-0 text-right"><span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[9px] font-semibold ${biasTone(snapshot.bias)}`}>{snapshot.bias === 'up' ? <ArrowUpRight className="h-3 w-3" /> : snapshot.bias === 'down' ? <ArrowDownRight className="h-3 w-3" /> : null}{biasLabel(snapshot.bias)}</span><div className="mt-1 text-[10px] tabular-nums text-[#8A95A1]">{signed(snapshot.rawGapPoints)} pts vs cash close</div></div>
              </div>
            )) : <div className="px-5 py-10 text-center text-[11px] leading-5 text-[#89939E]">The local server saves hourly checkpoints automatically. The first one is at 15:45 IST on a weekday.</div>}
          </div>
          {data?.tracking && <div className="border-t border-[#EDF0F2] px-5 py-2.5 text-[10px] text-[#8C96A1]">{data.tracking.enabled ? 'Local tracking on' : 'Tracking unavailable on hosted storage'} · {data.tracking.premarketSnapshots} morning snapshots</div>}
        </article>
      </section>

      <footer className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[#E2E8E8] bg-[#F6F9F8] px-4 py-3 text-[10px] leading-4 text-[#75827F]">
        <span>Source: {data?.source ?? 'Upstox Global Index'} · provider reports about {data?.sourceDelaySeconds ?? 120}s data latency{data?.checkedAt ? ` · checked ${timeLabel(data.checkedAt)}` : ''}</span>
        <span>Raw futures-to-cash gap; contract basis is not adjusted. Historical match rate is descriptive, not a forecast guarantee.</span>
      </footer>
    </main>
  );
}
