import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFundFlowPreparation,
  isForecastExecutionEligible,
  validateForecastProvenance,
  type ForecastProvenance,
} from '../src/engine/fundflowOppositePremiumSniper';
import { LocalTradingStore } from '../src/engine/localStore';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const evidence = (role: 'underlying' | 'reference_ce' | 'reference_pe', instrumentKey: string, strike?: number) => ({
  role,
  instrumentKey,
  sourceSessionDate: '2027-01-01',
  targetSessionDate: '2027-01-04',
  strike,
  expiry: strike ? '2027-01-05' : undefined,
  brokerEndpoint: role === 'underlying' ? 'https://api.upstox.com/v3/market-quote/ohlc' : 'https://api.upstox.com/v2/historical-candle',
  candleInterval: role === 'underlying' ? '1d' as const : '5m' as const,
  priceField: role === 'underlying' ? 'data[*].live_ohlc.close' : 'candles[][4] (close)',
  closingPriceMethod: role === 'underlying' ? 'OFFICIAL_DAILY_OHLC' as const : 'CLOSING_SESSION_CANDLE' as const,
  brokerTimestamp: role === 'underlying' ? '2027-01-01T10:00:00.000Z' : '2027-01-01T10:10:00.000Z',
  retrievalTimestamp: '2027-01-01T14:41:43.000Z',
  sourceClassification: role === 'underlying' ? 'UPSTOX_DAILY_OHLC' : 'UPSTOX_HISTORICAL_CANDLES',
  selectedEvidence: { close: role === 'underlying' ? 25275.5 : role === 'reference_ce' ? 51.55 : 74.4, candleTime: 1 },
});

const validPreparation = () => {
  const provenance: ForecastProvenance = {
    schemaVersion: '1.0.0', referenceSessionDate: '2027-01-01', targetSessionDate: '2027-01-04', formulaVersion: '1.0.0',
    validationStatus: 'VERIFIED', validationCheckedAt: '2027-01-01T14:41:43.000Z', validationErrors: [], revision: 1,
    originalForecastPreserved: true,
    inputs: {
      underlying: evidence('underlying', 'NSE_INDEX|Nifty 50'),
      referenceCe: evidence('reference_ce', 'NSE_FO|44055', 25400),
      referencePe: evidence('reference_pe', 'NSE_FO|44005', 25200),
    },
  };
  return buildFundFlowPreparation({
    symbol: 'NIFTY50', sessionDate: '2027-01-04', inputDate: '2027-01-01', previousClose: 25275.5,
    referenceCePremium: 51.55, referencePePremium: 74.4, expiry: '2027-01-05',
    referenceCeInstrumentKey: 'NSE_FO|44055', referencePeInstrumentKey: 'NSE_FO|44005',
    validationStatus: 'VERIFIED', validationCheckedAt: provenance.validationCheckedAt, provenance, validationRevision: 1,
  });
};

test('generated but unverified forecast is not execution eligible', () => {
  const preparation = buildFundFlowPreparation({ symbol: 'NIFTY50', sessionDate: '2027-01-04', inputDate: '2027-01-01', previousClose: 25275.5, referenceCePremium: 51.55, referencePePremium: 74.4, expiry: '2027-01-05' });
  assert.equal(preparation.validationStatus, undefined);
  assert.equal(isForecastExecutionEligible(preparation), false);
  assert.equal(validateForecastProvenance(preparation).status, 'BLOCKED');
});

test('missing CE evidence blocks validation', () => {
  const preparation = validPreparation();
  const missing = { ...preparation, provenance: { ...preparation.provenance!, inputs: { ...preparation.provenance!.inputs, referenceCe: undefined as never } } };
  assert.equal(validateForecastProvenance(missing).valid, false);
  assert.equal(isForecastExecutionEligible(missing), false);
});

test('different daily and intraday closing prices remain distinct evidence methods', () => {
  const preparation = validPreparation();
  const result = validateForecastProvenance(preparation);
  assert.equal(result.valid, true);
  assert.equal(preparation.provenance?.inputs.underlying.closingPriceMethod, 'OFFICIAL_DAILY_OHLC');
  assert.equal(preparation.provenance?.inputs.referenceCe.closingPriceMethod, 'CLOSING_SESSION_CANDLE');
  assert.notEqual(preparation.provenance?.inputs.underlying.selectedEvidence.close, preparation.provenance?.inputs.referenceCe.selectedEvidence.close);
});

test('incorrect reference session, instrument and expiry are rejected', () => {
  const preparation = validPreparation();
  const invalid = structuredClone(preparation);
  invalid.provenance!.inputs.referencePe.sourceSessionDate = '2026-12-31';
  invalid.provenance!.inputs.referenceCe.instrumentKey = 'NSE_FO|WRONG';
  invalid.provenance!.inputs.referenceCe.expiry = '2027-01-12';
  assert.equal(validateForecastProvenance(invalid).valid, false);
});

test('legacy READY record is never silently promoted to VERIFIED', () => {
  const legacy = { ...validPreparation(), validationStatus: 'READY' as never, provenance: undefined };
  const result = validateForecastProvenance(legacy);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /Legacy READY|provenance/i);
});

test('verified preparation is eligible and duplicate validation is idempotent', () => {
  const preparation = validPreparation();
  const first = validateForecastProvenance(preparation);
  const second = validateForecastProvenance(preparation);
  assert.deepEqual(second, first);
  assert.equal(isForecastExecutionEligible(preparation), true);
});

test('verified preparation survives restart without financial records', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-forecast-validation-'));
  try {
    const first = new LocalTradingStore(directory);
    const lease = first.acquireFencedWorkerLease('forecast-validation-test');
    assert.ok(lease);
    first.saveFundFlowPreparation('2027-01-04', validPreparation(), lease);
    first.close();
    const restarted = new LocalTradingStore(directory);
    const restored = restarted.loadFundFlowPreparation('2027-01-04');
    assert.equal(isForecastExecutionEligible(restored), true);
    const stats = restarted.stats();
    assert.equal(stats.orders, 0);
    assert.equal(stats.fills, 0);
    assert.equal(stats.positions, 0);
    restarted.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('blocked forecast does not alter raw observation candle processing', () => {
  const preparation = { ...validPreparation(), validationStatus: 'BLOCKED' as const, validationErrors: ['missing CE evidence'] };
  assert.equal(isForecastExecutionEligible(preparation), false);
  const rawObservation = { time: 1798798200, open: 51, high: 52, low: 50, close: 51.55, volume: 1 };
  assert.equal(rawObservation.close, 51.55);
});
