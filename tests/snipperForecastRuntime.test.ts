import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalTradingStore } from '../src/engine/localStore';

test('20:05 IST Snipper forecast uses the shared worker, durable job/outbox and no execution path', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-snipper-forecast-'));
  const readyPath = path.join(directory, 'ready');
  const telegramPath = path.join(directory, 'telegram.json');
  const callbackPath = path.join(directory, 'callback-count');
  const clock = Date.parse('2026-12-27T14:35:00.000Z') / 1000; // Sunday, 20:05 IST
  // A disabled intraday alert must not block the independent evening forecast
  // behind it in the persistent outbox.
  const seededStore = new LocalTradingStore(directory);
  const seededLease = seededStore.acquireFencedWorkerLease('niftydesk-algo-worker', 2500);
  assert.ok(seededLease);
  seededStore.recordMonitoringEvent({ eventId: 'older-connection-alert', strategyId: 'monitoring', version: '1.0.0', category: 'CONNECTION_FAILURE', eventTime: clock - 1800, detectedAt: clock - 1800, source: 'UNAVAILABLE', payload: { reason: 'Earlier outage' } }, seededLease);
  // Simulate a crashed previous owner: leave its lease row until expiry.
  seededStore.close();
  const childSource = `
    import express from 'express';
    import { readFileSync, writeFileSync, existsSync } from 'node:fs';
    import { mountAlgoEngine } from './algoEngine.ts';
    import { setSessionCookie } from './serverSafety.ts';
    const app=express(); app.use(express.json());
    app.get('/test-auth',(req,res)=>{setSessionCookie(res,req);res.status(204).end();});
    mountAlgoEngine(app,{
      dataDirectory:process.env.NIFTYDESK_TEST_DIR,
      symbols:{NIFTY50:{id:'NIFTY50',displayName:'NIFTY 50',upstoxInstrumentKey:'NSE_INDEX|Nifty 50',lotSize:65,tickSize:.05,basePrice:25200}},
      getCandles:async()=>({candles:[],source:'UNAVAILABLE'}), getRangeCandles:async()=>({candles:[],source:'UNAVAILABLE'}),
      getContractCandles:async()=>({candles:[],source:'UNAVAILABLE'}), getOptionQuote:async()=>({price:0,source:'UNAVAILABLE',time:0,fresh:false}),
      getSnipperRecords:()=>[], getPairAutoArmedSymbol:()=>null, stopPairAuto:()=>{}, now:()=>Number(process.env.NIFTYDESK_TEST_NOW),
      runSnipperForecast:async()=>{const n=existsSync(process.env.NIFTYDESK_CALLBACKS)?Number(readFileSync(process.env.NIFTYDESK_CALLBACKS,'utf8')):0;writeFileSync(process.env.NIFTYDESK_CALLBACKS,String(n+1));return {status:'READY',targetDate:'2026-12-28',errors:[],records:[{symbol:'NIFTY50',date:'2026-12-28',inputDate:'2026-12-25',fundFlow:25500,ceStrike:25600,peStrike:25400,ce:22.8,pe:43,sniper:32.9}]};},
      sendTelegram:async(message)=>{const all=existsSync(process.env.NIFTYDESK_TELEGRAM)?JSON.parse(readFileSync(process.env.NIFTYDESK_TELEGRAM,'utf8')):[];all.push(message);writeFileSync(process.env.NIFTYDESK_TELEGRAM,JSON.stringify(all));return {ok:true,status:200};}
    });
    const server=app.listen(0,()=>writeFileSync(process.env.NIFTYDESK_READY,String(server.address().port)));
    process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
  `;
  let child: ReturnType<typeof spawn> | null = null;
  let stderr = '';
  const start = async () => {
    stderr = '';
    rmSync(readyPath, { force: true });
    child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', childSource], { cwd: process.cwd(), env: { ...process.env, VERCEL: '', APP_PASSWORD: 'test-snipper-forecast-password', UPSTOX_ACCESS_TOKEN: '', TELEGRAM_ENABLED: 'true', NIFTYDESK_TEST_DIR: directory, NIFTYDESK_TEST_NOW: String(clock), NIFTYDESK_READY: readyPath, NIFTYDESK_TELEGRAM: telegramPath, NIFTYDESK_CALLBACKS: callbackPath, NIFTYDESK_WORKER_INTERVAL_MS: '250' }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    const until = Date.now() + 10_000;
    while (!existsSync(readyPath) && Date.now() < until && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(existsSync(readyPath), `child did not start: ${stderr}`);
    return Number(readFileSync(readyPath, 'utf8'));
  };
  const stop = async () => { if (child && child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } };

  try {
    let port = await start();
    let base = `http://127.0.0.1:${port}`;
    const auth = await fetch(`${base}/test-auth`);
    const cookie = (auth.headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(cookie);
    const waitForDelivery = async () => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const messages = existsSync(telegramPath) ? JSON.parse(readFileSync(telegramPath, 'utf8')) as string[] : [];
        if (messages.length) return messages;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return [] as string[];
    };
    const messages = await waitForDelivery();
    assert.equal(messages.length, 1);
    assert.match(messages[0], /TOMORROW'S SNIPPER LEVELS/);
    assert.match(messages[0], /Trading date: 2026-12-28/);
    assert.match(messages[0], /Fundflow 25500 · CE 25600 @ ₹22.8 · PE 25400 @ ₹43/);
    assert.match(messages[0], /SNIPPER ₹32.9/);
    assert.match(messages[0], /No orders or fills were created/);

    let store = new LocalTradingStore(directory);
    const events = store.monitoringEventsForDate('2026-12-27').filter((event) => event.category === 'SNIPPER_FORECAST');
    assert.equal(events.length, 1);
    const deliveryDeadline = Date.now() + 3000;
    let delivery = store.notificationStatus(String(events[0].eventId));
    while (delivery?.status !== 'DELIVERED' && Date.now() < deliveryDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      delivery = store.notificationStatus(String(events[0].eventId));
    }
    assert.equal(delivery?.status, 'DELIVERED', `mock message was emitted but durable delivery did not finish: ${JSON.stringify(delivery)}`);
    assert.equal(delivery?.attempts, 1);
    assert.equal(store.stats().orders, 0);
    assert.equal(store.stats().fills, 0);
    assert.equal(store.claimedMonitoringJobKeys('2026-12-27').has('2026-12-27:snipper_forecast:20:05'), true, `forecast job was not durably completed: ${JSON.stringify(store.monitoringStatus())}`);
    store.close();

    await stop();
    port = await start();
    base = `http://127.0.0.1:${port}`;
    const statusAuth = await fetch(`${base}/test-auth`);
    const restartedCookie = (statusAuth.headers.get('set-cookie') ?? '').split(';')[0];
    const status = await (await fetch(`${base}/api/automation/status`, { headers: { Cookie: restartedCookie } })).json() as { enabled: boolean; armed: boolean; killSwitch: boolean; snipperForecastTelegramEnabled: boolean };
    assert.equal(status.enabled, false);
    assert.equal(status.armed, false);
    assert.equal(status.killSwitch, true);
    assert.equal(status.snipperForecastTelegramEnabled, true);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(Number(readFileSync(callbackPath, 'utf8')), 1, 'restart must not regenerate the same date/job');
    assert.equal((JSON.parse(readFileSync(telegramPath, 'utf8')) as string[]).length, 1, 'restart must not deliver a duplicate forecast alert');
    store = new LocalTradingStore(directory);
    assert.equal(store.monitoringEventsForDate('2026-12-27').filter((event) => event.category === 'SNIPPER_FORECAST').length, 1);
    assert.equal(store.stats().orders, 0);
    assert.equal(store.stats().fills, 0);
    store.close();
  } finally {
    await stop();
    rmSync(directory, { recursive: true, force: true });
  }
});
