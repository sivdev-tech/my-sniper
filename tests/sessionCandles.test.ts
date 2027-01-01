import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRealtimeCandle } from '../src/engine/sessionCandles';

const ist = (date: string, hour: number, minute: number) =>
  Date.parse(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:30`) / 1000;

test('realtime ticks merge into the matching candle even when history has a later bar', () => {
  const candles = [
    { time: ist('2026-12-31', 9, 15), open: 100, high: 102, low: 99, close: 101, volume: 10 },
    { time: ist('2026-12-31', 9, 20), open: 101, high: 103, low: 100, close: 102, volume: 10 },
    { time: ist('2026-12-31', 9, 25), open: 102, high: 104, low: 101, close: 103, volume: 10 },
  ];

  const next = withRealtimeCandle(candles, 98, ist('2026-12-31', 9, 20) + 90, '5m');

  assert.equal(next.length, 3);
  assert.deepEqual(next[1], { ...candles[1], low: 98, close: 98 });
  assert.deepEqual(next[2], candles[2]);
});

test('realtime ticks start a new candle with a valid body and ignore out-of-session ticks', () => {
  const candles = [{ time: ist('2026-12-31', 9, 15), open: 100, high: 100, low: 100, close: 100, volume: 10 }];
  const next = withRealtimeCandle(candles, 105, ist('2026-12-31', 9, 20) + 30, '5m');
  assert.deepEqual(next.at(-1), { time: ist('2026-12-31', 9, 20), open: 105, high: 105, low: 105, close: 105, volume: 0 });

  const beforeOpen = withRealtimeCandle(next, 90, ist('2026-12-31', 9, 0), '5m');
  assert.deepEqual(beforeOpen, next);
});

test('realtime candles support milliseconds, timeframe rollovers, and daily session buckets', () => {
  const base = [{ time: ist('2026-12-31', 9, 15), open: 100, high: 100, low: 100, close: 100, volume: 10 }];
  const msTick = (ist('2026-12-31', 9, 31) + 1) * 1000;
  const fifteen = withRealtimeCandle(base, 110, msTick, '15m');
  assert.equal(fifteen.at(-1)?.time, ist('2026-12-31', 9, 30));
  assert.equal(fifteen.at(-1)?.open, 110);
  const hourly = withRealtimeCandle(base, 120, (ist('2026-12-31', 10, 16) + 1) * 1000, '1h');
  assert.equal(hourly.at(-1)?.time, ist('2026-12-31', 10, 15));
  const daily = withRealtimeCandle(base, 130, ist('2026-12-31', 15, 30), '1d');
  assert.equal(daily.length, 1);
  assert.equal(daily[0].high, 130);
  assert.equal(daily[0].close, 130);
});
