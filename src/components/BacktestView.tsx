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
    <div className="space-y-4 nd-reveal">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-3">
        <div>
          <h1
            className="text-lg sm:text-xl font-bold tracking-tight text-[var(--nd-ink)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Backtest Report
          </h1>
          <p className="mt-0.5 text-xs text-[var(--nd-body)]">
            Intraday simulation (15:15 IST auto sq-off) for {symbol} · {params.lots} lot ({params.lots * lotSize} qty) ·{' '}
            {pnlBasis === 'option_est' ? 'ATM Option Est. (0.52Δ)' : 'Spot / Futures (1.0Δ)'}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[11px]">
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
                    ? 'bg-[var(--nd-surface)] text-[var(--nd-accent)] shadow-xs'
                    : 'text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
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
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--nd-accent)] bg-[var(--nd-accent-soft)] border border-[var(--nd-accent)] hover:opacity-90 rounded-lg transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              Send selection to PAPER (disarmed)
            </button>
          )}
          <button
            type="button"
            onClick={() => downloadTradesCsv(trades, symbol)}
            disabled={trades.length === 0}
            className="nd-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export Trades CSV
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] px-3.5 py-2.5 text-[11px] text-[var(--nd-amber)]">
        Research only: strategy performance here has no independent out-of-sample validation. It does not qualify a strategy for automatic activation. The option-estimate view scales price movement by 0.52Δ and subtracts full per-trade brokerage; it is not an actual option OHLC backtest.
      </div>

      <FundFlowPhase3Panel />
      <FundFlowResearchPanel />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-px bg-[var(--nd-border)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
        {[
          {
            label: pnlBasis === 'option_est' ? 'Net P&L (Opt Est.)' : 'Net P&L (Spot)',
            value: formatInr(dispNetPnl),
            sub: `${dispReturnPct >= 0 ? '+' : ''}${dispReturnPct.toFixed(2)}% return`,
            tone: dispNetPnl >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]',
          },
          {
            label: 'Win Rate',
            value: `${metrics.allTradeWinRate.toFixed(1)}%`,
            sub: `${metrics.nonBreakevenWinRate.toFixed(1)}% decisive · ${metrics.wins}W · ${metrics.losses}L · ${metrics.breakevens}BE`,
            tone: 'text-[var(--nd-ink)]',
          },
          {
            label: 'Profit Factor',
            value: displayedLedger.profitFactor.toFixed(2),
            sub: `Avg ${metrics.avgRMultiple >= 0 ? '+' : ''}${metrics.avgRMultiple.toFixed(2)}R`,
            tone:
              metrics.profitFactor >= 1.2
                ? 'text-[var(--nd-accent)]'
                : metrics.profitFactor >= 1
                ? 'text-[var(--nd-amber)]'
                : 'text-[var(--nd-danger)]',
          },
          {
            label: 'Max Drawdown',
            value: `${dispMaxDdPct.toFixed(2)}%`,
            sub: formatInr(dispMaxDdRs),
            tone: 'text-[var(--nd-danger)]',
          },
          {
            label: 'Expectancy',
            value: formatInr(dispExpectancy),
            sub: `Fees ${formatInr(metrics.totalBrokerage)}`,
            tone: dispExpectancy >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]',
          },
          {
            label: 'Trades',
            value: String(metrics.totalTrades),
            sub: `${metrics.avgBarsHeld} bars avg`,
            tone: 'text-[var(--nd-ink)]',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-[var(--nd-surface)] px-3.5 py-2.5">
            <div className="text-[10.5px] text-[var(--nd-muted)]">{kpi.label}</div>
            <div className={`mt-0.5 text-base font-mono font-semibold tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </div>
            <div className="mt-0.5 text-[10px] font-mono text-[var(--nd-muted)] tabular-nums truncate">
              {kpi.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Equity Curve + Risk Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
        <div className="xl:col-span-8 p-4 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xs font-semibold text-[var(--nd-ink)]">Equity Curve</h2>
            <span className="text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
              Base {formatInr(params.capital)}
            </span>
          </div>
          <EquityChart points={dispEquityCurve} startingCapital={params.capital} />
        </div>

        <div className="xl:col-span-4 p-4 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl space-y-3">
          <h2 className="text-xs font-semibold text-[var(--nd-ink)] border-b border-[var(--nd-border)] pb-2">
            Capital &amp; Risk
          </h2>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--nd-body)]">Capital (₹ · Default 50L)</span>
              <input
                type="number"
                min={50000}
                step={100000}
                value={params.capital}
                onChange={(e) => update('capital', Math.max(50000, Number(e.target.value) || 5000000))}
                className="nd-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--nd-body)]">Sizing Mode</span>
              <select
                value={params.sizingMode}
                onChange={(e) =>
                  update('sizingMode', e.target.value as StrategyParameters['sizingMode'])
                }
                className="nd-input w-full px-2 py-1.5 text-xs"
              >
                <option value="fixed_lot">Fixed Lots</option>
                <option value="risk_percent">Risk % Capital</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {params.sizingMode === 'fixed_lot' ? (
              <label className="block space-y-1">
                <span className="text-[11px] text-[var(--nd-body)]">Lots ({params.lots * lotSize} qty)</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={params.lots}
                  onChange={(e) => update('lots', Math.max(1, Number(e.target.value) || 1))}
                  className="nd-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
              </label>
            ) : (
              <label className="block space-y-1">
                <span className="text-[11px] text-[var(--nd-body)]">Risk / Trade (%)</span>
                <input
                  type="number"
                  min={0.25}
                  max={5}
                  step={0.25}
                  value={params.riskPerTradePct}
                  onChange={(e) =>
                    update('riskPerTradePct', Math.max(0.25, Math.min(5, Number(e.target.value) || 1)))
                  }
                  className="nd-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
              </label>
            )}
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--nd-body)]">Brokerage (₹)</span>
              <input
                type="number"
                min={0}
                step={10}
                value={params.brokeragePerTrade}
                onChange={(e) => update('brokeragePerTrade', Math.max(0, Number(e.target.value) || 0))}
                className="nd-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <div className="flex justify-between text-[11px] text-[var(--nd-body)]">
              <span>Slippage</span>
              <span className="font-mono tabular-nums text-[var(--nd-ink)]">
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
              className="w-full accent-[var(--nd-accent)] cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between text-xs text-[var(--nd-body)] pt-0.5 cursor-pointer">
            <span>Move SL to Breakeven at +1R</span>
            <input
              type="checkbox"
              checked={params.breakevenAtOneR}
              onChange={(e) => update('breakevenAtOneR', e.target.checked)}
              className="w-4 h-4 accent-[var(--nd-accent)] rounded cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* Strategy Breakdown */}
      <div className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--nd-border)] flex flex-wrap items-center justify-between gap-2 bg-[var(--nd-surface-muted)]">
          <h2 className="text-xs font-semibold text-[var(--nd-ink)]">Trend Strategy Comparison</h2>
          <span className="text-[10.5px] text-[var(--nd-muted)]">
            Exact parity with Algo Desk rules (SL, Target, Breakeven +1R, Brokerage &amp; Slippage)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-b border-[var(--nd-border)]">
              <tr>
                {onToggleStrategy && (
                  <th className="pl-4 pr-2 py-2 font-medium w-9">On</th>
                )}
                <th className="px-4 py-2 font-medium">Strategy</th>
                <th className="px-3 py-2 font-medium text-right">Trades</th>
                <th className="px-3 py-2 font-medium text-right">Win Rate</th>
                <th className="px-3 py-2 font-medium text-right">Profit Factor</th>
                <th className="px-3 py-2 font-medium text-right">Avg R</th>
                <th className="px-3 py-2 font-medium text-right">
                  {pnlBasis === 'option_est' ? 'Net P&L (Opt Est.)' : 'Net P&L (Spot)'}
                </th>
                <th className="px-4 py-2 font-medium text-right">Algo Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nd-border)] font-mono tabular-nums">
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
                    className={`nd-table-row ${isActive ? '' : 'opacity-50'}`}
                  >
                    {onToggleStrategy && (
                      <td className="pl-4 pr-2 py-2.5">
                        <input
                          type="checkbox"
                          checked={isActive}
                          onChange={() => onToggleStrategy(row.strategyId)}
                          aria-label={`Toggle ${row.name}`}
                          className="w-3.5 h-3.5 accent-[var(--nd-accent)] cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="px-4 py-2.5 font-sans font-semibold text-[var(--nd-ink)]">{row.name}</td>
                    <td className="px-3 py-2.5 text-right text-[var(--nd-body)]">{row.trades}</td>
                    <td className="px-3 py-2.5 text-right text-[var(--nd-ink)]">
                      {row.trades > 0 ? `${rowWinRate.toFixed(1)}%` : '—'}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-medium ${
                        row.trades === 0
                          ? 'text-[var(--nd-muted)]'
                          : rowProfitFactor >= 1.2
                          ? 'text-[var(--nd-accent)]'
                          : rowProfitFactor >= 1
                          ? 'text-[var(--nd-amber)]'
                          : 'text-[var(--nd-danger)]'
                      }`}
                    >
                      {row.trades > 0 ? rowProfitFactor.toFixed(2) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[var(--nd-body)]">
                      {row.trades > 0 ? `${row.avgR >= 0 ? '+' : ''}${row.avgR.toFixed(2)}R` : '—'}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-semibold ${
                        row.trades === 0
                          ? 'text-[var(--nd-muted)]'
                          : rowNet >= 0
                          ? 'text-[var(--nd-accent)]'
                          : 'text-[var(--nd-danger)]'
                      }`}
                    >
                      {row.trades > 0 ? formatInr(rowNet) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-sans">
                      <span className="text-[11px] font-semibold text-[var(--nd-amber)]">Research only</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Trade Ledger */}
      <div className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--nd-border)] flex flex-wrap items-center justify-between gap-2.5 bg-[var(--nd-surface-muted)]">
          <div>
            <h2 className="text-xs font-semibold text-[var(--nd-ink)]">Trade Ledger</h2>
            <p className="text-[11px] text-[var(--nd-muted)]">
              Click any trade to inspect it on the chart.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={strategyFilter}
              onChange={(e) => setStrategyFilter(e.target.value as 'all' | StrategyId)}
              aria-label="Filter by strategy"
              className="nd-input px-2.5 py-1 text-xs cursor-pointer"
            >
              <option value="all">All Trend Strategies</option>
              <option value="vwap_orb">VWAP + Opening Range</option>
              <option value="order_blocks">Trend Order Blocks</option>
              <option value="sniper">Trend Sniper Pullback</option>
            </select>
            <div className="flex items-center p-0.5 bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg">
              {(['all', 'win', 'loss', 'breakeven'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setOutcomeFilter(status)}
                  className={`px-2 py-1 text-[11px] capitalize rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    outcomeFilter === status
                      ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs font-medium'
                      : 'text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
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
            <thead className="sticky top-0 bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-b border-[var(--nd-border)] z-10">
              <tr>
                <th className="px-3.5 py-2 font-medium">Entry (IST)</th>
                <th className="px-3.5 py-2 font-medium">Strategy</th>
                <th className="px-3.5 py-2 font-medium">Side</th>
                <th className="px-3.5 py-2 font-medium text-right">Entry</th>
                <th className="px-3.5 py-2 font-medium text-right">Exit</th>
                <th className="px-3.5 py-2 font-medium text-right">Pts</th>
                <th className="px-3.5 py-2 font-medium text-right">R-Mult</th>
                <th className="px-3.5 py-2 font-medium text-right">Net P&amp;L</th>
                <th className="px-3.5 py-2 font-medium">Outcome</th>
                <th className="px-3.5 py-2 font-medium text-right">View</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nd-border)] font-mono tabular-nums">
              {filteredTrades.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center font-sans text-[var(--nd-muted)]">
                    No trades match the active filters.
                  </td>
                </tr>
              ) : (
                filteredTrades.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => onInspectTrade(t)}
                    className="nd-table-row nd-row-hover cursor-pointer"
                  >
                    <td className="px-3.5 py-2 text-[var(--nd-muted)] whitespace-nowrap">
                      {formatIstDateTime(t.entryTime)}
                    </td>
                    <td className="px-3.5 py-2 font-sans text-[var(--nd-ink)] font-medium whitespace-nowrap">
                      {t.strategyName}
                    </td>
                    <td
                      className={`px-3.5 py-2 font-sans font-semibold whitespace-nowrap ${
                        t.direction === 'long' ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                      }`}
                    >
                      {t.direction === 'long' ? 'Long' : 'Short'}
                    </td>
                    <td className="px-3.5 py-2 text-right text-[var(--nd-ink)]">
                      {formatPrice(t.entryPrice)}
                    </td>
                    <td className="px-3.5 py-2 text-right text-[var(--nd-body)]">
                      {formatPrice(t.exitPrice)}
                    </td>
                    <td
                      className={`px-3.5 py-2 text-right ${
                        t.points >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                      }`}
                    >
                      {t.points >= 0 ? '+' : ''}
                      {t.points.toFixed(1)}
                    </td>
                    <td className="px-3.5 py-2 text-right text-[var(--nd-body)]">
                      {t.rMultiple >= 0 ? '+' : ''}
                      {t.rMultiple.toFixed(2)}R
                    </td>
                    <td
                      className={`px-3.5 py-2 text-right font-semibold ${
                        scaleMoney(t.grossPnl, t.brokerage) >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                      }`}
                    >
                      {formatInr(scaleMoney(t.grossPnl, t.brokerage))}
                    </td>
                    <td className="px-3.5 py-2 font-sans capitalize text-[var(--nd-body)] whitespace-nowrap">
                      {t.outcome}
                    </td>
                    <td className="px-3.5 py-2 text-right">
                      <Crosshair className="w-3.5 h-3.5 inline text-[var(--nd-accent)]" />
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
