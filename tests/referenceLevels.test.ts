import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLastNDaysLevels } from '../src/engine/indicators';
import { computeSessionReferenceLevels } from '../src/engine/referenceLevels';

const ist = (date: string, minute: number) => Date.parse(`${date}T09:${String(15 + minute).padStart(2, '0')}:00+05:30`) / 1000;

test('two-session references use actual candles and preserve missing SNIPPER data', () => {
  const candles = [
    { time: ist('2026-12-29', 0), open: 100, high: 110, low: 95, close: 105, volume: 100 },
    { time: ist('2026-12-29', 5), open: 105, high: 108, low: 98, close: 101, volume: 200 },
    { time: ist('2026-12-30', 0), open: 101, high: 115, low: 99, close: 112, volume: 300 },
    { time: ist('2026-12-30', 5), open: 112, high: 114, low: 103, close: 104, volume: 400 },
  ];
  const daily = computeLastNDaysLevels(candles, 2);
  const references = computeSessionReferenceLevels(candles, daily, { '2026-12-30': 110 });

  assert.equal(references.length, 2);
  assert.deepEqual(references.map((r) => r.dateKey), ['2026-12-30', '2026-12-29']);
  assert.deepEqual(references.map((r) => [r.high, r.low]), [[115, 99], [110, 95]]);
  assert.equal(references[0].sniper, 110);
  assert.equal(references[1].sniper, null);
  for (const level of references) {
    assert.ok(level.poc !== null && level.vah !== null && level.val !== null);
  }
});
