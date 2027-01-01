import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reconstructFundFlowMapping } from '../src/engine/fundflowContractMapping';
import { LocalTradingStore } from '../src/engine/localStore';
import { buildFundFlowPreparation } from '../src/engine/fundflowOppositePremiumSniper';

const rows = [
  { expiry: '2027-01-05', instrument_key: 'NSE_FO|opaque-ref-ce', instrument_type: 'CE', strike_price: 25400, trading_symbol: 'NIFTY 05JAN27 25400 CE' },
  { expiry: '2027-01-05', instrument_key: 'NSE_FO|opaque-ref-pe', instrument_type: 'PE', strike_price: 25200, trading_symbol: 'NIFTY 05JAN27 25200 PE' },
  { expiry: '2027-01-05', instrument_key: 'NSE_FO|opaque-mon-ce', instrument_type: 'CE', strike_price: 25300, trading_symbol: 'NIFTY 05JAN27 25300 CE' },
  { expiry: '2027-01-05', instrument_key: 'NSE_FO|opaque-mon-pe', instrument_type: 'PE', strike_price: 25300, trading_symbol: 'NIFTY 05JAN27 25300 PE' },
];

const record = { symbol: 'NIFTY50' as const, date: '2026-12-30', expiry: '2027-01-05', fundFlow: 25300, ceStrike: 25400, peStrike: 25200 };

test('reconstructs exact reference and monitored contracts from opaque Upstox keys', () => {
  const result = reconstructFundFlowMapping(record, rows, '2027-01-05', '2026-12-31T14:35:00.000Z');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.mapping.reference.ce.metadata.instrument_key, 'NSE_FO|opaque-ref-ce');
  assert.equal(result.mapping.monitored.pe.metadata.instrument_key, 'NSE_FO|opaque-mon-pe');
  assert.equal(result.mapping.provenance, 'UPSTOX_OPTION_CONTRACT_METADATA');
});

test('rejects ambiguous contract metadata instead of guessing a key', () => {
  const result = reconstructFundFlowMapping(record, [...rows, { ...rows[0], instrument_key: 'NSE_FO|another-ref-ce' }], '2027-01-05');
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.code, 'AMBIGUOUS');
});

test('rejects an expiry that does not independently match the expected session expiry', () => {
  const result = reconstructFundFlowMapping({ ...record, expiry: '2027-01-12' }, rows, '2027-01-05');
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.code, 'INVALID');
});

test('persists verified mapping and preparation atomically and deduplicates retries', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-mapping-'));
  try {
    const store = new LocalTradingStore(directory);
    const lease = store.acquireFencedWorkerLease('mapping-test');
    assert.ok(lease);
    const prep = buildFundFlowPreparation({ symbol: 'NIFTY50', sessionDate: record.date, inputDate: '2026-12-29', previousClose: 25274.85, referenceCePremium: 111.8, referencePePremium: 115.05, expiry: record.expiry, monitoredStrike: record.fundFlow, source: 'UPSTOX_HISTORICAL_BROKER', referenceCeInstrumentKey: rows[0].instrument_key, referencePeInstrumentKey: rows[1].instrument_key, monitoredCeInstrumentKey: rows[2].instrument_key, monitoredPeInstrumentKey: rows[3].instrument_key });
    const pair = (role: 'reference' | 'monitored', ce: typeof rows[number], pe: typeof rows[number], strike: number) => ({ symbol: 'NIFTY50', sessionDate: record.date, expiry: record.expiry!, strike, ceKey: ce.instrument_key, peKey: pe.instrument_key, underlyingKey: 'NSE_INDEX|Nifty 50', role, ceMetadata: { ...ce, underlying: 'NIFTY50' }, peMetadata: { ...pe, underlying: 'NIFTY50' }, underlyingMetadata: { instrument_key: 'NSE_INDEX|Nifty 50' } });
    const pairs = [pair('reference', rows[0], rows[1], 25400), pair('monitored', rows[2], rows[3], 25300)];
    const provenance = { provenance: 'UPSTOX_OPTION_CONTRACT_METADATA', verifiedAt: '2026-12-31T14:35:00.000Z' };
    store.saveVerifiedFundFlowMapping(record.date, prep, pairs, provenance, lease);
    store.saveVerifiedFundFlowMapping(record.date, prep, pairs, provenance, lease);
    assert.equal(store.monitoredContractPairs(record.date).length, 2);
    assert.equal(store.loadFundFlowPreparation(record.date)?.sessionDate, record.date);
    store.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
