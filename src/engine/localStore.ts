import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { STRATEGY_REGISTRY } from './strategyRegistry';

type JsonRecord = Record<string, unknown>;
export interface WorkerLeaseToken { workerId: string; ownerId: string; epoch: number; }

/** Local-only durable store. Vercel instances must not construct this as persistent storage. */
export class LocalTradingStore {
  private readonly db: DatabaseSync;
  private readonly dataDirectory: string;
  private readonly leases = new Map<string, WorkerLeaseToken>();

  constructor(dataDirectory: string) {
    this.dataDirectory = dataDirectory;
    mkdirSync(dataDirectory, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDirectory, 'niftydesk.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS instruments (instrument_key TEXT PRIMARY KEY, symbol TEXT NOT NULL, expiry TEXT, strike REAL, option_type TEXT, lot_size INTEGER, metadata_json TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE IF NOT EXISTS candles (instrument_key TEXT NOT NULL, timeframe TEXT NOT NULL, candle_time INTEGER NOT NULL, data_source TEXT NOT NULL, open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL, volume REAL NOT NULL, quality TEXT NOT NULL, PRIMARY KEY (instrument_key, timeframe, candle_time));
      CREATE TABLE IF NOT EXISTS strategy_configs (strategy_id TEXT PRIMARY KEY, version TEXT NOT NULL, enabled INTEGER NOT NULL, config_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS signals (signal_id TEXT PRIMARY KEY, strategy_id TEXT NOT NULL, strategy_version TEXT NOT NULL, data_source TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, detected_at INTEGER NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS paper_orders (order_id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, signal_id TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS fills (fill_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, event_key TEXT NOT NULL UNIQUE, payload_json TEXT NOT NULL, filled_at INTEGER NOT NULL, FOREIGN KEY(order_id) REFERENCES paper_orders(order_id));
      CREATE TABLE IF NOT EXISTS positions (position_id TEXT PRIMARY KEY, strategy_id TEXT NOT NULL, signal_id TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS trade_events (event_id TEXT PRIMARY KEY, trade_id TEXT NOT NULL, event_type TEXT NOT NULL, event_time INTEGER NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS risk_state (session_date TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS daily_performance (session_date TEXT PRIMARY KEY, realized_pnl REAL NOT NULL, unrealized_pnl REAL NOT NULL, trade_count INTEGER NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS worker_health (worker_id TEXT PRIMARY KEY, pid INTEGER NOT NULL, heartbeat_at TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sniper_manager_state (strategy_id TEXT NOT NULL, session_date TEXT NOT NULL, contract_key TEXT NOT NULL, strategy_version TEXT NOT NULL, config_fingerprint TEXT NOT NULL, last_candle_time INTEGER NOT NULL, last_event_id TEXT, last_signal_id TEXT, status TEXT NOT NULL, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(strategy_id,session_date,contract_key));
      CREATE TABLE IF NOT EXISTS execution_intents (intent_id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, strategy_id TEXT NOT NULL, signal_id TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS market_event_checkpoints (stream_key TEXT PRIMARY KEY, event_id TEXT NOT NULL, event_time INTEGER NOT NULL, received_at INTEGER NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS worker_lease_epochs (worker_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS worker_leases (worker_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, epoch INTEGER NOT NULL, pid INTEGER NOT NULL, expires_at INTEGER NOT NULL, acquired_at INTEGER NOT NULL, heartbeat_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_settings (key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_sessions (session_id TEXT PRIMARY KEY, session_date TEXT NOT NULL UNIQUE, status TEXT NOT NULL, started_at TEXT, ended_at TEXT, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_events (event_id TEXT PRIMARY KEY, strategy_id TEXT NOT NULL, strategy_version TEXT NOT NULL, category TEXT NOT NULL, event_time INTEGER NOT NULL, detected_at INTEGER NOT NULL, notified_at INTEGER, data_source TEXT NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS automation_jobs (job_id TEXT PRIMARY KEY, job_key TEXT NOT NULL UNIQUE, job_type TEXT NOT NULL, scheduled_at TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS automation_job_runs (run_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, error TEXT, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notification_outbox (event_id TEXT PRIMARY KEY, category TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notification_delivery_attempts (attempt_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, attempted_at TEXT NOT NULL, status TEXT NOT NULL, response_code INTEGER, error TEXT);
      CREATE TABLE IF NOT EXISTS daily_monitoring_reports (report_id TEXT PRIMARY KEY, session_date TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, json_payload TEXT NOT NULL, csv_payload TEXT NOT NULL, html_payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_candles (session_date TEXT NOT NULL, instrument_key TEXT NOT NULL, option_type TEXT NOT NULL, timeframe TEXT NOT NULL, candle_time INTEGER NOT NULL, source TEXT NOT NULL, open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL, volume REAL NOT NULL, PRIMARY KEY(instrument_key,timeframe,candle_time));
      CREATE TABLE IF NOT EXISTS monitoring_outcomes (event_id TEXT PRIMARY KEY, status TEXT NOT NULL, outcome_json TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY(event_id) REFERENCES monitoring_events(event_id));
      CREATE INDEX IF NOT EXISTS idx_monitoring_candles_session ON monitoring_candles(session_date,option_type,candle_time);
      CREATE INDEX IF NOT EXISTS idx_signals_strategy_time ON signals(strategy_id, detected_at);
      CREATE INDEX IF NOT EXISTS idx_positions_status ON positions(status);
      CREATE INDEX IF NOT EXISTS idx_trade_events_trade_time ON trade_events(trade_id, event_time);
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (1, datetime('now'));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (2, datetime('now'));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (3, datetime('now'));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (4, datetime('now'));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (5, datetime('now'));
    `);
    const outboxColumns = new Set((this.db.prepare('PRAGMA table_info(notification_outbox)').all() as Array<{ name: string }>).map((row) => row.name));
    if (!outboxColumns.has('claimed_by')) this.db.exec('ALTER TABLE notification_outbox ADD COLUMN claimed_by TEXT');
    if (!outboxColumns.has('claimed_epoch')) this.db.exec('ALTER TABLE notification_outbox ADD COLUMN claimed_epoch INTEGER');
    if (!outboxColumns.has('claim_until')) this.db.exec('ALTER TABLE notification_outbox ADD COLUMN claim_until TEXT');
    this.db.exec("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (6, datetime('now'))");
    const jobColumns = new Set((this.db.prepare('PRAGMA table_info(automation_jobs)').all() as Array<{ name: string }>).map((row) => row.name));
    if (!jobColumns.has('claimed_by')) this.db.exec('ALTER TABLE automation_jobs ADD COLUMN claimed_by TEXT');
    if (!jobColumns.has('claimed_epoch')) this.db.exec('ALTER TABLE automation_jobs ADD COLUMN claimed_epoch INTEGER');
    if (!jobColumns.has('claim_until')) this.db.exec('ALTER TABLE automation_jobs ADD COLUMN claim_until TEXT');
    this.db.exec("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (7, datetime('now'))");
    this.importArchives(dataDirectory);
  }

  loadAppState(key = 'algo'): string | null {
    return (this.db.prepare('SELECT payload_json FROM app_state WHERE key=?').get(key) as { payload_json?: string } | undefined)?.payload_json ?? null;
  }

  loadSniperManagerState(contractKey: string): JsonRecord | null {
    const row = this.db.prepare('SELECT payload_json FROM sniper_manager_state WHERE strategy_id=? AND contract_key=? ORDER BY session_date DESC LIMIT 1').get('sniper_dual_side', contractKey) as { payload_json?: string } | undefined;
    return row?.payload_json ? JSON.parse(row.payload_json) as JsonRecord : null;
  }

  saveAlgoSnapshot(snapshot: JsonRecord, lease: WorkerLeaseToken): void {
    const now = new Date().toISOString();
    const config = (snapshot.config ?? {}) as JsonRecord;
    const positions = Array.isArray(snapshot.positions) ? snapshot.positions as JsonRecord[] : [];
    const closed = positions.filter((position) => position.status === 'closed');
    const sessionDate = String(positions[0]?.sessionDate ?? snapshot.riskHaltedDate ?? snapshot.profitLockedDate ?? new Date(Date.now() + 19_800_000).toISOString().slice(0, 10));
    const realized = closed.reduce((sum, position) => sum + Number(position.netPnlRs ?? 0), 0);
    const unrealized = positions.filter((position) => position.status === 'open').reduce((sum, position) => sum + Number(position.netPnlRs ?? 0), 0);
    const transaction = this.db.prepare('BEGIN IMMEDIATE');
    transaction.run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO app_state(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run('algo', JSON.stringify(snapshot), now);
      const managerStates = (snapshot.sniperManagerStates && typeof snapshot.sniperManagerStates === 'object' ? snapshot.sniperManagerStates : {}) as Record<string, JsonRecord>;
      const saveManager = this.db.prepare('INSERT INTO sniper_manager_state(strategy_id,session_date,contract_key,strategy_version,config_fingerprint,last_candle_time,last_event_id,last_signal_id,status,payload_json,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(strategy_id,session_date,contract_key) DO UPDATE SET strategy_version=excluded.strategy_version,config_fingerprint=excluded.config_fingerprint,last_candle_time=excluded.last_candle_time,last_event_id=excluded.last_event_id,last_signal_id=excluded.last_signal_id,status=excluded.status,payload_json=excluded.payload_json,updated_at=excluded.updated_at');
      for (const [contractKey, manager] of Object.entries(managerStates)) {
        saveManager.run(String(manager.strategyId ?? 'sniper_dual_side'), String(manager.sessionDate ?? ''), contractKey, String(manager.strategyVersion ?? '1.0.0'), String(manager.configurationFingerprint ?? ''), Number(manager.lastProcessedCandleTime ?? 0), manager.lastProcessedEventId == null ? null : String(manager.lastProcessedEventId), manager.lastProcessedSignalId == null ? null : String(manager.lastProcessedSignalId), manager.position ? 'OPEN' : 'FLAT', JSON.stringify(manager), now);
      }
      const strategyIds = Array.isArray(config.strategies) ? config.strategies : [];
      this.db.prepare('UPDATE strategy_configs SET enabled=0,updated_at=?').run(now);
      for (const [id, definition] of Object.entries(STRATEGY_REGISTRY)) {
        this.db.prepare('INSERT INTO strategy_configs(strategy_id,version,enabled,config_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(strategy_id) DO UPDATE SET version=excluded.version,enabled=excluded.enabled,config_json=excluded.config_json,updated_at=excluded.updated_at').run(id, definition.version, strategyIds.includes(id) ? 1 : 0, JSON.stringify({ ...definition, algoConfig: config }), now);
      }
      for (const position of positions) {
        const id = String(position.id ?? '');
        if (!id) continue;
        this.db.prepare('INSERT INTO positions(position_id,strategy_id,signal_id,status,payload_json,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(position_id) DO UPDATE SET status=excluded.status,payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(id, String(position.strategyId ?? 'unknown'), String(position.signalId ?? id), String(position.status ?? 'open'), JSON.stringify(position), now);
        if (position.mode === 'paper') {
          const signalId = String(position.signalId ?? id);
          const entryOrderId = `${id}:entry`;
          const entryKey = `${signalId}:entry`;
          const entryAt = Number(position.entryTime ?? 0);
          this.db.prepare('INSERT OR IGNORE INTO paper_orders(order_id,idempotency_key,signal_id,status,payload_json,created_at) VALUES(?,?,?,?,?,?)').run(entryOrderId, entryKey, signalId, 'filled', JSON.stringify({ positionId: id, leg: 'entry', position }), entryAt);
          this.db.prepare('INSERT OR IGNORE INTO fills(fill_id,order_id,event_key,payload_json,filled_at) VALUES(?,?,?,?,?)').run(`${entryOrderId}:fill`, `${entryOrderId}`, entryKey, JSON.stringify({ price: position.entryOptionPrice, quantity: position.quantity, leg: 'entry' }), entryAt);
          if (position.status === 'closed' && Number.isFinite(Number(position.exitTime))) {
            const exitOrderId = `${id}:exit`;
            const exitKey = `${signalId}:exit`;
            const exitAt = Number(position.exitTime);
            this.db.prepare('INSERT OR IGNORE INTO paper_orders(order_id,idempotency_key,signal_id,status,payload_json,created_at) VALUES(?,?,?,?,?,?)').run(exitOrderId, exitKey, signalId, 'filled', JSON.stringify({ positionId: id, leg: 'exit', position }), exitAt);
            this.db.prepare('INSERT OR IGNORE INTO fills(fill_id,order_id,event_key,payload_json,filled_at) VALUES(?,?,?,?,?)').run(`${exitOrderId}:fill`, exitOrderId, exitKey, JSON.stringify({ price: position.exitOptionPrice, quantity: position.quantity, leg: 'exit', reason: position.exitReason }), exitAt);
          }
        }
      }
      this.db.prepare('INSERT INTO risk_state(session_date,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(session_date) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(sessionDate, JSON.stringify({ config, riskHaltedDate: snapshot.riskHaltedDate, profitLockedDate: snapshot.profitLockedDate }), now);
      this.db.prepare('INSERT INTO daily_performance(session_date,realized_pnl,unrealized_pnl,trade_count,payload_json) VALUES(?,?,?,?,?) ON CONFLICT(session_date) DO UPDATE SET realized_pnl=excluded.realized_pnl,unrealized_pnl=excluded.unrealized_pnl,trade_count=excluded.trade_count,payload_json=excluded.payload_json').run(sessionDate, realized, unrealized, positions.length, JSON.stringify({ positions: positions.map((position) => position.id) }));
      const logs = Array.isArray(snapshot.logs) ? snapshot.logs as JsonRecord[] : [];
      for (const event of logs) {
        const eventId = String(event.id ?? '');
        if (eventId) this.db.prepare('INSERT OR IGNORE INTO trade_events(event_id,trade_id,event_type,event_time,payload_json) VALUES(?,?,?,?,?)').run(eventId, String(event.symbol ?? 'algo'), String(event.level ?? 'log'), Number(event.time ?? 0), JSON.stringify(event));
      }
      const workerPayload = { mode: String(config.mode ?? 'paper'), armed: Boolean(config.armed), database: 'sqlite' };
      this.db.prepare('INSERT INTO worker_health(worker_id,pid,heartbeat_at,status,payload_json) VALUES(?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET heartbeat_at=excluded.heartbeat_at,status=excluded.status,payload_json=excluded.payload_json').run('algo-engine', process.pid, now, 'RUNNING', JSON.stringify(workerPayload));
      this.db.prepare('COMMIT').run();
    } catch (error) {
      this.db.prepare('ROLLBACK').run();
      throw error;
    }
  }

  saveSignal(signal: JsonRecord, lease: WorkerLeaseToken, strategyVersion = '1.0.0', status = 'DETECTED'): void {
    const id = String(signal.id ?? '');
    if (!id) throw new Error('Signal id is required for durable persistence.');
    const time = Number(signal.time ?? signal.timestamp ?? Math.floor(Date.now() / 1000));
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO signals(signal_id,strategy_id,strategy_version,data_source,status,payload_json,detected_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(signal_id) DO UPDATE SET status=excluded.status,payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(id, String(signal.strategyId ?? 'unknown'), strategyVersion, String(signal.source ?? 'UNAVAILABLE'), status, JSON.stringify(signal), time, new Date().toISOString());
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  listSignals(limit = 200): Array<JsonRecord & { ledgerStatus: string; ledgerSource: string }> {
    const bounded = Math.max(1, Math.min(1000, Math.floor(limit)));
    return (this.db.prepare('SELECT payload_json,status,data_source FROM signals ORDER BY detected_at DESC LIMIT ?').all(bounded) as Array<{ payload_json: string; status: string; data_source: string }>).map((row) => ({
      ...(JSON.parse(row.payload_json) as JsonRecord), ledgerStatus: row.status, ledgerSource: row.data_source,
    }));
  }

  getMonitoringSettings<T extends JsonRecord>(defaults: T): T {
    const row = this.db.prepare('SELECT payload_json FROM monitoring_settings WHERE key=?').get('default') as { payload_json?: string } | undefined;
    return row?.payload_json ? { ...defaults, ...(JSON.parse(row.payload_json) as JsonRecord) } as T : defaults;
  }

  setMonitoringSettings(settings: JsonRecord, lease: WorkerLeaseToken): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO monitoring_settings(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run('default', JSON.stringify(settings), new Date().toISOString());
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  claimMonitoringJob(jobKey: string, jobType: string, scheduledAt: string, lease: WorkerLeaseToken, ttlMs = 30_000): boolean {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const existing = this.db.prepare('SELECT status,attempts,claim_until FROM automation_jobs WHERE job_key=?').get(jobKey) as { status: string; attempts: number; claim_until: string | null } | undefined;
      let claimed = false;
      if (!existing) {
        const now = new Date();
        const result = this.db.prepare("INSERT INTO automation_jobs(job_id,job_key,job_type,scheduled_at,status,attempts,payload_json,updated_at,claimed_by,claimed_epoch,claim_until) VALUES(?,?,?,?, 'RUNNING',1,'{}',?,?,?,?)").run(jobKey, jobKey, jobType, scheduledAt, now.toISOString(), lease.ownerId, lease.epoch, new Date(now.getTime() + ttlMs).toISOString());
        claimed = Number(result.changes) === 1;
      } else if (existing.status === 'FAILED' && existing.attempts < 3) {
        const now = new Date();
        const result = this.db.prepare("UPDATE automation_jobs SET status='RUNNING',attempts=attempts+1,updated_at=?,claimed_by=?,claimed_epoch=?,claim_until=? WHERE job_key=? AND status='FAILED' AND attempts<3").run(now.toISOString(), lease.ownerId, lease.epoch, new Date(now.getTime() + ttlMs).toISOString(), jobKey);
        claimed = Number(result.changes) === 1;
      } else if (existing.status === 'RUNNING' && (!existing.claim_until || existing.claim_until <= new Date().toISOString()) && existing.attempts < 3) {
        const now = new Date();
        const result = this.db.prepare("UPDATE automation_jobs SET attempts=attempts+1,updated_at=?,claimed_by=?,claimed_epoch=?,claim_until=? WHERE job_key=? AND status='RUNNING' AND (claim_until IS NULL OR claim_until<=?) AND attempts<3").run(now.toISOString(), lease.ownerId, lease.epoch, new Date(now.getTime() + ttlMs).toISOString(), jobKey, now.toISOString());
        claimed = Number(result.changes) === 1;
      }
      this.db.prepare('COMMIT').run();
      return claimed;
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  claimedMonitoringJobKeys(date: string): Set<string> {
    const now = new Date().toISOString();
    const rows = this.db.prepare("SELECT job_key FROM automation_jobs WHERE job_key LIKE ? AND (status='COMPLETED' OR (status='RUNNING' AND (claim_until>? OR attempts>=3)) OR (status='FAILED' AND attempts>=3))").all(`${date}:%`, now) as Array<{ job_key: string }>;
    return new Set(rows.map((row) => row.job_key));
  }

  upsertMonitoringSession(date: string, status: string, payload: JsonRecord, lease: WorkerLeaseToken, at = new Date().toISOString()): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO monitoring_sessions(session_id,session_date,status,started_at,ended_at,payload_json) VALUES(?,?,?,?,?,?) ON CONFLICT(session_date) DO UPDATE SET status=excluded.status,started_at=COALESCE(monitoring_sessions.started_at,excluded.started_at),ended_at=excluded.ended_at,payload_json=excluded.payload_json').run(date, date, status, status === 'OBSERVING' ? at : null, status === 'FINALIZED' ? at : null, JSON.stringify(payload));
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  completeMonitoringJob(jobKey: string, status: string, payload: JsonRecord, error: string | null, lease: WorkerLeaseToken): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const job = this.db.prepare("SELECT claimed_by,claimed_epoch FROM automation_jobs WHERE job_key=? AND status='RUNNING'").get(jobKey) as { claimed_by: string; claimed_epoch: number } | undefined;
      if (!job || job.claimed_by !== lease.ownerId || job.claimed_epoch !== lease.epoch) throw new Error('Monitoring job completion rejected: claim owner or fencing epoch is stale.');
      this.db.prepare('UPDATE automation_jobs SET status=?,payload_json=?,updated_at=?,claimed_by=NULL,claimed_epoch=NULL,claim_until=NULL WHERE job_key=?').run(status, JSON.stringify(payload), new Date().toISOString(), jobKey);
      this.db.prepare('INSERT INTO automation_job_runs(run_id,job_id,started_at,finished_at,status,error,payload_json) VALUES(?,?,?,?,?,?,?)').run(`${jobKey}:${Date.now()}`, jobKey, new Date().toISOString(), new Date().toISOString(), status, error, JSON.stringify(payload));
      this.db.prepare('COMMIT').run();
    } catch (e) { this.db.prepare('ROLLBACK').run(); throw e; }
  }

  recordMonitoringEvent(event: { eventId: string; strategyId: string; version: string; category: string; eventTime: number; detectedAt: number; source: string; payload: JsonRecord; notify?: boolean }, lease: WorkerLeaseToken): boolean {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const result = this.db.prepare('INSERT OR IGNORE INTO monitoring_events(event_id,strategy_id,strategy_version,category,event_time,detected_at,data_source,payload_json) VALUES(?,?,?,?,?,?,?,?)').run(event.eventId, event.strategyId, event.version, event.category, event.eventTime, event.detectedAt, event.source, JSON.stringify(event.payload));
      if (Number(result.changes) === 1 && event.notify !== false) this.db.prepare("INSERT OR IGNORE INTO notification_outbox(event_id,category,status,payload_json,updated_at) VALUES(?,?,'PENDING',?,?)").run(event.eventId, event.category, JSON.stringify(event.payload), new Date().toISOString());
      this.db.prepare('COMMIT').run();
      return Number(result.changes) === 1;
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  saveMonitoringCandles(sessionDate: string, bars: Array<{ instrumentKey: string; optionType: string; timeframe: string; time: number; source: string; open: number; high: number; low: number; close: number; volume: number }>, lease: WorkerLeaseToken): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const insert = this.db.prepare('INSERT OR IGNORE INTO monitoring_candles(session_date,instrument_key,option_type,timeframe,candle_time,source,open,high,low,close,volume) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
      for (const bar of bars) {
        if (!Number.isFinite(bar.time) || ![bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) || bar.low <= 0 || bar.high < Math.max(bar.open, bar.close, bar.low) || bar.low > Math.min(bar.open, bar.close, bar.high) || bar.volume < 0) continue;
        insert.run(sessionDate, bar.instrumentKey, bar.optionType, bar.timeframe, bar.time, bar.source, bar.open, bar.high, bar.low, bar.close, bar.volume);
      }
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  monitoringCandles(sessionDate: string, instrumentKey: string, fromTime: number): Array<JsonRecord & { time: number; high: number; low: number; close: number }> {
    return this.db.prepare('SELECT candle_time AS time,open,high,low,close,volume,source FROM monitoring_candles WHERE session_date=? AND instrument_key=? AND candle_time>=? ORDER BY candle_time').all(sessionDate, instrumentKey, fromTime) as Array<JsonRecord & { time: number; high: number; low: number; close: number }>;
  }

  monitoringSessionStats(sessionDate: string, expectedBars = 75): JsonRecord {
    const rows = this.db.prepare('SELECT option_type,COUNT(*) AS count FROM monitoring_candles WHERE session_date=? GROUP BY option_type').all(sessionDate) as Array<{ option_type: string; count: number }>;
    const bySide = Object.fromEntries(rows.map((row) => [row.option_type, Number(row.count)]));
    const synchronized = this.db.prepare("SELECT COUNT(DISTINCT ce.candle_time) AS count FROM monitoring_candles ce JOIN monitoring_candles pe ON pe.session_date=ce.session_date AND pe.candle_time=ce.candle_time AND pe.option_type='PE' AND pe.timeframe=ce.timeframe AND pe.instrument_key=substr(ce.instrument_key,1,length(ce.instrument_key)-2)||'PE' JOIN monitoring_candles spot ON spot.session_date=ce.session_date AND spot.candle_time=ce.candle_time AND spot.option_type='SPOT' AND spot.timeframe=ce.timeframe WHERE ce.session_date=? AND ce.option_type='CE'").get(sessionDate) as { count: number };
    const spotRow = this.db.prepare("SELECT COUNT(DISTINCT candle_time) AS count FROM monitoring_candles WHERE session_date=? AND option_type='SPOT'").get(sessionDate) as { count: number };
    const synchronizedBars = Number(synchronized.count);
    const spotBars = Number(spotRow.count);
    const expected = expectedBars;
    return { expectedBars: expected, synchronizedBars, spotBars, missingSynchronizedBars: Math.max(0, expected - synchronizedBars), bySide, complete: synchronizedBars >= expected && spotBars >= expected };
  }

  latestMonitoringCandleTime(sessionDate: string): number | null {
    const row = this.db.prepare('SELECT MAX(candle_time) AS time FROM monitoring_candles WHERE session_date=?').get(sessionDate) as { time?: number | null } | undefined;
    return row?.time == null ? null : Number(row.time) + 300;
  }

  monitoringRuntimeStats(sessionDate: string): JsonRecord {
    const session = this.db.prepare('SELECT status,started_at,ended_at FROM monitoring_sessions WHERE session_date=?').get(sessionDate) as JsonRecord | undefined;
    const worker = this.db.prepare("SELECT status,heartbeat_at,payload_json FROM worker_health WHERE worker_id='niftydesk-algo-worker'").get() as JsonRecord | undefined;
    const deliveries = this.db.prepare("SELECT o.status,COUNT(*) AS count FROM notification_outbox o JOIN monitoring_events e ON e.event_id=o.event_id WHERE date(e.event_time,'unixepoch','+5 hours','+30 minutes')=? GROUP BY o.status").all(sessionDate) as Array<{ status: string; count: number }>;
    return { session: session ?? null, worker: worker ?? null, notificationDelivery: Object.fromEntries(deliveries.map((row) => [row.status, Number(row.count)])) };
  }

  saveMonitoringOutcome(eventId: string, status: string, outcome: JsonRecord, lease: WorkerLeaseToken): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO monitoring_outcomes(event_id,status,outcome_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(event_id) DO UPDATE SET status=excluded.status,outcome_json=excluded.outcome_json,updated_at=excluded.updated_at').run(eventId, status, JSON.stringify(outcome), new Date().toISOString());
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  monitoringOutcomesForDate(date: string): Map<string, JsonRecord> {
    const rows = this.db.prepare("SELECT o.event_id,o.status,o.outcome_json FROM monitoring_outcomes o JOIN monitoring_events e ON e.event_id=o.event_id WHERE date(e.event_time,'unixepoch','+5 hours','+30 minutes')=?").all(date) as Array<{ event_id: string; status: string; outcome_json: string }>;
    return new Map(rows.map((row) => [row.event_id, { status: row.status, ...(JSON.parse(row.outcome_json) as JsonRecord) }]));
  }

  pendingNotifications(limit = 20, independentOnly = false): Array<{ eventId: string; category: string; payload: JsonRecord; attempts: number }> {
    const now = new Date().toISOString();
    return (this.db.prepare("SELECT event_id,category,payload_json,attempts FROM notification_outbox WHERE ((status='PENDING' AND (next_attempt_at IS NULL OR next_attempt_at<=?)) OR (status='SENDING' AND claim_until<=?)) AND (?=0 OR category IN ('TELEGRAM_TEST','SNIPPER_FORECAST')) ORDER BY updated_at LIMIT ?").all(now, now, independentOnly ? 1 : 0, limit) as Array<{ event_id: string; category: string; payload_json: string; attempts: number }>).map((row) => ({ eventId: row.event_id, category: row.category, payload: JSON.parse(row.payload_json) as JsonRecord, attempts: row.attempts }));
  }

  notificationHistory(limit = 30): JsonRecord[] {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db.prepare(`SELECT o.event_id,o.category,o.status,o.attempts,o.updated_at,
      (SELECT a.attempted_at FROM notification_delivery_attempts a WHERE a.event_id=o.event_id ORDER BY a.attempted_at DESC LIMIT 1) AS last_attempt_at,
      (SELECT a.status FROM notification_delivery_attempts a WHERE a.event_id=o.event_id ORDER BY a.attempted_at DESC LIMIT 1) AS last_attempt_status,
      (SELECT a.response_code FROM notification_delivery_attempts a WHERE a.event_id=o.event_id ORDER BY a.attempted_at DESC LIMIT 1) AS last_response_code,
      (SELECT a.error FROM notification_delivery_attempts a WHERE a.event_id=o.event_id ORDER BY a.attempted_at DESC LIMIT 1) AS last_error
      FROM notification_outbox o ORDER BY o.updated_at DESC LIMIT ?`).all(bounded) as JsonRecord[];
    return rows;
  }

  suppressNotification(eventId: string, reason: string, lease: WorkerLeaseToken): boolean {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const result = this.db.prepare("UPDATE notification_outbox SET status='SUPPRESSED',claimed_by=NULL,claimed_epoch=NULL,claim_until=NULL,updated_at=? WHERE event_id=? AND status='PENDING'").run(new Date().toISOString(), eventId);
      if (Number(result.changes) === 1) this.db.prepare('INSERT INTO notification_delivery_attempts(attempt_id,event_id,attempted_at,status,response_code,error) VALUES(?,?,?,?,?,?)').run(`${eventId}:suppressed:${randomUUID()}`, eventId, new Date().toISOString(), 'SUPPRESSED', null, reason.slice(0, 300));
      this.db.prepare('COMMIT').run();
      return Number(result.changes) === 1;
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  claimNotification(eventId: string, lease: WorkerLeaseToken, ttlMs = 30_000): boolean {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const now = new Date(); const nowIso = now.toISOString();
      const result = this.db.prepare("UPDATE notification_outbox SET status='SENDING',claimed_by=?,claimed_epoch=?,claim_until=?,updated_at=? WHERE event_id=? AND ((status='PENDING' AND (next_attempt_at IS NULL OR next_attempt_at<=?)) OR (status='SENDING' AND claim_until<=?))").run(lease.ownerId, lease.epoch, new Date(now.getTime() + ttlMs).toISOString(), nowIso, eventId, nowIso, nowIso);
      this.db.prepare('COMMIT').run();
      return Number(result.changes) === 1;
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  notificationStatus(eventId: string): JsonRecord | null {
    const row = this.db.prepare('SELECT status,attempts,next_attempt_at,claimed_by,claimed_epoch,claim_until FROM notification_outbox WHERE event_id=?').get(eventId) as JsonRecord | undefined;
    return row ?? null;
  }

  finishNotification(eventId: string, ok: boolean, statusCode: number, error: string | null, lease: WorkerLeaseToken, retryAfterSeconds?: number): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const row = this.db.prepare("SELECT attempts,claimed_by,claimed_epoch FROM notification_outbox WHERE event_id=? AND status='SENDING'").get(eventId) as { attempts: number; claimed_by: string; claimed_epoch: number } | undefined;
      if (!row || row.claimed_by !== lease.ownerId || row.claimed_epoch !== lease.epoch) throw new Error('Notification delivery commit rejected: claim owner or fencing epoch is stale.');
      const attempts = Number(row?.attempts ?? 0) + 1;
      const done = ok || attempts >= 5;
      const delay = Math.min(3600, Math.max(1, retryAfterSeconds ?? (15 * (2 ** Math.max(0, attempts - 1)))));
      this.db.prepare("UPDATE notification_outbox SET status=?,attempts=?,next_attempt_at=?,claimed_by=NULL,claimed_epoch=NULL,claim_until=NULL,updated_at=? WHERE event_id=?").run(ok ? 'DELIVERED' : done ? 'FAILED' : 'PENDING', attempts, ok || done ? null : new Date(Date.now() + delay * 1000).toISOString(), new Date().toISOString(), eventId);
      this.db.prepare('INSERT INTO notification_delivery_attempts(attempt_id,event_id,attempted_at,status,response_code,error) VALUES(?,?,?,?,?,?)').run(`${eventId}:${attempts}`, eventId, new Date().toISOString(), ok ? 'DELIVERED' : done ? 'FAILED' : 'RETRY', statusCode, error);
      this.db.prepare('COMMIT').run();
    } catch (e) { this.db.prepare('ROLLBACK').run(); throw e; }
  }

  saveMonitoringReport(date: string, payload: JsonRecord, csv: string, html: string, lease: WorkerLeaseToken): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try { this.assertLeaseInTransaction(lease); this.db.prepare('INSERT INTO daily_monitoring_reports(report_id,session_date,created_at,json_payload,csv_payload,html_payload) VALUES(?,?,?,?,?,?) ON CONFLICT(session_date) DO UPDATE SET created_at=excluded.created_at,json_payload=excluded.json_payload,csv_payload=excluded.csv_payload,html_payload=excluded.html_payload').run(date, date, new Date().toISOString(), JSON.stringify(payload), csv, html); this.db.prepare('COMMIT').run(); }
    catch (e) { this.db.prepare('ROLLBACK').run(); throw e; }
  }

  monitoringReport(date: string): { json: JsonRecord; csv: string; html: string } | null {
    const row = this.db.prepare('SELECT json_payload,csv_payload,html_payload FROM daily_monitoring_reports WHERE session_date=?').get(date) as { json_payload: string; csv_payload: string; html_payload: string } | undefined;
    return row ? { json: JSON.parse(row.json_payload) as JsonRecord, csv: row.csv_payload, html: row.html_payload } : null;
  }

  monitoringReportHistory(limit = 30): Array<{ sessionDate: string; createdAt: string }> {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    return this.db.prepare('SELECT session_date AS sessionDate,created_at AS createdAt FROM daily_monitoring_reports ORDER BY session_date DESC LIMIT ?').all(bounded) as Array<{ sessionDate: string; createdAt: string }>;
  }

  monitoringCounts(date: string): { confirmed: number; provisional: number; events: number } {
    const row = this.db.prepare("SELECT COUNT(*) AS events, SUM(CASE WHEN category='CONFIRMED' THEN 1 ELSE 0 END) AS confirmed, SUM(CASE WHEN category='PROVISIONAL' THEN 1 ELSE 0 END) AS provisional FROM monitoring_events WHERE date(event_time,'unixepoch','+5 hours','+30 minutes')=?").get(date) as { events: number; confirmed: number | null; provisional: number | null };
    return { events: Number(row.events), confirmed: Number(row.confirmed ?? 0), provisional: Number(row.provisional ?? 0) };
  }

  monitoringEventsForDate(date: string): JsonRecord[] {
    const rows = this.db.prepare("SELECT event_id,strategy_id,strategy_version,category,event_time,detected_at,data_source,payload_json FROM monitoring_events WHERE date(event_time,'unixepoch','+5 hours','+30 minutes')=? ORDER BY event_time").all(date) as Array<{ event_id: string; strategy_id: string; strategy_version: string; category: string; event_time: number; detected_at: number; data_source: string; payload_json: string }>;
    return rows.map((row) => ({ eventId: row.event_id, strategyId: row.strategy_id, version: row.strategy_version, category: row.category, eventTime: row.event_time, detectedAt: row.detected_at, source: row.data_source, payload: JSON.parse(row.payload_json) as JsonRecord }));
  }

  latestMonitoringEvents(limit = 10): JsonRecord[] {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db.prepare('SELECT event_id,strategy_id,strategy_version,category,event_time,detected_at,data_source,payload_json FROM monitoring_events ORDER BY event_time DESC LIMIT ?').all(bounded) as Array<{ event_id: string; strategy_id: string; strategy_version: string; category: string; event_time: number; detected_at: number; data_source: string; payload_json: string }>;
    return rows.map((row) => ({ eventId: row.event_id, strategyId: row.strategy_id, version: row.strategy_version, category: row.category, eventTime: row.event_time, detectedAt: row.detected_at, source: row.data_source, payload: JSON.parse(row.payload_json) as JsonRecord }));
  }

  monitoringStatus(): JsonRecord {
    const row = this.db.prepare("SELECT job_type,status,scheduled_at,updated_at FROM automation_jobs ORDER BY updated_at DESC LIMIT 1").get() as JsonRecord | undefined;
    const worker = this.db.prepare("SELECT status,heartbeat_at,payload_json FROM worker_health WHERE worker_id='niftydesk-algo-worker'").get() as { status?: string; heartbeat_at?: string; payload_json?: string } | undefined;
    const settings = this.getMonitoringSettings({ enabled: false });
    return { ...settings, scheduler: worker?.status === 'RUNNING' ? 'RUNNING' : 'STOPPED', workerHeartbeatAt: worker?.heartbeat_at ?? null, workerHealth: worker?.payload_json ? JSON.parse(worker.payload_json) : null, lastJob: row ?? null, workerFenced: true, storage: 'sqlite' };
  }

  setWorkerHealth(workerId: string, pid: number, status: string, lease: WorkerLeaseToken, payload: JsonRecord = {}): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO worker_health(worker_id,pid,heartbeat_at,status,payload_json) VALUES(?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET pid=excluded.pid,heartbeat_at=excluded.heartbeat_at,status=excluded.status,payload_json=excluded.payload_json').run(workerId, pid, new Date().toISOString(), status, JSON.stringify(payload));
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  acquireFencedWorkerLease(workerId: string, ttlMs = 30_000): WorkerLeaseToken | null {
    const now = Date.now();
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      const active = this.db.prepare('SELECT owner_id,epoch,expires_at FROM worker_leases WHERE worker_id=?').get(workerId) as { owner_id: string; epoch: number; expires_at: number } | undefined;
      if (active && active.expires_at > now) { this.db.prepare('ROLLBACK').run(); return null; }
      const epochRow = this.db.prepare('SELECT epoch FROM worker_lease_epochs WHERE worker_id=?').get(workerId) as { epoch: number } | undefined;
      const epoch = Number(epochRow?.epoch ?? active?.epoch ?? 0) + 1;
      const ownerId = randomUUID();
      this.db.prepare('INSERT INTO worker_lease_epochs(worker_id,epoch) VALUES(?,?) ON CONFLICT(worker_id) DO UPDATE SET epoch=excluded.epoch').run(workerId, epoch);
      this.db.prepare('INSERT INTO worker_leases(worker_id,owner_id,epoch,pid,expires_at,acquired_at,heartbeat_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET owner_id=excluded.owner_id,epoch=excluded.epoch,pid=excluded.pid,expires_at=excluded.expires_at,acquired_at=excluded.acquired_at,heartbeat_at=excluded.heartbeat_at').run(workerId, ownerId, epoch, process.pid, now + ttlMs, now, now);
      this.db.prepare('COMMIT').run();
      const token = { workerId, ownerId, epoch };
      this.leases.set(workerId, token);
      return token;
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  acquireWorkerLease(workerId: string): boolean { return this.acquireFencedWorkerLease(workerId) !== null; }

  renewWorkerLease(lease: WorkerLeaseToken, ttlMs = 30_000): boolean {
    const now = Date.now();
    const result = this.db.prepare('UPDATE worker_leases SET expires_at=?,heartbeat_at=? WHERE worker_id=? AND owner_id=? AND epoch=? AND expires_at>?').run(now + ttlMs, now, lease.workerId, lease.ownerId, lease.epoch, now);
    if (Number(result.changes) !== 1) { this.leases.delete(lease.workerId); return false; }
    return true;
  }

  assertLease(lease: WorkerLeaseToken): void {
    const row = this.db.prepare('SELECT 1 AS valid FROM worker_leases WHERE worker_id=? AND owner_id=? AND epoch=? AND expires_at>?').get(lease.workerId, lease.ownerId, lease.epoch, Date.now());
    if (!row) throw new Error(`Worker lease rejected: expired or superseded epoch for ${lease.workerId}.`);
  }

  releaseWorkerLease(workerId: string, token = this.leases.get(workerId)): void {
    if (!token) return;
    this.db.prepare('DELETE FROM worker_leases WHERE worker_id=? AND owner_id=? AND epoch=?').run(workerId, token.ownerId, token.epoch);
    this.leases.delete(workerId);
  }

  leaseEpoch(workerId: string): number { return Number((this.db.prepare('SELECT epoch FROM worker_lease_epochs WHERE worker_id=?').get(workerId) as { epoch?: number } | undefined)?.epoch ?? 0); }

  private assertLeaseInTransaction(lease: WorkerLeaseToken): void { this.assertLease(lease); }

  stats(): { instruments: number; candles: number; strategies: number; signals: number; orders: number; fills: number; positions: number } {
    const count = (table: string) => Number((this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
    return { instruments: count('instruments'), candles: count('candles'), strategies: count('strategy_configs'), signals: count('signals'), orders: count('paper_orders'), fills: count('fills'), positions: count('positions') };
  }

  close(): void { this.db.close(); }

  private importArchives(dataDirectory: string): void {
    const archiveDirectory = path.join(dataDirectory, 'historical');
    if (!existsSync(archiveDirectory)) return;
    const files = readdirSync(archiveDirectory).filter((name) => name.endsWith('.json'));
    const insertInstrument = this.db.prepare('INSERT OR IGNORE INTO instruments(instrument_key,symbol,expiry,strike,option_type,lot_size,metadata_json) VALUES(?,?,?,?,?,?,?)');
    const insertCandle = this.db.prepare('INSERT OR IGNORE INTO candles(instrument_key,timeframe,candle_time,data_source,open,high,low,close,volume,quality) VALUES(?,?,?,?,?,?,?,?,?,?)');
    for (const filename of files) {
      const file = path.join(archiveDirectory, filename);
      if (!existsSync(file)) continue;
      try {
        const archive = JSON.parse(readFileSync(file, 'utf8')) as { symbol?: string; expiry?: string; strike?: number; sources?: Record<string, { instrumentKey?: string; interval?: string; source?: string; candles?: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> }> };
        for (const [side, series] of Object.entries(archive.sources ?? {})) {
          if (!series.instrumentKey || !series.candles?.length) continue;
          const optionType = side.toUpperCase().includes('CE') ? 'CE' : side.toUpperCase().includes('PE') ? 'PE' : 'UNDERLYING';
          insertInstrument.run(series.instrumentKey, archive.symbol ?? 'UNKNOWN', archive.expiry ?? null, archive.strike ?? null, optionType, null, JSON.stringify({ sourceFile: filename }));
          for (const candle of series.candles) insertCandle.run(series.instrumentKey, series.interval ?? '5m', candle.time, series.source ?? 'HISTORICAL_BROKER', candle.open, candle.high, candle.low, candle.close, candle.volume, 'IMPORTED_UNVERIFIED_COMPLETENESS');
        }
      } catch {
        // Keep the JSON source untouched; malformed archive import is surfaced by the archive health report.
      }
    }
  }
}
