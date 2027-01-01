import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditFundFlowResearchSession, classifyResearchRegime, normalizeContractLotSize, runFundFlowResearch } from '../src/engine/fundflowResearch';
import { buildFundFlowPreparation } from '../src/engine/fundflowOppositePremiumSniper';
import type { Candle } from '../src/types/trading';

const base = Date.parse('2026-12-31T03:45:00Z') / 1000;
const bar = (time: number, close: number, source = 'HISTORICAL_BROKER'): Candle & { source: string } => ({ time, open: close, high: close + 1, low: close - 1, close, volume: 100, source });
const preparation = buildFundFlowPreparation({ symbol: 'NIFTY50', sessionDate: '2026-12-31', inputDate: '2026-12-30', previousClose: 25078.65, referenceCePremium: 120, referencePePremium: 98.15, expiry: '2027-01-05', source: 'UPSTOX_HISTORICAL_CANDLES' });
const mapping = { spot: 'NSE_INDEX|Nifty 50', ce: 'NSE_FO|ce', pe: 'NSE_FO|pe', expiry: '2027-01-05', strike: 25100, lotSize: 65, tickSize: 0.05 };

function completeBars() {
  const spot = [25120, 25135, 25136, 25137, 25140].map((close, index) => bar(base + index * 300, close));
  const ce = [100, 101, 102, 103, 104].map((close, index) => bar(base + index * 300, close));
  const pe = [115, 109, 108, 107, 106].map((close, index) => bar(base + index * 300, close));
  return { spot, ce, pe };
}

test('research audit counts exact synchronized candles and rejects modelled option prices', () => {
  const bars = completeBars();
  const audit = auditFundFlowResearchSession({ sessionDate: '2026-12-31', expectedCandles: 5, preparation, mapping, ...bars, sources: ['HISTORICAL_BROKER'], regime: 'SIDEWAYS' });
  assert.equal(audit.status, 'COMPLETE');
  assert.deepEqual(audit.counts, { spot: 5, ce: 5, pe: 5, synchronized: 5 });
  assert.equal(audit.completenessPercentage, 100);

  const blocked = auditFundFlowResearchSession({ sessionDate: '2026-12-31', expectedCandles: 5, preparation, mapping, ...bars, sources: ['modelled_from_spot'] });
  assert.equal(blocked.status, 'INCOMPLETE');
  assert.match(blocked.limitation ?? '', /Non-authoritative/);
});

test('research audit reports missing contract timestamps and does not call partial data complete', () => {
  const bars = completeBars();
  const audit = auditFundFlowResearchSession({ sessionDate: '2026-12-31', expectedCandles: 5, preparation, mapping, spot: bars.spot, ce: bars.ce.slice(0, 4), pe: bars.pe, sources: ['HISTORICAL_BROKER'] });
  assert.equal(audit.status, 'INCOMPLETE');
  assert.equal(audit.counts.synchronized, 4);
  assert.equal(audit.completenessPercentage, 80);
  assert.equal(audit.missing.ce.length, 1);
});

test('regime labels are retrospective analysis labels and are not used as a trading input', () => {
  const bars = completeBars();
  assert.equal(classifyResearchRegime(bars.spot, 25078.65), 'SIDEWAYS');
});

test('research mapping canonically normalizes lot metadata and fails closed', () => {
  assert.equal(normalizeContractLotSize({ lotSize: 65 }), 65);
  assert.equal(normalizeContractLotSize({ lot_size: 30 }), 30);
  assert.equal(normalizeContractLotSize({ lotSize: 65, lot_size: 30 }), null);
  assert.equal(normalizeContractLotSize({}), null);
  assert.equal(normalizeContractLotSize({ lotSize: 0 }), null);
  assert.equal(normalizeContractLotSize({ lot_size: -65 }), null);
  assert.equal(normalizeContractLotSize({ lotSize: 30.5 }), null);
  assert.equal(normalizeContractLotSize({ lot_size: 50 }), 50);
});

test('actual option research runs staged mode/tolerance comparisons without execution side effects', () => {
  const bars = completeBars();
  const audit = auditFundFlowResearchSession({ sessionDate: '2026-12-31', expectedCandles: 5, preparation, mapping, ...bars, sources: ['HISTORICAL_BROKER'], regime: 'SIDEWAYS' });
  const run = runFundFlowResearch({ runId: 'research-test', datasetVersion: 'dataset-test', sessions: [{ audit, preparation, ...bars }], config: { confirmationModes: ['BALANCED'], tolerances: [8], lots: 1, lotSize: 65 } });
  assert.equal(run.actualOptionDataOnly, true);
  assert.equal(run.completeSessions, 1);
  assert.equal(run.comparisons.length, 1);
  assert.equal(run.validation.status, 'INSUFFICIENT_DATA');
  assert.equal(run.trades.every((trade) => trade.entryPremium !== bars.spot[1].close), true);
  assert.match(run.limitations.join(' '), /INSUFFICIENT DATA/);
});
