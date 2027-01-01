import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Link2,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { Candle, HistoryResponse } from '../types/trading';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';
import { downloadCandlesCsv, parseOhlcvCsv } from '../utils/csv';

interface VerifyPayload {
  state: 'connected' | 'expired' | 'disconnected' | 'error';
  message: string;
  hasApiKey: boolean;
  hasStaticIp: boolean | null;
  accountMask: string;
  availableMargin: number | null;
  exchanges?: string[];
  products?: string[];
  redirectUriHint?: string;
}

interface FeedRow {
  symbol: string;
  displayName: string;
  source: string;
  candles: number;
  lastTime: number | null;
  lastClose: number | null;
  live: boolean;
}

interface DataUpstoxViewProps {
  history: HistoryResponse | null;
  onRefreshHistory: () => void;
  onImportCsvCandles: (candles: Candle[], filename: string) => void;
  loading: boolean;
}

export function DataUpstoxView({
  history,
  onRefreshHistory,
  onImportCsvCandles,
  loading,
}: DataUpstoxViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [verify, setVerify] = useState<VerifyPayload | null>(null);
  const [checking, setChecking] = useState(false);
  const [feeds, setFeeds] = useState<FeedRow[]>([]);
  const [feedsLoading, setFeedsLoading] = useState(false);
  const [authNotice, setAuthNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const loadVerify = useCallback(async (force = false) => {
    setChecking(true);
    try {
      const resp = await fetch(`/api/upstox/verify${force ? '?force=1' : ''}`, { cache: 'no-store' });
      if (resp.ok) {
        const data = (await resp.json()) as VerifyPayload;
        setVerify(data);
      }
    } catch {
      // Keep last known status
    } finally {
      setChecking(false);
    }
  }, []);

  const loadFeeds = useCallback(async () => {
    setFeedsLoading(true);
    try {
      const resp = await fetch('/api/algo/feeds', { cache: 'no-store' });
      if (resp.ok) {
        const data = (await resp.json()) as { feeds?: FeedRow[] };
        setFeeds(data.feeds ?? []);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setFeedsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVerify(false);
    void loadFeeds();
  }, [loadVerify, loadFeeds]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('upstox');
    if (status === 'connected') {
      setAuthNotice({ tone: 'ok', text: 'Upstox connected and verified for live algo execution.' });
      void loadVerify(true);
      void loadFeeds();
      onRefreshHistory();
    } else if (status === 'error') {
      const reason = params.get('reason') ?? 'OAuth sign-in failed. Confirm the Redirect URI matches your Upstox app.';
      setAuthNotice({ tone: 'err', text: reason });
    }
    if (status) {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('upstox');
      cleanUrl.searchParams.delete('reason');
      window.history.replaceState({}, '', `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
    }
  }, [loadVerify, loadFeeds, onRefreshHistory]);

  const handleCopyRedirectUri = async () => {
    const uri = verify?.redirectUriHint ?? `${window.location.origin}/api/upstox/callback`;
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    setUploadSuccess(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = parseOhlcvCsv(String(reader.result ?? ''));
      if (result.error) {
        setUploadError(result.error);
        return;
      }
      onImportCsvCandles(result.candles, file.name);
      setUploadSuccess(`Loaded ${result.candles.length} candles from ${file.name} for backtesting.`);
    };
    reader.onerror = () => setUploadError('Unable to read the selected CSV file.');
    reader.readAsText(file);
    e.target.value = '';
  };

  const candles = history?.candles ?? [];
  const connected = verify?.state === 'connected';
  const expired = verify?.state === 'expired';
  const redirectUri = verify?.redirectUriHint ?? `${window.location.origin}/api/upstox/callback`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--nd-border)] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--nd-ink)]">
            Algo Data &amp; Broker Readiness
          </h1>
          <p className="mt-1 text-sm text-[var(--nd-muted)]">
            Live Upstox session check, index feed health for all 4 markets, and custom CSV import for testing.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void loadVerify(true);
            void loadFeeds();
            onRefreshHistory();
          }}
          disabled={checking || feedsLoading || loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[var(--nd-ink)] bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-lg hover:bg-[var(--nd-surface-hover)] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking || feedsLoading ? 'animate-spin' : ''}`} />
          Verify All
        </button>
      </div>

      {authNotice && (
        <div
          className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border text-xs ${
            authNotice.tone === 'ok'
              ? 'bg-[var(--nd-accent-soft)] border-[var(--nd-accent)]/35 text-[var(--nd-accent)]'
              : 'bg-[var(--nd-danger-soft)] border-[#F6C8BF] text-[var(--nd-danger)]'
          }`}
        >
          {authNotice.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{authNotice.text}</span>
        </div>
      )}

      {/* Upstox Live Verification Card */}
      <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {connected ? (
                <CheckCircle2 className="w-4 h-4 text-[var(--nd-accent)]" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[var(--nd-amber)]" />
              )}
              <h2 className="text-base font-semibold text-[var(--nd-ink)]">
                {connected
                  ? `Upstox Connected ${verify?.accountMask ? `(${verify.accountMask})` : ''}`
                  : expired
                  ? 'Upstox Session Expired'
                  : 'Upstox Not Connected'}
              </h2>
            </div>
            <p className="text-xs text-[var(--nd-muted)]">
              {verify?.message ?? 'Checking server-side Upstox session…'}
            </p>
          </div>

          {verify?.hasApiKey && (
            <a
              href="/api/upstox/connect"
              target="_top"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#5367F5] hover:bg-[#4458E0] rounded-lg transition-colors whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              {connected ? 'Reconnect Upstox' : expired ? 'Reconnect Upstox' : 'Connect Upstox'}
            </a>
          )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-[var(--nd-border)] border border-[var(--nd-border)] rounded-lg overflow-hidden text-xs">
          <div className="bg-[var(--nd-surface-muted)] px-3.5 py-2.5">
            <div className="text-[var(--nd-muted)]">Available Margin</div>
            <div className="mt-0.5 font-mono font-semibold text-[var(--nd-ink)] tabular-nums">
              {verify?.availableMargin !== null && verify?.availableMargin !== undefined
                ? formatInr(verify.availableMargin)
                : '—'}
            </div>
          </div>
          <div className="bg-[var(--nd-surface-muted)] px-3.5 py-2.5">
            <div className="text-[var(--nd-muted)]">Static IP (Orders)</div>
            <div
              className={`mt-0.5 font-semibold ${
                verify?.hasStaticIp ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-amber)]'
              }`}
            >
              {verify?.hasStaticIp ? 'Registered' : connected ? 'Missing' : 'Pending login'}
            </div>
          </div>
          <div className="bg-[var(--nd-surface-muted)] px-3.5 py-2.5">
            <div className="text-[var(--nd-muted)]">Derivatives Access</div>
            <div className="mt-0.5 font-semibold text-[var(--nd-ink)]">
              {verify?.exchanges?.some((e) => e.includes('FO')) ? 'NFO / BFO' : connected ? 'Check Upstox' : '—'}
            </div>
          </div>
          <div className="bg-[var(--nd-surface-muted)] px-3.5 py-2.5">
            <div className="text-[var(--nd-muted)]">Credentials</div>
            <div className="mt-0.5 inline-flex items-center gap-1 font-medium text-[var(--nd-accent)]">
              <ShieldCheck className="w-3.5 h-3.5" />
              Server-side only
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg text-[11px]">
          <div className="min-w-0 truncate text-[var(--nd-body)]">
            <span className="font-semibold text-[var(--nd-ink)] mr-2">Redirect URI:</span>
            <span className="font-mono">{redirectUri}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyRedirectUri()}
            className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-[var(--nd-info)] bg-[var(--nd-surface)] border border-[var(--nd-info)]/35 rounded hover:bg-[var(--nd-info-soft)] cursor-pointer shrink-0"
          >
            {copiedUri ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {copiedUri ? 'Copied' : 'Copy URI'}
          </button>
        </div>
      </section>

      {/* Algo Feed Readiness Across All 4 Indices */}
      <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[var(--nd-accent)]" />
            <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Live Index Feed Readiness</h2>
          </div>
          <button
            type="button"
            onClick={() => void loadFeeds()}
            disabled={feedsLoading}
            className="text-xs font-medium text-[var(--nd-info)] hover:underline disabled:opacity-50 cursor-pointer"
          >
            {feedsLoading ? 'Checking…' : 'Refresh Feeds'}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[var(--nd-surface-muted)] text-[var(--nd-muted)] border-b border-[var(--nd-border)]">
              <tr>
                <th className="px-5 py-2.5 font-medium">Index</th>
                <th className="px-4 py-2.5 font-medium">Feed Source</th>
                <th className="px-4 py-2.5 font-medium text-right">5m Bars</th>
                <th className="px-4 py-2.5 font-medium text-right">Last Close</th>
                <th className="px-5 py-2.5 font-medium text-right">Last Bar (IST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nd-border)] font-mono tabular-nums">
              {feeds.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-center font-sans text-[var(--nd-muted)]">
                    {feedsLoading ? 'Checking all 4 index feeds…' : 'No feed status loaded yet.'}
                  </td>
                </tr>
              ) : (
                feeds.map((row) => (
                  <tr key={row.symbol} className="hover:bg-[var(--nd-surface-hover)]">
                    <td className="px-5 py-2.5 font-sans font-semibold text-[var(--nd-ink)]">
                      {row.displayName}
                    </td>
                    <td className="px-4 py-2.5 font-sans">
                      <span
                        className={`text-[11px] font-semibold ${
                          row.source === 'upstox_live'
                            ? 'text-[var(--nd-accent)]'
                            : row.source === 'yahoo_live'
                            ? 'text-[var(--nd-info)]'
                            : 'text-[var(--nd-amber)]'
                        }`}
                      >
                        {row.source === 'upstox_live'
                          ? 'Upstox Live'
                          : row.source === 'yahoo_live'
                          ? 'Yahoo Live'
                          : 'Fallback'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--nd-body)]">{row.candles}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-[var(--nd-ink)]">
                      {row.lastClose !== null ? formatPrice(row.lastClose) : '—'}
                    </td>
                    <td className="px-5 py-2.5 text-right text-[var(--nd-muted)]">
                      {row.lastTime ? formatIstDateTime(row.lastTime) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Compact CSV Import / Export for Custom Backtesting */}
      <section className="bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Custom Backtest Dataset (CSV)</h2>
          <p className="text-xs text-[var(--nd-muted)] mt-0.5">
            Active dataset: {history?.displayName ?? 'NIFTY 50'} · {candles.length} bars ({history?.interval ?? '5m'}). Upload OHLCV CSV to stress-test strategies offline.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[var(--nd-accent)] hover:bg-[var(--nd-accent-hover)] rounded-lg cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => history && downloadCandlesCsv(candles, history.symbol, history.interval)}
            disabled={candles.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[var(--nd-body)] bg-[var(--nd-surface)] border border-[var(--nd-border)] hover:bg-[var(--nd-surface-hover)] rounded-lg disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
        {uploadError && (
          <p className="w-full text-xs text-[var(--nd-danger)] bg-[var(--nd-danger-soft)] border border-[#F6C8BF] rounded-lg px-3 py-2">
            {uploadError}
          </p>
        )}
        {uploadSuccess && (
          <p className="w-full text-xs text-[var(--nd-accent)] bg-[var(--nd-accent-soft)] border border-[var(--nd-accent)]/35 rounded-lg px-3 py-2">
            {uploadSuccess}
          </p>
        )}
      </section>
    </div>
  );
}
