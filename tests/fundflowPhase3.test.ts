import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFundFlowPreparation, completedSynchronizedCandlePrefix, evaluateFundFlowOppositePremium } from '../src/engine/fundflowOppositePremiumSniper';
import { buildFundFlowOpportunityLedger, classifyFundFlowMarketStructure, runFundFlowReplayLab } from '../src/engine/fundflowPhase3';
import { LocalTradingStore } from '../src/engine/localStore';
import type { Candle } from '../src/types/trading';

const base = Date.parse('2026-12-31T03:45:00Z') / 1000;
const candle = (time: number, close: number, high = close, low = close, open = close): Candle => ({ time, open, high, low, close, volume: 100 });
const preparation = () => buildFundFlowPreparation({
  symbol: 'NIFTY50', sessionDate: '2026-12-31', inputDate: '2026-12-30', previousClose: 25078.65,
  referenceCePremium: 120, referencePePremium: 98.15, expiry: '2027-01-05', source: 'UPSTOX_HISTORICAL_CANDLES',
});

function repeatedRetest() {
  const p = preparation();
  const spot = [candle(base, 25120), candle(base + 300, 25135), candle(base + 600, 25136), candle(base + 900, 25137), candle(base + 1200, 25140)];
  const ce = [candle(base, 100), candle(base + 300, 101), candle(base + 600, 102), candle(base + 900, 103), candle(base + 1200, 104)];
  const pe = [candle(base, 115), candle(base + 300, 109), candle(base + 600, 108), candle(base + 900, 107), candle(base + 1200, 106)];
  const evaluation = evaluateFundFlowOppositePremium({ preparation: p, spot, monitoredCe: ce, monitoredPe: pe, confirmationMode: 'BALANCED', completedCandleTimes: new Set(spot.map((bar) => bar.time)) });
  return { p, spot, ce, pe, evaluation };
}

test('duplicate breakout and overlapping S1/S3 confirmations become one stable opportunity', () => {
  const input = repeatedRetest();
  assert.deepEqual(input.evaluation.signals.map((signal) => signal.setupId), ['S1', 'S3', 'S3', 'S3']);
  const ledger = buildFundFlowOpportunityLedger({ preparation: input.p, evaluation: input.evaluation, spot: input.spot, monitoredCe: input.ce, monitoredPe: input.pe });
  assert.equal(ledger.rawConfirmations, 4);
  assert.equal(ledger.opportunities.length, 1);
  assert.equal(ledger.duplicateConfirmationsSuppressed, 3);
  assert.deepEqual(ledger.opportunities[0].setupIds, ['S1', 'S3']);
  assert.match(ledger.opportunities[0].id, /:CE:/);
});

test('chronological replay exposes only completed synchronized candle prefixes', () => {
  const spot = [candle(base, 25100), candle(base + 300, 25110), candle(base + 600, 25120)];
  const ce = [candle(base, 100), candle(base + 300, 105), candle(base + 600, 110)];
  const pe = [candle(base, 100), candle(base + 300, 95)];
  const prefix = completedSynchronizedCandlePrefix({
    spot,
    monitoredCe: ce,
    monitoredPe: pe,
    asOfSeconds: base + 900,
  });
  assert.deepEqual(prefix.synchronizedTimes, [base, base + 300]);
  assert.equal(prefix.cutoffTime, base + 300);
  assert.deepEqual(prefix.spot.map((bar) => bar.time), [base, base + 300]);
  assert.equal(prefix.completedCandleTimes.has(base + 600), false);
});

test('market structure classifies breakout, retest, failure, range and extension without lookahead', () => {
  const p = preparation();
  assert.equal(classifyFundFlowMarketStructure(p.levels.h2 - 20, p.levels.h2 - 40, p.levels), 'INSIDE_H2_L2');
  assert.equal(classifyFundFlowMarketStructure(p.levels.h2 + 2, p.levels.h2 - 1, p.levels), 'BULLISH_BREAKOUT');
  assert.equal(classifyFundFlowMarketStructure(p.levels.h2 + 2, p.levels.h2 + 4, p.levels), 'RETEST');
  assert.equal(classifyFundFlowMarketStructure(p.levels.h2, p.levels.h2 + 2, p.levels), 'FAILED_BREAKOUT');
  assert.equal(classifyFundFlowMarketStructure(p.levels.l2 - 2, p.levels.l2 + 1, p.levels), 'BEARISH_BREAKDOWN');
  assert.equal(classifyFundFlowMarketStructure(p.levels.l2 - 2, p.levels.l2 - 4, p.levels), 'RETEST');
  assert.equal(classifyFundFlowMarketStructure(p.levels.l2, p.levels.l2 - 2, p.levels), 'FAILED_BREAKDOWN');
  assert.equal(classifyFundFlowMarketStructure(p.levels.h1 + 1, p.levels.h1, p.levels), 'EXTENDED_ABOVE_H1');
  assert.equal(classifyFundFlowMarketStructure(p.levels.l1 - 1, p.levels.l1, p.levels), 'EXTENDED_BELOW_L1');
});

test('extended moves are rejected without lookahead and targets cannot fill before the next option candle', () => {
  const p = preparation();
  const spot = [candle(base, 25120), candle(base + 300, 25212), candle(base + 600, 25215), candle(base + 900, 25216)];
  const ce = [candle(base, 100), candle(base + 300, 105), candle(base + 600, 106), candle(base + 900, 107)];
  const pe = [candle(base, 115), candle(base + 300, 100), candle(base + 600, 99), candle(base + 900, 98)];
  const evaluation = evaluateFundFlowOppositePremium({ preparation: p, spot, monitoredCe: ce, monitoredPe: pe, confirmationMode: 'BALANCED', completedCandleTimes: new Set(spot.map((bar) => bar.time)) });
  const report = runFundFlowReplayLab({ preparation: p, evaluation, spot, monitoredCe: ce, monitoredPe: pe });
  assert.ok(report.opportunities.some((opportunity) => opportunity.rejectionReason?.includes('extended')));
  for (const trade of report.trades) assert.ok(trade.entryTime > Math.min(...evaluation.signals.map((signal) => signal.candleTime)));
});

test('actual option replay uses the next exact option candle and never mixes spot points with premium points', () => {
  const input = repeatedRetest();
  const report = runFundFlowReplayLab({ preparation: input.p, evaluation: input.evaluation, spot: input.spot, monitoredCe: input.ce.map((bar, index) => ({ ...bar, open: 100 + index, high: 103 + index, low: 99 + index })), monitoredPe: input.pe, config: { stopModel: 'FIXED_OPTION_POINTS', targetModel: 'FIXED_PREMIUM_RR', fixedStopPoints: 1, rewardRisk: 1, lotSize: 65, lots: 1, brokeragePerOrderRs: 0, slippagePoints: 0 } });
  assert.equal(report.eligibleHypotheticalEntries, 1);
  assert.equal(report.trades[0].entryPremium, 102);
  assert.equal(report.trades[0].quantity, 65);
  assert.ok(report.trades[0].stopPremium < report.trades[0].entryPremium);
  assert.notEqual(report.trades[0].entryPremium, input.spot[1].close);
});

test('risk budget rejects a research entry before creating a trade', () => {
  const input = repeatedRetest();
  const report = runFundFlowReplayLab({ preparation: input.p, evaluation: input.evaluation, spot: input.spot, monitoredCe: input.ce, monitoredPe: input.pe, config: { stopModel: 'FIXED_OPTION_POINTS', fixedStopPoints: 50, maxRiskRs: 10, lotSize: 65, lots: 1 } });
  assert.equal(report.trades.length, 0);
  assert.equal(report.rejectedSetups, 1);
  assert.match(report.opportunities[0].rejectionReason ?? '', /exceeds budget/);
});

test('same-candle stop is resolved before target and no automatic reversal is created', () => {
  const input = repeatedRetest();
  const ce = input.ce.map((bar, index) => index === 2 ? { ...bar, open: 101, high: 104, low: 98, close: 102 } : bar);
  const report = runFundFlowReplayLab({ preparation: input.p, evaluation: input.evaluation, spot: input.spot, monitoredCe: ce, monitoredPe: input.pe, config: { stopModel: 'FIXED_OPTION_POINTS', targetModel: 'FIXED_PREMIUM_RR', fixedStopPoints: 2, rewardRisk: 1, lotSize: 65, lots: 1, brokeragePerOrderRs: 0, slippagePoints: 0, reversalEnabled: true } });
  assert.equal(report.trades.length, 1);
  assert.equal(report.trades[0].exitReason, 'STOP');
  assert.equal(report.peCount, 0);
});

test('phase 3 opportunity ledger survives a worker restart without creating execution records', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'niftydesk-phase3-'));
  try {
    const first = new LocalTradingStore(directory);
    const lease = first.acquireFencedWorkerLease('phase3-test-worker');
    assert.ok(lease);
    first.saveFundFlowOpportunityLedger('2026-12-31', { state: 'TRACKING', opportunityId: 'stable-1', ordersCreated: 0, fillsCreated: 0 }, lease!);
    first.close();
    const second = new LocalTradingStore(directory);
    assert.deepEqual(second.loadFundFlowOpportunityLedger('2026-12-31'), { state: 'TRACKING', opportunityId: 'stable-1', ordersCreated: 0, fillsCreated: 0 });
    assert.equal(second.stats().orders, 0);
    assert.equal(second.stats().fills, 0);
    second.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
