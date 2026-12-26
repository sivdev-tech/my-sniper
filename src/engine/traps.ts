import type { Candle, DailyLevel } from '../types/trading';

export type TrapKind = 'bull_trap' | 'bear_trap';

export interface MarketTrapSignal {
  id: string;
  barIndex: number;
  time: number;
  kind: TrapKind;
  label: string;
  shortTag: string;
  levelLabel: string;
  levelPrice: number;
  sweepPrice: number;
  closePrice: number;
  wickPct: number;
  volumeRatio: number;
  confidence: 'high' | 'medium';
  suggestedSide: 'PE' | 'CE';
  explanation: string;
}

/**
 * Detects real Bull Traps (liquidity sweep above swing high / prior day high that closes sharply back below)
 * and Bear Traps (liquidity sweep below swing low / prior day low that closes sharply back above)
 * purely from OHLCV candle data.
 */
export function detectMarketTraps(
  candles: Candle[],
  dailyLevels: DailyLevel[] = [],
  lookback = 12
): MarketTrapSignal[] {
  if (candles.length < lookback + 4) return [];

  const traps: MarketTrapSignal[] = [];
  const lastByKind = new Map<TrapKind, number>();

  for (let i = lookback; i < candles.length; i++) {
    const bar = candles[i];
    const range = bar.high - bar.low;
    if (range <= 0) continue;

    // Average volume over trailing 15 bars
    let volSum = 0;
    let volCount = 0;
    const vStart = Math.max(0, i - 15);
    for (let k = vStart; k < i; k++) {
      if (candles[k].volume > 0) {
        volSum += candles[k].volume;
        volCount++;
      }
    }
    const avgVol = volCount > 0 ? volSum / volCount : 0;
    const volRatio = avgVol > 0 ? bar.volume / avgVol : 1;

    // Rolling swing high/low excluding current bar
    let swingHigh = -Infinity;
    let swingLow = Infinity;
    for (let k = i - lookback; k < i; k++) {
      if (candles[k].high > swingHigh) swingHigh = candles[k].high;
      if (candles[k].low < swingLow) swingLow = candles[k].low;
    }

    // Also include prior day high/low if available
    const priorDay = dailyLevels.find((d) => d.rank === 2);
    const bodyTop = Math.max(bar.open, bar.close);
    const bodyBot = Math.min(bar.open, bar.close);
    const upperWick = bar.high - bodyTop;
    const lowerWick = bodyBot - bar.low;
    const upperWickPct = (upperWick / range) * 100;
    const lowerWickPct = (lowerWick / range) * 100;

    // 1. Bull Trap: spikes above swing high or prior day high, closes back below with rejection wick
    const bullLevel =
      priorDay && Math.abs(bar.high - priorDay.high) / Math.max(1, priorDay.high) < 0.004 && bar.high > priorDay.high && bar.close < priorDay.high
        ? { price: priorDay.high, label: 'PDH' }
        : bar.high > swingHigh && bar.close < swingHigh
        ? { price: swingHigh, label: `${lookback}-Bar High` }
        : null;

    if (bullLevel && (upperWickPct >= 42 || (bar.close < bar.open && bar.close < bullLevel.price))) {
      const prevIdx = lastByKind.get('bull_trap') ?? -99;
      if (i - prevIdx >= 5) {
        const highConf = upperWickPct >= 52 || volRatio >= 1.35;
        traps.push({
          id: `trap-bull-${bar.time}`,
          barIndex: i,
          time: bar.time,
          kind: 'bull_trap',
          label: 'Bull Trap',
          shortTag: 'B-TRAP',
          levelLabel: bullLevel.label,
          levelPrice: Number(bullLevel.price.toFixed(2)),
          sweepPrice: Number(bar.high.toFixed(2)),
          closePrice: Number(bar.close.toFixed(2)),
          wickPct: Math.round(upperWickPct),
          volumeRatio: Number(volRatio.toFixed(2)),
          confidence: highConf ? 'high' : 'medium',
          suggestedSide: 'PE',
          explanation: `Swept ${bullLevel.label} (${bullLevel.price.toFixed(0)}) to ${bar.high.toFixed(0)}, rejected with ${Math.round(upperWickPct)}% upper wick and closed below — buyers trapped.`,
        });
        lastByKind.set('bull_trap', i);
        continue;
      }
    }

    // 2. Bear Trap: spikes below swing low or prior day low, closes back above with rejection wick
    const bearLevel =
      priorDay && Math.abs(bar.low - priorDay.low) / Math.max(1, priorDay.low) < 0.004 && bar.low < priorDay.low && bar.close > priorDay.low
        ? { price: priorDay.low, label: 'PDL' }
        : bar.low < swingLow && bar.close > swingLow
        ? { price: swingLow, label: `${lookback}-Bar Low` }
        : null;

    if (bearLevel && (lowerWickPct >= 42 || (bar.close > bar.open && bar.close > bearLevel.price))) {
      const prevIdx = lastByKind.get('bear_trap') ?? -99;
      if (i - prevIdx >= 5) {
        const highConf = lowerWickPct >= 52 || volRatio >= 1.35;
        traps.push({
          id: `trap-bear-${bar.time}`,
          barIndex: i,
          time: bar.time,
          kind: 'bear_trap',
          label: 'Bear Trap',
          shortTag: 'S-TRAP',
          levelLabel: bearLevel.label,
          levelPrice: Number(bearLevel.price.toFixed(2)),
          sweepPrice: Number(bar.low.toFixed(2)),
          closePrice: Number(bar.close.toFixed(2)),
          wickPct: Math.round(lowerWickPct),
          volumeRatio: Number(volRatio.toFixed(2)),
          confidence: highConf ? 'high' : 'medium',
          suggestedSide: 'CE',
          explanation: `Swept ${bearLevel.label} (${bearLevel.price.toFixed(0)}) to ${bar.low.toFixed(0)}, rejected with ${Math.round(lowerWickPct)}% lower wick and closed above — sellers trapped.`,
        });
        lastByKind.set('bear_trap', i);
      }
    }
  }

  return traps.reverse().slice(0, 18);
}
