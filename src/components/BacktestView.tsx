import { useMemo, useState } from 'react';
import { Download, Crosshair } from 'lucide-react';
import type {
  BacktestResult,
  StrategyId,
  StrategyParameters,
  TradeRecord,
} from '../types/trading';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';
import { EquityChart } from './EquityChart';
import { downloadTradesCsv } from '../utils/csv';
import { FundFlowPhase3Panel } from './FundFlowPhase3Panel';
import { FundFlowResearchPanel } from './FundFlowResearchPanel';

interface BacktestViewProps {
  symbol: string;
  lotSize: number;
  backtest: BacktestResult;
  params: StrategyParameters;
  enabledStrategies?: StrategyId[];
  onToggleStrategy?: (id: StrategyId) => void;
  onParamsChange: (next: StrategyParameters) => void;
  onInspectTrade: (trade: TradeRecord) => void;
  onDeployToAlgo?: () => void;
}

export function BacktestView({
  symbol,
  lotSize,
  backtest,
  params,
  enabledStrategies,
  onToggleStrategy,
  onParamsChange,
  onInspectTrade,
  onDeployToAlgo,
}: BacktestViewProps) {
  const [strategyFilter, setStrategyFilter] = useState<'all' | StrategyId>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'win' | 'loss' | 'breakeven'>('all');
  const [pnlBasis, setPnlBasis] = useState<'option_est' | 'spot'>('option_est');

  const { metrics, trades, equityCurve, byStrategy } = backtest;
  const deltaFactor = pnlBasis === 'option_est' ? 0.52 : 1.0;
  const scaleMoney = (gross: number, brokerage = 0) =>
    pnlBasis === 'option_est' ? gross * deltaFactor - brokerage : gross - brokerage;
  const displayedLedger = useMemo(() => {
    let equity = params.capital;
    let peak = equity;
    let maxDrawdownRs = 0;
    let maxDrawdownPct = 0;
    let grossWinningNet = 0;
    let grossLosingNet = 0;
    const points = equityCurve.length
      ? [{ ...equityCurve[0], equity: params.capital, drawdownPct: 0 }]
      : [];
    for (const trade of trades) {
      const netPnl = pnlBasis === 'option_est'
        ? trade.grossPnl * deltaFactor - trade.brokerage
        : trade.netPnl;
      if (netPnl > 0) grossWinningNet += netPnl;
      else if (netPnl < 0) grossLosingNet += Math.abs(netPnl);
      equity += netPnl;
      peak = Math.max(peak, equity);
      const drawdownRs = peak - equity;
      const drawdownPct = peak > 0 ? drawdownRs / peak * 100 : 0;
      maxDrawdownRs = Math.max(maxDrawdownRs, drawdownRs);
      maxDrawdownPct = Math.max(maxDrawdownPct, drawdownPct);
      points.push({ time: trade.exitTime, equity: Number(equity.toFixed(2)), drawdownPct: Number(drawdownPct.toFixed(2)) });
    }
    return {
      curve: points,
      netPnl: Number((equity - params.capital).toFixed(2)),
      maxDrawdownRs: Number(maxDrawdownRs.toFixed(2)),
      maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
      profitFactor: grossLosingNet > 0 ? grossWinningNet / grossLosingNet : grossWinningNet > 0 ? 9.99 : 0,
    };
  }, [equityCurve, trades, params.capital, pnlBasis, deltaFactor]);
  const dispNetPnl = displayedLedger.netPnl;
  const dispReturnPct = params.capital > 0 ? (dispNetPnl / params.capital) * 100 : 0;
  const dispExpectancy = metrics.totalTrades > 0 ? dispNetPnl / metrics.totalTrades : 0;
  const dispMaxDdRs = displayedLedger.maxDrawdownRs;
  const dispMaxDdPct = displayedLedger.maxDrawdownPct;
  const dispEquityCurve = displayedLedger.curve;

  const filteredTrades = useMemo(() => {
    return trades.filter((t) => {
      if (strategyFilter !== 'all' && t.strategyId !== strategyFilter) return false;
      if (outcomeFilter !== 'all' && t.outcome !== outcomeFilter) return false;
      return true;
    });
  }, [trades, strategyFilter, outcomeFilter]);

  const update = <K extends keyof StrategyParameters>(key: K, value: StrategyParameters[K]) => {
    onParamsChange({ ...params, [key]: value });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#ECEDF0] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
            Backtest Report
          </h1>
          <p className="mt-1 text-sm text-[#7C7E8C]">
            Intraday simulation (15:15 IST auto sq-off) for {symbol} · {params.lots} lot ({params.lots * lotSize} qty) ·{' '}
            {pnlBasis === 'option_est' ? 'ATM Option Est. (0.52Δ)' : 'Spot / Futures (1.0Δ)'}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[11px]">
            {([
              { id: 'option_est' as const, label: 'Option Est. (0.52Δ)' },
              { id: 'spot' as const, label: 'Spot (1.0Δ)' },
            ]).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPnlBasis(opt.id)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  pnlBasis === opt.id
                    ? 'bg-white text-[#008B68] shadow-xs'
                    : 'text-[#667085] hover:text-[#1E2233]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {onDeployToAlgo && (
            <button
              type="button"
              onClick={onDeployToAlgo}
              className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#008B68] bg-[#EBFCF7] border border-[#BFECE0] hover:bg-[#DCF7EF] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Send selection to PAPER (disarmed)
            </button>
          )}
          <button
            type="button"
            onClick={() => downloadTradesCsv(trades, symbol)}
            disabled={trades.length === 0}
            className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#1E2233] bg-white border border-[#ECEDF0] rounded-lg hover:bg-[#F2F4F7] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export Trades CSV
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-[#F6D98A] bg-[#FFF8E8] px-5 py-4 text-xs text-[#7A5600]">
        Research only: strategy performance here has no independent out-of-sample validation. It does not qualify a strategy for automatic activation. The option-estimate view scales price movement by 0.52Δ and subtracts full per-trade brokerage; it is not an actual option OHLC backtest.
      </div>

      <FundFlowPhase3Panel />
      <FundFlowResearchPanel />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-px bg-[#ECEDF0] border border-[#ECEDF0] rounded-xl overflow-hidden">
        {[
          {
            label: pnlBasis === 'option_est' ? 'Net P&L (Opt Est.)' : 'Net P&L (Spot)',
            value: formatInr(dispNetPnl),
            sub: `${dispReturnPct >= 0 ? '+' : ''}${dispReturnPct.toFixed(2)}% return`,
            tone: dispNetPnl >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]',
          },
          {
            label: 'Win Rate',
            value: `${metrics.allTradeWinRate.toFixed(1)}%`,
            sub: `${metrics.nonBreakevenWinRate.toFixed(1)}% decisive · ${metrics.wins}W · ${metrics.losses}L · ${metrics.breakevens}BE`,
            tone: 'text-[#1E2233]',
          },
          {
            label: 'Profit Factor',
            value: displayedLedger.profitFactor.toFixed(2),
            sub: `Avg ${metrics.avgRMultiple >= 0 ? '+' : ''}${metrics.avgRMultiple.toFixed(2)}R`,
            tone:
              metrics.profitFactor >= 1.2
                ? 'text-[#00B386]'
                : metrics.profitFactor >= 1
                ? 'text-[#D97706]'
                : 'text-[#EB5B3C]',
          },
          {
            label: 'Max Drawdown',
            value: `${dispMaxDdPct.toFixed(2)}%`,
            sub: formatInr(dispMaxDdRs),
            tone: 'text-[#EB5B3C]',
          },
          {
            label: 'Expectancy',
            value: formatInr(dispExpectancy),
            sub: `Fees ${formatInr(metrics.totalBrokerage)}`,
            tone: dispExpectancy >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]',
          },
          {
            label: 'Trades',
            value: String(metrics.totalTrades),
            sub: `${metrics.avgBarsHeld} bars avg`,
            tone: 'text-[#1E2233]',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">{kpi.label}</div>
            <div className={`mt-1 text-lg font-mono font-semibold tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </div>
            <div className="mt-0.5 text-[11px] font-mono text-[#7C7E8C] tabular-nums">
              {kpi.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Equity Curve + Risk Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-8 p-5 bg-white border border-[#ECEDF0] rounded-xl flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-[#1E2233]">Equity Curve</h2>
            <span className="text-xs font-mono text-[#7C7E8C] tabular-nums">
              Base {formatInr(params.capital)}
            </span>
          </div>
          <EquityChart points={dispEquityCurve} startingCapital={params.capital} />
        </div>

        <div className="xl:col-span-4 p-5 bg-white border border-[#ECEDF0] rounded-xl space-y-4">
          <h2 className="text-sm font-semibold text-[#1E2233] border-b border-[#ECEDF0] pb-2.5">
            Capital &amp; Risk
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-[#7C7E8C]">Capital (₹ · Default 50L)</span>
              <input
                type="number"
                min={50000}
                step={100000}
                value={params.capital}
                onChange={(e) => update('capital', Math.max(50000, Number(e.target.value) || 5000000))}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#7C7E8C]">Sizing Mode</span>
              <select
                value={params.sizingMode}
                onChange={(e) =>
                  update('sizingMode', e.target.value as StrategyParameters['sizingMode'])
                }
                className="w-full px-2 py-1.5 text-xs bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
              >
                <option value="fixed_lot">Fixed Lots</option>
                <option value="risk_percent">Risk % Capital</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {params.sizingMode === 'fixed_lot' ? (
              <label className="block space-y-1">
                <span className="text-xs text-[#7C7E8C]">Lots ({params.lots * lotSize} qty)</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={params.lots}
                  onChange={(e) => update('lots', Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
                />
              </label>
            ) : (
              <label className="block space-y-1">
                <span className="text-xs text-[#7C7E8C]">Risk / Trade (%)</span>
                <input
                  type="number"
                  min={0.25}
                  max={5}
                  step={0.25}
                  value={params.riskPerTradePct}
                  onChange={(e) =>
                    update('riskPerTradePct', Math.max(0.25, Math.min(5, Number(e.target.value) || 1)))
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
                />
              </label>
            )}
            <label className="block space-y-1">
              <span className="text-xs text-[#7C7E8C]">Brokerage (₹)</span>
              <input
                type="number"
                min={0}
                step={10}
                value={params.brokeragePerTrade}
                onChange={(e) => update('brokeragePerTrade', Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <div className="flex justify-between text-xs text-[#7C7E8C]">
              <span>Slippage</span>
              <span className="font-mono tabular-nums text-[#1E2233]">
                {params.slippagePoints.toFixed(1)} pts
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={6}
              step={0.5}
              value={params.slippagePoints}
              onChange={(e) => update('slippagePoints', Number(e.target.value))}
              className="w-full accent-[#00B386] cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between text-xs text-[#44475B] pt-1 cursor-pointer">
            <span>Move SL to Breakeven at +1R</span>
            <input
              type="checkbox"
              checked={params.breakevenAtOneR}
              onChange={(e) => update('breakevenAtOneR', e.target.checked)}
              className="w-4 h-4 accent-[#00B386] rounded cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* Strategy Breakdown */}
      <div className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#1E2233]">Trend Strategy Comparison</h2>
          <span className="text-[11px] text-[#7C7E8C]">
            Exact parity with Algo Desk rules (SL, Target, Breakeven +1R, Brokerage &amp; Slippage)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0]">
              <tr>
                {onToggleStrategy && (
                  <th className="pl-5 pr-2 py-2.5 font-medium w-10">On</th>
                )}
                <th className="px-5 py-2.5 font-medium">Strategy</th>
                <th className="px-4 py-2.5 font-medium text-right">Trades</th>
                <th className="px-4 py-2.5 font-medium text-right">Win Rate</th>
                <th className="px-4 py-2.5 font-medium text-right">Profit Factor</th>
                <th className="px-4 py-2.5 font-medium text-right">Avg R</th>
                <th className="px-4 py-2.5 font-medium text-right">
                  {pnlBasis === 'option_est' ? 'Net P&L (Opt Est.)' : 'Net P&L (Spot)'}
                </th>
                <th className="px-5 py-2.5 font-medium text-right">Algo Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
              {byStrategy.map((row) => {
                const isActive = !enabledStrategies || enabledStrategies.includes(row.strategyId);
                const strategyTrades = trades.filter((trade) => trade.strategyId === row.strategyId);
                const strategyNet = strategyTrades.map((trade) => scaleMoney(trade.grossPnl, trade.brokerage));
                const rowNet = strategyNet.reduce((sum, value) => sum + value, 0);
                const rowWinningNet = strategyNet.filter((value) => value > params.brokeragePerTrade * 1.25).reduce((sum, value) => sum + value, 0);
                const rowLosingNet = Math.abs(strategyNet.filter((value) => value < -params.brokeragePerTrade * 1.25).reduce((sum, value) => sum + value, 0));
                const rowProfitFactor = rowLosingNet > 0 ? rowWinningNet / rowLosingNet : rowWinningNet > 0 ? 9.99 : 0;
                const rowWinRate = rowWinningNet > 0 || rowLosingNet > 0
                  ? strategyNet.filter((value) => value > params.brokeragePerTrade * 1.25).length /
                    strategyNet.filter((value) => Math.abs(value) > params.brokeragePerTrade * 1.25).length * 100
                  : 0;
                return (
                  <tr
                    key={row.strategyId}
                    className={`hover:bg-[#F8F9FB] ${isActive ? '' : 'opacity-50'}`}
                  >
                    {onToggleStrategy && (
                      <td className="pl-5 pr-2 py-3">
                        <input
                          type="checkbox"
                          checked={isActive}
                          onChange={() => onToggleStrategy(row.strategyId)}
                          aria-label={`Toggle ${row.name}`}
                          className="w-3.5 h-3.5 accent-[#00B386] cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="px-5 py-3 font-sans font-semibold text-[#1E2233]">{row.name}</td>
                    <td className="px-4 py-3 text-right text-[#44475B]">{row.trades}</td>
                    <td className="px-4 py-3 text-right text-[#1E2233]">
                      {row.trades > 0 ? `${rowWinRate.toFixed(1)}%` : '—'}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-medium ${
                        row.trades === 0
                          ? 'text-[#7C7E8C]'
                          : rowProfitFactor >= 1.2
                          ? 'text-[#00B386]'
                          : rowProfitFactor >= 1
                          ? 'text-[#D97706]'
                          : 'text-[#EB5B3C]'
                      }`}
                    >
                      {row.trades > 0 ? rowProfitFactor.toFixed(2) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right text-[#44475B]">
                      {row.trades > 0 ? `${row.avgR >= 0 ? '+' : ''}${row.avgR.toFixed(2)}R` : '—'}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-semibold ${
                        row.trades === 0
                          ? 'text-[#7C7E8C]'
                          : rowNet >= 0
                          ? 'text-[#00B386]'
                          : 'text-[#EB5B3C]'
                      }`}
                    >
                      {row.trades > 0 ? formatInr(rowNet) : '—'}
                    </td>
                    <td className="px-5 py-3 text-right font-sans">
                      <span className="text-[11px] font-semibold text-[#8A6500]">Research only</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Trade Ledger */}
      <div className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#1E2233]">Trade Ledger</h2>
            <p className="text-xs text-[#7C7E8C] mt-0.5">
              Click any trade to inspect it on the chart.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={strategyFilter}
              onChange={(e) => setStrategyFilter(e.target.value as 'all' | StrategyId)}
              aria-label="Filter by strategy"
              className="px-2.5 py-1.5 text-xs bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
            >
              <option value="all">All Trend Strategies</option>
              <option value="vwap_orb">VWAP + Opening Range</option>
              <option value="order_blocks">Trend Order Blocks</option>
              <option value="sniper">Trend Sniper Pullback</option>
            </select>
            <div className="flex items-center p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg">
              {(['all', 'win', 'loss', 'breakeven'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setOutcomeFilter(status)}
                  className={`px-2.5 py-1 text-xs capitalize rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    outcomeFilter === status
                      ? 'bg-white text-[#1E2233] shadow-sm font-medium'
                      : 'text-[#7C7E8C] hover:text-[#1E2233]'
                  }`}
                >
                  {status === 'breakeven' ? 'BE' : status}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0] z-10">
              <tr>
                <th className="px-4 py-2.5 font-medium">Entry (IST)</th>
                <th className="px-4 py-2.5 font-medium">Strategy</th>
                <th className="px-4 py-2.5 font-medium">Side</th>
                <th className="px-4 py-2.5 font-medium text-right">Entry</th>
                <th className="px-4 py-2.5 font-medium text-right">Exit</th>
                <th className="px-4 py-2.5 font-medium text-right">Pts</th>
                <th className="px-4 py-2.5 font-medium text-right">R-Mult</th>
                <th className="px-4 py-2.5 font-medium text-right">Net P&amp;L</th>
                <th className="px-4 py-2.5 font-medium">Outcome</th>
                <th className="px-4 py-2.5 font-medium text-right">View</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
              {filteredTrades.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center font-sans text-[#7C7E8C]">
                    No trades match the active filters.
                  </td>
                </tr>
              ) : (
                filteredTrades.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => onInspectTrade(t)}
                    className="hover:bg-[#F8F9FB] transition-colors cursor-pointer"
                  >
                    <td className="px-4 py-2.5 text-[#7C7E8C] whitespace-nowrap">
                      {formatIstDateTime(t.entryTime)}
                    </td>
                    <td className="px-4 py-2.5 font-sans text-[#1E2233] font-medium whitespace-nowrap">
                      {t.strategyName}
                    </td>
                    <td
                      className={`px-4 py-2.5 font-sans font-semibold whitespace-nowrap ${
                        t.direction === 'long' ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                      }`}
                    >
                      {t.direction === 'long' ? 'Long' : 'Short'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#1E2233]">
                      {formatPrice(t.entryPrice)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#44475B]">
                      {formatPrice(t.exitPrice)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right ${
                        t.points >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                      }`}
                    >
                      {t.points >= 0 ? '+' : ''}
                      {t.points.toFixed(1)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#44475B]">
                      {t.rMultiple >= 0 ? '+' : ''}
                      {t.rMultiple.toFixed(2)}R
                    </td>
                      <td
                        className={`px-4 py-2.5 text-right font-semibold ${
                          scaleMoney(t.grossPnl, t.brokerage) >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                        }`}
                      >
                        {formatInr(scaleMoney(t.grossPnl, t.brokerage))}
                      </td>
                    <td className="px-4 py-2.5 font-sans capitalize text-[#44475B] whitespace-nowrap">
                      {t.outcome}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Crosshair className="w-3.5 h-3.5 inline text-[#00B386]" />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
