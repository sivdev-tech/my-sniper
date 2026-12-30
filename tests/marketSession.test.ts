import { test } from 'node:test';
import assert from 'node:assert/strict';
import { earliestTradableOptionDate, nseMarketPhase, snipperForecastTargetDate } from '../src/engine/marketSession';
import { aggregateSessionCandles, verifiedOptionSessionClose, withRealtimeCandle } from '../src/engine/sessionCandles';
import { getUpcomingExpiries } from '../src/engine/options';
import type { Candle } from '../src/types/trading';

const at = (time: string) => new Date(`2026-12-29T${time}Z`);
const bar = (time: string, price: number): Candle => ({
  time: Date.parse(`2026-12-29T${time}Z`) / 1000,
  open: price, high: price, low: price, close: price, volume: 1,
});

test('NIFTY rolls from the expiring 29 Dec contract to the 5 Jan weekly contract at 15:30 IST', () => {
  assert.equal(earliestTradableOptionDate(at('09:59:59')), '2026-12-29');
  assert.equal(earliestTradableOptionDate(at('10:00:00')), '2026-12-30');
  assert.equal(getUpcomingExpiries(at('09:59:59'))[0].date, '2026-12-29');
  assert.equal(getUpcomingExpiries(at('10:00:00'))[0].date, '2027-01-05');
  assert.equal(getUpcomingExpiries(new Date('2026-12-30T03:45:00Z'))[0].date, '2027-01-05');
});

test('CAS and index derivative windows differ on expiry day', () => {
  assert.deepEqual(nseMarketPhase(at('09:59:59'), '2026-12-29'), { cash: 'continuous', indexOptionsOpen: true });
  assert.deepEqual(nseMarketPhase(at('10:00:00'), '2026-12-29'), { cash: 'cas', indexOptionsOpen: false });
  assert.deepEqual(nseMarketPhase(at('10:00:00'), '2027-01-05'), { cash: 'cas', indexOptionsOpen: true });
  assert.deepEqual(nseMarketPhase(at('10:10:00'), '2027-01-05'), { cash: 'matching', indexOptionsOpen: true });
  assert.deepEqual(nseMarketPhase(at('10:15:00'), '2027-01-05'), { cash: 'closed', indexOptionsOpen: false });
});

test('morning forecast refresh recovers today’s record and evening schedules tomorrow', () => {
  assert.equal(snipperForecastTargetDate(at('10:10:00')), '2026-12-29');
  assert.equal(snipperForecastTargetDate(at('10:20:00')), '2026-12-30');
  assert.equal(snipperForecastTargetDate(new Date('2026-12-30T02:16:00Z')), '2026-12-30');
});

test('broker CAS candles survive five-minute aggregation, including the final 15:45 stamp', () => {
  const rows = [bar('09:59:00', 25223.85), bar('10:00:00', 25223.45), bar('10:04:00', 25274.85), bar('10:15:00', 25274.85), bar('10:16:00', 26000)];
  const result = aggregateSessionCandles(rows, 5);
  assert.equal(result.length, 3);
  assert.equal(result[1].time, bar('10:00:00', 0).time);
  assert.equal(result[1].open, 25223.45);
  assert.equal(result[1].close, 25274.85);
  assert.equal(result[2].time, bar('10:10:00', 0).time);
  assert.equal(result[2].close, 25274.85);
});

test('realtime candle updater uses the correct IST session origin and accepts seconds or milliseconds', () => {
  const base = [bar('09:55:00', 25223.85)];
  const next = withRealtimeCandle(base, 25274.85, Date.parse('2026-12-29T10:00:00Z'), '5m');
  assert.equal(next.length, 2);
  assert.equal(next[1].time, bar('10:00:00', 0).time);
  assert.equal(next[1].close, 25274.85);
  assert.equal(withRealtimeCandle(next, 25280, bar('10:04:00', 0).time, '5m')[1].high, 25280);
  assert.equal(withRealtimeCandle(next, 26000, Date.parse('2026-12-29T10:16:00Z'), '5m'), next);
});

test('forecast premiums come from closing-session contract candles on the input date', () => {
  const ce = [bar('09:55:00', 180), bar('10:10:00', 111.8), bar('10:14:00', 111.8)];
  const pe = [bar('09:55:00', 90), bar('10:14:00', 115.05)];
  assert.equal(verifiedOptionSessionClose(ce, '2026-12-29', '2027-01-05'), 111.8);
  assert.equal(verifiedOptionSessionClose(pe, '2026-12-29', '2027-01-05'), 115.05);
  assert.equal((111.8 + 115.05) / 2, 113.425);
  assert.equal(verifiedOptionSessionClose([bar('09:55:00', 180)], '2026-12-29', '2027-01-05'), null);
  assert.equal(verifiedOptionSessionClose([bar('09:59:00', 8.5)], '2026-12-29', '2026-12-29'), 8.5);
  assert.equal(verifiedOptionSessionClose(ce, '2026-12-30', '2027-01-05'), null);
});
