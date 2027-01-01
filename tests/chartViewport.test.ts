import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candlePriceBounds, isDetachedPriceRange, levelsInsidePriceDomain } from '../src/utils/chartViewport';

test('chart viewport detects a stale instrument scale', () => {
  const bounds = candlePriceBounds([{ low: 25_020, high: 25_120 }]);
  assert.deepEqual(bounds, { min: 25_020, max: 25_120 });
  assert.equal(isDetachedPriceRange({ from: 80_800, to: 82_800 }, bounds), true);
  assert.equal(isDetachedPriceRange({ from: 24_900, to: 25_250 }, bounds), false);
});

test('chart overlay levels from another instrument are excluded', () => {
  const bounds = { min: 25_020, max: 25_120 };
  assert.deepEqual(levelsInsidePriceDomain([25_000, 25_200, 82_500], bounds), [25_000, 25_200]);
});
