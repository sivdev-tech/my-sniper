import { assertLiveTradingDisabled, isAppAuthenticated, isAppConfigured, isLoopbackRequest } from './serverSafety';
import type { Express, Request, Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runStrategyAnalysis } from './src/engine/strategies';
import { runBacktest } from './src/engine/backtester';
import { closedHlcBars, detectHlcSignals, replayHlcSetups } from './src/engine/hlcReplay';
import { getIstDateKey, getIstMinutesFromOpen, formatIstDateTime } from './src/engine/indicators';
import { deriveSnipperRecord, isSnipperTradingDate, type SnipperRecord } from './src/engine/snipper';
import { detectCandlePatterns } from './src/engine/options';
import { analyzeSniperPair, DEFAULT_SNIPER_STRATEGY_SETTINGS, type SniperEngineResult, type SniperPairSignal, type SniperStrategyMode } from './src/engine/sniperPair';
import { manageSniperPositions, DEFAULT_POSITION_MANAGEMENT_CONFIG, type ProfitProtectionPolicy, type ReversalPolicy, type SniperManagerState } from './src/engine/sniperPositionManager';
import { LocalTradingStore, type WorkerLeaseToken } from './src/engine/localStore';
import { classifyMarketDataSource, isBrokerPaperDataEligible } from './src/engine/marketData';
import { evaluateCentralRisk, type CentralRiskConfig } from './src/engine/riskEngine';
import { DEFAULT_MONITORING_SETTINGS, buildDailyObservationReport, currentMonitoringSettings, istParts, nextDueMonitoringJob, nextMonitoringJob, observationReportExports, monitoringEventId, sendTelegramMessage, type MonitoringSettings } from './src/engine/dailyMonitoring';
import {
  DEFAULT_ALGO_CONFIG,
  ALL_ALGO_STRATEGY_IDS,
  ALL_CANDLE_PATTERN_TAGS,
  ALGO_STRATEGY_CATALOG,
  type AlgoCandidateSignal,
  type AlgoConfig,
  type AlgoLogEvent,
  type AlgoMode,
  type AlgoPosition,
  type AlgoStatusResponse,
  type AlgoStrategyId,
  type AlgoSummary,
  type PatternEvalRow,
  type StrategyEvalRow,
} from './src/types/algo';
import {
  DEFAULT_STRATEGY_PARAMS,
  type Candle,
  type StrategyId,
  type StrategyParameters,
  type SymbolId,
} from './src/types/trading';

export interface AlgoSymbolMeta {
  id: SymbolId;
  displayName: string;
  upstoxInstrumentKey: string;
  lotSize: number;
  tickSize: number;
  basePrice: number;
}

interface PersistedAlgoState {
  config: AlgoConfig;
  positions: AlgoPosition[];
  logs: AlgoLogEvent[];
  processedSignalIds: string[];
  riskHaltedDate: string | null;
  profitLockedDate: string | null;
  lastScanAt: number | null;
  lastScanNote: string;
  sniperManagerStates: Record<string, SniperManagerState>;
}

export interface ResolvedAlgoOption {
  strike: number; tradingSymbol: string; instrumentKey?: string; lotSize: number; tickSize: number;
  askPrice: number; ltp: number; priceSource: 'upstox_live' | 'spot_delta_sim'; quoteFresh: boolean; quoteTime: number; expiry?: string;
}

export interface AlgoEngineDeps {
  symbols: Record<SymbolId, AlgoSymbolMeta>;
  dataDirectory: string;
  getCandles: (symbol: SymbolId, interval: '5m' | '15m') => Promise<{ candles: Candle[]; source: string }>;
  getRangeCandles: (symbol: SymbolId, interval: '5m' | '15m', range: '1mo') => Promise<{ candles: Candle[]; source: string }>;
  getContractCandles: (instrumentKey: string, interval: '5m' | '15m') => Promise<{ candles: Candle[]; source: string }>;
  getOptionQuote: (instrumentKey: string) => Promise<{ price: number; source: string; time: number; fresh: boolean }>;
  getSnipperRecords: () => SnipperRecord[];
  runSnipperForecast?: () => Promise<{ status: 'READY' | 'PARTIAL' | 'BLOCKED'; targetDate: string | null; records: Array<{ symbol: string; date: string; inputDate: string; expiry?: string; close?: number; fundFlow: number; ceStrike: number; peStrike: number; ce: number; pe: number; sniper: number }>; errors: string[] }>;
  getPairAutoArmedSymbol: () => SymbolId | null;
  stopPairAuto: () => void;
  /** Deterministic test seam. Production leaves this unset and uses the system clock. */
  now?: () => number;
  /** Deterministic mock-broker seam. Production leaves this unset and uses the authorized Upstox adapter. */
  resolveOptionQuote?: (symbol: SymbolId, spot: number, optionType: 'CE' | 'PE', sessionDate: string) => Promise<ResolvedAlgoOption>;
  sendTelegram?: (message: string) => Promise<{ ok: boolean; status: number; retryAfterSeconds?: number; error?: string }>;
}

const VALID_SYMBOLS: SymbolId[] = ['NIFTY50', 'SENSEX', 'BANKNIFTY'];
const ATM_OPTION_DELTA = 0.52;
const MAX_LOGS = 250;
const MAX_POSITIONS = 200;
const MAX_PROCESSED_IDS = 500;

export function isPaperAutoExecutionEligible(mode: AlgoMode, armed: boolean, marketOpen: boolean) {
  return mode === 'paper' && armed && marketOpen;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};
const accessToken = () => process.env.UPSTOX_ACCESS_TOKEN?.trim() || '';

function strikeStepFor(symbol: SymbolId): number {
  return symbol === 'BANKNIFTY' || symbol === 'SENSEX' ? 100 : 50;
}

function estimateOptionPremium(spot: number, symbol: SymbolId): number {
  const pct = symbol === 'BANKNIFTY' ? 0.0046 : symbol === 'SENSEX' ? 0.0048 : 0.0042;
  return Math.max(15, round2(spot * pct));
}

function formatIstNowLabel(): string {
  const nowSec = Math.floor(Date.now() / 1000);
  return `${formatIstDateTime(nowSec)} IST`;
}

function isRegularMarketWindow(nowSec = Date.now() / 1000): { open: boolean; date: string; minutes: number } {
  const date = getIstDateKey(nowSec);
  const minutes = getIstMinutesFromOpen(nowSec);
  const open = isSnipperTradingDate(date) && minutes >= 0 && minutes < 375;
  return { open, date, minutes };
}

async function fetchUpstoxJson<T>(url: string, token: string, timeoutMs = 5500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { status?: string; data?: T };
    return json.status === 'success' && json.data !== undefined ? json.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface UpstoxContractRow {
  expiry: string;
  instrument_key: string;
  instrument_type: string;
  strike_price: number;
  lot_size: number;
  tick_size: number;
  trading_symbol: string;
}

interface UpstoxQuoteRow {
  instrument_token?: string;
  last_price?: number;
  timestamp?: string;
  depth?: { sell?: Array<{ price?: number }> };
}

async function resolveOptionQuote(
  token: string,
  symbol: SymbolId,
  meta: AlgoSymbolMeta,
  spot: number,
  optionType: 'CE' | 'PE',
  sessionDate: string
): Promise<{
  strike: number;
  tradingSymbol: string;
  instrumentKey?: string;
  lotSize: number;
  tickSize: number;
  askPrice: number;
  ltp: number;
  priceSource: 'upstox_live' | 'spot_delta_sim';
  quoteFresh: boolean;
  quoteTime: number;
  expiry?: string;
}> {
  const step = strikeStepFor(symbol);
  const atmStrike = Math.round(spot / step) * step;
  const fallback = {
    strike: atmStrike,
    tradingSymbol: `${symbol} ${atmStrike} ${optionType} (SIM)`,
    lotSize: meta.lotSize,
    tickSize: meta.tickSize,
    askPrice: estimateOptionPremium(spot, symbol),
    ltp: estimateOptionPremium(spot, symbol),
    priceSource: 'spot_delta_sim' as const,
    quoteFresh: false,
    quoteTime: 0,
  };

  if (!token) return fallback;

  const contracts = await fetchUpstoxJson<UpstoxContractRow[]>(
    `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(meta.upstoxInstrumentKey)}`,
    token
  );
  if (!contracts || contracts.length === 0) return fallback;

  const segment = symbol === 'SENSEX' ? 'BSE_FO|' : 'NSE_FO|';
  const eligible = contracts.filter(
    (c) =>
      c.instrument_key?.startsWith(segment) &&
      /^\d{4}-\d{2}-\d{2}$/.test(c.expiry) &&
      c.expiry >= sessionDate &&
      c.instrument_type === optionType
  );
  if (eligible.length === 0) return fallback;

  const nearestExpiry = eligible.map((c) => c.expiry).sort()[0];
  const atExpiry = eligible.filter((c) => c.expiry === nearestExpiry);
  const best = atExpiry.reduce((prev, cur) =>
    Math.abs(cur.strike_price - atmStrike) < Math.abs(prev.strike_price - atmStrike) ? cur : prev
  );

  const quotes = await fetchUpstoxJson<Record<string, UpstoxQuoteRow>>(
    `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(best.instrument_key)}`,
    token
  );
  const quote = quotes ? Object.values(quotes).find((q) => q.instrument_token === best.instrument_key) : undefined;
  const ltp = Number(quote?.last_price ?? 0);
  const ask = Number(quote?.depth?.sell?.[0]?.price ?? ltp);
  const ageMs = quote?.timestamp ? Date.now() - Date.parse(quote.timestamp) : Infinity;
  const quoteFresh = Number.isFinite(ltp) && ltp > 0 && ageMs >= -5000 && ageMs <= 20000;

  if (ltp <= 0) return { ...fallback, strike: best.strike_price, tradingSymbol: best.trading_symbol, instrumentKey: best.instrument_key, lotSize: best.lot_size || meta.lotSize, expiry: best.expiry };

  return {
    strike: best.strike_price,
    tradingSymbol: best.trading_symbol,
    instrumentKey: best.instrument_key,
    lotSize: best.lot_size || meta.lotSize,
    tickSize: best.tick_size ? best.tick_size / 100 : meta.tickSize,
    askPrice: round2(ask > 0 ? ask : ltp),
    ltp: round2(ltp),
    priceSource: 'upstox_live',
    quoteFresh,
    quoteTime: quote?.timestamp ? Math.floor(Date.parse(quote.timestamp) / 1000) : 0,
    expiry: best.expiry,
  };
}

function buildStrategyParams(cfg: AlgoConfig): StrategyParameters {
  return {
    ...DEFAULT_STRATEGY_PARAMS,
    ...cfg.strategyParams,
    breakevenAtOneR: cfg.breakevenAtOneR,
    brokeragePerTrade: cfg.brokeragePerTrade,
    slippagePoints: cfg.slippagePoints,
    lots: cfg.lots,
  };
}

function strategyConfigFingerprint(config: AlgoConfig, strategyId: AlgoStrategyId): string {
  const stable = JSON.stringify({ strategyId, version: ALGO_STRATEGY_CATALOG[strategyId].version, mode: config.mode, strategies: config.strategies,
    timeframe: config.timeframe, lots: config.lots, paperCapital: config.paperCapital, maxTradesPerDay: config.maxTradesPerDay,
    maxDailyLossRs: config.maxDailyLossRs, dailyProfitLockRs: config.dailyProfitLockRs, maxRiskPerTradeRs: config.maxRiskPerTradeRs,
    maxOpenRiskRs: config.maxOpenRiskRs, maxConcurrentPositions: config.maxConcurrentPositions, maxConsecutiveLosses: config.maxConsecutiveLosses,
    cooldownBarsAfterSl: config.cooldownBarsAfterSl, brokeragePerTrade: config.brokeragePerTrade, slippagePoints: config.slippagePoints,
    strategyParams: config.strategyParams });
  return createHash('sha256').update(stable).digest('hex');
}

function defaultState(): PersistedAlgoState {
  return {
    config: { ...DEFAULT_ALGO_CONFIG },
    positions: [],
    logs: [
      {
        id: randomUUID(),
        time: Math.floor(Date.now() / 1000),
        level: 'info',
        message: 'Algo engine initialized in Paper Mode (safe dry-run). Run a scan or deploy a strategy from Backtest.',
      },
    ],
    processedSignalIds: [],
    riskHaltedDate: null,
    profitLockedDate: null,
    lastScanAt: null,
    lastScanNote: 'Ready to scan strategies.',
    sniperManagerStates: {},
  };
}

export function mountAlgoEngine(app: Express, deps: AlgoEngineDeps) {
  const stateFilePath = path.join(deps.dataDirectory, 'algo-state.json');
  const localStore = process.env.VERCEL ? null : new LocalTradingStore(deps.dataDirectory);
  const nowSeconds = () => Math.floor(deps.now?.() ?? Date.now() / 1000);
  const marketWindow = () => isRegularMarketWindow(nowSeconds());
  const workerStartedAt = nowSeconds();
  const resolveOption = (symbol: SymbolId, meta: AlgoSymbolMeta, spot: number, optionType: 'CE' | 'PE', sessionDate: string) =>
    deps.resolveOptionQuote ? deps.resolveOptionQuote(symbol, spot, optionType, sessionDate) : resolveOptionQuote(accessToken(), symbol, meta, spot, optionType, sessionDate);

  function loadState(): PersistedAlgoState {
    const dbSnapshot = localStore?.loadAppState();
    if (!dbSnapshot && !existsSync(stateFilePath)) return defaultState();
    try {
      const parsed = JSON.parse(dbSnapshot ?? readFileSync(stateFilePath, 'utf8')) as Partial<PersistedAlgoState>;
      const mergedConfig: AlgoConfig = {
        ...DEFAULT_ALGO_CONFIG,
        ...(parsed.config ?? {}),
        strategyParams: {
          ...DEFAULT_ALGO_CONFIG.strategyParams,
          ...(parsed.config?.strategyParams ?? {}),
        },
      };
      // Always require explicit re-arming of LIVE mode after a server restart.
      if (mergedConfig.mode === 'live' && mergedConfig.armed) {
        mergedConfig.armed = false;
      }
      return {
        config: {
          ...mergedConfig,
          symbols: mergedConfig.symbols.filter((s) => VALID_SYMBOLS.includes(s)).length > 0
            ? mergedConfig.symbols.filter((s) => VALID_SYMBOLS.includes(s))
            : ['NIFTY50', 'BANKNIFTY'],
          enabledPatterns: Array.isArray(parsed.config?.enabledPatterns)
            ? parsed.config!.enabledPatterns
            : [...ALL_CANDLE_PATTERN_TAGS],
        },
        positions: Array.isArray(parsed.positions) ? parsed.positions.slice(0, MAX_POSITIONS) : [],
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, MAX_LOGS) : defaultState().logs,
        processedSignalIds: Array.isArray(parsed.processedSignalIds)
          ? parsed.processedSignalIds.slice(-MAX_PROCESSED_IDS)
          : [],
        riskHaltedDate: typeof parsed.riskHaltedDate === 'string' ? parsed.riskHaltedDate : null,
        sniperManagerStates: parsed.sniperManagerStates && typeof parsed.sniperManagerStates === 'object' ? parsed.sniperManagerStates : {},
        profitLockedDate: typeof parsed.profitLockedDate === 'string' ? parsed.profitLockedDate : null,
        lastScanAt: typeof parsed.lastScanAt === 'number' ? parsed.lastScanAt : null,
        lastScanNote: typeof parsed.lastScanNote === 'string' ? parsed.lastScanNote : 'Ready to scan.',
      };
    } catch {
      return defaultState();
    }
  }

  let state = loadState();
  let workerLeaseToken: WorkerLeaseToken | null = localStore?.acquireFencedWorkerLease('niftydesk-algo-worker') ?? null;
  let workerLeaseOwned = Boolean(workerLeaseToken);
  if (localStore && !localStore.loadAppState() && workerLeaseToken) localStore.saveAlgoSnapshot(state as unknown as Record<string, unknown>, workerLeaseToken);
  if (localStore && workerLeaseToken) localStore.setWorkerHealth('niftydesk-algo-worker', process.pid, 'RUNNING', workerLeaseToken, { armed: state.config.armed, broker: accessToken() ? 'configured' : 'disconnected' });
  let scanning = false;
  let monitoringSettings: MonitoringSettings = currentMonitoringSettings(localStore?.getMonitoringSettings(DEFAULT_MONITORING_SETTINGS as unknown as Record<string, unknown>) as unknown as MonitoringSettings ?? DEFAULT_MONITORING_SETTINGS);
  let monitoringLastError: string | null = null;
  let monitoringLastJob: string | null = null;
  let monitoringBrokerStatus = accessToken() ? 'CONFIGURED_NOT_VERIFIED' : 'NOT_CONFIGURED';
  const generateMonitoringReport = (date: string) => {
    if (!localStore || !workerLeaseToken) throw new Error('Local worker storage is unavailable.');
    const events = localStore.monitoringEventsForDate(date);
    const marketDataStats = localStore.monitoringSessionStats(date, isSnipperTradingDate(date) ? 75 : 0);
    const report = buildDailyObservationReport({
      date,
      events,
      source: events.some((event) => event.source === 'LIVE_BROKER') ? 'LIVE_BROKER' : 'UNAVAILABLE',
      complete: marketDataStats.complete === true,
      missingCandles: Number(marketDataStats.missingSynchronizedBars ?? 0),
      safety: { mode: state.config.mode, armed: state.config.armed, killSwitch: state.config.killSwitch },
      outcomesByEvent: localStore.monitoringOutcomesForDate(date),
      marketDataStats,
      runtimeStats: localStore.monitoringRuntimeStats(date),
      generatedAt: new Date(nowSeconds() * 1000).toISOString(),
    });
    const exports = observationReportExports(report as unknown as Record<string, unknown>, events);
    localStore.saveMonitoringReport(date, report as unknown as Record<string, unknown>, exports.csv, exports.html, workerLeaseToken);
    const reportDirectory = path.join(deps.dataDirectory, 'reports', 'monitoring');
    mkdirSync(reportDirectory, { recursive: true, mode: 0o700 });
    for (const [extension, content] of Object.entries({ json: exports.json, csv: exports.csv, html: exports.html })) {
      const reportPath = path.join(reportDirectory, `${date}.${extension}`);
      const tempPath = `${reportPath}.${process.pid}.tmp`;
      writeFileSync(tempPath, `${content}\n`, { encoding: 'utf8', mode: 0o600 });
      renameSync(tempPath, reportPath);
    }
    return { report, events };
  };
  const updateMonitoringOutcomes = (date: string) => {
    if (!localStore || !workerLeaseToken) return;
    const events = localStore.monitoringEventsForDate(date).filter((event) => event.strategyId === 'sniper_dual_side' && event.category === 'CONFIRMED');
    for (const event of events) {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      const instrumentKey = String(payload.instrumentKey ?? '');
      const candleCloseTime = Number(payload.candleCloseTime ?? event.eventTime);
      const entry = Number(payload.triggerPrice);
      const stop = Number(payload.invalidationLevel);
      const target1 = Number(payload.target1Price);
      const target2 = Number(payload.targetPrice);
      const side = payload.bias === 'bearish' ? 'short' : 'long';
      if (!instrumentKey || ![candleCloseTime, entry, stop, target1, target2].every(Number.isFinite) || entry <= 0 || stop <= 0 || target1 <= 0 || target2 <= 0) continue;
      const bars = localStore.monitoringCandles(date, instrumentKey, candleCloseTime);
      if (bars.length === 0) continue;
      let mfe = 0; let mae = 0; let status = 'UNRESOLVED'; let outcomeAt: number | null = null; let observedBars = 0;
      for (const bar of bars) {
        observedBars++;
        const favourable = side === 'long' ? Number(bar.high) - entry : entry - Number(bar.low);
        const adverse = side === 'long' ? entry - Number(bar.low) : Number(bar.high) - entry;
        mfe = Math.max(mfe, favourable); mae = Math.max(mae, adverse);
        const hitStop = side === 'long' ? Number(bar.low) <= stop : Number(bar.high) >= stop;
        const hitTarget2 = side === 'long' ? Number(bar.high) >= target2 : Number(bar.low) <= target2;
        const hitTarget1 = side === 'long' ? Number(bar.high) >= target1 : Number(bar.low) <= target1;
        if (status === 'UNRESOLVED' && hitStop && (hitTarget1 || hitTarget2)) { status = 'AMBIGUOUS_INTRABAR'; outcomeAt = Number(bar.time); }
        else if (status === 'UNRESOLVED' && hitStop) { status = 'STOP_OBSERVED'; outcomeAt = Number(bar.time); }
        else if (status === 'UNRESOLVED' && hitTarget2) { status = 'TARGET_2_OBSERVED'; outcomeAt = Number(bar.time); }
        else if (status === 'UNRESOLVED' && hitTarget1) { status = 'TARGET_1_OBSERVED'; outcomeAt = Number(bar.time); }
        // Once the first outcome is observed, later candles are outside this
        // opportunity's measurement window and must not inflate MFE or MAE.
        if (status !== 'UNRESOLVED') break;
      }
      const outcome = { status, mfePoints: round2(mfe), maePoints: round2(mae), postSignalCandleCount: observedBars, outcomeAt, entryReference: entry, stopReference: stop, target1Reference: target1, target2Reference: target2, observationOnly: true };
      localStore.saveMonitoringOutcome(String(event.eventId), status, outcome, workerLeaseToken);
      if (outcomeAt && status !== 'UNRESOLVED') {
        const outcomeType = status === 'STOP_OBSERVED' ? 'STOP_LOSS_HIT' : status === 'AMBIGUOUS_INTRABAR' ? 'AMBIGUOUS_OUTCOME' : status;
        const outcomeId = monitoringEventId({ strategyId: 'sniper_dual_side', strategyVersion: String(event.version ?? '1.0.0'), contract: `${instrumentKey}:${event.eventId}`, candleTime: outcomeAt, kind: outcomeType });
        localStore.recordMonitoringEvent({ eventId: outcomeId, strategyId: 'sniper_dual_side', version: String(event.version ?? '1.0.0'), category: 'OUTCOME', eventTime: outcomeAt, detectedAt: nowSeconds(), source: String(event.source ?? 'UNAVAILABLE'), notify: false, payload: { type: outcomeType, signalEventId: event.eventId, optionType: payload.optionType, status, observationOnly: true } }, workerLeaseToken);
      }
    }
  };
  const runMonitoringTick = async () => {
    if (!localStore || !workerLeaseToken || !workerLeaseOwned || !monitoringSettings.enabled) return;
    const due = nextDueMonitoringJob(new Date(nowSeconds() * 1000), monitoringSettings, localStore.claimedMonitoringJobKeys(istParts(new Date(nowSeconds() * 1000)).date));
    if (!due || !localStore.claimMonitoringJob(due.key, due.job, `${due.date}T${due.time}:00+05:30`, workerLeaseToken)) return;
    try {
      let payload: Record<string, unknown> = { monitoringOnly: true, executionArmed: state.config.armed, killSwitch: state.config.killSwitch };
      if (due.job === 'health') {
        let broker = 'NOT_CONFIGURED';
        const token = accessToken();
        if (token) {
          try {
            const response = await fetch('https://api.upstox.com/v2/user/profile', { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
            broker = response.ok ? 'AUTHENTICATED' : response.status === 401 ? 'AUTH_INVALID' : `AUTH_HTTP_${response.status}`;
          } catch { broker = 'AUTH_UNAVAILABLE'; }
        }
        monitoringBrokerStatus = broker;
        payload = { ...payload, broker, workerEpoch: workerLeaseToken.epoch };
        if (broker !== 'AUTHENTICATED') {
          const eventId = createHash('sha256').update(`upstox-auth:${due.date}:${broker}`).digest('hex');
          localStore.recordMonitoringEvent({ eventId, strategyId: 'monitoring', version: '1.0.0', category: 'AUTHENTICATION_FAILURE', eventTime: nowSeconds(), detectedAt: nowSeconds(), source: 'UNAVAILABLE', payload: { brokerStatus: broker, message: 'Upstox read-only authentication did not validate; broker market observation is blocked.', monitoringOnly: true } }, workerLeaseToken);
        }
      }
      if (due.job === 'calendar') payload = { ...payload, tradingDate: due.date, exchangeCalendar: 'NSE_REGULAR_SESSION', tradingSession: 'verified-by-existing-calendar', symbols: state.config.symbols.filter((symbol) => Boolean(deps.symbols[symbol])) };
      if (due.job === 'prepare') {
        localStore.upsertMonitoringSession(due.date, 'PREPARED', { monitoringOnly: true, strategyIds: monitoringSettings.enabledStrategies }, workerLeaseToken);
        payload = { ...payload, enabledStrategies: monitoringSettings.enabledStrategies };
      }
      if (due.job === 'observe_start') {
        localStore.upsertMonitoringSession(due.date, 'OBSERVING', { monitoringOnly: true, strategyIds: monitoringSettings.enabledStrategies }, workerLeaseToken);
        payload = { ...payload, observationStarted: true };
      }
      if (due.job === 'first_candle_check') {
        await runScan(false, false, true);
        payload = { ...payload, scanNote: state.lastScanNote, observationOnly: true };
      }
      if (due.job === 'entry_alert_cutoff') payload = { ...payload, actionableEntryAlertsStopped: true };
      if (due.job === 'session_finalize') {
        localStore.upsertMonitoringSession(due.date, 'FINALIZED', { monitoringOnly: true, finalizedAt: new Date(nowSeconds() * 1000).toISOString() }, workerLeaseToken);
        payload = { ...payload, observationFinalized: true };
      }
      if (due.job === 'archive') {
        await runScan(false, false, true);
        updateMonitoringOutcomes(due.date);
        payload = { ...payload, archive: localStore.monitoringSessionStats(due.date, isSnipperTradingDate(due.date) ? 75 : 0), storage: 'sqlite+local-report-files' };
      }
      if (due.job === 'daily_report') {
        if (monitoringSettings.dailyReportsEnabled) {
          updateMonitoringOutcomes(due.date);
          generateMonitoringReport(due.date);
          const counts = localStore.monitoringCounts(due.date);
          const reportEventId = createHash('sha256').update(`daily-report:${due.date}`).digest('hex');
          localStore.recordMonitoringEvent({ eventId: reportEventId, strategyId: 'monitoring', version: '1.0.0', category: 'DAILY_REPORT', eventTime: nowSeconds(), detectedAt: nowSeconds(), source: 'SIMULATED', payload: { date: due.date, confirmed: counts.confirmed, provisional: counts.provisional, note: 'Observation report only; no orders or fills.' } }, workerLeaseToken);
          payload = { reportDate: due.date, counts };
        } else payload = { reportDate: due.date, skipped: true, reason: 'Daily reports are disabled in monitoring settings.' };
      }
      if (due.job === 'telegram_summary') {
        if (monitoringSettings.dailyReportsEnabled) {
          const counts = localStore.monitoringCounts(due.date);
          const eventId = createHash('sha256').update(`telegram-summary:${due.date}`).digest('hex');
          localStore.recordMonitoringEvent({ eventId, strategyId: 'monitoring', version: '1.0.0', category: 'DAILY_REPORT', eventTime: nowSeconds(), detectedAt: nowSeconds(), source: 'SIMULATED', payload: { date: due.date, confirmed: counts.confirmed, provisional: counts.provisional, note: 'Daily observation summary. No orders or fills.' } }, workerLeaseToken);
          payload = { date: due.date, confirmed: counts.confirmed, provisional: counts.provisional };
        } else payload = { date: due.date, skipped: true, reason: 'Daily reports are disabled in monitoring settings.' };
      }
      localStore.completeMonitoringJob(due.key, 'COMPLETED', payload, null, workerLeaseToken);
      monitoringLastJob = `${due.job} ${due.date}`;
      monitoringLastError = null;
    } catch (error) {
      monitoringLastError = error instanceof Error ? error.message : 'Monitoring job failed.';
      try { localStore.completeMonitoringJob(due.key, 'FAILED', {}, monitoringLastError, workerLeaseToken); } catch { /* fencing prevents stale owner writes */ }
    }
  };
  const runSnipperForecastTick = async () => {
    if (!localStore || !workerLeaseToken || !workerLeaseOwned || !deps.runSnipperForecast) return;
    const now = new Date(nowSeconds() * 1000);
    const local = istParts(now);
    // Forecast the next exchange session after every evening, including weekends
    // and holidays (for example Sunday evening prepares Monday). The market date
    // itself is selected by nextSnipperTradingDate in the data provider.
    if (local.time < '20:05') return;
    const jobKey = `${local.date}:snipper_forecast:20:05`;
    if (!localStore.claimMonitoringJob(jobKey, 'snipper_forecast', `${local.date}T20:05:00+05:30`, workerLeaseToken)) return;
    try {
      const result = await deps.runSnipperForecast();
      const payload = { ...result, source: result.records.length ? 'HISTORICAL_BROKER' : 'UNAVAILABLE', observationOnly: true, ordersCreated: 0, fillsCreated: 0 };
      const eventId = createHash('sha256').update(`snipper-forecast:${local.date}`).digest('hex');
      localStore.recordMonitoringEvent({ eventId, strategyId: 'snipper_daily_forecast', version: '1.0.0', category: 'SNIPPER_FORECAST', eventTime: nowSeconds(), detectedAt: nowSeconds(), source: String(payload.source), payload }, workerLeaseToken);
      localStore.completeMonitoringJob(jobKey, 'COMPLETED', payload, null, workerLeaseToken);
      monitoringLastJob = `snipper_forecast ${local.date}`;
      monitoringLastError = result.status === 'BLOCKED' ? result.errors.join(' · ') || 'Verified Snipper inputs were unavailable.' : null;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Snipper forecast job failed.';
      monitoringLastError = reason;
      try { localStore.completeMonitoringJob(jobKey, 'FAILED', {}, reason, workerLeaseToken); } catch { /* expired lease prevents a stale completion */ }
    }
  };

  let lastCandidates: AlgoCandidateSignal[] = [];
  let cachedAccount: {
    expiresAt: number;
    hasStaticIp: boolean | null;
    availableMargin: number | null;
    accountMask: string;
    userId: string;
    exchanges: string[];
    products: string[];
  } = { expiresAt: 0, hasStaticIp: null, availableMargin: null, accountMask: '', userId: '', exchanges: [], products: [] };

  function saveState() {
    if (process.env.VERCEL) return;
    if (localStore && !workerLeaseToken) throw new Error('Execution state write rejected: this process has no current fenced worker lease.');
    mkdirSync(deps.dataDirectory, { recursive: true });
    const tempPath = `${stateFilePath}.${process.pid}.tmp`;
    try {
      const payload: PersistedAlgoState = {
        ...state,
        positions: state.positions.slice(0, MAX_POSITIONS),
        logs: state.logs.slice(0, MAX_LOGS),
        processedSignalIds: state.processedSignalIds.slice(-MAX_PROCESSED_IDS),
        sniperManagerStates: state.sniperManagerStates,
      };
      if (localStore && workerLeaseToken) localStore.saveAlgoSnapshot(payload as unknown as Record<string, unknown>, workerLeaseToken);
      writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      renameSync(tempPath, stateFilePath);
    } catch (error) {
      if (existsSync(tempPath)) {
        try { unlinkSync(tempPath); } catch { /* ignore */ }
      }
      console.error('[Algo] State persistence failed; paper execution must remain blocked.', error instanceof Error ? error.message : 'unknown error');
    }
  }

  function addLog(
    level: AlgoLogEvent['level'],
    message: string,
    symbol?: SymbolId,
    strategyId?: AlgoStrategyId
  ) {
    state.logs.unshift({
      id: randomUUID(),
      time: Math.floor(Date.now() / 1000),
      level,
      symbol,
      strategyId,
      message,
    });
    if (state.logs.length > MAX_LOGS) state.logs.length = MAX_LOGS;
  }

  async function refreshAccountSnapshot(force = false) {
    const token = accessToken();
    if (!token) {
      return { hasStaticIp: null, availableMargin: null, accountMask: '', userId: '', exchanges: [], products: [] };
    }
    if (!force && cachedAccount.expiresAt > Date.now()) {
      return cachedAccount;
    }
    const [profile, ip, funds] = await Promise.all([
      fetchUpstoxJson<{ user_id?: string; exchanges?: string[]; products?: string[] }>(
        'https://api.upstox.com/v2/user/profile',
        token,
        4500
      ),
      fetchUpstoxJson<{ primary_ip?: string }>('https://api.upstox.com/v2/user/ip', token, 4500),
      fetchUpstoxJson<{ equity?: { available_margin?: number } }>(
        'https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC',
        token,
        4500
      ),
    ]);
    cachedAccount = {
      expiresAt: Date.now() + 25000,
      hasStaticIp: ip ? Boolean(ip.primary_ip) : null,
      availableMargin:
        typeof funds?.equity?.available_margin === 'number'
          ? round2(funds.equity.available_margin)
          : null,
      accountMask: profile?.user_id ? `•••${profile.user_id.slice(-3)}` : '',
      userId: profile?.user_id ?? '',
      exchanges: profile?.exchanges ?? [],
      products: profile?.products ?? [],
    };
    return cachedAccount;
  }

  function computeSummary(): AlgoSummary {
    const sessionDate = marketWindow().date;
    const todayPositions = state.positions.filter((p) => p.sessionDate === sessionDate);
    const closedToday = todayPositions.filter((p) => p.status === 'closed');
    const openToday = todayPositions.filter((p) => p.status === 'open');
    const allClosed = state.positions.filter((p) => p.status === 'closed');

    const realizedPnlRs = round2(closedToday.reduce((sum, p) => sum + p.netPnlRs, 0));
    const unrealizedPnlRs = round2(openToday.reduce((sum, p) => sum + p.netPnlRs, 0));
    const dailyPnlRs = round2(realizedPnlRs + unrealizedPnlRs);
    const winsToday = closedToday.filter((p) => p.netPnlRs > 0).length;
    const lossesToday = closedToday.filter((p) => p.netPnlRs < 0).length;
    const allWins = allClosed.filter((p) => p.netPnlRs > 0).length;
    const cumulativePnlRs = round2(allClosed.reduce((sum, p) => sum + p.netPnlRs, 0));

    const paperBalanceRs = round2(state.config.paperCapital + cumulativePnlRs + unrealizedPnlRs);

    return {
      sessionDate,
      tradesToday: todayPositions.length,
      openCount: openToday.length,
      winsToday,
      lossesToday,
      realizedPnlRs,
      unrealizedPnlRs,
      dailyPnlRs,
      riskHalted: state.riskHaltedDate === sessionDate,
      profitLocked: state.profitLockedDate === sessionDate,
      winRatePct: allClosed.length > 0 ? round2((allWins / allClosed.length) * 100) : 0,
      totalClosed: allClosed.length,
      cumulativePnlRs,
      paperBalanceRs,
    };
  }

  function checkCentralPaperRisk(input: { dataFresh: boolean; optionPremium: number; lotSize: number; requestedLots: number; symbol: SymbolId; excludeSignalId?: string }) {
    const summary = computeSummary();
    const today = summary.sessionDate;
    const includedPositions = state.positions.filter((position) => position.signalId !== input.excludeSignalId);
    const includedOpen = includedPositions.filter((position) => position.sessionDate === today && position.status === 'open');
    const closedToday = state.positions.filter((position) => position.sessionDate === today && position.status === 'closed').sort((a, b) => (b.exitTime ?? 0) - (a.exitTime ?? 0));
    let consecutiveLosses = 0;
    for (const position of closedToday) {
      if (position.netPnlRs >= 0) break;
      consecutiveLosses++;
    }
    const lastStop = closedToday.find((position) => position.exitReason === 'stop_loss');
    const currentOpenRiskRs = includedPositions.filter((position) => position.status === 'open').reduce((sum, position) => sum + position.currentOptionPrice * position.quantity, 0);
    const config: CentralRiskConfig = {
      availableCapitalRs: state.config.paperCapital,
      sizingMode: state.config.riskSizingMode,
      fixedLots: state.config.lots,
      riskPerTradePct: state.config.riskPerTradePct,
      maximumRiskPerTradeRs: state.config.maxRiskPerTradeRs,
      maximumDailyLossRs: state.config.maxDailyLossRs,
      dailyProfitLockRs: state.config.dailyProfitLockRs,
      maximumOpenRiskRs: state.config.maxOpenRiskRs,
      maximumTradesPerDay: state.config.maxTradesPerDay,
      maximumConcurrentPositions: state.config.maxConcurrentPositions,
      maximumConsecutiveLosses: state.config.maxConsecutiveLosses,
      cooldownSeconds: state.config.cooldownBarsAfterSl * (state.config.timeframe === '15m' ? 900 : 300),
      killSwitch: state.config.killSwitch,
    };
    const decision = evaluateCentralRisk(config, {
      dataFresh: input.dataFresh,
      dailyRealizedPnlRs: summary.realizedPnlRs,
      dailyUnrealizedPnlRs: summary.unrealizedPnlRs,
      tradesToday: summary.tradesToday,
      concurrentPositions: includedOpen.length,
      currentOpenRiskRs,
      consecutiveLosses,
      secondsSinceStopLoss: lastStop?.exitTime ? Math.floor(Date.now() / 1000) - lastStop.exitTime : Number.POSITIVE_INFINITY,
      optionPremium: input.optionPremium,
      lotSize: input.lotSize,
      requestedLots: input.requestedLots,
      estimatedEntryFeesPerLotRs: state.config.brokeragePerTrade / 2,
    });
    return decision;
  }

  function closePositionRecord(
    pos: AlgoPosition,
    exitSpot: number,
    exitReason: NonNullable<AlgoPosition['exitReason']>,
    optionPriceOverride?: number
  ) {
    const dir = pos.direction === 'long' ? 1 : -1;
    const spotPts = round2((exitSpot - pos.entrySpot) * dir);
    const estOptionExit =
      optionPriceOverride !== undefined
        ? round2(Math.max(0.05, optionPriceOverride))
        : round2(Math.max(0.05, pos.entryOptionPrice + spotPts * ATM_OPTION_DELTA));
    const optionPts = round2(estOptionExit - pos.entryOptionPrice);
    const grossPnlRs = round2(optionPts * pos.quantity);
    const netPnlRs = round2(grossPnlRs - pos.brokerageRs);
    const riskPts = Math.max(0.5, Math.abs(pos.entrySpot - pos.initialStopSpot));

    pos.status = 'closed';
    pos.exitTime = Math.floor(Date.now() / 1000);
    pos.exitSpot = round2(exitSpot);
    pos.currentSpot = round2(exitSpot);
    pos.exitOptionPrice = estOptionExit;
    pos.currentOptionPrice = estOptionExit;
    pos.exitReason = exitReason;
    pos.points = spotPts;
    pos.grossPnlRs = grossPnlRs;
    pos.netPnlRs = netPnlRs;
    pos.rMultiple = round2(spotPts / riskPts);

    const sign = netPnlRs >= 0 ? '+' : '';
    addLog(
      'trade',
      `${pos.mode.toUpperCase()} EXIT · ${pos.symbol} ${pos.optionType} (${pos.strategyName}) closed via ${exitReason.replaceAll('_', ' ')} at spot ${round2(exitSpot)} · Net ${sign}₹${netPnlRs.toFixed(2)}`,
      pos.symbol,
      pos.strategyId
    );
  }

  async function updateOpenPositionsWithSpot(symbol: SymbolId, latestSpot: number, marketMinutes: number, marketOpen: boolean, dataSource: string) {
    for (const pos of state.positions) {
      if (pos.status !== 'open' || pos.symbol !== symbol) continue;
      if (pos.priceBasis === 'option_premium') continue;
      if (dataSource !== 'upstox_live' || !pos.instrumentKey) {
        pos.dataSourceClassification = dataSource === 'unavailable' ? 'UNAVAILABLE' : 'STALE';
        continue;
      }
      const quote = await deps.getOptionQuote(pos.instrumentKey);
      if (!isBrokerPaperDataEligible(quote.source, quote.fresh) || quote.time < Math.floor(Date.now() / 1000) - 20) {
        pos.dataSourceClassification = 'STALE';
        continue;
      }
      const dir = pos.direction === 'long' ? 1 : -1;
      const spotPts = round2((latestSpot - pos.entrySpot) * dir);
      pos.currentSpot = round2(latestSpot);
      pos.currentOptionPrice = round2(Math.max(0.05, quote.price));
      pos.dataSourceClassification = 'LIVE_BROKER';
      pos.points = spotPts;
      pos.grossPnlRs = round2((pos.currentOptionPrice - pos.entryOptionPrice) * pos.quantity);
      pos.netPnlRs = round2(pos.grossPnlRs - pos.brokerageRs);
      const riskPts = Math.max(0.5, Math.abs(pos.entrySpot - pos.initialStopSpot));
      pos.rMultiple = round2(spotPts / riskPts);

      // Breakeven trailing stop at +1R
      if (
        state.config.breakevenAtOneR &&
        !pos.breakevenArmed &&
        spotPts >= riskPts
      ) {
        pos.stopSpot = pos.entrySpot;
        pos.breakevenArmed = true;
        addLog('info', `SL moved to breakeven (${round2(pos.entrySpot)}) on ${pos.symbol} ${pos.optionType} at +1R.`, symbol, pos.strategyId);
      }

      const slHit = (latestSpot - pos.stopSpot) * dir <= 0;
      const tpHit = (latestSpot - pos.targetSpot) * dir >= 0;
      if (slHit) {
        closePositionRecord(pos, pos.stopSpot, pos.breakevenArmed ? 'breakeven' : 'stop_loss', quote.price);
      } else if (tpHit) {
        closePositionRecord(pos, pos.targetSpot, 'target', quote.price);
      } else if (marketOpen && marketMinutes >= state.config.autoSquareOffMinutes) {
        closePositionRecord(pos, latestSpot, 'auto_squareoff', quote.price);
      }
    }
  }

  async function detectCandidatesForSymbol(
    symbol: SymbolId,
    candles: Candle[],
    source: string
  ): Promise<AlgoCandidateSignal[]> {
    const out: AlgoCandidateSignal[] = [];
    if (candles.length < 30) return out;
    const latestBarTime = candles[candles.length - 1].time;
    const stratParams = buildStrategyParams(state.config);

    // 1. Backtest trend strategies (exact same engine as BacktestView!)
    const wantsBacktest = state.config.strategies.some(
      (s) => s === 'vwap_orb' || s === 'order_blocks' || s === 'sniper'
    );
    if (wantsBacktest) {
      const analysis = runStrategyAnalysis(candles, state.config.timeframe, stratParams);
      const enabledSet = new Set<string>(state.config.strategies);
      const recent = analysis.signals
        .filter((s) => enabledSet.has(s.strategyId))
        .slice(-4)
        .reverse();

      for (const sig of recent) {
        const isFresh = sig.barIndex >= candles.length - 2 || latestBarTime - sig.time <= 900;
        out.push({
          id: `${symbol}:${sig.strategyId}:${sig.time}:${sig.direction}`,
          symbol,
          strategyId: sig.strategyId,
          strategyName: sig.strategyName,
          direction: sig.direction,
          optionType: sig.direction === 'long' ? 'CE' : 'PE',
          time: sig.time,
          entrySpot: sig.entryPrice,
          stopSpot: sig.stopLoss,
          targetSpot: sig.takeProfit,
          riskPoints: sig.riskPoints,
          rrRatio: sig.rrRatio,
          reason: sig.reason,
          source,
          isFresh,
          strategyVersion: ALGO_STRATEGY_CATALOG[sig.strategyId].version,
          dataSourceClassification: classifyMarketDataSource(source),
          confirmationStatus: 'CONFIRMED',
        });
      }
    }

    // 2. SNIPPER 15m HLC strategies (when 15m candles available or matching daily record exists)
    const wantsHlc = state.config.strategies.some(
      (s) => s === 'hlc_fundflow' || s === 'hlc_rejection'
    );
    if (wantsHlc) {
      const records = deps.getSnipperRecords().filter((r) => r.symbol === symbol);
      const bars15m =
        state.config.timeframe === '15m'
          ? closedHlcBars(candles)
          : closedHlcBars((await deps.getCandles(symbol, '15m')).candles);

      const latestDate = bars15m.length > 0 ? getIstDateKey(bars15m[bars15m.length - 1].time) : '';
      const record = records.find((r) => r.date === latestDate);
      if (record && bars15m.length >= 2) {
        const dayBars = bars15m.filter((b) => getIstDateKey(b.time) === latestDate);
        const hlcSignals = detectHlcSignals(record, dayBars);
        for (const sig of hlcSignals) {
          const stratId: AlgoStrategyId =
            sig.setup === 'fundflow-break' ? 'hlc_fundflow' : 'hlc_rejection';
          if (!state.config.strategies.includes(stratId)) continue;
          const isFresh = latestBarTime - sig.entryTime <= 900;
          out.push({
            id: `${symbol}:${stratId}:${sig.entryTime}:${sig.side}`,
            symbol,
            strategyId: stratId,
            strategyName: ALGO_STRATEGY_CATALOG[stratId].shortName,
            direction: sig.side === 'CE' ? 'long' : 'short',
            optionType: sig.side,
            time: sig.entryTime,
            entrySpot: sig.entry,
            stopSpot: sig.stop,
            targetSpot: sig.target1,
            riskPoints: round2(Math.abs(sig.entry - sig.stop)),
            rrRatio:
              Math.abs(sig.entry - sig.stop) > 0
                ? round2(Math.abs(sig.target1 - sig.entry) / Math.abs(sig.entry - sig.stop))
                : 1.5,
            reason: sig.trigger,
            source,
            isFresh,
            strategyVersion: ALGO_STRATEGY_CATALOG[stratId].version,
            dataSourceClassification: classifyMarketDataSource(source),
            confirmationStatus: 'CONFIRMED',
          });
        }
      }
    }

    const patternMap: Record<string, AlgoStrategyId> = {
      'ENG+': 'pattern_engulfing_bullish',
      'ENG-': 'pattern_engulfing_bearish',
      'M-STR': 'pattern_morning_star',
      'E-STR': 'pattern_evening_star',
      HMR: 'pattern_hammer_pinbar',
      'S-STR': 'pattern_shooting_star',
    };
    const enabledPatternStrategies = state.config.strategies.filter((id) => id.startsWith('pattern_'));
    if (enabledPatternStrategies.length) {
      const enabled = new Set(enabledPatternStrategies);
      for (const hit of detectCandlePatterns(candles).slice(-8)) {
        const strategyId = patternMap[hit.shortTag];
        if (!strategyId || !enabled.has(strategyId)) continue;
        const bullish = hit.bias === 'bullish';
        const riskPoints = Math.max(deps.symbols[symbol].tickSize, bullish ? hit.price - candles[hit.barIndex].low : candles[hit.barIndex].high - hit.price);
        out.push({
          id: `${symbol}:${strategyId}:${hit.time}:${hit.bias}`,
          symbol,
          strategyId,
          strategyName: ALGO_STRATEGY_CATALOG[strategyId].shortName,
          direction: bullish ? 'long' : 'short',
          optionType: bullish ? 'CE' : 'PE',
          time: hit.time,
          entrySpot: hit.price,
          stopSpot: bullish ? hit.price - riskPoints : hit.price + riskPoints,
          targetSpot: bullish ? hit.price + riskPoints * 1.5 : hit.price - riskPoints * 1.5,
          riskPoints,
          rrRatio: 1.5,
          reason: hit.description,
          source,
          isFresh: latestBarTime - hit.time <= 900,
          strategyVersion: ALGO_STRATEGY_CATALOG[strategyId].version,
          dataSourceClassification: classifyMarketDataSource(source),
          confirmationStatus: 'CONFIRMED',
        });
      }
    }

    return out.sort((a, b) => b.time - a.time);
  }

  async function scanDualSideSniper(symbol: SymbolId, spotCandles: Candle[], spotSource: string, sessionDate: string, monitoringOnly = false): Promise<AlgoCandidateSignal[]> {
    if (!(monitoringOnly ? monitoringSettings.enabledStrategies.includes('sniper_dual_side') : state.config.strategies.includes('sniper_dual_side'))) return [];
    const block = (reason: string) => {
      if (state.lastScanNote !== reason) addLog('skip', `Dual-Side Sniper blocked: ${reason}`, symbol, 'sniper_dual_side');
      state.lastScanNote = reason;
      for (const position of state.positions) {
        if (position.strategyId === 'sniper_dual_side' && position.status === 'open') {
          position.dataSourceClassification = 'STALE';
        }
      }
      if (monitoringOnly && localStore && workerLeaseToken) {
        const category = /stale|unavailable|feed|quote|data gap|disconnect|authentication/i.test(reason) ? 'CONNECTION_FAILURE' : 'DATA_QUALITY_BLOCK';
        const minute = Math.floor(nowSeconds() / 60);
        const eventId = createHash('sha256').update(`monitor-block:${symbol}:${category}:${minute}:${reason}`).digest('hex');
        localStore.recordMonitoringEvent({ eventId, strategyId: 'sniper_dual_side', version: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, category, eventTime: nowSeconds(), detectedAt: nowSeconds(), source: 'UNAVAILABLE', payload: { symbol, reason, monitoringOnly: true } }, workerLeaseToken);
      }
      return [] as AlgoCandidateSignal[];
    };
    if (state.config.mode !== 'paper') return block('PAPER mode is required. Live execution remains disabled.');
    if (monitoringOnly && !deps.resolveOptionQuote && (!accessToken() || monitoringBrokerStatus !== 'AUTHENTICATED')) return block('Upstox read-only authentication has not been validated for this worker session; monitoring remains blocked.');
    if (spotSource !== 'upstox_live') return block(`underlying feed is ${spotSource || 'unavailable'}; broker-only execution is fail-closed.`);
    const record = deps.getSnipperRecords().find((row) => row.symbol === symbol && row.date === sessionDate && row.sessionStatus !== 'holiday');
    if (!record) return block(`no saved SNIPPER calculation record for ${sessionDate}; existing formula was not recomputed from substitute data.`);
    const sniperLevel = deriveSnipperRecord(record).sniper;
    const spot = spotCandles.at(-1)?.close;
    if (!spot || !Number.isFinite(spot)) return block('underlying candle is missing or invalid.');
    const meta = deps.symbols[symbol];
    const [ceQuote, peQuote] = await Promise.all([
      resolveOption(symbol, meta, spot, 'CE', sessionDate),
      resolveOption(symbol, meta, spot, 'PE', sessionDate),
    ]);
    if (!ceQuote.instrumentKey || !peQuote.instrumentKey || ceQuote.instrumentKey === peQuote.instrumentKey || ceQuote.strike !== peQuote.strike || ceQuote.expiry !== peQuote.expiry) {
      return block('CE and PE contract identity, strike, or expiry does not match.');
    }
    if (monitoringOnly && (!isBrokerPaperDataEligible(ceQuote.priceSource, ceQuote.quoteFresh) || !isBrokerPaperDataEligible(peQuote.priceSource, peQuote.quoteFresh) || nowSeconds() - ceQuote.quoteTime > 20 || nowSeconds() - peQuote.quoteTime > 20 || ceQuote.quoteTime > nowSeconds() + 1 || peQuote.quoteTime > nowSeconds() + 1)) {
      return block('monitoring requires fresh broker quotes for both matching option contracts; stale or estimated premiums are rejected.');
    }
    const [ceData, peData] = await Promise.all([
      deps.getContractCandles(ceQuote.instrumentKey, '5m'),
      deps.getContractCandles(peQuote.instrumentKey, '5m'),
    ]);
    if (ceData.source !== 'upstox_live' || peData.source !== 'upstox_live' || ceData.candles.length < 2 || peData.candles.length < 2) {
      return block('fresh Upstox CE and PE candles are unavailable; Yahoo and estimated premiums are excluded.');
    }
    const now = nowSeconds();
    const pair = analyzeSniperPair({
      symbol: symbol as 'NIFTY50' | 'BANKNIFTY' | 'SENSEX',
      strike: ceQuote.strike,
      expiry: ceQuote.expiry!,
      sniperLevel,
      timeframeSeconds: 300,
      asOfSeconds: now,
      maxStaleSeconds: 360,
      sniperLevelsBySession: Object.fromEntries(deps.getSnipperRecords().filter((row) => row.symbol === symbol).map((row) => [row.date, deriveSnipperRecord(row).sniper])),
      settings: { ...DEFAULT_SNIPER_STRATEGY_SETTINGS, strategyMode: state.config.sniperStrategyMode as SniperStrategyMode },
      ce: { symbol: symbol as 'NIFTY50' | 'BANKNIFTY' | 'SENSEX', strike: ceQuote.strike, expiry: ceQuote.expiry!, optionType: 'CE', instrumentKey: ceQuote.instrumentKey, lotSize: ceQuote.lotSize, source: 'upstox_live', candles: ceData.candles },
      pe: { symbol: symbol as 'NIFTY50' | 'BANKNIFTY' | 'SENSEX', strike: peQuote.strike, expiry: peQuote.expiry!, optionType: 'PE', instrumentKey: peQuote.instrumentKey, lotSize: peQuote.lotSize, source: 'upstox_live', candles: peData.candles },
      underlying: { symbol: symbol as 'NIFTY50' | 'BANKNIFTY' | 'SENSEX', source: 'upstox_live', candles: spotCandles },
    });
    if (!pair.readiness.ready) return block(pair.readiness.reason);

    if (monitoringOnly) {
      const history = localStore?.monitoringEventsForDate(sessionDate) ?? [];
      const lastFailure = [...history].reverse().find((event) => event.category === 'CONNECTION_FAILURE');
      const lastRecovery = [...history].reverse().find((event) => event.category === 'CONNECTION_RESTORED');
      if (lastFailure && (!lastRecovery || Number(lastRecovery.eventTime) < Number(lastFailure.eventTime))) {
        const recoveryId = createHash('sha256').update(`monitor-recovered:${lastFailure.eventId}`).digest('hex');
        localStore?.recordMonitoringEvent({ eventId: recoveryId, strategyId: 'sniper_dual_side', version: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, category: 'CONNECTION_RESTORED', eventTime: now, detectedAt: now, source: 'LIVE_BROKER', payload: { symbol, recoveredAfterEventId: lastFailure.eventId, message: 'Fresh synchronized broker data is available again.', monitoringOnly: true } }, workerLeaseToken!);
      }
      const monitorBars = pair.bars.flatMap((bar) => [
        { instrumentKey: ceQuote.instrumentKey!, optionType: 'CE', timeframe: '5m', time: bar.time, source: 'LIVE_BROKER', open: bar.ce.open, high: bar.ce.high, low: bar.ce.low, close: bar.ce.close, volume: bar.ce.volume },
        { instrumentKey: peQuote.instrumentKey!, optionType: 'PE', timeframe: '5m', time: bar.time, source: 'LIVE_BROKER', open: bar.pe.open, high: bar.pe.high, low: bar.pe.low, close: bar.pe.close, volume: bar.pe.volume },
        { instrumentKey: meta.upstoxInstrumentKey, optionType: 'SPOT', timeframe: '5m', time: bar.time, source: 'LIVE_BROKER', open: bar.underlying.open, high: bar.underlying.high, low: bar.underlying.low, close: bar.underlying.close, volume: bar.underlying.volume },
      ]);
      localStore?.saveMonitoringCandles(sessionDate, monitorBars, workerLeaseToken!);
      const actionableWindow = marketWindow().minutes >= 5 && marketWindow().minutes < 360;
      const recentSignals = pair.signals.filter((signal) => (signal.confirmationTime ?? signal.candleCloseTime) >= now - 360 && (signal.confirmationTime ?? signal.candleCloseTime) <= now + 1);
      for (const signal of recentSignals) {
        const category = signal.provisional ? 'PROVISIONAL' : signal.type === 'SNIPER_INVALIDATED' ? 'INVALIDATED' : 'CONFIRMED';
        const eventId = monitoringEventId({ strategyId: 'sniper_dual_side', strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, contract: `${symbol}:${ceQuote.strike}:${ceQuote.expiry}:${signal.optionType}`, candleTime: signal.candleOpenTime, kind: `${signal.type}:${category}` });
        const notificationCategory = category === 'PROVISIONAL' ? 'PROVISIONAL_SIGNAL' : 'CONFIRMED_SIGNAL';
        const alertEnabled = category === 'CONFIRMED'
          ? monitoringSettings.notificationCategories.includes('CONFIRMED_SIGNAL')
          : category === 'PROVISIONAL' && monitoringSettings.provisionalAlerts && monitoringSettings.notificationCategories.includes('PROVISIONAL_SIGNAL');
        localStore?.recordMonitoringEvent({ eventId, strategyId: 'sniper_dual_side', version: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, category, eventTime: signal.confirmationTime ?? signal.candleCloseTime, detectedAt: now, source: 'LIVE_BROKER', notify: alertEnabled && actionableWindow, payload: { ...signal, symbol, dataSource: 'LIVE_BROKER', monitoringOnly: true, actionableWindow, notificationCategory } }, workerLeaseToken!);
      }
      updateMonitoringOutcomes(sessionDate);
      return [];
    }

    const managerKey = `${symbol}:${ceQuote.strike}:${ceQuote.expiry}`;
    const persistedManager = state.sniperManagerStates[managerKey];
    const configFingerprint = createHash('sha256').update(JSON.stringify({
      strategyId: 'sniper_dual_side', strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
      mode: state.config.sniperStrategyMode, exit: state.config.sniperExitPolicy, reversal: state.config.sniperReversalPolicy,
      lots: state.config.lots, brokerage: state.config.brokeragePerTrade, slippage: state.config.slippagePoints,
      capital: state.config.paperCapital, maxRisk: state.config.maxRiskPerTradeRs, maxOpenRisk: state.config.maxOpenRiskRs,
      maxConcurrent: state.config.maxConcurrentPositions, cooldown: state.config.cooldownBarsAfterSl,
      maxDailyLoss: state.config.maxDailyLossRs, profitLock: state.config.dailyProfitLockRs, maxTrades: state.config.maxTradesPerDay,
    })).digest('hex');
    if (persistedManager?.position && persistedManager.sessionDate !== sessionDate) {
      return block('an open Sniper position belongs to another session; manual reconciliation is required before new execution.');
    }
    if (persistedManager?.position && persistedManager.configurationFingerprint && persistedManager.configurationFingerprint !== configFingerprint) {
      return block('Sniper settings changed while a position was active; manual reconciliation is required before management resumes.');
    }
    if (persistedManager?.lastProcessedCandleTime) {
      const nextBar = pair.bars.find((bar) => bar.time > persistedManager.lastProcessedCandleTime);
      if (nextBar && getIstDateKey(nextBar.time) === persistedManager.sessionDate && nextBar.time > persistedManager.lastProcessedCandleTime + 300) {
        return block('market-data gap detected after the durable candle checkpoint; reconciliation is required before resuming.');
      }
    }

    const bothQuotesFresh = isBrokerPaperDataEligible(ceQuote.priceSource, ceQuote.quoteFresh) && isBrokerPaperDataEligible(peQuote.priceSource, peQuote.quoteFresh);
    const forwardExecution = {
      nowSeconds: now,
      allowNewEntries: state.config.armed && bothQuotesFresh,
      maximumSignalAgeSeconds: 300,
      replaySignalIds: new Set<string>(),
      state: state.sniperManagerStates[managerKey],
      strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
      configurationFingerprint: configFingerprint,
      workerStartedAt,
      quotes: {
        CE: { price: ceQuote.ltp, time: ceQuote.quoteTime, source: 'upstox_live' as const, fresh: ceQuote.quoteFresh && ceQuote.quoteTime >= now - 20 },
        PE: { price: peQuote.ltp, time: peQuote.quoteTime, source: 'upstox_live' as const, fresh: peQuote.quoteFresh && peQuote.quoteTime >= now - 20 },
      },
      riskCheck: (signal: SniperPairSignal, entryExecutionPrice: number, quantity: number) => {
        const risk = checkCentralPaperRisk({ dataFresh: bothQuotesFresh, optionPremium: entryExecutionPrice, lotSize: ceQuote.lotSize, requestedLots: state.config.lots, symbol, excludeSignalId: state.sniperManagerStates[managerKey]?.position?.signal.id });
        if (!risk.allowed) return risk.reason;
        if (risk.approvedLots * ceQuote.lotSize < quantity) return `Central risk permits ${risk.approvedLots} lot(s); configured quantity requires ${state.config.lots}. Reduce configured lots before enabling this entry.`;
        return null;
      },
    };
    // The established position manager is the single source for replay and forward PAPER decisions.
    const managed = manageSniperPositions(pair, {
      ...DEFAULT_POSITION_MANAGEMENT_CONFIG,
      policy: state.config.sniperExitPolicy as ProfitProtectionPolicy,
      reversalPolicy: state.config.sniperReversalPolicy as ReversalPolicy,
      lotSize: ceQuote.lotSize,
      lots: state.config.lots,
      brokeragePerOrderRs: state.config.brokeragePerTrade / 2,
      slippagePoints: state.config.slippagePoints,
      maximumDailyTrades: state.config.maxTradesPerDay,
      maximumDailyLossRs: state.config.maxDailyLossRs,
      cooldownSeconds: state.config.cooldownBarsAfterSl * 300,
    }, forwardExecution);
    if (managed.managerState) {
      managed.managerState.lastSuccessfulReconciliationAt = bothQuotesFresh ? now : managed.managerState.lastSuccessfulReconciliationAt;
      state.sniperManagerStates[managerKey] = managed.managerState;
    }
    const signalById = new Map(pair.signals.map((signal) => [signal.id, signal]));
    for (const signal of pair.signals) {
      if (localStore && workerLeaseToken) localStore.saveSignal({ ...signal, strategyId: 'sniper_dual_side', strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, source: 'upstox_live' }, workerLeaseToken, ALGO_STRATEGY_CATALOG.sniper_dual_side.version, signal.provisional ? 'PROVISIONAL' : 'CONFIRMED');
    }
    for (const event of managed.events) {
      const eventKey = `sniper-event:${event.signalId ?? 'position'}:${event.kind}:${event.time}`;
      if (state.processedSignalIds.includes(eventKey)) continue;
      state.processedSignalIds.push(eventKey);
      addLog(event.kind === 'ENTRY' || event.kind === 'EXIT' || event.kind === 'REVERSAL_EXIT' ? 'trade' : event.kind === 'ENTRY_BLOCKED' ? 'skip' : 'signal', `${event.kind}: ${event.reason}`, symbol, 'sniper_dual_side');
    }
    for (const rejected of managed.blockedSignals) {
      const key = `sniper-blocked:${rejected.signalId}:${rejected.reason}`;
      if (!state.processedSignalIds.includes(key)) {
        state.processedSignalIds.push(key);
        addLog('skip', `Dual-Side Sniper blocked ${rejected.signalId}: ${rejected.reason}`, symbol, 'sniper_dual_side');
        const signal = signalById.get(rejected.signalId);
        if (signal && localStore && workerLeaseToken) localStore.saveSignal({ ...signal, strategyId: 'sniper_dual_side', source: 'upstox_live', blockedReason: rejected.reason }, workerLeaseToken, ALGO_STRATEGY_CATALOG.sniper_dual_side.version, 'BLOCKED');
      }
    }
    for (const trade of managed.trades) {
      const existingIndex = state.positions.findIndex((position) => position.strategyId === 'sniper_dual_side' && position.signalId === trade.signalId);
      const signal = signalById.get(trade.signalId);
      const underlying = pair.bars.find((bar) => bar.time === trade.entryTime)?.underlying.close ?? spot;
      const position: AlgoPosition = {
        id: existingIndex >= 0 ? state.positions[existingIndex].id : `dual-${trade.signalId}`,
        signalId: trade.signalId,
        signalVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
        sessionDate: getIstDateKey(trade.entryTime), mode: 'paper', symbol, strategyId: 'sniper_dual_side',
        strategyName: ALGO_STRATEGY_CATALOG.sniper_dual_side.shortName, direction: 'long', optionType: trade.side,
        strike: signal?.strike ?? ceQuote.strike, tradingSymbol: `${symbol} ${signal?.strike ?? ceQuote.strike} ${trade.side} ${ceQuote.expiry}`,
        instrumentKey: trade.side === 'CE' ? ceQuote.instrumentKey : peQuote.instrumentKey, expiry: ceQuote.expiry,
        lotSize: ceQuote.lotSize, lots: state.config.lots, quantity: trade.quantity,
        entryTime: trade.entryTime, entrySpot: underlying, currentSpot: spot,
        entryOptionPrice: trade.entryPrice, currentOptionPrice: trade.exitPrice,
        stopSpot: trade.finalStop, initialStopSpot: trade.initialStop, targetSpot: trade.target2,
        target1OptionPrice: trade.target1, target2OptionPrice: trade.target2, mfePoints: trade.mfePoints, maePoints: trade.maePoints,
        breakevenArmed: trade.stopChanges.some((change) => /break-even/i.test(change.reason)), status: 'closed',
        exitTime: trade.exitTime, exitSpot: spot, exitOptionPrice: trade.exitPrice,
        exitReason: trade.exitReason.toLowerCase() as AlgoPosition['exitReason'],
        grossPnlRs: trade.grossPnlRs, brokerageRs: trade.brokerageRs, statutoryChargesRs: trade.statutoryChargesRs,
        netPnlRs: trade.netPnlRs, points: round2(trade.exitPrice - trade.entryPrice), rMultiple: 0,
        signalReason: signal?.confirmationReason ?? 'Confirmed synchronized CE/PE Sniper setup.',
        priceSource: 'upstox_live', priceBasis: 'option_premium', dataSourceClassification: 'LIVE_BROKER',
      };
      if (existingIndex >= 0) state.positions[existingIndex] = position;
      else state.positions.unshift(position);
      state.processedSignalIds.push(trade.signalId);
    }
    const open = managed.openPosition;
    if (open) {
      const existingIndex = state.positions.findIndex((position) => position.strategyId === 'sniper_dual_side' && position.signalId === open.signalId);
      if (!bothQuotesFresh && existingIndex >= 0) {
        state.positions[existingIndex].dataSourceClassification = 'STALE';
      } else {
        const signal = signalById.get(open.signalId);
        const position: AlgoPosition = {
        id: existingIndex >= 0 ? state.positions[existingIndex].id : `dual-${open.signalId}`,
        signalId: open.signalId, signalVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
        sessionDate: getIstDateKey(open.entryTime), mode: 'paper', symbol, strategyId: 'sniper_dual_side', strategyName: ALGO_STRATEGY_CATALOG.sniper_dual_side.shortName,
        direction: 'long', optionType: open.side, strike: signal?.strike ?? ceQuote.strike,
        tradingSymbol: `${symbol} ${signal?.strike ?? ceQuote.strike} ${open.side} ${ceQuote.expiry}`,
        instrumentKey: open.side === 'CE' ? ceQuote.instrumentKey : peQuote.instrumentKey, expiry: ceQuote.expiry,
        lotSize: ceQuote.lotSize, lots: state.config.lots, quantity: open.quantity, entryTime: open.entryTime,
        entrySpot: spot, currentSpot: spot, entryOptionPrice: open.entryPrice,
        currentOptionPrice: open.side === 'CE' ? ceQuote.ltp : peQuote.ltp,
        stopSpot: open.currentStop, initialStopSpot: open.initialStop, targetSpot: open.target2,
        target1OptionPrice: open.target1, target2OptionPrice: open.target2, mfePoints: open.mfePoints, maePoints: open.maePoints,
        breakevenArmed: open.breakEvenActive, status: 'open', grossPnlRs: 0, brokerageRs: state.config.brokeragePerTrade,
        netPnlRs: open.unrealizedNetPnlRs, points: round2(open.currentPrice - open.entryPrice), rMultiple: 0,
        signalReason: signal?.confirmationReason ?? 'Confirmed synchronized CE/PE Sniper setup.',
        priceSource: 'upstox_live', priceBasis: 'option_premium', dataSourceClassification: 'LIVE_BROKER',
        };
        if (existingIndex >= 0) state.positions[existingIndex] = position;
        else state.positions.unshift(position);
        if (state.processedSignalIds.includes(open.signalId) === false) state.processedSignalIds.push(open.signalId);
      }
    }
    return pair.signals.map((signal) => ({
      id: signal.id, symbol, strategyId: 'sniper_dual_side', strategyName: ALGO_STRATEGY_CATALOG.sniper_dual_side.shortName,
      direction: signal.bias === 'bullish' ? 'long' : 'short', optionType: signal.optionType, time: signal.timestamp,
      entrySpot: signal.underlyingClose, stopSpot: signal.invalidationLevel, targetSpot: signal.targetPrice,
      riskPoints: Math.abs(signal.triggerPrice - signal.invalidationLevel), rrRatio: 2,
      reason: signal.confirmationReason, source: 'upstox_live', isFresh: !signal.provisional && now - (signal.confirmationTime ?? signal.candleCloseTime) <= 300,
      strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, dataSourceClassification: 'LIVE_BROKER',
      confirmationStatus: signal.provisional ? 'PROVISIONAL' : 'CONFIRMED',
    }));
  }

  async function submitLiveGttOrder(
    token: string,
    instrumentKey: string,
    quantity: number,
    entryLimit: number,
    stopPrice: number,
    targetPrice: number
  ): Promise<{ ok: boolean; orderId?: string; message: string }> {
    const algoName = process.env.UPSTOX_ALGO_NAME?.trim();
    try {
  assertLiveTradingDisabled();
      const resp = await fetch('https://api.upstox.com/v3/order/gtt/place', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(algoName ? { 'X-Algo-Name': algoName } : {}),
        },
        body: JSON.stringify({
          type: 'MULTIPLE',
          product: 'I',
          transaction_type: 'BUY',
          quantity,
          instrument_token: instrumentKey,
          rules: [
            { strategy: 'ENTRY', trigger_type: 'IMMEDIATE', trigger_price: round2(entryLimit) },
            { strategy: 'TARGET', trigger_type: 'IMMEDIATE', trigger_price: round2(targetPrice) },
            { strategy: 'STOPLOSS', trigger_type: 'IMMEDIATE', trigger_price: round2(stopPrice) },
          ],
        }),
      });
      const json = (await resp.json()) as {
        status?: string;
        data?: { gtt_order_ids?: string[] };
        errors?: Array<{ message?: string }>;
      };
      if (resp.ok && json.status === 'success' && json.data?.gtt_order_ids?.[0]) {
        return {
          ok: true,
          orderId: json.data.gtt_order_ids[0],
          message: 'Multi-leg GTT bracket order submitted to Upstox.',
        };
      }
      return {
        ok: false,
        message: json.errors?.[0]?.message ?? `Upstox rejected order (HTTP ${resp.status}).`,
      };
    } catch {
      return {
        ok: false,
        message: 'Network timeout contacting Upstox GTT endpoint. Check Upstox Orders before retrying.',
      };
    }
  }

  async function executeCandidate(
    candidate: AlgoCandidateSignal,
    allowExecution: boolean,
    marketOpen: boolean,
    sessionDate: string,
    minutes: number
  ) {
    if (localStore && !workerLeaseOwned) {
      addLog('risk', `Execution blocked for ${candidate.symbol}: this server does not own the durable worker lease.`, candidate.symbol, candidate.strategyId);
      return;
    }
    if (!allowExecution || !state.config.armed) return;
    if (state.processedSignalIds.includes(candidate.id)) return;
    if (!candidate.isFresh) return;

    // Risk & discipline checks
    if (!state.config.acceptAllSignals) {
      addLog('skip', `Queued ${candidate.symbol} ${candidate.optionType}: auto-accept all signals is OFF (review manually).`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.riskHaltedDate === sessionDate) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: daily loss limit halt active.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.profitLockedDate === sessionDate) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: daily profit target (₹${state.config.dailyProfitLockRs}) already locked for today.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    // Cooldown after a stop-loss hit to prevent revenge/whipsaw entries
    if (state.config.cooldownBarsAfterSl > 0) {
      const tfSec = state.config.timeframe === '15m' ? 900 : 300;
      const lastSl = state.positions.find(
        (p) => p.symbol === candidate.symbol && p.sessionDate === sessionDate && p.exitReason === 'stop_loss' && p.exitTime
      );
      if (lastSl && lastSl.exitTime && Math.floor(Date.now() / 1000) - lastSl.exitTime < state.config.cooldownBarsAfterSl * tfSec) {
        addLog('skip', `Cooldown active on ${candidate.symbol} after recent SL hit (waiting ${state.config.cooldownBarsAfterSl} candles).`, candidate.symbol, candidate.strategyId);
        state.processedSignalIds.push(candidate.id);
        return;
      }
    }
    if (minutes < state.config.entryStartMinutes || minutes >= state.config.entryCutoffMinutes) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: outside entry window.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const summary = computeSummary();
    if (summary.tradesToday >= state.config.maxTradesPerDay) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: max ${state.config.maxTradesPerDay} trades/day reached.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.positions.some((p) => p.status === 'open' && p.symbol === candidate.symbol)) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: position already open for ${candidate.symbol}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }

    const token = accessToken();
    const meta = deps.symbols[candidate.symbol];
    const opt = await resolveOption(candidate.symbol, meta, candidate.entrySpot, candidate.optionType, sessionDate);
    if (state.config.mode === 'paper' && !isBrokerPaperDataEligible(opt.priceSource, opt.quoteFresh)) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: fresh Upstox option quote required; estimated or stale option prices are blocked in PAPER execution.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (candidate.source !== 'upstox_live') {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: signal data source ${candidate.source || 'unavailable'} is not eligible for broker-data PAPER execution.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const riskDecision = checkCentralPaperRisk({ dataFresh: isBrokerPaperDataEligible(opt.priceSource, opt.quoteFresh), optionPremium: opt.askPrice, lotSize: opt.lotSize, requestedLots: state.config.lots, symbol: candidate.symbol });
    if (!riskDecision.allowed) {
      addLog('risk', `Blocked ${candidate.symbol} ${candidate.optionType}: ${riskDecision.reason}`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const approvedLots = riskDecision.approvedLots;
    const qty = opt.lotSize * approvedLots;
    const estCostRs = round2(opt.askPrice * qty);
    if (estCostRs > state.config.maxPremiumPerTradeRs) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: premium ₹${estCostRs.toFixed(0)} exceeds max ₹${state.config.maxPremiumPerTradeRs}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }

    if (state.config.mode === 'paper') {
      const slipSpot = candidate.direction === 'long' ? state.config.slippagePoints : -state.config.slippagePoints;
      const entrySpot = round2(candidate.entrySpot + slipSpot);
      const entryOpt = round2(opt.askPrice + Math.abs(state.config.slippagePoints) * ATM_OPTION_DELTA);
      const slBuf = Math.max(0, state.config.slBufferPts);
      const bufferedStop = round2(
        candidate.direction === 'long' ? candidate.stopSpot - slBuf : candidate.stopSpot + slBuf
      );
      const pos: AlgoPosition = {
        id: `algo-${randomUUID().slice(0, 8)}`,
        signalId: candidate.id,
        signalVersion: candidate.strategyVersion ?? ALGO_STRATEGY_CATALOG[candidate.strategyId].version,
        configurationFingerprint: strategyConfigFingerprint(state.config, candidate.strategyId),
        sessionDate,
        mode: 'paper',
        symbol: candidate.symbol,
        strategyId: candidate.strategyId,
        strategyName: candidate.strategyName,
        direction: candidate.direction,
        optionType: candidate.optionType,
        strike: opt.strike,
        tradingSymbol: opt.tradingSymbol,
        instrumentKey: opt.instrumentKey,
        lotSize: opt.lotSize,
        lots: approvedLots,
        quantity: qty,
        entryTime: nowSeconds(),
        entrySpot,
        currentSpot: entrySpot,
        entryOptionPrice: entryOpt,
        currentOptionPrice: entryOpt,
        stopSpot: bufferedStop,
        initialStopSpot: bufferedStop,
        targetSpot: candidate.targetSpot,
        breakevenArmed: false,
        status: 'open',
        grossPnlRs: 0,
        brokerageRs: state.config.brokeragePerTrade,
        netPnlRs: -state.config.brokeragePerTrade,
        points: 0,
        rMultiple: 0,
        signalReason: candidate.reason,
        priceSource: opt.priceSource,
        expiry: opt.expiry,
        priceBasis: 'underlying_spot',
        dataSourceClassification: 'LIVE_BROKER',
      };
      state.positions.unshift(pos);
      state.processedSignalIds.push(candidate.id);
      addLog(
        'trade',
        `PAPER BUY · ${opt.tradingSymbol} ×${qty} at ₹${entryOpt.toFixed(2)} (${candidate.strategyName}) · Spot SL ${candidate.stopSpot} / Target ${candidate.targetSpot}`,
        candidate.symbol,
        candidate.strategyId
      );
      return;
    }

    // LIVE mode strict safety checks before submitting any real order
    if (!marketOpen) {
      addLog('skip', `LIVE skipped ${candidate.symbol} ${candidate.optionType}: exchange session is closed.`, candidate.symbol, candidate.strategyId);
      return;
    }
    if (!token || candidate.source !== 'upstox_live' || !opt.instrumentKey || opt.priceSource !== 'upstox_live' || !opt.quoteFresh) {
      addLog('skip', `LIVE skipped ${candidate.symbol} ${candidate.optionType}: live Upstox feed/quote unavailable or stale.`, candidate.symbol, candidate.strategyId);
      return;
    }
    const acct = await refreshAccountSnapshot(true);
    if (!acct.hasStaticIp) {
      addLog('risk', `LIVE blocked ${candidate.symbol}: register a static IP in Upstox My Apps before API execution.`, candidate.symbol, candidate.strategyId);
      state.config.armed = false;
      return;
    }
    if (acct.availableMargin === null || acct.availableMargin < estCostRs) {
      addLog('skip', `LIVE skipped ${candidate.symbol} ${candidate.optionType}: available margin ₹${acct.availableMargin ?? 0} below ₹${estCostRs}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }

    const optRiskPts = Math.max(opt.tickSize * 5, round2(candidate.riskPoints * ATM_OPTION_DELTA));
    const optSl = round2(Math.max(opt.tickSize, opt.askPrice - optRiskPts));
    const optTarget = round2(opt.askPrice + optRiskPts * Math.max(1.5, candidate.rrRatio));

    // Mark processed before network call to prevent duplicate live order retries on timeout.
    state.processedSignalIds.push(candidate.id);
    const submitRes = await submitLiveGttOrder(
      token,
      opt.instrumentKey,
      qty,
      opt.askPrice,
      optSl,
      optTarget
    );

    if (submitRes.ok) {
      const pos: AlgoPosition = {
        id: `live-${randomUUID().slice(0, 8)}`,
        sessionDate,
        mode: 'live',
        symbol: candidate.symbol,
        strategyId: candidate.strategyId,
        strategyName: candidate.strategyName,
        direction: candidate.direction,
        optionType: candidate.optionType,
        strike: opt.strike,
        tradingSymbol: opt.tradingSymbol,
        instrumentKey: opt.instrumentKey,
        lotSize: opt.lotSize,
        lots: state.config.lots,
        quantity: qty,
        entryTime: nowSeconds(),
        entrySpot: candidate.entrySpot,
        currentSpot: candidate.entrySpot,
        entryOptionPrice: opt.askPrice,
        currentOptionPrice: opt.askPrice,
        stopSpot: candidate.stopSpot,
        initialStopSpot: candidate.stopSpot,
        targetSpot: candidate.targetSpot,
        breakevenArmed: false,
        status: 'open',
        grossPnlRs: 0,
        brokerageRs: state.config.brokeragePerTrade,
        netPnlRs: -state.config.brokeragePerTrade,
        points: 0,
        rMultiple: 0,
        brokerOrderId: submitRes.orderId,
        signalReason: candidate.reason,
        priceSource: 'upstox_live',
      };
      state.positions.unshift(pos);
      addLog(
        'trade',
        `LIVE GTT SUBMITTED · ${opt.tradingSymbol} ×${qty} (ID ${submitRes.orderId}) · Entry ₹${opt.askPrice} / SL ₹${optSl} / Tgt ₹${optTarget}`,
        candidate.symbol,
        candidate.strategyId
      );
    } else {
      addLog('error', `LIVE GTT not placed for ${opt.tradingSymbol}: ${submitRes.message}`, candidate.symbol, candidate.strategyId);
    }
  }

  async function runScan(allowExecution: boolean, manualTrigger = false, monitoringOnly = false) {
    if (localStore && !workerLeaseOwned) {
      state.lastScanNote = 'Scan blocked: another local process owns the worker lease.';
      return;
    }
    if (scanning) return;
    scanning = true;
    try {
      const { open, date, minutes } = marketWindow();
      const collected: AlgoCandidateSignal[] = [];

      for (const symbol of state.config.symbols) {
        if (!deps.symbols[symbol]) continue;
        const { candles, source } = await deps.getCandles(symbol, state.config.timeframe);
        if (candles.length < 25) continue;

        const latestSpot = candles[candles.length - 1].close;
        if (!monitoringOnly) await updateOpenPositionsWithSpot(symbol, latestSpot, minutes, open, source);

        const symCandidates = await detectCandidatesForSymbol(symbol, candles, source);
        const premiumSniperCandidates = await scanDualSideSniper(symbol, candles, source, date, monitoringOnly);
        collected.push(...symCandidates, ...premiumSniperCandidates);
        for (const candidate of [...symCandidates, ...premiumSniperCandidates]) {
          if (localStore && workerLeaseToken) localStore.saveSignal(candidate as unknown as Record<string, unknown>, workerLeaseToken, candidate.strategyVersion ?? '1.0.0', candidate.confirmationStatus ?? 'CONFIRMED');
        }

        if (allowExecution && state.config.armed && open && state.profitLockedDate !== date) {
          for (const cand of symCandidates.filter((c) => c.isFresh && c.strategyId !== 'sniper_dual_side')) {
            await executeCandidate(cand, true, open, date, minutes);
          }
        }
      }

      // Check daily loss cap and daily profit lock after updating MTM on all open positions
      const summary = computeSummary();
      if (state.config.armed && summary.dailyPnlRs <= -Math.abs(state.config.maxDailyLossRs)) {
        state.config.armed = false;
        state.riskHaltedDate = date;
        addLog(
          'risk',
          `RISK HALT · Daily P&L ₹${summary.dailyPnlRs.toFixed(2)} breached max loss limit of ₹${state.config.maxDailyLossRs}. Auto-execution disarmed.`
        );
      } else if (
        state.config.armed &&
        state.profitLockedDate !== date &&
        state.config.dailyProfitLockRs > 0 &&
        summary.dailyPnlRs >= state.config.dailyProfitLockRs
      ) {
        // Auto-lock profits for the day so discipline stays intact!
        for (const p of state.positions) {
          if (p.status === 'open' && p.mode === 'paper') {
            closePositionRecord(p, p.currentSpot, 'profit_lock');
          }
        }
        state.profitLockedDate = date;
        addLog(
          'risk',
          `PROFIT LOCKED · Daily target ₹${state.config.dailyProfitLockRs} reached (P&L ₹${summary.dailyPnlRs.toFixed(2)}). New entries paused today; scanner stays armed for the next session.`
        );
      }

      lastCandidates = collected.sort((a, b) => b.time - a.time).slice(0, 12);
      state.lastScanAt = nowSeconds();
      state.lastScanNote = open
        ? `Scanned ${state.config.symbols.length} indices · ${lastCandidates.length} signals detected.`
        : `Market closed · Scanned latest real candles across ${state.config.symbols.length} indices (${lastCandidates.length} recent signals ready to review).`;

      if (manualTrigger) {
        addLog('info', `Manual scan completed: ${state.lastScanNote}`);
      }
      saveState();
    } catch (err) {
      if (monitoringOnly && localStore && workerLeaseToken) {
        const message = err instanceof Error ? err.message : 'Market observation failed.';
        const eventId = createHash('sha256').update(`monitor-scan-error:${istParts(new Date(nowSeconds() * 1000)).date}:${Math.floor(nowSeconds() / 60)}:${message}`).digest('hex');
        try { localStore.recordMonitoringEvent({ eventId, strategyId: 'sniper_dual_side', version: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, category: 'CONNECTION_FAILURE', eventTime: nowSeconds(), detectedAt: nowSeconds(), source: 'UNAVAILABLE', payload: { reason: message, monitoringOnly: true } }, workerLeaseToken); } catch { /* worker fencing preserves safety on failed writes */ }
      }
      addLog('error', `Scan error: ${err instanceof Error ? err.message : 'Unexpected failure'}`);
      saveState();
    } finally {
      scanning = false;
    }
  }

  // Server-side background scanner — runs even when browser tab is closed
  if (localStore) {
    const configuredWorkerInterval = Number(process.env.NIFTYDESK_WORKER_INTERVAL_MS ?? 15000);
    const workerIntervalMs = Number.isFinite(configuredWorkerInterval) ? Math.max(250, Math.min(15000, configuredWorkerInterval)) : 15000;
    const workerTimer = setInterval(() => {
      if (!workerLeaseToken) {
        const recoveredLease = localStore.acquireFencedWorkerLease('niftydesk-algo-worker');
        if (!recoveredLease) return;
        workerLeaseToken = recoveredLease;
        workerLeaseOwned = true;
        // Another owner may have changed positions and risk state while this
        // process was fenced. Restore the durable snapshot before any scan.
        state = loadState();
        localStore.setWorkerHealth('niftydesk-algo-worker', process.pid, 'RUNNING', recoveredLease, { armed: state.config.armed, recovered: true });
      }
      if (!workerLeaseToken || !localStore.renewWorkerLease(workerLeaseToken)) {
        workerLeaseOwned = false;
        workerLeaseToken = null;
        state.lastScanNote = 'Worker lease expired or was superseded; execution is fenced until restart/reconciliation.';
        return;
      }
      const hasOpenPosition = state.positions.some((p) => p.status === 'open');
      localStore.setWorkerHealth('niftydesk-algo-worker', process.pid, 'RUNNING', workerLeaseToken, {
        armed: state.config.armed,
        lastScanAt: state.lastScanAt,
        broker: accessToken() ? 'configured' : 'disconnected',
        marketOpen: marketWindow().open,
      });
      void runMonitoringTick();
      void runSnipperForecastTick();
      const marketMinutes = marketWindow().minutes;
      if (monitoringSettings.enabled && marketWindow().open && marketMinutes >= 0 && marketMinutes < 375) void runScan(false, false, true);
      void (async () => {
        const item = localStore.pendingNotifications(1, !monitoringSettings.enabled)[0];
        if (!item || (!deps.sendTelegram && process.env.TELEGRAM_ENABLED !== 'true')) return;
        const payload = item.payload;
        if (item.category === 'SNIPPER_FORECAST') {
          const today = istParts(new Date(nowSeconds() * 1000));
          const targetDate = String(payload.targetDate ?? '');
          if (!monitoringSettings.snipperForecastTelegramEnabled) {
            if (workerLeaseToken) localStore.suppressNotification(item.eventId, 'Daily Snipper Telegram notifications are disabled in settings.', workerLeaseToken);
            return;
          }
          if (!targetDate || targetDate < today.date || (targetDate === today.date && today.time >= '09:15')) {
            if (workerLeaseToken) localStore.suppressNotification(item.eventId, 'Tomorrow’s Snipper notification became stale after its target session began.', workerLeaseToken);
            return;
          }
        } else if (item.category !== 'TELEGRAM_TEST') {
          if (!monitoringSettings.enabled || !monitoringSettings.telegramEnabled) return;
          const categoryPreference: Record<string, string> = { CONFIRMED: 'CONFIRMED_SIGNAL', PROVISIONAL: 'PROVISIONAL_SIGNAL', AUTHENTICATION_FAILURE: 'AUTHENTICATION_FAILURE', CONNECTION_FAILURE: 'CONNECTION_FAILURE', CONNECTION_RESTORED: 'CONNECTION_RESTORED', DAILY_REPORT: 'DAILY_REPORT' };
          const preference = categoryPreference[item.category];
          if (!preference || !monitoringSettings.notificationCategories.includes(preference as MonitoringSettings['notificationCategories'][number]) || (item.category === 'PROVISIONAL' && !monitoringSettings.provisionalAlerts) || (item.category === 'DAILY_REPORT' && !monitoringSettings.dailyReportsEnabled)) {
            if (workerLeaseToken) localStore.suppressNotification(item.eventId, 'Notification category is disabled in monitoring settings.', workerLeaseToken);
            return;
          }
          if (item.category === 'CONFIRMED' || item.category === 'PROVISIONAL') {
            const signalAt = Number(payload.confirmationTime ?? payload.candleCloseTime ?? 0);
            if (!signalAt || nowSeconds() - signalAt > 360 || nowSeconds() < signalAt - 1) {
              if (workerLeaseToken) localStore.suppressNotification(item.eventId, 'Signal alert became stale before Telegram delivery.', workerLeaseToken);
              return;
            }
          }
        }
        if (!workerLeaseToken || !localStore.claimNotification(item.eventId, workerLeaseToken)) return;
        const side = payload.optionType === 'PE' ? 'PE' : payload.optionType === 'CE' ? 'CE' : '';
        const message = item.category === 'TELEGRAM_TEST'
          ? String(payload.message ?? 'NiftyDesk Automation Center connected successfully. Observation-only monitoring. Automatic orders disabled.')
          : item.category === 'SNIPPER_FORECAST'
            ? `NIFTYDESK — TOMORROW'S SNIPPER LEVELS\nTrading date: ${String(payload.targetDate ?? 'unavailable')}\nStatus: ${String(payload.status ?? 'BLOCKED')}\nSource: ${String(payload.source ?? 'UNAVAILABLE')}\n${(Array.isArray(payload.records) ? payload.records as Array<Record<string, unknown>> : []).map((record) => `${String(record.symbol)} · Input close date ${String(record.inputDate)}\nFundflow ${String(record.fundFlow)} · CE ${String(record.ceStrike)} @ ₹${String(record.ce)} · PE ${String(record.peStrike)} @ ₹${String(record.pe)}\nSNIPPER ₹${String(record.sniper)}`).join('\n\n') || 'No verified levels generated. No prices were substituted.'}${(Array.isArray(payload.errors) && payload.errors.length ? `\n\nIssues: ${(payload.errors as string[]).join(' · ')}` : '')}\n\nObservation and reference levels only. No orders or fills were created.`
          : item.category === 'DAILY_REPORT'
            ? `NIFTYDESK — DAILY OBSERVATION SUMMARY\nDate: ${String(payload.date ?? '')}\nConfirmed: ${String(payload.confirmed ?? 'n/a')} · Provisional: ${String(payload.provisional ?? 'n/a')}\nObservation only. No orders or fills were created.`
            : item.category === 'AUTHENTICATION_FAILURE'
              ? `NIFTYDESK — UPSTOX AUTHENTICATION BLOCKED\nStatus: ${String(payload.brokerStatus ?? 'unavailable')}\nMonitoring requiring broker data is paused. Reconnect through the existing authorized Upstox login workflow. No orders were placed.`
              : item.category === 'CONNECTION_FAILURE'
                ? `NIFTYDESK — MARKET DATA INTERRUPTION\n${String(payload.reason ?? 'Broker market data is unavailable or stale.')}\nBroker-data observation is blocked. No orders or fills were created.`
                : item.category === 'CONNECTION_RESTORED'
                  ? `NIFTYDESK — MARKET DATA RESTORED\n${String(payload.message ?? 'Fresh synchronized broker data is available again.')}\nObservation has resumed. No order or fill was created during the outage.`
                  : `NIFTYDESK — CONFIRMED ${side || 'SNIPER'} SIGNAL\nStrategy: Dual-Side Sniper\nContract: ${String(payload.symbol ?? '')} ${String(payload.strike ?? '')} ${side}\nExpiry: ${String(payload.expiry ?? '')}\nSniper reference: ₹${String(payload.sniperLevel ?? 'n/a')} · Premium: ₹${String(payload.triggerPrice ?? 'n/a')}\nReason: ${String(payload.confirmationReason ?? payload.reason ?? item.category)}\nConfirmation: ${payload.confirmationTime ? formatIstDateTime(Number(payload.confirmationTime)) : 'n/a'}\nData source: ${String(payload.dataSource ?? 'LIVE_BROKER')}\nMode: OBSERVATION ONLY. No order has been placed.`;
        const result = await (deps.sendTelegram?.(message) ?? sendTelegramMessage(message));
        if (workerLeaseToken) localStore.finishNotification(item.eventId, result.ok, result.status, result.error ?? null, workerLeaseToken, result.retryAfterSeconds);
      })().catch((error) => { monitoringLastError = error instanceof Error ? error.message : 'Telegram dispatch failed.'; });
      if ((!state.config.armed && !hasOpenPosition) || (!marketWindow().open && !hasOpenPosition)) return;
      void runScan(true, false);
    }, workerIntervalMs);
    workerTimer.unref();
    process.once('exit', () => {
      if (workerLeaseToken) {
        try { localStore.setWorkerHealth('niftydesk-algo-worker', process.pid, 'STOPPED', workerLeaseToken, { armed: state.config.armed }); } catch { /* expired owner must not overwrite the current worker heartbeat */ }
        localStore.releaseWorkerLease('niftydesk-algo-worker', workerLeaseToken);
      }
      localStore.close();
    });
  }

  async function buildStatusResponse(): Promise<AlgoStatusResponse> {
    const token = accessToken();
    // Hosted status is read frequently by the shell and Signals page. Do not
    // make that UI wait on three broker profile/funds requests; hosted
    // server-side algo writes are disabled and those details are informational.
    const acct = process.env.VERCEL
      ? cachedAccount
      : token
        ? await refreshAccountSnapshot(false)
        : { hasStaticIp: null, availableMargin: null, accountMask: '' };
    return {
      config: state.config,
      summary: computeSummary(),
      positions: state.positions.slice(0, 100),
      logs: state.logs.slice(0, 120),
      candidates: lastCandidates,
      lastScanAt: state.lastScanAt,
      lastScanNote: state.lastScanNote,
      marketOpen: marketWindow().open,
      istLabel: formatIstNowLabel(),
      hasUpstoxToken: Boolean(token),
      hasStaticIp: acct.hasStaticIp,
      availableMargin: acct.availableMargin,
      accountMask: acct.accountMask,
      pairAutoArmedSymbol: deps.getPairAutoArmedSymbol(),
      durableStorage: !process.env.VERCEL,
      backgroundExecution: !process.env.VERCEL,
      worker: {
        running: workerLeaseOwned,
        browserIndependent: workerLeaseOwned,
        lastScanAt: state.lastScanAt,
        pid: workerLeaseOwned ? process.pid : null,
        storage: localStore ? 'sqlite' : 'unavailable',
      },
    };
  }

  // Routes
  const monitoringAuthorized = (req: Request, res: Response) => {
    if (process.env.VERCEL || !localStore) { res.status(503).json({ error: 'Continuous monitoring requires the authenticated local worker and durable SQLite.' }); return false; }
    const authenticated = isAppConfigured() && isAppAuthenticated(req);
    const localDevelopmentAccess = !isAppConfigured() && process.env.NODE_ENV !== 'production' && isLoopbackRequest(req);
    if (!authenticated && !localDevelopmentAccess) { res.status(401).json({ error: 'Application login required. Configure APP_PASSWORD or access the local development server from loopback.' }); return false; }
    if (!workerLeaseOwned || !workerLeaseToken) { res.status(503).json({ error: 'The local worker lease is unavailable; monitoring controls are fenced.' }); return false; }
    return true;
  };
  app.get('/api/automation/status', (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    const now = new Date(nowSeconds() * 1000);
    const today = istParts(now).date;
    const counts = localStore!.monitoringCounts(today);
    const health = localStore!.monitoringStatus();
    health.schedule = monitoringSettings.schedule;
    const persistedJob = health.lastJob as Record<string, unknown> | null;
    const lastCompletedTask = monitoringLastJob ?? (persistedJob ? `${String(persistedJob.job_type)} ${String(persistedJob.scheduled_at)} (${String(persistedJob.status)})` : null);
    const lastMarketDataAt = localStore!.latestMonitoringCandleTime(today);
    const telegramCredentialsConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim());
    const lastTelegramDelivery = localStore!.notificationHistory(30).find((item) => item.category === 'TELEGRAM_TEST' || item.category === 'CONFIRMED' || item.category === 'DAILY_REPORT' || item.category === 'SNIPPER_FORECAST' || item.category === 'AUTHENTICATION_FAILURE' || item.category === 'CONNECTION_FAILURE' || item.category === 'CONNECTION_RESTORED') ?? null;
    const recentEvents = localStore!.latestMonitoringEvents(30);
    res.set('Cache-Control', 'no-store').json({ ...health, enabled: monitoringSettings.enabled, nextScheduledTask: nextMonitoringJob(now, monitoringSettings), lastJob: lastCompletedTask, lastCompletedTask, lastJobExecution: persistedJob, lastError: monitoringLastError, recentErrors: recentEvents.filter((event) => ['CONNECTION_FAILURE', 'DATA_QUALITY_BLOCK', 'AUTHENTICATION_FAILURE'].includes(String(event.category))).slice(0, 8), tradingMode: state.config.mode, armed: state.config.armed, acceptAllSignals: state.config.acceptAllSignals, killSwitch: state.config.killSwitch, liveTradingEnabled: false, brokerConfigured: Boolean(accessToken()), brokerStatus: monitoringBrokerStatus, telegramConfigured: telegramCredentialsConfigured, telegramCredentialsConfigured, telegramTransportEnabled: process.env.TELEGRAM_ENABLED === 'true', telegramEnabled: monitoringSettings.telegramEnabled, telegramNotificationsEnabled: monitoringSettings.telegramEnabled, snipperForecastTelegramEnabled: monitoringSettings.snipperForecastTelegramEnabled, dailyReportsEnabled: monitoringSettings.dailyReportsEnabled, notificationCategories: monitoringSettings.notificationCategories, telegramConnectionStatus: !telegramCredentialsConfigured || process.env.TELEGRAM_ENABLED !== 'true' ? 'NOT_CONFIGURED_OR_DISABLED' : lastTelegramDelivery?.status === 'DELIVERED' ? 'VERIFIED_BY_DELIVERY' : lastTelegramDelivery?.status === 'FAILED' ? 'LAST_DELIVERY_FAILED' : 'CONFIGURED_NOT_VERIFIED', lastTelegramDelivery, notificationHistory: localStore!.notificationHistory(20), schedulerRunning: workerLeaseOwned && health.scheduler === 'RUNNING', workerHeartbeatAt: health.workerHeartbeatAt, todayConfirmedSignals: counts.confirmed, latestSignals: localStore!.latestMonitoringEvents(8), lastMarketDataAt, dataFreshness: lastMarketDataAt ? Math.max(0, nowSeconds() - lastMarketDataAt) : null, lastScanAt: state.lastScanAt, latestReport: localStore!.monitoringReport(today) ? today : null, reportHistory: localStore!.monitoringReportHistory(30), vercelUnavailable: Boolean(process.env.VERCEL) });
  });
  app.post('/api/automation/snipper-forecast/refresh', async (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    if (!deps.runSnipperForecast) { res.status(503).json({ error: 'The local SNIPPER forecast source is unavailable.' }); return; }
    try {
      const result = await deps.runSnipperForecast();
      if (result.status === 'BLOCKED' || !result.targetDate || !result.records.length) { res.status(422).json(result); return; }
      const eventId = createHash('sha256').update(`snipper-forecast-correction:${result.targetDate}:${JSON.stringify(result.records)}`).digest('hex');
      const payload = { ...result, corrected: true, source: 'HISTORICAL_BROKER', observationOnly: true, ordersCreated: 0, fillsCreated: 0 };
      localStore!.recordMonitoringEvent({ eventId, strategyId: 'snipper_daily_forecast', version: '1.0.0', category: 'SNIPPER_FORECAST', eventTime: nowSeconds(), detectedAt: nowSeconds(), source: 'HISTORICAL_BROKER', payload }, workerLeaseToken!);
      res.json({ ...result, correctionEventId: eventId, ordersCreated: 0, fillsCreated: 0 });
    } catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : 'SNIPPER forecast refresh failed.' }); }
  });
  app.post('/api/automation/start', (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    monitoringSettings = { ...monitoringSettings, enabled: true };
    localStore!.setMonitoringSettings(monitoringSettings as unknown as Record<string, unknown>, workerLeaseToken!);
    res.json({ enabled: true, tradingArmed: state.config.armed, killSwitch: state.config.killSwitch, monitoringOnly: true });
  });
  app.post('/api/automation/stop', (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    monitoringSettings = { ...monitoringSettings, enabled: false };
    localStore!.setMonitoringSettings(monitoringSettings as unknown as Record<string, unknown>, workerLeaseToken!);
    res.json({ enabled: false, tradingArmed: state.config.armed, killSwitch: state.config.killSwitch, monitoringOnly: true });
  });
  app.put('/api/automation/settings', (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    const body = req.body as Partial<MonitoringSettings>;
    const allowedNotificationCategories = new Set(['CONFIRMED_SIGNAL', 'PROVISIONAL_SIGNAL', 'AUTHENTICATION_FAILURE', 'CONNECTION_FAILURE', 'CONNECTION_RESTORED', 'DAILY_REPORT', 'SNIPPER_FORECAST']);
    const allowedStrategyIds = new Set(Object.keys(ALGO_STRATEGY_CATALOG));
    if (body.enabledStrategies !== undefined && (!Array.isArray(body.enabledStrategies) || !body.enabledStrategies.every((id) => typeof id === 'string' && allowedStrategyIds.has(id)))) { res.status(400).json({ error: 'Select strategy IDs from the registered strategy catalog.' }); return; }
    if (body.notificationCategories !== undefined && (!Array.isArray(body.notificationCategories) || !body.notificationCategories.every((category) => typeof category === 'string' && allowedNotificationCategories.has(category)))) { res.status(400).json({ error: 'Select notification categories from the supported list.' }); return; }
    if (body.snipperForecastTelegramEnabled !== undefined && typeof body.snipperForecastTelegramEnabled !== 'boolean') { res.status(400).json({ error: 'snipperForecastTelegramEnabled must be boolean.' }); return; }
    const next = { ...monitoringSettings, ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}), ...(typeof body.telegramEnabled === 'boolean' ? { telegramEnabled: body.telegramEnabled } : {}), ...(typeof body.snipperForecastTelegramEnabled === 'boolean' ? { snipperForecastTelegramEnabled: body.snipperForecastTelegramEnabled } : {}), ...(typeof body.dailyReportsEnabled === 'boolean' ? { dailyReportsEnabled: body.dailyReportsEnabled } : {}), ...(typeof body.provisionalAlerts === 'boolean' ? { provisionalAlerts: body.provisionalAlerts } : {}), ...(Array.isArray(body.notificationCategories) && body.notificationCategories.every((category) => typeof category === 'string' && allowedNotificationCategories.has(category)) ? { notificationCategories: body.notificationCategories } : {}), ...(Array.isArray(body.enabledStrategies) && body.enabledStrategies.every((id) => typeof id === 'string' && /^[a-z0-9_]{1,64}$/.test(id)) ? { enabledStrategies: body.enabledStrategies } : {}) };
    if (body.schedule && (Object.entries(body.schedule).some(([job, time]) => !Object.hasOwn(monitoringSettings.schedule, job) || typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))) { res.status(400).json({ error: 'Invalid IST schedule time or job name.' }); return; }
    monitoringSettings = { ...next, ...(body.schedule ? { schedule: { ...monitoringSettings.schedule, ...body.schedule } } : {}) };
    localStore!.setMonitoringSettings(monitoringSettings as unknown as Record<string, unknown>, workerLeaseToken!);
    res.json({ ...monitoringSettings, tradingArmed: state.config.armed, killSwitch: state.config.killSwitch });
  });
  app.post('/api/automation/health-check', async (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    const token = accessToken(); let broker = 'NOT_CONFIGURED';
    if (token) try { const response = await fetch('https://api.upstox.com/v2/user/profile', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(5000) }); broker = response.ok ? 'AUTHENTICATED' : response.status === 401 ? 'AUTH_INVALID' : `AUTH_HTTP_${response.status}`; } catch { broker = 'AUTH_UNAVAILABLE'; }
    monitoringBrokerStatus = broker;
    res.json({ localWorker: workerLeaseOwned ? 'RUNNING' : 'STOPPED', broker, storage: 'sqlite', monitoringEnabled: monitoringSettings.enabled, tradingArmed: state.config.armed, killSwitch: state.config.killSwitch, liveTradingEnabled: false });
  });
  app.post('/api/automation/report', (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    const date = typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : istParts(new Date(nowSeconds() * 1000)).date;
    try {
      const result = generateMonitoringReport(date);
      res.json({ ok: true, date, report: result.report, eventCount: result.events.length, monitoringOnly: true });
    } catch (error) { res.status(503).json({ error: error instanceof Error ? error.message : 'Report generation failed.' }); }
  });
  app.post('/api/automation/observe-now', async (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    if (!monitoringSettings.enabled) { res.status(409).json({ error: 'Monitoring is disabled.' }); return; }
    await runScan(false, false, true);
    res.json({ ok: true, monitoringOnly: true, candidates: lastCandidates.length, ordersCreated: 0, armed: state.config.armed, killSwitch: state.config.killSwitch });
  });
  app.get('/api/automation/report/:date', (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    const report = localStore!.monitoringReport(String(req.params.date));
    if (!report) { res.status(404).json({ error: 'No persisted monitoring report for that date.' }); return; }
    const format = String(req.query.format ?? 'json');
    if (format === 'csv') { res.type('text/csv').send(report.csv); return; }
    if (format === 'html') { res.type('text/html').send(report.html); return; }
    res.json(report.json);
  });
  app.post('/api/automation/telegram-test', async (req: Request, res: Response) => {
    if (!monitoringAuthorized(req, res)) return;
    const message = 'NiftyDesk Automation Center connected successfully. Observation-only monitoring. Automatic orders disabled.';
    const credentialsConfigured = Boolean(deps.sendTelegram || (process.env.TELEGRAM_ENABLED === 'true' && process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()));
    if (!credentialsConfigured) { res.status(503).json({ ok: false, error: 'Telegram transport is disabled or credentials are not configured in the local server environment.' }); return; }
    const clientRequestId = String(req.get('Idempotency-Key') ?? '').trim();
    if (clientRequestId && !/^[A-Za-z0-9_-]{8,100}$/.test(clientRequestId)) { res.status(400).json({ ok: false, error: 'Invalid idempotency key.' }); return; }
    const requestKey = clientRequestId || randomUUID();
    const eventId = createHash('sha256').update(`telegram-test:${requestKey}`).digest('hex');
    localStore!.recordMonitoringEvent({ eventId, strategyId: 'monitoring', version: '1.0.0', category: 'TELEGRAM_TEST', eventTime: nowSeconds(), detectedAt: nowSeconds(), source: 'SIMULATED', payload: { message, monitoringOnly: true, testRequestId: requestKey } }, workerLeaseToken!);
    const current = localStore!.notificationStatus(eventId);
    if (current?.status === 'DELIVERED') { res.json({ ok: true, status: 200, eventId, deliveryStatus: current.status, deduplicated: true, monitoringOnly: true }); return; }
    if (!localStore!.claimNotification(eventId, workerLeaseToken!)) { res.status(202).json({ ok: false, status: 202, eventId, deliveryStatus: current?.status ?? 'PENDING', retrying: true, monitoringOnly: true }); return; }
    try {
      const result = await (deps.sendTelegram?.(message) ?? sendTelegramMessage(message));
      localStore!.finishNotification(eventId, result.ok, result.status, result.error ?? null, workerLeaseToken!, result.retryAfterSeconds);
      res.status(result.ok ? 200 : result.status === 429 ? 429 : 503).json({ ok: result.ok, status: result.status, eventId, deliveryStatus: localStore!.notificationStatus(eventId)?.status ?? 'UNKNOWN', error: result.error ?? null, monitoringOnly: true });
    } catch (error) {
      try { localStore!.finishNotification(eventId, false, 0, error instanceof Error ? error.message : 'Telegram transport failed.', workerLeaseToken!); } catch { /* preserve original transport failure */ }
      res.status(503).json({ ok: false, status: 0, eventId, error: 'Telegram transport failed; retry is persisted in the notification outbox.', monitoringOnly: true });
    }
  });
  app.get('/api/algo/status', async (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json(await buildStatusResponse());
  });

  app.get('/api/algo/signals', (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json({ source: localStore ? 'sqlite' : 'unavailable', signals: localStore?.listSignals(500) ?? [] });
  });

  app.post('/api/algo/config', async (req: Request, res: Response) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Algo settings cannot be saved on this hosted deployment until durable storage is connected.' });
      return;
    }
    const body = (req.body ?? {}) as Partial<AlgoConfig>;
    const nextSymbols = Array.isArray(body.symbols)
      ? Array.from(new Set(body.symbols.filter((s): s is SymbolId => VALID_SYMBOLS.includes(s as SymbolId))))
      : state.config.symbols;
    const nextStrategies = Array.isArray(body.strategies)
      ? Array.from(new Set(body.strategies.filter((s): s is AlgoStrategyId => ALL_ALGO_STRATEGY_IDS.includes(s as AlgoStrategyId))))
      : state.config.strategies;

    if (nextSymbols.length === 0) {
      res.status(400).json({ error: 'Select at least one index.' });
      return;
    }
    if (nextStrategies.length === 0) {
      res.status(400).json({ error: 'Select at least one strategy.' });
      return;
    }

    const willDisarm = body.armed === false || (body.mode !== undefined && body.mode !== state.config.mode);
    const strategyChanged = nextStrategies.join(',') !== state.config.strategies.join(',');
    const sniperSettingsChanged = body.sniperStrategyMode !== undefined && body.sniperStrategyMode !== state.config.sniperStrategyMode
      || body.sniperExitPolicy !== undefined && body.sniperExitPolicy !== state.config.sniperExitPolicy
      || body.sniperReversalPolicy !== undefined && body.sniperReversalPolicy !== state.config.sniperReversalPolicy;
    const riskLoosened = Number(body.maxDailyLossRs) > state.config.maxDailyLossRs
      || Number(body.dailyProfitLockRs) < state.config.dailyProfitLockRs
      || Number(body.maxTradesPerDay) > state.config.maxTradesPerDay
      || Number(body.maxRiskPerTradeRs) > state.config.maxRiskPerTradeRs
      || Number(body.maxOpenRiskRs) > state.config.maxOpenRiskRs
      || Number(body.maxConcurrentPositions) > state.config.maxConcurrentPositions
      || Number(body.maxConsecutiveLosses) > state.config.maxConsecutiveLosses
      || Number(body.cooldownBarsAfterSl) < state.config.cooldownBarsAfterSl;
    if (state.config.armed && !willDisarm && (strategyChanged || sniperSettingsChanged || riskLoosened)) {
      res.status(409).json({ error: 'Disarm paper automation before changing active strategies, Sniper policies, or loosening risk limits.' });
      return;
    }
    if (state.config.killSwitch && body.killSwitch === false && (state.config.armed || state.positions.some((position) => position.mode === 'paper' && position.status === 'open'))) {
      res.status(409).json({ error: 'Kill switch cannot be cleared while paper automation is armed or a paper position is open.' });
      return;
    }

    const nextMode: AlgoMode =
      body.mode === 'live' ? 'live' : body.mode === 'paper' ? 'paper' : state.config.mode;

    // Switching mode always disarms first so a mode flip can never fire unexpected live orders.
    const modeChanged = nextMode !== state.config.mode;
    state.config = {
      ...state.config,
      mode: nextMode,
      armed: modeChanged || body.armed === false ? false : state.config.armed,
      symbols: nextSymbols,
      strategies: nextStrategies,
      timeframe: body.timeframe === '15m' ? '15m' : body.timeframe === '5m' ? '5m' : state.config.timeframe,
      lots: Math.round(clampNum(body.lots, 1, 25, state.config.lots)),
      maxTradesPerDay: Math.round(clampNum(body.maxTradesPerDay, 1, 25, state.config.maxTradesPerDay)),
      maxDailyLossRs: round2(clampNum(body.maxDailyLossRs, 500, 500000, state.config.maxDailyLossRs)),
      dailyProfitLockRs: round2(clampNum(body.dailyProfitLockRs, 0, 500000, state.config.dailyProfitLockRs)),
      acceptAllSignals: typeof body.acceptAllSignals === 'boolean' ? body.acceptAllSignals : state.config.acceptAllSignals,
      candleCloseConfirm: typeof body.candleCloseConfirm === 'boolean' ? body.candleCloseConfirm : state.config.candleCloseConfirm,
      slBufferPts: round2(clampNum(body.slBufferPts, 0, 40, state.config.slBufferPts)),
      cooldownBarsAfterSl: Math.round(clampNum(body.cooldownBarsAfterSl, 0, 12, state.config.cooldownBarsAfterSl)),
      enabledPatterns: Array.isArray(body.enabledPatterns)
        ? Array.from(new Set(body.enabledPatterns.filter((p): p is string => (ALL_CANDLE_PATTERN_TAGS as readonly string[]).includes(String(p)))))
        : state.config.enabledPatterns,
      maxPremiumPerTradeRs: round2(clampNum(body.maxPremiumPerTradeRs, 1000, 1000000, state.config.maxPremiumPerTradeRs)),
      breakevenAtOneR: typeof body.breakevenAtOneR === 'boolean' ? body.breakevenAtOneR : state.config.breakevenAtOneR,
      entryStartMinutes: Math.round(clampNum(body.entryStartMinutes, 0, 300, state.config.entryStartMinutes)),
      entryCutoffMinutes: Math.round(clampNum(body.entryCutoffMinutes, 30, 360, state.config.entryCutoffMinutes)),
      autoSquareOffMinutes: Math.round(clampNum(body.autoSquareOffMinutes, 60, 372, state.config.autoSquareOffMinutes)),
      brokeragePerTrade: round2(clampNum(body.brokeragePerTrade, 0, 500, state.config.brokeragePerTrade)),
      slippagePoints: round2(clampNum(body.slippagePoints, 0, 10, state.config.slippagePoints)),
      paperCapital: round2(clampNum(body.paperCapital, 10000, 10000000, state.config.paperCapital)),
      riskSizingMode: body.riskSizingMode === 'risk_percent' ? 'risk_percent' : body.riskSizingMode === 'fixed_lot' ? 'fixed_lot' : state.config.riskSizingMode,
      riskPerTradePct: round2(clampNum(body.riskPerTradePct, 0.1, 10, state.config.riskPerTradePct)),
      maxRiskPerTradeRs: round2(clampNum(body.maxRiskPerTradeRs, 500, 1000000, state.config.maxRiskPerTradeRs)),
      maxOpenRiskRs: round2(clampNum(body.maxOpenRiskRs, 500, 2000000, state.config.maxOpenRiskRs)),
      maxConcurrentPositions: Math.round(clampNum(body.maxConcurrentPositions, 1, 10, state.config.maxConcurrentPositions)),
      maxConsecutiveLosses: Math.round(clampNum(body.maxConsecutiveLosses, 1, 25, state.config.maxConsecutiveLosses)),
      killSwitch: typeof body.killSwitch === 'boolean' ? body.killSwitch : state.config.killSwitch,
      sniperStrategyMode: body.sniperStrategyMode === 'AGGRESSIVE' || body.sniperStrategyMode === 'BALANCED' || body.sniperStrategyMode === 'CONSERVATIVE' ? body.sniperStrategyMode : state.config.sniperStrategyMode,
      sniperExitPolicy: body.sniperExitPolicy === 'BREAK_EVEN' || body.sniperExitPolicy === 'TARGET_TRAIL' || body.sniperExitPolicy === 'ATR_TRAIL' || body.sniperExitPolicy === 'SWING_LOW_TRAIL' || body.sniperExitPolicy === 'REVERSAL_EXIT' || body.sniperExitPolicy === 'ORIGINAL_FIXED' ? body.sniperExitPolicy : state.config.sniperExitPolicy,
      sniperReversalPolicy: body.sniperReversalPolicy === 'EXIT_ON_CONFIRMED_REVERSAL' || body.sniperReversalPolicy === 'EXIT_AND_REEVALUATE' || body.sniperReversalPolicy === 'EXIT_ON_OWN_INVALIDATION' || body.sniperReversalPolicy === 'HOLD_EXISTING' ? body.sniperReversalPolicy : state.config.sniperReversalPolicy,
      strategyParams: {
        orbMinutes: Math.round(clampNum(body.strategyParams?.orbMinutes, 15, 60, state.config.strategyParams.orbMinutes)),
        orbVolumeMultiplier: round2(clampNum(body.strategyParams?.orbVolumeMultiplier, 0.8, 2.5, state.config.strategyParams.orbVolumeMultiplier)),
        obDisplacementAtr: round2(clampNum(body.strategyParams?.obDisplacementAtr, 1.0, 2.5, state.config.strategyParams.obDisplacementAtr)),
        sniperSwingLength: Math.round(clampNum(body.strategyParams?.sniperSwingLength, 4, 16, state.config.strategyParams.sniperSwingLength)),
        sniperTargetRR: round2(clampNum(body.strategyParams?.sniperTargetRR, 1.5, 4.0, state.config.strategyParams.sniperTargetRR)),
        sniperRequireEmaFilter:
          typeof body.strategyParams?.sniperRequireEmaFilter === 'boolean'
            ? body.strategyParams.sniperRequireEmaFilter
            : state.config.strategyParams.sniperRequireEmaFilter,
      },
    };
    addLog(
      'info',
      `Updated config: ${state.config.mode.toUpperCase()} mode · ${state.config.symbols.join(', ')} · ${state.config.strategies.map((s) => ALGO_STRATEGY_CATALOG[s].shortName).join(', ')} · ${state.config.timeframe}`
    );
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/arm', async (req: Request, res: Response) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Algo execution needs durable storage and a background worker. Run the persistent local server for paper automation.' });
      return;
    }
    const body = (req.body ?? {}) as { mode?: AlgoMode; confirmed?: boolean };
    const mode: AlgoMode = body.mode === 'live' ? 'live' : 'paper';
    const { open, date } = marketWindow();

    if (state.config.killSwitch) {
      res.status(409).json({ error: 'Kill switch is active. Disarm, close positions, and explicitly clear it in risk settings before arming.' });
      return;
    }

    if (state.riskHaltedDate === date) {
      res.status(409).json({
        error: `Daily loss limit (₹${state.config.maxDailyLossRs}) was already hit today. Reset or raise limit before re-arming.`,
      });
      return;
    }
    if (mode === 'live') {
      if (body.confirmed !== true) {
        res.status(400).json({ error: 'Explicit live trading consent is required before arming.' });
        return;
      }
      if (!accessToken()) {
        res.status(400).json({ error: 'Connect Upstox before arming live auto-execution.' });
        return;
      }
      const acct = await refreshAccountSnapshot(true);
      if (!acct.hasStaticIp) {
        res.status(409).json({ error: 'Register a static IP in Upstox My Apps before enabling live API orders.' });
        return;
      }
      if (!open) {
        res.status(409).json({ error: 'Market session is closed. Switch to Paper Mode or arm during regular market hours (09:15–15:30 IST).' });
        return;
      }
    }

    state.config.mode = mode;
    state.config.armed = true;
    addLog(
      mode === 'live' ? 'risk' : 'info',
      state.profitLockedDate === date
        ? 'PAPER AUTO-TRADING ARMED · Daily target already reached; no more entries today. Scanner resumes next session.'
        : mode === 'live'
        ? `LIVE AUTO-EXECUTION ARMED · Watching ${state.config.symbols.join(', ')} with max loss ₹${state.config.maxDailyLossRs}.`
        : `PAPER AUTO-TRADING ARMED · Watching ${state.config.symbols.join(', ')} using live quotes/candles (no real money).`
    );
    saveState();
    if (open && state.profitLockedDate !== date) void runScan(true, false);
    res.json(await buildStatusResponse());
  });

  // Global kill switch: disarms both unified algoEngine and legacy 5m pairTrading scanner.
  app.post('/api/algo/stop', async (_req: Request, res: Response) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Algo state is not durable on this hosted deployment.' });
      return;
    }
    state.config.armed = false;
    state.config.killSwitch = true;
    deps.stopPairAuto();
    addLog('risk', 'KILL SWITCH · All automated entries stopped across Algo Desk and 5m Pair Watch. Existing broker positions remain in Upstox.');
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/scan-now', async (_req: Request, res: Response) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Algo scans need a persistent server and durable state on this deployment.' });
      return;
    }
    // A manual scan should execute fresh paper signals when paper automation is armed.
    // Live execution remains behind its separate consent and safety gates.
    const allowPaperExecution = isPaperAutoExecutionEligible(
      state.config.mode,
      state.config.armed,
      marketWindow().open
    );
    await runScan(allowPaperExecution, true);
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/simulate-trade', async (req: Request, res: Response) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Paper positions cannot be stored durably on this hosted deployment.' });
      return;
    }
    if (state.config.mode !== 'paper') {
      res.status(409).json({ error: 'Switch to Paper mode before opening a paper test position.' });
      return;
    }
    if (!workerLeaseOwned) {
      res.status(503).json({ error: 'This process does not own the durable PAPER worker lease.' });
      return;
    }
    if (state.config.killSwitch) {
      res.status(409).json({ error: 'Kill switch is active; manual and automatic paper entries are blocked.' });
      return;
    }
    const candidateId = String((req.body as { candidateId?: string })?.candidateId ?? '');
    const candidate = candidateId ? lastCandidates.find((c) => c.id === candidateId) : lastCandidates[0];
    if (!candidate) {
      res.status(404).json({ error: 'No detected signal available. Run Scan Now first.' });
      return;
    }
    if (!candidate.isFresh) {
      res.status(409).json({ error: 'This signal is stale. Run Scan Now during the market session for a fresh paper entry.' });
      return;
    }
    if (state.processedSignalIds.includes(candidate.id)) {
      res.status(409).json({ error: 'This signal was already handled; duplicate paper entry is blocked.' });
      return;
    }
    if (state.positions.some((p) => p.status === 'open' && p.symbol === candidate.symbol)) {
      res.status(409).json({ error: `Close the open ${candidate.symbol} paper position first.` });
      return;
    }
    const { date } = marketWindow();
    const meta = deps.symbols[candidate.symbol];
    const opt = await resolveOption(candidate.symbol, meta, candidate.entrySpot, candidate.optionType, date);
    if (!isBrokerPaperDataEligible(opt.priceSource, opt.quoteFresh) || candidate.source !== 'upstox_live') {
      res.status(409).json({ error: 'Fresh Upstox underlying and option quotes are required for broker-data PAPER trades. Estimated or stale prices are restricted to separate research mode.' });
      return;
    }
    const riskDecision = checkCentralPaperRisk({ dataFresh: true, optionPremium: opt.askPrice, lotSize: opt.lotSize, requestedLots: state.config.lots, symbol: candidate.symbol });
    if (!riskDecision.allowed) {
      res.status(409).json({ error: `Central risk blocked the paper entry: ${riskDecision.reason}` });
      return;
    }
    const qty = opt.lotSize * riskDecision.approvedLots;
    const entryOpt = round2(opt.askPrice + Math.abs(state.config.slippagePoints) * ATM_OPTION_DELTA);
    const pos: AlgoPosition = {
      id: `sim-${randomUUID().slice(0, 8)}`,
      signalId: candidate.id,
      signalVersion: candidate.strategyVersion ?? ALGO_STRATEGY_CATALOG[candidate.strategyId].version,
      configurationFingerprint: strategyConfigFingerprint(state.config, candidate.strategyId),
      sessionDate: date,
      mode: 'paper',
      symbol: candidate.symbol,
      strategyId: candidate.strategyId,
      strategyName: candidate.strategyName,
      direction: candidate.direction,
      optionType: candidate.optionType,
      strike: opt.strike,
      tradingSymbol: opt.tradingSymbol,
      instrumentKey: opt.instrumentKey,
      lotSize: opt.lotSize,
      lots: riskDecision.approvedLots,
      quantity: qty,
      entryTime: Math.floor(Date.now() / 1000),
      entrySpot: candidate.entrySpot,
      currentSpot: candidate.entrySpot,
      entryOptionPrice: entryOpt,
      currentOptionPrice: entryOpt,
      stopSpot: candidate.stopSpot,
      initialStopSpot: candidate.stopSpot,
      targetSpot: candidate.targetSpot,
      breakevenArmed: false,
      status: 'open',
      grossPnlRs: 0,
      brokerageRs: state.config.brokeragePerTrade,
      netPnlRs: -state.config.brokeragePerTrade,
      points: 0,
      rMultiple: 0,
      signalReason: candidate.reason,
      priceSource: opt.priceSource,
      expiry: opt.expiry,
      priceBasis: 'underlying_spot',
      dataSourceClassification: 'LIVE_BROKER',
    };
    state.positions.unshift(pos);
    state.processedSignalIds.push(candidate.id);
    addLog(
      'trade',
      `PAPER TEST ENTRY · ${opt.tradingSymbol} ×${qty} at ₹${entryOpt.toFixed(2)} (${candidate.strategyName}) · Spot SL ${candidate.stopSpot} / Tgt ${candidate.targetSpot}`,
      candidate.symbol,
      candidate.strategyId
    );
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/close-position', async (req: Request, res: Response) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Paper positions cannot be updated durably on this hosted deployment.' });
      return;
    }
    const id = String((req.body as { id?: string })?.id ?? '');
    const pos = state.positions.find((p) => p.id === id && p.status === 'open');
    if (!pos) {
      res.status(404).json({ error: 'Open position not found.' });
      return;
    }
    if (pos.mode === 'live') {
      res.status(400).json({ error: 'Live broker positions must be closed directly in Upstox for safety.' });
      return;
    }
    closePositionRecord(pos, pos.currentSpot, 'manual_close');
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/evaluate-strategies', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { symbol?: SymbolId; timeframe?: string };
    const symbol: SymbolId = VALID_SYMBOLS.includes(body.symbol as SymbolId)
      ? (body.symbol as SymbolId)
      : state.config.symbols[0] ?? 'NIFTY50';
    const timeframe: '5m' | '15m' = body.timeframe === '15m' ? '15m' : '5m';
    const meta = deps.symbols[symbol];

    try {
      const { candles, source } = await deps.getRangeCandles(symbol, timeframe, '1mo');
      if (candles.length < 30) {
        res.status(422).json({ error: `Not enough ${symbol} ${timeframe} history to evaluate strategies.` });
        return;
      }

      const stratParams = buildStrategyParams(state.config);
      stratParams.capital = state.config.paperCapital;
      stratParams.sizingMode = 'fixed_lot';
      const analysis = runStrategyAnalysis(candles, timeframe, stratParams);

      const classify = (trades: number, winRate: number, netPnlRs: number): 'keep' | 'watch' | 'drop' => {
        if (trades >= 3 && winRate >= 50 && netPnlRs > 0) return 'keep';
        if (trades >= 3 && netPnlRs < 0) return 'drop';
        return 'watch';
      };

      const rows: StrategyEvalRow[] = [];
      const coreIds: StrategyId[] = ['vwap_orb', 'order_blocks', 'sniper'];
      for (const id of coreIds) {
        const bt = runBacktest(candles, analysis.signals, stratParams, meta.lotSize, [id]);
        const m = bt.metrics;
        const verdict = classify(m.totalTrades, m.winRate, m.netPnl);
        rows.push({
          strategyId: id,
          strategyName: ALGO_STRATEGY_CATALOG[id].shortName,
          trades: m.totalTrades,
          wins: m.wins,
          losses: m.losses,
          winRate: round2(m.winRate),
          profitFactor: Number.isFinite(m.profitFactor) ? round2(m.profitFactor) : 0,
          netPnlRs: round2(m.netPnl),
          avgR: round2(m.avgRMultiple),
          maxDrawdownPct: round2(m.maxDrawdownPct),
          verdict,
          source,
          candleCount: candles.length,
          note:
            m.totalTrades === 0
              ? 'No signals in window'
              : verdict === 'keep'
              ? 'Positive edge in past data'
              : verdict === 'drop'
              ? 'Negative net P&L — consider removing'
              : 'Low sample or flat edge',
        });
      }

      // Evaluate SNIPPER 15m HLC setups when matching records exist
      const hlcCandles = timeframe === '15m'
        ? candles
        : (await deps.getRangeCandles(symbol, '15m', '1mo')).candles;
      const snipperRecs = deps.getSnipperRecords();
      const hlcReplay = replayHlcSetups(symbol, snipperRecs, hlcCandles, source, '1mo replay');
      const qty = meta.lotSize * state.config.lots;

      for (const setup of hlcReplay.setups) {
        const stratId: AlgoStrategyId =
          setup.setup === 'fundflow-break' ? 'hlc_fundflow' : 'hlc_rejection';
        const resolved = setup.trades.filter((t) => t.outcome !== 'ambiguous');
        const total = resolved.length;
        const wins = setup.wins;
        const losses = setup.losses;
        const winRate = total > 0 ? round2((wins / total) * 100) : 0;
        const grossWin = resolved.filter((t) => t.points > 0).reduce((s, t) => s + t.points, 0);
        const grossLoss = Math.abs(resolved.filter((t) => t.points < 0).reduce((s, t) => s + t.points, 0));
        const pf = grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 3.0 : 0;
        const netPnlRs = round2(setup.netPoints * ATM_OPTION_DELTA * qty - total * state.config.brokeragePerTrade);
        const avgR = total > 0 ? round2(setup.netPoints / Math.max(1, total) / 25) : 0;
        const verdict = classify(total, winRate, netPnlRs);
        rows.push({
          strategyId: stratId,
          strategyName: ALGO_STRATEGY_CATALOG[stratId].shortName,
          trades: total,
          wins,
          losses,
          winRate,
          profitFactor: pf,
          netPnlRs,
          avgR,
          maxDrawdownPct: 0,
          verdict,
          source,
          candleCount: hlcReplay.candleCount,
          note:
            hlcReplay.matchedSessions === 0
              ? 'No matching saved SNIPPER sessions in 1mo window'
              : total === 0
              ? `${hlcReplay.matchedSessions} sessions checked · no triggers`
              : `${hlcReplay.matchedSessions} sessions · Delta-est. opt P&L`,
        });
      }

      rows.sort((a, b) => {
        const order = { keep: 0, watch: 1, drop: 2 };
        if (order[a.verdict] !== order[b.verdict]) return order[a.verdict] - order[b.verdict];
        if (b.winRate !== a.winRate) return b.winRate - a.winRate;
        return b.netPnlRs - a.netPnlRs;
      });

      // Evaluate per-pattern candlestick signal accuracy % on the same real historical window
      const patterns = detectCandlePatterns(candles).filter((p) =>
        (ALL_CANDLE_PATTERN_TAGS as readonly string[]).includes(p.shortTag) && (p.bias === 'bullish' || p.bias === 'bearish')
      );
      const patNames: Record<string, { name: string; optionType: 'CE' | 'PE' }> = {
        'ENG+': { name: 'Bullish Engulfing', optionType: 'CE' },
        'ENG-': { name: 'Bearish Engulfing', optionType: 'PE' },
        'M-STR': { name: 'Morning Star', optionType: 'CE' },
        'E-STR': { name: 'Evening Star', optionType: 'PE' },
        HMR: { name: 'Hammer / Pin Bar', optionType: 'CE' },
        'S-STR': { name: 'Shooting Star', optionType: 'PE' },
      };
      const patBuckets = new Map<string, { wins: number; losses: number; netPoints: number }>();
      for (const tag of ALL_CANDLE_PATTERN_TAGS) {
        patBuckets.set(tag, { wins: 0, losses: 0, netPoints: 0 });
      }
      const slBuf = Math.max(0, state.config.slBufferPts);
      for (const p of patterns) {
        const i = p.barIndex;
        if (i + 2 >= candles.length) continue;
        const bar = candles[i];
        const entry = bar.close;
        const isBull = p.bias === 'bullish';
        const rawRisk = isBull ? entry - bar.low : bar.high - entry;
        const risk = Math.max(8, rawRisk + slBuf);
        const sl = isBull ? entry - risk : entry + risk;
        const tp = isBull ? entry + risk * 1.6 : entry - risk * 1.6;
        let resolved: 'win' | 'loss' | null = null;
        let exitPx = entry;
        for (let k = i + 1; k < Math.min(candles.length, i + 14); k++) {
          const fk = candles[k];
          const slHit = isBull
            ? (state.config.candleCloseConfirm ? fk.close <= sl : fk.low <= sl)
            : (state.config.candleCloseConfirm ? fk.close >= sl : fk.high >= sl);
          const tpHit = isBull ? fk.high >= tp : fk.low <= tp;
          if (slHit) {
            resolved = 'loss';
            exitPx = sl;
            break;
          }
          if (tpHit) {
            resolved = 'win';
            exitPx = tp;
            break;
          }
        }
        if (resolved) {
          const b = patBuckets.get(p.shortTag);
          if (b) {
            if (resolved === 'win') b.wins += 1;
            else b.losses += 1;
            b.netPoints += isBull ? exitPx - entry : entry - exitPx;
          }
        }
      }
      const patternStats: PatternEvalRow[] = ALL_CANDLE_PATTERN_TAGS.map((tag) => {
        const b = patBuckets.get(tag)!;
        const trades = b.wins + b.losses;
        const winRate = trades > 0 ? round2((b.wins / trades) * 100) : 0;
        const verdict: 'keep' | 'watch' | 'drop' =
          trades >= 3 && winRate >= 48 && b.netPoints > 0
            ? 'keep'
            : trades >= 3 && b.netPoints < 0
            ? 'drop'
            : 'watch';
        return {
          tag,
          name: patNames[tag].name,
          optionType: patNames[tag].optionType,
          trades,
          wins: b.wins,
          losses: b.losses,
          winRate,
          netPoints: round2(b.netPoints),
          verdict,
        };
      }).sort((a, b) => b.winRate - a.winRate);

      res.json({
        symbol,
        timeframe,
        source,
        candleCount: candles.length,
        rows,
        patternStats,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Strategy test failed.' });
    }
  });

  app.post('/api/algo/keep-winning', async (req: Request, res: Response) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Algo settings cannot be saved on this hosted deployment until durable storage is connected.' });
      return;
    }
    const raw = (req.body as { strategyIds?: unknown })?.strategyIds;
    const valid = Array.isArray(raw)
      ? Array.from(
          new Set(raw.filter((id): id is AlgoStrategyId => ALL_ALGO_STRATEGY_IDS.includes(id as AlgoStrategyId)))
        )
      : [];
    if (valid.length === 0) {
      res.status(400).json({ error: 'No winning strategies to keep. Select at least one strategy.' });
      return;
    }
    state.config.strategies = valid;
    addLog(
      'info',
      `Pruned weak strategies · Active algo strategies: ${valid.map((s) => ALGO_STRATEGY_CATALOG[s].shortName).join(', ')}.`
    );
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/reset-paper', async (_req: Request, res: Response) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Paper state cannot be reset durably on this hosted deployment.' });
      return;
    }
    res.status(409).json({ error: 'Reset cannot clear paper positions, processed signal IDs, daily loss/profit locks, or kill-switch state. These safeguards remain in the persistent ledger.' });
  });
}
