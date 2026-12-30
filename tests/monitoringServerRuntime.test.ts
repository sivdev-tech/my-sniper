import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_ALGO_CONFIG } from '../src/types/algo';
import { LocalTradingStore } from '../src/engine/localStore';

const open = Date.parse('2026-12-29T03:45:00Z') / 1000;

test('actual monitoring HTTP runtime observes broker signals, dispatches mock Telegram, schedules report and recovers without orders', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-monitor-e2e-'));
  const ready = path.join(directory, 'ready'); const fixturePath = path.join(directory, 'market.json'); const deliveryPath = path.join(directory, 'telegram.json');
  const fixture = {
    now: open + 25 * 300,
    ce: Array.from({ length: 25 }, (_, i) => ({ time: open + i * 300, open: 34, high: 35, low: i === 24 ? 32.5 : 33.5, close: i === 24 ? 34.5 : 34, volume: 100 })),
    pe: Array.from({ length: 25 }, (_, i) => ({ time: open + i * 300, open: 40, high: 41, low: 39, close: 40, volume: 100 })),
    spot: Array.from({ length: 25 }, (_, i) => ({ time: open + i * 300, open: 25200, high: 25210, low: 25190, close: 25205, volume: 100 })),
    cePrice: 34.5, pePrice: 40,
  };
  writeFileSync(fixturePath, JSON.stringify(fixture));
  const config = { ...DEFAULT_ALGO_CONFIG, mode: 'paper', armed: false, killSwitch: true, symbols: ['NIFTY50'], strategies: ['sniper_dual_side'], sniperStrategyMode: 'BALANCED' };
  writeFileSync(path.join(directory, 'algo-state.json'), JSON.stringify({ config, positions: [], logs: [], processedSignalIds: [], riskHaltedDate: null, profitLockedDate: null, sniperManagerStates: {} }));
  const childSource = `
    import express from 'express';
    import { readFileSync, writeFileSync, existsSync } from 'node:fs';
    import { mountAlgoEngine } from './algoEngine.ts';
    import { setSessionCookie } from './serverSafety.ts';
    const fixture=()=>JSON.parse(readFileSync(process.env.NIFTYDESK_FIXTURE,'utf8'));
    const app=express(); app.use(express.json()); app.get('/test-auth',(req,res)=>{setSessionCookie(res,req);res.status(204).end();});
    mountAlgoEngine(app,{
      dataDirectory:process.env.NIFTYDESK_TEST_DIR,
      symbols:{NIFTY50:{id:'NIFTY50',displayName:'NIFTY 50',upstoxInstrumentKey:'NSE_INDEX|Nifty 50',lotSize:65,tickSize:.05,basePrice:25200}},
      getCandles:async()=>({candles:fixture().spot,source:'upstox_live'}), getRangeCandles:async()=>({candles:fixture().spot,source:'upstox_live'}),
      getContractCandles:async(key)=>({candles:key.endsWith('CE')?fixture().ce:fixture().pe,source:'upstox_live'}),
      getOptionQuote:async()=>({price:35,source:'upstox_live',time:fixture().now,fresh:true}),
      getSnipperRecords:()=>[{id:'NIFTY50:2026-12-29',symbol:'NIFTY50',date:'2026-12-29',high:25400,low:25300,close:25475,fundFlow:25500,ceStrike:25600,peStrike:25400,ce:22.8,pe:43}],
      getPairAutoArmedSymbol:()=>null,stopPairAuto:()=>{},now:()=>fixture().now,
      sendTelegram:async(message)=>{const all=existsSync(process.env.NIFTYDESK_DELIVERIES)?JSON.parse(readFileSync(process.env.NIFTYDESK_DELIVERIES,'utf8')):[];all.push(message);writeFileSync(process.env.NIFTYDESK_DELIVERIES,JSON.stringify(all));const signalAttempts=all.filter(x=>x.includes('CONFIRMED CE SIGNAL')).length;return message.includes('CONFIRMED CE SIGNAL')&&signalAttempts===1?{ok:false,status:429,retryAfterSeconds:1,error:'mock rate limit'}:{ok:true,status:200};},
      resolveOptionQuote:async(_symbol,_spot,side)=>({strike:25400,tradingSymbol:'NIFTY 25400 '+side,instrumentKey:'NSE_FO|NIFTY29DEC25400'+side,lotSize:65,tickSize:.05,askPrice:side==='CE'?fixture().cePrice:fixture().pePrice,ltp:side==='CE'?fixture().cePrice:fixture().pePrice,priceSource:'upstox_live',quoteFresh:side==='CE'?fixture().ceFresh!==false:fixture().peFresh!==false,quoteTime:fixture().now,expiry:'2026-12-29'})
    });
    const server=app.listen(0,()=>writeFileSync(process.env.NIFTYDESK_READY,String(server.address().port)));
    process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
  `;
  let child: ReturnType<typeof spawn> | null = null; let stderr = '';
  const start = async () => {
    stderr = '';
    child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', childSource], { cwd: process.cwd(), env: { ...process.env, VERCEL: '', APP_PASSWORD: 'test-monitor-password', UPSTOX_ACCESS_TOKEN: '', NIFTYDESK_TEST_DIR: directory, NIFTYDESK_READY: ready, NIFTYDESK_FIXTURE: fixturePath, NIFTYDESK_DELIVERIES: deliveryPath, NIFTYDESK_WORKER_INTERVAL_MS: '250' }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    const until = Date.now() + 10000;
    while (!existsSync(ready) && Date.now() < until && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(existsSync(ready), `child did not start: ${stderr}`); return Number(readFileSync(ready, 'utf8'));
  };
  const stop = async () => { if (child && child.exitCode === null && child.signalCode === null) { const exit = once(child, 'exit'); child.kill('SIGTERM'); await exit; } };
  try {
    let port = await start(); let baseUrl = `http://127.0.0.1:${port}`;
    const auth = await fetch(`${baseUrl}/test-auth`); const cookie = (auth.headers.get('set-cookie') ?? '').split(';')[0]; assert.ok(cookie);
    const startResult = await fetch(`${baseUrl}/api/automation/start`, { method: 'POST', headers: { Cookie: cookie } }); assert.equal(startResult.status, 200);
    const settings = await fetch(`${baseUrl}/api/automation/settings`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ telegramEnabled: true }) }); assert.equal(settings.status, 200);
    const telegramTestHeaders = { Cookie: cookie, 'Idempotency-Key': 'runtime-test-once-001' };
    const telegramTest = await fetch(`${baseUrl}/api/automation/telegram-test`, { method: 'POST', headers: telegramTestHeaders }); const telegramTestResult = await telegramTest.json() as { ok: boolean; eventId: string; deliveryStatus: string };
    assert.equal(telegramTest.status, 200); assert.equal(telegramTestResult.ok, true); assert.equal(telegramTestResult.deliveryStatus, 'DELIVERED');
    const duplicateTelegramTest = await fetch(`${baseUrl}/api/automation/telegram-test`, { method: 'POST', headers: telegramTestHeaders }); const duplicateTelegramTestResult = await duplicateTelegramTest.json() as { deduplicated?: boolean };
    assert.equal(duplicateTelegramTest.status, 200); assert.equal(duplicateTelegramTestResult.deduplicated, true);
    const observation = await fetch(`${baseUrl}/api/automation/observe-now`, { method: 'POST', headers: { Cookie: cookie } }); assert.equal(observation.status, 200, await observation.text());
    const observed = await (await fetch(`${baseUrl}/api/automation/status`, { headers: { Cookie: cookie } })).json() as { armed: boolean; killSwitch: boolean; todayConfirmedSignals: number; latestSignals: unknown[] };
    assert.equal(observed.armed, false); assert.equal(observed.killSwitch, true); assert.ok(observed.latestSignals.length > 0, JSON.stringify(observed));
    assert.ok(observed.todayConfirmedSignals > 0, JSON.stringify(observed));
    writeFileSync(fixturePath, JSON.stringify({ ...fixture, ceFresh: false }));
    const staleScan = await fetch(`${baseUrl}/api/automation/observe-now`, { method: 'POST', headers: { Cookie: cookie } }); assert.equal(staleScan.status, 200);
    const staleStatus = await (await fetch(`${baseUrl}/api/automation/status`, { headers: { Cookie: cookie } })).json() as { todayConfirmedSignals: number; latestSignals: Array<{ category?: string }> };
    assert.equal(staleStatus.todayConfirmedSignals, observed.todayConfirmedSignals); assert.ok(staleStatus.latestSignals.some((event) => event.category === 'CONNECTION_FAILURE'));
    const waitUntil = Date.now() + 12000;
    while ((!existsSync(deliveryPath) || !existsSync(path.join(directory, 'niftydesk.sqlite'))) && Date.now() < waitUntil) await new Promise((resolve) => setTimeout(resolve, 100));
    while (Date.now() < waitUntil) {
      const delivered = existsSync(deliveryPath) ? JSON.parse(readFileSync(deliveryPath, 'utf8')) as string[] : [];
      if (delivered.filter((message) => message.includes('CONFIRMED CE SIGNAL')).length >= 2) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const later = { ...fixture, now: open + 27 * 300, ce: [...fixture.ce, { time: open + 25 * 300, open: 34.5, high: 38, low: 33.8, close: 37.5, volume: 120 }, { time: open + 26 * 300, open: 37.5, high: 50, low: 36, close: 48, volume: 140 }], pe: [...fixture.pe, { time: open + 25 * 300, open: 40, high: 40.5, low: 39.5, close: 40, volume: 110 }, { time: open + 26 * 300, open: 40, high: 40.5, low: 39.5, close: 40, volume: 110 }], spot: [...fixture.spot, { time: open + 25 * 300, open: 25205, high: 25215, low: 25200, close: 25210, volume: 130 }, { time: open + 26 * 300, open: 25210, high: 25220, low: 25205, close: 25215, volume: 130 }] };
    writeFileSync(fixturePath, JSON.stringify(later));
    const followup = await fetch(`${baseUrl}/api/automation/observe-now`, { method: 'POST', headers: { Cookie: cookie } }); assert.equal(followup.status, 200);
    let ledger = new LocalTradingStore(directory);
    const outcomeReportResponse = await fetch(`${baseUrl}/api/automation/report`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ date: '2026-12-29' }) });
    const outcomeReport = await outcomeReportResponse.json() as { report: { outcomes?: { observedTargetTouches?: number; mfePoints?: number | null } } };
    assert.equal(outcomeReport.report.outcomes?.observedTargetTouches, 1, JSON.stringify(outcomeReport));
    assert.equal(outcomeReport.report.outcomes?.mfePoints, 3.5, JSON.stringify(outcomeReport));
    const eventsBefore = ledger.monitoringEventsForDate('2026-12-29');
    const confirmedForOutcome = eventsBefore.find((event) => event.category === 'CONFIRMED')!;
    assert.equal(ledger.monitoringOutcomesForDate('2026-12-29').get(String(confirmedForOutcome.eventId))?.postSignalCandleCount, 1, 'MFE/MAE window must stop at the first observed target/stop outcome');
    assert.ok(eventsBefore.some((event) => event.category === 'CONFIRMED'), JSON.stringify(eventsBefore));
    assert.ok(eventsBefore.some((event) => event.category === 'CONNECTION_FAILURE') && eventsBefore.some((event) => event.category === 'CONNECTION_RESTORED'), JSON.stringify(eventsBefore));
    for (const ext of ['json', 'csv', 'html']) assert.ok(existsSync(path.join(directory, 'reports', 'monitoring', `2026-12-29.${ext}`)));
    const confirmedEvent = eventsBefore.find((event) => event.category === 'CONFIRMED')!;
    assert.deepEqual(ledger.notificationStatus(String(confirmedEvent.eventId))?.status, 'DELIVERED');
    assert.equal(ledger.notificationStatus(String(confirmedEvent.eventId))?.attempts, 2);
    assert.equal(ledger.claimNotification(String(confirmedEvent.eventId), ledger.acquireFencedWorkerLease('second-worker')!), false);
    const deliveries = existsSync(deliveryPath) ? JSON.parse(readFileSync(deliveryPath, 'utf8')) as string[] : [];
    assert.equal(deliveries.filter((message) => message === 'NiftyDesk Automation Center connected successfully. Observation-only monitoring. Automatic orders disabled.').length, 1);
    assert.ok(deliveries.filter((message) => message.includes('CONFIRMED CE SIGNAL')).length >= 2, JSON.stringify(deliveries));
    const report = await fetch(`${baseUrl}/api/automation/report`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ date: '2026-12-29' }) });
    assert.equal(report.status, 200, await report.text());
    const csv = await fetch(`${baseUrl}/api/automation/report/2026-12-29?format=csv`, { headers: { Cookie: cookie } }); assert.equal(csv.status, 200); assert.match(await csv.text(), /event_time/);
    const html = await fetch(`${baseUrl}/api/automation/report/2026-12-29?format=html`, { headers: { Cookie: cookie } }); assert.equal(html.status, 200); assert.match(await html.text(), /NiftyDesk observation report/);
    writeFileSync(fixturePath, JSON.stringify({ ...fixture, now: Date.parse('2026-12-29T10:31:00Z') / 1000 }));
    const scheduledUntil = Date.now() + 10000; let scheduledReport: Response | null = null; let scheduledSummarySent = false;
    while (Date.now() < scheduledUntil) {
      scheduledReport = await fetch(`${baseUrl}/api/automation/report/2026-12-29?format=json`, { headers: { Cookie: cookie } });
      const status = await (await fetch(`${baseUrl}/api/automation/status`, { headers: { Cookie: cookie } })).json() as { lastJob?: string };
      const messages = existsSync(deliveryPath) ? JSON.parse(readFileSync(deliveryPath, 'utf8')) as string[] : [];
      scheduledSummarySent = messages.some((message) => message.includes('DAILY OBSERVATION SUMMARY'));
      if (scheduledReport.ok && status.lastJob === 'telegram_summary 2026-12-29' && scheduledSummarySent) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(scheduledReport?.ok, 'scheduler did not persist the end-of-day report');
    assert.ok(scheduledSummarySent, `scheduler did not dispatch the daily Telegram summary; status=${JSON.stringify(await (await fetch(`${baseUrl}/api/automation/status`, { headers: { Cookie: cookie } })).json())}; deliveries=${existsSync(deliveryPath) ? readFileSync(deliveryPath, 'utf8') : '[]'}; pending=${JSON.stringify(ledger.pendingNotifications())}`);
    const reportPayload = await scheduledReport.json() as { version?: number; market?: { missingCandles?: number | null } };
    assert.equal(reportPayload.version, 2); assert.ok(Number(reportPayload.market?.missingCandles) > 0);
    assert.equal(ledger.stats().orders, 0); assert.equal(ledger.stats().fills, 0); ledger.close();
    await stop(); unlinkSync(ready);
    port = await start(); baseUrl = `http://127.0.0.1:${port}`;
    const restartedAuth = await fetch(`${baseUrl}/test-auth`); const restartedCookie = (restartedAuth.headers.get('set-cookie') ?? '').split(';')[0];
    const restartedStatus = await (await fetch(`${baseUrl}/api/automation/status`, { headers: { Cookie: restartedCookie } })).json() as { enabled: boolean; todayConfirmedSignals: number; armed: boolean; killSwitch: boolean };
    assert.equal(restartedStatus.enabled, true); assert.equal(restartedStatus.armed, false); assert.equal(restartedStatus.killSwitch, true); assert.ok(restartedStatus.todayConfirmedSignals > 0);
    const duplicate = await fetch(`${baseUrl}/api/automation/observe-now`, { method: 'POST', headers: { Cookie: restartedCookie } }); assert.equal(duplicate.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 350));
    ledger = new LocalTradingStore(directory);
    assert.equal(ledger.monitoringCounts('2026-12-29').confirmed, eventsBefore.filter((event) => event.category === 'CONFIRMED').length);
    assert.equal(ledger.stats().orders, 0); assert.equal(ledger.stats().fills, 0); ledger.close();
  } finally { await stop(); rmSync(directory, { recursive: true, force: true }); }
});
