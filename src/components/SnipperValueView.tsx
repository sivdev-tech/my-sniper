import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Link2,
  RefreshCw,
  RotateCcw,
  Trash2,
  AlertCircle,
  ExternalLink,
  LineChart,
  Search,
  X,
} from 'lucide-react';
import {
  deriveSnipperRecord,
  isSnipperTradingDate,
  readSnipperFormula,
  readSnipperRecords,
  saveSnipperFormula,
  SNIPPER_FACTOR,
  SNIPPER_RECORD_EVENT,
  SNIPPER_STORAGE_KEY,
  type SnipperFormulaId,
  type SnipperRecord,
} from '../engine/snipper';
import { PremiumPairPanel, type UpstoxVerifyState } from './PremiumPairPanel';
import { SnipperLevelsLadder, type SnipperLevelStatsPayload } from './SnipperLevelsLadder';
import { CommodityPivotView, type CommoditySymbolId } from './CommodityPivotView';
import { SYMBOL_CATALOG, type PairLaunchPayload, type SymbolId } from '../types/trading';
import { formatInr } from '../engine/indicators';
import { snipperForecastTargetDate } from '../engine/marketSession';

interface UpstoxVerifyResponse {
  state: UpstoxVerifyState;
  connected: boolean;
  hasApiKey: boolean;
  hasApiSecret: boolean;
  canConnect: boolean;
  accountMask?: string;
  userName?: string;
  hasStaticIp?: boolean;
  derivativesEnabled?: boolean;
  availableMargin?: number | null;
  redirectUriHint?: string;
  message: string;
}

interface SnipperAutomationStatus {
  enabled: boolean;
  storage: 'local-file' | 'unavailable';
  schedule: string | null;
  formula: string;
  tokenConfigured: boolean;
  telegramConfigured: boolean;
  running: boolean;
  lastAttemptAt: string | null;
  lastCompletedAt: string | null;
  lastGenerated: string[];
  lastError: string | null;
  lastStatus: 'READY' | 'PARTIAL' | 'BLOCKED' | null;
  targetDate: string | null;
}

const INDEXES: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX'];
const COMMODITIES: CommoditySymbolId[] = ['CRUDEOIL', 'GOLD'];

function SnipperInstrumentSelector({
  activeSymbol,
  onSelect,
}: {
  activeSymbol: SymbolId;
  onSelect: (symbol: SymbolId) => void;
}) {
  const groups: Array<{ label: string; symbols: SymbolId[] }> = [
    { label: 'Indices', symbols: INDEXES },
    { label: 'Commodities', symbols: COMMODITIES },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {groups.map((group) => (
        <div key={group.label} className="inline-flex items-center gap-1 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-1" role="tablist" aria-label={`Select ${group.label}`}>
          <span className="px-2 text-[10px] font-semibold text-[var(--nd-muted)]">{group.label}</span>
          {group.symbols.map((symbol) => {
            const selected = symbol === activeSymbol;
            return (
              <button
                key={symbol}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelect(symbol)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  selected ? 'bg-[var(--nd-accent)] text-white' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                }`}
              >
                {SYMBOL_CATALOG[symbol].shortName}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
const fmt = (n: number, digits = 2) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const whole = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const dateLabel = (value: string) =>
  new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

interface SnipperValueViewProps {
  onOpenTerminal?: (sym: SymbolId) => void;
  onLaunchPair?: (payload: PairLaunchPayload) => void;
}

export function SnipperValueView({ onOpenTerminal, onLaunchPair }: SnipperValueViewProps) {
  const [records, setRecords] = useState<SnipperRecord[]>(readSnipperRecords);
  const [activeSymbol, setActiveSymbol] = useState<SymbolId>('NIFTY50');
  const [formula, setFormula] = useState<SnipperFormulaId>(readSnipperFormula);
  const [section, setSection] = useState<'ladder' | 'auto' | 'levels'>('ladder');

  const handleFormulaChange = (next: SnipperFormulaId) => {
    setFormula(next);
    saveSnipperFormula(next);
  };

  const [verify, setVerify] = useState<UpstoxVerifyResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [oauthNotice, setOauthNotice] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [levelStats, setLevelStats] = useState<SnipperLevelStatsPayload | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<SnipperRecord | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [levelsQuery, setLevelsQuery] = useState('');
  const [showAllIndexes, setShowAllIndexes] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [automation, setAutomation] = useState<SnipperAutomationStatus | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const response = await fetch('/api/snipper/automation', { cache: 'no-store' });
        const payload = await response.json() as SnipperAutomationStatus;
        if (alive) setAutomation(payload);
      } catch {
        if (alive) setAutomation(null);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const up = params.get('upstox');
    if (up === 'error') {
      setOauthNotice(params.get('reason') || 'Upstox login failed. Check your Redirect URI and try again.');
      const clean = new URL(window.location.href);
      clean.searchParams.delete('upstox');
      clean.searchParams.delete('reason');
      window.history.replaceState({}, '', `${clean.pathname}${clean.search}${clean.hash}`);
    } else if (up === 'connected') {
      setOauthNotice(null);
    }
  }, []);

  const copyRedirectUri = () => {
    if (!verify?.redirectUriHint) return;
    void navigator.clipboard?.writeText(verify.redirectUriHint).then(() => {
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 2000);
    });
  };

  const checkUpstox = useCallback(async (force = false) => {
    setChecking(true);
    try {
      const resp = await fetch(`/api/upstox/verify${force ? '?force=1' : ''}`, {
        cache: 'no-store',
      });
      const data = (await resp.json()) as UpstoxVerifyResponse;
      setVerify(data);
    } catch {
      setVerify({
        state: 'error',
        connected: false,
        hasApiKey: false,
        hasApiSecret: false,
        canConnect: false,
        message: 'Could not reach server to check Upstox status.',
      });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkUpstox(false);
  }, [checkUpstox]);

  useEffect(() => {
    if (COMMODITIES.includes(activeSymbol as CommoditySymbolId)) {
      setStatsLoading(false);
      setLevelStats(null);
      return;
    }
    let active = true;
    setStatsLoading(true);
    void fetch(
      `/api/snipper/level-stats?symbol=${encodeURIComponent(activeSymbol)}&formula=${encodeURIComponent(formula)}`,
      { cache: 'no-store' }
    )
      .then(async (r) => {
        if (!r.ok) return;
        const data = (await r.json()) as SnipperLevelStatsPayload;
        if (active) setLevelStats(data);
      })
      .catch(() => {
        // Keep previous stats silently on transient error
      })
      .finally(() => {
        if (active) setStatsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeSymbol, formula]);

  // Load saved server records (preserving all 57 historical rows).
  useEffect(() => {
    let active = true;
    const refreshRecords = () => {
      void fetch('/api/snipper/records', { cache: 'no-store' })
        .then(async (response) => {
          if (!response.ok) return;
          const data = (await response.json()) as { records?: SnipperRecord[]; durableStorage?: boolean };
          if (!active || !Array.isArray(data.records)) return;
          const serverRecords = data.records.filter((r) => isSnipperTradingDate(r.date));
          const cleaned = data.durableStorage === false
            ? Array.from(new Map([
                ...serverRecords.map((record) => [record.id, record] as const),
                ...readSnipperRecords().map((record) => [record.id, record] as const),
              ]).values()).sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol))
            : serverRecords;
          setRecords(cleaned);
          try { localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(cleaned)); } catch { /* ignore storage quota errors */ }
        })
        .catch(() => { /* Keep local cache silently if server is restarting. */ });
    };
    refreshRecords();
    const timer = window.setInterval(refreshRecords, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const saveRecords = (next: SnipperRecord[]) => {
    setRecords(next);
    try {
      localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    window.dispatchEvent(new CustomEvent(SNIPPER_RECORD_EVENT, { detail: next }));
    void fetch('/api/snipper/records', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: next }),
    }).then(async (response) => {
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        setRestoreNotice({
          kind: 'error',
          text: `${data.error || 'The server could not save this change.'} The change is currently kept in this browser only.`,
        });
        return;
      }
    }).catch(() => {
      setRestoreNotice({ kind: 'error', text: 'The server could not be reached. The change is currently kept in this browser only.' });
    });
  };

  const confirmDeleteRecord = () => {
    if (!pendingDelete) return;
    if (records.length <= 1) {
      setPendingDelete(null);
      return;
    }
    const next = records.filter((r) => r.id !== pendingDelete.id);
    saveRecords(next);
    setRestoreNotice({
      kind: 'success',
      text: `Deleted ${dateLabel(pendingDelete.date)} (${SYMBOL_CATALOG[pendingDelete.symbol].shortName}). Use Restore All anytime to recover it.`,
    });
    setPendingDelete(null);
  };

  const handleRestoreAll = async () => {
    setRestoring(true);
    setRestoreNotice(null);
    try {
      const resp = await fetch('/api/snipper/restore-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await resp.json()) as {
        restored?: number;
        total?: number;
        records?: SnipperRecord[];
        error?: string;
      };
      if (!resp.ok || !Array.isArray(data.records)) {
        throw new Error(data.error || 'Could not restore SNIPPER records.');
      }
      const cleaned = data.records
        .filter((r) => isSnipperTradingDate(r.date))
        .sort((a, b) => a.date.localeCompare(b.date));
      setRecords(cleaned);
      try {
        localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(cleaned));
      } catch {
        // ignore storage quota errors
      }
      window.dispatchEvent(new CustomEvent(SNIPPER_RECORD_EVENT, { detail: cleaned }));
      const restoredCount = data.restored ?? 0;
      setRestoreNotice({
        kind: 'success',
        text:
          restoredCount > 0
            ? `Restored ${restoredCount} missing record${restoredCount === 1 ? '' : 's'}. Total saved: ${cleaned.length}.`
            : `All ${cleaned.length} backup & seed records are already present.`,
      });
    } catch (err) {
      setRestoreNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to restore SNIPPER records.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const activeRecords = useMemo(
    () =>
      records
        .filter((r) => r.symbol === activeSymbol && isSnipperTradingDate(r.date))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [records, activeSymbol]
  );

  const latest = activeRecords[0];
  const latestLevels = latest ? deriveSnipperRecord(latest, SNIPPER_FACTOR, formula) : null;
  const nextSessionDate = snipperForecastTargetDate(new Date());
  const nextSessionRecord = activeRecords.find((record) => record.date === nextSessionDate);
  const upstoxState: UpstoxVerifyState = verify?.state ?? 'loading';

  if (COMMODITIES.includes(activeSymbol as CommoditySymbolId)) {
    return (
      <main className="flex w-full flex-1 flex-col gap-3.5 px-3 py-3 sm:px-4 lg:px-5 nd-reveal">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--nd-ink)]">SNIPPER & Pivot Levels</h1>
            <p className="mt-1 text-sm text-[var(--nd-muted)]">Backtest-led index levels and daily commodity pivots from available market history.</p>
          </div>
          <SnipperInstrumentSelector activeSymbol={activeSymbol} onSelect={setActiveSymbol} />
        </header>
        <CommodityPivotView symbol={activeSymbol as CommoditySymbolId} />
      </main>
    );
  }

  return (
    <main className="flex w-full flex-1 flex-col gap-3.5 px-3 py-3 sm:px-4 lg:px-5 nd-reveal">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--nd-ink)]">
            SNIPPER Levels
          </h1>
          <p className="mt-1 text-sm text-[var(--nd-muted)]">
            Prior-session inputs, next-session levels, and the 15-minute setup watch.
          </p>
        </div>

        <SnipperInstrumentSelector activeSymbol={activeSymbol} onSelect={setActiveSymbol} />
      </header>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-3.5 sm:px-5">
        <div className="flex items-start gap-3">
          <div className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${nextSessionRecord ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'}`}>
            {nextSessionRecord ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
          </div>
          <div>
            <div className="text-xs font-semibold text-[var(--nd-ink)]">
              {nextSessionRecord ? 'Next session levels ready' : 'Next session record missing'}
            </div>
            <div className="mt-0.5 text-xs text-[var(--nd-muted)]">
              {nextSessionRecord
                ? `Inputs from ${nextSessionRecord.inputDate ? dateLabel(nextSessionRecord.inputDate) : 'the saved session'} · ${dateLabel(nextSessionRecord.date)}`
                : `No saved verified inputs for ${dateLabel(nextSessionDate)}. Showing the latest saved session below.`}
            </div>
          </div>
        </div>
        {latest && (
          <div className="text-left sm:text-right">
            <div className="text-[10px] font-medium text-[var(--nd-muted)]">Latest saved</div>
            <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--nd-ink)]">
              {dateLabel(latest.date)} · FF {whole(latest.fundFlow)}
            </div>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--nd-ink)]">
              <RefreshCw className={`h-3.5 w-3.5 ${automation?.running ? 'animate-spin text-[var(--nd-info)]' : 'text-[var(--nd-muted)]'}`} />
              Automatic record generation
              <span className={`rounded-full px-2 py-0.5 text-[10px] ${automation?.enabled ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]' : 'bg-[var(--nd-amber-soft)] text-[var(--nd-amber)]'}`}>
                {automation?.enabled ? 'Local scheduler enabled' : 'Hosted scheduler unavailable'}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--nd-muted)]">
              {automation?.schedule ?? 'Checking scheduler status…'}
            </p>
            <p className="mt-1 text-[11px] text-[var(--nd-muted)]">
              Forecast status: <b>{automation?.lastStatus ?? 'waiting for 20:05 IST job'}</b>{automation?.targetDate ? ` · target ${dateLabel(automation.targetDate)}` : ''} · Telegram {automation?.telegramConfigured ? 'configured' : 'not configured'}
            </p>
            <p className="mt-1 text-[11px] text-[var(--nd-muted)]">
              Fundflow = nearest 100 to prior close · CE +100 · PE −100 · SNIPER = average of verified CE/PE closing premiums.
            </p>
          </div>
          <div className="max-w-xl text-right text-[11px] text-[var(--nd-muted)]">
            {automation?.lastError ? (
              <span className="text-[var(--nd-amber)]">Waiting for valid source data: {automation.lastError}</span>
            ) : automation?.lastGenerated.length ? (
              <span className="text-[var(--nd-accent)]">Generated {automation.lastGenerated.join(', ')}</span>
            ) : automation?.lastCompletedAt ? (
              <span>Checked {new Date(automation.lastCompletedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} · no missing records</span>
            ) : automation && !automation.tokenConfigured ? (
              <span className="text-[var(--nd-amber)]">Connect Upstox locally to read verified option closing premiums.</span>
            ) : null}
          </div>
        </div>
      </section>

      {/* Upstox connection */}
      <section className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          {upstoxState === 'connected' ? (
            <CheckCircle2 className="w-5 h-5 text-[var(--nd-accent)] shrink-0 mt-0.5" />
          ) : upstoxState === 'loading' ? (
            <RefreshCw className="w-5 h-5 text-[var(--nd-muted)] animate-spin shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-[var(--nd-amber)] shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm">
              <span className="font-semibold text-[var(--nd-ink)]">
                {upstoxState === 'connected'
                  ? `Upstox Connected${verify?.accountMask ? ` · ${verify.accountMask}` : ''}`
                  : upstoxState === 'expired'
                  ? 'Upstox Daily Session Expired'
                  : upstoxState === 'loading'
                  ? 'Checking Upstox Connection…'
                  : 'Upstox Not Connected'}
              </span>
              {upstoxState === 'connected' && (
                <span className="text-xs text-[var(--nd-muted)] font-mono tabular-nums">
                  {verify?.availableMargin !== null && verify?.availableMargin !== undefined
                    ? `Margin ${formatInr(verify.availableMargin)}`
                    : ''}
                  {verify?.hasStaticIp !== undefined && (
                    <>
                      <span className="mx-1.5 text-[var(--nd-border-strong)]">·</span>
                      <span className={verify.hasStaticIp ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'}>
                        {verify.hasStaticIp ? 'Static IP Ready' : 'Static IP Missing'}
                      </span>
                    </>
                  )}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
              {oauthNotice ?? verify?.message ?? 'Verifying token validity, static IP, and available margin…'}
            </p>
            {upstoxState !== 'connected' && verify?.redirectUriHint && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--nd-muted)]">
                <span>Redirect URI:</span>
                <code className="rounded bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] px-2 py-0.5 font-mono text-[var(--nd-ink)] break-all">
                  {verify.redirectUriHint}
                </code>
                <button
                  type="button"
                  onClick={copyRedirectUri}
                  className="inline-flex items-center gap-1 font-semibold text-[var(--nd-info)] hover:underline cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  {copiedUri ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void checkUpstox(true)}
            disabled={checking}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] px-3 py-2 text-xs font-medium text-[var(--nd-body)] hover:bg-[var(--nd-surface-muted)] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            Check
          </button>

          {verify?.canConnect !== false && (
            <a
              href="/api/upstox/connect"
              target="_top"
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                upstoxState === 'connected'
                  ? 'border border-[var(--nd-border)] bg-[var(--nd-surface)] text-[var(--nd-ink)] hover:bg-[var(--nd-surface-muted)]'
                  : 'bg-[var(--nd-accent)] text-white hover:bg-[var(--nd-accent-hover)]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              {upstoxState === 'connected'
                ? 'Reconnect'
                : upstoxState === 'expired'
                ? 'Reconnect Upstox'
                : 'Connect Upstox'}
              <ExternalLink className="w-3 h-3 opacity-75" />
            </a>
          )}
        </div>
      </section>

      {/* Selected-session levels */}
      {latest && latestLevels && (
        <section className="grid grid-cols-2 md:grid-cols-6 gap-px overflow-hidden rounded-xl border border-[var(--nd-border)] bg-[var(--nd-border)]">
          <div className="bg-[var(--nd-surface)] px-4 py-3.5">
            <div className="text-[11px] text-[var(--nd-muted)]">Target Session</div>
            <div className="mt-1 text-base font-semibold text-[var(--nd-ink)]">
              {dateLabel(latest.date)}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--nd-muted)]">
              {latest.inputDate ? `From ${dateLabel(latest.inputDate)}` : 'Saved inputs'}
            </div>
          </div>

          <div className="bg-[var(--nd-surface)] px-4 py-3.5">
            <div className="text-[11px] text-[var(--nd-muted)]">Fundflow Strike</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[var(--nd-ink)]">
              {whole(latest.fundFlow)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--nd-muted)]">
              CE {fmt(latest.ce)} · PE {fmt(latest.pe)}
            </div>
          </div>

          <div className="bg-[var(--nd-surface)] px-4 py-3.5">
            <div className="text-[11px] text-[var(--nd-muted)]">SNIPPER Value</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[var(--nd-accent)]">
              {fmt(latestLevels.sniper, 3)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--nd-muted)]">
              Adj ±{fmt(latestLevels.sniperFactor, 2)}
            </div>
          </div>

          <div className="bg-[var(--nd-surface)] px-4 py-3.5">
            <div className="text-[11px] text-[var(--nd-muted)]">Upside Levels</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[var(--nd-amber)]">
              {fmt(latestLevels.high2)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--nd-accent)]">
              H1 {fmt(latestLevels.high1)}
            </div>
          </div>

          <div className="bg-[var(--nd-surface)] px-4 py-3.5">
            <div className="text-[11px] text-[var(--nd-muted)]">Downside Levels</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[var(--nd-amber)]">
              {fmt(latestLevels.low2)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--nd-accent)]">
              L1 {fmt(latestLevels.low1)}
            </div>
          </div>

          <div className="bg-[var(--nd-surface)] px-4 py-3.5">
            <div className="text-[11px] text-[var(--nd-muted)]">Premium Bias</div>
            <div
              className={`mt-1 text-base font-semibold ${
                latestLevels.potential === 'CE'
                  ? 'text-[var(--nd-accent)]'
                  : latestLevels.potential === 'PE'
                  ? 'text-[var(--nd-danger)]'
                  : 'text-[var(--nd-muted)]'
              }`}
            >
              {latestLevels.potential ? `${latestLevels.potential} Tilt` : 'Neutral'}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--nd-muted)]">
              {latestLevels.potential ? `+${fmt(latestLevels.premiumEdge)} pts` : 'Balanced'}
            </div>
          </div>
        </section>
      )}

      {/* View navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nd-border)]">
        <div className="flex items-center gap-6 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setSection('ladder')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'ladder' ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
            }`}
          >
            H2 / H1 · L2 / L1
            {section === 'ladder' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--nd-accent)] rounded-t" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSection('auto')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'auto' ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
            }`}
          >
            Auto 5m Pair Rule
            {section === 'auto' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--nd-accent)] rounded-t" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSection('levels')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'levels' ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
            }`}
          >
            Saved Levels ({activeRecords.length})
            {section === 'levels' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--nd-accent)] rounded-t" />
            )}
          </button>
        </div>

        {section === 'levels' && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRestoreAll()}
              disabled={restoring}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--nd-info)]/35 bg-[var(--nd-info-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--nd-info)] hover:bg-[var(--nd-info-soft)]/80 transition-colors cursor-pointer disabled:opacity-60 shadow-xs"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${restoring ? 'animate-spin' : ''}`} />
              {restoring ? 'Restoring…' : 'Restore All'}
            </button>
          </div>
        )}
      </div>

      {restoreNotice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            restoreNotice.kind === 'success'
              ? 'border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
              : 'border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
          }`}
        >
          <div className="flex items-center gap-2">
            {restoreNotice.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{restoreNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setRestoreNotice(null)}
            aria-label="Dismiss message"
            className="rounded p-0.5 hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Primary View: H2 / H1 · L2 / L1 Focus Ladder & Action Plan */}
      {section === 'ladder' && latest && (
        <SnipperLevelsLadder
          record={latest}
          formula={formula}
          onFormulaChange={handleFormulaChange}
          statsPayload={levelStats?.symbol === activeSymbol ? levelStats : null}
          statsLoading={statsLoading}
        />
      )}

      {/* Secondary View: Auto 5m Pair Execution */}
      {section === 'auto' && (
        <PremiumPairPanel
          key={activeSymbol}
          symbol={activeSymbol}
          upstoxState={upstoxState}
          defaultStrike={latest?.fundFlow}
          sniperValue={latestLevels?.sniper}
          onLaunchPair={onLaunchPair}
        />
      )}

      {/* Secondary View: Clean 6-Column Saved Levels Table */}
      {section === 'levels' && (
        <div className="space-y-4">
          {/* Redesigned Saved Levels Toolbar & Summary Strip */}
          {(() => {
            const q = levelsQuery.trim().toLowerCase();
            const baseList = showAllIndexes
              ? [...records].filter((r) => isSnipperTradingDate(r.date)).sort((a, b) => b.date.localeCompare(a.date))
              : activeRecords;
            const filteredRows = q
              ? baseList.filter(
                  (r) =>
                    r.date.toLowerCase().includes(q) ||
                    dateLabel(r.date).toLowerCase().includes(q) ||
                    SYMBOL_CATALOG[r.symbol].shortName.toLowerCase().includes(q) ||
                    String(r.fundFlow).includes(q) ||
                    String(r.ceStrike).includes(q) ||
                    String(r.peStrike).includes(q)
                )
              : baseList;
            const h2Hits = activeRecords.filter((r) => levelStats?.perDate[r.date]?.hitH2).length;
            const l2Hits = activeRecords.filter((r) => levelStats?.perDate[r.date]?.hitL2).length;

            return (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] px-4 py-3">
                    <div className="text-[11px] text-[var(--nd-muted)]">Saved Sessions</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--nd-ink)]">
                      {filteredRows.length} <span className="text-xs font-normal text-[var(--nd-muted)]">of {records.length} total</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] px-4 py-3">
                    <div className="text-[11px] text-[var(--nd-muted)]">H2 Trigger Hits ({SYMBOL_CATALOG[activeSymbol].shortName})</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--nd-accent)]">
                      {h2Hits} <span className="text-xs font-normal text-[var(--nd-muted)]">sessions</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] px-4 py-3">
                    <div className="text-[11px] text-[var(--nd-muted)]">L2 Trigger Hits ({SYMBOL_CATALOG[activeSymbol].shortName})</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--nd-danger)]">
                      {l2Hits} <span className="text-xs font-normal text-[var(--nd-muted)]">sessions</span>
                    </div>
                  </div>
                </div>

                <section className="overflow-hidden rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)]">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nd-border)] px-4 py-3 bg-[var(--nd-surface-muted)]">
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                      <Search className="w-3.5 h-3.5 text-[var(--nd-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={levelsQuery}
                        onChange={(e) => setLevelsQuery(e.target.value)}
                        placeholder="Search date, strike or index…"
                        className="w-full rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] pl-8 pr-3 py-1.5 text-xs text-[var(--nd-ink)] focus:outline-none focus:border-[var(--nd-accent)]"
                      />
                    </div>
                    <div className="inline-flex rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setShowAllIndexes(false)}
                        className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                          !showAllIndexes ? 'bg-[var(--nd-accent)] text-white' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                        }`}
                      >
                        {SYMBOL_CATALOG[activeSymbol].shortName} Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAllIndexes(true)}
                        className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                          showAllIndexes ? 'bg-[var(--nd-accent)] text-white' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                        }`}
                      >
                        All Indexes ({records.length})
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[980px] text-xs">
                      <thead className="border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[var(--nd-muted)]">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold">Session / Input</th>
                          {showAllIndexes && <th className="px-3 py-3 text-left font-semibold">Index</th>}
                          <th className="px-3 py-3 text-right font-semibold">Fundflow</th>
                          <th className="px-3 py-3 text-right font-semibold">CE / PE (Strikes)</th>
                          <th className="px-3 py-3 text-right font-semibold text-[var(--nd-accent)]">SNIPPER</th>
                          <th className="px-3 py-3 text-right font-semibold">H2 / H1</th>
                          <th className="px-3 py-3 text-right font-semibold">L2 / L1</th>
                          <th className="px-3 py-3 text-left font-semibold">Bias</th>
                          <th className="px-4 py-3 text-right font-semibold">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--nd-border)] font-mono tabular-nums">
                        {filteredRows.map((record) => {
                          const lv = deriveSnipperRecord(record, SNIPPER_FACTOR, formula);
                          const hit =
                            levelStats?.symbol === record.symbol ? levelStats.perDate[record.date] : undefined;
                          const hasFiftyStrike =
                            record.symbol === 'NIFTY50' &&
                            (record.ceStrike % 100 !== 0 || record.peStrike % 100 !== 0);
                          return (
                            <tr key={record.id} className="hover:bg-[var(--nd-surface-muted)]">
                              <td className="px-4 py-3 font-sans whitespace-nowrap">
                                <div className="font-semibold text-[var(--nd-ink)]">{dateLabel(record.date)}</div>
                                <div className="text-[10px] text-[var(--nd-muted)]">
                                  {record.inputDate ? `Input: ${dateLabel(record.inputDate)}` : 'Saved session'}
                                </div>
                                {hasFiftyStrike && (
                                  <span
                                    title="Older row uses 50s strike — replace with round-100 CE/PE close if needed"
                                    className="inline-block mt-0.5 text-[9px] font-semibold text-[var(--nd-amber)] bg-[var(--nd-amber-soft)] border border-[var(--nd-amber)]/35 px-1.5 rounded"
                                  >
                                    50s strike ({record.ceStrike}/{record.peStrike})
                                  </span>
                                )}
                              </td>
                              {showAllIndexes && (
                                <td className="px-3 py-3 font-sans">
                                  <span className="rounded bg-[var(--nd-surface-muted)] px-2 py-0.5 text-[10px] font-semibold text-[var(--nd-ink)]">
                                    {SYMBOL_CATALOG[record.symbol].shortName}
                                  </span>
                                </td>
                              )}
                              <td className="px-3 py-3 text-right font-semibold text-[var(--nd-ink)]">
                                {whole(record.fundFlow)}
                              </td>
                              <td className="px-3 py-3 text-right text-[var(--nd-body)]">
                                <div>{fmt(record.ce)} / {fmt(record.pe)}</div>
                                <div className="text-[10px] text-[var(--nd-muted)]">
                                  {record.ceStrike} / {record.peStrike}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-right font-semibold text-[var(--nd-accent)]">
                                {fmt(lv.sniper, 3)}
                              </td>
                              <td className="px-3 py-3 text-right whitespace-nowrap">
                                <span className={`text-[var(--nd-amber)] ${hit?.hitH2 ? 'rounded bg-[var(--nd-amber-soft)] px-1 font-bold' : ''}`}>
                                  {fmt(lv.high2)}{hit?.hitH2 ? ' ✓' : ''}
                                </span>
                                <span className="mx-1 text-[var(--nd-border-strong)]">·</span>
                                <span className={`text-[var(--nd-accent)] ${hit?.hitH1 ? 'rounded bg-[var(--nd-accent-soft)] px-1 font-bold' : 'opacity-80'}`}>
                                  {fmt(lv.high1)}{hit?.hitH1 ? ' ✓' : ''}
                                </span>
                              </td>
                              <td className="px-3 py-3 text-right whitespace-nowrap">
                                <span className={`text-[var(--nd-amber)] ${hit?.hitL2 ? 'rounded bg-[var(--nd-amber-soft)] px-1 font-bold' : ''}`}>
                                  {fmt(lv.low2)}{hit?.hitL2 ? ' ✓' : ''}
                                </span>
                                <span className="mx-1 text-[var(--nd-border-strong)]">·</span>
                                <span className={`text-[var(--nd-accent)] ${hit?.hitL1 ? 'rounded bg-[var(--nd-accent-soft)] px-1 font-bold' : 'opacity-80'}`}>
                                  {fmt(lv.low1)}{hit?.hitL1 ? ' ✓' : ''}
                                </span>
                              </td>
                              <td className="px-3 py-3 font-sans">
                                <span
                                  className={`inline-flex items-center rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    lv.potential === 'CE'
                                      ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-accent)]'
                                      : lv.potential === 'PE'
                                      ? 'bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]'
                                      : 'bg-[var(--nd-surface-muted)] text-[var(--nd-muted)]'
                                  }`}
                                >
                                  {lv.potential ? `${lv.potential} (+${fmt(lv.premiumEdge)})` : 'Neutral'}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {onOpenTerminal && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenTerminal(record.symbol)}
                                      title={`View ${SYMBOL_CATALOG[record.symbol].shortName} on Terminal`}
                                      className="rounded-md p-1.5 text-[var(--nd-info)] hover:bg-[var(--nd-info-soft)] cursor-pointer transition-colors"
                                    >
                                      <LineChart className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    aria-label={`Delete ${dateLabel(record.date)}`}
                                    title={records.length <= 1 ? 'At least one record must remain' : 'Delete record'}
                                    disabled={records.length <= 1}
                                    onClick={() => setPendingDelete(record)}
                                    className="rounded-md p-1.5 text-[var(--nd-muted)] hover:bg-[var(--nd-danger-soft)] hover:text-[var(--nd-danger)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredRows.length === 0 && (
                          <tr>
                            <td colSpan={showAllIndexes ? 9 : 8} className="px-4 py-8 text-center font-sans text-xs text-[var(--nd-muted)]">
                              No saved levels match your search.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            );
          })()}
        </div>
      )}

      {/* In-app Delete Confirmation Modal */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="snipper-delete-title"
          onClick={() => setPendingDelete(null)}
        >
          <div
            className="w-full max-w-md nd-pop-in rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--nd-danger-soft)] text-[var(--nd-danger)]">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="snipper-delete-title" className="text-base font-semibold text-[var(--nd-ink)]">
                  Delete SNIPPER Record?
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--nd-muted)]">
                  This will remove the saved levels for{' '}
                  <span className="font-semibold text-[var(--nd-ink)]">
                    {SYMBOL_CATALOG[pendingDelete.symbol].shortName} · {dateLabel(pendingDelete.date)}
                  </span>{' '}
                  (Fundflow <span className="font-mono">{whole(pendingDelete.fundFlow)}</span>). You can recover backup rows later with <b>Restore All</b>.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close confirmation"
                onClick={() => setPendingDelete(null)}
                className="rounded-lg p-1 text-[var(--nd-muted)] hover:bg-[var(--nd-surface-muted)] hover:text-[var(--nd-ink)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--nd-border)]">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] px-4 py-2 text-xs font-semibold text-[var(--nd-body)] hover:bg-[var(--nd-surface-muted)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteRecord}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--nd-danger)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--nd-danger)]/90 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Record
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
