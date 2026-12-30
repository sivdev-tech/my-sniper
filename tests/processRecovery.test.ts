import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalTradingStore } from '../src/engine/localStore';

const child = (source: string, directory: string) => spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], {
  cwd: process.cwd(), encoding: 'utf8', timeout: 15000, env: { ...process.env, NIFTYDESK_TEST_DIR: directory },
});

test('child-process crash before and after SQLite commit preserves atomic snapshots and manager state', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-process-recovery-'));
  try {
    const initial = new LocalTradingStore(directory);
    const initialLease = initial.acquireFencedWorkerLease('niftydesk-recovery-worker', 100);
    assert.ok(initialLease);
    initial.saveAlgoSnapshot({
      config: { mode: 'paper', armed: false, killSwitch: true }, positions: [], logs: [],
      riskHaltedDate: null, profitLockedDate: null,
      sniperManagerStates: { 'NIFTY50:25400:2026-12-29': {
        schemaVersion: 1, strategyId: 'sniper_dual_side', strategyVersion: '1.0.0', configurationFingerprint: 'fingerprint',
        sessionDate: '2026-12-29', initializedAt: 100, lastProcessedAt: 100, lastProcessedCandleTime: 100,
        lastCandleCloseTime: 400, lastSignalConfirmedAt: 90, lastEntryEligibleAt: 101, lastExecutionAt: 101,
        lastProcessedEventId: 'event-1', lastProcessedSignalId: 'signal-1', processedSignalIds: ['signal-1'],
        position: { side: 'CE', entryPrice: 40, initialStop: 30, stop: 35, target1Reached: true, mfe: 10, mae: 2 },
        scheduledExit: null, scheduledEntry: null, lastEntryTime: 101, dailyTrades: 1, dailyNet: 0, lastSuccessfulReconciliationAt: 101,
      } },
    }, initialLease);
    initial.releaseWorkerLease('niftydesk-recovery-worker', initialLease);
    initial.close();

    const crashAfterCommit = child(`
      import { LocalTradingStore } from './src/engine/localStore.ts';
      const store = new LocalTradingStore(process.env.NIFTYDESK_TEST_DIR);
      const lease = store.acquireFencedWorkerLease('niftydesk-recovery-worker', 100);
      if (!lease) process.exit(11);
      const snapshot = JSON.parse(store.loadAppState());
      snapshot.auditMarker = 'committed-before-process-exit';
      snapshot.sniperManagerStates['NIFTY50:25400:2026-12-29'].position.stop = 37;
      store.saveAlgoSnapshot(snapshot, lease);
      process.exit(23);
    `, directory);
    assert.equal(crashAfterCommit.status, 23, crashAfterCommit.stderr);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);

    const crashBeforeCommit = child(`
      import { LocalTradingStore } from './src/engine/localStore.ts';
      const store = new LocalTradingStore(process.env.NIFTYDESK_TEST_DIR);
      const lease = store.acquireFencedWorkerLease('niftydesk-recovery-worker', 100);
      if (!lease) process.exit(12);
      const snapshot = JSON.parse(store.loadAppState());
      snapshot.auditMarker = 'must-rollback';
      snapshot.sniperManagerStates['NIFTY50:25400:2026-12-29'].position.stop = 99;
      snapshot.circular = snapshot;
      try { store.saveAlgoSnapshot(snapshot, lease); process.exit(31); }
      catch { process.exit(24); }
    `, directory);
    assert.equal(crashBeforeCommit.status, 24, crashBeforeCommit.stderr);

    const recovered = new LocalTradingStore(directory);
    const snapshot = JSON.parse(recovered.loadAppState() ?? '{}');
    const manager = recovered.loadSniperManagerState('NIFTY50:25400:2026-12-29') as { position?: { stop?: number; target1Reached?: boolean } };
    assert.equal(snapshot.auditMarker, 'committed-before-process-exit');
    assert.equal(manager.position?.stop, 37);
    assert.equal(manager.position?.target1Reached, true);
    assert.equal(snapshot.config.killSwitch, true);
    recovered.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('separate worker processes reject a live duplicate and recover after graceful owner shutdown', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-worker-process-'));
  const readyFile = path.join(directory, 'owner-ready');
  const source = `
    import { LocalTradingStore } from './src/engine/localStore.ts';
    import { writeFileSync } from 'node:fs';
    const store = new LocalTradingStore(process.env.NIFTYDESK_TEST_DIR);
    if (!store.acquireWorkerLease('niftydesk-child-worker')) process.exit(8);
    writeFileSync(process.env.NIFTYDESK_READY_FILE, 'ready');
    process.on('SIGTERM', () => { store.releaseWorkerLease('niftydesk-child-worker'); store.close(); process.exit(0); });
    setInterval(() => {}, 1000);
  `;
  const owner = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], {
    cwd: process.cwd(), env: { ...process.env, NIFTYDESK_TEST_DIR: directory, NIFTYDESK_READY_FILE: readyFile }, stdio: 'ignore',
  });
  try {
    const deadline = Date.now() + 10000;
    while (!existsSync(readyFile) && Date.now() < deadline && owner.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(existsSync(readyFile), true, `worker child failed before lease; exit=${owner.exitCode}/${owner.signalCode}`);
    assert.equal(readFileSync(readyFile, 'utf8'), 'ready');
    const duplicate = child(`
      import { LocalTradingStore } from './src/engine/localStore.ts';
      const store = new LocalTradingStore(process.env.NIFTYDESK_TEST_DIR);
      process.exit(store.acquireWorkerLease('niftydesk-child-worker') ? 9 : 0);
    `, directory);
    assert.equal(duplicate.status, 0, duplicate.stderr);
    const ownerExit = once(owner, 'exit');
    owner.kill('SIGTERM');
    const [exitCode] = await ownerExit;
    assert.equal(exitCode, 0);
    const recovered = child(`
      import { LocalTradingStore } from './src/engine/localStore.ts';
      const store = new LocalTradingStore(process.env.NIFTYDESK_TEST_DIR);
      const ok = store.acquireWorkerLease('niftydesk-child-worker');
      if (ok) store.releaseWorkerLease('niftydesk-child-worker');
      store.close();
      process.exit(ok ? 0 : 10);
    `, directory);
    assert.equal(recovered.status, 0, recovered.stderr);
  } finally {
    if (owner.exitCode === null) owner.kill('SIGKILL');
    if (owner.exitCode === null) await once(owner, 'exit').catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  }
});

test('lease expiry increments fencing epoch and stale worker commits are rejected', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'niftydesk-worker-expiry-'));
  try {
    const stale = new LocalTradingStore(directory);
    const current = new LocalTradingStore(directory);
    const first = stale.acquireFencedWorkerLease('niftydesk-expiry-test', 5);
    assert.ok(first);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    const second = current.acquireFencedWorkerLease('niftydesk-expiry-test', 1000);
    assert.ok(second);
    assert.ok(second.epoch > first.epoch);
    assert.equal(stale.renewWorkerLease(first), false);
    assert.throws(() => stale.saveAlgoSnapshot({ config: { mode: 'paper', armed: true }, positions: [{ id: 'stale' }] }, first), /expired or superseded/);
    assert.equal(current.leaseEpoch('niftydesk-expiry-test'), second.epoch);
    current.releaseWorkerLease('niftydesk-expiry-test', second);
    stale.close();
    current.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
