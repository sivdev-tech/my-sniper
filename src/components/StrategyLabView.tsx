import { RotateCcw, ArrowUpRight } from 'lucide-react';
import {
  DEFAULT_STRATEGY_PARAMS,
  STRATEGY_META,
  type BacktestResult,
  type StrategyId,
  type StrategyParameters,
  type StrategySignal,
} from '../types/trading';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';

interface StrategyLabViewProps {
  params: StrategyParameters;
  onParamsChange: (next: StrategyParameters) => void;
  enabledStrategies: StrategyId[];
  onToggleStrategy: (id: StrategyId) => void;
  backtest: BacktestResult;
  signals: StrategySignal[];
  onInspectSignal: (signal: StrategySignal) => void;
}

const ORDERED_STRATEGIES: StrategyId[] = ['vwap_orb', 'order_blocks', 'sniper'];

export function StrategyLabView({
  params,
  onParamsChange,
  enabledStrategies,
  onToggleStrategy,
  backtest,
  signals,
  onInspectSignal,
}: StrategyLabViewProps) {
  const update = <K extends keyof StrategyParameters>(key: K, value: StrategyParameters[K]) => {
    onParamsChange({ ...params, [key]: value });
  };

  const recentSignals = [...signals].reverse().slice(0, 10);

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-3 nd-reveal">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-2.5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">
            Strategy Lab
          </h1>
          <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
            Tune the three trend-market strategies and compare results live on your loaded candles.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onParamsChange({ ...DEFAULT_STRATEGY_PARAMS })}
          className="nd-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Defaults
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        <div className="xl:col-span-8 space-y-3">
          {ORDERED_STRATEGIES.map((id) => {
            const meta = STRATEGY_META[id];
            const stats = backtest.byStrategy.find((s) => s.strategyId === id);
            const active = enabledStrategies.includes(id);
            const count = signals.filter((s) => s.strategyId === id).length;

            return (
              <div
                key={id}
                className={`nd-card-interactive p-3.5 rounded-xl ${
                  active ? 'border-[var(--nd-accent)]/55' : ''
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <h2 className="text-sm font-semibold text-[var(--nd-ink)]">{meta.name}</h2>
                      <span className="text-[11px] text-[var(--nd-muted)]">
                        {meta.category}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        Target {meta.expectedRR}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--nd-body)] leading-relaxed">{meta.summary}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleStrategy(id)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] border-[var(--nd-accent)]/50'
                        : 'nd-btn-secondary'
                    }`}
                  >
                    {active ? 'Active' : 'Enable'}
                  </button>
                </div>

                <div className="mt-3 pt-3 border-t border-[var(--nd-border)] grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums">
                  <div>
                    <div className="text-[10.5px] font-sans text-[var(--nd-muted)]">Signals</div>
                    <div className="text-sm font-semibold text-[var(--nd-ink)] mt-0.5">{count}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] font-sans text-[var(--nd-muted)]">Win Rate</div>
                    <div className="text-sm font-semibold text-[var(--nd-ink)] mt-0.5">
                      {stats && stats.trades > 0 ? `${stats.winRate.toFixed(1)}%` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10.5px] font-sans text-[var(--nd-muted)]">Profit Factor</div>
                    <div
                      className={`text-sm font-semibold mt-0.5 ${
                        !stats || stats.trades === 0
                          ? 'text-[var(--nd-muted)]'
                          : stats.profitFactor >= 1.2
                          ? 'text-[var(--nd-accent)]'
                          : 'text-[var(--nd-danger)]'
                      }`}
                    >
                      {stats && stats.trades > 0 ? stats.profitFactor.toFixed(2) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10.5px] font-sans text-[var(--nd-muted)]">Avg R</div>
                    <div className="text-sm font-semibold text-[var(--nd-body)] mt-0.5">
                      {stats && stats.trades > 0
                        ? `${stats.avgR >= 0 ? '+' : ''}${stats.avgR.toFixed(2)}R`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10.5px] font-sans text-[var(--nd-muted)]">Net P&amp;L</div>
                    <div
                      className={`text-sm font-semibold mt-0.5 ${
                        !stats || stats.trades === 0
                          ? 'text-[var(--nd-muted)]'
                          : stats.netPnl >= 0
                          ? 'text-[var(--nd-accent)]'
                          : 'text-[var(--nd-danger)]'
                      }`}
                    >
                      {stats && stats.trades > 0 ? formatInr(stats.netPnl) : '—'}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="xl:col-span-4 space-y-3">
          <div className="nd-panel p-3.5 rounded-xl space-y-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--nd-muted)] border-b border-[var(--nd-border)] pb-2">
              Parameters
            </h2>

            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[var(--nd-ink)]">VWAP + Opening Range</div>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[var(--nd-muted)]">
                  <span>Opening Range Window</span>
                  <span className="font-mono tabular-nums text-[var(--nd-ink)]">
                    {params.orbMinutes} min
                  </span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={60}
                  step={15}
                  value={params.orbMinutes}
                  onChange={(e) => update('orbMinutes', Number(e.target.value))}
                  className="w-full accent-[var(--nd-accent)] cursor-pointer"
                />
              </label>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[var(--nd-muted)]">
                  <span>Volume Spike Threshold</span>
                  <span className="font-mono tabular-nums text-[var(--nd-ink)]">
                    {params.orbVolumeMultiplier.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={2.0}
                  step={0.05}
                  value={params.orbVolumeMultiplier}
                  onChange={(e) => update('orbVolumeMultiplier', Number(e.target.value))}
                  className="w-full accent-[var(--nd-accent)] cursor-pointer"
                />
              </label>
            </div>

            <div className="border-t border-[var(--nd-border)] pt-3 space-y-2.5">
              <div className="text-xs font-semibold text-[var(--nd-ink)]">Trend Order Blocks</div>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[var(--nd-muted)]">
                  <span>Displacement (ATR)</span>
                  <span className="font-mono tabular-nums text-[var(--nd-ink)]">
                    {params.obDisplacementAtr.toFixed(1)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={1.0}
                  max={2.4}
                  step={0.1}
                  value={params.obDisplacementAtr}
                  onChange={(e) => update('obDisplacementAtr', Number(e.target.value))}
                  className="w-full accent-[var(--nd-accent)] cursor-pointer"
                />
              </label>
            </div>

            <div className="border-t border-[var(--nd-border)] pt-3 space-y-2.5">
              <div className="text-xs font-semibold text-[var(--nd-ink)]">Trend Sniper Pullback</div>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[var(--nd-muted)]">
                  <span>Swing Lookback</span>
                  <span className="font-mono tabular-nums text-[var(--nd-ink)]">
                    {params.sniperSwingLength} bars
                  </span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={16}
                  step={1}
                  value={params.sniperSwingLength}
                  onChange={(e) => update('sniperSwingLength', Number(e.target.value))}
                  className="w-full accent-[var(--nd-accent)] cursor-pointer"
                />
              </label>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[var(--nd-muted)]">
                  <span>Target R:R</span>
                  <span className="font-mono tabular-nums text-[var(--nd-ink)]">
                    1 : {params.sniperTargetRR.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1.5}
                  max={3.5}
                  step={0.1}
                  value={params.sniperTargetRR}
                  onChange={(e) => update('sniperTargetRR', Number(e.target.value))}
                  className="w-full accent-[var(--nd-accent)] cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-[var(--nd-body)] pt-1 cursor-pointer">
                <span>Require EMA 20 / 50 trend filter</span>
                <input
                  type="checkbox"
                  checked={params.sniperRequireEmaFilter}
                  onChange={(e) => update('sniperRequireEmaFilter', e.target.checked)}
                  className="w-4 h-4 accent-[var(--nd-accent)] rounded cursor-pointer"
                />
              </label>
            </div>
          </div>

          <div className="nd-panel p-3.5 rounded-xl">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--nd-muted)] border-b border-[var(--nd-border)] pb-2">
              Latest Signals
            </h2>
            <div className="divide-y divide-[var(--nd-border)]">
              {recentSignals.slice(0, 6).map((sig) => (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => onInspectSignal(sig)}
                  className="w-full flex items-center justify-between py-2 text-left hover:bg-[var(--nd-surface-hover)] px-1.5 -mx-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={
                          sig.direction === 'long'
                            ? 'font-semibold text-[var(--nd-accent)]'
                            : 'font-semibold text-[var(--nd-danger)]'
                        }
                      >
                        {sig.direction === 'long' ? 'Long' : 'Short'}
                      </span>
                      <span className="text-[var(--nd-ink)] font-medium">{sig.strategyName}</span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--nd-muted)] tabular-nums mt-0.5">
                      {formatIstDateTime(sig.time)} · {formatPrice(sig.entryPrice)}
                    </div>
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nd-muted)]" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
