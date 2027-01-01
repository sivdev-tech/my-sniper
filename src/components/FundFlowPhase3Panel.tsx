import { useEffect, useMemo, useState } from 'react';
import { Activity, RefreshCw, ShieldAlert } from 'lucide-react';
import { formatIstDateTime } from '../engine/indicators';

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

export function FundFlowPhase3Panel({ compact = false, sessionDate }: { compact?: boolean; sessionDate?: string }) {
  const [report, setReport] = useState<Phase3Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<ReplayMode>('BALANCED');
  const [stopModel, setStopModel] = useState<StopModel>('UNDERLYING_H2_L2');
  const [targetModel, setTargetModel] = useState<TargetModel>('UNDERLYING_LEVEL');

  const load = async () => {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ mode, stopModel, targetModel });
      if (sessionDate) params.set('date', sessionDate);
      const query = `?${params.toString()}`;
      const response = await fetch(`/api/strategy/fundflow-phase3${query}`, { cache: 'no-store' });
      const body = await response.json() as Phase3Report;
      if (!response.ok) throw new Error(body.reason ?? 'Fund Flow replay is unavailable.');
      setReport(body);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Fund Flow replay is unavailable.');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [sessionDate, mode, stopModel, targetModel]);

  const recent = useMemo(() => (report?.opportunities ?? []).slice(-4).reverse(), [report]);
  const unavailable = report?.status === 'UNAVAILABLE';
  return (
    <section className={`${compact ? 'mx-2 mb-2' : 'mb-5'} overflow-hidden rounded-xl border border-[#D8E5E1] bg-[#F8FCFB]`} aria-label="Fund Flow Phase 3 research">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D8E5E1] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Activity className="h-4 w-4 shrink-0 text-[#008B68]" />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[#1E2233]">Fund Flow opportunity engine</p>
            <p className="text-[10px] text-[#667085]">Actual option candles · research only · {report?.sessionDate ?? sessionDate ?? 'latest session'}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <label className="sr-only" htmlFor="fundflow-mode">Replay mode</label>
          <select id="fundflow-mode" value={mode} onChange={(event) => setMode(event.target.value as ReplayMode)} className="rounded-md border border-[#C9D8D4] bg-white px-1.5 py-1 text-[10px] font-semibold text-[#344054]">
            <option value="AGGRESSIVE">Aggressive</option><option value="BALANCED">Balanced</option><option value="CONSERVATIVE">Conservative</option>
          </select>
          <label className="sr-only" htmlFor="fundflow-stop">Stop model</label>
          <select id="fundflow-stop" value={stopModel} onChange={(event) => setStopModel(event.target.value as StopModel)} className="max-w-[150px] rounded-md border border-[#C9D8D4] bg-white px-1.5 py-1 text-[10px] text-[#344054]">
            <option value="UNDERLYING_H2_L2">H2/L2 invalidation</option><option value="FIXED_OPTION_POINTS">Fixed premium stop</option><option value="OPTION_SWING_LOW">Option swing stop</option><option value="OPTION_ATR">Option ATR stop</option><option value="FUND_FLOW_INVALIDATION">Fund Flow invalidation</option><option value="RETEST_STRUCTURE">Retest structure stop</option>
          </select>
          <label className="sr-only" htmlFor="fundflow-target">Target model</label>
          <select id="fundflow-target" value={targetModel} onChange={(event) => setTargetModel(event.target.value as TargetModel)} className="max-w-[140px] rounded-md border border-[#C9D8D4] bg-white px-1.5 py-1 text-[10px] text-[#344054]">
            <option value="UNDERLYING_LEVEL">Next underlying level</option><option value="FIXED_PREMIUM_RR">Fixed premium R:R</option><option value="BREAK_EVEN_R">Break-even trail</option><option value="SWING_TRAIL">Swing trail</option><option value="ATR_TRAIL">ATR trail</option><option value="TARGET_TRAIL">Target trail</option>
          </select>
          <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1 rounded-md border border-[#C9D8D4] bg-white px-2 py-1 text-[10px] font-semibold text-[#344054] disabled:opacity-50">
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>
      {error ? <p className="px-3 py-3 text-[11px] text-[#B42318]">{error}</p> : unavailable ? <div className="flex items-start gap-2 px-3 py-3 text-[11px] text-[#667085]"><ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" /><span>{report.reason ?? 'Exact preparation and contracts are unavailable.'}</span></div> : (
        <>
          <div className="grid grid-cols-2 gap-px bg-[#D8E5E1] sm:grid-cols-6">
            {[
              ['Raw', report?.rawConfirmations ?? 0],
              ['Unique', report?.uniqueOpportunities ?? 0],
              ['Suppressed', report?.duplicateConfirmationsSuppressed ?? 0],
              ['Eligible', report?.eligibleHypotheticalEntries ?? 0],
              ['CE / PE', `${report?.ceCount ?? 0} / ${report?.peCount ?? 0}`],
              ['Net research', money(report?.metrics?.netPnlRs)],
            ].map(([label, value]) => <div key={label} className="bg-white px-2.5 py-2"><p className="text-[9px] text-[#667085]">{label}</p><p className="mt-0.5 text-xs font-semibold tabular-nums text-[#1E2233]">{value}</p></div>)}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-[10px] text-[#667085]">
            <span>Win rate <b className="text-[#1E2233]">{report?.metrics?.winRate ?? 0}%</b></span>
            <span>Profit factor <b className="text-[#1E2233]">{report?.metrics?.profitFactor ?? 0}</b></span>
            <span>Max DD <b className="text-[#B42318]">{money(report?.metrics?.maxDrawdownRs)}</b></span>
            <span>Avg hold <b className="text-[#1E2233]">{report?.metrics?.averageHoldingMinutes ?? 0}m</b></span>
          </div>
          {!compact && recent.length > 0 && <div className="border-t border-[#D8E5E1] px-3 py-2"><p className="mb-1 text-[10px] font-semibold text-[#667085]">Latest opportunity records</p><div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-[10px]"><thead className="text-[#667085]"><tr><th className="py-1 pr-2">Time</th><th className="py-1 pr-2">Setup</th><th className="py-1 pr-2">Structure</th><th className="py-1 pr-2">State</th><th className="py-1 pr-2">Entry</th><th className="py-1 pr-2">SL</th><th className="py-1">Target</th></tr></thead><tbody>{recent.map((item) => <tr key={item.id} className="border-t border-[#EDF2F0]"><td className="py-1.5 pr-2 font-mono text-[#667085]">{formatIstDateTime(item.firstCandleTime)}</td><td className="py-1.5 pr-2 font-semibold text-[#1E2233]">{item.optionType} · {item.setupIds.join('/')}</td><td className="py-1.5 pr-2 text-[#667085]">{item.marketStructure.replaceAll('_', ' ')}</td><td className={`py-1.5 pr-2 font-semibold ${item.state === 'TARGET_REACHED' ? 'text-[#008B68]' : item.state === 'STOPPED' || item.state === 'INVALIDATED' ? 'text-[#B42318]' : 'text-[#D97706]'}`}>{item.state.replaceAll('_', ' ')}</td><td className="py-1.5 pr-2">{item.entryPremium == null ? '—' : money(item.entryPremium)}</td><td className="py-1.5 pr-2">{item.stopPremium == null ? '—' : money(item.stopPremium)}</td><td className="py-1.5">{item.targetPremium == null ? 'Underlying level' : money(item.targetPremium)}</td></tr>)}</tbody></table></div></div>}
        </>
      )}
    </section>
  );
}
