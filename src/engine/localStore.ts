import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { STRATEGY_REGISTRY } from './strategyRegistry';
import { calculatePaperAccounting, type ExecutionOrderRequest, type CanonicalOrderState } from './executionCoordinator';

type JsonRecord = Record<string, unknown>;
export interface WorkerLeaseToken { workerId: string; ownerId: string; epoch: number; }
export interface BrokerSessionState {
  provider: 'upstox';
  status: 'NOT_CONFIGURED' | 'CONFIGURED_NOT_VERIFIED' | 'AUTHENTICATED' | 'AUTH_INVALID' | 'AUTH_UNAVAILABLE' | 'TOKEN_EXPIRED' | 'RATE_LIMITED' | 'DISCONNECTED' | string;
  canonicalStatus?: string;
  verified: boolean;
  checkedAt: string;
  verifiedAt?: string | null;
  accountMask?: string;
  message?: string;
  reason?: string;
}
export interface MonitoredContractPairInput {
  symbol: string; sessionDate: string; expiry: string; strike: number; ceKey: string; peKey: string; underlyingKey: string;
  role: 'reference' | 'monitored' | 'strategy_monitored'; ceMetadata: JsonRecord; peMetadata: JsonRecord; underlyingMetadata: JsonRecord;
}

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
      CREATE TABLE IF NOT EXISTS signal_revisions (revision_id TEXT PRIMARY KEY, signal_id TEXT NOT NULL, revision_number INTEGER NOT NULL, strategy_id TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, detected_at INTEGER NOT NULL, recorded_at TEXT NOT NULL, changed_fields_json TEXT NOT NULL, UNIQUE(signal_id, revision_number));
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
      CREATE TABLE IF NOT EXISTS monitored_contract_pairs (symbol TEXT NOT NULL, session_date TEXT NOT NULL, expiry TEXT NOT NULL, strike REAL NOT NULL, ce_key TEXT NOT NULL, pe_key TEXT NOT NULL, underlying_key TEXT NOT NULL, role TEXT NOT NULL, metadata_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(symbol,session_date,expiry,strike,role));
      CREATE TABLE IF NOT EXISTS monitoring_outcomes (event_id TEXT PRIMARY KEY, status TEXT NOT NULL, outcome_json TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY(event_id) REFERENCES monitoring_events(event_id));
      CREATE INDEX IF NOT EXISTS idx_monitoring_candles_session ON monitoring_candles(session_date,option_type,candle_time);
      CREATE INDEX IF NOT EXISTS idx_signals_strategy_time ON signals(strategy_id, detected_at);
      CREATE INDEX IF NOT EXISTS idx_signal_revisions_signal_time ON signal_revisions(signal_id, revision_number);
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

  /**
   * Canonical paper entry used by both manual tickets and automated paper
   * execution. The whole lifecycle is committed with the fill and position so
   * a browser refresh can never create a second entry or lose the fill.
   */
  createCanonicalPaperOrder(request: ExecutionOrderRequest, lease: WorkerLeaseToken, costsRs = 0): JsonRecord {
    const existing = this.db.prepare('SELECT payload_json FROM paper_orders WHERE idempotency_key=?').get(request.idempotencyKey) as { payload_json?: string } | undefined;
    if (existing?.payload_json) return JSON.parse(existing.payload_json) as JsonRecord;
    const orderId = `paper-${randomUUID()}`;
    const positionId = `${orderId}:position`;
    const createdAt = Number.isFinite(request.createdAt) ? request.createdAt : Math.floor(Date.now() / 1000);
    const orderPayload: JsonRecord = {
      ...request,
      orderId,
      positionId,
      state: 'FILLED' satisfies CanonicalOrderState,
      stateTransitions: ['CREATED', 'VALIDATING', 'FILLED'],
      filledQuantity: request.quantity,
      remainingQuantity: 0,
      fillPrice: request.fillPrice,
      costsRs: Number(costsRs.toFixed(2)),
      priceBasis: request.dataSource === 'UPSTOX_LIVE' ? 'BROKER_ASK' : 'ESTIMATED_OPTION',
      provenance: 'PHASE4_COORDINATOR',
    };
    const positionPayload: JsonRecord = {
      positionId,
      orderId,
      signalId: request.signalId,
      strategyId: request.strategyId,
      mode: request.mode,
      symbol: request.symbol,
      tradingSymbol: request.tradingSymbol,
      instrumentKey: request.instrumentKey,
      optionType: request.optionType,
      strike: request.strike,
      expiry: request.expiry,
      quantity: request.quantity,
      lots: request.lots,
      lotSize: request.lotSize,
      entryTime: createdAt,
      entryPrice: request.fillPrice,
      currentPrice: request.fillPrice,
      grossPnlRs: 0,
      costsRs: Number(costsRs.toFixed(2)),
      netPnlRs: Number((-costsRs).toFixed(2)),
      status: 'open',
      source: request.source,
      dataSource: request.dataSource,
      priceBasis: orderPayload.priceBasis,
      provenance: 'PHASE4_COORDINATOR',
    };
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO paper_orders(order_id,idempotency_key,signal_id,status,payload_json,created_at) VALUES(?,?,?,?,?,?)').run(orderId, request.idempotencyKey, request.signalId, 'FILLED', JSON.stringify(orderPayload), createdAt);
      this.db.prepare('INSERT INTO fills(fill_id,order_id,event_key,payload_json,filled_at) VALUES(?,?,?,?,?)').run(`${orderId}:fill`, orderId, `${request.idempotencyKey}:fill`, JSON.stringify({ fillId: `${orderId}:fill`, orderId, quantity: request.quantity, price: request.fillPrice, side: request.side, filledAt: createdAt, source: 'PAPER_SIMULATION' }), createdAt);
      this.db.prepare('INSERT INTO positions(position_id,strategy_id,signal_id,status,payload_json,updated_at) VALUES(?,?,?,?,?,?)').run(positionId, request.strategyId, request.signalId, 'open', JSON.stringify(positionPayload), new Date(createdAt * 1000).toISOString());
      this.db.prepare('INSERT INTO trade_events(event_id,trade_id,event_type,event_time,payload_json) VALUES(?,?,?,?,?)').run(`${orderId}:created`, positionId, 'PAPER_ORDER_FILLED', createdAt, JSON.stringify(orderPayload));
      this.db.prepare('COMMIT').run();
      return orderPayload;
    } catch (error) {
      this.db.prepare('ROLLBACK').run();
      throw error;
    }
  }

  /** Risk-reducing paper exit. This path is deliberately independent of the
   * entry gate: it can never submit to a broker and only closes a coordinator
   * position after the caller has verified a fresh exact-contract quote. */
  exitCanonicalPaperPosition(positionId: string, quantity: number, exitPrice: number, exitTime: number, idempotencyKey: string, lease: WorkerLeaseToken, exitCostsRs = 0): JsonRecord {
    const existing = this.db.prepare('SELECT payload_json FROM paper_orders WHERE idempotency_key=?').get(idempotencyKey) as { payload_json?: string } | undefined;
    if (existing?.payload_json) return JSON.parse(existing.payload_json) as JsonRecord;
    const row = this.db.prepare('SELECT position_id,strategy_id,signal_id,status,payload_json FROM positions WHERE position_id=?').get(positionId) as { position_id: string; strategy_id: string; signal_id: string; status: string; payload_json: string } | undefined;
    if (!row) throw new Error('SQLite paper position not found.');
    const current = JSON.parse(row.payload_json) as JsonRecord;
    if (row.status !== 'open' || String(current.provenance) !== 'PHASE4_COORDINATOR') throw new Error('Only an open canonical SQLite paper position can be exited.');
    const openQuantity = Number(current.quantity);
    const lotSize = Math.max(1, Number(current.lotSize ?? 1));
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > openQuantity || (quantity !== openQuantity && quantity % lotSize !== 0)) throw new Error(`Exit quantity must be a whole position or a whole lot of ${lotSize}.`);
    if (!Number.isFinite(exitPrice) || exitPrice <= 0) throw new Error('A fresh positive broker quote is required for the paper exit.');
    const entryPrice = Number(current.entryPrice);
    const entryCosts = Number(current.costsRs ?? 0);
    const accounting = calculatePaperAccounting(entryPrice, exitPrice, quantity, quantity === openQuantity ? entryCosts : 0, exitCostsRs);
    const orderId = `paper-exit-${randomUUID()}`;
    const closedPositionId = quantity === openQuantity ? positionId : `${positionId}:exit:${randomUUID()}`;
    const closedPayload: JsonRecord = {
      ...current,
      positionId: closedPositionId,
      parentPositionId: positionId,
      orderId,
      quantity,
      lots: quantity / lotSize,
      currentPrice: exitPrice,
      exitPrice,
      exitOptionPrice: exitPrice,
      exitTime,
      status: 'closed',
      exitReason: 'MANUAL_PAPER_EXIT',
      ...accounting,
      provenance: 'PHASE4_COORDINATOR',
    };
    const orderPayload: JsonRecord = { orderId, positionId: closedPositionId, parentPositionId: positionId, idempotencyKey, signalId: row.signal_id, strategyId: row.strategy_id, mode: 'MANUAL_PAPER_EXIT', side: 'SELL', quantity, filledQuantity: quantity, fillPrice: exitPrice, state: 'FILLED', createdAt: exitTime, dataSource: 'UPSTOX_LIVE', provenance: 'PHASE4_COORDINATOR', exitReason: 'MANUAL_PAPER_EXIT' };
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO paper_orders(order_id,idempotency_key,signal_id,status,payload_json,created_at) VALUES(?,?,?,?,?,?)').run(orderId, idempotencyKey, row.signal_id, 'FILLED', JSON.stringify(orderPayload), exitTime);
      this.db.prepare('INSERT INTO fills(fill_id,order_id,event_key,payload_json,filled_at) VALUES(?,?,?,?,?)').run(`${orderId}:fill`, orderId, `${idempotencyKey}:fill`, JSON.stringify({ fillId: `${orderId}:fill`, orderId, quantity, price: exitPrice, side: 'SELL', filledAt: exitTime, source: 'PAPER_SIMULATION' }), exitTime);
      if (quantity === openQuantity) {
        this.db.prepare('UPDATE positions SET status=?,payload_json=?,updated_at=? WHERE position_id=?').run('closed', JSON.stringify(closedPayload), new Date(exitTime * 1000).toISOString(), positionId);
      } else {
        const remaining = { ...current, quantity: openQuantity - quantity, lots: (openQuantity - quantity) / lotSize, currentPrice: exitPrice, grossPnlRs: 0, netPnlRs: Number((-entryCosts).toFixed(2)), status: 'open' };
        this.db.prepare('UPDATE positions SET payload_json=?,updated_at=? WHERE position_id=?').run(JSON.stringify(remaining), new Date(exitTime * 1000).toISOString(), positionId);
        this.db.prepare('INSERT INTO positions(position_id,strategy_id,signal_id,status,payload_json,updated_at) VALUES(?,?,?,?,?,?)').run(closedPositionId, row.strategy_id, row.signal_id, 'closed', JSON.stringify(closedPayload), new Date(exitTime * 1000).toISOString());
      }
      this.db.prepare('INSERT INTO trade_events(event_id,trade_id,event_type,event_time,payload_json) VALUES(?,?,?,?,?)').run(`${orderId}:created`, closedPositionId, 'PAPER_POSITION_EXITED', exitTime, JSON.stringify(orderPayload));
      this.db.prepare('COMMIT').run();
      return { ...orderPayload, position: closedPayload };
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  listCanonicalOrders(limit = 500): JsonRecord[] {
    const bounded = Math.max(1, Math.min(2000, Math.floor(limit)));
    // Legacy snapshots are preserved in the same SQLite tables for audit, but
    // they are not Phase 4 coordinator records and must not appear as
    // canonical Orders or be mixed into canonical Performance.
    const rows = this.db.prepare("SELECT order_id,payload_json,status,created_at FROM paper_orders WHERE json_extract(payload_json,'$.provenance')='PHASE4_COORDINATOR' ORDER BY created_at DESC LIMIT ?").all(bounded) as Array<{ order_id: string; payload_json: string; status: string; created_at: number }>;
    return rows.map((row) => ({ orderId: row.order_id, state: row.status, ...JSON.parse(row.payload_json) as JsonRecord }));
  }

  listCanonicalPositions(limit = 500): JsonRecord[] {
    const bounded = Math.max(1, Math.min(2000, Math.floor(limit)));
    const rows = this.db.prepare("SELECT position_id,payload_json,status,updated_at FROM positions WHERE json_extract(payload_json,'$.provenance')='PHASE4_COORDINATOR' ORDER BY updated_at DESC LIMIT ?").all(bounded) as Array<{ position_id: string; payload_json: string; status: string; updated_at: string }>;
    return rows.map((row) => ({ positionId: row.position_id, state: row.status, ...JSON.parse(row.payload_json) as JsonRecord }));
  }

  getCanonicalPosition(positionId: string): JsonRecord | null {
    const row = this.db.prepare("SELECT position_id,payload_json,status FROM positions WHERE position_id=? AND json_extract(payload_json,'$.provenance')='PHASE4_COORDINATOR'").get(positionId) as { position_id: string; payload_json: string; status: string } | undefined;
    return row ? { positionId: row.position_id, state: row.status, ...JSON.parse(row.payload_json) as JsonRecord } : null;
  }

  canonicalPerformance(): JsonRecord {
    const rows = this.listCanonicalPositions(2000);
    const closed = rows.filter((row) => row.status === 'closed');
    const open = rows.filter((row) => row.status === 'open');
    const realisedValues = closed.map((row) => Number(row.netPnlRs)).filter(Number.isFinite);
    const realized = realisedValues.reduce((sum, value) => sum + value, 0);
    const unrealized = open.reduce((sum, row) => sum + (Number.isFinite(Number(row.netPnlRs)) ? Number(row.netPnlRs) : 0), 0);
    const wins = realisedValues.filter((value) => value > 0).length;
    const losses = realisedValues.filter((value) => value < 0).length;
    const grossProfit = realisedValues.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
    const grossLoss = Math.abs(realisedValues.filter((value) => value < 0).reduce((sum, value) => sum + value, 0));
    const chronological = closed
      .filter((row) => Number.isFinite(Number(row.exitTime ?? row.entryTime)))
      .sort((a, b) => Number(a.exitTime ?? a.entryTime) - Number(b.exitTime ?? b.entryTime));
    let running = 0;
    let peak = 0;
    let maxDrawdown = 0;
    for (const row of chronological) {
      running += Number(row.netPnlRs ?? 0);
      peak = Math.max(peak, running);
      maxDrawdown = Math.max(maxDrawdown, peak - running);
    }
    const durations = closed.map((row) => Number(row.exitTime) - Number(row.entryTime)).filter((value) => Number.isFinite(value) && value >= 0);
    const breakdown = (key: string) => Object.entries(closed.reduce<Record<string, { trades: number; netPnlRs: number; wins: number }>>((acc, row) => {
      const name = String(row[key] ?? 'unknown');
      const value = Number(row.netPnlRs ?? 0);
      const bucket = acc[name] ?? { trades: 0, netPnlRs: 0, wins: 0 };
      bucket.trades += 1;
      bucket.netPnlRs += Number.isFinite(value) ? value : 0;
      if (value > 0) bucket.wins += 1;
      acc[name] = bucket;
      return acc;
    }, {})).map(([name, value]) => ({ name, ...value, netPnlRs: Number(value.netPnlRs.toFixed(2)) }));
    const derived = realisedValues.length ? {
      profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : null,
      expectancyRs: Number((realized / realisedValues.length).toFixed(2)),
      maxDrawdownRs: Number(maxDrawdown.toFixed(2)),
      averageDurationSeconds: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : null,
    } : {
      profitFactor: null,
      expectancyRs: null,
      maxDrawdownRs: null,
      averageDurationSeconds: null,
    };
    return {
      source: 'SQLITE_LEDGER',
      paper: { trades: closed.length, open: open.length, realizedPnlRs: Number(realized.toFixed(2)), unrealizedPnlRs: Number(unrealized.toFixed(2)), netPnlRs: Number((realized + unrealized).toFixed(2)), winRatePct: realisedValues.length ? Number((wins / realisedValues.length * 100).toFixed(2)) : null, losses, ...derived },
      breakdown: { strategy: breakdown('strategyId'), optionType: breakdown('optionType'), source: breakdown('source') },
      research: { trades: 0, note: 'Research and observation are excluded from execution performance.' },
      observation: { signals: 0, note: 'Observation has no financial P&L.' },
      ledgerRows: rows,
    };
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
        if (position.provenance === 'PHASE4_COORDINATOR') {
          const existing = this.db.prepare('SELECT payload_json FROM positions WHERE position_id=?').get(id) as { payload_json?: string } | undefined;
          if (existing?.payload_json) {
            const merged = { ...JSON.parse(existing.payload_json) as JsonRecord, ...position, positionId: id, orderId: position.orderId ?? (JSON.parse(existing.payload_json) as JsonRecord).orderId };
            this.db.prepare('UPDATE positions SET status=?,payload_json=?,updated_at=? WHERE position_id=?').run(String(position.status ?? 'open'), JSON.stringify(merged), now, id);
            if (position.status === 'closed' && Number.isFinite(Number(position.exitTime))) {
              const signalId = String(position.signalId ?? id);
              const orderId = String(merged.orderId ?? id.replace(/:position$/, ''));
              const exitAt = Number(position.exitTime);
              const exitKey = `${signalId}:exit`;
              this.db.prepare('INSERT OR IGNORE INTO paper_orders(order_id,idempotency_key,signal_id,status,payload_json,created_at) VALUES(?,?,?,?,?,?)').run(`${orderId}:exit`, exitKey, signalId, 'FILLED', JSON.stringify({ positionId: id, leg: 'exit', position: merged, provenance: 'PHASE4_COORDINATOR' }), exitAt);
              this.db.prepare('INSERT OR IGNORE INTO fills(fill_id,order_id,event_key,payload_json,filled_at) VALUES(?,?,?,?,?)').run(`${orderId}:exit:fill`, `${orderId}:exit`, exitKey, JSON.stringify({ price: position.exitOptionPrice, quantity: position.quantity, leg: 'exit', reason: position.exitReason }), exitAt);
            }
          }
          continue;
        }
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
      const existing = this.db.prepare('SELECT status,payload_json FROM signals WHERE signal_id=?').get(id) as { status?: string; payload_json?: string } | undefined;
      const previous = existing?.payload_json ? JSON.parse(existing.payload_json) as JsonRecord : null;
      const levelFields = ['entryPrice', 'entrySpot', 'triggerPrice', 'stopLoss', 'stopSpot', 'invalidationLevel', 'takeProfit', 'targetSpot', 'targetPrice'];
      const changedFields = previous
        ? [...levelFields.filter((field) => String(previous[field] ?? '') !== String(signal[field] ?? '')), ...(String(existing?.status ?? '') !== status ? ['status'] : [])]
        : ['initial'];
      if (changedFields.length > 0) {
        const nextRevision = Number((this.db.prepare('SELECT COALESCE(MAX(revision_number),0) AS revision FROM signal_revisions WHERE signal_id=?').get(id) as { revision?: number } | undefined)?.revision ?? 0) + 1;
        this.db.prepare('INSERT INTO signal_revisions(revision_id,signal_id,revision_number,strategy_id,status,payload_json,detected_at,recorded_at,changed_fields_json) VALUES(?,?,?,?,?,?,?,?,?)').run(`${id}:revision:${nextRevision}`, id, nextRevision, String(signal.strategyId ?? 'unknown'), status, JSON.stringify(signal), time, new Date().toISOString(), JSON.stringify(changedFields));
      }
      this.db.prepare('INSERT INTO signals(signal_id,strategy_id,strategy_version,data_source,status,payload_json,detected_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(signal_id) DO UPDATE SET status=excluded.status,payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(id, String(signal.strategyId ?? 'unknown'), strategyVersion, String(signal.source ?? 'UNAVAILABLE'), status, JSON.stringify(signal), time, new Date().toISOString());
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  listSignals(limit = 200): Array<JsonRecord & { ledgerStatus: string; ledgerSource: string }> {
    const bounded = Math.max(1, Math.min(1000, Math.floor(limit)));
    const rows = this.db.prepare('SELECT signal_id,payload_json,status,data_source,updated_at FROM signals ORDER BY detected_at DESC LIMIT ?').all(bounded) as Array<{ signal_id: string; payload_json: string; status: string; data_source: string; updated_at: string }>;
    const numberFrom = (payload: JsonRecord, keys: string[]): number | null => {
      for (const key of keys) { const value = Number(payload[key]); if (Number.isFinite(value) && value > 0) return value; }
      return null;
    };
    const round2 = (value: number | null): number | null => value == null || !Number.isFinite(value) ? null : Number(value.toFixed(2));
    return rows.map((row) => {
      const payload = JSON.parse(row.payload_json) as JsonRecord;
      const revisions = (this.db.prepare('SELECT revision_number,recorded_at,status,payload_json,detected_at,changed_fields_json FROM signal_revisions WHERE signal_id=? ORDER BY revision_number').all(row.signal_id) as Array<{ revision_number: number; recorded_at: string; status: string; payload_json: string; detected_at: number; changed_fields_json: string }>).map((revision) => {
        const revisionPayload = JSON.parse(revision.payload_json) as JsonRecord;
        return { revision: Number(revision.revision_number), recordedAt: revision.recorded_at, detectedAt: Number(revision.detected_at), status: revision.status, entryPrice: numberFrom(revisionPayload, ['entryPrice', 'entrySpot', 'triggerPrice']), stopLoss: numberFrom(revisionPayload, ['stopLoss', 'stopSpot', 'invalidationLevel']), targetPrice: numberFrom(revisionPayload, ['takeProfit', 'targetSpot', 'targetPrice']), changedFields: JSON.parse(revision.changed_fields_json) as string[] };
      });
      const entryPrice = numberFrom(payload, ['entryPrice', 'entrySpot', 'triggerPrice']);
      const stopLoss = numberFrom(payload, ['stopLoss', 'stopSpot', 'invalidationLevel']);
      const targetPrice = numberFrom(payload, ['takeProfit', 'targetSpot', 'targetPrice']);
      const direction = String(payload.direction ?? (String(payload.bias) === 'bearish' ? 'short' : 'long')) === 'short' ? 'short' : 'long';
      let outcome: JsonRecord = { status: 'TRACKING', points: null, optionPoints: null, source: 'UNRESOLVED', pointBasis: 'UNDERLYING_SPOT' };
      const position = this.db.prepare('SELECT status,payload_json FROM positions WHERE signal_id=? ORDER BY updated_at DESC LIMIT 1').get(row.signal_id) as { status?: string; payload_json?: string } | undefined;
      if (position?.payload_json) {
        const positionPayload = JSON.parse(position.payload_json) as JsonRecord;
        const exit = Number(positionPayload.exitSpot);
        const entry = Number(positionPayload.entrySpot ?? entryPrice);
        const points = Number.isFinite(exit) && Number.isFinite(entry) ? round2((exit - entry) * (direction === 'short' ? -1 : 1)) : null;
        const optionEntry = Number(positionPayload.entryOptionPrice);
        const optionExit = Number(positionPayload.exitOptionPrice);
        const optionPoints = Number.isFinite(optionEntry) && Number.isFinite(optionExit) ? round2(optionExit - optionEntry) : null;
        const optionPnlRs = optionPoints == null || !Number.isFinite(Number(positionPayload.quantity)) ? null : round2(optionPoints * Number(positionPayload.quantity));
        const resultPoints = optionPoints ?? points;
        outcome = { status: position.status === 'open' ? 'OPEN' : resultPoints == null ? 'UNRESOLVED' : resultPoints > 0 ? 'WIN' : resultPoints < 0 ? 'LOSS' : 'BREAKEVEN', points, optionPoints, optionPnlRs, exitPrice: Number.isFinite(exit) ? exit : null, exitAt: Number(positionPayload.exitTime) || null, source: 'PAPER_POSITION', pointBasis: optionPoints == null ? 'UNDERLYING_SPOT' : 'OPTION_PREMIUM', reason: positionPayload.exitReason ?? null };
      } else {
        const monitoring = this.db.prepare("SELECT o.status,o.outcome_json FROM monitoring_events e LEFT JOIN monitoring_outcomes o ON o.event_id=e.event_id WHERE e.category='CONFIRMED' AND (json_extract(e.payload_json,'$.id')=? OR e.event_id=?) ORDER BY e.event_time DESC LIMIT 1").get(row.signal_id, row.signal_id) as { status?: string; outcome_json?: string } | undefined;
        if (monitoring?.status) {
          const observed = monitoring.outcome_json ? JSON.parse(monitoring.outcome_json) as JsonRecord : {};
          const observedStatus = String(monitoring.status);
          const observedEntry = Number(observed.entryReference ?? entryPrice);
          const observedExit = observedStatus === 'TARGET_2_OBSERVED' ? Number(observed.target2Reference) : observedStatus === 'TARGET_1_OBSERVED' ? Number(observed.target1Reference) : observedStatus === 'STOP_OBSERVED' ? Number(observed.stopReference) : NaN;
          const points = Number.isFinite(observedExit) && Number.isFinite(observedEntry) ? round2((observedExit - observedEntry) * (direction === 'short' ? -1 : 1)) : null;
          outcome = { status: observedStatus === 'TARGET_1_OBSERVED' || observedStatus === 'TARGET_2_OBSERVED' ? 'WIN' : observedStatus === 'STOP_OBSERVED' ? 'LOSS' : observedStatus === 'AMBIGUOUS_INTRABAR' ? 'AMBIGUOUS' : 'TRACKING', points, optionPoints: null, exitPrice: Number.isFinite(observedExit) ? observedExit : null, exitAt: Number(observed.outcomeAt) || null, source: 'HISTORICAL_CANDLES', pointBasis: 'UNDERLYING_SPOT', reason: observedStatus };
        }
        if (outcome.status === 'TRACKING' && entryPrice != null && stopLoss != null && targetPrice != null) {
          const underlying = this.db.prepare("SELECT instrument_key FROM instruments WHERE symbol=? AND option_type='UNDERLYING' ORDER BY expiry DESC LIMIT 1").get(String(payload.symbol ?? '')) as { instrument_key?: string } | undefined;
          const signalTime = Number(payload.time ?? payload.timestamp ?? 0);
          const bars = underlying?.instrument_key && signalTime > 0
            ? this.db.prepare('SELECT candle_time,high,low FROM candles WHERE instrument_key=? AND timeframe=? AND candle_time>? ORDER BY candle_time').all(underlying.instrument_key, String(payload.timeframe ?? '5m'), signalTime) as Array<{ candle_time: number; high: number; low: number }>
            : [];
          for (const bar of bars) {
            const hitStop = direction === 'long' ? Number(bar.low) <= stopLoss : Number(bar.high) >= stopLoss;
            const hitTarget = direction === 'long' ? Number(bar.high) >= targetPrice : Number(bar.low) <= targetPrice;
            if (!hitStop && !hitTarget) continue;
            const ambiguous = hitStop && hitTarget;
            const exitPrice = ambiguous ? null : hitTarget ? targetPrice : stopLoss;
            const points = exitPrice == null ? null : round2((exitPrice - entryPrice) * (direction === 'short' ? -1 : 1));
            outcome = { status: ambiguous ? 'AMBIGUOUS' : hitTarget ? 'WIN' : 'LOSS', points, optionPoints: null, exitPrice, exitAt: Number(bar.candle_time), source: 'HISTORICAL_CANDLES', pointBasis: 'UNDERLYING_SPOT', reason: ambiguous ? 'Both stop and target touched in one candle.' : hitTarget ? 'Target touched by a persisted candle.' : 'Stop loss touched by a persisted candle.' };
            break;
          }
        }
      }
      return { ...payload, ledgerStatus: row.status, ledgerSource: row.data_source, updatedAt: row.updated_at, entryPrice, stopLoss, targetPrice, outcome, revisions };
    });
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
    return this.db.prepare("SELECT candle_time AS time,open,high,low,close,volume,source FROM monitoring_candles WHERE timeframe='5m' AND session_date=? AND instrument_key=? AND candle_time>=? ORDER BY candle_time").all(sessionDate, instrumentKey, fromTime) as Array<JsonRecord & { time: number; high: number; low: number; close: number }>;
  }

  monitoringSessionStats(sessionDate: string, expectedBars = 75, pair?: { ceKey: string; peKey: string; spotKey: string }): JsonRecord {
    // Rows are stored under the day they were captured while a broker series can
    // span several sessions, so completeness is measured only inside this
    // session's 09:15 IST five-minute grid (the same grid gap recovery expects).
    const sessionStart = Date.parse(`${sessionDate}T09:15:00+05:30`) / 1000;
    const sessionEnd = sessionStart + Math.max(0, expectedBars) * 300;
    const counts = this.db.prepare('SELECT instrument_key,option_type,COUNT(DISTINCT candle_time) AS count FROM monitoring_candles WHERE session_date=? AND candle_time>=? AND candle_time<? GROUP BY instrument_key,option_type').all(sessionDate, sessionStart, sessionEnd) as Array<{ instrument_key: string; option_type: string; count: number }>;
    const byContract = Object.fromEntries(counts.map((row) => [`${row.instrument_key}:${row.option_type}`, Number(row.count)]));
    const spotRows = this.db.prepare("SELECT candle_time FROM monitoring_candles WHERE session_date=? AND instrument_key=? AND option_type='SPOT' AND timeframe='5m' AND candle_time>=? AND candle_time<?").all(sessionDate, pair?.spotKey ?? 'NSE_INDEX|Nifty 50', sessionStart, sessionEnd) as Array<{ candle_time: number }>;
    const ceRows = pair ? this.db.prepare("SELECT candle_time FROM monitoring_candles WHERE session_date=? AND instrument_key=? AND option_type='CE' AND timeframe='5m' AND candle_time>=? AND candle_time<?").all(sessionDate, pair.ceKey, sessionStart, sessionEnd) as Array<{ candle_time: number }> : [];
    const peRows = pair ? this.db.prepare("SELECT candle_time FROM monitoring_candles WHERE session_date=? AND instrument_key=? AND option_type='PE' AND timeframe='5m' AND candle_time>=? AND candle_time<?").all(sessionDate, pair.peKey, sessionStart, sessionEnd) as Array<{ candle_time: number }> : [];
    const spot = new Set(spotRows.map((row) => Number(row.candle_time)));
    const pe = new Set(peRows.map((row) => Number(row.candle_time)));
    const synchronizedBars = pair ? ceRows.filter((row) => pe.has(Number(row.candle_time)) && spot.has(Number(row.candle_time))).length : 0;
    const spotBars = spot.size;
    const expected = expectedBars;
    return { expectedBars: expected, synchronizedBars, spotBars, missingSynchronizedBars: Math.max(0, expected - synchronizedBars), byContract, complete: Boolean(pair) && synchronizedBars >= expected };
  }

  private validateMonitoredContractPair(pair: MonitoredContractPairInput): void {
    if (!pair.ceKey || !pair.peKey || !pair.underlyingKey || pair.ceKey === pair.peKey) throw new Error('Invalid monitored contract mapping.');
    if (String(pair.ceMetadata.instrument_key) !== pair.ceKey || String(pair.peMetadata.instrument_key) !== pair.peKey || String(pair.underlyingMetadata.instrument_key) !== pair.underlyingKey) throw new Error('Contract mapping keys do not match authoritative metadata.');
    if (String(pair.ceMetadata.expiry) !== pair.expiry || String(pair.peMetadata.expiry) !== pair.expiry || (pair.role !== 'reference' && (Number(pair.ceMetadata.strike_price) !== pair.strike || Number(pair.peMetadata.strike_price) !== pair.strike)) || pair.ceMetadata.instrument_type !== 'CE' || pair.peMetadata.instrument_type !== 'PE') throw new Error('CE/PE metadata does not describe the required strike and expiry.');
  }

  private insertMonitoredContractPair(pair: MonitoredContractPairInput, provenance: JsonRecord = {}): void {
    this.validateMonitoredContractPair(pair);
    this.db.prepare('INSERT INTO monitored_contract_pairs(symbol,session_date,expiry,strike,ce_key,pe_key,underlying_key,role,metadata_json,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(symbol,session_date,expiry,strike,role) DO UPDATE SET ce_key=excluded.ce_key,pe_key=excluded.pe_key,underlying_key=excluded.underlying_key,metadata_json=excluded.metadata_json,updated_at=excluded.updated_at').run(pair.symbol,pair.sessionDate,pair.expiry,pair.strike,pair.ceKey,pair.peKey,pair.underlyingKey,pair.role,JSON.stringify({ce:pair.ceMetadata,pe:pair.peMetadata,underlying:pair.underlyingMetadata,provenance}),new Date().toISOString());
  }

  saveMonitoredContractPair(pair: MonitoredContractPairInput): void {
    this.insertMonitoredContractPair(pair);
  }

  saveVerifiedFundFlowMapping(sessionDate: string, preparation: unknown, pairs: MonitoredContractPairInput[], provenance: JsonRecord, lease: WorkerLeaseToken): void {
    if (pairs.length !== 2 || pairs.some((pair) => pair.sessionDate !== sessionDate)) throw new Error('A verified Fund Flow mapping requires one reference pair and one monitored pair for the same session.');
    for (const pair of pairs) this.validateMonitoredContractPair(pair);
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const now = new Date().toISOString();
      this.db.prepare('INSERT INTO app_state(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(`fundflow_opposite_premium_sniper:${sessionDate}`, JSON.stringify(preparation), now);
      for (const pair of pairs) this.insertMonitoredContractPair(pair, provenance);
      this.db.prepare('INSERT INTO app_state(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(`fundflow_mapping:${sessionDate}`, JSON.stringify({ ...provenance, sessionDate, strategyVersion: '1.0.0' }), now);
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  saveFundFlowPreparation(sessionDate: string, preparation: unknown, lease: WorkerLeaseToken): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      const symbol = typeof preparation === 'object' && preparation !== null && typeof (preparation as { symbol?: unknown }).symbol === 'string' ? String((preparation as { symbol: string }).symbol) : '';
      const key = symbol ? `fundflow_opposite_premium_sniper:${symbol}:${sessionDate}` : `fundflow_opposite_premium_sniper:${sessionDate}`;
      this.db.prepare('INSERT INTO app_state(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(key, JSON.stringify(preparation), new Date().toISOString());
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  loadFundFlowPreparation(sessionDate: string, symbol?: string): JsonRecord | null {
    const row = symbol
      ? this.db.prepare('SELECT payload_json FROM app_state WHERE key=?').get(`fundflow_opposite_premium_sniper:${symbol}:${sessionDate}`) as { payload_json?: string } | undefined
      : this.db.prepare("SELECT payload_json FROM app_state WHERE (key=? OR key LIKE ?) ORDER BY CASE WHEN json_extract(payload_json,'$.symbol')='NIFTY50' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1").get(`fundflow_opposite_premium_sniper:${sessionDate}`, `fundflow_opposite_premium_sniper:%:${sessionDate}`) as { payload_json?: string } | undefined;
    return row?.payload_json ? JSON.parse(row.payload_json) as JsonRecord : null;
  }

  saveFundFlowOpportunityLedger(sessionDate: string, payload: JsonRecord, lease: WorkerLeaseToken): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO app_state(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(`fundflow_phase3_opportunities:${sessionDate}`, JSON.stringify(payload), new Date().toISOString());
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  loadFundFlowOpportunityLedger(sessionDate: string): JsonRecord | null {
    const row = this.db.prepare('SELECT payload_json FROM app_state WHERE key=?').get(`fundflow_phase3_opportunities:${sessionDate}`) as { payload_json?: string } | undefined;
    if (!row?.payload_json) return null;
    try { return JSON.parse(row.payload_json) as JsonRecord; } catch { return null; }
  }

  saveBrokerSessionState(state: BrokerSessionState): void {
    this.db.prepare('INSERT INTO app_state(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run('broker_session:upstox', JSON.stringify(state), state.checkedAt);
  }

  loadBrokerSessionState(): BrokerSessionState | null {
    const row = this.db.prepare('SELECT payload_json FROM app_state WHERE key=?').get('broker_session:upstox') as { payload_json?: string } | undefined;
    if (!row?.payload_json) return null;
    try { return JSON.parse(row.payload_json) as BrokerSessionState; } catch { return null; }
  }

  latestFundFlowPreparation(sessionDate?: string, symbol?: string): JsonRecord | null {
    const row = sessionDate && symbol
      ? this.db.prepare('SELECT key,payload_json,updated_at FROM app_state WHERE key=?').get(`fundflow_opposite_premium_sniper:${symbol}:${sessionDate}`) as { key?: string; payload_json?: string; updated_at?: string } | undefined
      : sessionDate
      ? this.db.prepare("SELECT key,payload_json,updated_at FROM app_state WHERE (key=? OR key LIKE ?) ORDER BY CASE WHEN json_extract(payload_json,'$.symbol')='NIFTY50' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1").get(`fundflow_opposite_premium_sniper:${sessionDate}`, `fundflow_opposite_premium_sniper:%:${sessionDate}`) as { key?: string; payload_json?: string; updated_at?: string } | undefined
      : this.db.prepare("SELECT key,payload_json,updated_at FROM app_state WHERE key LIKE 'fundflow_opposite_premium_sniper:%' ORDER BY updated_at DESC LIMIT 1").get() as { key?: string; payload_json?: string; updated_at?: string } | undefined;
    if (!row?.payload_json) return null;
    try { return { key: row.key, updatedAt: row.updated_at, payload: JSON.parse(row.payload_json) }; } catch { return null; }
  }

  saveFundFlowResearchRun(runId: string, payload: JsonRecord, lease: WorkerLeaseToken): void {
    this.db.prepare('BEGIN IMMEDIATE').run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare('INSERT INTO app_state(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at').run(`fundflow_research_run:${runId}`, JSON.stringify(payload), new Date().toISOString());
      this.db.prepare('COMMIT').run();
    } catch (error) { this.db.prepare('ROLLBACK').run(); throw error; }
  }

  fundFlowResearchRuns(limit = 20): JsonRecord[] {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db.prepare("SELECT key,payload_json,updated_at FROM app_state WHERE key LIKE 'fundflow_research_run:%' ORDER BY updated_at DESC LIMIT ?").all(bounded) as Array<{ key: string; payload_json: string; updated_at: string }>;
    return rows.map((row) => ({ key: row.key, updatedAt: row.updated_at, ...(JSON.parse(row.payload_json) as JsonRecord) }));
  }

  fundFlowResearchRun(runId: string): JsonRecord | null {
    const row = this.db.prepare('SELECT payload_json FROM app_state WHERE key=?').get(`fundflow_research_run:${runId}`) as { payload_json?: string } | undefined;
    if (!row?.payload_json) return null;
    try { return JSON.parse(row.payload_json) as JsonRecord; } catch { return null; }
  }

  recoveryDates(through: string): string[] {
    return this.db.prepare("SELECT DISTINCT session_date FROM monitored_contract_pairs WHERE role='monitored' AND session_date<=? ORDER BY session_date DESC").all(through).map(row => String(row.session_date));
  }

  monitoredContractPairs(sessionDate: string): Array<{ symbol: string; sessionDate: string; expiry: string; strike: number; ceKey: string; peKey: string; underlyingKey: string; role: string; metadata: JsonRecord }> {
    return (this.db.prepare("SELECT symbol,session_date AS sessionDate,expiry,strike,ce_key AS ceKey,pe_key AS peKey,underlying_key AS underlyingKey,role,metadata_json AS raw FROM monitored_contract_pairs WHERE session_date=? ORDER BY CASE WHEN json_extract(metadata_json,'$.ce.role')='monitored' THEN 0 ELSE 1 END, CASE WHEN symbol='NIFTY50' THEN 0 ELSE 1 END, updated_at DESC").all(sessionDate) as Array<JsonRecord & { raw: string }>).map(({raw,...row})=>({...row,metadata:JSON.parse(raw) as JsonRecord})) as Array<{ symbol: string; sessionDate: string; expiry: string; strike: number; ceKey: string; peKey: string; underlyingKey: string; role: string; metadata: JsonRecord }>;
  }

  monitoringSessionStatsForSavedPair(sessionDate: string, expectedBars = 75): JsonRecord {
    const pair = this.monitoredContractPairs(sessionDate).find((item) => item.role === 'monitored');
    return this.monitoringSessionStats(sessionDate, expectedBars, pair ? { ceKey: pair.ceKey, peKey: pair.peKey, spotKey: pair.underlyingKey } : undefined);
  }

  /** A read-only projection used by the Automation Center. Every count and gap
   * comes from the persisted monitoring_candles rows for the authoritative pair. */
  monitoringDataHealth(sessionDate: string, expectedBars: number, nowSeconds = Math.floor(Date.now() / 1000)): JsonRecord {
    const pair = this.monitoredContractPairs(sessionDate).find((item) => item.role === 'monitored');
    const boundedExpected = Math.max(0, Math.min(75, Math.floor(expectedBars)));
    const start = Date.parse(`${sessionDate}T09:15:00+05:30`) / 1000;
    const slots = Array.from({ length: boundedExpected }, (_, index) => start + index * 300);
    const instrument = (key: string | undefined, optionType: string) => {
      if (!pair || !key) return { instrumentKey: null, optionType, collected: null, missing: null, completenessPercentage: null, status: 'unavailable' };
      const rows = this.db.prepare("SELECT DISTINCT candle_time FROM monitoring_candles WHERE session_date=? AND instrument_key=? AND option_type=? AND timeframe='5m' AND candle_time>=? AND candle_time<? ORDER BY candle_time").all(sessionDate, key, optionType, start, start + 75 * 300) as Array<{ candle_time: number }>;
      const collectedTimes = new Set(rows.map((row) => Number(row.candle_time)));
      const missing = slots.filter((time) => !collectedTimes.has(time));
      const collected = slots.filter((time) => collectedTimes.has(time)).length;
      return {
        instrumentKey: key,
        optionType,
        collected,
        missing,
        completenessPercentage: boundedExpected === 0 ? null : Number(((collected / boundedExpected) * 100).toFixed(2)),
        status: missing.length === 0 && boundedExpected > 0 ? 'complete' : 'incomplete',
      };
    };
    const spot = instrument(pair?.underlyingKey, 'SPOT');
    const ce = instrument(pair?.ceKey, 'CE');
    const pe = instrument(pair?.peKey, 'PE');
    const completeSets = [spot, ce, pe].every((item) => typeof item.collected === 'number');
    const synchronized = completeSets ? slots.filter((time) => [spot, ce, pe].every((item) => Array.isArray(item.missing) && !(item.missing as number[]).includes(time))).length : null;
    const lastCandle = this.db.prepare('SELECT MAX(candle_time) AS time FROM monitoring_candles WHERE session_date=?').get(sessionDate) as { time?: number | null } | undefined;
    const recovery = this.db.prepare("SELECT job_key,status,scheduled_at,updated_at,payload_json FROM automation_jobs WHERE job_type='candle_recovery' ORDER BY updated_at DESC LIMIT 1").get() as { job_key?: string; status?: string; scheduled_at?: string; updated_at?: string; payload_json?: string } | undefined;
    const recoveryPayload = recovery?.payload_json ? JSON.parse(recovery.payload_json) as JsonRecord : {};
    const errors = this.latestMonitoringEvents(100, sessionDate).filter((event) => ['RECOVERY_ERROR', 'AUTHENTICATION_FAILURE', 'CONNECTION_FAILURE', 'DATA_QUALITY_BLOCK'].includes(String(event.category))).slice(0, 8);
    if (recoveryPayload && Array.isArray(recoveryPayload.errors)) {
      for (const error of recoveryPayload.errors as unknown[]) errors.unshift({ category: 'RECOVERY_ERROR', payload: { message: String(error) }, eventTime: recovery?.updated_at ?? null });
    }
    const preparation = this.latestFundFlowPreparation(sessionDate) ?? this.latestMonitoringEvents(100, sessionDate).find((event) => event.strategyId === 'snipper_daily_forecast' && event.category === 'SNIPPER_FORECAST') ?? null;
    const heartbeat = this.db.prepare("SELECT status,heartbeat_at,payload_json FROM worker_health WHERE worker_id='niftydesk-algo-worker'").get() as { status?: string; heartbeat_at?: string; payload_json?: string } | undefined;
    const heartbeatAt = heartbeat?.heartbeat_at ? Date.parse(heartbeat.heartbeat_at) : NaN;
    const brokerSession = this.loadBrokerSessionState();
    return {
      sessionDate,
      expectedCompletedCandles: boundedExpected,
      collected: { spot: spot.collected, ce: ce.collected, pe: pe.collected },
      instruments: { spot, ce, pe },
      synchronizedCandles: synchronized,
      synchronizationPercentage: synchronized == null || boundedExpected === 0 ? null : Number(((synchronized / boundedExpected) * 100).toFixed(2)),
      completenessPercentage: { spot: spot.completenessPercentage, ce: ce.completenessPercentage, pe: pe.completenessPercentage },
      lastSuccessfulCollection: lastCandle?.time == null ? null : new Date((Number(lastCandle.time) + 300) * 1000).toISOString(),
      lastSuccessfulRecovery: recovery?.status === 'COMPLETED' || recovery?.status === 'PARTIALLY_RECOVERED' || recovery?.status === 'NO_GAPS_FOUND' ? recovery.updated_at ?? null : null,
      monitoredInstruments: pair ? { symbol: pair.symbol, expiry: pair.expiry, strike: pair.strike, spot: { key: pair.underlyingKey, metadata: pair.metadata.underlying ?? null }, ce: { key: pair.ceKey, metadata: pair.metadata.ce ?? null }, pe: { key: pair.peKey, metadata: pair.metadata.pe ?? null } } : null,
      workerHeartbeat: heartbeat ? { status: heartbeat.status ?? 'unknown', at: heartbeat.heartbeat_at ?? null, ageSeconds: Number.isFinite(heartbeatAt) ? Math.max(0, Math.floor(Date.now() / 1000 - heartbeatAt / 1000)) : null, payload: heartbeat.payload_json ? JSON.parse(heartbeat.payload_json) : null } : null,
      recovery: recovery ? { jobId: recovery.job_key, status: recovery.status, scheduledAt: recovery.scheduled_at, updatedAt: recovery.updated_at, ...recoveryPayload } : null,
      recentRecoveryErrors: errors,
      latestSnipperPreparation: preparation,
      brokerStatus: brokerSession?.status ?? (heartbeat?.payload_json ? (JSON.parse(heartbeat.payload_json) as JsonRecord).broker ?? 'unknown' : 'unknown'),
      brokerSession,
      generatedAt: new Date(nowSeconds * 1000).toISOString(),
    };
  }

  monitoringStrategyCounters(sessionDate: string, strategyId: string): JsonRecord {
    const rows = this.db.prepare("SELECT category,COUNT(*) AS count FROM monitoring_events WHERE strategy_id=? AND date(event_time,'unixepoch','+5 hours','+30 minutes')=? GROUP BY category").all(strategyId, sessionDate) as Array<{ category: string; count: number }>;
    const counts = Object.fromEntries(rows.map((row) => [row.category, Number(row.count)]));
    const outcomes = this.db.prepare("SELECT o.status,COUNT(*) AS count FROM monitoring_outcomes o JOIN monitoring_events e ON e.event_id=o.event_id WHERE e.strategy_id=? AND date(e.event_time,'unixepoch','+5 hours','+30 minutes')=? GROUP BY o.status").all(strategyId, sessionDate) as Array<{ status: string; count: number }>;
    const outcomeCounts = Object.fromEntries(outcomes.map((row) => [row.status, Number(row.count)]));
    return {
      candidates: Number(counts.REJECTED ?? 0) + Number(counts.CANDIDATE_REJECTED ?? 0) + Number(counts.CONFIRMED ?? 0) + Number(counts.PROVISIONAL ?? 0) + Number(counts.INVALIDATED ?? 0),
      confirmed: Number(counts.CONFIRMED ?? 0),
      rejected: Number(counts.REJECTED ?? 0) + Number(counts.CANDIDATE_REJECTED ?? 0),
      invalidated: Number(counts.INVALIDATED ?? 0),
      completedOutcomes: Object.entries(outcomeCounts).filter(([status]) => !['UNRESOLVED', 'PENDING'].includes(status)).reduce((sum, [, count]) => sum + count, 0),
      unresolvedOutcomes: Number(outcomeCounts.UNRESOLVED ?? 0) + Number(outcomeCounts.PENDING ?? 0),
      eventCategories: counts,
    };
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

  latestMonitoringEvents(limit = 10, sessionDate?: string): JsonRecord[] {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = (sessionDate
      ? this.db.prepare("SELECT event_id,strategy_id,strategy_version,category,event_time,detected_at,data_source,payload_json FROM monitoring_events WHERE date(event_time,'unixepoch','+5 hours','+30 minutes')=? ORDER BY event_time DESC LIMIT ?").all(sessionDate, bounded)
      : this.db.prepare('SELECT event_id,strategy_id,strategy_version,category,event_time,detected_at,data_source,payload_json FROM monitoring_events ORDER BY event_time DESC LIMIT ?').all(bounded)) as Array<{ event_id: string; strategy_id: string; strategy_version: string; category: string; event_time: number; detected_at: number; data_source: string; payload_json: string }>;
    return rows.map((row) => ({ eventId: row.event_id, strategyId: row.strategy_id, version: row.strategy_version, category: row.category, eventTime: row.event_time, detectedAt: row.detected_at, source: row.data_source, payload: JSON.parse(row.payload_json) as JsonRecord }));
  }

  monitoringStatus(): JsonRecord {
    const row = this.db.prepare("SELECT job_type,status,scheduled_at,updated_at FROM automation_jobs ORDER BY updated_at DESC LIMIT 1").get() as JsonRecord | undefined;
    const worker = this.db.prepare("SELECT status,heartbeat_at,payload_json FROM worker_health WHERE worker_id='niftydesk-algo-worker'").get() as { status?: string; heartbeat_at?: string; payload_json?: string } | undefined;
    const settings = this.getMonitoringSettings({ enabled: false });
    return { ...settings, scheduler: worker?.status === 'RUNNING' ? 'RUNNING' : 'STOPPED', workerHeartbeatAt: worker?.heartbeat_at ?? null, workerHealth: worker?.payload_json ? JSON.parse(worker.payload_json) : null, lastJob: row ?? null, workerFenced: true, storage: 'sqlite' };
  }

  latestAutomationJob(jobType: string): JsonRecord | null {
    const row = this.db.prepare('SELECT job_key,job_type,scheduled_at,status,attempts,payload_json,updated_at,claim_until FROM automation_jobs WHERE job_type=? ORDER BY updated_at DESC LIMIT 1').get(jobType) as { job_key?: string; job_type?: string; scheduled_at?: string; status?: string; attempts?: number; payload_json?: string; updated_at?: string; claim_until?: string | null } | undefined;
    return row ? { jobKey: row.job_key, jobType: row.job_type, scheduledAt: row.scheduled_at, status: row.status, attempts: row.attempts, payload: row.payload_json ? JSON.parse(row.payload_json) : {}, updatedAt: row.updated_at, claimUntil: row.claim_until ?? null } : null;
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

  /** Graceful shutdown releases only the leases this instance still owns so a
   * restarted worker can fence immediately instead of waiting for TTL expiry. */
  close(): void {
    for (const [workerId, token] of this.leases) {
      try {
        this.db.prepare('DELETE FROM worker_leases WHERE worker_id=? AND owner_id=? AND epoch=?').run(workerId, token.ownerId, token.epoch);
      } catch {
        // A superseded or already released lease leaves the row untouched.
      }
    }
    this.leases.clear();
    this.db.close();
  }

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
