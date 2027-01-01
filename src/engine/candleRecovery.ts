import type { Candle } from '../types/trading';
import type { LocalTradingStore, WorkerLeaseToken } from './localStore';
import { istParts } from './dailyMonitoring';
import { isSnipperTradingDate } from './snipper';

type FetchHistory = (key: string, interval: '5m', date: string) => Promise<{ source: string; candles: Candle[] }>;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/** Bounded per-instrument attempt budget with exponential backoff; the spacing
 * before every call also keeps the adapter inside the broker rate limit. */
const MAX_FETCH_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = 1000;

export async function recoverCandleGaps(store: LocalTradingStore, lease: WorkerLeaseToken, now: number,
  fetchHistory: FetchHistory, wait = pause, onlyDate?: string) {
  const results = [];
  for (const date of store.recoveryDates(istParts(new Date(now * 1000)).date)) {
    if (onlyDate && date !== onlyDate) continue;
    if (!isSnipperTradingDate(date)) continue;
    const start = Date.parse(date + 'T09:15:00+05:30') / 1000;
    const slots = Array.from({ length: 75 }, (_, i) => start + i * 300).filter(time => time + 300 <= now);
    for (const pair of store.monitoredContractPairs(date)) {
      if (pair.role !== 'monitored') continue;
      const legs = [['CE', pair.ceKey, pair.metadata.ce], ['PE', pair.peKey, pair.metadata.pe],
        ['SPOT', pair.underlyingKey, pair.metadata.underlying]] as const;
      if (pair.expiry < date || new Set(legs.map(([, key]) => key)).size !== 3 || legs.some(([side, key, raw]) => {
        const meta = raw as Record<string, unknown> | null;
        return !key || meta?.instrument_key !== key || (side !== 'SPOT' &&
          (meta.expiry !== pair.expiry || meta.instrument_type !== side || meta.strike_price !== pair.strike));
      })) throw new Error('Invalid persisted contract metadata');
      const sets: Set<number>[] = [];
      for (const [side, key] of legs) {
        const collected = new Set(store.monitoringCandles(date, key, start).map(bar => bar.time));
        const missing = new Set(slots.filter(time => !collected.has(time)));
        sets.push(collected);
        if (!missing.size) continue;
        for (let attempt = 0; attempt < MAX_FETCH_ATTEMPTS; attempt++) {
          await wait(RETRY_BACKOFF_MS * 2 ** attempt);
          const history = await fetchHistory(key, '5m', date).catch(() => null);
          if (history?.source !== 'upstox_live') continue;
          const bars = history.candles.filter(bar => missing.has(bar.time)).map(bar => ({
            ...bar, instrumentKey: key, optionType: side, timeframe: '5m', source: 'HISTORICAL_BROKER',
          }));
          store.saveMonitoringCandles(date, bars, lease);
          const stored = store.monitoringCandles(date, key, start);
          for (const bar of stored) collected.add(bar.time);
          // Stop as soon as a missing slot was filled; malformed or empty
          // batches stay inside the bounded retry budget instead of waiting
          // for the next recovery pass.
          if (stored.some(bar => missing.has(bar.time))) break;
        }
      }
      results.push({ date, ceKey: pair.ceKey, peKey: pair.peKey, expected: slots.length,
        synchronized: slots.filter(t => sets.every(set => set.has(t))).length });
    }
  }
  return results;
}
