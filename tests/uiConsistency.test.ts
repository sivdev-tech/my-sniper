import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFormulaLevelDisplay,
  buildFundFlowOppositeDisplay,
  classifyQuoteFreshness,
  computeSeparatedPerformance,
  FUNDFLOW_OPPOSITE_FORMULA_ID,
  FUNDFLOW_OPPOSITE_STRATEGY_ID,
  FUNDFLOW_OPPOSITE_TOLERANCE,
  quoteFreshnessLabel,
  summarizeOrderStatuses,
} from '../src/engine/strategyDisplay';
import { resolveEffectiveTheme } from '../src/lib/theme';
import type { SnipperRecord } from '../src/engine/snipper';

const JAN1_2027_NIFTY_RECORD: SnipperRecord = {
  id: 'NIFTY50:2027-01-01',
  symbol: 'NIFTY50',
  date: '2027-01-01',
  inputDate: '2026-12-31',
  expiry: '2027-01-05',
  high: 25309.9,
  low: 25045.1,
  close: 25309.9,
  fundFlow: 25300,
  ceStrike: 25300,
  peStrike: 25300,
  ce: 70.85,
  pe: 96.3,
  closeSource: 'UPSTOX_DAILY_OHLC',
  premiumSource: 'UPSTOX_HISTORICAL_CANDLES',
};

test('Fund Flow Opposite Premium Sniper strictly uses snipper_2611 and +8 threshold', () => {
  const display = buildFundFlowOppositeDisplay(JAN1_2027_NIFTY_RECORD);
  assert.equal(display.strategyId, FUNDFLOW_OPPOSITE_STRATEGY_ID);
  assert.equal(display.formulaId, FUNDFLOW_OPPOSITE_FORMULA_ID);
  assert.equal(display.fundFlow, 25300);
  assert.ok(Math.abs(display.premiumSnipper - 83.575) < 0.001);
  assert.ok(Math.abs((display.oppositeThreshold ?? 0) - (83.575 + FUNDFLOW_OPPOSITE_TOLERANCE)) < 0.001);
  assert.ok(Math.abs(display.h1 - 25383.575) < 0.001);
  assert.ok(Math.abs(display.h2 - 25321.8214325) < 0.001);
  assert.ok(Math.abs(display.l2 - 25278.1785675) < 0.001);
  assert.ok(Math.abs(display.l1 - 25216.425) < 0.001);
  // Strict top-to-bottom ladder ordering
  assert.ok(display.h1 > display.h2);
  assert.ok(display.h2 > display.fundFlow);
  assert.ok(display.fundFlow > display.l2);
  assert.ok(display.l2 > display.l1);
});

test('Hybrid formula display keeps explicit formula identity separate from Fund Flow Opposite Sniper', () => {
  const opp = buildFundFlowOppositeDisplay(JAN1_2027_NIFTY_RECORD);
  const hybrid = buildFormulaLevelDisplay(JAN1_2027_NIFTY_RECORD, 'hybrid_2611');
  assert.equal(hybrid.formulaId, 'hybrid_2611');
  assert.notEqual(hybrid.strategyId, opp.strategyId);
  assert.equal(hybrid.oppositeThreshold, null);
  assert.equal(opp.formulaId, 'snipper_2611');
});

test('Quote freshness never mislabels stale or closed-session quotes as fresh', () => {
  const now = Date.UTC(2026, 11, 31, 10, 0, 0);
  assert.equal(
    classifyQuoteFreshness({ timestampMs: now - 15_000, isLiveSource: true, marketOpen: true, nowMs: now }),
    'FRESH',
  );
  assert.equal(
    classifyQuoteFreshness({ timestampMs: now - 120_000, isLiveSource: true, marketOpen: true, nowMs: now }),
    'STALE',
  );
  assert.equal(
    classifyQuoteFreshness({ timestampMs: now - 15_000, isLiveSource: true, marketOpen: false, nowMs: now }),
    'PREV_SESSION',
  );
  assert.equal(
    classifyQuoteFreshness({ timestampMs: null, isLiveSource: true, marketOpen: true, nowMs: now }),
    'UNAVAILABLE',
  );
  assert.equal(quoteFreshnessLabel('PREV_SESSION'), 'Previous-session quote');
  assert.equal(quoteFreshnessLabel('STALE'), 'Stale data');
  assert.equal(quoteFreshnessLabel('UNAVAILABLE'), 'Unavailable');
});

test('Order status summaries remain strictly scoped to the selected ledger source', () => {
  const canonical = summarizeOrderStatuses('canonical_paper', ['filled', 'filled', 'OPEN', 'REJECTED', 'CANCELLED']);
  assert.equal(canonical.source, 'canonical_paper');
  assert.equal(canonical.total, 5);
  assert.equal(canonical.completed, 2);
  assert.equal(canonical.open, 1);
  assert.equal(canonical.rejected, 1);
  assert.equal(canonical.cancelled, 1);
});

test('Performance summary strictly separates canonical SQLite, legacy Algo, research, and observation', () => {
  const summary = computeSeparatedPerformance({
    canonicalClosed: 0,
    canonicalOpen: 0,
    canonicalNetPnlRs: 0,
    legacyPositions: [
      { status: 'closed', netPnlRs: 1200.45 },
      { status: 'closed', netPnlRs: 885.0 },
      { status: 'open', netPnlRs: -150.0 },
    ],
    researchTrades: 14,
    observationSignals: 6,
  });
  assert.equal(summary.canonicalPaperClosed, 0);
  assert.equal(summary.canonicalPaperNetPnlRs, 0);
  assert.equal(summary.legacyAlgoClosed, 2);
  assert.equal(summary.legacyAlgoNetPnlRs, 2085.45);
  assert.equal(summary.researchTrades, 14);
  assert.equal(summary.observationSignals, 6);
});

test('Theme preference resolves light, dark, and system correctly', () => {
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');
});
