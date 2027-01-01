import { useEffect, useMemo, useState } from 'react';
import { Download, FlaskConical, RefreshCw, ShieldCheck } from 'lucide-react';

type Mode = 'AGGRESSIVE' | 'BALANCED' | 'CONSERVATIVE';
type Session = {
  sessionDate: string;
  status: 'COMPLETE' | 'INCOMPLETE' | 'BLOCKED';
  counts: { spot: number; ce: number; pe: number; synchronized: number };
  expectedCandles: number;
  completenessPercentage: number | null;
  limitation: string | null;
  mapping: { expiry: string; strike: number; lotSize: number } | null;
  sources: string[];
  regime: string | null;
};
type Comparison = { id: string; mode: Mode; tolerance: number; trades: number; wins: number; losses: number; netPnlRs: number | null; winRatePct: number | null; profitFactor: number | null; maxDrawdownRs: number | null; ceTrades: number; peTrades: number };
type Run = { runId: string; createdAt: string; datasetVersion: string; completeSessions: number; incompleteSessions: number; comparisons: Comparison[]; limitations: string[]; trades: Array<{ sessionDate: string; mode: string; tolerance: number; optionType: string; netPnlRs: number; exitReason: string }>; rejectionLedger: Array<{ sessionDate: string; reason: string; optionType: string }> };

const inr = (value: number | null) => value == null ? '—' : `${value >= 0 ? '+' : '-'}₹${Math.abs(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function FundFlowResearchPanel() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [modes, setModes] = useState<Mode[]>(['AGGRESSIVE', 'BALANCED', 'CONSERVATIVE']);
  const [tolerance, setTolerance] = useState(8);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const response = await fetch('/api/research/fundflow/sessions', { cache: 'no-store' });
      if (!response.ok) throw new Error(response.status === 401 ? 'Application login is required.' : `Research data unavailable (${response.status}).`);
      const body = await response.json() as { sessions?: Session[] };
      const next = body.sessions ?? [];
      setSessions(next);
      setSelectedDates((current) => current.length ? current.filter((date) => next.some((session) => session.sessionDate === date)) : next.filter((session) => session.status === 'COMPLETE').map((session) => session.sessionDate));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Research data unavailable.'); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const completeCount = useMemo(() => sessions.filter((session) => session.status === 'COMPLETE').length, [sessions]);
  const runResearch = async () => {
    setRunning(true); setError(null);
    try {
      const response = await fetch('/api/research/fundflow/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionDates: selectedDates, config: { confirmationModes: modes, tolerances: [tolerance] } }) });
      const body = await response.json() as Run & { error?: string };
      if (!response.ok) throw new Error(body.error ?? `Research run failed (${response.status}).`);
      setRun(body);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Research run failed.'); }
    finally { setRunning(false); }
  };

  return (
    <section className="rounded-2xl border border-[#D8E2E4] bg-[#FBFEFD] overflow-hidden">
      <div className="px-5 py-4 border-b border-[#E5ECEC] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 grid h-8 w-8 place-items-center rounded-lg bg-[#0B6B5B] text-white"><FlaskConical className="h-4 w-4" /></div>
          <div><h2 className="text-base font-semibold text-[#173A36]">Actual option research</h2><p className="mt-0.5 text-xs text-[#66807C]">Fund Flow Opposite Premium Sniper · research only · no paper orders</p></div>
        </div>
        <div className="flex items-center gap-2"><span className="rounded-full bg-[#E7F5F0] px-2.5 py-1 text-[11px] font-medium text-[#087A55]"><ShieldCheck className="mr-1 inline h-3 w-3" />Actual broker candles only</span><button type="button" onClick={() => void load()} className="rounded-lg border border-[#D8E2E4] bg-white p-2 text-[#52716C] hover:bg-[#F1F7F5]" title="Refresh research dataset"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button></div>
      </div>
      <div className="px-5 py-4 space-y-4">
        {error && <div className="rounded-lg border border-[#F3C7BE] bg-[#FFF6F3] px-3 py-2 text-xs text-[#A63D2D]">{error}</div>}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <div className="rounded-lg bg-white border border-[#E5ECEC] p-3"><div className="text-[11px] text-[#66807C]">Available sessions</div><div className="mt-1 text-lg font-semibold text-[#173A36]">{sessions.length}</div></div>
          <div className="rounded-lg bg-white border border-[#E5ECEC] p-3"><div className="text-[11px] text-[#66807C]">Complete exact sets</div><div className="mt-1 text-lg font-semibold text-[#087A55]">{completeCount}</div></div>
          <div className="rounded-lg bg-white border border-[#E5ECEC] p-3"><div className="text-[11px] text-[#66807C]">Initial target</div><div className="mt-1 text-lg font-semibold text-[#173A36]">20</div></div>
          <div className="rounded-lg bg-[#FFF8E8] border border-[#F2D595] p-3"><div className="text-[11px] text-[#8B6500]">Evidence status</div><div className="mt-1 text-sm font-semibold text-[#8B6500]">{completeCount < 20 ? 'Insufficient data' : 'Ready for split'}</div></div>
        </div>
        <div className="grid gap-4 lg:grid-cols-[1.15fr_.85fr]">
          <div className="rounded-xl border border-[#E5ECEC] bg-white p-4">
            <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-[#173A36]">Dataset sessions</h3><span className="text-[11px] text-[#66807C]">Select complete sessions</span></div>
            <div className="space-y-2">
              {sessions.length === 0 && !loading && <p className="py-3 text-xs text-[#66807C]">No persisted exact option sessions are available. Forward collection is required.</p>}
              {sessions.map((session) => <label key={session.sessionDate} className="flex items-center justify-between gap-3 rounded-lg border border-[#EEF2F2] px-3 py-2 text-xs hover:bg-[#F8FBFA]"><span className="flex items-center gap-2"><input type="checkbox" checked={selectedDates.includes(session.sessionDate)} disabled={session.status !== 'COMPLETE'} onChange={(event) => setSelectedDates((current) => event.target.checked ? [...current, session.sessionDate] : current.filter((date) => date !== session.sessionDate))} /><span className="font-medium text-[#173A36]">{session.sessionDate}</span><span className="text-[#66807C]">{session.mapping ? `${session.mapping.strike} ${session.mapping.expiry}` : 'mapping unavailable'}</span></span><span className={`rounded-full px-2 py-0.5 text-[10px] ${session.status === 'COMPLETE' ? 'bg-[#E7F5F0] text-[#087A55]' : 'bg-[#FFF1EE] text-[#A63D2D]'}`}>{session.status} · {session.completenessPercentage == null ? '—' : `${session.completenessPercentage}%`}</span></label>)}
            </div>
          </div>
          <div className="rounded-xl border border-[#E5ECEC] bg-white p-4 space-y-3"><h3 className="text-sm font-semibold text-[#173A36]">Research configuration</h3><div><div className="mb-1 text-[11px] text-[#66807C]">Confirmation mode</div><div className="flex flex-wrap gap-2">{(['AGGRESSIVE', 'BALANCED', 'CONSERVATIVE'] as Mode[]).map((mode) => <button key={mode} type="button" onClick={() => setModes((current) => current.includes(mode) ? current.filter((item) => item !== mode) : [...current, mode])} className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium ${modes.includes(mode) ? 'bg-[#0B6B5B] text-white' : 'border border-[#D8E2E4] text-[#52716C]'}`}>{mode[0] + mode.slice(1).toLowerCase()}</button>)}</div></div><label className="block text-[11px] text-[#66807C]">Opposite premium tolerance<select value={tolerance} onChange={(event) => setTolerance(Number(event.target.value))} className="mt-1 w-full rounded-md border border-[#D8E2E4] bg-white px-2 py-1.5 text-xs text-[#173A36]">{[0, 3, 5, 8, 10, 15].map((value) => <option key={value} value={value}>{value} points</option>)}</select></label><button type="button" onClick={() => void runResearch()} disabled={running || selectedDates.length === 0 || modes.length === 0} className="w-full rounded-lg bg-[#0B6B5B] px-3 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{running ? 'Running actual replay…' : 'Run actual option replay'}</button></div>
        </div>
        {run && <div className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold text-[#173A36]">Run {run.runId}</h3><p className="text-[11px] text-[#66807C]">Dataset {run.datasetVersion} · {run.completeSessions} complete · {run.incompleteSessions} incomplete · hypothetical results only</p></div><a href={`/api/research/fundflow/runs/${encodeURIComponent(run.runId)}?format=csv`} className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8E2E4] px-3 py-2 text-[11px] font-semibold text-[#52716C] hover:bg-[#F1F7F5]"><Download className="h-3.5 w-3.5" />CSV</a></div><div className="overflow-x-auto rounded-xl border border-[#E5ECEC] bg-white"><table className="min-w-[760px] w-full text-left text-xs"><thead className="bg-[#F7FAF9] text-[10px] uppercase tracking-wide text-[#66807C]"><tr><th className="px-3 py-2">Mode</th><th className="px-3 py-2">Tol.</th><th className="px-3 py-2">Trades</th><th className="px-3 py-2">Win rate</th><th className="px-3 py-2">Net P&amp;L</th><th className="px-3 py-2">PF</th><th className="px-3 py-2">Max DD</th><th className="px-3 py-2">CE / PE</th></tr></thead><tbody>{run.comparisons.map((item) => <tr key={item.id} className="border-t border-[#EEF2F2]"><td className="px-3 py-2 font-medium text-[#173A36]">{item.mode}</td><td className="px-3 py-2 tabular-nums">{item.tolerance}</td><td className="px-3 py-2 tabular-nums">{item.trades} <span className="text-[#66807C]">({item.wins}W/{item.losses}L)</span></td><td className="px-3 py-2 tabular-nums">{item.winRatePct == null ? '—' : `${item.winRatePct}%`}</td><td className={`px-3 py-2 font-semibold tabular-nums ${item.netPnlRs == null ? 'text-[#66807C]' : item.netPnlRs >= 0 ? 'text-[#087A55]' : 'text-[#A63D2D]'}`}>{inr(item.netPnlRs)}</td><td className="px-3 py-2 tabular-nums">{item.profitFactor == null ? '—' : item.profitFactor.toFixed(2)}</td><td className="px-3 py-2 tabular-nums">{inr(item.maxDrawdownRs)}</td><td className="px-3 py-2 tabular-nums">{item.ceTrades} / {item.peTrades}</td></tr>)}</tbody></table></div><div className="rounded-lg border border-[#F2D595] bg-[#FFF8E8] px-3 py-2 text-[11px] text-[#8B6500]">{run.limitations.join(' ')}</div><details className="rounded-lg border border-[#E5ECEC] bg-white px-3 py-2"><summary className="cursor-pointer text-xs font-medium text-[#173A36]">Rejection ledger ({run.rejectionLedger.length})</summary><div className="mt-2 max-h-40 space-y-1 overflow-auto text-[11px] text-[#66807C]">{run.rejectionLedger.slice(0, 50).map((item, index) => <div key={`${item.sessionDate}-${index}`}><span className="font-medium text-[#173A36]">{item.sessionDate} · {item.optionType}</span> — {item.reason}</div>)}</div></details></div>}
      </div>
    </section>
  );
}
