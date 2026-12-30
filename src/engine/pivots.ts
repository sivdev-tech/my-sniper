import type { Candle } from '../types/trading';

export interface ClassicPivotLevels {
  pivot: number;
  r1: number;
  r2: number;
  s1: number;
  s2: number;
}

export function classicPivotLevels(input: Pick<Candle, 'high' | 'low' | 'close'>): ClassicPivotLevels {
  const pivot = (input.high + input.low + input.close) / 3;
  return {
    pivot,
    r1: 2 * pivot - input.low,
    r2: pivot + (input.high - input.low),
    s1: 2 * pivot - input.high,
    s2: pivot - (input.high - input.low),
  };
}

export interface PivotRangeBacktest {
  sessions: number;
  touchesR1: number;
  touchesR2: number;
  touchesS1: number;
  touchesS2: number;
  closesAbovePivot: number;
  closesBelowPivot: number;
}

/** Descriptive next-session range touches; daily OHLC cannot establish event order or fills. */
export function backtestDailyPivotTouches(candles: Candle[], limit = 20): PivotRangeBacktest {
  const bars = candles.filter((bar) =>
    [bar.high, bar.low, bar.close].every(Number.isFinite) && bar.high >= bar.low && bar.close > 0
  );
  const firstIndex = Math.max(1, bars.length - Math.max(1, limit));
  const result: PivotRangeBacktest = {
    sessions: 0,
    touchesR1: 0,
    touchesR2: 0,
    touchesS1: 0,
    touchesS2: 0,
    closesAbovePivot: 0,
    closesBelowPivot: 0,
  };

  for (let i = firstIndex; i < bars.length; i++) {
    const prior = bars[i - 1];
    const next = bars[i];
    const levels = classicPivotLevels(prior);
    result.sessions++;
    if (next.high >= levels.r1) result.touchesR1++;
    if (next.high >= levels.r2) result.touchesR2++;
    if (next.low <= levels.s1) result.touchesS1++;
    if (next.low <= levels.s2) result.touchesS2++;
    if (next.close > levels.pivot) result.closesAbovePivot++;
    if (next.close < levels.pivot) result.closesBelowPivot++;
  }
  return result;
}
