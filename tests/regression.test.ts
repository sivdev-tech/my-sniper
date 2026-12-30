import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zoomRange, installChartZoom } from '../src/utils/chartZoom';
import { deriveSnipperRecord, isSnipperTradingDate, isNseBseSettlementHoliday, isMcxFullDayHoliday, isNseBseMuhuratDate, nextSnipperTradingDate, SNIPPER_SEED, SNIPPER_HOLIDAYS, NSE_BSE_2027_WEEKDAY_TRADING_HOLIDAYS, NSE_BSE_2027_WEEKEND_HOLIDAYS, NSE_BSE_2027_SETTLEMENT_HOLIDAYS, snipperInputLevelsFromClose, snipperValueFromPremiums } from '../src/engine/snipper';
import { computeLastNDaysLevels } from '../src/engine/indicators';
import { assertLiveTradingDisabled } from '../serverSafety';
import { isPaperAutoExecutionEligible } from '../algoEngine';
import { buildGiftPremarketBacktest, createGiftSnapshot, giftBiasForGap } from '../src/engine/giftNifty';

test('Ctrl wheel zoom preserves pointer position and clamps the visible span', () => {
  const zoomed = zoomRange(0, 100, 25, -100)!;
  assert.ok(zoomed.to - zoomed.from < 100);
  assert.ok(Math.abs((25 - zoomed.from) / (zoomed.to - zoomed.from) - 0.25) < 1e-10);
  assert.equal(zoomRange(10, 10, 10, 1), null);
  assert.equal(zoomRange(0, 5, 2, -100)!.to - zoomRange(0, 5, 2, -100)!.from, 5);
});

test('Ctrl wheel listener blocks browser zoom, ordinary wheel remains native, cleanup removes listener', () => {
  let listener: any; let removed = false; let range: any; let prevented = 0;
  const host = { addEventListener: (_: string, cb: any, opts: any) => { listener = cb; assert.equal(opts.passive, false); assert.equal(opts.capture, true); }, removeEventListener: (_: string, cb: any) => { removed = cb === listener; }, getBoundingClientRect: () => ({ left: 0 }), clientHeight: 300 };
  const chart = { timeScale: () => ({ getVisibleLogicalRange: () => ({ from: 0, to: 100 }), coordinateToLogical: () => 50, setVisibleLogicalRange: (r: any) => { range = r; } }) };
  const cleanup = installChartZoom(host as any, chart as any);
  const event = { ctrlKey: false, metaKey: false, clientX: 50, deltaY: -50, deltaMode: 0, preventDefault: () => { prevented++; }, stopImmediatePropagation() {} };
  listener(event); assert.equal(prevented, 0);
  listener({ ...event, ctrlKey: true }); assert.equal(prevented, 1); assert.ok(range.to - range.from < 100);
  cleanup(); assert.equal(removed, true);
});

test('daily levels retain the previous available session across holiday/weekend gaps', () => {
  const bar = (date: string, high: number, low: number) => ({ time: Date.parse(date) / 1000, open: low, high, low, close: high, volume: 1 });
  const levels = computeLastNDaysLevels([bar('2026-12-24T04:00:00Z', 120, 90), bar('2026-12-24T05:00:00Z', 125, 95), bar('2026-12-28T04:00:00Z', 110, 100)], 2);
  assert.equal(levels[1].dateKey, '2026-12-24'); assert.equal(levels[1].high, 125); assert.equal(levels[1].low, 90);
});

test('SNIPPER formulas match independently calculated reference values', () => {
  const record = { ...SNIPPER_SEED[0], high: 120, low: 90, close: 105, fundFlow: 100, ce: 8, pe: 12 };
  const classic = deriveSnipperRecord(record, 26.11, 'classic_pivot');
  assert.equal(classic.center, 105); assert.equal(classic.high2, 120); assert.equal(classic.high1, 135); assert.equal(classic.low2, 90); assert.equal(classic.low1, 75);
  const original = deriveSnipperRecord(record, 26.11, 'original_2611');
  assert.equal(original.sniper, 10); assert.ok(Math.abs(original.high2 - 102.611) < 1e-9); assert.ok(Math.abs(original.high1 - 113.9165) < 1e-9);
  const hybrid = deriveSnipperRecord(record, 26.11, 'hybrid_2611');
  assert.ok(Math.abs(hybrid.high1 - 110.444) < 1e-9); assert.equal(hybrid.potential, 'PE');
});

test('calendar rejects impossible dates and skips configured Christmas/weekend', () => {
  assert.equal(isSnipperTradingDate('2026-02-30'), false);
  assert.equal(isSnipperTradingDate('2026-99-99'), false);
  assert.equal(nextSnipperTradingDate('2026-12-24'), '2026-12-28');
});

test('2027 market calendar separates NSE/BSE closures, weekend dates, settlement-only days and MCX closures', () => {
  assert.equal(NSE_BSE_2027_WEEKDAY_TRADING_HOLIDAYS.length, 10);
  assert.equal(NSE_BSE_2027_WEEKEND_HOLIDAYS.length, 9);
  assert.ok(NSE_BSE_2027_WEEKDAY_TRADING_HOLIDAYS.every((holiday) => SNIPPER_HOLIDAYS.has(holiday.date)));
  assert.ok(NSE_BSE_2027_WEEKEND_HOLIDAYS.every((holiday) => !isSnipperTradingDate(holiday.date)));
  assert.equal(NSE_BSE_2027_SETTLEMENT_HOLIDAYS.length, 4);
  assert.ok(NSE_BSE_2027_SETTLEMENT_HOLIDAYS.every((holiday) => isNseBseSettlementHoliday(holiday.date) && isSnipperTradingDate(holiday.date)));
  assert.equal(isSnipperTradingDate('2027-01-01'), true);
  assert.equal(isNseBseMuhuratDate('2027-10-29'), true);
  assert.equal(isSnipperTradingDate('2027-10-29'), false);
  assert.equal(isMcxFullDayHoliday('2027-03-26'), true);
  assert.equal(isMcxFullDayHoliday('2027-03-10'), false);
});

test('SNIPPER record inputs round close to nearest hundred and use fixed 100-point strikes', () => {
  assert.deepEqual(snipperInputLevelsFromClose(25475), { fundFlow: 25500, ceStrike: 25600, peStrike: 25400 });
  assert.deepEqual(snipperInputLevelsFromClose(25424.99), { fundFlow: 25400, ceStrike: 25500, peStrike: 25300 });
  assert.deepEqual(snipperInputLevelsFromClose(25450), { fundFlow: 25500, ceStrike: 25600, peStrike: 25400 });
  assert.throws(() => snipperInputLevelsFromClose(0), /positive finite number/);
});

test('SNIPPER value is the average of the selected CE and PE premiums', () => {
  assert.equal(snipperValueFromPremiums(50, 30), 40);
  assert.equal(snipperValueFromPremiums(56.4, 72.55), 64.475);
  assert.throws(() => snipperValueFromPremiums(-1, 20), /non-negative numbers/);
});

test('GIFT Nifty 9:14 history compares indication with the actual NIFTY open', () => {
  const gift = [
    { time: Date.parse('2026-12-29T03:42:00Z') / 1000, open: 25090, high: 25105, low: 25080, close: 25100, volume: 1 },
    { time: Date.parse('2026-12-29T03:44:00Z') / 1000, open: 24890, high: 24905, low: 24880, close: 24900, volume: 1 },
    { time: Date.parse('2026-12-30T03:42:00Z') / 1000, open: 24960, high: 24970, low: 24940, close: 24950, volume: 1 },
  ];
  const nifty = [
    { time: Date.parse('2026-12-28T00:00:00Z') / 1000, open: 24950, high: 25050, low: 24900, close: 25000, volume: 1 },
    { time: Date.parse('2026-12-29T00:00:00Z') / 1000, open: 25070, high: 25120, low: 25020, close: 25020, volume: 1 },
    { time: Date.parse('2026-12-30T00:00:00Z') / 1000, open: 24920, high: 25000, low: 24890, close: 24900, volume: 1 },
  ];
  const rows = buildGiftPremarketBacktest(gift, nifty);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, '2026-12-30');
  assert.equal(rows[0].indicatedBias, 'down');
  assert.equal(rows[0].actualBias, 'down');
  assert.equal(rows[0].correct, true);
  assert.equal(rows[1].indicatedGap, 100);
  assert.equal(rows[1].giftAt914, 25100);
  assert.equal(rows[1].actualGap, 70);
  assert.equal(rows[1].correct, true);
});

test('GIFT Nifty gap bias uses a neutral band and snapshots retain raw basis gaps', () => {
  assert.equal(giftBiasForGap(5, 10000), 'flat');
  assert.equal(giftBiasForGap(12, 10000), 'up');
  assert.equal(giftBiasForGap(-12, 10000), 'down');
  const snapshot = createGiftSnapshot({ id: '2026-12-29:09:14:premarket', capturedAt: '2026-12-29T03:44:00.000Z', sessionDate: '2026-12-29', kind: 'premarket', giftPrice: 25100, giftPreviousClose: 25025, niftyPreviousClose: 25000 });
  assert.equal(snapshot.rawGapPoints, 100);
  assert.equal(snapshot.rawGapPercent, 0.4);
  assert.equal(snapshot.bias, 'up');
});

test('broker execution guard is unconditional', () => {
  assert.throws(assertLiveTradingDisabled, /Live trading is disabled/);
});

test('paper auto-execution requires paper mode, an armed engine, and an open session', () => {
  assert.equal(isPaperAutoExecutionEligible('paper', true, true), true);
  assert.equal(isPaperAutoExecutionEligible('paper', false, true), false);
  assert.equal(isPaperAutoExecutionEligible('paper', true, false), false);
  assert.equal(isPaperAutoExecutionEligible('live', true, true), false);
});
