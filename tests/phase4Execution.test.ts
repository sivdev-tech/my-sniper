import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  calculatePaperAccounting,
  canonicalOrderTransitions,
  evaluateExecutionGate,
  executionModeFor,
  validatePaperOrder,
  type ExecutionOrderRequest,
} from '../src/engine/executionCoordinator';
import { LocalTradingStore } from '../src/engine/localStore';

const request = (key = 'manual-fixture-001'): ExecutionOrderRequest => ({
  idempotencyKey: key,
  signalId: `manual:${key}`,
  strategyId: 'manual_option_chain',
  mode: 'MANUAL_PAPER',
  symbol: 'NIFTY50',
  tradingSymbol: 'NIFTY 05 Jan 25100 Call',
  instrumentKey: 'NSE_FO|43995',
  optionType: 'CE',
  strike: 25100,
  expiry: '2027-01-05',
  side: 'BUY',
  quantity: 65,
  lots: 1,
  lotSize: 65,
  requestedPrice: 150,
  fillPrice: 150.2,
  createdAt: 1798800000,
  source: 'MANUAL',
  dataSource: 'UPSTOX_LIVE',
});

test('Phase 4 modes keep research and observation out of execution', () => {
  assert.equal(executionModeFor({ mode: 'paper', armed: false, observationOnly: true }), 'OBSERVATION_ONLY');
  assert.equal(executionModeFor({ mode: 'paper', armed: false, historical: true }), 'HISTORICAL_RESEARCH');
  assert.equal(executionModeFor({ mode: 'paper', armed: true }), 'AUTOMATED_PAPER');
  assert.equal(executionModeFor({ mode: 'live', armed: true }), 'LIVE_DISABLED');
  assert.equal(evaluateExecutionGate({ mode: 'OBSERVATION_ONLY', armed: false, killSwitch: true, liveTradingEnabled: false, dataFresh: true, exactContract: true, quantity: 65, lotSize: 65 }).allowed, false);
});

test('Phase 4 gate rejects stale, incomplete and live execution', () => {
  const base = { mode: 'MANUAL_PAPER' as const, armed: true, killSwitch: false, liveTradingEnabled: false, dataFresh: true, exactContract: true, quantity: 65, lotSize: 65 };
  assert.equal(evaluateExecutionGate({ ...base, dataFresh: false }).reason, 'Fresh validated market data is required.');
  assert.equal(evaluateExecutionGate({ ...base, exactContract: false }).allowed, false);
  assert.equal(evaluateExecutionGate({ ...base, quantity: 66 }).allowed, false);
  assert.equal(evaluateExecutionGate({ ...base, mode: 'LIVE_DISABLED' }).reason, 'Live execution is disabled in this release.');
});

test('Phase 4 validates canonical order fields and lifecycle', () => {
  assert.equal(validatePaperOrder(request()), null);
  assert.match(validatePaperOrder({ ...request(), quantity: 66 }) ?? '', /lots/);
  assert.deepEqual(canonicalOrderTransitions('FILLED'), ['CREATED', 'VALIDATING', 'FILLED']);
  assert.deepEqual(canonicalOrderTransitions('REJECTED'), ['CREATED', 'VALIDATING', 'REJECTED']);
  assert.deepEqual(calculatePaperAccounting(100, 125, 65, 30, 30), { grossPnlRs: 1625, costsRs: 60, netPnlRs: 1565 });
  assert.deepEqual(calculatePaperAccounting(100, null, 65, 30, 0), { grossPnlRs: null, costsRs: 30, netPnlRs: null });
});

test('Phase 4 durable coordinator is idempotent and authoritative for fills/positions', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-phase4-'));
  const store = new LocalTradingStore(directory);
  try {
    const lease = store.acquireFencedWorkerLease('niftydesk-algo-worker');
    assert.ok(lease);
    const first = store.createCanonicalPaperOrder(request(), lease);
    const second = store.createCanonicalPaperOrder(request(), lease);
    assert.equal(first.orderId, second.orderId);
    assert.equal(store.stats().orders, 1);
    assert.equal(store.stats().fills, 1);
    assert.equal(store.listCanonicalOrders()[0].state, 'FILLED');
    assert.equal(store.listCanonicalPositions()[0].status, 'open');
    const performance = store.canonicalPerformance();
    assert.equal((performance.paper as { open: number }).open, 1);
    assert.equal((performance.paper as { realizedPnlRs: number }).realizedPnlRs, 0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
