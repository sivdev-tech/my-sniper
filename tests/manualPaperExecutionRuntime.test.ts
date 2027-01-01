import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_ALGO_CONFIG } from '../src/types/algo';

const childSource = `
  import express from 'express';
  import { writeFileSync } from 'node:fs';
  import { mountAlgoEngine } from './algoEngine.ts';
  const app = express();
  app.use(express.json());
  const armed = process.env.NIFTYDESK_MANUAL_ARMED === 'true';
  mountAlgoEngine(app, {
    dataDirectory: process.env.NIFTYDESK_TEST_DIR,
    symbols: { NIFTY50: { id: 'NIFTY50', displayName: 'NIFTY 50', upstoxInstrumentKey: 'NSE_INDEX|Nifty 50', lotSize: 65, tickSize: .05, basePrice: 25200 } },
    getCandles: async () => ({ candles: [], source: 'upstox_live' }),
    getRangeCandles: async () => ({ candles: [], source: 'upstox_live' }),
    getContractCandles: async () => ({ candles: [], source: 'upstox_live' }),
    getOptionQuote: async () => ({ price: 175, source: 'upstox_live', time: Math.floor(Date.now() / 1000), fresh: true }),
    getLiveOptionQuote: async () => ({ price: 175, bid: 174.9, ask: 175, time: Math.floor(Date.now() / 1000), fresh: true }),
    getSnipperRecords: () => [],
    getPairAutoArmedSymbol: () => null,
    stopPairAuto: () => {},
  });
  const server = app.listen(0, '127.0.0.1', () => writeFileSync(process.env.NIFTYDESK_READY, String(server.address().port)));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
`;

async function start(directory: string, ready: string, armed: boolean, manualPaperEnabled = armed, killSwitch = !armed) {
  writeFileSync(path.join(directory, 'algo-state.json'), JSON.stringify({
    config: { ...DEFAULT_ALGO_CONFIG, mode: 'paper', armed, manualPaperEnabled, killSwitch },
    positions: [],
    logs: [],
    processedSignalIds: [],
    riskHaltedDate: null,
    profitLockedDate: null,
    sniperManagerStates: {},
  }));
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', childSource], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      APP_PASSWORD: '',
      NODE_ENV: 'development',
      VERCEL: '',
      NIFTYDESK_TEST_DIR: directory,
      NIFTYDESK_READY: ready,
      NIFTYDESK_MANUAL_ARMED: String(armed),
      UPSTOX_ACCESS_TOKEN: '',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
  const until = Date.now() + 10_000;
  while (!existsSync(ready) && Date.now() < until && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(existsSync(ready), `isolated execution server did not start: ${stderr}`);
  return { child, base: `http://127.0.0.1:${readFileSync(ready, 'utf8')}` };
}

async function stop(child: ReturnType<typeof spawn>, ready: string) {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
  }
  if (existsSync(ready)) unlinkSync(ready);
}

function requestBody(idempotencyKey: string) {
  return {
    idempotencyKey,
    signalId: `manual-test:${idempotencyKey}`,
    symbol: 'NIFTY50',
    contractLabel: 'NIFTY 05 Jan 25300 Call',
    tradingSymbol: 'NIFTY 05 Jan 25300 Call',
    instrumentKey: 'NSE_FO|44014',
    strike: 25300,
    optionType: 'CE',
    expiryDate: '2027-01-05',
    lotSize: 65,
    lots: 1,
    quantity: 65,
    requestedPrice: 175,
    fillPrice: 175,
    dataSource: 'UPSTOX_LIVE',
    quoteTime: Math.floor(Date.now() / 1000),
  };
}

test('isolated manual paper lifecycle creates one canonical fill and exits it safely', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'quantaxis-manual-paper-'));
  const ready = path.join(directory, 'ready');
  const runtime = await start(directory, ready, true);
  try {
    const body = requestBody('manual-runtime-once');
    const first = await fetch(`${runtime.base}/api/algo/execution/manual-paper`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (first.status !== 201) throw new Error(await first.text());
    const order = await first.json() as { order: { positionId: string; orderId: string } };
    const duplicate = await fetch(`${runtime.base}/api/algo/execution/manual-paper`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(duplicate.status, 201);
    assert.equal((await duplicate.json()).order.orderId, order.order.orderId);

    const positions = await (await fetch(`${runtime.base}/api/algo/execution/positions`)).json() as { positions: Array<{ positionId: string; state: string; quantity: number }> };
    assert.deepEqual(positions.positions.filter((position) => position.state === 'open').map((position) => ({ positionId: position.positionId, quantity: position.quantity })), [{ positionId: order.order.positionId, quantity: 65 }]);

    const exit = await fetch(`${runtime.base}/api/algo/execution/exit-paper`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'manual-exit-once' }, body: JSON.stringify({ positionId: order.order.positionId, quantity: 65, confirmed: true, idempotencyKey: 'manual-exit-once' }) });
    if (exit.status !== 201) throw new Error(await exit.text());
    const closed = await (await fetch(`${runtime.base}/api/algo/execution/positions`)).json() as { positions: Array<{ positionId: string; state: string; exitPrice?: number }> };
    assert.equal(closed.positions.find((position) => position.positionId === order.order.positionId)?.state, 'closed');
    assert.equal(closed.positions.find((position) => position.positionId === order.order.positionId)?.exitPrice, 175);
  } finally {
    await stop(runtime.child, ready);
    rmSync(directory, { recursive: true, force: true });
  }
});

test('manual paper entry reports the active safety rejection without mutating the ledger', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'quantaxis-manual-paper-blocked-'));
  const ready = path.join(directory, 'ready');
  const runtime = await start(directory, ready, false);
  try {
    writeFileSync(path.join(directory, 'algo-state.json'), JSON.stringify({ config: { ...DEFAULT_ALGO_CONFIG, mode: 'paper', armed: false, manualPaperEnabled: false, killSwitch: true }, positions: [], logs: [], processedSignalIds: [], riskHaltedDate: null, profitLockedDate: null, sniperManagerStates: {} }));
    const response = await fetch(`${runtime.base}/api/algo/execution/manual-paper`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestBody('manual-runtime-blocked')) });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, 'Kill switch is active.');
  } finally {
    await stop(runtime.child, ready);
    rmSync(directory, { recursive: true, force: true });
  }
});

test('manual paper permission is independent from automatic arming', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'quantaxis-manual-paper-independent-'));
  const ready = path.join(directory, 'ready');
  const runtime = await start(directory, ready, false, true, false);
  try {
    const response = await fetch(`${runtime.base}/api/algo/execution/manual-paper`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestBody('manual-runtime-independent')) });
    if (response.status !== 201) throw new Error(`${response.status}: ${await response.text()}`);
  } finally {
    await stop(runtime.child, ready);
    rmSync(directory, { recursive: true, force: true });
  }
});
