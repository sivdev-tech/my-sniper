import type { Candle, DailyLevel, SessionReferenceLevel } from '../types/trading';
import { computeRangeVolumeProfile } from './indicators';

/** Build reversal references from observed candles; missing values stay null. */
export function computeSessionReferenceLevels(
  candles: Candle[],
  dailyLevels: DailyLevel[],
  sniperByDate: Record<string, number | null> = {}
): SessionReferenceLevel[] {
  return dailyLevels
    .filter((level) => level.rank <= 2)
    .sort((a, b) => a.rank - b.rank)
    .map((level) => {
      const profile = candles.length > 0
        ? computeRangeVolumeProfile(candles, level.startIndex, level.endIndex, 32, 70)
        : null;
      return {
        dateKey: level.dateKey,
        label: level.label,
        shortLabel: level.shortLabel,
        rank: level.rank,
        high: level.high,
        low: level.low,
        sniper: sniperByDate[level.dateKey] ?? null,
        poc: profile?.poc ?? null,
        vah: profile?.vah ?? null,
        val: profile?.val ?? null,
      };
    });
}
