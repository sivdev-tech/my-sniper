import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_ALGO_CONFIG } from '../src/types/algo';
import { LocalTradingStore } from '../src/engine/localStore';

const base = Date.parse('2026-12-29T03:45:00Z') / 1000;

test('actual Algo Desk server scanner creates one forward CE fill and restores it without duplication', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-server-scan-'));
  const ready = path.join(directory, 'ready');
  const fixturePath = path.join(directory, 'market.json');
  const now = base + 25 * 300;
  const fixture = {
    now,
    ce: Array.from({ length: 25 }, (_, i) => ({ time: base + i * 300, open: 34, high: 35, low: i === 24 ? 32.5 : 33.5, close: i === 24 ? 34.5 : 34, volume: 100 })),
    pe: Array.from({ length: 25 }, (_, i) => ({ time: base + i * 300, open: 40, high: 41, low: 39, close: 40, volume: 100 })),
    spot: Array.from({ length: 25 }, (_, i) => ({ time: base + i * 300, open: 25200, high: 25210, low: 25190, close: 25205, volume: 100 })),
    cePrice: 34.5, pePrice: 40,
  };
  writeFileSync(fixturePath, JSON.stringify(fixture));
  const config = { ...DEFAULT_ALGO_CONFIG, mode: 'paper', armed: true, killSwitch: false, symbols: ['NIFTY50'], strategies: ['sniper_dual_side'], sniperStrategyMode: 'BALANCED', sniperReversalPolicy: 'EXIT_AND_REEVALUATE', cooldownBarsAfterSl: 0, dailyProfitLockRs: 0 };
  writeFileSync(path.join(directory, 'algo-state.json'), JSON.stringify({ config, positions: [], logs: [], processedSignalIds: [], riskHaltedDate: null, profitLockedDate: null, sniperManagerStates: {} }));
  const childSource = `
    import express from 'express';
    import { readFileSync, writeFileSync } from 'node:fs';
    import { mountAlgoEngine } from './algoEngine.ts';
    const fixture=()=>JSON.parse(readFileSync(process.env.NIFTYDESK_FIXTURE,'utf8'));
    const app=express(); app.use(express.json());
    mountAlgoEngine(app,{
      dataDirectory:process.env.NIFTYDESK_TEST_DIR,
      symbols:{NIFTY50:{id:'NIFTY50',displayName:'NIFTY 50',upstoxInstrumentKey:'NSE_INDEX|Nifty 50',lotSize:65,tickSize:.05,basePrice:25200}},
      getCandles:async()=>({candles:fixture().spot,source:'upstox_live'}), getRangeCandles:async()=>({candles:fixture().spot,source:'upstox_live'}),
      getContractCandles:async(key)=>({candles:key.endsWith('CE')?fixture().ce:fixture().pe,source:'upstox_live'}),
      getOptionQuote:async()=>({price:35,source:'upstox_live',time:fixture().now,fresh:true}),
      getSnipperRecords:()=>[{id:'NIFTY50:2026-12-29',symbol:'NIFTY50',date:'2026-12-29',high:25400,low:25300,close:25475,fundFlow:25500,ceStrike:25600,peStrike:25400,ce:22.8,pe:43}],
      getPairAutoArmedSymbol:()=>null,stopPairAuto:()=>{},now:()=>fixture().now,
      resolveOptionQuote:async(_symbol,_spot,side)=>({strike:25400,tradingSymbol:'NIFTY 25400 '+side,instrumentKey:'NSE_FO|NIFTY29DEC25400'+side,lotSize:65,tickSize:.05,askPrice:side==='CE'?fixture().cePrice:fixture().pePrice,ltp:side==='CE'?fixture().cePrice:fixture().pePrice,priceSource:'upstox_live',quoteFresh:side==='CE'?fixture().ceFresh!==false:fixture().peFresh!==false,quoteTime:side==='CE'?(fixture().ceQuoteTime??fixture().now):(fixture().peQuoteTime??fixture().now),expiry:'2026-12-29'})
    });
    const server=app.listen(0,()=>writeFileSync(process.env.NIFTYDESK_READY,String(server.address().port)));
    process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
  `;
  let worker: ReturnType<typeof spawn> | null = null;
  let childError = '';
  const startServer = async () => {
    childError = '';
    worker = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', childSource], { cwd: process.cwd(), env: { ...process.env, VERCEL: '', NIFTYDESK_TEST_DIR: directory, NIFTYDESK_READY: ready, NIFTYDESK_FIXTURE: fixturePath, UPSTOX_ACCESS_TOKEN: '' }, stdio: ['ignore', 'ignore', 'pipe'] });
    worker.stderr?.on('data', (chunk: Buffer) => { childError += chunk.toString(); });
    const until = Date.now() + 10000;
    while (!existsSync(ready) && Date.now() < until && worker.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(existsSync(ready), `server child did not start; exit=${worker.exitCode}/${worker.signalCode}; stderr=${childError}`);
    return Number(readFileSync(ready, 'utf8'));
  };
  const stopServer = async () => {
    if (worker && worker.exitCode === null && worker.signalCode === null) {
      const exit = once(worker, 'exit');
      worker.kill('SIGTERM');
      await exit.catch(() => undefined);
    }
  };
  try {
    const port = await startServer();
    const scan = await fetch(`http://127.0.0.1:${port}/api/algo/scan-now`, { method: 'POST' });
    assert.equal(scan.status, 200);
    const first = await (await fetch(`http://127.0.0.1:${port}/api/algo/status`)).json() as { positions: Array<{ status: string; optionType: string; entryTime: number; priceSource?: string; stopSpot: number }>; config: { killSwitch: boolean }; candidates: unknown[]; lastScanNote: string; logs: unknown[] };
    assert.equal(first.config.killSwitch, false);
    assert.equal(first.positions.filter((p) => p.status === 'open').length, 1, JSON.stringify({ positions: first.positions, candidates: first.candidates, lastScanNote: first.lastScanNote, logs: first.logs }));
    assert.equal(first.positions[0].optionType, 'CE');
    assert.equal(first.positions[0].entryTime, now);
    const scanAgain = await fetch(`http://127.0.0.1:${port}/api/algo/scan-now`, { method: 'POST' });
    assert.equal(scanAgain.status, 200, await scanAgain.text());
    const second = await (await fetch(`http://127.0.0.1:${port}/api/algo/status`)).json() as { positions: Array<{ status: string; optionType: string; stopSpot: number }> };
    assert.equal(second.positions.filter((p) => p.status === 'open').length, 1);
    assert.equal(second.positions.filter((p) => p.optionType === 'CE').length, 1);
    const reversalFixture = {
      ...fixture, now: now + 300,
      ce: [...fixture.ce, { time: base + 25 * 300, open: 34.5, high: 35, low: 34, close: 34.6, volume: 100 }],
      pe: [...fixture.pe, { time: base + 25 * 300, open: 40, high: 41, low: 32.5, close: 36, volume: 100 }],
      spot: [...fixture.spot, { time: base + 25 * 300, open: 25205, high: 25215, low: 25195, close: 25210, volume: 100 }], pePrice: 35,
    };
    writeFileSync(fixturePath, JSON.stringify(reversalFixture));
    const reversalResponse = await fetch(`http://127.0.0.1:${port}/api/algo/scan-now`, { method: 'POST' });
    assert.equal(reversalResponse.status, 200, await reversalResponse.text());
    const reversed = await (await fetch(`http://127.0.0.1:${port}/api/algo/status`)).json() as { positions: Array<{ status: string; optionType: string; exitReason?: string; stopSpot?: number; entryTime?: number }>; lastScanNote: string; logs: unknown[] };
    assert.equal(reversed.positions.filter((p) => p.status === 'open').length, 1, JSON.stringify(reversed));
    assert.equal(reversed.positions.find((p) => p.status === 'open')?.optionType, 'PE', JSON.stringify(reversed));
    assert.ok(reversed.positions.some((p) => p.status === 'closed' && p.optionType === 'CE' && p.exitReason === 'opposite_reversal'), JSON.stringify(reversed));
    const stopBeforeRestart = reversed.positions.find((p) => p.status === 'open')?.stopSpot;
    const pendingExitFixture = {
      ...reversalFixture, now: now + 600, peFresh: false,
      ce: [...reversalFixture.ce, { time: base + 26 * 300, open: 34.6, high: 35, low: 34, close: 34.5, volume: 100 }],
      pe: [...reversalFixture.pe, { time: base + 26 * 300, open: 36, high: 37, low: 31, close: 31.5, volume: 100 }],
      spot: [...reversalFixture.spot, { time: base + 26 * 300, open: 25210, high: 25215, low: 25200, close: 25205, volume: 100 }], pePrice: 30,
    };
    writeFileSync(fixturePath, JSON.stringify(pendingExitFixture));
    const pendingExitResponse = await fetch(`http://127.0.0.1:${port}/api/algo/scan-now`, { method: 'POST' });
    assert.equal(pendingExitResponse.status, 200, await pendingExitResponse.text());
    const pendingStatus = await (await fetch(`http://127.0.0.1:${port}/api/algo/status`)).json() as { positions: Array<{ status: string; optionType: string }> };
    assert.equal(pendingStatus.positions.find((p) => p.status === 'open')?.optionType, 'PE');
    await stopServer();
    unlinkSync(ready);
    const restartedPort = await startServer();
    writeFileSync(fixturePath, JSON.stringify({ ...pendingExitFixture, peFresh: true }));
    const restartScan = await fetch(`http://127.0.0.1:${restartedPort}/api/algo/scan-now`, { method: 'POST' });
    assert.equal(restartScan.status, 200, await restartScan.text());
    const restored = await (await fetch(`http://127.0.0.1:${restartedPort}/api/algo/status`)).json() as { positions: Array<{ status: string; optionType: string; entryTime: number; stopSpot: number }> };
    assert.equal(restored.positions.filter((p) => p.status === 'open').length, 0);
    assert.equal(restored.positions.filter((p) => p.optionType === 'CE').length, 1);
    assert.ok(restored.positions.some((p) => p.status === 'closed' && p.optionType === 'PE'));
    assert.equal(restored.positions.find((p) => p.optionType === 'PE')?.entryTime, now + 300);
    assert.equal(restored.positions.find((p) => p.optionType === 'PE')?.stopSpot, stopBeforeRestart);
    const ledger = new LocalTradingStore(directory);
    assert.equal(ledger.stats().orders, 4);
    assert.equal(ledger.stats().fills, 4);
    ledger.close();
  } finally {
    await stopServer();
    rmSync(directory, { recursive: true, force: true });
  }
});
