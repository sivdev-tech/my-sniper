import 'dotenv/config';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deriveSnipperRecord,
  isSnipperTradingDate,
  nextSnipperTradingDate,
  snipperInputLevelsFromClose,
  SNIPPER_SEED,
  type SnipperRecord,
} from '../src/engine/snipper.ts';
import { snipperForecastTargetDate } from '../src/engine/marketSession.ts';
import { getIstDateKey } from '../src/engine/indicators.ts';
import { verifiedOptionSessionClose } from '../src/engine/sessionCandles.ts';
import type { Candle } from '../src/types/trading.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dbPath = path.join(root, 'data', 'snipper-records.json');

const SYMBOLS = {
  NIFTY50:   { id: 'NIFTY50',   upstoxInstrumentKey: 'NSE_INDEX|Nifty 50',   segment: 'NSE_FO|' },
  BANKNIFTY: { id: 'BANKNIFTY', upstoxInstrumentKey: 'NSE_INDEX|Nifty Bank', segment: 'NSE_FO|' },
  SENSEX:    { id: 'SENSEX',    upstoxInstrumentKey: 'BSE_INDEX|SENSEX',      segment: 'BSE_FO|' },
} as const;
type SymbolId = keyof typeof SYMBOLS;

function readDb(): SnipperRecord[] {
  if (!existsSync(dbPath)) return SNIPPER_SEED;
  try { const v = JSON.parse(readFileSync(dbPath, 'utf8')); return Array.isArray(v) ? v : SNIPPER_SEED; } catch { return SNIPPER_SEED; }
}
function writeDb(records: SnipperRecord[]) {
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const tmp = `${dbPath}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(records, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, dbPath);
}

async function upstoxJson(url: string, token: string): Promise<any> {
  const res = await fetch(url, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`Upstox HTTP ${res.status} for ${new URL(url).pathname}`);
  return res.json();
}

function parseCandles(rows: any[]): Candle[] {
  return (rows ?? []).map((r: any) => ({
    time: Math.floor(new Date(r[0]).getTime() / 1000),
    open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: Math.max(0, Math.round(r[5] ?? 0)),
  })).filter((c: Candle) => [c.time,c.open,c.high,c.low,c.close].every(Number.isFinite) && c.high >= c.low);
}

async function fetchSeries(instrumentKey: string, interval: '5m'|'1d', token: string): Promise<Candle[]> {
  const now = new Date();
  const to = now.toISOString().slice(0,10);
  const from = new Date(now.getTime() - 10*86400000).toISOString().slice(0,10);
  const enc = encodeURIComponent(instrumentKey);
  if (interval === '1d') {
    const url = `https://api.upstox.com/v2/historical-candle/${enc}/day/${to}/${from}`;
    const json = await upstoxJson(url, token);
    return parseCandles(json?.data?.candles ?? []).sort((a,b)=>a.time-b.time);
  }
  // 5m: use 1minute historical + intraday, then aggregate (same as server)
  const histUrl = `https://api.upstox.com/v2/historical-candle/${enc}/1minute/${to}/${from}`;
  const intraUrl = `https://api.upstox.com/v2/historical-candle/intraday/${enc}/1minute`;
  const [hist, intra] = await Promise.all([upstoxJson(histUrl, token).catch(()=>null), upstoxJson(intraUrl, token).catch(()=>null)]);
  const rows = [...(hist?.data?.candles ?? []), ...(intra?.data?.candles ?? [])];
  const byTime = new Map<number, Candle>();
  for (const c of parseCandles(rows)) byTime.set(c.time, c);
  const sorted = [...byTime.values()].sort((a,b)=>a.time-b.time);
  // aggregate to 5-minute buckets IST (09:15 open)
  const buckets = new Map<number, Candle>();
  for (const bar of sorted) {
    const ist = bar.time + 19800;
    const dayStart = Math.floor(ist / 86400) * 86400;
    const sec = ist - dayStart;
    const open = 9*3600 + 15*60;
    const end = 15*3600 + 45*60;
    if (sec < open || sec > end) continue;
    const since = Math.min(sec, end-1) - open;
    const bucketUtc = dayStart + open + Math.floor(since / 300) * 300 - 19800;
    const ex = buckets.get(bucketUtc);
    if (!ex) buckets.set(bucketUtc, { ...bar, time: bucketUtc });
    else { ex.high=Math.max(ex.high,bar.high); ex.low=Math.min(ex.low,bar.low); ex.close=bar.close; ex.volume+=bar.volume; }
  }
  return [...buckets.values()].sort((a,b)=>a.time-b.time);
}

function latestCompleteSession(candles: Candle[]) {
  const sessions = new Map<string, Candle[]>();
  for (const candle of candles) {
    const date = getIstDateKey(candle.time);
    const ist = new Date((candle.time + 19800) * 1000);
    const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (minute < 555 || minute > 930) continue;
    (sessions.get(date) ?? sessions.set(date, []).get(date)!).push(candle);
  }
  const eligible = [...sessions.entries()]
    .filter(([, bars]) => {
      const last = bars.reduce((m,b)=>Math.max(m,b.time),0);
      const ist = new Date((last + 19800) * 1000);
      const minute = ist.getUTCHours()*60 + ist.getUTCMinutes();
      return bars.length >= 70 && minute >= 925;
    })
    .sort(([a],[b]) => b.localeCompare(a));
  const [date, bars] = eligible[0] ?? [];
  if (!date || !bars) return null;
  const ordered = [...bars].sort((a,b)=>a.time-b.time);
  return { date, close: ordered.at(-1)!.close };
}

async function getFinalIndexOhlc(instrumentKey: string, token: string, inputDate: string) {
  // Prefer live daily OHLC when it matches the input session (same-day post-close run).
  try {
    const json = await upstoxJson(`https://api.upstox.com/v3/market-quote/ohlc?instrument_key=${encodeURIComponent(instrumentKey)}&interval=1d`, token);
    const quote = Object.values((json?.data ?? {}) as Record<string, any>).find((row: any) => row.instrument_token === instrumentKey);
    const ohlc = quote?.live_ohlc;
    const ts = Number(ohlc?.ts);
    if (json?.status === 'success' && ohlc && Number.isFinite(ts) && getIstDateKey(Math.floor(ts/1000)) === inputDate) {
      const { open, high, low, close } = ohlc;
      if ([open,high,low,close].every((v: any)=>typeof v==='number' && v>0) && high >= Math.max(open,close) && low <= Math.min(open,close)) {
        return { high: +high, low: +low, close: +close };
      }
    }
  } catch { /* fall back to historical daily candle */ }

  // Fallback: historical daily candle for the exact input date (next-day/manual rerun).
  const from = inputDate;
  const to = new Date(new Date(`${inputDate}T00:00:00+05:30`).getTime() + 3*86400000).toISOString().slice(0,10);
  const url = `https://api.upstox.com/v2/historical-candle/${encodeURIComponent(instrumentKey)}/day/${to}/${from}`;
  const json = await upstoxJson(url, token);
  const rows = (json?.data?.candles ?? []) as any[];
  const match = rows.map((r: any) => ({ ts: r[0], open:+r[1], high:+r[2], low:+r[3], close:+r[4] }))
    .find((r: any) => typeof r.ts === 'string' && r.ts.slice(0,10) === inputDate);
  if (!match || ![match.open,match.high,match.low,match.close].every((v: number)=>Number.isFinite(v) && v>0) || match.high < Math.max(match.open,match.close) || match.low > Math.min(match.open,match.close)) {
    throw new Error(`Final daily OHLC unavailable for ${inputDate}`);
  }
  return { high: match.high, low: match.low, close: match.close };
}

async function getOptionCloses(cfg: typeof SYMBOLS[SymbolId], token: string, expiry: string, ceStrike: number, peStrike: number, inputDate: string) {
  const chain = await upstoxJson(`https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(cfg.upstoxInstrumentKey)}&expiry_date=${encodeURIComponent(expiry)}`, token);
  if (chain?.status !== 'success') throw new Error('Option chain unavailable');
  const rows = chain.data ?? [];
  const callKey = rows.find((r: any) => r.strike_price === ceStrike)?.call_options?.instrument_key;
  const putKey = rows.find((r: any) => r.strike_price === peStrike)?.put_options?.instrument_key;
  if (!callKey?.startsWith(cfg.segment) || !putKey?.startsWith(cfg.segment)) throw new Error(`Contract keys unavailable ${ceStrike}/${peStrike}`);
  const [callSeries, putSeries] = await Promise.all([fetchSeries(callKey,'5m',token), fetchSeries(putKey,'5m',token)]);
  const ce = verifiedOptionSessionClose(callSeries, inputDate, expiry);
  const pe = verifiedOptionSessionClose(putSeries, inputDate, expiry);
  if (ce == null || pe == null) throw new Error(`Verified ${inputDate} option closes unavailable`);
  return { ce, pe };
}

async function resolveExpiry(cfg: typeof SYMBOLS[SymbolId], token: string, requiredDate: string) {
  const json = await upstoxJson(`https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(cfg.upstoxInstrumentKey)}`, token);
  const expiries = [...new Set(((json?.data ?? []) as any[]).map((x: any)=>x.expiry).filter((d: any)=>typeof d==='string' && d >= requiredDate))].sort();
  if (!expiries[0]) throw new Error('No future expiry');
  return expiries[0] as string;
}

async function main() {
  const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
  if (!token || /^(your_access_token|replace|changeme|xxx)/i.test(token)) {
    console.error('UPSTOX_ACCESS_TOKEN missing/invalid'); process.exit(2);
  }
  const expectedTargetDate = snipperForecastTargetDate(new Date());
  let records = readDb();
  const errors: string[] = [];
  const generated: string[] = [];

  for (const symbol of ['NIFTY50','BANKNIFTY','SENSEX'] as const) {
    const cfg = SYMBOLS[symbol];
    try {
      const candles = await fetchSeries(cfg.upstoxInstrumentKey, '5m', token);
      const input = latestCompleteSession(candles);
      if (!input || !isSnipperTradingDate(input.date)) throw new Error('No complete prior cash session');
      const date = nextSnipperTradingDate(input.date);
      if (date !== expectedTargetDate) throw new Error(`Stale input ${input.date} for target ${expectedTargetDate}`);
      const finalOhlc = await getFinalIndexOhlc(cfg.upstoxInstrumentKey, token, input.date);
      const levels = snipperInputLevelsFromClose(finalOhlc.close);
      const expiry = await resolveExpiry(cfg, token, date);
      const premiums = await getOptionCloses(cfg, token, expiry, levels.ceStrike, levels.peStrike, input.date);
      const record: SnipperRecord = {
        id: `${symbol}:${date}`, symbol, date, inputDate: input.date, expiry,
        closeSource: 'UPSTOX_DAILY_OHLC', premiumSource: 'UPSTOX_HISTORICAL_CANDLES',
        high: +finalOhlc.high.toFixed(2), low: +finalOhlc.low.toFixed(2), close: +finalOhlc.close.toFixed(2),
        fundFlow: levels.fundFlow, ceStrike: levels.ceStrike, peStrike: levels.peStrike, ce: premiums.ce, pe: premiums.pe,
      };
      const existing = records.find(r => r.id === record.id);
      const same = existing && existing.inputDate===record.inputDate && existing.close===record.close && existing.expiry===record.expiry && existing.ce===record.ce && existing.pe===record.pe && existing.fundFlow===record.fundFlow;
      if (same) { console.log(`UNCHANGED ${record.id}`); continue; }
      records = [...records.filter(r => r.id !== record.id), record].sort((a,b)=>a.date.localeCompare(b.date)||a.symbol.localeCompare(b.symbol));
      generated.push(record.id);
      console.log(`SAVED ${record.id} sniper=${deriveSnipperRecord(record).sniper}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${symbol}: ${msg}`);
      console.error(`ERROR ${symbol}: ${msg}`);
    }
  }
  if (generated.length) writeDb(records);
  console.log(JSON.stringify({ targetDate: expectedTargetDate, generated, errors, total: records.length }));
  if (errors.length && generated.length === 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
