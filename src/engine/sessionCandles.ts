import type { Candle, TimeframeId } from '../types/trading';

const IST_OFFSET_SECONDS = 5.5 * 3600;
const OPEN_SECONDS = (9 * 60 + 15) * 60;
const END_SECONDS = (15 * 60 + 45) * 60;

/** Retain broker-published index values through CAS and derivative bars to 15:45. */
export function aggregateSessionCandles(raw: Candle[], targetMinutes: number): Candle[] {
  if (targetMinutes <= 1 || targetMinutes >= 390) return raw;
  const buckets = new Map<number, Candle>();
  const bucketSeconds = targetMinutes * 60;
  for (const bar of raw) {
    const istSeconds = bar.time + IST_OFFSET_SECONDS;
    const dayStart = Math.floor(istSeconds / 86400) * 86400;
    const secondsOfDay = istSeconds - dayStart;
    if (secondsOfDay < OPEN_SECONDS || secondsOfDay > END_SECONDS) continue;
    // A final CAS value stamped exactly 15:45 belongs to the closing bar.
    const sinceOpen = Math.min(secondsOfDay, END_SECONDS - 1) - OPEN_SECONDS;
    const bucketUtc = dayStart + OPEN_SECONDS + Math.floor(sinceOpen / bucketSeconds) * bucketSeconds - IST_OFFSET_SECONDS;
    const existing = buckets.get(bucketUtc);
    if (!existing) buckets.set(bucketUtc, { ...bar, time: bucketUtc });
    else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

export function withRealtimeCandle(candles: Candle[], price: number, tickTime: number, timeframe: TimeframeId): Candle[] {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tickTime) || tickTime <= 0) return candles;
  const tickSeconds = Math.floor(tickTime > 1_000_000_000_000 ? tickTime / 1000 : tickTime);
  const localSeconds = tickSeconds + IST_OFFSET_SECONDS;
  const dayStart = Math.floor(localSeconds / 86400) * 86400;
  const secondsOfDay = localSeconds - dayStart;
  if (secondsOfDay < OPEN_SECONDS || secondsOfDay > END_SECONDS) return candles;
  const minutes = Math.floor((Math.min(secondsOfDay, END_SECONDS - 1) - OPEN_SECONDS) / 60);
  const intervalMinutes = timeframe === '5m' ? 5 : timeframe === '15m' ? 15 : timeframe === '1h' ? 60 : 390;
  const bucketMinute = timeframe === '1d' ? 0 : Math.floor(minutes / intervalMinutes) * intervalMinutes;
  const bucketTime = dayStart + OPEN_SECONDS + bucketMinute * 60 - IST_OFFSET_SECONDS;
  // History responses can briefly lag the tick stream or contain a partial bar
  // that is not the last array item. Always merge by bucket timestamp first.
  const existingIndex = candles.findIndex((candle) => candle.time === bucketTime);
  if (existingIndex >= 0) {
    const next = [...candles];
    const existing = next[existingIndex];
    next[existingIndex] = {
      ...existing,
      high: Math.max(existing.high, price),
      low: Math.min(existing.low, price),
      close: price,
    };
    return next;
  }
  const last = candles[candles.length - 1];
  if (last && bucketTime < last.time) return candles;
  return [...candles, { time: bucketTime, open: price, high: price, low: price, close: price, volume: 0 }];
}

/** Select the contract's closing-session candle from the input date. */
export function verifiedOptionSessionCandle(candles: Candle[], inputDate: string, expiry: string): Candle | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inputDate) || expiry < inputDate) return null;
  const expiring = expiry === inputDate;
  const minimumMinute = expiring ? 15 * 60 + 25 : 15 * 60 + 40;
  const finalMinute = expiring ? 15 * 60 + 30 : 15 * 60 + 45;
  let latest: Candle | null = null;
  for (const candle of candles) {
    if (!Number.isFinite(candle.time) || !Number.isFinite(candle.close) || candle.close <= 0) continue;
    const local = new Date((candle.time + IST_OFFSET_SECONDS) * 1000);
    if (local.toISOString().slice(0, 10) !== inputDate) continue;
    const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
    if (minute < minimumMinute || minute >= finalMinute) continue;
    if (!latest || candle.time > latest.time) latest = candle;
  }
  return latest;
}

/** Use the selected contract's closing-session candle from the input date. */
export function verifiedOptionSessionClose(candles: Candle[], inputDate: string, expiry: string): number | null {
  const candle = verifiedOptionSessionCandle(candles, inputDate, expiry);
  return candle ? Number(candle.close.toFixed(2)) : null;
}
