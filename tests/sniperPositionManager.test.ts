import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POSITION_MANAGEMENT_CONFIG, costAdjustedBreakEvenTrigger, manageSniperPositions, type PositionManagementConfig } from '../src/engine/sniperPositionManager';
import type { SniperEngineResult, SniperPairSignal, SniperOptionSide } from '../src/engine/sniperPair';
import type { Candle } from '../src/types/trading';

const base = Date.parse('2026-12-29T03:45:00Z') / 1000;
const bar = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, volume: 100 });
function signal(side: SniperOptionSide, barIndex: number, overrides: Partial<SniperPairSignal> = {}): SniperPairSignal {
  return { id: `${side}-${barIndex}`, setupId: `${side}-${barIndex}`, type: 'SNIPER_SUPPORT_BOUNCE', lifecycle: 'ENTRY_CONFIRMED', symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', optionType: side, instrumentKey: `NSE_FO|${side}`, timestamp: base + barIndex * 300 + 300, setupDetectedAt: base + barIndex * 300, setupCandleOpenTime: base + barIndex * 300, candleTime: base + barIndex * 300, candleOpenTime: base + barIndex * 300, candleCloseTime: base + barIndex * 300 + 300, confirmationTime: base + barIndex * 300 + 300, entryEligibleAt: base + barIndex * 300 + 300, confirmationDelaySeconds: 0, provisional: false, timeframeSeconds: 300, barIndex, sniperLevel: 32.9, triggerPrice: 42, confirmationReason: 'Fixture confirmed candle.', invalidationLevel: 38, target1Price: 46, targetPrice: 58, bias: 'bullish', oppositeOption: { optionType: side === 'CE' ? 'PE' : 'CE', close: 40, changePct3Bars: 0, momentumWeakening: false, lifecycle: 'WATCHING' }, underlyingClose: 25200, ...overrides };
}
function result(ce: Candle[], pe: Candle[], signals: SniperPairSignal[] = []): SniperEngineResult {
  return { readiness: { ready: true, reason: '', commonBars: ce.length, droppedUnalignedBars: 0, source: 'historical' }, bars: ce.map((candle, index) => ({ time: candle.time, ce: candle, pe: pe[index], underlying: bar(candle.time, 25200, 25210, 25190, 25205) })), timeframeSeconds: 300, strategyMode: 'BALANCED', lifecycle: { CE: 'WATCHING', PE: 'WATCHING' }, signals };
}
const flatPe = (count: number) => Array.from({ length: count }, (_, i) => bar(base + i * 300, 60, 61, 59, 60));
const config = (overrides: Partial<PositionManagementConfig> = {}): PositionManagementConfig => ({ ...DEFAULT_POSITION_MANAGEMENT_CONFIG, lotSize: 65, brokeragePerOrderRs: 30, slippagePoints: 0.1, cooldownSeconds: 0, ...overrides });

test('cost adjusted break-even covers both order fees and adverse slippage', () => {
  const stop = costAdjustedBreakEvenTrigger(42.1, 65, 30, 0.1);
  assert.ok(stop > 42.1);
  assert.ok(stop < 44);
});

test('break-even activates only after a completed favorable candle and exits next candle', () => {
  const times = [0, 1, 2, 3].map((i) => base + i * 300);
  const ce = [bar(times[0], 40, 42, 39, 41), bar(times[1], 42, 49, 40, 48), bar(times[2], 49, 49.5, 48, 48.5), bar(times[3], 44, 45, 41, 42)];
  const replay = manageSniperPositions(result(ce, flatPe(4), [signal('CE', 0)]), config({ policy: 'BREAK_EVEN', breakEvenAtR: 1 }));
  assert.equal(replay.trades.length, 1);
  assert.equal(replay.trades[0].exitReason, 'BREAK_EVEN');
  assert.equal(replay.trades[0].exitTime, times[3] + 300);
  assert.ok(replay.trades[0].finalStop > replay.trades[0].initialStop);
  assert.equal(replay.trades[0].stopChanges[0].time, times[2]);
});

test('target trailing stop never moves down and applies after the candle that moved it', () => {
  const times = [0, 1, 2, 3, 4].map((i) => base + i * 300);
  const ce = [bar(times[0], 40, 42, 39, 41), bar(times[1], 42, 50, 40, 49.5), bar(times[2], 49.5, 54, 49.2, 53.5), bar(times[3], 53.5, 58, 53.2, 57.5), bar(times[4], 55, 56, 50, 51)];
  const replay = manageSniperPositions(result(ce, flatPe(5), [signal('CE', 0, { targetPrice: 80 })]), config({ policy: 'TARGET_TRAIL', trailingBufferPoints: 1 }));
  const changes = replay.trades[0].stopChanges.map((change) => change.price);
  assert.ok(changes.length >= 2);
  assert.deepEqual(changes, [...changes].sort((a, b) => a - b));
  assert.equal(replay.trades[0].exitReason, 'TRAILING_STOP');
  assert.equal(replay.trades[0].exitTime, times[4]);
});

test('gap through initial stop fills at the worse next candle open', () => {
  const times = [0, 1, 2].map((i) => base + i * 300);
  const ce = [bar(times[0], 40, 42, 39, 41), bar(times[1], 42, 44, 40, 43), bar(times[2], 35, 37, 34, 36)];
  const replay = manageSniperPositions(result(ce, flatPe(3), [signal('CE', 0)]), config());
  assert.equal(replay.trades[0].exitReason, 'STOP_LOSS');
  assert.equal(replay.trades[0].exitPrice, 34.9);
});

test('confirmed opposite reversal exits then reevaluates one opposite entry without overlap', () => {
  const times = [0, 1, 2, 3, 4].map((i) => base + i * 300);
  const ce = [bar(times[0], 40, 42, 39, 41), bar(times[1], 42, 45, 40, 44), bar(times[2], 44, 46, 43, 45), bar(times[3], 44, 45, 40, 41), bar(times[4], 41, 43, 40, 42)];
  const pe = [bar(times[0], 60, 62, 59, 61), bar(times[1], 60, 63, 59, 62), bar(times[2], 62, 65, 61, 64), bar(times[3], 64, 68, 63, 67), bar(times[4], 67, 70, 66, 69)];
  const opposite = signal('PE', 2, { id: 'PE-2', triggerPrice: 64 });
  const replay = manageSniperPositions(result(ce, pe, [signal('CE', 0), opposite, { ...opposite }]), config({ reversalPolicy: 'EXIT_AND_REEVALUATE' }));
  assert.equal(replay.trades.length, 1);
  assert.equal(replay.trades[0].exitReason, 'OPPOSITE_REVERSAL');
  assert.equal(replay.trades[0].exitTime, times[3]);
  assert.equal(replay.openPosition?.side, 'PE');
  assert.equal(replay.openPosition?.entryTime, times[3]);
  assert.equal(replay.events.filter((event) => event.kind === 'ENTRY').length, 2);
});

test('exit-on-confirmed-reversal closes the held side without opening the opposite side', () => {
  const times = [0, 1, 2, 3, 4].map((i) => base + i * 300);
  const ce = times.map((time) => bar(time, 40, 44, 39, 43));
  const pe = times.map((time) => bar(time, 60, 65, 59, 64));
  const replay = manageSniperPositions(result(ce, pe, [signal('CE', 0), signal('PE', 2, { id: 'PE-2' })]), config({ reversalPolicy: 'EXIT_ON_CONFIRMED_REVERSAL' }));
  assert.equal(replay.trades.length, 1);
  assert.equal(replay.trades[0].exitReason, 'OPPOSITE_REVERSAL');
  assert.equal(replay.openPosition, null);
});

test('provisional opposite signals are ignored and missing/stale readiness cannot enter', () => {
  const times = [0, 1, 2].map((i) => base + i * 300);
  const ce = times.map((time) => bar(time, 40, 42, 39, 41));
  const early = signal('PE', 1, { provisional: true, id: 'PE-EARLY' });
  const replay = manageSniperPositions(result(ce, flatPe(3), [signal('CE', 0), early]), config({ reversalPolicy: 'EXIT_AND_REEVALUATE' }));
  assert.equal(replay.trades.length, 0);
  assert.equal(replay.openPosition?.side, 'CE');
  const unavailable = result(ce, flatPe(3)); unavailable.readiness.ready = false; unavailable.readiness.reason = 'stale';
  assert.equal(manageSniperPositions(unavailable, config()).openPosition, null);
});

test('daily trade cap blocks re-entry after reversal and one lot is always whole', () => {
  const times = [0, 1, 2, 3].map((i) => base + i * 300);
  const ce = times.map((time) => bar(time, 40, 42, 39, 41));
  const pe = times.map((time) => bar(time, 60, 62, 59, 61));
  const replay = manageSniperPositions(result(ce, pe, [signal('CE', 0), signal('PE', 2, { id: 'PE-2' })]), config({ reversalPolicy: 'EXIT_AND_REEVALUATE', maximumDailyTrades: 1 }));
  assert.equal(replay.trades.length, 1);
  assert.equal(replay.trades[0].quantity, 65);
  assert.ok(replay.blockedSignals.some((item) => item.reason === 'Daily trade limit reached.'));
});

test('session close is recorded at the candle close and incomplete archives remain open', () => {
  const open = Date.parse('2026-12-29T09:15:00+05:30') / 1000;
  const times = Array.from({ length: 75 }, (_, index) => open + index * 300);
  const ce = times.map((time, index) => bar(time, index ? 43 : 40, index ? 45 : 42, index ? 42 : 39, index ? 44 : 41));
  const session = manageSniperPositions(result(ce, flatPe(times.length), [signal('CE', 0)]), config({ maxHoldingBars: 100 }));
  assert.equal(session.trades[0].exitReason, 'SESSION_CLOSE');
  assert.equal(session.trades[0].exitTime, times.at(-1)! + 300);
  const partial = manageSniperPositions(result(ce.slice(0, 3), flatPe(3), [signal('CE', 0)]), config({ maxHoldingBars: 100 }));
  assert.ok(partial.openPosition);
  assert.match(partial.note, /archive ends before session close/);
});
