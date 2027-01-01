import { useEffect, useMemo, useState } from 'react';
import { Activity, RefreshCw, ShieldAlert } from 'lucide-react';
import { formatIstDateTime } from '../engine/indicators';
import { FUNDFLOW_OPPOSITE_STRATEGY_ID, FUNDFLOW_OPPOSITE_FORMULA_ID } from '../engine/strategyDisplay';

type Phase3Report = {
  sessionDate: string;
  status?: string;
  reason?: string;
  mode?: string;
  rawConfirmations?: number;
  uniqueOpportunities?: number;
  duplicateConfirmationsSuppressed?: number;
  eligibleHypotheticalEntries?: number;
  ceCount?: number;
  peCount?: number;
  metrics?: { netPnlRs: number; winRate: number; profitFactor: number; maxDrawdownRs: number; averageHoldingMinutes: number };
  opportunities?: Array<{ id: string; optionType: 'CE' | 'PE'; state: string; setupIds: string[]; marketStructure: string; entryPremium: number | null; stopPremium: number | null; targetPremium: number | null; rejectionReason: string | null; firstCandleTime: number }>;
  audit?: Array<{ candleTime: number; setupId: string; optionType: 'CE' | 'PE'; structure: string; outcome: string; reason: string }>;
};

type ReplayMode = 'AGGRESSIVE' | 'BALANCED' | 'CONSERVATIVE';
type StopModel = 'FIXED_OPTION_POINTS' | 'OPTION_SWING_LOW' | 'OPTION_ATR' | 'UNDERLYING_H2_L2' | 'FUND_FLOW_INVALIDATION' | 'RETEST_STRUCTURE';
type TargetModel = 'FIXED_PREMIUM_RR' | 'UNDERLYING_LEVEL' | 'BREAK_EVEN_R' | 'SWING_TRAIL' | 'ATR_TRAIL' | 'TARGET_TRAIL';

function money(value: number | undefined) {
  if (!Number.isFinite(value)) return '—';
  return `₹${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function FundFlowPhase3Panel({
  compact = false,
  sessionDate,
  hasPersistedPrep = false,
  prepExpiry,
  prepFundFlow,
}: {
  compact?: boolean;
  sessionDate?: string;
  hasPersistedPrep?: boolean;
  prepExpiry?: string | null;
  prepFundFlow?: number | null;
}) {
  const [report, setReport] = useState<Phase3Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<ReplayMode>('BALANCED');
  const [stopModel, setStopModel] = useState<StopModel>('UNDERLYING_H2_L2');
  const [targetModel, setTargetModel] = useState<TargetModel>('UNDERLYING_LEVEL');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ mode, stopModel, targetModel });
      if (sessionDate) params.set('date', sessionDate);
      const response = await fetch(`/api/strategy/fundflow-phase3?${params.toString()}`, { cache: 'no-store' });
      const body = await response.json().catch(() => ({})) as Phase3Report & { error?: string };
      if (!response.ok) throw new Error(body.reason ?? body.error ?? `Fund Flow replay returned HTTP ${response.status}.`);
      setReport(body);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Fund Flow replay is unavailable.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [sessionDate, mode, stopModel, targetModel]);

  const recent = useMemo(() => (report?.opportunities ?? []).slice(-4).reverse(), [report]);
  const unavailable = report?.status === 'UNAVAILABLE';

  return (
    <section
      className={`${compact ? '' : 'mb-5'} overflow-hidden rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)]`}
      aria-label="Fund Flow opportunity research"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Activity className="h-3.5 w-3.5 shrink-0 text-[var(--nd-accent)]" />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[var(--nd-ink)]">Fund Flow Opposite Premium Sniper</p>
            <p className="text-[10px] text-[var(--nd-muted)] truncate">
              {FUNDFLOW_OPPOSITE_STRATEGY_ID} · {FUNDFLOW_OPPOSITE_FORMULA_ID} · Session {report?.sessionDate ?? sessionDate ?? 'latest'} · Research only
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <label className="sr-only" htmlFor="fundflow-mode">Replay mode</label>
          <select id="fundflow-mode" value={mode} onChange={(e) => setMode(e.target.value as ReplayMode)} className="nd-input rounded px-1.5 py-1 text-[10px] font-medium">
            <option value="AGGRESSIVE">Aggressive</option>
            <option value="BALANCED">Balanced</option>
            <option value="CONSERVATIVE">Conservative</option>
          </select>
          <label className="sr-only" htmlFor="fundflow-stop">Stop model</label>
          <select id="fundflow-stop" value={stopModel} onChange={(e) => setStopModel(e.target.value as StopModel)} className="nd-input max-w-[140px] rounded px-1.5 py-1 text-[10px]">
            <option value="UNDERLYING_H2_L2">H2/L2 invalidation</option>
            <option value="FIXED_OPTION_POINTS">Fixed premium stop</option>
            <option value="OPTION_SWING_LOW">Option swing stop</option>
            <option value="OPTION_ATR">Option ATR stop</option>
            <option value="FUND_FLOW_INVALIDATION">Fund Flow invalidation</option>
            <option value="RETEST_STRUCTURE">Retest structure stop</option>
          </select>
          <label className="sr-only" htmlFor="fundflow-target">Target model</label>
          <select id="fundflow-target" value={targetModel} onChange={(e) => setTargetModel(e.target.value as TargetModel)} className="nd-input max-w-[136px] rounded px-1.5 py-1 text-[10px]">
            <option value="UNDERLYING_LEVEL">Next underlying level</option>
            <option value="FIXED_PREMIUM_RR">Fixed premium R:R</option>
            <option value="BREAK_EVEN_R">Break-even trail</option>
            <option value="SWING_TRAIL">Swing trail</option>
            <option value="ATR_TRAIL">ATR trail</option>
            <option value="TARGET_TRAIL">Target trail</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="nd-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-medium disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>
      {error ? (
        <p className="px-3 py-2.5 text-[11px] text-[var(--nd-danger)]">{error}</p>
      ) : unavailable ? (
        <div className="flex items-start gap-2 px-3 py-2.5 text-[11px] text-[var(--nd-body)]">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--nd-amber)]" />
          <div className="space-y-0.5">
            {hasPersistedPrep ? (
              <>
                <p className="font-medium text-[var(--nd-ink)]">
                  Preparation record exists{sessionDate ? ` for ${sessionDate}` : ''}{prepFundFlow != null ? ` (FF ${prepFundFlow.toLocaleString('en-IN')}` : ''}{prepExpiry ? ` · Expiry ${prepExpiry}` : ''}{prepFundFlow != null ? ')' : ''} — monitored CE/PE contract mapping is pending scheduled validation.
                </p>
                <p className="text-[10px] text-[var(--nd-muted)]">
                  No synchronized SQLite option-pair mapping has been recorded for this session yet. Replay will appear once the monitoring worker captures the active CE/PE pair.
                </p>
              </>
            ) : (
              <p>{report.reason ?? 'Persisted preparation and monitored contract mapping are unavailable for this session.'}</p>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-px bg-[var(--nd-border)] sm:grid-cols-6">
            {[
              ['Raw', report?.rawConfirmations ?? 0],
              ['Unique', report?.uniqueOpportunities ?? 0],
              ['Suppressed', report?.duplicateConfirmationsSuppressed ?? 0],
              ['Eligible', report?.eligibleHypotheticalEntries ?? 0],
              ['CE / PE', `${report?.ceCount ?? 0} / ${report?.peCount ?? 0}`],
              ['Net research', money(report?.metrics?.netPnlRs)],
            ].map(([label, value]) => (
              <div key={String(label)} className="bg-[var(--nd-surface)] px-2.5 py-2">
                <p className="text-[10px] text-[var(--nd-muted)]">{label}</p>
                <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--nd-ink)]">{value}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 text-[10px] text-[var(--nd-muted)]">
            <span>Win rate <b className="font-mono text-[var(--nd-ink)]">{report?.metrics?.winRate ?? 0}%</b></span>
            <span>Profit factor <b className="font-mono text-[var(--nd-ink)]">{report?.metrics?.profitFactor ?? 0}</b></span>
            <span>Max DD <b className="font-mono text-[var(--nd-danger)]">{money(report?.metrics?.maxDrawdownRs)}</b></span>
            <span>Avg hold <b className="font-mono text-[var(--nd-ink)]">{report?.metrics?.averageHoldingMinutes ?? 0}m</b></span>
          </div>
          {!compact && recent.length > 0 && (
            <div className="border-t border-[var(--nd-border)] px-3 py-2">
              <p className="mb-1 text-[10px] font-semibold text-[var(--nd-muted)]">Latest opportunity records</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-[11px]">
                  <thead className="nd-table-head text-[10px]">
                    <tr>
                      <th className="py-1.5 pr-2 font-medium">Time</th>
                      <th className="py-1.5 pr-2 font-medium">Setup</th>
                      <th className="py-1.5 pr-2 font-medium">Structure</th>
                      <th className="py-1.5 pr-2 font-medium">State</th>
                      <th className="py-1.5 pr-2 text-right font-medium">Entry</th>
                      <th className="py-1.5 pr-2 text-right font-medium">SL</th>
                      <th className="py-1.5 text-right font-medium">Target</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((item) => (
                      <tr key={item.id} className="nd-table-row">
                        <td className="py-1.5 pr-2 font-mono text-[var(--nd-muted)]">{formatIstDateTime(item.firstCandleTime)}</td>
                        <td className="py-1.5 pr-2 font-semibold text-[var(--nd-ink)]">{item.optionType} · {item.setupIds.join('/')}</td>
                        <td className="py-1.5 pr-2 text-[var(--nd-muted)]">{item.marketStructure.replaceAll('_', ' ')}</td>
                        <td className={`py-1.5 pr-2 font-medium ${item.state === 'TARGET_REACHED' ? 'text-[var(--nd-accent)]' : item.state === 'STOPPED' || item.state === 'INVALIDATED' ? 'text-[var(--nd-danger)]' : 'text-[var(--nd-amber)]'}`}>{item.state.replaceAll('_', ' ')}</td>
                        <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{item.entryPremium == null ? '—' : money(item.entryPremium)}</td>
                        <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{item.stopPremium == null ? '—' : money(item.stopPremium)}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{item.targetPremium == null ? 'Underlying level' : money(item.targetPremium)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
