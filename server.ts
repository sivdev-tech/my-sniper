import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { mountPairTrading } from './pairTrading';
import { mountHlcTrading } from './hlcTrading';
import { mountAlgoEngine } from './algoEngine';
import { fetchMarketNewsSentiment } from './newsService';
import dotenv from 'dotenv';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  assertLiveTradingDisabled,
  clearAuthCookies,
  isAppAuthenticated,
  isAppConfigured,
  isRequestAuthorized,
  safetyMiddleware,
  setSessionCookie,
  setUpstoxTokenCookie,
  verifyPassword,
} from './serverSafety';
import {
  DEFAULT_SNIPPER_FORMULA,
  deriveSnipperRecord,
  isSnipperFormulaId,
  isSnipperTradingDate,
  nextSnipperTradingDate,
  snipperInputLevelsFromClose,
  SNIPPER_FACTOR,
  SNIPPER_FORMULAS,
  SNIPPER_SEED,
  type SnipperFormulaId,
  type SnipperRecord,
} from './src/engine/snipper';
import type { ForecastInputEvidence, ForecastProvenance, ForecastValidationStatus } from './src/engine/fundflowOppositePremiumSniper';
import { closedHlcBars } from './src/engine/hlcReplay';
import { getIstDateKey } from './src/engine/indicators';
import {
  buildGiftPremarketBacktest,
  createGiftSnapshot,
  GIFT_NIFTY_INSTRUMENT_KEY,
  GIFT_NIFTY_SOURCE_DELAY_SECONDS,
  type GiftNiftySnapshot,
} from './src/engine/giftNifty';
import { earliestTradableOptionDate, snipperForecastTargetDate } from './src/engine/marketSession';
import { aggregateSessionCandles, verifiedOptionSessionCandle, verifiedOptionSessionClose } from './src/engine/sessionCandles';
import { UpstoxMarketFeed } from './src/engine/upstoxMarketFeed';
import { LocalTradingStore, type BrokerSessionState } from './src/engine/localStore';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const configuredEnvFilePath = process.env.NIFTYDESK_ENV_FILE?.trim();
const userEnvFilePath = path.join(homedir(), '.config', 'niftydesk', 'niftydesk.env');
const envFilePath = configuredEnvFilePath
  || (!process.env.VERCEL && existsSync(userEnvFilePath) ? userEnvFilePath : path.join(__dirname, '.env'));
const snipperDbPath = [path.join(__dirname, 'data', 'snipper-records.json'), path.join(process.cwd(), 'data', 'snipper-records.json')].find((p) => existsSync(p)) ?? path.join(__dirname, 'data', 'snipper-records.json');
const giftNiftySnapshotsPath = [path.join(__dirname, 'data', 'gift-nifty-snapshots.json'), path.join(process.cwd(), 'data', 'gift-nifty-snapshots.json')].find((p) => existsSync(p)) ?? path.join(__dirname, 'data', 'gift-nifty-snapshots.json');
const marketArchiveDir = path.join(__dirname, 'data', 'historical', 'archive');

type ArchivedMarketCandle = { time: number; open: number; high: number; low: number; close: number; volume: number };
function persistUpstoxMarketCandles(fileKey: string, metadata: Record<string, unknown>, candles: ArchivedMarketCandle[]): 'local_file' | 'hosted_ephemeral' | 'not_written' {
  if (process.env.VERCEL) return 'hosted_ephemeral';
  if (!candles.length || !/^[A-Z0-9_-]{1,80}$/.test(fileKey)) return 'not_written';
  const filePath = path.join(marketArchiveDir, `${fileKey}.json`);
  let previous: { candles?: ArchivedMarketCandle[] } = {};
  try { if (existsSync(filePath)) previous = JSON.parse(readFileSync(filePath, 'utf8')); } catch { previous = {}; }
  const merged = new Map<number, ArchivedMarketCandle>();
  for (const candle of [...(previous.candles ?? []), ...candles]) {
    if (Number.isInteger(candle.time) && [candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite) && candle.low > 0 && candle.high >= Math.max(candle.open, candle.close, candle.low) && candle.low <= Math.min(candle.open, candle.close, candle.high) && candle.volume >= 0) merged.set(candle.time, candle);
  }
  const output = { version: 1, source: 'Upstox authorized API', archivedAt: new Date().toISOString(), ...metadata, candles: [...merged.values()].sort((a, b) => a.time - b.time).slice(-5000) };
  mkdirSync(marketArchiveDir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  try { writeFileSync(tempPath, `${JSON.stringify(output)}\n`, { encoding: 'utf8', mode: 0o600 }); renameSync(tempPath, filePath); }
  catch (error) { if (existsSync(tempPath)) unlinkSync(tempPath); throw error; }
  return 'local_file';
}

function readSnipperDatabase(): SnipperRecord[] {
  if (!existsSync(snipperDbPath)) return SNIPPER_SEED;
  try {
    const records = JSON.parse(readFileSync(snipperDbPath, 'utf8')) as SnipperRecord[];
    return Array.isArray(records) ? records : SNIPPER_SEED;
  } catch {
    return SNIPPER_SEED;
  }
}

function writeSnipperDatabase(records: SnipperRecord[]) {
  mkdirSync(path.dirname(snipperDbPath), { recursive: true });
  const tempPath = `${snipperDbPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(records, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(tempPath, snipperDbPath);
  } catch (error) {
    if (existsSync(tempPath)) unlinkSync(tempPath);
    throw error;
  }
}

function readGiftNiftySnapshots(): GiftNiftySnapshot[] {
  if (!existsSync(giftNiftySnapshotsPath)) return [];
  try {
    const snapshots = JSON.parse(readFileSync(giftNiftySnapshotsPath, 'utf8')) as GiftNiftySnapshot[];
    return Array.isArray(snapshots) ? snapshots : [];
  } catch {
    return [];
  }
}

function writeGiftNiftySnapshots(snapshots: GiftNiftySnapshot[]) {
  mkdirSync(path.dirname(giftNiftySnapshotsPath), { recursive: true });
  const tempPath = `${giftNiftySnapshotsPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(snapshots, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(tempPath, giftNiftySnapshotsPath);
  } catch (error) {
    if (existsSync(tempPath)) unlinkSync(tempPath);
    throw error;
  }
}

function isSnipperRecord(value: unknown): value is SnipperRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<SnipperRecord>;
  const numeric = [record.high, record.low, record.close, record.fundFlow, record.ceStrike, record.peStrike, record.ce, record.pe];
  return typeof record.id === 'string' && typeof record.date === 'string'
    && ['NIFTY50', 'SENSEX', 'BANKNIFTY'].includes(String(record.symbol))
    && (record.inputDate === undefined || (typeof record.inputDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.inputDate)))
    && (record.expiry === undefined || (typeof record.expiry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.expiry)))
    && (record.closeSource === undefined || record.closeSource === 'UPSTOX_DAILY_OHLC')
    && (record.premiumSource === undefined || record.premiumSource === 'UPSTOX_HISTORICAL_CANDLES')
    && (record.sessionStatus === undefined || record.sessionStatus === 'trading' || record.sessionStatus === 'holiday')
    && numeric.every((number) => typeof number === 'number' && Number.isFinite(number) && number >= 0);
}

function persistUpstoxAccessToken(token: string) {
  const existing = existsSync(envFilePath) ? readFileSync(envFilePath, 'utf8') : '';
  const lines = existing.split(/\r?\n/);
  const keyLine = lines.findIndex((line) => /^\s*(?:export\s+)?UPSTOX_ACCESS_TOKEN\s*=/.test(line));
  const assignment = `UPSTOX_ACCESS_TOKEN=${JSON.stringify(token)}`;
  if (keyLine >= 0) lines[keyLine] = assignment;
  else lines.push(assignment);

  const tempPath = `${envFilePath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempPath, `${lines.join('\n').replace(/\n*$/, '')}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(tempPath, envFilePath);
  } catch (error) {
    if (existsSync(tempPath)) unlinkSync(tempPath);
    throw error;
  }
}

type SymbolId = 'NIFTY50' | 'SENSEX' | 'BANKNIFTY' | 'INDIAVIX' | 'CRUDEOIL' | 'GOLD' | 'USDINR';
type TimeframeId = '5m' | '15m' | '1h' | '1d';
type RangeId = '5d' | '1mo' | '3mo' | '6mo' | '1y';

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  volumeEstimated?: boolean;
}

interface SymbolConfig {
  id: SymbolId;
  displayName: string;
  yahooTicker: string;
  tradingViewSymbol: string;
  upstoxInstrumentKey: string;
  lotSize: number;
  tickSize: number;
  basePrice: number;
  dailyVol: number;
}

const SYMBOLS: Record<SymbolId, SymbolConfig> = {
  NIFTY50: {
    id: 'NIFTY50',
    displayName: 'NIFTY 50',
    yahooTicker: '^NSEI',
    tradingViewSymbol: 'NSE:NIFTY',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty 50',
    lotSize: 65,
    tickSize: 0.05,
    basePrice: 25280,
    dailyVol: 0.0082,
  },
  SENSEX: {
    id: 'SENSEX',
    displayName: 'BSE SENSEX',
    yahooTicker: '^BSESN',
    tradingViewSymbol: 'BSE:SENSEX',
    upstoxInstrumentKey: 'BSE_INDEX|SENSEX',
    lotSize: 20,
    tickSize: 0.05,
    basePrice: 82179,
    dailyVol: 0.0088,
  },
  BANKNIFTY: {
    id: 'BANKNIFTY',
    displayName: 'NIFTY Bank',
    yahooTicker: '^NSEBANK',
    tradingViewSymbol: 'NSE:BANKNIFTY',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty Bank',
    lotSize: 30,
    tickSize: 0.05,
    basePrice: 62977,
    dailyVol: 0.0108,
  },
  INDIAVIX: {
    id: 'INDIAVIX',
    displayName: 'India VIX',
    yahooTicker: '^INDIAVIX',
    tradingViewSymbol: 'NSE:INDIAVIX',
    upstoxInstrumentKey: 'NSE_INDEX|India VIX',
    lotSize: 1,
    tickSize: 0.01,
    basePrice: 12.66,
    dailyVol: 0.04,
  },
  CRUDEOIL: {
    id: 'CRUDEOIL',
    displayName: 'Crude Oil (WTI)',
    yahooTicker: 'CL=F',
    tradingViewSymbol: 'TVC:USOIL',
    upstoxInstrumentKey: '',
    lotSize: 100,
    tickSize: 0.01,
    basePrice: 80.93,
    dailyVol: 0.022,
  },
  GOLD: {
    id: 'GOLD',
    displayName: 'Gold Futures',
    yahooTicker: 'GC=F',
    tradingViewSymbol: 'TVC:GOLD',
    upstoxInstrumentKey: '',
    lotSize: 100,
    tickSize: 0.1,
    basePrice: 3646.7,
    dailyVol: 0.012,
  },
  USDINR: {
    id: 'USDINR',
    displayName: 'USD / INR',
    yahooTicker: 'INR=X',
    tradingViewSymbol: 'FX_IDC:USDINR',
    upstoxInstrumentKey: '',
    lotSize: 1000,
    tickSize: 0.0025,
    basePrice: 92.93,
    dailyVol: 0.0035,
  },
};

const VALID_INTERVALS: Record<TimeframeId, { minutes: number; maxRangeDays: number; upstox: string }> = {
  '5m': { minutes: 5, maxRangeDays: 55, upstox: '1minute' },
  '15m': { minutes: 15, maxRangeDays: 55, upstox: '30minute' },
  '1h': { minutes: 60, maxRangeDays: 365, upstox: '30minute' },
  '1d': { minutes: 375, maxRangeDays: 730, upstox: 'day' },
};

const VALID_RANGES: Record<RangeId, number> = {
  '5d': 5,
  '1mo': 30,
  '3mo': 90,
  '6mo': 180,
  '1y': 365,
};

function sanitizeRangeForInterval(interval: TimeframeId, requested: RangeId): RangeId {
  if (interval === '5m' && (requested === '3mo' || requested === '6mo' || requested === '1y')) {
    return '1mo';
  }
  if (interval === '15m' && (requested === '6mo' || requested === '1y')) {
    return '1mo';
  }
  return requested;
}

function maxHistoryCandles(interval: TimeframeId): number {
  if (interval === '1h') return 2600;
  if (interval === '1d') return 1500;
  return 750;
}

// In-memory caches
const historyCache = new Map<string, { expiresAt: number; payload: unknown }>();
const optionChainCache = new Map<string, { expiresAt: number; payload: unknown }>();
const contractCandleCache = new Map<string, { expiresAt: number; payload: unknown }>();
const contractMetaCache = new Map<
  string,
  { expiresAt: number; nearestExpiry: string; lotSize: number; strikeStep: number }
>();

const IST_OFFSET_SEC = 5.5 * 3600;
const INSTRUMENT_KEY_REGEX = /^(NSE_INDEX|NSE_FO|BSE_INDEX|BSE_FO)\|[A-Za-z0-9 _-]+$/;

async function resolveContractMeta(
  cfg: SymbolConfig,
  accessToken: string,
  requiredSessionDate = earliestTradableOptionDate(new Date())
): Promise<{ nearestExpiry?: string; lotSize?: number; strikeStep?: number; error?: string } | null> {
  const cacheKey = `${cfg.id}:${requiredSessionDate}`;
  const cached = contractMetaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      nearestExpiry: cached.nearestExpiry,
      lotSize: cached.lotSize,
      strikeStep: cached.strikeStep,
    };
  }
  const url = `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(
    cfg.upstoxInstrumentKey
  )}`;
  let json: {
    status?: string;
    data?: Array<{ expiry?: string; lot_size?: number; strike_price?: number }>;
  } | null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    let resp: globalThis.Response;
    try {
      resp = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!resp.ok) {
      return { error: `Upstox option contracts returned HTTP ${resp.status}. Reconnect Upstox if the access token expired.` };
    }
    json = (await resp.json()) as typeof json;
  } catch {
    return { error: 'Could not reach the Upstox option contracts endpoint.' };
  }

  const list = json?.data ?? [];
  if (list.length === 0) return { error: 'Upstox returned no option contracts for this index.' };

  const futureExpiries = Array.from(
    new Set(
      list
        .map((x) => x.expiry ?? '')
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= requiredSessionDate)
    )
  ).sort();

  const nearestExpiry = futureExpiries[0];
  if (!nearestExpiry) return { error: 'Upstox returned no current or future option expiry.' };

  const sample = list.filter((x) => x.expiry === nearestExpiry);
  const lotSize = sample.find((x) => typeof x.lot_size === 'number' && x.lot_size > 0)?.lot_size ?? cfg.lotSize;
  const strikes = Array.from(
    new Set(sample.map((x) => x.strike_price ?? 0).filter((s) => s > 0))
  ).sort((a, b) => a - b);
  let strikeStep = cfg.id === 'BANKNIFTY' || cfg.id === 'SENSEX' ? 100 : 50;
  if (strikes.length >= 2) {
    const diffs: number[] = [];
    for (let i = 1; i < Math.min(strikes.length, 30); i++) {
      const d = strikes[i] - strikes[i - 1];
      if (d > 0) diffs.push(d);
    }
    if (diffs.length > 0) strikeStep = Math.min(...diffs);
  }

  contractMetaCache.set(cacheKey, {
    expiresAt: Date.now() + 60 * 60 * 1000,
    nearestExpiry,
    lotSize,
    strikeStep,
  });
  return { nearestExpiry, lotSize, strikeStep };
}

function formatIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseUpstoxRows(rows: Array<[string, number, number, number, number, number]>): Candle[] {
  return rows
    .map((row) => ({
      time: Math.floor(new Date(row[0]).getTime() / 1000),
      open: Number(Number(row[1]).toFixed(2)),
      high: Number(Number(row[2]).toFixed(2)),
      low: Number(Number(row[3]).toFixed(2)),
      close: Number(Number(row[4]).toFixed(2)),
      volume: Math.max(0, Math.round(row[5] ?? 0)),
    }))
    .filter(
      (c) =>
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.high >= c.low
    );
}

async function fetchUpstoxJson(url: string, accessToken: string, timeoutMs = 6500): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUpstoxSeries(
  instrumentKey: string,
  interval: TimeframeId,
  range: RangeId,
  accessToken: string,
  baseVolScale = 2000,
  recoveryDate?: string
): Promise<{ candles: Candle[]; volumeEstimated: boolean; retrievedAt: string; endpoints: string[] } | null> {
  const now = new Date();
  const requestedDays = VALID_RANGES[range];
  // Use 1minute for 5m and short 15m ranges for exact NSE bar boundaries; 30minute for 1h / longer 15m
  const upstoxUnit =
    interval === '1d'
      ? 'day'
      : interval === '5m'
      ? '1minute'
      : interval === '15m' && requestedDays <= 30
      ? '1minute'
      : '30minute';

  const lookbackDays =
    upstoxUnit === '1minute'
      ? Math.min(requestedDays, 28)
      : upstoxUnit === '30minute'
      ? Math.min(requestedDays, 365)
      : requestedDays;

  const fromDate = new Date(now.getTime() - lookbackDays * 86400 * 1000);
  const toStr = recoveryDate ?? formatIsoDate(now);
  const fromStr = recoveryDate ?? formatIsoDate(fromDate);
  const encKey = encodeURIComponent(instrumentKey);

  const histUrl = `https://api.upstox.com/v2/historical-candle/${encKey}/${encodeURIComponent(
    upstoxUnit
  )}/${encodeURIComponent(toStr)}/${encodeURIComponent(fromStr)}`;
  const intraUrl =
    interval === '1d' || (recoveryDate && recoveryDate !== formatIsoDate(now))
      ? null
      : `https://api.upstox.com/v2/historical-candle/intraday/${encKey}/${encodeURIComponent(upstoxUnit)}`;

  const [histJson, intraJson] = await Promise.all([
    fetchUpstoxJson(histUrl, accessToken),
    intraUrl ? fetchUpstoxJson(intraUrl, accessToken) : Promise.resolve(null),
  ]);
  const retrievedAt = new Date().toISOString();

  const histRows =
    (histJson as { data?: { candles?: Array<[string, number, number, number, number, number]> } })?.data
      ?.candles ?? [];
  const intraRows =
    (intraJson as { data?: { candles?: Array<[string, number, number, number, number, number]> } })?.data
      ?.candles ?? [];

  const combined = [...parseUpstoxRows(histRows), ...parseUpstoxRows(intraRows)];
  if (combined.length < 5) return null;

  // Deduplicate by timestamp and sort ascending
  const byTime = new Map<number, Candle>();
  for (const c of combined) {
    byTime.set(c.time, c);
  }
  let sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);

  if (interval === '5m' && upstoxUnit === '1minute') {
    sorted = aggregateSessionCandles(sorted, 5);
    if (recoveryDate) {
      sorted = sorted.filter(bar => [0, 60, 120, 180, 240].every(offset => byTime.has(bar.time + offset)));
      return { candles: sorted, volumeEstimated: false, retrievedAt, endpoints: [histUrl, ...(intraUrl ? [intraUrl] : [])] };
    }
  } else if (interval === '15m' && upstoxUnit === '1minute') {
    sorted = aggregateSessionCandles(sorted, 15);
  } else if (interval === '1h' && upstoxUnit === '30minute') {
    sorted = aggregateSessionCandles(sorted, 60);
  }

  if (sorted.length < 5) return null;

  const isSpotIndex = instrumentKey.includes('INDEX|');
  const zeroVolCount = sorted.filter((c) => c.volume <= 0).length;
  const volumeEstimated = isSpotIndex && zeroVolCount > sorted.length * 0.4;

  if (volumeEstimated) {
    sorted.forEach((c, idx) => {
      if (c.volume <= 0) {
        c.volume = estimateProxyVolume(c, idx, baseVolScale);
        c.volumeEstimated = true;
      }
    });
  }

  return {
    candles: sorted.slice(-maxHistoryCandles(interval)),
    volumeEstimated,
    retrievedAt,
    endpoints: [histUrl, ...(intraUrl ? [intraUrl] : [])],
  };
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function normalLike(rand: () => number): number {
  // Box-Muller transform for realistic return distribution
  const u1 = Math.max(rand(), 1e-7);
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function sessionVolumeMultiplier(istMinutesFromOpen: number, intervalMinutes: number): number {
  if (intervalMinutes >= 375) return 1;
  // Classic NSE U-shaped intraday volume curve (09:15 to 15:30 IST = 375 minutes)
  const progress = Math.max(0, Math.min(1, istMinutesFromOpen / 375));
  return 0.65 + 1.35 * Math.pow(progress - 0.48, 2) * 4;
}

function estimateProxyVolume(candle: { open: number; high: number; low: number; close: number }, idx: number, baseFactor: number): number {
  const range = Math.max(candle.high - candle.low, Math.abs(candle.close - candle.open), 1.5);
  const bodyRatio = Math.abs(candle.close - candle.open) / range;
  const seasonal = 0.8 + 0.4 * Math.abs(Math.sin(idx * 0.45));
  return Math.round(range * baseFactor * (0.75 + bodyRatio * 0.6) * seasonal);
}

/**
 * Generates realistic NSE trading-session OHLCV data with multi-regime market
 * structure (trending waves, consolidation ranges, liquidity sweeps, and
 * institutional displacement impulses) when upstream market feeds are unavailable.
 */
function generateCalibratedArchive(
  cfg: SymbolConfig,
  interval: TimeframeId,
  range: RangeId
): Candle[] {
  const seedMap: Record<string, number> = {
    NIFTY50: 243501,
    SENSEX: 821793,
    BANKNIFTY: 521807,
    INDIAVIX: 126551,
    CRUDEOIL: 809311,
    GOLD: 364673,
    USDINR: 929319,
  };
  const seed =
    seedMap[cfg.id] +
    interval.charCodeAt(0) * 97 +
    range.length * 131 +
    range.charCodeAt(0) * 53;
  const rand = seededRandom(seed);

  const days = VALID_RANGES[range];
  const intervalMeta = VALID_INTERVALS[interval];
  const candles: Candle[] = [];

  // Anchor ending at a realistic recent weekday market close (15:30 IST = 10:00 UTC)
  const now = new Date();
  const endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 10, 0, 0));
  while (endDate.getUTCDay() === 0 || endDate.getUTCDay() === 6) {
    endDate.setUTCDate(endDate.getUTCDate() - 1);
  }

  // Build list of weekday sessions backwards
  const sessionDates: Date[] = [];
  const cursor = new Date(endDate);
  const targetSessions = interval === '5m' ? Math.min(days, 18) : interval === '15m' ? Math.min(days, 30) : Math.max(10, Math.round(days * 0.69));

  while (sessionDates.length < targetSessions) {
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) {
      sessionDates.push(new Date(cursor));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  sessionDates.reverse();

  let price = cfg.basePrice * (0.97 + rand() * 0.04);
  const barsPerDay = interval === '1d' ? 1 : Math.floor(375 / intervalMeta.minutes);
  const barVolPct = cfg.dailyVol / Math.sqrt(Math.max(1, barsPerDay));

  let trendRegime = rand() > 0.45 ? 1 : -1;
  let regimeBarsLeft = Math.floor(18 + rand() * 35);
  let barCounter = 0;

  for (let s = 0; s < sessionDates.length; s++) {
    const sessionDay = sessionDates[s];
    // Overnight gap on NSE open
    const gap = normalLike(rand) * cfg.dailyVol * 0.35;
    price = price * (1 + gap);

    // Occasional institutional sweep reversal at session open
    if (s > 0 && rand() < 0.25) {
      trendRegime = -trendRegime;
    }

    // 09:15 IST = 03:45 UTC
    const sessionStartUtcMs = Date.UTC(
      sessionDay.getUTCFullYear(),
      sessionDay.getUTCMonth(),
      sessionDay.getUTCDate(),
      3,
      45,
      0
    );

    for (let b = 0; b < barsPerDay; b++) {
      regimeBarsLeft--;
      if (regimeBarsLeft <= 0) {
        const roll = rand();
        trendRegime = roll < 0.38 ? 1 : roll < 0.76 ? -1 : 0;
        regimeBarsLeft = Math.floor(14 + rand() * 40);
      }

      const barTimeSec = Math.floor((sessionStartUtcMs + b * intervalMeta.minutes * 60 * 1000) / 1000);
      const drift = trendRegime * barVolPct * 0.22;

      // Occasional sharp institutional displacement or liquidity sweep wick
      const isImpulse = rand() < 0.075;
      const isSweep = rand() < 0.09;
      const impulseMult = isImpulse ? 2.15 + rand() * 0.9 : 1;

      const bodyMove = (drift + normalLike(rand) * barVolPct * impulseMult) * price;
      const open = price;
      const close = Math.max(price * 0.5, open + bodyMove);

      const baseWick = Math.abs(bodyMove) * (0.25 + rand() * 0.55) + price * barVolPct * 0.35;
      const sweepBoost = isSweep ? price * barVolPct * (1.2 + rand() * 1.1) : 0;

      const high =
        Math.max(open, close) +
        baseWick * (0.4 + rand() * 0.8) +
        (isSweep && bodyMove < 0 ? sweepBoost : 0);
      const low =
        Math.min(open, close) -
        baseWick * (0.4 + rand() * 0.8) +
        (isSweep && bodyMove >= 0 ? -sweepBoost : 0);

      const volMult = sessionVolumeMultiplier(b * intervalMeta.minutes, intervalMeta.minutes);
      const rawRange = Math.max(high - low, cfg.basePrice * 0.0004);
      const baseVolScale = cfg.id === 'BANKNIFTY' ? 1450 : 2100;
      const volume = Math.round(
        rawRange *
          baseVolScale *
          volMult *
          (isImpulse ? 1.85 : isSweep ? 1.45 : 1) *
          (0.8 + rand() * 0.45)
      );

      candles.push({
        time: barTimeSec,
        open: Number(open.toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(Math.max(100, low).toFixed(2)),
        close: Number(close.toFixed(2)),
        volume,
        volumeEstimated: true,
      });

      price = close;
      barCounter++;
      if (barCounter > 900) break;
    }
  }

  // Keep candle count responsive for instant chart + strategy compute
  return candles.slice(-maxHistoryCandles(interval));
}

async function fetchYahooHistory(
  cfg: SymbolConfig,
  interval: TimeframeId,
  range: RangeId | 'max',
  maxCandles = maxHistoryCandles(interval),
  timeoutMs = 7500
): Promise<{ candles: Candle[]; volumeEstimated: boolean } | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const encodedTicker = encodeURIComponent(cfg.yahooTicker);
    const archiveStart = range === 'max' ? Math.floor((Date.now() - 16 * 366 * 86400 * 1000) / 1000) : 0;
    const archiveEnd = Math.floor(Date.now() / 1000);
    const historyQuery = range === 'max'
      ? `interval=1d&period1=${archiveStart}&period2=${archiveEnd}`
      : `interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?${historyQuery}&includePrePost=false`;

    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NiftyDesk/1.0)',
        Accept: 'application/json',
      },
    });

    if (!resp.ok) {
      return null;
    }

    const json = (await resp.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = json.chart?.result?.[0];
    const timestamps = result?.timestamp;
    const quote = result?.indicators?.quote?.[0];
    if (!timestamps || !quote || timestamps.length < 15) {
      return null;
    }

    const rawCandles: Candle[] = [];
    let zeroVolCount = 0;

    for (let i = 0; i < timestamps.length; i++) {
      const t = timestamps[i];
      const o = quote.open?.[i];
      const h = quote.high?.[i];
      const l = quote.low?.[i];
      const c = quote.close?.[i];
      const v = quote.volume?.[i] ?? 0;

      if (
        typeof t !== 'number' ||
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c) ||
        o <= 0 ||
        h < l
      ) {
        continue;
      }

      if (v <= 0) zeroVolCount++;
      rawCandles.push({
        time: t,
        open: Number(o.toFixed(2)),
        high: Number(h.toFixed(2)),
        low: Number(l.toFixed(2)),
        close: Number(c.toFixed(2)),
        volume: Math.max(0, Math.round(v)),
      });
    }

    if (rawCandles.length < 20) {
      return null;
    }

    // Deduplicate and sort strictly ascending by timestamp (TradingView requirement)
    const seen = new Set<number>();
    const deduped: Candle[] = [];
    rawCandles.sort((a, b) => a.time - b.time);
    for (const c of rawCandles) {
      if (!seen.has(c.time)) {
        seen.add(c.time);
        deduped.push(c);
      }
    }

    // Spot NSE indices often return 0 volume on Yahoo Finance; replace with range-weighted proxy volume
    const volumeEstimated = zeroVolCount > deduped.length * 0.4;
    if (volumeEstimated) {
      const scale = cfg.id === 'BANKNIFTY' ? 1400 : 2000;
      deduped.forEach((c, idx) => {
        if (c.volume <= 0) {
          c.volume = estimateProxyVolume(c, idx, scale);
          c.volumeEstimated = true;
        }
      });
    }

    return {
      candles: deduped.slice(-maxCandles),
      volumeEstimated,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function getBaseAppUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  const forwardedHost = (req.get('x-forwarded-host') ?? '').split(',')[0].trim();
  const host = forwardedHost || req.get('host') || '';
  const forwardedProto = (req.get('x-forwarded-proto') ?? '').split(',')[0].trim();
  if (host) return `${forwardedProto || (process.env.VERCEL ? 'https' : 'http')}://${host}`;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return 'http://localhost:3000';
}

export async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', safetyMiddleware);
  const sharedBrokerStore = process.env.VERCEL ? null : new LocalTradingStore(path.join(__dirname, 'data'));
  const canonicalBrokerStatus = (status: string) => status === 'AUTH_INVALID' ? 'TOKEN_EXPIRED'
    : status.startsWith('AUTH_HTTP_429') ? 'RATE_LIMITED'
      : status === 'AUTH_UNAVAILABLE' ? 'DISCONNECTED'
        : status;
  const persistBrokerSession = (status: BrokerSessionState['status'], verified: boolean, details: Partial<BrokerSessionState> = {}) => {
    sharedBrokerStore?.saveBrokerSessionState({
      provider: 'upstox',
      status,
      canonicalStatus: canonicalBrokerStatus(status),
      verified,
      checkedAt: new Date().toISOString(),
      verifiedAt: verified ? new Date().toISOString() : details.verifiedAt ?? null,
      ...details,
    });
  };
  const brokerSession = () => sharedBrokerStore?.loadBrokerSessionState() ?? null;
  const verifiedAccessToken = () => brokerSession()?.status === 'AUTHENTICATED' ? process.env.UPSTOX_ACCESS_TOKEN?.trim() ?? '' : '';

  // Protect mutating auth/broker/algo/automation endpoints with same-origin CSRF check while
  // supporting both localhost and reverse-proxied preview hosts (iframe-safe).
  app.use(['/api/upstox', '/api/snipper', '/api/algo', '/api/automation', '/api/research', '/api/auth'], (req, res, next) => {
    const origin = req.get('origin');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && origin) {
      const forwardedHost = (req.get('x-forwarded-host') ?? '').split(',')[0].trim();
      const host = forwardedHost || (req.get('host') ?? '');
      try {
        const originHost = new URL(origin).host;
        if (host && originHost !== host) {
          res.status(403).json({ error: 'Cross-origin request blocked.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid Origin header.' });
        return;
      }
    }
    res.set('Cache-Control', 'no-store');
    next();
  });

  const loginAttempts = new Map<string, { count: number; resetAt: number }>();
  app.get('/api/auth/session', (req: Request, res: Response) => {
    res.json({ configured: isAppConfigured(), authenticated: isAppAuthenticated(req) });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const ip = req.get('x-forwarded-for')?.split(',')[0].trim() || req.ip || 'local';
    const now = Date.now();
    const attempt = loginAttempts.get(ip);
    if (attempt && attempt.resetAt > now && attempt.count >= 8) {
      res.status(429).json({ error: 'Too many login attempts. Try again later.' });
      return;
    }
    if (!verifyPassword(req.body?.password)) {
      const next = attempt && attempt.resetAt > now ? attempt.count + 1 : 1;
      loginAttempts.set(ip, { count: next, resetAt: now + 15 * 60_000 });
      res.status(401).json({ error: 'Invalid password.' });
      return;
    }
    loginAttempts.delete(ip);
    const token = setSessionCookie(res, req);
    res.json({ authenticated: true, token });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    clearAuthCookies(res, req);
    res.json({ authenticated: false });
  });

  const orderDirectory = path.join(__dirname, 'data', '.hlc-orders');
  const autoActive = mountPairTrading(app, SYMBOLS, orderDirectory);
  mountHlcTrading(app, SYMBOLS, orderDirectory, autoActive);

  let snipperRecords = readSnipperDatabase();
  let giftNiftySnapshots = readGiftNiftySnapshots();
  if (!process.env.VERCEL && !existsSync(snipperDbPath)) writeSnipperDatabase(snipperRecords);

  const snipperAutomationStatus: {
    lastAttemptAt: string | null;
    lastCompletedAt: string | null;
    lastGenerated: string[];
    lastError: string | null;
  lastStatus: 'PENDING' | 'GENERATED' | 'VERIFIED' | 'STALE' | 'READY' | 'PARTIAL' | 'BLOCKED' | null;
  lastValidationStatus: ForecastValidationStatus | null;
    targetDate: string | null;
  } = { lastAttemptAt: null, lastCompletedAt: null, lastGenerated: [], lastError: null, lastStatus: null, lastValidationStatus: null, targetDate: null };
  let snipperAutomationRunning = false;

  const latestCompleteSession = (candles: Candle[]) => {
    const sessions = new Map<string, Candle[]>();
    for (const candle of candles) {
      const date = getIstDateKey(candle.time);
      const ist = new Date((candle.time + IST_OFFSET_SEC) * 1000);
      const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      if (minute < 555 || minute > 930) continue;
      const session = sessions.get(date) ?? [];
      session.push(candle);
      sessions.set(date, session);
    }
    const eligible = [...sessions.entries()]
      .filter(([, bars]) => {
        const last = bars.reduce((latest, bar) => Math.max(latest, bar.time), 0);
        const ist = new Date((last + IST_OFFSET_SEC) * 1000);
        const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
        return bars.length >= 70 && minute >= 925;
      })
      .sort(([a], [b]) => b.localeCompare(a));
    const [date, bars] = eligible[0] ?? [];
    if (!date || !bars) return null;
    const ordered = [...bars].sort((a, b) => a.time - b.time);
    return {
      date,
      high: Math.max(...ordered.map((bar) => bar.high)),
      low: Math.min(...ordered.map((bar) => bar.low)),
      close: ordered[ordered.length - 1].close,
    };
  };

  const getVerifiedFinalIndexOhlc = async (cfg: SymbolConfig, token: string, inputDate: string) => {
    const url = `https://api.upstox.com/v3/market-quote/ohlc?instrument_key=${encodeURIComponent(cfg.upstoxInstrumentKey)}&interval=1d`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response: globalThis.Response;
    try {
      response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
    } finally { clearTimeout(timeout); }
    if (!response.ok) throw new Error(`Upstox final daily OHLC returned HTTP ${response.status}.`);
    const payload = (await response.json()) as { status?: string; data?: Record<string, { instrument_token?: string; live_ohlc?: { open?: number; high?: number; low?: number; close?: number; ts?: number } }> };
    const retrievedAt = new Date().toISOString();
    const quote = Object.values(payload.data ?? {}).find((row) => row.instrument_token === cfg.upstoxInstrumentKey);
    const ohlc = quote?.live_ohlc;
    const timestamp = Number(ohlc?.ts);
    if (payload.status !== 'success' || !ohlc || !Number.isFinite(timestamp) || getIstDateKey(Math.floor(timestamp / 1000)) !== inputDate) {
      throw new Error(`Upstox final daily OHLC is unavailable for ${inputDate}; continuous-session candle close cannot replace CAS close.`);
    }
    const { open, high, low, close } = ohlc;
    if (![open, high, low, close].every((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
      || high! < Math.max(open!, close!) || low! > Math.min(open!, close!)) {
      throw new Error('Upstox returned an invalid final daily OHLC.');
    }
    return { high: Number(high), low: Number(low), close: Number(close), brokerTimestamp: new Date(timestamp * 1000).toISOString(), retrievalTimestamp: retrievedAt, endpoint: url, selectedEvidence: { instrument_token: cfg.upstoxInstrumentKey, interval: '1d', live_ohlc: ohlc } };
  };

  const getVerifiedOptionCloses = async (
    cfg: SymbolConfig,
    token: string,
    expiry: string,
    ceStrike: number,
    peStrike: number,
    inputDate: string,
    monitoredStrike?: number
  ) => {
    const url = `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(cfg.upstoxInstrumentKey)}&expiry_date=${encodeURIComponent(expiry)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response: globalThis.Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) throw new Error(`Upstox option chain returned HTTP ${response.status}.`);
    const payload = (await response.json()) as {
      status?: string;
      data?: Array<{
        strike_price?: number;
        call_options?: { instrument_key?: string };
        put_options?: { instrument_key?: string };
      }>;
    };
    const optionChainRetrievedAt = new Date().toISOString();
    if (payload.status !== 'success') throw new Error('Upstox did not return a successful option-chain response.');
    const rows = payload.data ?? [];
    const callKey = rows.find((row) => row.strike_price === ceStrike)?.call_options?.instrument_key;
    const putKey = rows.find((row) => row.strike_price === peStrike)?.put_options?.instrument_key;
    const monitoredCeKey = monitoredStrike == null ? undefined : rows.find((row) => row.strike_price === monitoredStrike)?.call_options?.instrument_key;
    const monitoredPeKey = monitoredStrike == null ? undefined : rows.find((row) => row.strike_price === monitoredStrike)?.put_options?.instrument_key;
    const segment = cfg.id === 'SENSEX' ? 'BSE_FO|' : 'NSE_FO|';
    if (!callKey?.startsWith(segment) || !putKey?.startsWith(segment)) {
      throw new Error(`Verified ${expiry} CE/PE contract keys are unavailable at ${ceStrike}/${peStrike}.`);
    }
    const [callSeries, putSeries] = await Promise.all([
      fetchUpstoxSeries(callKey, '5m', '5d', token, 1),
      fetchUpstoxSeries(putKey, '5m', '5d', token, 1),
    ]);
    const ce = verifiedOptionSessionClose(callSeries?.candles ?? [], inputDate, expiry);
    const pe = verifiedOptionSessionClose(putSeries?.candles ?? [], inputDate, expiry);
    if (ce === null || pe === null) {
      throw new Error(`Verified ${inputDate} closing-session CE/PE candles are unavailable at ${ceStrike}/${peStrike}.`);
    }
    if (monitoredStrike != null && (!monitoredCeKey?.startsWith(segment) || !monitoredPeKey?.startsWith(segment))) {
      throw new Error(`Verified ${expiry} monitored CE/PE contract keys are unavailable at ${monitoredStrike}.`);
    }
    const ceCandle = verifiedOptionSessionCandle(callSeries?.candles ?? [], inputDate, expiry);
    const peCandle = verifiedOptionSessionCandle(putSeries?.candles ?? [], inputDate, expiry);
    const makeEvidence = (role: 'reference_ce' | 'reference_pe', instrumentKey: string, strike: number, candle: Candle, series: { retrievedAt: string; endpoints: string[] } | null): ForecastInputEvidence => ({
      role, instrumentKey, sourceSessionDate: inputDate, targetSessionDate: '', strike, expiry,
      brokerEndpoint: series?.endpoints.join(' + ') ?? 'https://api.upstox.com/v2/historical-candle', candleInterval: '5m', priceField: 'candles[][4] (close)', closingPriceMethod: 'CLOSING_SESSION_CANDLE',
      brokerTimestamp: new Date(candle.time * 1000).toISOString(), retrievalTimestamp: series?.retrievedAt ?? optionChainRetrievedAt, sourceClassification: 'UPSTOX_HISTORICAL_CANDLES',
      selectedEvidence: { candleTime: candle.time, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume },
    });
    return { ce, pe, ceInstrumentKey: callKey, peInstrumentKey: putKey, monitoredCeInstrumentKey: monitoredCeKey, monitoredPeInstrumentKey: monitoredPeKey,
      ceEvidence: ceCandle && callSeries ? makeEvidence('reference_ce', callKey, ceStrike, ceCandle, callSeries) : null,
      peEvidence: peCandle && putSeries ? makeEvidence('reference_pe', putKey, peStrike, peCandle, putSeries) : null,
    };
  };

  const runSnipperAutomation = async (): Promise<{
    status: 'PENDING' | 'GENERATED' | 'VERIFIED' | 'PARTIAL' | 'BLOCKED';
    targetDate: string | null;
    records: Array<{ symbol: string; date: string; inputDate: string; expiry?: string; close?: number; fundFlow: number; ceStrike: number; peStrike: number; ce: number; pe: number; sniper: number; referenceCeInstrumentKey?: string; referencePeInstrumentKey?: string; monitoredCeInstrumentKey?: string; monitoredPeInstrumentKey?: string; validationStatus?: ForecastValidationStatus; validationCheckedAt?: string; validationErrors?: string[]; provenance?: ForecastProvenance }>;
    errors: string[];
  }> => {
    if (process.env.VERCEL || snipperAutomationRunning) return { status: 'BLOCKED', targetDate: null, records: [], errors: ['Local worker unavailable or forecast already running.'] };
    snipperAutomationRunning = true;
    snipperAutomationStatus.lastAttemptAt = new Date().toISOString();
    snipperAutomationStatus.lastGenerated = [];
    snipperAutomationStatus.lastError = null;
    snipperAutomationStatus.lastStatus = null;
    const errors: string[] = [];
    const generated: string[] = [];
    const prepared: Array<{ symbol: string; date: string; inputDate: string; expiry?: string; close?: number; fundFlow: number; ceStrike: number; peStrike: number; ce: number; pe: number; sniper: number; referenceCeInstrumentKey?: string; referencePeInstrumentKey?: string; monitoredCeInstrumentKey?: string; monitoredPeInstrumentKey?: string; validationStatus?: ForecastValidationStatus; validationCheckedAt?: string; validationErrors?: string[]; provenance?: ForecastProvenance }> = [];
    const today = getIstDateKey(Math.floor(Date.now() / 1000));
    const expectedTargetDate = snipperForecastTargetDate(new Date());
    try {
      const token = verifiedAccessToken();
      if (!token || /^(your_access_token|replace|changeme|xxx)/i.test(token)) {
        throw new Error('Upstox session is unavailable or expired. Reconnect before verified closing prices can be used.');
      }

      for (const symbol of ['NIFTY50', 'BANKNIFTY', 'SENSEX'] as const) {
        const cfg = SYMBOLS[symbol];
        try {
          const scale = symbol === 'BANKNIFTY' ? 1400 : 2000;
          const upstox = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, '5m', '5d', token, scale);
          const input = latestCompleteSession(upstox?.candles ?? []);
          if (!input || !isSnipperTradingDate(input.date)) {
            throw new Error('No complete Upstox prior cash-session candles are available.');
          }
          const date = nextSnipperTradingDate(input.date);
          if (date !== expectedTargetDate) throw new Error(`Upstox session ${input.date} is stale; expected the latest session inputs for ${expectedTargetDate}.`);
          const id = `${symbol}:${date}`;

          const finalIndex = await getVerifiedFinalIndexOhlc(cfg, token, input.date);
          const levels = snipperInputLevelsFromClose(finalIndex.close);
          const contract = await resolveContractMeta(cfg, token, date);
          if (!contract?.nearestExpiry) {
            throw new Error(contract?.error ?? 'Upstox did not provide a current option expiry.');
          }
          const premiums = await getVerifiedOptionCloses(
            cfg, token, contract.nearestExpiry, levels.ceStrike, levels.peStrike, input.date, levels.fundFlow
          );
            const ceEvidence = premiums.ceEvidence ? { ...premiums.ceEvidence, targetSessionDate: date } : null;
            const peEvidence = premiums.peEvidence ? { ...premiums.peEvidence, targetSessionDate: date } : null;
            const provenanceInputs = ceEvidence && peEvidence ? {
              underlying: {
                role: 'underlying' as const,
                instrumentKey: cfg.upstoxInstrumentKey,
                sourceSessionDate: input.date,
                targetSessionDate: date,
                brokerEndpoint: finalIndex.endpoint,
                candleInterval: '1d' as const,
                priceField: 'data[*].live_ohlc.close',
                closingPriceMethod: 'OFFICIAL_DAILY_OHLC' as const,
                brokerTimestamp: finalIndex.brokerTimestamp,
                retrievalTimestamp: finalIndex.retrievalTimestamp,
                sourceClassification: 'UPSTOX_DAILY_OHLC',
                selectedEvidence: finalIndex.selectedEvidence,
              },
              referenceCe: ceEvidence,
              referencePe: peEvidence,
            } : null;
            const validationStatus: ForecastValidationStatus = provenanceInputs ? 'VERIFIED' : 'BLOCKED';
            const provenance: ForecastProvenance | undefined = provenanceInputs ? {
              schemaVersion: '1.0.0', referenceSessionDate: input.date, targetSessionDate: date, formulaVersion: '1.0.0',
              validationStatus, validationCheckedAt: new Date().toISOString(), validationErrors: [], inputs: provenanceInputs,
              revision: 1, originalForecastPreserved: true,
            } : undefined;
            const verifiedRecord: SnipperRecord = {
            id,
            symbol,
            date,
            inputDate: input.date,
            expiry: contract.nearestExpiry,
            closeSource: 'UPSTOX_DAILY_OHLC',
            premiumSource: 'UPSTOX_HISTORICAL_CANDLES',
            high: Number(finalIndex.high.toFixed(2)),
            low: Number(finalIndex.low.toFixed(2)),
            close: Number(finalIndex.close.toFixed(2)),
            fundFlow: levels.fundFlow,
            ceStrike: levels.ceStrike,
            peStrike: levels.peStrike,
            ce: premiums.ce,
            pe: premiums.pe,
            validationStatus,
            validationCheckedAt: provenance?.validationCheckedAt,
            validationErrors: provenance?.validationErrors,
            provenance,
            validationRevision: 1,
          };
          const existing = snipperRecords.find((record) => record.id === id);
          if (existing) {
            const matchesVerified = existing.inputDate === input.date && existing.close === verifiedRecord.close && existing.expiry === verifiedRecord.expiry && existing.premiumSource === verifiedRecord.premiumSource && existing.fundFlow === verifiedRecord.fundFlow && existing.ceStrike === verifiedRecord.ceStrike && existing.peStrike === verifiedRecord.peStrike && existing.ce === verifiedRecord.ce && existing.pe === verifiedRecord.pe && existing.validationStatus === 'VERIFIED' && Boolean(existing.provenance);
            if (matchesVerified) {
              const sniper = deriveSnipperRecord(existing).sniper;
              prepared.push({ symbol, date, inputDate: input.date, expiry: existing.expiry, close: existing.close, fundFlow: existing.fundFlow, ceStrike: existing.ceStrike, peStrike: existing.peStrike, ce: existing.ce, pe: existing.pe, sniper, referenceCeInstrumentKey: premiums.ceInstrumentKey, referencePeInstrumentKey: premiums.peInstrumentKey, monitoredCeInstrumentKey: premiums.monitoredCeInstrumentKey, monitoredPeInstrumentKey: premiums.monitoredPeInstrumentKey, validationStatus: existing.validationStatus, validationCheckedAt: existing.validationCheckedAt, validationErrors: existing.validationErrors, provenance: existing.provenance });
              continue;
            }
            const auditDir = path.join(__dirname, 'data', 'audit', 'snipper-forecast-revisions');
            mkdirSync(auditDir, { recursive: true });
            writeFileSync(path.join(auditDir, `${date}-${symbol}-${Date.now()}.json`), `${JSON.stringify({ revisedAt: new Date().toISOString(), previous: existing, verified: verifiedRecord }, null, 2)}\n`, { mode: 0o600 });
            snipperRecords = snipperRecords.map((record) => record.id === id ? verifiedRecord : record);
            writeSnipperDatabase(snipperRecords);
            generated.push(id);
            prepared.push({ symbol, date, inputDate: input.date, expiry: verifiedRecord.expiry, close: verifiedRecord.close, fundFlow: verifiedRecord.fundFlow, ceStrike: verifiedRecord.ceStrike, peStrike: verifiedRecord.peStrike, ce: verifiedRecord.ce, pe: verifiedRecord.pe, sniper: deriveSnipperRecord(verifiedRecord).sniper, referenceCeInstrumentKey: premiums.ceInstrumentKey, referencePeInstrumentKey: premiums.peInstrumentKey, monitoredCeInstrumentKey: premiums.monitoredCeInstrumentKey, monitoredPeInstrumentKey: premiums.monitoredPeInstrumentKey, validationStatus: verifiedRecord.validationStatus, validationCheckedAt: verifiedRecord.validationCheckedAt, validationErrors: verifiedRecord.validationErrors, provenance: verifiedRecord.provenance });
            continue;
          }
          snipperRecords = [...snipperRecords, verifiedRecord].sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
          writeSnipperDatabase(snipperRecords);
          generated.push(id);
          prepared.push({ symbol, date, inputDate: input.date, expiry: verifiedRecord.expiry, close: verifiedRecord.close, fundFlow: verifiedRecord.fundFlow, ceStrike: verifiedRecord.ceStrike, peStrike: verifiedRecord.peStrike, ce: verifiedRecord.ce, pe: verifiedRecord.pe, sniper: deriveSnipperRecord(verifiedRecord).sniper, referenceCeInstrumentKey: premiums.ceInstrumentKey, referencePeInstrumentKey: premiums.peInstrumentKey, monitoredCeInstrumentKey: premiums.monitoredCeInstrumentKey, monitoredPeInstrumentKey: premiums.monitoredPeInstrumentKey, validationStatus: verifiedRecord.validationStatus, validationCheckedAt: verifiedRecord.validationCheckedAt, validationErrors: verifiedRecord.validationErrors, provenance: verifiedRecord.provenance });
        } catch (error) {
          errors.push(`${symbol}: ${error instanceof Error ? error.message : 'record generation failed'}`);
        }
      }
      snipperAutomationStatus.lastGenerated = generated;
      snipperAutomationStatus.lastError = errors.length ? errors.join(' · ') : null;
      snipperAutomationStatus.lastCompletedAt = new Date().toISOString();
    const status = errors.length ? prepared.length ? 'PARTIAL' : 'BLOCKED' : prepared.length === 3 && prepared.every((record) => record.validationStatus === 'VERIFIED') ? 'VERIFIED' : prepared.length ? 'GENERATED' : 'BLOCKED';
    snipperAutomationStatus.lastStatus = status;
    snipperAutomationStatus.lastValidationStatus = prepared.length === 3 && prepared.every((record) => record.validationStatus === 'VERIFIED') ? 'VERIFIED' : prepared.length ? 'GENERATED' : 'BLOCKED';
      snipperAutomationStatus.targetDate = expectedTargetDate;
      return { status, targetDate: expectedTargetDate, records: prepared, errors };
    } catch (error) {
      snipperAutomationStatus.lastError = error instanceof Error ? error.message : 'SNIPPER automation failed.';
      snipperAutomationStatus.lastCompletedAt = new Date().toISOString();
      errors.push(snipperAutomationStatus.lastError);
      snipperAutomationStatus.lastStatus = 'BLOCKED';
      snipperAutomationStatus.targetDate = expectedTargetDate;
      return { status: 'BLOCKED', targetDate: expectedTargetDate, records: prepared, errors };
    } finally {
      snipperAutomationRunning = false;
    }
  };

  let giftTrackerLastError: string | null = null;
  let giftOverviewCache: { expiresAt: number; payload: Record<string, unknown> } | null = null;
  let giftCaptureRunning = false;

  const fetchGiftNiftyQuote = async () => {
    const token = verifiedAccessToken();
    if (!token || /^(your_access_token|replace|changeme|xxx)/i.test(token)) {
      throw new Error('Connect Upstox to load GIFT Nifty market data.');
    }
    const keys = `${GIFT_NIFTY_INSTRUMENT_KEY},NSE_INDEX|Nifty 50`;
    const raw = await fetchUpstoxJson(
      `https://api.upstox.com/v3/market-quote/quotes?instrument_key=${encodeURIComponent(keys)}`,
      token,
      6500
    ) as {
      status?: string;
      data?: Record<string, {
        instrument_token?: string;
        symbol?: string;
        last_price?: number;
        prev_close_price?: number;
        net_change?: number;
        timestamp?: string;
        last_trade_time?: string | number;
        ohlc?: { open?: number; high?: number; low?: number; close?: number };
      }>;
    } | null;
    if (raw?.status !== 'success' || !raw.data) throw new Error('Upstox could not return GIFT Nifty quotes.');
    const rows = Object.entries(raw.data);
    const findQuote = (key: string, symbolMatch: RegExp) => rows.find(([entryKey, quote]) =>
      quote.instrument_token === key || entryKey === key.replace('|', ':') || symbolMatch.test(quote.symbol ?? '')
    )?.[1];
    const gift = findQuote(GIFT_NIFTY_INSTRUMENT_KEY, /SGX\s*NIFTY|GIFT\s*NIFTY/i);
    const nifty = findQuote('NSE_INDEX|Nifty 50', /NIFTY\s*50/i);
    if (!gift || !nifty || typeof gift.last_price !== 'number' || gift.last_price <= 0) {
      throw new Error('Upstox returned no usable GIFT Nifty or NIFTY 50 quote.');
    }
    const niftyPreviousClose = Number(nifty.prev_close_price ?? nifty.ohlc?.close ?? 0);
    const giftPreviousClose = Number(gift.prev_close_price ?? gift.ohlc?.close ?? 0);
    if (niftyPreviousClose <= 0 || giftPreviousClose <= 0) {
      throw new Error('Prior session close is missing from the Upstox quote.');
    }
    const timestamp = gift.timestamp ?? new Date().toISOString();
    const rawTradeTime = gift.last_trade_time;
    let exchangeTimestamp: string | undefined;
    if (typeof rawTradeTime === 'number' && Number.isFinite(rawTradeTime)) {
      const ms = rawTradeTime < 1_000_000_000_000 ? rawTradeTime * 1000 : rawTradeTime;
      exchangeTimestamp = new Date(ms).toISOString();
    } else if (typeof rawTradeTime === 'string' && Number.isFinite(Date.parse(rawTradeTime))) {
      exchangeTimestamp = new Date(rawTradeTime).toISOString();
    }
    return {
      price: Number(gift.last_price.toFixed(2)),
      previousClose: giftPreviousClose,
      niftyPreviousClose,
      open: Number((gift.ohlc?.open ?? 0).toFixed(2)),
      high: Number((gift.ohlc?.high ?? 0).toFixed(2)),
      low: Number((gift.ohlc?.low ?? 0).toFixed(2)),
      netChange: Number((gift.net_change ?? (gift.last_price - giftPreviousClose)).toFixed(2)),
      exchangeTimestamp,
      quoteTimestamp: timestamp,
      source: 'upstox_global_index',
      sourceDelaySeconds: GIFT_NIFTY_SOURCE_DELAY_SECONDS,
    };
  };

  const captureGiftSnapshot = async (kind: 'hourly' | 'premarket', slot: string) => {
    if (giftCaptureRunning) return;
    const id = `${slot}:${kind}`;
    if (giftNiftySnapshots.some((snapshot) => snapshot.id === id)) return;
    giftCaptureRunning = true;
    try {
      const quote = await fetchGiftNiftyQuote();
      const now = new Date();
      const capturedAt = now.toISOString();
      const sessionDate = getIstDateKey(Math.floor(now.getTime() / 1000));
      const snapshot = createGiftSnapshot({
        id,
        capturedAt,
        sessionDate,
        kind,
        giftPrice: quote.price,
        giftPreviousClose: quote.previousClose,
        niftyPreviousClose: quote.niftyPreviousClose,
        exchangeTimestamp: quote.exchangeTimestamp,
      });
      giftNiftySnapshots = [...giftNiftySnapshots, snapshot].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
      writeGiftNiftySnapshots(giftNiftySnapshots);
      giftTrackerLastError = null;
    } catch (error) {
      giftTrackerLastError = error instanceof Error ? error.message : 'GIFT Nifty tracking failed.';
    } finally {
      giftCaptureRunning = false;
    }
  };

  const giftTrackerSlotNow = () => {
    const local = new Date(Date.now() + IST_OFFSET_SEC * 1000);
    const weekday = local.getUTCDay();
    if (weekday === 0 || weekday === 6) return null;
    const hour = local.getUTCHours();
    const minute = local.getUTCMinutes();
    const date = formatIsoDate(local);
    if (hour === 9 && minute === 14) return { kind: 'premarket' as const, slot: `${date}:09:14` };
    if (minute === 45 && (hour >= 15 || hour <= 2)) {
      return { kind: 'hourly' as const, slot: `${date}:${String(hour).padStart(2, '0')}:45` };
    }
    return null;
  };
  if (!process.env.VERCEL) {
    const timer = setInterval(() => {
      const slot = giftTrackerSlotNow();
      if (slot) void captureGiftSnapshot(slot.kind, slot.slot);
    }, 15_000);
    timer.unref();
  }

  // Keep one broker market stream in the Node process. Browser tabs consume
  // compact local SSE updates from this cache instead of opening broker feeds.
  const marketFeed = new UpstoxMarketFeed(() => verifiedAccessToken());

  mountAlgoEngine(app, {
    symbols: SYMBOLS,
    dataDirectory: path.join(__dirname, 'data'),
    getCandles: async (sym, interval) => {
      const cfg = SYMBOLS[sym];
      const token = verifiedAccessToken();
      const scale = cfg.id === 'BANKNIFTY' ? 1400 : 2000;
      if (token) {
        const upstox = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, interval, '5d', token, scale);
        if (upstox && upstox.candles.length >= 20) {
          return { candles: upstox.candles, source: 'upstox_live' };
        }
      }
      const yahoo = await fetchYahooHistory(cfg, interval, '5d');
      if (yahoo && yahoo.candles.length >= 20) {
        return { candles: yahoo.candles, source: 'yahoo_live' };
      }
      return { candles: [], source: 'unavailable' };
    },
    getRangeCandles: async (sym, interval, range) => {
      const cfg = SYMBOLS[sym];
      const token = verifiedAccessToken();
      const scale = cfg.id === 'BANKNIFTY' ? 1400 : 2000;
      if (token) {
        const upstox = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, interval, range, token, scale);
        if (upstox && upstox.candles.length >= 30) {
          return { candles: upstox.candles, source: 'upstox_live' };
        }
      }
      const yahoo = await fetchYahooHistory(cfg, interval, range);
      if (yahoo && yahoo.candles.length >= 30) {
        return { candles: yahoo.candles, source: 'yahoo_live' };
      }
      return { candles: generateCalibratedArchive(cfg, interval, range), source: 'calibrated_archive' };
    },
    getContractCandles: async (instrumentKey, interval, recoveryDate) => {
      const token = verifiedAccessToken();
      if (!token || !INSTRUMENT_KEY_REGEX.test(instrumentKey)) return { candles: [], source: 'unavailable' };
      const series = await fetchUpstoxSeries(instrumentKey, interval, '5d', token, 1, recoveryDate);
      return series?.candles?.length ? { candles: series.candles, source: 'upstox_live' } : { candles: [], source: 'unavailable' };
    },
    getOptionQuote: async (instrumentKey) => {
      const token = verifiedAccessToken();
      if (!token || !INSTRUMENT_KEY_REGEX.test(instrumentKey)) return { price: 0, source: 'unavailable', time: 0, fresh: false };
      marketFeed.ensure(instrumentKey, 'full');
      const cached = marketFeed.quote(instrumentKey);
      if (cached) return { price: cached.price, source: 'upstox_live', time: cached.time, fresh: cached.fresh };
      const payload = await fetchUpstoxJson(
        `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(instrumentKey)}`,
        token,
      );
      const quoteRows = payload && typeof payload === 'object' && 'data' in payload ? (payload as { data?: Record<string, { instrument_token?: string; last_price?: number; timestamp?: string }> }).data : undefined;
      const quote = quoteRows ? Object.values(quoteRows).find((row) => row.instrument_token === instrumentKey) : undefined;
      const time = quote?.timestamp ? Math.floor(Date.parse(quote.timestamp) / 1000) : 0;
      const age = Date.now() / 1000 - time;
      return { price: Number(quote?.last_price ?? 0), source: quote ? 'upstox_live' : 'unavailable', time, fresh: Boolean(quote?.last_price && Number.isFinite(age) && age >= -5 && age <= 2) };
    },
    getLiveOptionQuote: async (instrumentKey) => {
      if (!verifiedAccessToken() || !INSTRUMENT_KEY_REGEX.test(instrumentKey)) return null;
      marketFeed.ensure(instrumentKey, 'full');
      return marketFeed.quote(instrumentKey);
    },
    getSnipperRecords: () => snipperRecords,
    runSnipperForecast: runSnipperAutomation,
    getPairAutoArmedSymbol: () => autoActive.getArmedSymbol(),
    stopPairAuto: () => autoActive.stop(),
  });

  const requestKeys = (value: unknown): string[] => {
    const raw = Array.isArray(value) ? value.join(',') : String(value ?? '');
    return raw.split(',').map((key) => key.trim()).filter(Boolean);
  };

  // Local compact stream consumed by the terminal and Outcomes page.
  app.get('/api/market-feed/stream', (req: Request, res: Response) => {
    const keys = requestKeys(req.query.keys);
    const mode = String(req.query.mode ?? 'ltpc') === 'full' ? 'full' : 'ltpc';
    if (!keys.length) {
      res.status(400).json({ error: 'At least one instrument key is required.' });
      return;
    }
    res.status(200);
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const clientId = randomUUID();
    const send = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    const unregister = marketFeed.register(clientId, keys, mode, send);
    const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': heartbeat\n\n'); }, 15_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      unregister();
    });
  });

  // Quote snapshot for short browser interruptions. The Node process owns the
  // only broker REST fallback; browsers read the shared cache instead of
  // multiplying Upstox requests across tabs.
  app.get('/api/market-feed/quotes', async (req: Request, res: Response) => {
    const keys = requestKeys(req.query.keys).filter((key) => INSTRUMENT_KEY_REGEX.test(key)).slice(0, 100);
    if (!keys.length) {
      res.status(400).json({ error: 'At least one valid instrument key is required.' });
      return;
    }
    marketFeed.ensureMany(keys, 'ltpc');
    const latest = marketFeed.snapshot(keys);
    res.set('Cache-Control', 'no-store');
    res.json({ type: 'ticks', ticks: latest, checkedAt: new Date().toISOString(), feed: marketFeed.status() });
  });

  app.get('/api/market-feed/status', (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json(marketFeed.status());
  });

  app.get('/api/algo/feeds', async (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const token = verifiedAccessToken();
    const ids: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX'];
    const feeds = await Promise.all(
      ids.map(async (id) => {
        const cfg = SYMBOLS[id];
        const scale = id === 'BANKNIFTY' ? 1400 : 2000;
        if (token) {
          const up = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, '5m', '5d', token, scale);
          if (up && up.candles.length >= 10) {
            return {
              symbol: id,
              displayName: cfg.displayName,
              lotSize: cfg.lotSize,
              source: 'upstox_live',
              candles: up.candles.length,
              lastTime: up.candles[up.candles.length - 1].time,
              lastClose: up.candles[up.candles.length - 1].close,
            };
          }
        }
        const yh = await fetchYahooHistory(cfg, '5m', '5d');
        if (yh && yh.candles.length >= 10) {
          return {
            symbol: id,
            displayName: cfg.displayName,
            lotSize: cfg.lotSize,
            source: 'yahoo_live',
            candles: yh.candles.length,
            lastTime: yh.candles[yh.candles.length - 1].time,
            lastClose: yh.candles[yh.candles.length - 1].close,
          };
        }
        return {
          symbol: id,
          displayName: cfg.displayName,
          lotSize: cfg.lotSize,
          source: 'unavailable',
          candles: 0,
          lastTime: null,
          lastClose: null,
        };
      })
    );
    res.json({ feeds, checkedAt: new Date().toISOString() });
  });

  app.get('/api/snipper/records', (_req: Request, res: Response) => {
    res.json({ records: snipperRecords, durableStorage: !process.env.VERCEL });
  });

  app.get('/api/snipper/automation', (_req: Request, res: Response) => {
    const localFileStorage = !process.env.VERCEL;
    const targetDate = snipperForecastTargetDate(new Date());
    const savedTargetRecords = snipperRecords.filter((record) => record.date === targetDate);
    const savedStatus = savedTargetRecords.length === 3 && savedTargetRecords.every((record) => record.validationStatus === 'VERIFIED')
      ? 'VERIFIED'
      : savedTargetRecords.length ? 'GENERATED' : null;
    const savedValidationStatus = savedTargetRecords.length === 3 && savedTargetRecords.every((record) => record.validationStatus === 'VERIFIED')
      ? 'VERIFIED'
      : savedTargetRecords.length ? 'GENERATED' : null;
    res.json({
      enabled: localFileStorage,
      storage: localFileStorage ? 'local-file' : 'unavailable',
      schedule: localFileStorage ? 'Daily after 20:05 IST; the next verified trading session is selected from the exchange calendar. The shared fenced worker recovers a missed same-day job after restart.' : null,
      telegramConfigured: process.env.TELEGRAM_ENABLED === 'true' && Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()),
      formula: 'Fundflow = nearest 100 to prior session close; CE = Fundflow + 100; PE = Fundflow - 100; SNIPER = (CE premium + PE premium) / 2.',
      tokenConfigured: Boolean(
        process.env.UPSTOX_ACCESS_TOKEN?.trim()
        && !/^(your_access_token|replace|changeme|xxx)/i.test(process.env.UPSTOX_ACCESS_TOKEN.trim())
      ),
      running: snipperAutomationRunning,
      ...snipperAutomationStatus,
      lastStatus: snipperAutomationStatus.lastStatus ?? savedStatus,
      lastValidationStatus: snipperAutomationStatus.lastValidationStatus ?? savedValidationStatus,
      targetDate: snipperAutomationStatus.targetDate ?? (savedStatus ? targetDate : null),
      lastGenerated: snipperAutomationStatus.lastGenerated.length ? snipperAutomationStatus.lastGenerated : savedTargetRecords.map((record) => record.id),
    });
  });

  app.post('/api/snipper/validate', async (req: Request, res: Response) => {
    if (!isRequestAuthorized(req)) { res.status(401).json({ error: 'Application login required to validate forecast provenance.' }); return; }
    try {
      const result = await runSnipperAutomation();
      res.set('Cache-Control', 'no-store').json({
        ...result,
        validationOnly: true,
        note: 'The original forecast is retained in the audit revision when new broker evidence is attached.',
      });
    } catch (error) {
      res.status(500).json({ status: 'BLOCKED', errors: [error instanceof Error ? error.message : 'Forecast validation failed.'] });
    }
  });

  app.get('/api/gift-nifty/overview', async (_req: Request, res: Response) => {
    const localTrackingEnabled = !process.env.VERCEL;
    const cached = giftOverviewCache;
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    try {
      const quote = await fetchGiftNiftyQuote();
      const token = verifiedAccessToken();
      const istNow = new Date(Date.now() + IST_OFFSET_SEC * 1000);
      const toDate = formatIsoDate(istNow);
      const fromDate = formatIsoDate(new Date(istNow.getTime() - 30 * 86400 * 1000));
      const instrument = encodeURIComponent(GIFT_NIFTY_INSTRUMENT_KEY);
      const [historyRaw, intradayRaw, niftySeries, yahooNifty] = await Promise.all([
        fetchUpstoxJson(
          `https://api.upstox.com/v3/historical-candle/${instrument}/minutes/1/${toDate}/${fromDate}`,
          token,
          9000
        ),
        fetchUpstoxJson(
          `https://api.upstox.com/v3/historical-candle/intraday/${instrument}/minutes/1`,
          token,
          9000
        ),
        fetchUpstoxSeries(SYMBOLS.NIFTY50.upstoxInstrumentKey, '1d', '1mo', token),
        fetchYahooHistory(SYMBOLS.NIFTY50, '1d', '1mo'),
      ]);
      const historyRows = (historyRaw as { status?: string; data?: { candles?: Array<[string, number, number, number, number, number]> } } | null)?.data?.candles ?? [];
      const intradayRows = (intradayRaw as { status?: string; data?: { candles?: Array<[string, number, number, number, number, number]> } } | null)?.data?.candles ?? [];
      const giftMinuteCandles = parseUpstoxRows([...historyRows, ...intradayRows]);
      const niftyDailyCandles = niftySeries?.candles?.length ? niftySeries.candles : yahooNifty?.candles ?? [];
      const historicalRows = buildGiftPremarketBacktest(giftMinuteCandles, niftyDailyCandles);
      const directionalRows = historicalRows.filter((row) => row.indicatedBias !== 'flat');
      const correctDirectional = directionalRows.filter((row) => row.indicatedBias === row.actualBias).length;
      const tracking = {
        enabled: localTrackingEnabled,
        storage: localTrackingEnabled ? 'local-file' : 'unavailable',
        lastError: giftTrackerLastError,
        lastCapturedAt: giftNiftySnapshots.at(-1)?.capturedAt ?? null,
        hourlySnapshots: giftNiftySnapshots.filter((snapshot) => snapshot.kind === 'hourly').length,
        premarketSnapshots: giftNiftySnapshots.filter((snapshot) => snapshot.kind === 'premarket').length,
      };
      const payload = {
        connected: true,
        quote,
        source: 'Upstox Global Index',
        sourceDelaySeconds: GIFT_NIFTY_SOURCE_DELAY_SECONDS,
        tracking,
        snapshots: giftNiftySnapshots.slice(-72).reverse(),
        backtest: {
          rows: historicalRows.slice(0, 20),
          sampleCount: historicalRows.length,
          correctCount: historicalRows.filter((row) => row.correct).length,
          directionalCount: directionalRows.length,
          directionalCorrectCount: correctDirectional,
          directionalAccuracy: directionalRows.length ? Number((correctDirectional / directionalRows.length * 100).toFixed(1)) : null,
        },
        checkedAt: new Date().toISOString(),
      };
      giftOverviewCache = { expiresAt: Date.now() + 45_000, payload };
      res.set('Cache-Control', 'no-store');
      res.json(payload);
    } catch (error) {
      res.status(503).json({
        connected: false,
        error: error instanceof Error ? error.message : 'Unable to load GIFT Nifty data.',
        tracking: {
          enabled: localTrackingEnabled,
          storage: localTrackingEnabled ? 'local-file' : 'unavailable',
          lastError: giftTrackerLastError,
          lastCapturedAt: giftNiftySnapshots.at(-1)?.capturedAt ?? null,
          hourlySnapshots: giftNiftySnapshots.filter((snapshot) => snapshot.kind === 'hourly').length,
          premarketSnapshots: giftNiftySnapshots.filter((snapshot) => snapshot.kind === 'premarket').length,
        },
        snapshots: giftNiftySnapshots.slice(-72).reverse(),
        backtest: { rows: [], sampleCount: 0, correctCount: 0, directionalCount: 0, directionalCorrectCount: 0, directionalAccuracy: null },
      });
    }
  });

  app.get('/api/snipper/level-stats', async (req: Request, res: Response) => {
    const rawSym = String(req.query.symbol ?? 'NIFTY50').toUpperCase();
    const symbolId: SymbolId =
      rawSym === 'BANKNIFTY' || rawSym === 'SENSEX' ? rawSym : 'NIFTY50';
    const rawFormula = String(req.query.formula ?? DEFAULT_SNIPPER_FORMULA);
    const activeFormula: SnipperFormulaId = isSnipperFormulaId(rawFormula)
      ? rawFormula
      : DEFAULT_SNIPPER_FORMULA;
    const cfg = SYMBOLS[symbolId];

    try {
      let source = 'unavailable';
      let rawCandles: Candle[] = [];
      const token = verifiedAccessToken();
      const scale = symbolId === 'BANKNIFTY' ? 1400 : 2000;
      if (token) {
        const up = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, '15m', '1mo', token, scale);
        if (up && up.candles.length >= 25) {
          rawCandles = up.candles;
          source = 'upstox_live';
        }
      }
      if (rawCandles.length < 25) {
        const yh = await fetchYahooHistory(cfg, '15m', '1mo');
        if (yh && yh.candles.length >= 25) {
          rawCandles = yh.candles;
          source = 'yahoo_live';
        }
      }

      const bars = closedHlcBars(rawCandles);
      const byDate = new Map<string, Candle[]>();
      for (const bar of bars) {
        const k = getIstDateKey(bar.time);
        const arr = byDate.get(k) ?? [];
        arr.push(bar);
        byDate.set(k, arr);
      }

      const symRecords = snipperRecords
        .filter((r) => r.symbol === symbolId)
        .sort((a, b) => a.date.localeCompare(b.date));

      let matched = 0;
      let touchH2 = 0;
      let touchH1 = 0;
      let touchL2 = 0;
      let touchL1 = 0;
      let rejectH1 = 0;
      let rejectL1 = 0;
      let closeInsideOuter = 0;
      let breakH2Count = 0;
      let breakH2ToH1 = 0;
      let breakL2Count = 0;
      let breakL2ToL1 = 0;
      const perDate: Record<
        string,
        {
          dayHigh: number;
          dayLow: number;
          dayClose: number;
          hitH2: boolean;
          hitH1: boolean;
          hitL2: boolean;
          hitL1: boolean;
        }
      > = {};

      for (const rec of symRecords) {
        const dayBars = byDate.get(rec.date);
        if (!dayBars || dayBars.length < 10) continue;
        matched++;
        const lv = deriveSnipperRecord(rec, SNIPPER_FACTOR, activeFormula);
        const dayHigh = Math.max(...dayBars.map((b) => b.high));
        const dayLow = Math.min(...dayBars.map((b) => b.low));
        const dayClose = dayBars[dayBars.length - 1].close;
        const hitH2 = dayHigh >= lv.high2;
        const hitH1 = dayHigh >= lv.high1;
        const hitL2 = dayLow <= lv.low2;
        const hitL1 = dayLow <= lv.low1;

        if (hitH2) touchH2++;
        if (hitH1) {
          touchH1++;
          if (dayClose < lv.high1) rejectH1++;
        }
        if (hitL2) touchL2++;
        if (hitL1) {
          touchL1++;
          if (dayClose > lv.low1) rejectL1++;
        }
        if (dayClose >= lv.low1 && dayClose <= lv.high1) closeInsideOuter++;

        const brkH2 = dayBars.findIndex((b) => b.close > lv.high2);
        if (brkH2 >= 0 && brkH2 < dayBars.length - 2) {
          breakH2Count++;
          if (dayBars.slice(brkH2 + 1).some((b) => b.high >= lv.high1)) breakH2ToH1++;
        }
        const brkL2 = dayBars.findIndex((b) => b.close < lv.low2);
        if (brkL2 >= 0 && brkL2 < dayBars.length - 2) {
          breakL2Count++;
          if (dayBars.slice(brkL2 + 1).some((b) => b.low <= lv.low1)) breakL2ToL1++;
        }

        perDate[rec.date] = {
          dayHigh: Number(dayHigh.toFixed(2)),
          dayLow: Number(dayLow.toFixed(2)),
          dayClose: Number(dayClose.toFixed(2)),
          hitH2,
          hitH1,
          hitL2,
          hitL1,
        };
      }

      const matchedRecs = symRecords.filter((rec) => {
        const dayBars = byDate.get(rec.date);
        return Boolean(dayBars && dayBars.length >= 10);
      });
      const splitIdx = Math.floor((matchedRecs.length * 2) / 3);
      const splitDate = matchedRecs[splitIdx]?.date ?? '2026-12-17';
      const slipPts = symbolId === 'NIFTY50' ? 3 : symbolId === 'BANKNIFTY' ? 8 : symbolId === 'SENSEX' ? 10 : 3;
      const pct = (n: number, d: number) => (d > 0 ? Number(((n / d) * 100).toFixed(0)) : 0);

      const formulaOrder: SnipperFormulaId[] = ['snipper_2611', 'classic_pivot', 'hybrid_2611', 'original_2611'];
      const formulaComparison = formulaOrder.map((fid) => {
        let trades = 0;
        let wins = 0;
        let totalR = 0;
        let netR = 0;
        let trainR = 0;
        let holdoutR = 0;
        let trainTrades = 0;
        let holdoutTrades = 0;
        let netPoints = 0;
        let rrSum = 0;
        let bothInner = 0;
        let closeIn = 0;

        for (const rec of matchedRecs) {
          const dayBars = byDate.get(rec.date)!;
          const lv = deriveSnipperRecord(rec, SNIPPER_FACTOR, fid);
          const dayHigh = Math.max(...dayBars.map((b) => b.high));
          const dayLow = Math.min(...dayBars.map((b) => b.low));
          const dayClose = dayBars[dayBars.length - 1].close;
          if (dayHigh >= lv.high2 && dayLow <= lv.low2) bothInner++;
          if (dayClose >= lv.low1 && dayClose <= lv.high1) closeIn++;

          let trade: { dir: 1 | -1; entry: number; stop: number; target: number; idx: number } | null = null;
          for (let i = 0; i < dayBars.length - 1; i++) {
            const b = dayBars[i];
            if (b.close > lv.high2 && b.close < lv.high1) {
              trade = { dir: 1, entry: b.close, stop: lv.center, target: lv.high1, idx: i };
              break;
            }
            if (b.close < lv.low2 && b.close > lv.low1) {
              trade = { dir: -1, entry: b.close, stop: lv.center, target: lv.low1, idx: i };
              break;
            }
          }
          if (!trade) continue;
          const risk = Math.abs(trade.entry - trade.stop);
          const reward = Math.abs(trade.target - trade.entry);
          if (risk <= 1) continue;
          rrSum += reward / risk;

          let exit = dayClose;
          for (let j = trade.idx + 1; j < dayBars.length; j++) {
            const b = dayBars[j];
            if (trade.dir === 1) {
              if (b.low <= trade.stop) { exit = trade.stop; break; }
              if (b.high >= trade.target) { exit = trade.target; break; }
            } else {
              if (b.high >= trade.stop) { exit = trade.stop; break; }
              if (b.low <= trade.target) { exit = trade.target; break; }
            }
          }
          const pts = trade.dir === 1 ? exit - trade.entry : trade.entry - exit;
          const nPts = pts - slipPts;
          const rMult = pts / risk;
          const nR = nPts / risk;
          trades++;
          if (pts > 0) wins++;
          totalR += rMult;
          netR += nR;
          netPoints += nPts;
          if (rec.date < splitDate) {
            trainR += nR;
            trainTrades++;
          } else {
            holdoutR += nR;
            holdoutTrades++;
          }
        }

        return {
          formula: fid,
          label: SNIPPER_FORMULAS[fid].shortLabel,
          trades,
          winRate: pct(wins, trades),
          avgRR: trades > 0 ? Number((rrSum / trades).toFixed(2)) : 0,
          totalR: Number(totalR.toFixed(1)),
          netR: Number(netR.toFixed(1)),
          trainR: Number(trainR.toFixed(1)),
          holdoutR: Number(holdoutR.toFixed(1)),
          trainTrades,
          holdoutTrades,
          netPoints: Number(netPoints.toFixed(0)),
          bothInnerPct: pct(bothInner, matchedRecs.length),
          closeInsidePct: pct(closeIn, matchedRecs.length),
        };
      });

      const lastClose = bars.length > 0 ? bars[bars.length - 1].close : null;

      res.json({
        symbol: symbolId,
        formula: activeFormula,
        splitDate,
        source,
        matched,
        lastClose,
        stats: {
          touchH2,
          touchH2Pct: pct(touchH2, matched),
          touchH1,
          touchH1Pct: pct(touchH1, matched),
          touchL2,
          touchL2Pct: pct(touchL2, matched),
          touchL1,
          touchL1Pct: pct(touchL1, matched),
          rejectH1,
          rejectL1,
          closeInsideOuter,
          closeInsideOuterPct: pct(closeInsideOuter, matched),
          breakH2Count,
          breakH2ToH1,
          breakH2ToH1Pct: pct(breakH2ToH1, breakH2Count),
          breakL2Count,
          breakL2ToL1,
          breakL2ToL1Pct: pct(breakL2ToL1, breakL2Count),
        },
        formulaComparison,
        perDate,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to compute level stats.' });
    }
  });

  app.put('/api/snipper/records', (req: Request, res: Response) => {
    const records = (req.body as { records?: unknown })?.records;
    if (!Array.isArray(records) || records.length > 20000 || !records.every(isSnipperRecord)) {
      res.status(400).json({ error: 'Records must be a valid SNIPPER record array.' });
      return;
    }
    const ids = new Set<string>();
    for (const record of records) {
      if (ids.has(record.id) || record.id !== `${record.symbol}:${record.date}` || record.high < record.low) {
        res.status(400).json({ error: 'SNIPPER record IDs must be unique and match symbol/date; high must be at least low.' });
        return;
      }
      ids.add(record.id);
    }
    try {
      writeSnipperDatabase(records);
      snipperRecords = records;
      res.json({ saved: records.length });
    } catch {
      res.status(500).json({ error: 'Could not persist SNIPPER records.' });
    }
  });

  app.post('/api/snipper/backfill-december', (_req: Request, res: Response) => {
    const records = snipperRecords.filter((record) => record.date >= '2026-12-01' && record.date <= '2026-12-31');
    res.json({
      imported: records.length,
      skippedExisting: 0,
      skippedMissing: [],
      records: snipperRecords,
      source: 'saved-exchange-history',
    });
  });

  app.post('/api/snipper/restore-all', (_req: Request, res: Response) => {
    const backupPath = path.join(__dirname, 'data', 'snipper-records.backup.json');
    let baseline: SnipperRecord[] = SNIPPER_SEED;
    if (existsSync(backupPath)) {
      try {
        const parsed = JSON.parse(readFileSync(backupPath, 'utf8')) as SnipperRecord[];
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isSnipperRecord)) {
          baseline = parsed;
        }
      } catch {
        baseline = SNIPPER_SEED;
      }
    }
    const merged = new Map<string, SnipperRecord>();
    for (const r of baseline) merged.set(r.id, r);
    for (const r of SNIPPER_SEED) if (!merged.has(r.id)) merged.set(r.id, r);
    for (const r of snipperRecords) merged.set(r.id, r);
    const restored = Array.from(merged.values()).sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
    const addedCount = Math.max(0, restored.length - snipperRecords.length);
    try {
      writeSnipperDatabase(restored);
      snipperRecords = restored;
      res.json({ restored: addedCount, total: restored.length, records: restored });
    } catch {
      res.status(500).json({ error: 'Could not restore SNIPPER records.' });
    }
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'NiftyDesk API', liveTradingEnabled: false, appAuthEnabled: isAppConfigured(), durableStorage: !process.env.VERCEL, backgroundExecution: !process.env.VERCEL });
  });

  app.get('/api/news/sentiment', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const payload = await fetchMarketNewsSentiment(forceRefresh);
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch market news right now.',
      });
    }
  });

  // Live index ticker quotes (prefers Upstox v2 when token is active, Yahoo Finance fallback)
  let quotesCache: { expiresAt: number; payload: unknown } | null = null;
  app.get('/api/nifty/quotes', async (_req: Request, res: Response) => {
    if (quotesCache && quotesCache.expiresAt > Date.now()) {
      res.json(quotesCache.payload);
      return;
    }

    const tickerDefs = [
      { id: 'NIFTY50', label: 'NIFTY', yahoo: '^NSEI', upstox: 'NSE_INDEX|Nifty 50', fallback: 25280.4, switchable: true },
      { id: 'SENSEX', label: 'SENSEX', yahoo: '^BSESN', upstox: 'BSE_INDEX|SENSEX', fallback: 82179.2, switchable: true },
      { id: 'BANKNIFTY', label: 'BANKNIFTY', yahoo: '^NSEBANK', upstox: 'NSE_INDEX|Nifty Bank', fallback: 62977.1, switchable: true },
      { id: 'INDIAVIX', label: 'INDIA VIX', yahoo: '^INDIAVIX', upstox: 'NSE_INDEX|India VIX', fallback: 12.66, switchable: true },
      { id: 'CRUDEOIL', label: 'CRUDE OIL', yahoo: 'CL=F', upstox: '', fallback: 80.93, switchable: true },
      { id: 'GOLD', label: 'GOLD', yahoo: 'GC=F', upstox: '', fallback: 3646.7, switchable: true },
      { id: 'USDINR', label: 'USD/INR', yahoo: 'INR=X', upstox: '', fallback: 92.93, switchable: true },
    ];

    // Fetch Upstox quotes for NSE/BSE indices when connected, merge with live Yahoo for global commodities/FX
    const upstoxMap = new Map<string, { price: number; change: number; changePct: number }>();
    const accessToken = verifiedAccessToken();
    if (accessToken) {
      const upKeys = tickerDefs.filter((t) => t.upstox).map((t) => t.upstox);
      const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(upKeys.join(','))}`;
      const json = (await fetchUpstoxJson(url, accessToken, 5000)) as {
        status?: string;
        data?: Record<
          string,
          {
            last_price?: number;
            net_change?: number;
            ohlc?: { close?: number };
            instrument_token?: string;
          }
        >;
      } | null;

      if (json?.status === 'success' && json.data) {
        const entries = Object.values(json.data);
        for (const item of tickerDefs) {
          if (!item.upstox) continue;
          const hit = entries.find((e) => e.instrument_token === item.upstox);
          if (hit && typeof hit.last_price === 'number' && hit.last_price > 0) {
            const price = hit.last_price;
            const prevClose = hit.ohlc?.close ?? price;
            const change = typeof hit.net_change === 'number' ? hit.net_change : price - prevClose;
            const denom = price - change;
            const changePct = denom > 0 ? (change / denom) * 100 : 0;
            upstoxMap.set(item.id, {
              price: Number(price.toFixed(2)),
              change: Number(change.toFixed(2)),
              changePct: Number(changePct.toFixed(2)),
            });
          }
        }
      }
    }

    const results = await Promise.all(
      tickerDefs.map(async (item) => {
        const up = upstoxMap.get(item.id);
        if (up) {
          return {
            id: item.id,
            label: item.label,
            ...up,
            switchable: item.switchable,
            live: true,
          };
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
            item.yahoo
          )}?interval=1d&range=5d`;
          const resp = await fetch(url, {
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; NiftyDesk/1.0)',
              Accept: 'application/json',
            },
          });
          if (!resp.ok) throw new Error('upstream');
          const json = (await resp.json()) as {
            chart?: {
              result?: Array<{
                meta?: { regularMarketPrice?: number; chartPreviousClose?: number; previousClose?: number };
                indicators?: { quote?: Array<{ close?: Array<number | null> }> };
              }>;
            };
          };
          const meta = json.chart?.result?.[0]?.meta;
          const closes = (json.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []).filter(
            (v): v is number => typeof v === 'number' && Number.isFinite(v)
          );
          const price = meta?.regularMarketPrice ?? closes[closes.length - 1];
          if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
            throw new Error('Yahoo returned no market price.');
          }
          const prev =
            closes.length >= 2
              ? closes[closes.length - 2]
              : meta?.previousClose ?? meta?.chartPreviousClose ?? price;
          const change = price - prev;
          const changePct = prev > 0 ? (change / prev) * 100 : 0;
          return {
            id: item.id,
            label: item.label,
            price: Number(price.toFixed(2)),
            change: Number(change.toFixed(2)),
            changePct: Number(changePct.toFixed(2)),
            switchable: item.switchable,
            live: true,
          };
        } catch {
          return {
            id: item.id,
            label: item.label,
            price: item.fallback,
            change: 0,
            changePct: 0,
            switchable: item.switchable,
            live: false,
          };
        } finally {
          clearTimeout(timeout);
        }
      })
    );

    const payload = {
      quotes: results,
      source: 'yahoo_live',
      updatedAt: new Date().toISOString(),
    };
    quotesCache = { expiresAt: Date.now() + 15 * 1000, payload };
    res.json(payload);
  });

  app.get('/api/nifty/history', async (req: Request, res: Response) => {
    const rawSymbol = String(req.query.symbol ?? 'NIFTY50').toUpperCase() as SymbolId;
    const rawInterval = String(req.query.interval ?? '15m') as TimeframeId;
    const rawRange = String(req.query.range ?? '1mo') as RangeId;

    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: 'Invalid interval parameter.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_RANGES, rawRange)) {
      res.status(400).json({ error: 'Invalid range parameter.' });
      return;
    }

    const effectiveRange = sanitizeRangeForInterval(rawInterval, rawRange);
    const cacheKey = `${rawSymbol}:${rawInterval}:${effectiveRange}`;
    const cached = historyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const cfg = SYMBOLS[rawSymbol];
    const marketLabel = cfg.id === 'CRUDEOIL'
      ? 'NYMEX WTI crude oil'
      : cfg.id === 'GOLD'
      ? 'COMEX gold'
      : cfg.id === 'USDINR'
      ? 'USD/INR FX'
      : cfg.id === 'SENSEX'
      ? 'BSE SENSEX'
      : cfg.displayName;
    const exchangeLabel = cfg.id === 'CRUDEOIL'
      ? 'NYMEX'
      : cfg.id === 'GOLD'
      ? 'COMEX'
      : cfg.id === 'USDINR'
      ? 'FX'
      : cfg.id === 'SENSEX'
      ? 'BSE'
      : 'NSE';
    const accessToken = verifiedAccessToken();
    const scale = cfg.id === 'BANKNIFTY' ? 1400 : 2000;

    let payload: Record<string, unknown> | null = null;
    if (accessToken && cfg.upstoxInstrumentKey) {
      const upstoxResult = await fetchUpstoxSeries(
        cfg.upstoxInstrumentKey,
        rawInterval,
        effectiveRange,
        accessToken,
        scale
      );
      if (upstoxResult && upstoxResult.candles.length >= 20) {
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: exchangeLabel,
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: 'upstox_live',
          sourceNote: upstoxResult.volumeEstimated
            ? `Live Upstox v2 ${marketLabel} candles (historical + intraday) with proxy volume.`
            : `Live Upstox v2 ${marketLabel} candles (historical + intraday).`,
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: new Date().toISOString(),
          candles: upstoxResult.candles,
          volumeEstimated: upstoxResult.volumeEstimated,
        };
      }
    }

    if (!payload) {
      const yahooResult = await fetchYahooHistory(cfg, rawInterval, effectiveRange);
      if (yahooResult && yahooResult.candles.length >= 20) {
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: exchangeLabel,
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: 'yahoo_live',
          sourceNote: yahooResult.volumeEstimated
            ? `Live ${marketLabel} OHLC via Yahoo Finance with range-weighted proxy volume.`
            : `Live ${marketLabel} historical OHLCV via Yahoo Finance.`,
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: new Date().toISOString(),
          candles: yahooResult.candles,
          volumeEstimated: yahooResult.volumeEstimated,
        };
      } else {
        const archiveCandles = generateCalibratedArchive(cfg, rawInterval, effectiveRange);
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: exchangeLabel,
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: 'calibrated_archive',
          sourceNote:
            `SIMULATED synthetic candles — not ${marketLabel} historical or live market data (upstream feed unreachable). Upload a valid history CSV or refresh Upstox token.`,
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: new Date().toISOString(),
          candles: archiveCandles,
          volumeEstimated: true,
        };
      }
    }

    historyCache.set(cacheKey, {
      expiresAt: Date.now() + (payload.source === 'upstox_live' ? 20 * 1000 : 30 * 1000),
      payload,
    });
    res.json(payload);
  });

  // Separate, read-only long-term context source. Never fall back to generated
  // candles here: this view returns real provider data or an explicit error.
  app.get('/api/nifty/long-history', async (req: Request, res: Response) => {
    const symbol = String(req.query.symbol ?? 'NIFTY50').toUpperCase() as SymbolId;
    if (!['NIFTY50', 'BANKNIFTY', 'SENSEX'].includes(symbol)) {
      res.status(400).json({ error: 'Long-term archive supports NIFTY50, BANKNIFTY, and SENSEX.' });
      return;
    }

    const cacheKey = `long-history:${symbol}`;
    const cached = historyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const cfg = SYMBOLS[symbol];
    const result = await fetchYahooHistory(cfg, '1d', 'max', 6000, 20000);
    if (!result || result.candles.length < 200) {
      res.status(503).json({ error: 'Provider did not return enough real daily candles for long-term context. Try again later.' });
      return;
    }

    const payload = {
      symbol,
      displayName: cfg.displayName,
      interval: '1d',
      range: 'max',
      source: 'yahoo_live',
      sourceNote: 'Actual Yahoo Finance daily index OHLC. Index volume is unavailable and is not used for this research view. This is spot-index context, not historical option-premium data.',
      lastUpdated: new Date().toISOString(),
      candles: result.candles.map((candle) => ({ ...candle, volume: 0, volumeEstimated: false })),
    };
    historyCache.set(cacheKey, { expiresAt: Date.now() + 6 * 60 * 60 * 1000, payload });
    res.json(payload);
  });

  // Upstox API v2 integration status (never reveals secret values)
  app.get('/api/upstox/status', (req: Request, res: Response) => {
    const hasApiKey = Boolean(process.env.UPSTOX_API_KEY?.trim());
    const hasApiSecret = Boolean(process.env.UPSTOX_API_SECRET?.trim());
    const hasRedirectUri = Boolean(process.env.UPSTOX_REDIRECT_URI?.trim());
    const hasAccessToken = Boolean(process.env.UPSTOX_ACCESS_TOKEN?.trim());
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUriHint = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;
    const configured = hasAccessToken || (hasApiKey && hasApiSecret);

    res.json({
      configured,
      hasApiKey,
      hasApiSecret,
      hasRedirectUri,
      hasAccessToken,
      brokerSession: brokerSession(),
      redirectUriHint,
      instrumentKeys: {
        NIFTY50: SYMBOLS.NIFTY50.upstoxInstrumentKey,
        SENSEX: SYMBOLS.SENSEX.upstoxInstrumentKey,
        BANKNIFTY: SYMBOLS.BANKNIFTY.upstoxInstrumentKey,
        INDIAVIX: SYMBOLS.INDIAVIX.upstoxInstrumentKey,
        CRUDEOIL: SYMBOLS.CRUDEOIL.upstoxInstrumentKey,
        GOLD: SYMBOLS.GOLD.upstoxInstrumentKey,
        USDINR: SYMBOLS.USDINR.upstoxInstrumentKey,
      },
      endpoints: [
        {
          method: 'GET',
          path: '/api/nifty/history',
          description: 'Live NSE index OHLCV (Upstox v2 first, Yahoo Finance fallback)',
          ready: true,
        },
        {
          method: 'GET',
          path: '/api/upstox/options',
          description: 'Live Upstox v2 option chain with normalized strikes, Greeks, and OI',
          ready: hasAccessToken,
        },
        {
          method: 'GET',
          path: '/api/upstox/contract-candles',
          description: 'Exact NSE option contract candles (historical + intraday) from Upstox v2',
          ready: hasAccessToken,
        },
      ],
    });
  });

  // Live Upstox session verification (checks token validity, account mask, static IP, and margin)
  let verifyCache: { expiresAt: number; payload: Record<string, unknown> } | null = null;
  app.get('/api/upstox/verify', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const force = req.query.force === '1';
    if (!force && verifyCache && verifyCache.expiresAt > Date.now()) {
      res.json(verifyCache.payload);
      return;
    }
    const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    const hasApiKey = Boolean(process.env.UPSTOX_API_KEY?.trim());
    const hasApiSecret = Boolean(process.env.UPSTOX_API_SECRET?.trim());
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUriHint = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;

    if (!token) {
      const payload = {
        state: 'disconnected',
        connected: false,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        redirectUriHint,
        message: 'No active Upstox session. Click Connect Upstox to sign in.',
      };
      persistBrokerSession(hasApiKey && hasApiSecret ? 'CONFIGURED_NOT_VERIFIED' : 'NOT_CONFIGURED', false, { message: payload.message, reason: hasApiKey && hasApiSecret ? 'ACCESS_TOKEN_MISSING' : 'CREDENTIALS_MISSING' });
      verifyCache = { expiresAt: Date.now() + 10_000, payload };
      res.json(payload);
      return;
    }

    try {
      const profileResp = await fetch('https://api.upstox.com/v2/user/profile', {
        signal: AbortSignal.timeout(5000),
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });

      if (profileResp.status === 401) {
        const payload = {
          state: 'expired',
          connected: false,
          hasApiKey,
          hasApiSecret,
          canConnect: hasApiKey && hasApiSecret,
          redirectUriHint,
          message: 'Daily session expired. Upstox tokens reset at 3:30 AM IST — reconnect to resume live data and orders.',
        };
        persistBrokerSession('TOKEN_EXPIRED', false, { message: payload.message, reason: 'HTTP_401' });
        verifyCache = { expiresAt: Date.now() + 15_000, payload };
        res.json(payload);
        return;
      }

      if (!profileResp.ok) {
        const payload = {
          state: 'error',
          connected: false,
          hasApiKey,
          hasApiSecret,
          canConnect: hasApiKey && hasApiSecret,
          redirectUriHint,
          message: `Upstox returned HTTP ${profileResp.status}. Try again in a moment.`,
        };
        persistBrokerSession(profileResp.status === 429 ? 'RATE_LIMITED' : `AUTH_HTTP_${profileResp.status}`, false, { message: payload.message, reason: `HTTP_${profileResp.status}` });
        verifyCache = { expiresAt: Date.now() + 10_000, payload };
        res.json(payload);
        return;
      }

      const profileJson = (await profileResp.json()) as {
        status?: string;
        data?: { user_id?: string; user_name?: string; is_active?: boolean; exchanges?: string[]; products?: string[] };
      };
      const user = profileJson.data;
      const [ipJson, fundsJson] = await Promise.all([
        fetchUpstoxJson('https://api.upstox.com/v2/user/ip', token, 4500) as Promise<{
          data?: { primary_ip?: string };
        } | null>,
        fetchUpstoxJson('https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC', token, 4500) as Promise<{
          data?: { equity?: { available_margin?: number } };
        } | null>,
      ]);

      const payload = {
        state: 'connected',
        connected: true,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        accountMask: user?.user_id ? `•••${user.user_id.slice(-3)}` : '',
        userName: user?.user_name ?? '',
        hasStaticIp: Boolean(ipJson?.data?.primary_ip),
        derivativesEnabled: Boolean(user?.exchanges?.includes('NFO') && user?.products?.includes('I')),
        availableMargin:
          typeof fundsJson?.data?.equity?.available_margin === 'number'
            ? Number(fundsJson.data.equity.available_margin.toFixed(2))
            : null,
        redirectUriHint,
        checkedAt: new Date().toISOString(),
        message: 'Upstox connected and ready for live quotes and orders.',
      };
      persistBrokerSession('AUTHENTICATED', true, { accountMask: payload.accountMask, message: payload.message });
      verifyCache = { expiresAt: Date.now() + 20_000, payload };
      res.json(payload);
    } catch {
      const payload = {
        state: 'error',
        connected: false,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        redirectUriHint,
        message: 'Could not reach Upstox API. Check network and retry.',
      };
      persistBrokerSession('DISCONNECTED', false, { message: payload.message, reason: 'NETWORK_OR_TIMEOUT' });
      verifyCache = { expiresAt: Date.now() + 10_000, payload };
      res.json(payload);
    }
  });

  // Live Upstox Option Chain Proxy (normalized to OptionChainSnapshot, 4s cache)
  app.get('/api/upstox/options', async (req: Request, res: Response) => {
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.json({ connected: false, source: 'unavailable', error: 'Upstox session is not verified; reconnect and complete read-only verification.' });
      return;
    }

    const rawSymbol = String(req.query.symbol ?? 'NIFTY50').toUpperCase() as SymbolId;
    const requestedExpiry = String(req.query.expiry ?? 'auto').trim();

    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }

    const cfg = SYMBOLS[rawSymbol];
    const meta = await resolveContractMeta(cfg, accessToken);
    const expiryDate =
      /^\d{4}-\d{2}-\d{2}$/.test(requestedExpiry) && requestedExpiry !== 'auto'
        ? requestedExpiry
        : meta?.nearestExpiry ?? '';

    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      res.json({ connected: false, source: 'modelled_from_spot', error: meta?.error ?? 'No active expiry found.' });
      return;
    }

    const cacheKey = `${rawSymbol}:${expiryDate}`;
    const cached = optionChainCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const params = new URLSearchParams({
      instrument_key: cfg.upstoxInstrumentKey,
      expiry_date: expiryDate,
    });
    const url = `https://api.upstox.com/v2/option/chain?${params.toString()}`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      let resp: globalThis.Response;
      try {
        resp = await fetch(url, {
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!resp.ok) {
        const responseText = await resp.text();
        let upstreamMessage = '';
        try {
          const body = JSON.parse(responseText) as {
            message?: string;
            error?: string;
            errors?: Array<{ message?: string; error?: string }>;
          };
          upstreamMessage = body.errors?.[0]?.message ?? body.errors?.[0]?.error ?? body.message ?? body.error ?? '';
        } catch {
          upstreamMessage = responseText.slice(0, 240);
        }
        const reason = upstreamMessage ? ` ${upstreamMessage}` : '';
        res.status(resp.status).json({
          connected: false,
          source: 'modelled_from_spot',
          error: `Upstox option chain returned HTTP ${resp.status}.${reason}`,
        });
        return;
      }

      const raw = (await resp.json()) as {
        status?: string;
        message?: string;
        errors?: Array<{ message?: string; error?: string }>;
        data?: Array<{
          expiry?: string;
          strike_price: number;
          underlying_spot_price: number;
          pcr?: number;
          call_options?: {
            instrument_key?: string;
            market_data?: {
              ltp?: number;
              volume?: number;
              oi?: number;
              prev_oi?: number;
              close_price?: number;
              bid_price?: number;
              ask_price?: number;
            };
            option_greeks?: { iv?: number; delta?: number; gamma?: number; theta?: number };
          };
          put_options?: {
            instrument_key?: string;
            market_data?: {
              ltp?: number;
              volume?: number;
              oi?: number;
              prev_oi?: number;
              close_price?: number;
              bid_price?: number;
              ask_price?: number;
            };
            option_greeks?: { iv?: number; delta?: number; gamma?: number; theta?: number };
          };
        }>;
      };

      if (raw.status !== 'success') {
        const reason = raw.errors?.[0]?.message ?? raw.errors?.[0]?.error ?? raw.message;
        res.status(502).json({
          connected: false,
          source: 'modelled_from_spot',
          error: reason ? `Upstox option chain failed: ${reason}` : 'Upstox returned an unsuccessful option-chain response.',
        });
        return;
      }

      const rawRows = raw.data ?? [];
      if (rawRows.length === 0) {
        res.json({ connected: false, source: 'modelled_from_spot', error: `Upstox returned no strikes for expiry ${expiryDate}.` });
        return;
      }

      const spotPrice = Number((rawRows[0]?.underlying_spot_price ?? cfg.basePrice).toFixed(2));
      const sorted = [...rawRows].sort((a, b) => a.strike_price - b.strike_price);

      let nearestIdx = 0;
      let minDiff = Infinity;
      for (let i = 0; i < sorted.length; i++) {
        const diff = Math.abs(sorted[i].strike_price - spotPrice);
        if (diff < minDiff) {
          minDiff = diff;
          nearestIdx = i;
        }
      }
      const atmStrike = sorted[nearestIdx].strike_price;
      const start = Math.max(0, nearestIdx - 10);
      const end = Math.min(sorted.length, nearestIdx + 11);
      const windowRows = sorted.slice(start, end);

      let totalCallOi = 0;
      let totalPutOi = 0;
      let supportStrike = atmStrike;
      let resistanceStrike = atmStrike;
      let maxPutOi = -1;
      let maxCallOi = -1;

      const mapLeg = (
        leg:
          | {
              instrument_key?: string;
              market_data?: {
                ltp?: number;
                volume?: number;
                oi?: number;
                prev_oi?: number;
                close_price?: number;
                bid_price?: number;
                ask_price?: number;
              };
              option_greeks?: { iv?: number; delta?: number; gamma?: number; theta?: number };
            }
          | undefined,
        intrinsic: number
      ) => {
        const md = leg?.market_data;
        const gk = leg?.option_greeks;
        const ltp = Number((md?.ltp ?? 0).toFixed(2));
        const closePrice = md?.close_price ?? ltp;
        const changePct = closePrice > 0 ? Number((((ltp - closePrice) / closePrice) * 100).toFixed(2)) : 0;
        const oi = Math.round(md?.oi ?? 0);
        const prevOi = Math.round(md?.prev_oi ?? oi);
        return {
          instrumentKey: leg?.instrument_key,
          ltp,
          closePrice: Number(closePrice.toFixed(2)),
          bid: typeof md?.bid_price === 'number' ? Number(md.bid_price.toFixed(2)) : undefined,
          ask: typeof md?.ask_price === 'number' ? Number(md.ask_price.toFixed(2)) : undefined,
          changePct,
          iv: Number((gk?.iv ?? 0).toFixed(2)),
          delta: Number((gk?.delta ?? 0).toFixed(3)),
          gamma: Number((gk?.gamma ?? 0).toFixed(5)),
          theta: Number((gk?.theta ?? 0).toFixed(2)),
          oi,
          prevOi,
          chgOi: oi - prevOi,
          volume: Math.round(md?.volume ?? 0),
          intrinsic: Number(intrinsic.toFixed(2)),
          timeValue: Number(Math.max(0, ltp - intrinsic).toFixed(2)),
        };
      };

      const rows = windowRows.map((item) => {
        const ce = mapLeg(item.call_options, Math.max(0, spotPrice - item.strike_price));
        const pe = mapLeg(item.put_options, Math.max(0, item.strike_price - spotPrice));
        totalCallOi += ce.oi;
        totalPutOi += pe.oi;
        if (ce.oi > maxCallOi) {
          maxCallOi = ce.oi;
          resistanceStrike = item.strike_price;
        }
        if (pe.oi > maxPutOi) {
          maxPutOi = pe.oi;
          supportStrike = item.strike_price;
        }
        return {
          strike: item.strike_price,
          isAtm: item.strike_price === atmStrike,
          ce,
          pe,
        };
      });

      const atmRow = rows.find((r) => r.isAtm);
      if (!atmRow || atmRow.ce.ltp <= 0 || atmRow.pe.ltp <= 0) {
        res.json({
          connected: false,
          source: 'modelled_from_spot',
          error: `Upstox returned the ${expiryDate} chain, but ATM CE/PE prices are missing or zero.`,
        });
        return;
      }

      let maxPain = atmStrike;
      let minPainVal = Infinity;
      for (const candidate of rows) {
        let pain = 0;
        for (const r of rows) {
          if (candidate.strike > r.strike) pain += (candidate.strike - r.strike) * r.ce.oi;
          if (candidate.strike < r.strike) pain += (r.strike - candidate.strike) * r.pe.oi;
        }
        if (pain < minPainVal) {
          minPainVal = pain;
          maxPain = candidate.strike;
        }
      }

      const atmIv = Number((((atmRow?.ce.iv ?? 0) + (atmRow?.pe.iv ?? 0)) / 2).toFixed(2));
      const daysToExpiry = Math.max(
        1,
        Math.round((new Date(`${expiryDate}T10:00:00Z`).getTime() - Date.now()) / 86400000)
      );

      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const expObj = new Date(`${expiryDate}T00:00:00Z`);
      const expiryLabel = `${String(expObj.getUTCDate()).padStart(2, '0')} ${months[expObj.getUTCMonth()]}`;

      const payload = {
        connected: true,
        source: 'upstox_live',
        chain: {
          symbol: cfg.id,
          spotPrice,
          expiryDate,
          expiryLabel,
          daysToExpiry,
          atmStrike,
          strikeStep: meta?.strikeStep ?? (cfg.id === 'BANKNIFTY' || cfg.id === 'SENSEX' ? 100 : 50),
          lotSize: meta?.lotSize ?? cfg.lotSize,
          pcr: totalCallOi > 0 ? Number((totalPutOi / totalCallOi).toFixed(2)) : 1,
          maxPain,
          supportStrike,
          resistanceStrike,
          totalCallOi,
          totalPutOi,
          atmIv,
          source: 'upstox_live',
          rows,
        },
        updatedAt: new Date().toISOString(),
      };

      optionChainCache.set(cacheKey, { expiresAt: Date.now() + 4 * 1000, payload });
      res.json(payload);
    } catch {
      res.status(502).json({ connected: false, source: 'modelled_from_spot', error: 'Failed to reach Upstox option chain API.' });
    }
  });

  // Exact live NSE option contract (or index) candles via Upstox v2 (historical + intraday)
  app.get('/api/upstox/contract-candles', async (req: Request, res: Response) => {
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.status(401).json({ error: 'UPSTOX_ACCESS_TOKEN is not configured.' });
      return;
    }

    const instrumentKey = String(req.query.instrumentKey ?? '').trim();
    const rawInterval = String(req.query.interval ?? '5m') as TimeframeId;
    const rawRange = String(req.query.range ?? '5d') as RangeId;
    const archiveSymbol = String(req.query.symbol ?? '').toUpperCase();
    const archiveExpiry = String(req.query.expiry ?? '');
    const archiveStrike = Number(req.query.strike);
    const archiveOptionType = String(req.query.optionType ?? '').toUpperCase();
    const archiveAuthorized = isAppConfigured() && isAppAuthenticated(req);

    if (!INSTRUMENT_KEY_REGEX.test(instrumentKey)) {
      res.status(400).json({ error: 'Invalid instrumentKey format.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: 'Invalid interval parameter.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_RANGES, rawRange)) {
      res.status(400).json({ error: 'Invalid range parameter.' });
      return;
    }

    const cacheKey = `${instrumentKey}:${rawInterval}:${rawRange}`;
    const cached = contractCandleCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      const expiryDate = new Date(`${archiveExpiry}T00:00:00Z`);
      const validExpiry = /^\d{4}-\d{2}-\d{2}$/.test(archiveExpiry) && Number.isFinite(expiryDate.getTime()) && expiryDate.toISOString().slice(0, 10) === archiveExpiry;
      const cachedCandles = (cached.payload as { candles?: ArchivedMarketCandle[] }).candles;
      if (archiveAuthorized && cachedCandles && ['NIFTY50', 'BANKNIFTY', 'SENSEX'].includes(archiveSymbol) && validExpiry && Number.isFinite(archiveStrike) && archiveStrike > 0 && ['CE', 'PE'].includes(archiveOptionType)) {
        try { persistUpstoxMarketCandles(`OPTION_${archiveSymbol}_${archiveExpiry}_${archiveStrike}_${archiveOptionType}_${rawInterval}`, { instrumentKey, symbol: archiveSymbol, expiry: archiveExpiry, strike: archiveStrike, optionType: archiveOptionType, interval: rawInterval }, cachedCandles); }
        catch { /* keep serving candles if the local archive is unavailable */ }
      }
      res.json(cached.payload);
      return;
    }

    const result = await fetchUpstoxSeries(instrumentKey, rawInterval, rawRange, accessToken, 500);
    if (!result || result.candles.length === 0) {
      res.status(404).json({ error: 'No Upstox candles available for this contract.' });
      return;
    }

    let archive = 'not_written';
    const expiryDate = new Date(`${archiveExpiry}T00:00:00Z`);
    const validExpiry = /^\d{4}-\d{2}-\d{2}$/.test(archiveExpiry) && Number.isFinite(expiryDate.getTime()) && expiryDate.toISOString().slice(0, 10) === archiveExpiry;
    if (archiveAuthorized && ['NIFTY50', 'BANKNIFTY', 'SENSEX'].includes(archiveSymbol) && validExpiry && Number.isFinite(archiveStrike) && archiveStrike > 0 && ['CE', 'PE'].includes(archiveOptionType)) {
      try {
        archive = persistUpstoxMarketCandles(`OPTION_${archiveSymbol}_${archiveExpiry}_${archiveStrike}_${archiveOptionType}_${rawInterval}`, { instrumentKey, symbol: archiveSymbol, expiry: archiveExpiry, strike: archiveStrike, optionType: archiveOptionType, interval: rawInterval }, result.candles);
      } catch { archive = 'not_written'; }
    }
    const payload = {
      instrumentKey,
      interval: rawInterval,
      range: rawRange,
      source: 'upstox_live',
      archive,
      volumeEstimated: result.volumeEstimated,
      candles: result.candles,
      updatedAt: new Date().toISOString(),
    };
    contractCandleCache.set(cacheKey, { expiresAt: Date.now() + 8 * 1000, payload });
    res.json(payload);
  });

  app.get('/api/history/archive', (req: Request, res: Response) => {
    if (!isAppConfigured() || !isAppAuthenticated(req)) { res.status(401).json({ error: 'Sign in to inspect the private local market archive.' }); return; }
    if (process.env.VERCEL) { res.status(409).json({ error: 'The Vercel filesystem is ephemeral; collect on the authenticated local server.' }); return; }
    let files: string[] = [];
    try { files = readdirSync(marketArchiveDir).filter((file) => /^[A-Z0-9_-]{1,80}\.json$/.test(file)); } catch { files = []; }
    const records = files.flatMap((file) => {
      try {
        const parsed = JSON.parse(readFileSync(path.join(marketArchiveDir, file), 'utf8')) as Record<string, unknown>;
        const candles = Array.isArray(parsed.candles) ? parsed.candles : [];
        return [{ file, symbol: parsed.symbol ?? null, expiry: parsed.expiry ?? null, strike: parsed.strike ?? null, optionType: parsed.optionType ?? null, instrumentKey: parsed.instrumentKey ?? null, interval: parsed.interval ?? null, archivedAt: parsed.archivedAt ?? null, candleCount: candles.length, firstTime: candles[0]?.time ?? null, lastTime: candles.at(-1)?.time ?? null }];
      } catch { return []; }
    });
    res.json({ storage: 'local-private-json', restartRecovery: true, records });
  });

  app.get('/api/history/archive/export', (req: Request, res: Response) => {
    if (!isAppConfigured() || !isAppAuthenticated(req)) { res.status(401).json({ error: 'Sign in to export the private local market archive.' }); return; }
    if (process.env.VERCEL) { res.status(409).json({ error: 'The Vercel filesystem is ephemeral; export from the authenticated local server.' }); return; }
    let files: string[] = [];
    try { files = readdirSync(marketArchiveDir).filter((file) => /^[A-Z0-9_-]{1,80}\.json$/.test(file)); } catch { files = []; }
    const archive: Record<string, unknown> = {};
    for (const file of files) {
      try { archive[file.replace(/\.json$/, '')] = JSON.parse(readFileSync(path.join(marketArchiveDir, file), 'utf8')); } catch { /* skip corrupt files, keep export available */ }
    }
    res.setHeader('Content-Disposition', 'attachment; filename="niftydesk-market-archive.json"');
    res.json({ exportedAt: new Date().toISOString(), source: 'private local Upstox archive', records: archive });
  });

  // Live Upstox available funds & margin
  app.get('/api/upstox/funds', async (req: Request, res: Response) => {
    if (!isRequestAuthorized(req)) { res.status(401).json({ error: 'Application login required to inspect account funds.' }); return; }
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.json({ connected: false, availableMargin: 0, usedMargin: 0 });
      return;
    }
    const json = (await fetchUpstoxJson(
      'https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC',
      accessToken,
      5000
    )) as {
      status?: string;
      data?: {
        equity?: {
          available_margin?: number;
          used_margin?: number;
        };
      };
    } | null;

    if (json?.status === 'success') {
      res.json({
        connected: true,
        availableMargin: Number((json.data?.equity?.available_margin ?? 0).toFixed(2)),
        usedMargin: Number((json.data?.equity?.used_margin ?? 0).toFixed(2)),
      });
      return;
    }
    res.status(502).json({ connected: false, availableMargin: 0, usedMargin: 0, error: 'Unable to fetch Upstox funds.' });
  });

  // Live Upstox short-term positions
  app.get('/api/upstox/positions', async (req: Request, res: Response) => {
    if (!isRequestAuthorized(req)) { res.status(401).json({ error: 'Application login required to inspect broker positions.' }); return; }
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.json({ connected: false, positions: [] });
      return;
    }
    const json = (await fetchUpstoxJson(
      'https://api.upstox.com/v2/portfolio/short-term-positions',
      accessToken,
      5000
    )) as {
      status?: string;
      data?: Array<{
        instrument_token?: string;
        trading_symbol?: string;
        quantity?: number;
        average_price?: number;
        last_price?: number;
        pnl?: number;
        product?: string;
      }>;
    } | null;

    if (json?.status === 'success') {
      const positions = (json.data ?? []).map((p) => ({
        instrumentToken: p.instrument_token ?? '',
        tradingSymbol: p.trading_symbol ?? '',
        quantity: Number(p.quantity ?? 0),
        averagePrice: Number((p.average_price ?? 0).toFixed(2)),
        lastPrice: Number((p.last_price ?? 0).toFixed(2)),
        pnl: Number((p.pnl ?? 0).toFixed(2)),
        product: p.product ?? 'I',
      }));
      res.json({ connected: true, positions });
      return;
    }
    res.status(502).json({ connected: false, positions: [], error: 'Unable to fetch Upstox positions.' });
  });

  // Live Upstox order book
  app.get('/api/upstox/orders', async (req: Request, res: Response) => {
    if (!isRequestAuthorized(req)) { res.status(401).json({ error: 'Application login required to inspect broker orders.' }); return; }
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.json({ connected: false, orders: [] });
      return;
    }
    const json = (await fetchUpstoxJson(
      'https://api.upstox.com/v2/order/retrieve-all',
      accessToken,
      5000
    )) as {
      status?: string;
      data?: Array<{
        order_id?: string;
        trading_symbol?: string;
        transaction_type?: string;
        quantity?: number;
        filled_quantity?: number;
        pending_quantity?: number;
        order_type?: string;
        price?: number;
        average_price?: number;
        trigger_price?: number;
        status?: string;
        product?: string;
        order_timestamp?: string;
        exchange_timestamp?: string;
      }>;
    } | null;

    if (json?.status === 'success') {
      const orders = (json.data ?? []).map((o) => ({
        orderId: o.order_id ?? '',
        tradingSymbol: o.trading_symbol ?? '',
        transactionType: o.transaction_type ?? '',
        quantity: Number(o.quantity ?? 0),
        filledQuantity: Number(o.filled_quantity ?? 0),
        pendingQuantity: Number(o.pending_quantity ?? 0),
        orderType: o.order_type ?? '',
        price: Number((o.price ?? 0).toFixed(2)),
        averagePrice: Number((o.average_price ?? 0).toFixed(2)),
        triggerPrice: Number((o.trigger_price ?? 0).toFixed(2)),
        status: o.status ?? '',
        product: o.product ?? 'I',
        orderTimestamp: o.order_timestamp ?? '',
        exchangeTimestamp: o.exchange_timestamp ?? '',
      }));
      res.json({ connected: true, orders });
      return;
    }
    res.status(502).json({ connected: false, orders: [], error: 'Unable to fetch Upstox orders.' });
  });

  // One-time Upstox WebSocket URL for browser-side live order updates.
  app.get('/api/upstox/portfolio-stream/authorize', async (_req: Request, res: Response) => {
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.status(401).json({ connected: false, error: 'Connect Upstox before opening live order updates.' });
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch('https://api.upstox.com/v2/feed/portfolio-stream-feed/authorize?update_types=order', {
        signal: controller.signal,
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) {
        res.status(response.status).json({ connected: false, error: `Upstox stream authorization returned HTTP ${response.status}.` });
        return;
      }
      const payload = await response.json() as {
        status?: string;
        data?: { authorized_redirect_uri?: string; authorizedRedirectUri?: string };
      };
      const url = payload.data?.authorized_redirect_uri ?? payload.data?.authorizedRedirectUri;
      if (payload.status !== 'success' || !url || !url.startsWith('wss://')) {
        res.status(502).json({ connected: false, error: 'Upstox did not provide a valid portfolio stream URL.' });
        return;
      }
      res.set('Cache-Control', 'no-store');
      res.json({ connected: true, url });
    } catch {
      res.status(502).json({ connected: false, error: 'Could not authorize the Upstox portfolio stream.' });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Upstox Market Data Feed V3 uses an expiring, one-use WebSocket URL.
  // Keep the broker token server-side and hand only that URL to the browser.
  app.get('/api/upstox/market-data-feed/authorize', async (_req: Request, res: Response) => {
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.status(401).json({ connected: false, error: 'Connect Upstox to receive tick-by-tick market data.' });
      return;
    }
    try {
      const response = await fetch('https://api.upstox.com/v3/feed/market-data-feed/authorize', {
        signal: AbortSignal.timeout(6000),
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) {
        res.status(response.status).json({ connected: false, error: `Upstox market feed authorization returned HTTP ${response.status}.` });
        return;
      }
      const payload = await response.json() as {
        status?: string;
        data?: { authorized_redirect_uri?: string; authorizedRedirectUri?: string };
      };
      const url = payload.data?.authorized_redirect_uri ?? payload.data?.authorizedRedirectUri;
      if (payload.status !== 'success' || !url || !url.startsWith('wss://')) {
        res.status(502).json({ connected: false, error: 'Upstox did not provide a valid market feed URL.' });
        return;
      }
      res.set('Cache-Control', 'no-store');
      res.json({ connected: true, url });
    } catch {
      res.status(502).json({ connected: false, error: 'Could not authorize the Upstox market feed.' });
    }
  });

  // Live Upstox v2 Order Execution (requires explicit confirmed: true and strict validation)
  app.post('/api/upstox/order', async (req: Request, res: Response) => {
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.status(401).json({ error: 'Upstox session is not verified; live order execution is blocked.' });
      return;
    }

    const body = (req.body ?? {}) as {
      confirmed?: unknown;
      instrumentToken?: unknown;
      quantity?: unknown;
      transactionType?: unknown;
      orderType?: unknown;
      product?: unknown;
      price?: unknown;
      triggerPrice?: unknown;
    };

    if (body.confirmed !== true) {
      res.status(400).json({ error: 'Order must be explicitly confirmed before execution.' });
      return;
    }

    const instrumentToken = String(body.instrumentToken ?? '').trim();
    const transactionType = String(body.transactionType ?? '').toUpperCase();
    const orderType = String(body.orderType ?? 'MARKET').toUpperCase();
    const product = String(body.product ?? 'I').toUpperCase();
    const quantity = Number(body.quantity);
    const price = orderType === 'LIMIT' ? Number(body.price) : 0;
    const triggerPrice = Number(body.triggerPrice ?? 0);

    if (!INSTRUMENT_KEY_REGEX.test(instrumentToken)) {
      res.status(400).json({ error: 'Invalid option contract instrument key.' });
      return;
    }
    if (transactionType !== 'BUY' && transactionType !== 'SELL') {
      res.status(400).json({ error: 'transactionType must be BUY or SELL.' });
      return;
    }
    if (orderType !== 'MARKET' && orderType !== 'LIMIT') {
      res.status(400).json({ error: 'orderType must be MARKET or LIMIT.' });
      return;
    }
    if (product !== 'I' && product !== 'D') {
      res.status(400).json({ error: 'product must be I (Intraday) or D (Delivery).' });
      return;
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 10000) {
      res.status(400).json({ error: 'Quantity must be a valid positive integer.' });
      return;
    }
    if (orderType === 'LIMIT' && (!Number.isFinite(price) || price <= 0)) {
      res.status(400).json({ error: 'Limit orders require a valid positive price.' });
      return;
    }

    const payload = {
      quantity,
      product,
      validity: 'DAY',
      price: orderType === 'LIMIT' ? Number(price.toFixed(2)) : 0,
      tag: 'niftydesk_terminal',
      instrument_token: instrumentToken,
      order_type: orderType,
      transaction_type: transactionType,
      disclosed_quantity: 0,
      trigger_price: Number.isFinite(triggerPrice) && triggerPrice > 0 ? Number(triggerPrice.toFixed(2)) : 0,
      is_amo: false,
    };

    try {
      assertLiveTradingDisabled();
      const resp = await fetch('https://api.upstox.com/v2/order/place', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json()) as {
        status?: string;
        data?: { order_id?: string };
        errors?: Array<{ message?: string }>;
      };

      if (!resp.ok || data.status !== 'success') {
        const msg = data.errors?.[0]?.message ?? `Upstox rejected order (${resp.status}).`;
        res.status(resp.ok ? 400 : resp.status).json({ ok: false, error: msg });
        return;
      }

      res.json({
        ok: true,
        orderId: data.data?.order_id ?? '',
        message: `${transactionType} order submitted to Upstox.`,
      });
    } catch {
      res.status(502).json({ ok: false, error: 'Failed to reach Upstox order execution API.' });
    }
  });

  const loginStates = new Map<string, number>();
  function loginState() {
    for (const [state, expires] of loginStates) if (expires <= Date.now()) loginStates.delete(state);
    const state = randomUUID();
    loginStates.set(state, Date.now() + 10 * 60_000);
    return state;
  }

  app.get('/api/upstox/connect', (req: Request, res: Response) => {
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const apiSecret = process.env.UPSTOX_API_SECRET?.trim();
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;
    if (!apiKey || !apiSecret) {
      res.status(400).send('Configure UPSTOX_API_KEY and UPSTOX_API_SECRET in the server environment before connecting.');
      return;
    }
    const params = new URLSearchParams({
      response_type: 'code',
      state: loginState(),
      client_id: apiKey,
      redirect_uri: redirectUri,
    });
    res.redirect(`https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`);
  });

  app.post('/api/upstox/auth-url', (req: Request, res: Response) => {
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const apiSecret = process.env.UPSTOX_API_SECRET?.trim();
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;

    if (!apiKey || !apiSecret) {
      res.status(400).json({
        error: 'Configure UPSTOX_API_KEY and UPSTOX_API_SECRET in the server environment before connecting.',
      });
      return;
    }

    const params = new URLSearchParams({
      response_type: 'code',
      state: loginState(),
      client_id: apiKey,
      redirect_uri: redirectUri,
    });

    res.json({
      authUrl: `https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`,
    });
  });

  app.get('/api/upstox/callback', async (req: Request, res: Response) => {
    const failRedirect = (reason: string) => {
      res.redirect(`/?upstox=error&reason=${encodeURIComponent(reason)}#automation`);
    };

    const state = String(req.query.state ?? '');
    const expires = loginStates.get(state);
    loginStates.delete(state);
    if (!expires || expires <= Date.now()) {
      failRedirect('Login link expired. Click Reconnect Upstox to try again.');
      return;
    }
    const code = String(req.query.code ?? '').trim();
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const apiSecret = process.env.UPSTOX_API_SECRET?.trim();
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;

    if (!code) {
      failRedirect('Upstox did not return an authorization code. Confirm the Redirect URI matches exactly.');
      return;
    }
    if (!apiKey || !apiSecret) {
      failRedirect('Server is missing UPSTOX_API_KEY or UPSTOX_API_SECRET.');
      return;
    }

    try {
      const body = new URLSearchParams({
        code,
        client_id: apiKey,
        client_secret: apiSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      });
      const tokenResp = await fetch('https://api.upstox.com/v2/login/authorization/token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });
      const tokenJson = (await tokenResp.json()) as {
        access_token?: string;
        message?: string;
        errors?: Array<{ message?: string }>;
      };
      if (!tokenResp.ok || !tokenJson.access_token) {
        const msg =
          tokenJson.errors?.[0]?.message ??
          tokenJson.message ??
          `Upstox token exchange failed (HTTP ${tokenResp.status}). Verify Redirect URI in Upstox Developer Portal.`;
        failRedirect(msg);
        return;
      }

      try {
        persistUpstoxAccessToken(tokenJson.access_token);
      } catch {
        // Still keep token active in memory if filesystem is read-only.
      }
      process.env.UPSTOX_ACCESS_TOKEN = tokenJson.access_token;
      persistBrokerSession('CONFIGURED_NOT_VERIFIED', false, { message: 'Upstox token received; read-only profile verification is required before data monitoring resumes.' });
      setUpstoxTokenCookie(res, req, tokenJson.access_token);
      // Clear caches so live data is fetched immediately
      historyCache.clear();
      optionChainCache.clear();
      contractCandleCache.clear();
      contractMetaCache.clear();
      verifyCache = null;

      res.redirect('/?upstox=connected#automation');
    } catch (err) {
      failRedirect(err instanceof Error ? err.message : 'Upstox callback error.');
    }
  });

  app.get('/api/upstox/candles', async (req: Request, res: Response) => {
    const accessToken = verifiedAccessToken();
    if (!accessToken) {
      res.status(401).json({
        error: 'UPSTOX_ACCESS_TOKEN is not configured on the server yet.',
      });
      return;
    }

    const rawSymbol = String(req.query.symbol ?? 'NIFTY50').toUpperCase() as SymbolId;
    const rawInterval = String(req.query.interval ?? '15m') as TimeframeId;
    const fromDate = String(req.query.from ?? '').trim();
    const toDate = String(req.query.to ?? '').trim();

    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: 'Invalid interval parameter.' });
      return;
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(fromDate) || !datePattern.test(toDate)) {
      res.status(400).json({ error: 'Dates must follow YYYY-MM-DD format.' });
      return;
    }

    const cfg = SYMBOLS[rawSymbol];
    const upstoxInterval = VALID_INTERVALS[rawInterval].upstox;
    const encodedInstrument = encodeURIComponent(cfg.upstoxInstrumentKey);
    const url = `https://api.upstox.com/v2/historical-candle/${encodedInstrument}/${encodeURIComponent(upstoxInterval)}/${encodeURIComponent(toDate)}/${encodeURIComponent(fromDate)}`;

    try {
      const resp = await fetch(url, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });

      if (!resp.ok) {
        res.status(resp.status).json({ error: `Upstox API responded with status ${resp.status}.` });
        return;
      }

      const data = (await resp.json()) as {
        data?: { candles?: Array<[string, number, number, number, number, number]> };
      };
      const candles = parseUpstoxRows(data.data?.candles ?? []).sort((a, b) => a.time - b.time);
      let archive = 'not_written';
      try { if (isAppConfigured() && isAppAuthenticated(req)) archive = persistUpstoxMarketCandles(`INDEX_${cfg.id}_${rawInterval}`, { instrumentKey: cfg.upstoxInstrumentKey, symbol: cfg.id, assetType: 'underlying_index', interval: rawInterval }, candles); }
      catch { archive = 'not_written'; }

      res.json({
        symbol: cfg.id,
        displayName: cfg.displayName,
        source: 'upstox_live',
        archive,
        candles,
      });
    } catch {
      res.status(502).json({ error: 'Failed to reach Upstox historical candle endpoint.' });
    }
  });

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Unknown API route.' }); });
  if (process.env.VERCEL) return app;

  // Vite dev middleware or static production build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

async function startServer() {
  const app = await createApp();
  const port = Number(process.env.PORT) || 3000;
  // Local trading data must not be exposed to the LAN by default. A non-loopback
  // bind is an explicit operator choice and must be paired with APP_PASSWORD.
  const host = process.env.HOST?.trim() || '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`NiftyDesk server listening on ${host}:${port}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) startServer().catch((err) => {
  console.error('Failed to start NiftyDesk server:', err);
  process.exit(1);
});
