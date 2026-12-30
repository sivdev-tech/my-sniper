import type { Candle } from '../types/trading';
import { getIstDateKey } from './indicators';

export const GIFT_NIFTY_INSTRUMENT_KEY = 'GLOBAL_INDEX|SGX NIFTY';
export const GIFT_NIFTY_SOURCE_DELAY_SECONDS = 120;

export type GiftBias = 'up' | 'down' | 'flat';
export type GiftCaptureKind = 'hourly' | 'premarket';

export interface GiftNiftySnapshot {
  id: string;
  capturedAt: string;
  sessionDate: string;
  kind: GiftCaptureKind;
  giftPrice: number;
  giftPreviousClose: number;
  niftyPreviousClose: number;
  rawGapPoints: number;
  rawGapPercent: number;
  bias: GiftBias;
  exchangeTimestamp?: string;
}

export interface GiftPremarketBacktestRow {
  date: string;
  giftAt914: number;
  previousNiftyClose: number;
  indicatedGap: number;
  actualNiftyOpen: number;
  actualGap: number;
  indicatedBias: GiftBias;
  actualBias: GiftBias;
  correct: boolean;
}

export function giftBiasForGap(gap: number, referencePrice: number): GiftBias {
  const neutralBand = Math.max(5, Math.abs(referencePrice) * 0.001);
  if (gap > neutralBand) return 'up';
  if (gap < -neutralBand) return 'down';
  return 'flat';
}

export function buildGiftPremarketBacktest(
  giftMinuteCandles: Candle[],
  niftyDailyCandles: Candle[]
): GiftPremarketBacktestRow[] {
  const morningQuotes = new Map<string, Candle>();
  for (const candle of giftMinuteCandles) {
    const local = new Date((candle.time + 5.5 * 3600) * 1000);
    const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
    // Upstox marks GIFT Nifty global quotes as ~120 seconds delayed. At a
    // 09:14 IST decision time, 09:12 is the latest candle assumed observable.
    if (minute > 9 * 60 + 12) continue;
    const date = getIstDateKey(candle.time);
    const previous = morningQuotes.get(date);
    if (!previous || candle.time > previous.time) morningQuotes.set(date, candle);
  }

  const daily = [...niftyDailyCandles].sort((a, b) => a.time - b.time);
  const rows: GiftPremarketBacktestRow[] = [];
  for (let index = 1; index < daily.length; index++) {
    const previous = daily[index - 1];
    const current = daily[index];
    const date = getIstDateKey(current.time);
    const giftQuote = morningQuotes.get(date);
    if (!giftQuote || previous.close <= 0) continue;
    const indicatedGap = Number((giftQuote.close - previous.close).toFixed(2));
    const actualGap = Number((current.open - previous.close).toFixed(2));
    const indicatedBias = giftBiasForGap(indicatedGap, previous.close);
    const actualBias = giftBiasForGap(actualGap, previous.close);
    rows.push({
      date,
      giftAt914: giftQuote.close,
      previousNiftyClose: previous.close,
      indicatedGap,
      actualNiftyOpen: current.open,
      actualGap,
      indicatedBias,
      actualBias,
      correct: indicatedBias === actualBias,
    });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

export function createGiftSnapshot(input: Omit<GiftNiftySnapshot, 'rawGapPoints' | 'rawGapPercent' | 'bias'>): GiftNiftySnapshot {
  const rawGapPoints = Number((input.giftPrice - input.niftyPreviousClose).toFixed(2));
  const rawGapPercent = input.niftyPreviousClose > 0
    ? Number((rawGapPoints / input.niftyPreviousClose * 100).toFixed(2))
    : 0;
  return {
    ...input,
    rawGapPoints,
    rawGapPercent,
    bias: giftBiasForGap(rawGapPoints, input.niftyPreviousClose),
  };
}
