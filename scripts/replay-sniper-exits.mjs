import { readFileSync } from 'node:fs';
import { analyzeSniperPair, DEFAULT_SNIPER_STRATEGY_SETTINGS } from '../src/engine/sniperPair.ts';
import { DEFAULT_POSITION_MANAGEMENT_CONFIG, manageSniperPositions } from '../src/engine/sniperPositionManager.ts';

const archive = JSON.parse(readFileSync(new URL('../data/historical/sniper-nifty-2026-12-29.json', import.meta.url), 'utf8'));
const source = archive.sources;
const day = (seconds) => new Date((seconds + 5.5 * 3600) * 1000).toISOString().slice(0, 10);
const session = (series) => series.candles.filter((candle) => day(candle.time) === '2026-12-29');
const ist = (seconds) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(seconds * 1000));
const base = {
  symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', sniperLevel: 32.9,
  timeframeSeconds: 300, asOfSeconds: Math.floor(Date.now() / 1000), maxStaleSeconds: 1_000_000,
  ce: { symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', optionType: 'CE', instrumentKey: source.ce.instrumentKey, lotSize: 65, source: 'historical', candles: session(source.ce) },
  pe: { symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', optionType: 'PE', instrumentKey: source.pe.instrumentKey, lotSize: 65, source: 'historical', candles: session(source.pe) },
  underlying: { symbol: 'NIFTY50', source: 'historical', candles: session(source.underlying) },
};
const profiles = [
  ['original', 'ORIGINAL_FIXED', 'HOLD_EXISTING'],
  ['break-even', 'BREAK_EVEN', 'HOLD_EXISTING'],
  ['target-trail', 'TARGET_TRAIL', 'HOLD_EXISTING'],
  ['momentum-exit', 'REVERSAL_EXIT', 'HOLD_EXISTING'],
  ['confirmed-reversal-exit', 'ORIGINAL_FIXED', 'EXIT_ON_CONFIRMED_REVERSAL'],
  ['exit-and-reevaluate', 'ORIGINAL_FIXED', 'EXIT_AND_REEVALUATE'],
];
const results = [];
for (const mode of ['BALANCED', 'CONSERVATIVE']) {
  const engine = analyzeSniperPair({ ...base, settings: { ...DEFAULT_SNIPER_STRATEGY_SETTINGS, strategyMode: mode } });
  for (const [name, policy, reversalPolicy] of profiles) {
    const replay = manageSniperPositions(engine, { ...DEFAULT_POSITION_MANAGEMENT_CONFIG, policy, reversalPolicy, lotSize: 65, lots: 1, slippagePoints: 0.1, brokeragePerOrderRs: 30 });
    const positive = replay.trades.reduce((sum, trade) => sum + Math.max(0, trade.netPnlRs), 0);
    const negative = Math.abs(replay.trades.reduce((sum, trade) => sum + Math.min(0, trade.netPnlRs), 0));
    results.push({ mode, policy: name, readiness: engine.readiness, signalCount: engine.signals.filter((signal) => !signal.provisional).length, trades: replay.trades.map((trade) => ({ side: trade.side, entryIST: ist(trade.entryTime), exitIST: ist(trade.exitTime), entry: trade.entryPrice, exit: trade.exitPrice, initialStop: trade.initialStop, finalStop: trade.finalStop, stopChanges: trade.stopChanges.map((item) => ({ time: ist(item.time), price: item.price, reason: item.reason })), target1: trade.target1, target2: trade.target2, target1Reached: trade.target1Reached, exitReason: trade.exitReason, mfePoints: trade.mfePoints, maePoints: trade.maePoints, grossRs: trade.grossPnlRs, brokerageRs: trade.brokerageRs, slippageRs: trade.slippageRs, statutoryRs: trade.statutoryChargesRs, netRs: trade.netPnlRs, events: trade.events.map((event) => ({ kind: event.kind, time: ist(event.time), price: event.price, reason: event.reason })) })), openAtArchiveEnd: replay.openPosition ? { side: replay.openPosition.side, entryIST: ist(replay.openPosition.entryTime), entry: replay.openPosition.entryPrice, mark: replay.openPosition.currentPrice, markNetRs: replay.openPosition.unrealizedNetPnlRs, stop: replay.openPosition.currentStop, mfe: replay.openPosition.mfePoints, mae: replay.openPosition.maePoints } : null, blockedSignals: replay.blockedSignals.map((item) => ({ time: ist(item.time), reason: item.reason })), stats: { count: replay.trades.length, grossRs: replay.grossPnlRs, netRs: replay.netPnlRs, winRatePct: replay.winRatePct, profitFactor: negative ? Number((positive / negative).toFixed(3)) : null, expectancyRs: replay.trades.length ? Number((replay.netPnlRs / replay.trades.length).toFixed(2)) : 0, maxDrawdownRs: replay.maxDrawdownRs, costsRs: replay.totalBrokerageRs + replay.totalSlippageRs + replay.totalStatutoryChargesRs }, note: replay.note });
  }
}
console.log(JSON.stringify({ fetchedAt: archive.fetchedAt, session: '2026-12-29 Asia/Kolkata', availableBars: results[0]?.readiness.commonBars, archiveCompleteness: 'Partial: data ends 13:50 IST; later session data unavailable.', snipper: '32.90 from 25500 CE ₹22.80 and 25300 PE ₹43.00', execution: 'one 65-unit lot; ₹0.10 adverse slippage each way; ₹30 brokerage per order; statutory estimates separately; entries and scheduled exits at next candle open; same-candle stops have priority; stops updated at completed candle and applied on next candle.', results }, null, 2));
