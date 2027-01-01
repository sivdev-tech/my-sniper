import { useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Bot,
  Crosshair,
  ShieldCheck,
} from 'lucide-react';
import type { BacktestResult, DailyLevel, HistoryResponse } from '../types/trading';
import { formatInr, formatPrice } from '../engine/indicators';
import { BrandLogo } from './BrandLogo';

interface LandingViewProps {
  history: HistoryResponse | null;
  dailyLevels: DailyLevel[];
  backtest: BacktestResult;
  onNavigate: (
    tab: 'terminal' | 'algo' | 'backtest' | 'snipper' | 'guide' | 'options' | 'data'
  ) => void;
}

export function LandingView({
  history,
  dailyLevels,
  backtest,
  onNavigate,
}: LandingViewProps) {
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const candles = history?.candles ?? [];
  const lastCandle = candles[candles.length - 1] ?? null;
  const firstCandle = candles[0] ?? null;
  const spotChangePct =
    lastCandle && firstCandle && firstCandle.open > 0
      ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100
      : 0;

  const fiveDayHigh = dailyLevels.length > 0 ? Math.max(...dailyLevels.map((d) => d.high)) : null;
  const fiveDayLow = dailyLevels.length > 0 ? Math.min(...dailyLevels.map((d) => d.low)) : null;
  const todayLevel = dailyLevels[0] ?? null;
  const bestStrategy = [...backtest.byStrategy].sort((a, b) => b.netPnl - a.netPnl)[0] ?? null;

  return (
    <div className="min-h-[calc(100vh-3.75rem)] w-full flex flex-col bg-white">
      {/* Full-Width Hero Section */}
      <section className="relative w-full overflow-hidden border-b border-[#ECEDF0] nd-hero-mesh nd-grid-bg">
        <div className="w-full px-5 sm:px-8 lg:px-10 py-12 lg:py-16">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-center nd-reveal">
            <div className="xl:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-3">
                <BrandLogo size={42} />
                <div>
                  <div
                    className="text-lg font-bold tracking-tight text-[#1E2233] leading-none"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    QuantAxis
                  </div>
                  <div className="mt-1 text-xs font-semibold text-[#008B68]">
                    One Platform. Every Market. · Multi-Asset Trading Intelligence
                  </div>
                </div>
              </div>

              <h1
                className="text-4xl sm:text-5xl xl:text-[54px] font-semibold tracking-tight leading-[1.08] text-[#1E2233]"
                style={{ textWrap: 'balance' }}
              >
                Trade index options with clarity, traps &amp; discipline.
              </h1>

              <p className="text-base sm:text-lg text-[#5A6272] leading-relaxed max-w-2xl">
                Multi-pane charts with one-key plain mode, live Option Chain Call/Put OI % bias, automated Bull &amp; Bear liquidity trap markers, SNIPPER level ladders, and disciplined paper-to-live execution.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('terminal')}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
                >
                  Open Terminal
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('algo')}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#1E2233] bg-white border border-[#DDE0E6] hover:border-[#00B386] hover:text-[#008B68] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Bot className="w-4 h-4" />
                  Algo Desk
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('snipper')}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#4338CA] bg-[#F3F5FF] border border-[#DCE2FF] hover:bg-[#E8ECFF] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Crosshair className="w-4 h-4" />
                  SNIPPER Levels
                </button>
              </div>
            </div>

            {/* Right: Hero Visual + Live 5-Day NIFTY Snapshot */}
            <div className="xl:col-span-6 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-7 overflow-hidden rounded-2xl border border-[#DCE2EE] bg-white shadow-sm flex flex-col">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_nifty_terminal_1798118159539.jpg"
                    alt="QuantAxis live candlestick terminal overview"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-full min-h-[250px] w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full min-h-[250px] flex-col items-center justify-center bg-gradient-to-br from-[#F0F7FF] via-white to-[#EBFCF7] p-6 text-center">
                    <BrandLogo size={52} className="mb-3" />
                    <div className="text-sm font-semibold text-[#1E2233]">
                      Multi-Pane Options &amp; Strategy Terminal
                    </div>
                    <div className="mt-1 text-xs text-[#667085]">
                      1 / 2 / 3 / 4 layouts · Plain Mode (E) · Fullscreen (F)
                    </div>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 p-5 bg-white/95 backdrop-blur-xs border border-[#DCE2EE] rounded-2xl shadow-sm flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-[#7C7E8C]">NIFTY 50 Index</div>
                    <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-[#1E2233]">
                      {lastCandle ? formatPrice(lastCandle.close) : '—'}
                    </div>
                  </div>
                  {lastCandle && (
                    <span
                      className={`text-xs font-mono font-semibold tabular-nums rounded-md px-2 py-1 ${
                        spotChangePct >= 0
                          ? 'bg-[#EBFCF7] text-[#008B68]'
                          : 'bg-[#FEF2F0] text-[#C94126]'
                      }`}
                    >
                      {spotChangePct >= 0 ? '+' : ''}
                      {spotChangePct.toFixed(2)}%
                    </span>
                  )}
                </div>

                {/* Clean 5-Day Mini Range Bars */}
                <div className="border-t border-[#E6E9EF] pt-3 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] text-[#7C7E8C]">
                    <span>5-Day High / Low</span>
                    <span className="font-mono tabular-nums font-medium text-[#44475B]">
                      {fiveDayHigh && fiveDayLow ? `${fiveDayLow.toFixed(0)} – ${fiveDayHigh.toFixed(0)}` : '—'}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {dailyLevels.slice(0, 5).map((day) => {
                      const span =
                        fiveDayHigh && fiveDayLow && fiveDayHigh > fiveDayLow
                          ? fiveDayHigh - fiveDayLow
                          : 1;
                      const leftPct = fiveDayLow ? ((day.low - fiveDayLow) / span) * 100 : 0;
                      const widthPct = Math.max(8, (day.rangePts / span) * 100);
                      return (
                        <div key={day.dateKey} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                          <span className="col-span-3 text-[#44475B] truncate font-medium">
                            {day.shortLabel}
                          </span>
                          <div className="col-span-5 h-2 bg-[#EEF0F4] rounded-full relative overflow-hidden">
                            <span
                              className={`absolute top-0 bottom-0 rounded-full ${
                                day.bias === 'bullish' ? 'bg-[#00C493]' : 'bg-[#EB5B3C]'
                              }`}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            />
                          </div>
                          <span className="col-span-4 text-right font-mono tabular-nums text-[10px] text-[#667085]">
                            {day.low.toFixed(0)} · {day.high.toFixed(0)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-[#E6E9EF] pt-3 flex items-center justify-between text-xs">
                  <span className="text-[#7C7E8C]">
                    {todayLevel ? `${todayLevel.label} Range` : 'Session Range'}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-[#1E2233]">
                    {todayLevel ? `${todayLevel.rangePts.toFixed(0)} pts` : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Full-Width Workspace Modules Grid */}
      <section className="w-full bg-[#F8F9FB] py-10 px-5 sm:px-8 lg:px-10 flex-1">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
          <button
            type="button"
            onClick={() => onNavigate('terminal')}
            className="nd-card-lift text-left p-5 bg-white border border-[#E6E9EF] hover:border-[#00B386] rounded-2xl transition-colors flex flex-col justify-between gap-5 cursor-pointer group"
          >
            <div className="space-y-2">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#EBFCF7] text-[#008B68]">
                <Activity className="h-4.5 w-4.5" />
              </div>
              <h2 className="text-base font-semibold text-[#1E2233]">Trading Terminal</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                1/2/3/4 pane charts, click-to-load Option Chain strikes, Call/Put OI % bias, Traps, Plain Mode (E), and Fullscreen (F).
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008B68]">
              Open Terminal
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('algo')}
            className="nd-card-lift text-left p-5 bg-white border border-[#E6E9EF] hover:border-[#00B386] rounded-2xl transition-colors flex flex-col justify-between gap-5 cursor-pointer group"
          >
            <div className="space-y-2">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4338CA]">
                <Bot className="h-4.5 w-4.5" />
              </div>
              <h2 className="text-base font-semibold text-[#1E2233]">Algo Desk</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                Paper-first execution engine with Daily Profit Lock, Max Loss guard, candle-close filter, and live position watch.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4338CA]">
              Open Algo Desk
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('backtest')}
            className="nd-card-lift text-left p-5 bg-white border border-[#E6E9EF] hover:border-[#00B386] rounded-2xl transition-colors flex flex-col justify-between gap-5 cursor-pointer group"
          >
            <div className="space-y-2">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#FFF7ED] text-[#C2410C]">
                <BarChart3 className="h-4.5 w-4.5" />
              </div>
              <h2 className="text-base font-semibold text-[#1E2233]">Backtest Engine</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                Top setup:{' '}
                <span className="font-medium text-[#1E2233]">
                  {bestStrategy ? bestStrategy.name : 'VWAP + ORB'}
                </span>{' '}
                (
                <span
                  className={`font-mono font-semibold ${
                    bestStrategy && bestStrategy.netPnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'
                  }`}
                >
                  {bestStrategy ? formatInr(bestStrategy.netPnl) : '—'}
                </span>
                ), equity curve &amp; ledger.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2410C]">
              View Backtest
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('snipper')}
            className="nd-card-lift text-left p-5 bg-white border border-[#E6E9EF] hover:border-[#00B386] rounded-2xl transition-colors flex flex-col justify-between gap-5 cursor-pointer group"
          >
            <div className="space-y-2">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#F3F5FF] text-[#5367F5]">
                <Crosshair className="h-4.5 w-4.5" />
              </div>
              <h2 className="text-base font-semibold text-[#1E2233]">SNIPPER Levels</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                H2/H1 &amp; L2/L1 breakout ladder synced straight to Terminal charts, with safe delete confirmation and one-click Restore All.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5367F5]">
              Open SNIPPER
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('guide')}
            className="nd-card-lift text-left p-5 bg-white border border-[#E6E9EF] hover:border-[#00B386] rounded-2xl transition-colors flex flex-col justify-between gap-5 cursor-pointer group"
          >
            <div className="space-y-2">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]">
                <BookOpen className="h-4.5 w-4.5" />
              </div>
              <h2 className="text-base font-semibold text-[#1E2233]">Visual Guide</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                Illustrated English + తెలుగు playbook explaining SNIPPER ladders, Bull/Bear traps, OI % rules, and shortcuts.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#047857]">
              Read Guide
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>
        </div>
      </section>

      {/* Quiet Full-Width Footer */}
      <footer className="bg-white border-t border-[#ECEDF0] py-4 px-5 sm:px-8 lg:px-10">
        <div className="w-full flex flex-wrap items-center justify-between gap-4 text-xs text-[#7C7E8C]">
          <div className="inline-flex items-center gap-2 font-semibold text-[#1E2233]">
            <BrandLogo size={18} />
            <span style={{ fontFamily: 'var(--font-display)' }}>QuantAxis</span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#008B68]" />
            <span>NIFTY historical analysis &amp; paper-first algo workspace · Not investment advice</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
