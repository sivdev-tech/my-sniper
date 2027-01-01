export type PriceRangeLike = { from: number; to: number } | null | undefined;

export function candlePriceBounds(
  candles: Array<{ high: number; low: number }>
): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const candle of candles) {
    if (Number.isFinite(candle.low)) min = Math.min(min, candle.low);
    if (Number.isFinite(candle.high)) max = Math.max(max, candle.high);
  }
  return Number.isFinite(min) && Number.isFinite(max) && min <= max ? { min, max } : null;
}

/** True when a persisted/manual chart range cannot display the current candles. */
export function isDetachedPriceRange(
  visible: PriceRangeLike,
  bounds: { min: number; max: number } | null
): boolean {
  if (!visible || !bounds || !Number.isFinite(visible.from) || !Number.isFinite(visible.to)) return true;
  const span = Math.max(0, bounds.max - bounds.min);
  const padding = Math.max(span * 0.05, Math.max(Math.abs(bounds.min), Math.abs(bounds.max)) * 0.0025, 1);
  return visible.to < bounds.min - padding || visible.from > bounds.max + padding;
}

/** Prevent levels from an old symbol from expanding the current instrument's axis. */
export function levelsInsidePriceDomain(
  levels: number[],
  bounds: { min: number; max: number } | null
): number[] {
  if (!bounds) return [];
  const center = (bounds.min + bounds.max) / 2;
  const span = Math.max(0, bounds.max - bounds.min);
  const padding = Math.max(span * 3, Math.abs(center) * 0.08, 10);
  return levels.filter((value) => Number.isFinite(value) && value >= bounds.min - padding && value <= bounds.max + padding);
}
