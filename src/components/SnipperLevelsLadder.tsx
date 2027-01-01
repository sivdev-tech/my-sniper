import { ArrowDownRight, ArrowUpRight, Minus, Target, ShieldAlert, FlaskConical } from 'lucide-react';
import {
  deriveSnipperRecord,
  SNIPPER_FACTOR,
  SNIPPER_FORMULAS,
  type SnipperFormulaId,
  type SnipperRecord,
} from '../engine/snipper';

export interface FormulaComparisonRow {
  formula: SnipperFormulaId;
  label: string;
  trades: number;
  winRate: number;
  avgRR: number;
  totalR: number;
  netR: number;
  trainR: number;
  holdoutR: number;
  trainTrades: number;
  holdoutTrades: number;
  netPoints: number;
  bothInnerPct: number;
  closeInsidePct: number;
}

export interface SnipperLevelStatsPayload {
  symbol: string;
  formula?: SnipperFormulaId;
  splitDate?: string;
  source: string;
  matched: number;
  lastClose: number | null;
  stats: {
    touchH2: number;
    touchH2Pct: number;
    touchH1: number;
    touchH1Pct: number;
    touchL2: number;
    touchL2Pct: number;
    touchL1: number;
    touchL1Pct: number;
    rejectH1: number;
    rejectL1: number;
    closeInsideOuter: number;
    closeInsideOuterPct: number;
    breakH2Count: number;
    breakH2ToH1: number;
    breakH2ToH1Pct: number;
    breakL2Count: number;
    breakL2ToL1: number;
    breakL2ToL1Pct: number;
  };
  formulaComparison?: FormulaComparisonRow[];
  perDate: Record<
    string,
    {
      dayHigh: number;
      dayLow: number;
      dayClose: number;
      hitH2: boolean;
      hitH1: boolean;
      hitL2: boolean;
      hitL1: boolean;
    }
  >;
}

interface SnipperLevelsLadderProps {
  record: SnipperRecord;
  formula: SnipperFormulaId;
  onFormulaChange: (formula: SnipperFormulaId) => void;
  statsPayload: SnipperLevelStatsPayload | null;
  statsLoading: boolean;
}

const fmt = (n: number, digits = 2) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const fmtR = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}R`;

const FORMULA_ORDER: SnipperFormulaId[] = ['snipper_2611', 'classic_pivot', 'hybrid_2611', 'original_2611'];

export function SnipperLevelsLadder({
  record,
  formula,
  onFormulaChange,
  statsPayload,
  statsLoading,
}: SnipperLevelsLadderProps) {
  const lv = deriveSnipperRecord(record, SNIPPER_FACTOR, formula);
  const formulaMeta = SNIPPER_FORMULAS[formula];
  const centerLabel = lv.centerLabel;
  const centerFullName = centerLabel === 'Pivot' ? 'Classic Pivot (H+L+C)/3' : 'Fundflow Strike';
  const spot = statsPayload?.lastClose ?? record.close;
  const stats = statsPayload?.stats;
  const matched = statsPayload?.matched ?? 0;
  const comparison = statsPayload?.formulaComparison ?? [];
  const strongestHoldout = comparison
    .slice()
    .filter((row) => row.holdoutTrades >= 3)
    .sort((a, b) => b.holdoutR - a.holdoutR)[0] ?? null;
  const bestHoldoutRows = strongestHoldout
    ? comparison.filter((row) => row.holdoutTrades >= 3 && Math.abs(row.holdoutR - strongestHoldout.holdoutR) < 0.05)
    : [];

  const span = Math.max(1, lv.high1 - lv.low1);
  const spotPct = Math.max(0, Math.min(100, ((spot - lv.low1) / span) * 100));

  const zoneInfo =
    spot > lv.high1
      ? {
          title: 'Above H1 (Extended Bullish)',
          tone: 'text-[var(--nd-accent)]',
          bg: 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]/35',
          action: `Watch for H1 (${fmt(lv.high1)}) exhaustion/rejection back inside, or trail existing CE stops tightly.`,
          Icon: ArrowUpRight,
        }
      : spot > lv.high2
      ? {
          title: 'H2 → H1 Bullish Expansion Zone',
          tone: 'text-[var(--nd-accent)]',
          bg: 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]/35',
          action: `Spot is ${fmt(spot - lv.high2)} pts above H2. Upside target H1 (${fmt(lv.high1)}, ${fmt(lv.high1 - spot)} pts away). Invalidation below ${centerLabel} (${fmt(lv.center)}).`,
          Icon: ArrowUpRight,
        }
      : spot >= lv.low2
      ? {
          title: 'Inside L2 – H2 (Neutral Chop Zone)',
          tone: 'text-[var(--nd-amber)]',
          bg: 'bg-[var(--nd-amber-soft)] border-[var(--nd-amber)]/35',
          action: `Wait for a completed 15m close above H2 (${fmt(lv.high2)}, +${fmt(lv.high2 - spot)} pts) for CE or below L2 (${fmt(lv.low2)}, -${fmt(spot - lv.low2)} pts) for PE.`,
          Icon: Minus,
        }
      : spot >= lv.low1
      ? {
          title: 'L2 → L1 Bearish Expansion Zone',
          tone: 'text-[var(--nd-danger)]',
          bg: 'bg-[var(--nd-danger-soft)] border-[#F6C8BF]',
          action: `Spot is ${fmt(lv.low2 - spot)} pts below L2. Downside target L1 (${fmt(lv.low1)}, ${fmt(spot - lv.low1)} pts away). Invalidation above ${centerLabel} (${fmt(lv.center)}).`,
          Icon: ArrowDownRight,
        }
      : {
          title: 'Below L1 (Extended Bearish)',
          tone: 'text-[var(--nd-danger)]',
          bg: 'bg-[var(--nd-danger-soft)] border-[#F6C8BF]',
          action: `Watch for L1 (${fmt(lv.low1)}) rejection back inside, or trail existing PE stops tightly.`,
          Icon: ArrowDownRight,
        };

  const rows = [
    {
      code: 'H1',
          label: formula === 'classic_pivot' ? 'Outer High (R2) / Target 2' : 'H1 target',
      price: lv.high1,
      diff: lv.high1 - lv.center,
      role: 'Exhaustion / Book CE',
      hitText: matched > 0 && stats ? `${stats.touchH1}/${matched} (${stats.touchH1Pct}%)` : '—',
      subHit: stats && stats.touchH1 > 0 ? `Rej ${stats.rejectH1}/${stats.touchH1}` : '',
      color: 'text-[var(--nd-accent)]',
      barColor: 'bg-[#0F766E]',
      emphasis: false,
    },
    {
      code: 'H2',
      label: formula === 'classic_pivot' ? 'Breakout Trigger (R1) / T1' : 'H2 breakout trigger',
      price: lv.high2,
      diff: lv.high2 - lv.center,
      role: '15m Close > H2 → CE',
      hitText: matched > 0 && stats ? `${stats.touchH2}/${matched} (${stats.touchH2Pct}%)` : '—',
      subHit:
        stats && stats.breakH2Count > 0
          ? `→ H1 ${stats.breakH2ToH1}/${stats.breakH2Count} (${stats.breakH2ToH1Pct}%)`
          : '',
      color: 'text-[var(--nd-amber)]',
      barColor: 'bg-[#D97706]',
      emphasis: true,
    },
    {
      code: centerLabel === 'Pivot' ? 'P' : 'FF',
      label: centerFullName,
      price: lv.center,
      diff: 0,
      role: `SNIPPER ${fmt(lv.sniper, 2)}`,
      hitText: 'Center',
      subHit: `±${fmt(lv.high2 - lv.center, 1)} inner`,
      color: 'text-[var(--qa-flow)]',
      barColor: 'bg-[var(--qa-flow)]',
      emphasis: false,
    },
    {
      code: 'L2',
      label: formula === 'classic_pivot' ? 'Breakdown Trigger (S1) / T1' : 'L2 breakdown trigger',
      price: lv.low2,
      diff: lv.low2 - lv.center,
      role: '15m Close < L2 → PE',
      hitText: matched > 0 && stats ? `${stats.touchL2}/${matched} (${stats.touchL2Pct}%)` : '—',
      subHit:
        stats && stats.breakL2Count > 0
          ? `→ L1 ${stats.breakL2ToL1}/${stats.breakL2Count} (${stats.breakL2ToL1Pct}%)`
          : '',
      color: 'text-[var(--nd-amber)]',
      barColor: 'bg-[#D97706]',
      emphasis: true,
    },
    {
      code: 'L1',
      label: formula === 'classic_pivot' ? 'Outer Low (S2) / Target 2' : 'L1 target',
      price: lv.low1,
      diff: lv.low1 - lv.center,
      role: 'Exhaustion / Book PE',
      hitText: matched > 0 && stats ? `${stats.touchL1}/${matched} (${stats.touchL1Pct}%)` : '—',
      subHit: stats && stats.touchL1 > 0 ? `Rej ${stats.rejectL1}/${stats.touchL1}` : '',
      color: 'text-[var(--nd-accent)]',
      barColor: 'bg-[#0F766E]',
      emphasis: false,
    },
  ];

  const ZoneIcon = zoneInfo.Icon;

  return (
    <div className="space-y-4">
      {/* Formula Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs text-[var(--nd-muted)]">
          <FlaskConical className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
          <span className="font-medium text-[var(--nd-ink)]">Level Formula</span>
          <span className="hidden sm:inline text-[var(--nd-muted)]">· Backtested on real 15m sessions</span>
        </div>
        <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-0.5">
          {FORMULA_ORDER.map((fid) => {
            const active = fid === formula;
            return (
              <button
                key={fid}
                type="button"
                onClick={() => onFormulaChange(fid)}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[var(--nd-accent)] text-white'
                    : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                }`}
              >
                {SNIPPER_FORMULAS[fid].shortLabel}
                {fid === 'snipper_2611' ? ' (Selected)' : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Zone Banner */}
      <div className={`rounded-xl border px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${zoneInfo.bg}`}>
        <div className="flex items-start gap-2.5 min-w-0">
          <ZoneIcon className={`w-4 h-4 shrink-0 mt-0.5 ${zoneInfo.tone}`} />
          <div className="min-w-0">
            <div className={`text-sm font-semibold ${zoneInfo.tone}`}>{zoneInfo.title}</div>
            <p className="text-xs text-[var(--nd-body)] mt-0.5">{zoneInfo.action}</p>
          </div>
        </div>
        <div className="text-right font-mono tabular-nums shrink-0">
          <div className="text-[10px] font-sans text-[var(--nd-muted)]">
            {statsPayload?.lastClose ? 'Latest Spot' : 'Prior Close'}
          </div>
          <div className="text-base font-semibold text-[var(--nd-ink)]">{fmt(spot)}</div>
        </div>
      </div>

      {/* Main Price Ladder + Visual Range Gauge */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Ladder Table */}
        <section className="lg:col-span-8 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">
                H1 · H2 · {centerLabel} · L2 · L1 Map
              </h2>
              <p className="text-[11px] text-[var(--nd-muted)]">{formulaMeta.formulaText}</p>
            </div>
            {statsLoading && (
              <span className="text-[11px] text-[var(--nd-muted)] shrink-0">Updating…</span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-b border-[var(--nd-border)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Level</th>
                  <th className="px-3 py-2.5 font-medium text-right">Price</th>
                  <th className="px-3 py-2.5 font-medium text-right">vs {centerLabel}</th>
                  <th className="px-3 py-2.5 font-medium">Rule / Role</th>
                  <th className="px-4 py-2.5 font-medium text-right">
                    {matched > 0 ? `${matched}d Hit Rate` : 'History'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nd-border)]">
                {rows.map((row) => (
                  <tr
                    key={row.code}
                    className={
                      row.code === 'FF'
                        ? 'bg-[var(--qa-flow-soft)] hover:bg-[var(--qa-flow-soft)]'
                        : row.emphasis
                        ? 'bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)]'
                        : 'hover:bg-[var(--nd-surface-hover)]'
                    }
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <span className={`w-1 h-6 rounded-full ${row.barColor}`} />
                        <div>
                          <div className={`font-mono font-bold text-xs ${row.color}`}>{row.code}</div>
                          <div className="text-[10px] text-[var(--nd-muted)]">{row.label}</div>
                        </div>
                      </div>
                    </td>
                    <td className={`px-3 py-3 text-right font-mono tabular-nums font-semibold ${row.color}`}>
                      {fmt(row.price)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--nd-muted)]">
                      {row.diff === 0 ? '0.00' : `${row.diff > 0 ? '+' : ''}${fmt(row.diff)}`}
                    </td>
                    <td className="px-3 py-3 text-[var(--nd-body)] font-medium whitespace-nowrap">
                      {row.role}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-[var(--nd-ink)]">{row.hitText}</div>
                      {row.subHit && (
                        <div className="text-[10px] text-[var(--nd-muted)]">{row.subHit}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: CE / PE Trade Plan + Visual Band Position */}
        <section className="lg:col-span-4 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl p-5 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--nd-ink)]">Execution Playbook</h3>

            <div className="p-3 rounded-lg border border-[var(--qa-bull)]/35 bg-[var(--qa-bull-soft)] space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--qa-bull)]">
                <Target className="w-3.5 h-3.5" />
                Bullish (CE) Setup
              </div>
              <p className="text-[11px] text-[var(--nd-body)] leading-relaxed font-mono tabular-nums">
                Entry: 15m close &gt; <b>{fmt(lv.high2)}</b> (H2)<br />
                Target: <b>{fmt(lv.high1)}</b> (H1) · +{fmt(lv.high1 - lv.high2)} pts<br />
                Stop: <b>{fmt(lv.center)}</b> ({centerLabel})
              </p>
            </div>

            <div className="p-3 rounded-lg border border-[var(--qa-bear)]/35 bg-[var(--qa-bear-soft)] space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--qa-bear)]">
                <ShieldAlert className="w-3.5 h-3.5" />
                Bearish (PE) Setup
              </div>
              <p className="text-[11px] text-[var(--nd-body)] leading-relaxed font-mono tabular-nums">
                Entry: 15m close &lt; <b>{fmt(lv.low2)}</b> (L2)<br />
                Target: <b>{fmt(lv.low1)}</b> (L1) · +{fmt(lv.low2 - lv.low1)} pts<br />
                Stop: <b>{fmt(lv.center)}</b> ({centerLabel})
              </p>
            </div>
          </div>

          {/* Horizontal Band Gauge */}
          <div className="space-y-2 pt-3 border-t border-[var(--nd-border)]">
            <div className="flex items-center justify-between text-[11px] text-[var(--nd-muted)]">
              <span>Spot position inside L1 – H1</span>
              <span className="font-mono text-[var(--nd-ink)] font-semibold">
                {matched > 0 && stats ? `${stats.closeInsideOuterPct}% stay inside` : `${fmt(span, 0)} pt band`}
              </span>
            </div>
            <div className="relative h-3 rounded-full bg-gradient-to-r from-[var(--qa-bear-soft)] via-[var(--qa-bg-secondary)] to-[var(--qa-bull-soft)] border border-[var(--nd-border)]">
              <div
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[var(--qa-text-primary)] border-2 border-[var(--qa-surface)] shadow-sm"
                style={{ left: `${spotPct}%` }}
                title={`Spot ${fmt(spot)}`}
              />
            </div>
            <div className="flex justify-between font-mono text-[10px] tabular-nums text-[var(--nd-muted)]">
              <span>L1 {fmt(lv.low1, 0)}</span>
              <span>
                {centerLabel} {fmt(lv.center, 0)}
              </span>
              <span>H1 {fmt(lv.high1, 0)}</span>
            </div>
          </div>
        </section>
      </div>

      {/* Past Data Formula Comparison Table */}
      {comparison.length > 0 && (
        <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--nd-ink)]">
                Past Data Formula Test ({matched} {statsPayload?.symbol} Sessions)
              </h3>
              <p className="text-[11px] text-[var(--nd-muted)]">
                Rule: first 15m close between H2–H1 (CE) or L2–L1 (PE) → Target H1/L1 · Stop Center · EOD exit. Holdout starts {statsPayload?.splitDate ?? 'mid-month'}.
              </p>
            </div>
            {strongestHoldout ? (
              <span className="text-[11px] text-[var(--nd-accent)] bg-[var(--nd-accent-soft)] border border-[var(--nd-accent)]/35 rounded-md px-2.5 py-1">
                Best holdout: {bestHoldoutRows.map((row) => row.label).join(' / ')} · {fmtR(strongestHoldout.holdoutR)}
              </span>
            ) : (
              <span className="text-[11px] text-[var(--nd-amber)] bg-[var(--nd-amber-soft)] border border-[var(--nd-amber)]/35 rounded-md px-2.5 py-1">
                Holdout needs at least 3 trades before ranking a formula
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-xs text-left">
              <thead className="bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-b border-[var(--nd-border)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Formula</th>
                  <th className="px-3 py-2.5 font-medium text-right">Trades</th>
                  <th className="px-3 py-2.5 font-medium text-right">Win Rate</th>
                  <th className="px-3 py-2.5 font-medium text-right">Avg R:R</th>
                  <th className="px-3 py-2.5 font-medium text-right">Train net R</th>
                  <th className="px-3 py-2.5 font-medium text-right">Holdout net R / n</th>
                  <th className="px-3 py-2.5 font-medium text-right">Net R (after slip)</th>
                  <th className="px-3 py-2.5 font-medium text-right">Whipsaw</th>
                  <th className="px-4 py-2.5 font-medium text-right">Close in L1–H1</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nd-border)] font-mono tabular-nums">
                {comparison.map((row) => {
                  const selected = row.formula === formula;
                  const best = bestHoldoutRows.some((candidate) => candidate.formula === row.formula);
                  return (
                    <tr
                      key={row.formula}
                      onClick={() => onFormulaChange(row.formula)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-[var(--nd-accent-soft)]' : 'hover:bg-[var(--nd-surface-hover)]'
                      }`}
                    >
                      <td className="px-4 py-2.5 font-sans font-medium text-[var(--nd-ink)] whitespace-nowrap">
                        {row.label}
                        {selected && (
                          <span className="ml-2 text-[10px] font-semibold text-[var(--nd-accent)]">Active</span>
                        )}
                        {best && <span className="ml-2 text-[10px] font-semibold text-[var(--nd-accent)]">Best holdout</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--nd-body)]">{row.trades}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[var(--nd-ink)]">
                        {row.winRate}%
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--nd-muted)]">{row.avgRR.toFixed(2)}</td>
                      <td
                        className={`px-3 py-2.5 text-right ${
                          row.trainR >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                        }`}
                      >
                        {fmtR(row.trainR)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold ${
                          row.holdoutR >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                        }`}
                      >
                        {fmtR(row.holdoutR)} / {row.holdoutTrades}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold ${
                          row.netR >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'
                        }`}
                      >
                        {fmtR(row.netR)}{' '}
                        <span className="text-[10px] font-normal text-[var(--nd-muted)]">
                          ({row.netPoints >= 0 ? '+' : ''}
                          {row.netPoints}pt)
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--nd-muted)]">{row.bothInnerPct}%</td>
                      <td className="px-4 py-2.5 text-right text-[var(--nd-ink)]">
                        {row.closeInsidePct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
