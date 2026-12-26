import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  AlertCircle,
  ExternalLink,
  LineChart,
  Search,
  X,
  Zap,
} from 'lucide-react';
import {
  deriveSnipperRecord,
  isSnipperTradingDate,
  readSnipperFormula,
  readSnipperRecords,
  saveSnipperFormula,
  SNIPPER_FACTOR,
  snipperForecastDate,
  SNIPPER_RECORD_EVENT,
  SNIPPER_STORAGE_KEY,
  type SnipperFormulaId,
  type SnipperRecord,
} from '../engine/snipper';
import { PremiumPairPanel, type UpstoxVerifyState } from './PremiumPairPanel';
import { SnipperLevelsLadder, type SnipperLevelStatsPayload } from './SnipperLevelsLadder';
import { SYMBOL_CATALOG, type Candle, type OptionChainSnapshot, type PairLaunchPayload, type SymbolId } from '../types/trading';
import { formatInr } from '../engine/indicators';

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

const INDEXES: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX'];
const fmt = (n: number, digits = 2) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const whole = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const todayIst = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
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
  const [formOpen, setFormOpen] = useState(false);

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
  const [generatingLive, setGeneratingLive] = useState(false);
  const [levelsQuery, setLevelsQuery] = useState('');
  const [showAllIndexes, setShowAllIndexes] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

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
    void fetch('/api/snipper/records', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const data = (await response.json()) as { records?: SnipperRecord[] };
        if (!active || !Array.isArray(data.records)) return;
        const cleaned = data.records.filter((r) => isSnipperTradingDate(r.date));
        setRecords(cleaned);
        try {
          localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(cleaned));
        } catch {
          // ignore storage quota errors
        }
      })
      .catch(() => {
        // Keep local cache silently if server is restarting.
      });
    return () => {
      active = false;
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
    });
  };

  const addRecord = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const date = snipperForecastDate(String(form.get('date')));
    const symbol = String(form.get('symbol')) as SymbolId;
    const fundFlow = Number(form.get('fundFlow'));
    let ceStrike = Number(form.get('ceStrike'));
    let peStrike = Number(form.get('peStrike'));
    if (symbol === 'NIFTY50' && (ceStrike % 100 !== 0 || peStrike % 100 !== 0)) {
      const base = Math.round(fundFlow / 100) * 100;
      ceStrike = ceStrike % 100 !== 0 ? base + 100 : ceStrike;
      peStrike = peStrike % 100 !== 0 ? base - 100 : peStrike;
    }
    const row: SnipperRecord = {
      id: `${symbol}:${date}`,
      symbol,
      date,
      inputDate: String(form.get('inputDate') ?? '') || undefined,
      high: Number(form.get('high')),
      low: Number(form.get('low')),
      close: Number(form.get('close')),
      fundFlow,
      ceStrike,
      peStrike,
      ce: Number(form.get('ce')),
      pe: Number(form.get('pe')),
    };
    const next = [...records.filter((r) => r.id !== row.id), row].sort((a, b) =>
      a.date.localeCompare(b.date)
    );
    saveRecords(next);
    setActiveSymbol(symbol);
    setFormOpen(false);
    event.currentTarget.reset();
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

  const handleGenerateLiveToday = async () => {
    setGeneratingLive(true);
    setRestoreNotice(null);
    try {
      const histRes = await fetch(
        `/api/nifty/history?symbol=${encodeURIComponent(activeSymbol)}&interval=5m&range=5d`,
        { cache: 'no-store' }
      );
      if (!histRes.ok) throw new Error('Could not load live market candles.');
      const histJson = (await histRes.json()) as { candles?: Candle[] };
      const candles = histJson.candles ?? [];
      if (candles.length === 0) throw new Error('No candle data available for today.');

      const istDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
      const grouped = new Map<string, Candle[]>();
      for (const c of candles) {
        const key = istDateFmt.format(new Date(c.time * 1000));
        const list = grouped.get(key) ?? [];
        list.push(c);
        grouped.set(key, list);
      }
      const dates = Array.from(grouped.keys()).sort();
      const latestDate = dates[dates.length - 1];
      const dayBars = grouped.get(latestDate) ?? candles;

      const dayHigh = Math.max(...dayBars.map((c) => c.high));
      const dayLow = Math.min(...dayBars.map((c) => c.low));
      const dayClose = dayBars[dayBars.length - 1].close;
      const step = 100;
      const fundFlow = Math.round(dayClose / step) * step;
      const ceStrike = fundFlow + step;
      const peStrike = fundFlow - step;

      let cePrice = Math.max(20, Number(((dayHigh - dayLow) * 0.42).toFixed(2)));
      let pePrice = Math.max(20, Number(((dayHigh - dayLow) * 0.38).toFixed(2)));

      try {
        const optRes = await fetch(`/api/upstox/options?symbol=${encodeURIComponent(activeSymbol)}&expiry=auto`, {
          cache: 'no-store',
        });
        if (optRes.ok) {
          const optJson = (await optRes.json()) as { chain?: OptionChainSnapshot };
          const ceRow = optJson.chain?.rows.find((r) => r.strike === ceStrike);
          const peRow = optJson.chain?.rows.find((r) => r.strike === peStrike);
          if (ceRow?.ce.ltp && ceRow.ce.ltp > 0) cePrice = Number(ceRow.ce.ltp.toFixed(2));
          if (peRow?.pe.ltp && peRow.pe.ltp > 0) pePrice = Number(peRow.pe.ltp.toFixed(2));
        }
      } catch {
        // Keep range-derived estimate if Upstox option chain is offline
      }

      const targetDate = snipperForecastDate(todayIst());
      const newRow: SnipperRecord = {
        id: `${activeSymbol}:${targetDate}`,
        symbol: activeSymbol,
        date: targetDate,
        inputDate: latestDate,
        high: Number(dayHigh.toFixed(2)),
        low: Number(dayLow.toFixed(2)),
        close: Number(dayClose.toFixed(2)),
        fundFlow,
        ceStrike,
        peStrike,
        ce: cePrice,
        pe: pePrice,
      };
      const next = [...records.filter((r) => r.id !== newRow.id), newRow].sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      saveRecords(next);
      setRestoreNotice({
        kind: 'success',
        text: `Generated live ${SYMBOL_CATALOG[activeSymbol].shortName} record for ${dateLabel(targetDate)} from ${dateLabel(latestDate)} market data (FF ${whole(fundFlow)}, CE ${cePrice} / PE ${pePrice}).`,
      });
    } catch (err) {
      setRestoreNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not generate live SNIPPER record.',
      });
    } finally {
      setGeneratingLive(false);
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
  const upstoxState: UpstoxVerifyState = verify?.state ?? 'loading';

  return (
    <main className="flex w-full flex-1 flex-col gap-5 px-4 py-5 sm:px-6 lg:px-6 nd-reveal">
      {/* 1. Simple Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
            SNIPPER Algo Watch
          </h1>
          <p className="mt-1 text-sm text-[#7C7E8C]">
            Use round-100 strikes for NIFTY (e.g. 25400 CE / 25200 PE). Levels sync directly to the Terminal chart.
          </p>
        </div>

        {/* Clean Index Segmented Control */}
        <div
          className="inline-flex items-center gap-1 rounded-lg border border-[#ECEDF0] bg-white p-1"
          role="tablist"
          aria-label="Select index"
        >
          {INDEXES.map((symbol) => {
            const selected = symbol === activeSymbol;
            return (
              <button
                key={symbol}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveSymbol(symbol)}
                className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#1E2233] text-white'
                    : 'text-[#667085] hover:text-[#1E2233]'
                }`}
              >
                {SYMBOL_CATALOG[symbol].shortName}
              </button>
            );
          })}
        </div>
      </header>

      {/* 2. Single Clean Upstox Connection Card */}
      <section className="rounded-xl border border-[#ECEDF0] bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          {upstoxState === 'connected' ? (
            <CheckCircle2 className="w-5 h-5 text-[#00B386] shrink-0 mt-0.5" />
          ) : upstoxState === 'loading' ? (
            <RefreshCw className="w-5 h-5 text-[#7C7E8C] animate-spin shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm">
              <span className="font-semibold text-[#1E2233]">
                {upstoxState === 'connected'
                  ? `Upstox Connected${verify?.accountMask ? ` · ${verify.accountMask}` : ''}`
                  : upstoxState === 'expired'
                  ? 'Upstox Daily Session Expired'
                  : upstoxState === 'loading'
                  ? 'Checking Upstox Connection…'
                  : 'Upstox Not Connected'}
              </span>
              {upstoxState === 'connected' && (
                <span className="text-xs text-[#7C7E8C] font-mono tabular-nums">
                  {verify?.availableMargin !== null && verify?.availableMargin !== undefined
                    ? `Margin ${formatInr(verify.availableMargin)}`
                    : ''}
                  {verify?.hasStaticIp !== undefined && (
                    <>
                      <span className="mx-1.5 text-[#CBD0D8]">·</span>
                      <span className={verify.hasStaticIp ? 'text-[#008B68]' : 'text-[#B45309]'}>
                        {verify.hasStaticIp ? 'Static IP Ready' : 'Static IP Missing'}
                      </span>
                    </>
                  )}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#7C7E8C]">
              {oauthNotice ?? verify?.message ?? 'Verifying token validity, static IP, and available margin…'}
            </p>
            {upstoxState !== 'connected' && verify?.redirectUriHint && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#667085]">
                <span>Redirect URI:</span>
                <code className="rounded bg-[#F8F9FB] border border-[#ECEDF0] px-2 py-0.5 font-mono text-[#1E2233] break-all">
                  {verify.redirectUriHint}
                </code>
                <button
                  type="button"
                  onClick={copyRedirectUri}
                  className="inline-flex items-center gap-1 font-semibold text-[#5367F5] hover:underline cursor-pointer"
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#ECEDF0] bg-white px-3 py-2 text-xs font-medium text-[#44475B] hover:bg-[#F8F9FB] cursor-pointer disabled:opacity-50"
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
                  ? 'border border-[#ECEDF0] bg-white text-[#1E2233] hover:bg-[#F8F9FB]'
                  : 'bg-[#00B386] text-white hover:bg-[#009E76]'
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

      {/* 3. Compact Next-Session Algo Levels Strip */}
      {latest && latestLevels && (
        <section className="grid grid-cols-2 md:grid-cols-6 gap-px overflow-hidden rounded-xl border border-[#ECEDF0] bg-[#ECEDF0]">
          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Target Session</div>
            <div className="mt-1 text-base font-semibold text-[#1E2233]">
              {dateLabel(latest.date)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#7C7E8C]">
              {latest.inputDate ? `From ${dateLabel(latest.inputDate)}` : 'Saved inputs'}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Fundflow Strike</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#1E2233]">
              {whole(latest.fundFlow)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              CE {fmt(latest.ce)} · PE {fmt(latest.pe)}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">SNIPPER Value</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#008B68]">
              {fmt(latestLevels.sniper, 3)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              Adj ±{fmt(latestLevels.sniperFactor, 2)}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Upside Levels</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#008B68]">
              {fmt(latestLevels.high2)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              Outer H1 {fmt(latestLevels.high1)}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Downside Levels</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#C94126]">
              {fmt(latestLevels.low2)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              Outer L1 {fmt(latestLevels.low1)}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Premium Bias</div>
            <div
              className={`mt-1 text-base font-semibold ${
                latestLevels.potential === 'CE'
                  ? 'text-[#008B68]'
                  : latestLevels.potential === 'PE'
                  ? 'text-[#C94126]'
                  : 'text-[#667085]'
              }`}
            >
              {latestLevels.potential ? `${latestLevels.potential} Tilt` : 'Neutral'}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              {latestLevels.potential ? `+${fmt(latestLevels.premiumEdge)} pts` : 'Balanced'}
            </div>
          </div>
        </section>
      )}

      {/* 4. Focused View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEDF0]">
        <div className="flex items-center gap-6 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setSection('ladder')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'ladder' ? 'text-[#00B386]' : 'text-[#667085] hover:text-[#1E2233]'
            }`}
          >
            H2 / H1 · L2 / L1
            {section === 'ladder' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#00B386] rounded-t" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSection('auto')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'auto' ? 'text-[#00B386]' : 'text-[#667085] hover:text-[#1E2233]'
            }`}
          >
            Auto 5m Pair Rule
            {section === 'auto' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#00B386] rounded-t" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSection('levels')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'levels' ? 'text-[#00B386]' : 'text-[#667085] hover:text-[#1E2233]'
            }`}
          >
            Saved Levels ({activeRecords.length})
            {section === 'levels' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#00B386] rounded-t" />
            )}
          </button>
        </div>

        {section === 'levels' && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRestoreAll()}
              disabled={restoring}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#5367F5]/40 bg-[#F3F5FF] px-3.5 py-1.5 text-xs font-semibold text-[#4338CA] hover:bg-[#E8ECFF] transition-colors cursor-pointer disabled:opacity-60 shadow-xs"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${restoring ? 'animate-spin' : ''}`} />
              {restoring ? 'Restoring…' : 'Restore All'}
            </button>
            <button
              type="button"
              onClick={() => setFormOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#00B386] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#009E76] transition-colors cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              {formOpen ? 'Close' : 'Add Day'}
            </button>
          </div>
        )}
      </div>

      {restoreNotice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            restoreNotice.kind === 'success'
              ? 'border-[#BFECE0] bg-[#EBFCF7] text-[#007457]'
              : 'border-[#F7C7BE] bg-[#FEF2F0] text-[#B91C1C]'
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
          {formOpen && (
            <form
              onSubmit={addRecord}
              className="rounded-xl border border-[#BFECE0] bg-white p-5 space-y-4"
            >
              <div className="text-sm font-semibold text-[#1E2233]">Add Daily Levels</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
                <label className="text-[11px] font-medium text-[#667085]">
                  Index
                  <select
                    name="symbol"
                    defaultValue={activeSymbol}
                    className="mt-1 block w-full rounded-lg border border-[#DDE0E6] bg-[#F8F9FB] px-2.5 py-2 text-xs text-[#1E2233]"
                  >
                    {INDEXES.map((s) => (
                      <option key={s} value={s}>
                        {SYMBOL_CATALOG[s].shortName}
                      </option>
                    ))}
                  </select>
                </label>
                {(
                  [
                    ['date', 'Target Date', 'date', snipperForecastDate(todayIst())],
                    ['inputDate', 'Input Date', 'date', ''],
                    ['high', 'Prior High', 'number', ''],
                    ['low', 'Prior Low', 'number', ''],
                    ['close', 'Prior Close', 'number', ''],
                    ['fundFlow', 'Fundflow', 'number', ''],
                    ['ceStrike', 'CE Strike', 'number', ''],
                    ['peStrike', 'PE Strike', 'number', ''],
                    ['ce', 'CE Close', 'number', ''],
                    ['pe', 'PE Close', 'number', ''],
                  ] as const
                ).map(([name, label, type, value]) => (
                  <label key={name} className="text-[11px] font-medium text-[#667085]">
                    {label}
                    <input
                      required={name !== 'inputDate'}
                      name={name}
                      type={type}
                      defaultValue={value}
                      min={type === 'number' ? '0' : undefined}
                      step={type === 'number' ? 'any' : undefined}
                      className="mt-1 block w-full rounded-lg border border-[#DDE0E6] bg-[#F8F9FB] px-2.5 py-2 text-xs font-mono text-[#1E2233]"
                    />
                  </label>
                ))}
              </div>
              <button
                type="submit"
                className="rounded-lg bg-[#1E2233] px-4 py-2 text-xs font-semibold text-white hover:bg-[#313850] cursor-pointer"
              >
                Save Day
              </button>
            </form>
          )}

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
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-[#ECEDF0] bg-white px-4 py-3">
                    <div className="text-[11px] text-[#7C7E8C]">Saved Sessions</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#1E2233]">
                      {filteredRows.length} <span className="text-xs font-normal text-[#7C7E8C]">of {records.length} total</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#ECEDF0] bg-white px-4 py-3">
                    <div className="text-[11px] text-[#7C7E8C]">H2 Trigger Hits ({SYMBOL_CATALOG[activeSymbol].shortName})</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#008B68]">
                      {h2Hits} <span className="text-xs font-normal text-[#7C7E8C]">sessions</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#ECEDF0] bg-white px-4 py-3">
                    <div className="text-[11px] text-[#7C7E8C]">L2 Trigger Hits ({SYMBOL_CATALOG[activeSymbol].shortName})</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#C94126]">
                      {l2Hits} <span className="text-xs font-normal text-[#7C7E8C]">sessions</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#ECEDF0] bg-white px-4 py-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] text-[#7C7E8C]">Live Market Sync</div>
                      <div className="mt-0.5 text-xs font-medium text-[#1E2233]">Create today’s point</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleGenerateLiveToday()}
                      disabled={generatingLive}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E2233] px-3 py-2 text-xs font-semibold text-white hover:bg-[#313850] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Zap className={`w-3.5 h-3.5 text-[#00D09C] ${generatingLive ? 'animate-pulse' : ''}`} />
                      {generatingLive ? 'Generating…' : 'Generate Live'}
                    </button>
                  </div>
                </div>

                <section className="overflow-hidden rounded-xl border border-[#ECEDF0] bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEDF0] px-4 py-3 bg-[#FAFBFD]">
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                      <Search className="w-3.5 h-3.5 text-[#7C7E8C] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={levelsQuery}
                        onChange={(e) => setLevelsQuery(e.target.value)}
                        placeholder="Search date, strike or index…"
                        className="w-full rounded-lg border border-[#DDE0E6] bg-white pl-8 pr-3 py-1.5 text-xs text-[#1E2233] focus:outline-none focus:border-[#00B386]"
                      />
                    </div>
                    <div className="inline-flex rounded-lg border border-[#DDE0E6] bg-white p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setShowAllIndexes(false)}
                        className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                          !showAllIndexes ? 'bg-[#1E2233] text-white' : 'text-[#667085] hover:text-[#1E2233]'
                        }`}
                      >
                        {SYMBOL_CATALOG[activeSymbol].shortName} Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAllIndexes(true)}
                        className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                          showAllIndexes ? 'bg-[#1E2233] text-white' : 'text-[#667085] hover:text-[#1E2233]'
                        }`}
                      >
                        All Indexes ({records.length})
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[980px] text-xs">
                      <thead className="border-b border-[#ECEDF0] bg-[#F8F9FB] text-[#667085]">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold">Session / Input</th>
                          {showAllIndexes && <th className="px-3 py-3 text-left font-semibold">Index</th>}
                          <th className="px-3 py-3 text-right font-semibold">Fundflow</th>
                          <th className="px-3 py-3 text-right font-semibold">CE / PE (Strikes)</th>
                          <th className="px-3 py-3 text-right font-semibold text-[#008B68]">SNIPPER</th>
                          <th className="px-3 py-3 text-right font-semibold">H2 / H1</th>
                          <th className="px-3 py-3 text-right font-semibold">L2 / L1</th>
                          <th className="px-3 py-3 text-left font-semibold">Bias</th>
                          <th className="px-4 py-3 text-right font-semibold">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                        {filteredRows.map((record) => {
                          const lv = deriveSnipperRecord(record, SNIPPER_FACTOR, formula);
                          const hit =
                            levelStats?.symbol === record.symbol ? levelStats.perDate[record.date] : undefined;
                          const hasFiftyStrike =
                            record.symbol === 'NIFTY50' &&
                            (record.ceStrike % 100 !== 0 || record.peStrike % 100 !== 0);
                          return (
                            <tr key={record.id} className="hover:bg-[#F8F9FB]">
                              <td className="px-4 py-3 font-sans whitespace-nowrap">
                                <div className="font-semibold text-[#1E2233]">{dateLabel(record.date)}</div>
                                <div className="text-[10px] text-[#7C7E8C]">
                                  {record.inputDate ? `Input: ${dateLabel(record.inputDate)}` : 'Saved session'}
                                </div>
                                {hasFiftyStrike && (
                                  <span
                                    title="Older row uses 50s strike — replace with round-100 CE/PE close if needed"
                                    className="inline-block mt-0.5 text-[9px] font-semibold text-[#9A5B00] bg-[#FFF5E8] border border-[#F2D7A5] px-1.5 rounded"
                                  >
                                    50s strike ({record.ceStrike}/{record.peStrike})
                                  </span>
                                )}
                              </td>
                              {showAllIndexes && (
                                <td className="px-3 py-3 font-sans">
                                  <span className="rounded bg-[#F3F4F6] px-2 py-0.5 text-[10px] font-semibold text-[#1E2233]">
                                    {SYMBOL_CATALOG[record.symbol].shortName}
                                  </span>
                                </td>
                              )}
                              <td className="px-3 py-3 text-right font-semibold text-[#1E2233]">
                                {whole(record.fundFlow)}
                              </td>
                              <td className="px-3 py-3 text-right text-[#44475B]">
                                <div>{fmt(record.ce)} / {fmt(record.pe)}</div>
                                <div className="text-[10px] text-[#7C7E8C]">
                                  {record.ceStrike} / {record.peStrike}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-right font-semibold text-[#008B68]">
                                {fmt(lv.sniper, 3)}
                              </td>
                              <td className="px-3 py-3 text-right text-[#008B68] whitespace-nowrap">
                                <span className={hit?.hitH2 ? 'rounded bg-[#EBFCF7] px-1 font-bold' : ''}>
                                  {fmt(lv.high2)}{hit?.hitH2 ? ' ✓' : ''}
                                </span>
                                <span className="mx-1 text-[#CBD0D8]">·</span>
                                <span className={hit?.hitH1 ? 'rounded bg-[#D1FAE5] px-1 font-bold' : 'opacity-80'}>
                                  {fmt(lv.high1)}{hit?.hitH1 ? ' ✓' : ''}
                                </span>
                              </td>
                              <td className="px-3 py-3 text-right text-[#C94126] whitespace-nowrap">
                                <span className={hit?.hitL2 ? 'rounded bg-[#FEF2F0] px-1 font-bold' : ''}>
                                  {fmt(lv.low2)}{hit?.hitL2 ? ' ✓' : ''}
                                </span>
                                <span className="mx-1 text-[#CBD0D8]">·</span>
                                <span className={hit?.hitL1 ? 'rounded bg-[#FEE2E2] px-1 font-bold' : 'opacity-80'}>
                                  {fmt(lv.low1)}{hit?.hitL1 ? ' ✓' : ''}
                                </span>
                              </td>
                              <td className="px-3 py-3 font-sans">
                                <span
                                  className={`inline-flex items-center rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    lv.potential === 'CE'
                                      ? 'bg-[#EBFCF7] text-[#008B68]'
                                      : lv.potential === 'PE'
                                      ? 'bg-[#FEF2F0] text-[#C94126]'
                                      : 'bg-[#F3F4F6] text-[#667085]'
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
                                      className="rounded-md p-1.5 text-[#4338CA] hover:bg-[#EEF2FF] cursor-pointer transition-colors"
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
                                    className="rounded-md p-1.5 text-[#7C7E8C] hover:bg-[#FEF2F0] hover:text-[#C94126] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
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
                            <td colSpan={showAllIndexes ? 9 : 8} className="px-4 py-8 text-center font-sans text-xs text-[#7C7E8C]">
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
            className="w-full max-w-md rounded-2xl border border-[#E6E9EF] bg-white p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F0] text-[#C94126]">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="snipper-delete-title" className="text-base font-semibold text-[#1E2233]">
                  Delete SNIPPER Record?
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#667085]">
                  This will remove the saved levels for{' '}
                  <span className="font-semibold text-[#1E2233]">
                    {SYMBOL_CATALOG[pendingDelete.symbol].shortName} · {dateLabel(pendingDelete.date)}
                  </span>{' '}
                  (Fundflow <span className="font-mono">{whole(pendingDelete.fundFlow)}</span>). You can recover backup rows later with <b>Restore All</b>.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close confirmation"
                onClick={() => setPendingDelete(null)}
                className="rounded-lg p-1 text-[#7C7E8C] hover:bg-[#F3F4F6] hover:text-[#1E2233] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F0F1F4]">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="rounded-lg border border-[#DDE0E6] bg-white px-4 py-2 text-xs font-semibold text-[#44475B] hover:bg-[#F8F9FB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteRecord}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#C94126] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B2361D] cursor-pointer"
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
