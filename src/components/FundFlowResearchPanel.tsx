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
    <section className="nd-panel rounded-xl overflow-hidden nd-reveal">
      <div className="px-4 py-3 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 grid h-7 w-7 place-items-center rounded-lg bg-[var(--nd-accent)] text-white"><FlaskConical className="h-3.5 w-3.5" /></div>
          <div><h2 className="text-sm font-semibold text-[var(--nd-ink)]">Actual Option-Premium Research</h2><p className="mt-0.5 text-[11px] text-[var(--nd-muted)]">Fund Flow Opposite Premium Sniper (snipper_2611, +8) · actual CE/PE 5m candles only · separate from estimated spot/delta backtest &amp; paper ledger</p></div>
        </div>
        <div className="flex items-center gap-2"><span className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface)] px-2 py-1 text-[11px] font-medium text-[var(--nd-accent)]"><ShieldCheck className="mr-1 inline h-3 w-3" />Actual broker candles only</span><button type="button" onClick={() => void load()} className="nd-btn-secondary p-1.5 rounded-md cursor-pointer" title="Refresh research dataset"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /></button></div>
      </div>
      <div className="px-4 py-3 space-y-3">
        {error && <div className="rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] px-3 py-2 text-xs text-[var(--nd-danger)]">{error}</div>}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <div className="nd-card-interactive rounded-lg p-2.5"><div className="text-[10.5px] text-[var(--nd-muted)]">Available sessions</div><div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-[var(--nd-ink)]">{sessions.length}</div></div>
          <div className="nd-card-interactive rounded-lg p-2.5"><div className="text-[10.5px] text-[var(--nd-muted)]">Complete exact sets</div><div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-[var(--nd-accent)]">{completeCount}</div></div>
          <div className="nd-card-interactive rounded-lg p-2.5"><div className="text-[10.5px] text-[var(--nd-muted)]">Initial target</div><div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-[var(--nd-ink)]">20</div></div>
          <div className="rounded-lg bg-[var(--nd-amber-soft)] border border-[var(--nd-amber)]/35 p-2.5"><div className="text-[10.5px] text-[var(--nd-amber)]">Evidence status</div><div className="mt-1 text-sm font-semibold text-[var(--nd-amber)]">{completeCount < 20 ? 'Insufficient data' : 'Ready for split'}</div></div>
        </div>
        <div className="grid gap-3 lg:grid-cols-[1.15fr_.85fr]">
          <div className="nd-panel rounded-lg p-3">
            <div className="mb-2 flex items-center justify-between"><h3 className="text-xs font-semibold text-[var(--nd-ink)]">Dataset sessions</h3><span className="text-[10.5px] text-[var(--nd-muted)]">Select complete sessions</span></div>
            <div className="space-y-1.5">
              {sessions.length === 0 && !loading && <p className="py-3 text-xs text-[var(--nd-muted)]">No persisted exact option sessions are available. Forward collection is required.</p>}
              {sessions.map((session) => <label key={session.sessionDate} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--nd-border)] px-2.5 py-1.5 text-xs hover:bg-[var(--nd-surface-hover)] cursor-pointer transition-colors"><span className="flex items-center gap-2"><input type="checkbox" checked={selectedDates.includes(session.sessionDate)} disabled={session.status !== 'COMPLETE'} onChange={(event) => setSelectedDates((current) => event.target.checked ? [...current, session.sessionDate] : current.filter((date) => date !== session.sessionDate))} /><span className="font-medium font-mono text-[var(--nd-ink)]">{session.sessionDate}</span><span className="text-[var(--nd-muted)]">{session.mapping ? `${session.mapping.strike} ${session.mapping.expiry}` : 'mapping unavailable'}</span></span><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${session.status === 'COMPLETE' ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'}`}>{session.status} · {session.completenessPercentage == null ? '—' : `${session.completenessPercentage}%`}</span></label>)}
            </div>
          </div>
          <div className="nd-panel rounded-lg p-3 space-y-2.5"><h3 className="text-xs font-semibold text-[var(--nd-ink)]">Research configuration</h3><div><div className="mb-1 text-[10.5px] text-[var(--nd-muted)]">Confirmation mode</div><div className="flex flex-wrap gap-1.5">{(['AGGRESSIVE', 'BALANCED', 'CONSERVATIVE'] as Mode[]).map((mode) => <button key={mode} type="button" onClick={() => setModes((current) => current.includes(mode) ? current.filter((item) => item !== mode) : [...current, mode])} className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${modes.includes(mode) ? 'bg-[var(--nd-accent)] text-white' : 'nd-btn-secondary'}`}>{mode[0] + mode.slice(1).toLowerCase()}</button>)}</div></div><label className="block text-[10.5px] text-[var(--nd-muted)]">Opposite premium tolerance<select value={tolerance} onChange={(event) => setTolerance(Number(event.target.value))} className="nd-input mt-1 w-full rounded-md px-2 py-1.5 text-xs">{[0, 3, 5, 8, 10, 15].map((value) => <option key={value} value={value}>{value} points</option>)}</select></label><button type="button" onClick={() => void runResearch()} disabled={running || selectedDates.length === 0 || modes.length === 0} className="nd-btn-primary w-full rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed disabled:opacity-40">{running ? 'Running actual replay…' : 'Run actual option replay'}</button></div>
        </div>
        {run && <div className="space-y-2.5"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-xs font-semibold text-[var(--nd-ink)]">Run {run.runId}</h3><p className="text-[11px] text-[var(--nd-muted)]">Dataset {run.datasetVersion} · {run.completeSessions} complete · {run.incompleteSessions} incomplete · hypothetical results only</p></div><a href={`/api/research/fundflow/runs/${encodeURIComponent(run.runId)}?format=csv`} className="nd-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"><Download className="h-3.5 w-3.5" />CSV</a></div><div className="overflow-x-auto rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)]"><table className="min-w-[760px] w-full text-left text-xs"><thead className="nd-table-head text-[10px] uppercase tracking-wide"><tr><th className="px-3 py-2">Mode</th><th className="px-3 py-2">Tol.</th><th className="px-3 py-2">Trades</th><th className="px-3 py-2">Win rate</th><th className="px-3 py-2">Net P&amp;L</th><th className="px-3 py-2">PF</th><th className="px-3 py-2">Max DD</th><th className="px-3 py-2">CE / PE</th></tr></thead><tbody>{run.comparisons.map((item) => <tr key={item.id} className="nd-table-row"><td className="px-3 py-2 font-medium text-[var(--nd-ink)]">{item.mode}</td><td className="px-3 py-2 font-mono tabular-nums">{item.tolerance}</td><td className="px-3 py-2 font-mono tabular-nums">{item.trades} <span className="text-[var(--nd-muted)]">({item.wins}W/{item.losses}L)</span></td><td className="px-3 py-2 font-mono tabular-nums">{item.winRatePct == null ? '—' : `${item.winRatePct}%`}</td><td className={`px-3 py-2 font-mono font-semibold tabular-nums ${item.netPnlRs == null ? 'text-[var(--nd-muted)]' : item.netPnlRs >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>{inr(item.netPnlRs)}</td><td className="px-3 py-2 font-mono tabular-nums">{item.profitFactor == null ? '—' : item.profitFactor.toFixed(2)}</td><td className="px-3 py-2 font-mono tabular-nums">{inr(item.maxDrawdownRs)}</td><td className="px-3 py-2 font-mono tabular-nums">{item.ceTrades} / {item.peTrades}</td></tr>)}</tbody></table></div><div className="rounded-lg border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] px-3 py-2 text-[11px] text-[var(--nd-amber)]">{run.limitations.join(' ')}</div><details className="nd-panel rounded-lg px-3 py-2"><summary className="cursor-pointer text-xs font-medium text-[var(--nd-ink)]">Rejection ledger ({run.rejectionLedger.length})</summary><div className="mt-2 max-h-40 space-y-1 overflow-auto text-[11px] text-[var(--nd-muted)]">{run.rejectionLedger.slice(0, 50).map((item, index) => <div key={`${item.sessionDate}-${index}`}><span className="font-medium text-[var(--nd-ink)]">{item.sessionDate} · {item.optionType}</span> — {item.reason}</div>)}</div></details></div>}
      </div>
    </section>
  );
}
