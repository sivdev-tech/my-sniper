import { readFileSync } from 'node:fs';
import { analyzeSniperPair, backtestSniperPair, DEFAULT_SNIPER_STRATEGY_SETTINGS } from '../src/engine/sniperPair.ts';

const archive = JSON.parse(readFileSync(new URL('../data/historical/sniper-nifty-2026-12-29.json', import.meta.url), 'utf8'));
const series = archive.sources;
const sessionDate = (seconds) => new Date((seconds + 5.5 * 3600) * 1000).toISOString().slice(0, 10);
const session = (candles) => candles.filter((bar) => sessionDate(bar.time) === '2026-12-29');
const base = {
  symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', sniperLevel: 32.9,
  timeframeSeconds: 300, asOfSeconds: Math.floor(Date.now() / 1000), maxStaleSeconds: 1_000_000,
  ce: { symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', optionType: 'CE', instrumentKey: series.ce.instrumentKey, lotSize: 65, source: 'historical', candles: session(series.ce.candles) },
  pe: { symbol: 'NIFTY50', strike: 25400, expiry: '2026-12-29', optionType: 'PE', instrumentKey: series.pe.instrumentKey, lotSize: 65, source: 'historical', candles: session(series.pe.candles) },
  underlying: { symbol: 'NIFTY50', source: 'historical', candles: session(series.underlying.candles) },
};
const ist = (seconds) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(seconds * 1000));
for (const mode of ['AGGRESSIVE', 'BALANCED', 'CONSERVATIVE']) {
  const input = { ...base, settings: { ...DEFAULT_SNIPER_STRATEGY_SETTINGS, strategyMode: mode } };
  const result = analyzeSniperPair(input);
  const replay = backtestSniperPair(result, { lotSize: 65, lots: 1, slippagePoints: 0.1, brokeragePerOrderRs: 30, rewardRisk: 2 });
  const wins = replay.trades.filter((trade) => trade.netPnlRs > 0).length;
  const positive = replay.trades.reduce((sum, trade) => sum + Math.max(0, trade.netPnlRs), 0);
  const negative = Math.abs(replay.trades.reduce((sum, trade) => sum + Math.min(0, trade.netPnlRs), 0));
  let losingStreak = 0, maxLosingStreak = 0;
  for (const trade of replay.trades) { losingStreak = trade.netPnlRs < 0 ? losingStreak + 1 : 0; maxLosingStreak = Math.max(maxLosingStreak, losingStreak); }
  console.log(JSON.stringify({ mode, dataFetchedAt: archive.fetchedAt, session: '2026-12-29 Asia/Kolkata', levelInputs: archive.calculationInputs, readiness: result.readiness, signals: result.signals.map((signal) => ({ type: signal.type, side: signal.optionType, setupDetectedIST: ist(signal.setupDetectedAt), setupCandleIST: ist(signal.setupCandleOpenTime), availableIST: ist(signal.confirmationTime ? signal.confirmationTime : signal.timestamp), delaySeconds: signal.confirmationDelaySeconds, provisional: signal.provisional, price: signal.triggerPrice, stop: signal.invalidationLevel, reason: signal.confirmationReason })), trades: replay.trades.map((trade) => ({ side: trade.optionType, entryIST: ist(trade.entryTime), exitIST: ist(trade.exitTime), entry: trade.entryPrice, exit: trade.exitPrice, exitReason: trade.exitReason, grossRs: trade.grossPnlRs, brokerageRs: trade.feesRs, statutoryRs: trade.statutoryChargesRs, slippageRs: trade.slippageRs, netRs: trade.netPnlRs, mfe: trade.mfePoints, mae: trade.maePoints })), stats: { count: replay.trades.length, winRatePct: replay.winRatePct, profitFactor: negative ? Number((positive / negative).toFixed(3)) : null, expectancyRs: replay.trades.length ? Number((replay.netPnlRs / replay.trades.length).toFixed(2)) : 0, netRs: replay.netPnlRs, maxDrawdownRs: replay.maxDrawdownRs, maxLosingStreak, statutoryTotalRs: replay.totalStatutoryChargesRs }, costModel: 'One 65-unit lot, ₹0.10 adverse slippage each way, ₹30 brokerage per order, NSE statutory estimates separately included in net.' }, null, 2));
}
