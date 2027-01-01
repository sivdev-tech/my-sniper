import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFundFlowLevelRegistry,
  buildFundFlowPreparation,
  contractMappingFromRows,
  evaluateFundFlowOppositePremium,
  validateFundFlowContractMapping,
  type FundFlowContractIdentity,
} from '../src/engine/fundflowOppositePremiumSniper';
import type { Candle } from '../src/types/trading';

const base = Date.parse('2026-12-31T03:45:00Z') / 1000;
const bar = (time: number, close: number, high = close, low = close): Candle => ({ time, open: close, high, low, close, volume: 100 });
const preparation = () => buildFundFlowPreparation({
  symbol: 'NIFTY50', sessionDate: '2026-12-31', inputDate: '2026-12-30', previousClose: 25078.65,
  referenceCePremium: 120, referencePePremium: 98.15, expiry: '2027-01-05', source: 'UPSTOX_HISTORICAL_CANDLES',
});

test('authoritative Fund Flow formula preserves full precision and Dec 31 validation values', () => {
  const result = preparation();
  assert.equal(result.fundFlow, 25100);
  assert.equal(result.reference.ceStrike, 25200);
  assert.equal(result.reference.peStrike, 25000);
  assert.equal(result.premiumSnipper, 109.075);
  assert.equal(result.levels.h1, 25209.075);
  assert.equal(result.levels.h2, 25128.4794825);
  assert.equal(result.levels.l2, 25071.5205175);
  assert.equal(result.levels.l1, 24990.925);
  assert.equal(result.formulaId, 'fundflow_nearest100_opposite_premium_2611');
});

test('exact contract mapping distinguishes reference and monitored strikes and rejects key reuse', () => {
  const identity = (strike: number, optionType: 'CE' | 'PE', role: 'reference' | 'monitored', key: string): FundFlowContractIdentity => ({ instrumentKey: key, underlying: 'NIFTY50', exchange: 'NSE_FO', expiry: '2027-01-05', strike, optionType, role, source: 'upstox_live' });
  const mapping = contractMappingFromRows({
    symbol: 'NIFTY50', sessionDate: '2026-12-31', expiry: '2027-01-05',
    referenceCe: identity(25200, 'CE', 'reference', 'NSE_FO|REFCE'), referencePe: identity(25000, 'PE', 'reference', 'NSE_FO|REFPE'),
    monitoredCe: identity(25100, 'CE', 'monitored', 'NSE_FO|MONCE'), monitoredPe: identity(25100, 'PE', 'monitored', 'NSE_FO|MONPE'),
    underlying: { instrumentKey: 'NSE_INDEX|Nifty 50', underlying: 'NIFTY50', exchange: 'NSE_INDEX', role: 'underlying', source: 'upstox_live' },
  });
  assert.equal(validateFundFlowContractMapping(mapping).valid, true);
  assert.equal(validateFundFlowContractMapping({ ...mapping, monitored: { ...mapping.monitored, pe: { ...mapping.monitored.pe, instrumentKey: mapping.monitored.ce.instrumentKey } } }).valid, false);
});

test('CE breakout qualifies from opposite premium confirmation without a same-side threshold crossing', () => {
  const p = preparation();
  const result = evaluateFundFlowOppositePremium({
    preparation: p,
    spot: [bar(base, 25120), bar(base + 300, 25135)],
    monitoredCe: [bar(base, 100), bar(base + 300, 101)],
    monitoredPe: [bar(base, 115), bar(base + 300, 109)],
    nowSeconds: base + 600,
    maxStaleSeconds: 1000,
    confirmationMode: 'BALANCED',
  });
  assert.equal(result.readiness.ready, true);
  assert.equal(result.signals.length, 1);
  assert.equal(result.signals[0].setupId, 'S1');
  assert.equal(result.signals[0].optionType, 'CE');
  assert.equal(result.signals[0].predicates.oppositeAtOrBelowThreshold, true);
  assert.equal(result.signals[0].predicates.threshold, 117.075);
  assert.equal(result.signals[0].observationOnly, true);
});

test('PE breakdown is symmetric and threshold has no lower boundary', () => {
  const p = preparation();
  const result = evaluateFundFlowOppositePremium({
    preparation: p,
    spot: [bar(base, 25080), bar(base + 300, 25060)],
    monitoredCe: [bar(base, 115), bar(base + 300, 60)],
    monitoredPe: [bar(base, 100), bar(base + 300, 101)],
    nowSeconds: base + 600,
    maxStaleSeconds: 1000,
  });
  assert.equal(result.signals.length, 1);
  assert.equal(result.signals[0].setupId, 'S2');
  assert.equal(result.signals[0].optionType, 'PE');
  assert.equal(result.signals[0].predicates.oppositeClose, 60);
});

test('all setup families use the explicit state machine and incomplete sessions remain blocked', () => {
  const p = preparation();
  const bullishRetest = evaluateFundFlowOppositePremium({ preparation: p, spot: [bar(base, 25135), bar(base + 300, 25130, 25132, 25127)], monitoredCe: [bar(base, 100), bar(base + 300, 101)], monitoredPe: [bar(base, 115), bar(base + 300, 109)], nowSeconds: base + 600, maxStaleSeconds: 1000 });
  assert.equal(bullishRetest.signals[0].setupId, 'S3');
  const bearishRetest = evaluateFundFlowOppositePremium({ preparation: p, spot: [bar(base, 25060), bar(base + 300, 25065)], monitoredCe: [bar(base, 100), bar(base + 300, 99)], monitoredPe: [bar(base, 115), bar(base + 300, 116)], nowSeconds: base + 600, maxStaleSeconds: 1000 });
  assert.equal(bearishRetest.signals[0].setupId, 'S3');
  assert.equal(bearishRetest.signals[0].optionType, 'PE');
  const failedH2 = evaluateFundFlowOppositePremium({ preparation: p, spot: [bar(base, 25135), bar(base + 300, 25120)], monitoredCe: [bar(base, 100), bar(base + 300, 99)], monitoredPe: [bar(base, 109), bar(base + 300, 110)], nowSeconds: base + 600, maxStaleSeconds: 1000 });
  assert.equal(failedH2.signals[0].setupId, 'S4');
  const incomplete = evaluateFundFlowOppositePremium({ preparation: p, spot: [bar(base, 25120)], monitoredCe: [bar(base, 100)], monitoredPe: [], nowSeconds: base + 600 });
  assert.equal(incomplete.readiness.ready, false);
  assert.equal(incomplete.signals.length, 0);
  assert.match(incomplete.readiness.reason, /two synchronized candles/);
});

test('confirmation modes separate provisional, completed and subsequent confirmation', () => {
  const p = preparation();
  const common = { preparation: p, spot: [bar(base, 25120), bar(base + 300, 25135), bar(base + 600, 25140)], monitoredCe: [bar(base, 100), bar(base + 300, 101), bar(base + 600, 102)], monitoredPe: [bar(base, 115), bar(base + 300, 109), bar(base + 600, 108)], nowSeconds: base + 900, maxStaleSeconds: 1000 };
  const aggressive = evaluateFundFlowOppositePremium({ ...common, confirmationMode: 'AGGRESSIVE', completedCandleTimes: new Set() });
  assert.equal(aggressive.signals[0].state, 'PROVISIONAL');
  const balanced = evaluateFundFlowOppositePremium({ ...common, confirmationMode: 'BALANCED', completedCandleTimes: new Set([base + 300]) });
  assert.equal(balanced.signals[0].state, 'CONFIRMED');
  const conservative = evaluateFundFlowOppositePremium({ ...common, confirmationMode: 'CONSERVATIVE', completedCandleTimes: new Set([base + 300]) });
  assert.equal(conservative.signals[0].state, 'CONFIRMED');
});

test('level-aware registry is attached to every signal with no forward level fabrication', () => {
  const p = preparation();
  const registry = buildFundFlowLevelRegistry(p, 25135, [{ id: 'prior-high', label: 'Prior High', price: 25200, kind: 'profile' }]);
  const result = evaluateFundFlowOppositePremium({ preparation: p, levelRegistry: registry, spot: [bar(base, 25120), bar(base + 300, 25135)], monitoredCe: [bar(base, 100), bar(base + 300, 101)], monitoredPe: [bar(base, 115), bar(base + 300, 109)], nowSeconds: base + 600, maxStaleSeconds: 1000 });
  assert.ok(result.signals[0].levelRegistry.levels.some((level) => level.id === 'prior-high'));
  assert.equal(result.signals[0].targetSpot, p.levels.h1);
  assert.ok(result.signals[0].rrRatio >= 1.5);
});

test('explicit completed-candle replay does not invalidate historical bars for wall-clock staleness', () => {
  const p = preparation();
  const result = evaluateFundFlowOppositePremium({
    preparation: p,
    spot: [bar(base, 25120), bar(base + 300, 25135)],
    monitoredCe: [bar(base, 100), bar(base + 300, 101)],
    monitoredPe: [bar(base, 115), bar(base + 300, 109)],
    nowSeconds: base + 86_400,
    completedCandleTimes: new Set([base, base + 300]),
  });
  assert.equal(result.signals[0].state, 'CONFIRMED');
  assert.equal(result.signals[0].predicates.fresh, true);
});
