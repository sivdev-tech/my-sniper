import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertCircle, Bell, Check, CircleHelp, Clock3, Copy, Download, FileText, Link2, RefreshCw, ShieldCheck, Square, Play } from 'lucide-react';
import { ALGO_STRATEGY_CATALOG } from '../types/algo';

type AutomationStatus = Record<string, unknown> & {
  enabled?: boolean;
  snipperForecastTelegramEnabled?: boolean;
  scheduler?: string;
  nextScheduledTask?: { job?: string; date?: string; time?: string; at?: string } | null;
  schedule?: Record<string, string>;
  enabledStrategies?: string[];
  notificationCategories?: string[];
  notificationHistory?: Array<Record<string, unknown>>;
  reportHistory?: Array<{ sessionDate: string; createdAt: string }>;
  latestSignals?: Array<Record<string, unknown>>;
};

type UpstoxConnection = {
  hasApiKey?: boolean;
  hasApiSecret?: boolean;
  hasRedirectUri?: boolean;
  hasAccessToken?: boolean;
  redirectUriHint?: string;
  state?: 'connected' | 'expired' | 'disconnected' | 'error';
  connected?: boolean;
  canConnect?: boolean;
  accountMask?: string;
  message?: string;
};

const NOTIFICATION_CATEGORIES = [
  ['CONFIRMED_SIGNAL', 'Confirmed CE/PE signals'], ['PROVISIONAL_SIGNAL', 'Provisional warnings'],
  ['AUTHENTICATION_FAILURE', 'Upstox authentication failures'], ['CONNECTION_FAILURE', 'Market data interruptions'],
  ['CONNECTION_RESTORED', 'Market data restored'], ['DAILY_REPORT', 'Daily report summary'],
] as const;

async function requestJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(9000) });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(String(body.error ?? `Request failed (HTTP ${response.status}).`));
  return body;
}

function statusTone(ok: boolean | undefined, warning = false) {
  return ok ? 'border-[#BFECE0] bg-[#EBFCF7] text-[#007457]' : warning ? 'border-[#F6D98A] bg-[#FFF8E8] text-[#8A6500]' : 'border-[#F2C8C1] bg-[#FEF2F0] text-[#B42318]';
}

function ConnectionRequirement({ label, ready, fallback = false }: { label: string; ready: boolean; fallback?: boolean }) {
  return <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F8F9FB] px-3 py-2 text-xs"><span className="text-[#667085]">{label}</span><b className={ready || fallback ? 'text-[#007457]' : 'text-[#8A6500]'}>{ready ? 'Configured' : fallback ? 'Local fallback' : 'Missing'}</b></div>;
}

export function AutomationView() {
  const [status, setStatus] = useState<AutomationStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [scheduleDraft, setScheduleDraft] = useState<Record<string, string>>({});
  const [upstox, setUpstox] = useState<UpstoxConnection | null>(null);
  const [redirectCopied, setRedirectCopied] = useState(false);

  const refresh = useCallback(async () => {
    setBusy('refresh'); setError('');
    try {
      const next = await requestJson('/api/automation/status') as AutomationStatus;
      setStatus(next); setScheduleDraft(next.schedule ?? {});
      try {
        const [connection, verification] = await Promise.all([
          requestJson('/api/upstox/status'),
          requestJson('/api/upstox/verify?force=1'),
        ]);
        setUpstox({ ...connection, ...verification } as UpstoxConnection);
      } catch { /* Upstox status may require login on hosted deployments. */ }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Automation status request failed.';
      if (message.includes('authenticated local worker')) {
        const [upx, snip] = await Promise.all([
          requestJson('/api/upstox/status').catch(() => null),
          requestJson('/api/snipper/automation').catch(() => null),
        ]);
        const telegramConfigured = snip?.telegramConfigured === true;
        const brokerConfigured = upx?.hasApiKey === true && upx?.hasAccessToken === true;
        setStatus({
          vercelUnavailable: true, enabled: false, scheduler: 'unavailable', storage: 'unavailable',
          brokerConfigured,
          brokerStatus: brokerConfigured ? 'configured on Vercel (token set)' : 'not configured',
          telegramConfigured,
          telegramCredentialsConfigured: telegramConfigured,
          telegramTransportEnabled: telegramConfigured,
          telegramEnabled: telegramConfigured,
          telegramConnectionStatus: telegramConfigured ? 'CONFIGURED_NOT_VERIFIED' : 'NOT_CONFIGURED_OR_DISABLED',
        } as AutomationStatus);
        if (upx) setUpstox({
          ...(upx as UpstoxConnection),
          state: brokerConfigured ? 'disconnected' : 'error',
          connected: false,
          canConnect: false,
          message: brokerConfigured
            ? 'Upstox credentials and access token are configured on Vercel. Live session verification/refresh runs on the authenticated local worker.'
            : 'Upstox is not fully configured on this deployment.',
        } as UpstoxConnection);
      } else {
        setError(message);
      }
    } finally { setLoading(false); setBusy(''); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('upstox');
    if (result !== 'connected' && result !== 'error') return;
    setNotice(result === 'connected' ? 'Upstox returned from authorization. Verifying the server-side session now.' : 'Upstox connection failed. Review the message below and retry after correcting the setup.');
    if (result === 'error') setError(params.get('reason') ?? 'Upstox authorization failed. Check the exact redirect URI and server credentials.');
    const url = new URL(window.location.href);
    url.searchParams.delete('upstox'); url.searchParams.delete('reason');
    window.history.replaceState({ tab: 'automation' }, '', `${url.pathname}${url.search}#automation`);
  }, [refresh]);

  const act = async (name: string, endpoint: string, method = 'POST', body?: Record<string, unknown>) => {
    setBusy(name); setError(''); setNotice('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (name === 'telegram-test') headers['Idempotency-Key'] = `ui-${crypto.randomUUID()}`;
      const result = await requestJson(`/api/automation/${endpoint}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
      setNotice(name === 'telegram-test' ? `Telegram test recorded: ${String(result.deliveryStatus ?? (result.ok ? 'DELIVERED' : 'PENDING'))}.` : `${name.replaceAll('-', ' ')} completed.`);
      const next = await requestJson('/api/automation/status') as AutomationStatus;
      setStatus(next); setScheduleDraft(next.schedule ?? {});
    } catch (reason) { setError(reason instanceof Error ? reason.message : `${name} failed.`); }
    finally { setBusy(''); }
  };

  const saveSettings = async (patch: Record<string, unknown>) => {
    setBusy('settings'); setError(''); setNotice('');
    try {
      await requestJson('/api/automation/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const next = await requestJson('/api/automation/status') as AutomationStatus;
      setStatus(next); setScheduleDraft(next.schedule ?? {}); setNotice('Automation settings saved. Trading execution was not changed.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Settings could not be saved.'); }
    finally { setBusy(''); }
  };

  const download = async (format: 'json' | 'csv' | 'html', reportDate?: string) => {
    const date = reportDate ?? (typeof status?.latestReport === 'string' ? status.latestReport : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
    setBusy(`download-${format}`); setError('');
    try {
      const response = await fetch(`/api/automation/report/${date}?format=${format}`, { cache: 'no-store', signal: AbortSignal.timeout(9000) });
      if (!response.ok) { const body = await response.json().catch(() => ({})) as Record<string, unknown>; throw new Error(String(body.error ?? `Report download failed (HTTP ${response.status}).`)); }
      const blob = await response.blob(); const objectUrl = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = objectUrl; link.download = `niftydesk-observation-${date}.${format}`; link.click(); URL.revokeObjectURL(objectUrl);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Report download failed.'); }
    finally { setBusy(''); }
  };

  const strategies = useMemo(() => Object.entries(ALGO_STRATEGY_CATALOG).map(([id, definition]) => ({ id, name: definition.shortName ?? id })), []);
  const enabledStrategies = status?.enabledStrategies ?? [];
  const categories = status?.notificationCategories ?? [];
  const schedule = status?.schedule ?? scheduleDraft;
  const isVercelUnavailable = status?.vercelUnavailable === true;
  const telegramConfigured = status?.telegramCredentialsConfigured === true && status?.telegramTransportEnabled === true;
  const upstoxConnected = upstox?.state === 'connected' && upstox.connected === true;
  const upstoxRedirect = upstox?.redirectUriHint ?? `${window.location.origin}/api/upstox/callback`;
  const copyUpstoxRedirect = async () => {
    try { await navigator.clipboard.writeText(upstoxRedirect); setRedirectCopied(true); window.setTimeout(() => setRedirectCopied(false), 1600); }
    catch { setError('Clipboard access was blocked. Copy the displayed redirect URI manually.'); }
  };

  const upstoxConfigured = upstox?.hasApiKey === true && (upstox?.hasAccessToken === true || upstoxConnected);
  const upstoxLabel = upstoxConnected ? 'CONNECTED (verified)' : upstoxConfigured ? String(status?.brokerStatus ?? 'configured; not verified') : String(status?.brokerStatus ?? 'not configured');
  const connectionCards = [
    { label: 'Upstox', value: upstoxLabel, ok: upstoxConnected || status?.brokerStatus === 'AUTHENTICATED', hint: upstoxConnected ? `Read-only session verified${upstox?.accountMask ? ` · ${upstox.accountMask}` : ''}` : 'Read-only authentication for broker market observations' },
    { label: 'Telegram', value: telegramConfigured ? String(status?.telegramConnectionStatus ?? 'configured; not verified') : status?.telegramCredentialsConfigured ? 'Credentials set; transport disabled' : 'Not configured', ok: status?.telegramConnectionStatus === 'VERIFIED_BY_DELIVERY', hint: `Alerts ${status?.telegramEnabled ? 'enabled' : 'disabled'} · last ${String((status?.lastTelegramDelivery as Record<string, unknown> | null)?.status ?? 'no delivery')}` },
    { label: 'Local worker', value: String(status?.scheduler ?? 'unavailable'), ok: status?.schedulerRunning === true, hint: `Heartbeat ${String(status?.workerHeartbeatAt ?? 'not available')}` },
    { label: 'SQLite', value: String(status?.storage ?? 'unavailable'), ok: status?.storage === 'sqlite', hint: 'Local persistent automation state' },
    { label: 'Monitoring', value: status?.enabled ? 'ON' : 'OFF', ok: status?.enabled === true, warning: status?.enabled !== true, hint: 'Observation-only process setting' },
    { label: 'Trading safety', value: `${String(status?.tradingMode ?? 'unknown').toUpperCase()} · ${status?.armed === false ? 'disarmed' : 'verify'} · ${status?.killSwitch === true ? 'kill switch active' : 'verify'}`, ok: status?.armed === false && status?.killSwitch === true && status?.liveTradingEnabled === false, hint: 'Monitoring cannot arm trading or create orders' },
  ];

  return <main className="mx-auto w-full max-w-[1440px] space-y-5 p-4 md:p-6" aria-label="Automation Center">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#008B68]">Local operations</p><h1 className="mt-1 text-2xl font-bold text-[#1E2233]">Automation Center</h1><p className="mt-1 text-sm text-[#667085]">Observation, notifications and daily reports. This page never enables paper or live orders.</p></div>
      <button type="button" onClick={() => void refresh()} disabled={Boolean(busy)} className="inline-flex items-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-sm font-semibold text-[#344054] disabled:opacity-50"><RefreshCw size={15} className={busy === 'refresh' ? 'animate-spin' : ''}/>Refresh Status</button>
    </header>

    {isVercelUnavailable && <div className="rounded-xl border border-[#F6D98A] bg-[#FFF8E8] px-4 py-3 text-sm text-[#8A6500]">Continuous monitoring is unavailable on Vercel. Start the authenticated local Node worker to use this page.</div>}
    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F2C8C1] bg-[#FEF2F0] px-4 py-3 text-sm text-[#B42318]"><span>{error}</span><button type="button" onClick={() => void refresh()} className="rounded-md border border-[#E4A69E] bg-white px-3 py-1.5 font-semibold">Retry status</button></div>}
    {notice && <div role="status" className="rounded-xl border border-[#BFECE0] bg-[#EBFCF7] px-4 py-3 text-sm text-[#007457]">{notice}</div>}
    {loading && !status ? <div className="rounded-xl border border-[#E4E7EC] bg-white p-8 text-center text-sm text-[#667085]">Loading local automation status…</div> : <>
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Connection status">
        {connectionCards.map((card) => <article key={card.label} className={`min-w-0 rounded-xl border p-4 ${statusTone(card.ok, card.warning)} bg-white`}>
          <div className="flex items-center justify-between gap-2"><h2 className="text-xs font-semibold uppercase tracking-wide text-[#667085]">{card.label}</h2>{card.ok ? <Check size={16}/> : <CircleHelp size={16}/>}</div>
          <p className="mt-2 break-words text-sm font-bold text-[#1E2233]">{card.value}</p><p className="mt-1 break-words text-xs text-[#667085]">{card.hint}</p>
        </article>)}
      </section>

      <section aria-label="Upstox connection" className="rounded-xl border border-[#E4E7EC] bg-white p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><Link2 size={17} className={upstoxConnected ? 'text-[#008B68]' : 'text-[#8A6500]'}/><h2 className="text-base font-semibold text-[#1E2233]">Upstox connection</h2><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${upstoxConnected ? 'bg-[#EBFCF7] text-[#007457]' : 'bg-[#FFF8E8] text-[#8A6500]'}`}>{String(upstox?.state ?? 'CHECKING').toUpperCase()}</span></div>
            <p className="mt-1 text-sm text-[#667085]">{upstox?.message ?? 'Checking server-side Upstox configuration and session…'}</p>
            {upstoxConnected && upstox.accountMask && <p className="mt-1 text-xs text-[#667085]">Verified account {upstox.accountMask}. Broker credentials remain server-side.</p>}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button type="button" onClick={() => void refresh()} disabled={Boolean(busy) || isVercelUnavailable} className="rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-semibold text-[#344054] disabled:opacity-50">Verify connection</button>
            {upstox?.canConnect && !isVercelUnavailable && <a href="/api/upstox/connect" className="inline-flex items-center gap-1.5 rounded-lg bg-[#5367F5] px-3 py-2 text-xs font-semibold text-white">{upstoxConnected ? 'Reconnect Upstox' : 'Connect Upstox'}</a>}
          </div>
        </div>
        <div className="mt-4 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <ConnectionRequirement label="API key" ready={upstox?.hasApiKey === true}/>
          <ConnectionRequirement label="API secret" ready={upstox?.hasApiSecret === true}/>
          <ConnectionRequirement label="Redirect URI override" ready={upstox?.hasRedirectUri === true} fallback={!upstox?.hasRedirectUri && Boolean(upstox?.redirectUriHint)}/>
          <ConnectionRequirement label="Access token" ready={upstox?.hasAccessToken === true}/>
        </div>
        {!upstox?.canConnect && !(upstox?.hasApiKey && upstox?.hasApiSecret) && <p className="mt-3 rounded-lg border border-[#F6D98A] bg-[#FFF8E8] p-3 text-xs leading-relaxed text-[#785900]">To connect, add <code>UPSTOX_API_KEY</code> and <code>UPSTOX_API_SECRET</code> to the local server’s <code>.env</code>, then restart NiftyDesk. Never paste either value here or into the browser. Upstox creates the access token after authorization.</p>}
        {isVercelUnavailable && upstox?.hasApiKey && upstox?.hasApiSecret && <p className="mt-3 rounded-lg border border-[#D8EAE5] bg-[#F7FCFA] p-3 text-xs leading-relaxed text-[#344054]">Upstox credentials/token are configured on Vercel. Live session verification, refresh, and continuous monitoring require the authenticated local Node worker.</p>}
        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-[#EAECF0] bg-[#F8F9FB] p-3">
          <div className="min-w-0 flex-1"><p className="text-[10px] font-semibold uppercase tracking-wide text-[#667085]">Register this exact redirect URI in the Upstox Developer Portal</p><p className="mt-1 break-all font-mono text-xs text-[#344054]">{upstoxRedirect}</p></div>
          <button type="button" onClick={() => void copyUpstoxRedirect()} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#D0D5DD] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#344054]"><Copy size={12}/>{redirectCopied ? 'Copied' : 'Copy URI'}</button>
        </div>
        <p className="mt-2 text-[11px] text-[#667085]">Read-only connection verification does not arm trading. PAPER remains disarmed and live orders remain disabled.</p>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
        <article className="min-w-0 rounded-xl border border-[#E4E7EC] bg-white p-4 md:p-5">
          <div className="flex items-center gap-2"><Activity size={17} className="text-[#008B68]"/><h2 className="text-base font-semibold text-[#1E2233]">Monitoring settings</h2></div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex min-w-0 items-start gap-3 rounded-lg border border-[#EAECF0] p-3"><input type="checkbox" checked={status?.enabled === true} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ enabled: e.target.checked })} className="mt-0.5 accent-[#00B386]"/><span><b className="block text-sm text-[#344054]">Observation only</b><small className="text-xs text-[#667085]">Does not create orders, fills or execution intents.</small></span></label>
            <label className="flex min-w-0 items-start gap-3 rounded-lg border border-[#EAECF0] p-3"><input type="checkbox" checked={status?.telegramEnabled === true} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ telegramEnabled: e.target.checked })} className="mt-0.5 accent-[#00B386]"/><span><b className="block text-sm text-[#344054]">Telegram observation alerts</b><small className="text-xs text-[#667085]">Credentials and TELEGRAM_ENABLED are separate server-side requirements.</small></span></label>
            <label className="flex min-w-0 items-start gap-3 rounded-lg border border-[#EAECF0] p-3"><input type="checkbox" checked={status?.dailyReportsEnabled !== false} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ dailyReportsEnabled: e.target.checked })} className="mt-0.5 accent-[#00B386]"/><span><b className="block text-sm text-[#344054]">Daily report generation</b><small className="text-xs text-[#667085]">Reports contain observed outcomes, not account P&amp;L.</small></span></label>
            <label className="flex min-w-0 items-start gap-3 rounded-lg border border-[#D8EAE5] bg-[#F7FCFA] p-3"><input type="checkbox" checked={status?.snipperForecastTelegramEnabled !== false} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ snipperForecastTelegramEnabled: e.target.checked })} className="mt-0.5 accent-[#00B386]"/><span><b className="block text-sm text-[#344054]">Tomorrow’s SNIPPER Telegram summary</b><small className="text-xs text-[#667085]">Separate from intraday monitoring. Runs after 20:05 IST; no orders are created.</small></span></label>
            <label className="flex min-w-0 items-start gap-3 rounded-lg border border-[#EAECF0] p-3"><input type="checkbox" checked={status?.provisionalAlerts === true} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => void saveSettings({ provisionalAlerts: e.target.checked })} className="mt-0.5 accent-[#00B386]"/><span><b className="block text-sm text-[#344054]">Provisional warnings</b><small className="text-xs text-[#667085]">Off by default; never treated as confirmed signals.</small></span></label>
          </div>
          <div className="mt-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-[#667085]">Registered strategies</h3><div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">{strategies.map((strategy) => { const supported = strategy.id === 'sniper_dual_side'; const checked = enabledStrategies.includes(strategy.id); return <label key={strategy.id} className={`flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 ${supported ? 'border-[#D8EAE5] bg-[#F7FCFA]' : 'border-[#EAECF0] bg-[#F9FAFB]'}`}><input type="checkbox" checked={checked} disabled={!supported || Boolean(busy) || isVercelUnavailable} onChange={(e) => { const next = e.target.checked ? [...enabledStrategies, strategy.id] : enabledStrategies.filter((id) => id !== strategy.id); void saveSettings({ enabledStrategies: next }); }} className="accent-[#00B386]"/><span className="min-w-0 flex-1 truncate text-xs font-medium text-[#344054]">{strategy.name}</span><span className="text-[10px] text-[#667085]">{supported ? 'monitoring wired' : 'not wired'}</span></label>; })}</div></div>
          <div className="mt-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-[#667085]">Notification categories</h3><div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">{NOTIFICATION_CATEGORIES.map(([value, label]) => <label key={value} className="flex items-center gap-2 text-xs text-[#344054]"><input type="checkbox" checked={categories.includes(value)} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => { const next = e.target.checked ? [...categories, value] : categories.filter((item) => item !== value); void saveSettings({ notificationCategories: next }); }} className="accent-[#00B386]"/>{label}</label>)}</div></div>
        </article>

        <article className="min-w-0 rounded-xl border border-[#E4E7EC] bg-white p-4 md:p-5">
          <div className="flex items-center gap-2"><Clock3 size={17} className="text-[#008B68]"/><h2 className="text-base font-semibold text-[#1E2233]">Daily scheduler · IST</h2></div>
          <p className="mt-2 text-xs text-[#667085]">Regular NSE session only. Weekends, verified holidays and unverified special sessions are skipped. The independent tomorrow’s SNIPPER preparation job runs at 20:05 IST.</p>
          <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">{Object.entries(schedule).map(([job, time]) => <label key={job} className="flex items-center justify-between gap-3 rounded-lg bg-[#F8F9FB] px-3 py-2"><span className="min-w-0 truncate text-xs font-medium text-[#344054]">{job.replaceAll('_', ' ')}</span><input type="time" value={time} disabled={Boolean(busy) || isVercelUnavailable} onChange={(e) => setScheduleDraft((prev) => ({ ...prev, [job]: e.target.value }))} className="rounded border border-[#D0D5DD] bg-white px-2 py-1 text-xs"/></label>)}</div>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable} onClick={() => void saveSettings({ schedule: scheduleDraft })} className="mt-3 rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-semibold text-[#344054] disabled:opacity-50">Save schedule</button>
          <div className="mt-4 rounded-lg border border-[#D8EAE5] bg-[#F7FCFA] p-3 text-xs text-[#344054]"><p><b>Next:</b> {status?.nextScheduledTask ? `${String(status.nextScheduledTask.job)} · ${String(status.nextScheduledTask.date)} ${String(status.nextScheduledTask.time)} IST` : 'No task scheduled while monitoring is off.'}</p><p className="mt-1"><b>Last completed:</b> {String(status?.lastCompletedTask ?? 'none')}</p><p className="mt-1"><b>Worker heartbeat:</b> {String(status?.workerHeartbeatAt ?? 'unavailable')}</p></div>
        </article>
      </section>

      <section className="rounded-xl border border-[#E4E7EC] bg-white p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-base font-semibold text-[#1E2233]">Actions and daily report</h2><p className="mt-1 text-xs text-[#667085]">Telegram Test uses the persistent outbox and is independent of market hours or Upstox.</p></div><div className="flex flex-wrap gap-2">
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable || status?.enabled === true} onClick={() => void act('start', 'start')} className="inline-flex items-center gap-1.5 rounded-lg bg-[#00B386] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Play size={13}/>Start Monitoring</button>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable || status?.enabled !== true} onClick={() => void act('stop', 'stop')} className="inline-flex items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-semibold text-[#344054] disabled:opacity-50"><Square size={13}/>Stop Monitoring</button>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable} onClick={() => void act('health-check', 'health-check')} className="rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-semibold text-[#344054] disabled:opacity-50">Health Check</button>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable || !telegramConfigured} onClick={() => void act('telegram-test', 'telegram-test')} className="rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-semibold text-[#344054] disabled:opacity-50">{busy === 'telegram-test' ? 'Sending test…' : 'Telegram Test'}</button>
          <button type="button" disabled={Boolean(busy) || isVercelUnavailable} onClick={() => void act('report', 'report')} className="inline-flex items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-semibold text-[#344054] disabled:opacity-50"><FileText size={13}/>Generate Report</button>
          {(['json', 'csv', 'html'] as const).map((format) => <button key={format} type="button" disabled={Boolean(busy) || isVercelUnavailable || !status?.latestReport} onClick={() => void download(format)} className="inline-flex items-center gap-1 rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-semibold text-[#344054] disabled:opacity-50"><Download size={12}/>{format.toUpperCase()}</button>)}
        </div></div>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="min-w-0"><h3 className="text-xs font-semibold uppercase tracking-wide text-[#667085]">Latest Sniper observations</h3>{(status?.latestSignals ?? []).filter((item) => item.strategyId === 'sniper_dual_side').length === 0 ? <p className="mt-2 rounded-lg bg-[#F8F9FB] p-3 text-xs text-[#667085]">No persisted Sniper observations.</p> : <div className="mt-2 space-y-2">{(status?.latestSignals ?? []).filter((item) => item.strategyId === 'sniper_dual_side').slice(0, 8).map((item) => <div key={String(item.eventId)} className="flex flex-wrap justify-between gap-2 rounded-lg border border-[#EAECF0] p-3 text-xs"><span className="font-semibold text-[#344054]">{String(item.category)} · {String(((item.payload as Record<string, unknown> | undefined)?.optionType ?? 'system'))}</span><span className="text-[#667085]">{new Date(Number(item.eventTime) * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</span></div>)}</div>}</div>
          <div className="min-w-0"><h3 className="text-xs font-semibold uppercase tracking-wide text-[#667085]">Notification delivery history</h3>{(status?.notificationHistory ?? []).length === 0 ? <p className="mt-2 rounded-lg bg-[#F8F9FB] p-3 text-xs text-[#667085]">No notification deliveries.</p> : <div className="mt-2 space-y-2">{(status?.notificationHistory ?? []).slice(0, 8).map((item) => <div key={String(item.event_id)} className="flex flex-wrap justify-between gap-2 rounded-lg border border-[#EAECF0] p-3 text-xs"><span className="font-semibold text-[#344054]">{String(item.category)} · {String(item.status)}</span><span className="text-[#667085]">Attempts {String(item.attempts)} · {String(item.last_attempt_at ?? item.updated_at)}</span></div>)}</div>}</div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="min-w-0"><h3 className="text-xs font-semibold uppercase tracking-wide text-[#667085]">Daily report history</h3>{(status?.reportHistory ?? []).length === 0 ? <p className="mt-2 rounded-lg bg-[#F8F9FB] p-3 text-xs text-[#667085]">No persisted daily reports.</p> : <div className="mt-2 space-y-2">{(status?.reportHistory ?? []).slice(0, 8).map((report) => <div key={report.sessionDate} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EAECF0] p-3 text-xs"><span className="font-semibold text-[#344054]">{report.sessionDate} · {report.createdAt}</span><div className="flex gap-1">{(['json', 'csv', 'html'] as const).map((format) => <button key={format} type="button" disabled={Boolean(busy)} onClick={() => void download(format, report.sessionDate)} className="rounded border border-[#D0D5DD] px-2 py-1 font-semibold text-[#344054] disabled:opacity-50">{format.toUpperCase()}</button>)}</div></div>)}</div>}</div>
          <div className="min-w-0"><h3 className="text-xs font-semibold uppercase tracking-wide text-[#667085]">Recent worker errors</h3>{((status?.recentErrors as Array<Record<string, unknown>> | undefined) ?? []).length === 0 ? <p className="mt-2 rounded-lg bg-[#F8F9FB] p-3 text-xs text-[#667085]">No recent persisted monitoring errors.</p> : <div className="mt-2 space-y-2">{((status?.recentErrors as Array<Record<string, unknown>> | undefined) ?? []).slice(0, 8).map((item) => <div key={String(item.eventId)} className="rounded-lg border border-[#F2C8C1] bg-[#FEF2F0] p-3 text-xs text-[#B42318]">{String(item.category)} · {String(((item.payload as Record<string, unknown> | undefined)?.reason ?? (item.payload as Record<string, unknown> | undefined)?.message ?? 'Monitoring event'))}</div>)}</div>}</div>
        </div>
        {Boolean(status?.lastError) && <p role="alert" className="mt-3 rounded-lg border border-[#F2C8C1] bg-[#FEF2F0] p-3 text-xs text-[#B42318]">Recent worker error: {String(status?.lastError)}</p>}
        {status?.vercelUnavailable === true && <p className="mt-3 text-xs text-[#8A6500]">This Vercel instance does not own the local SQLite database or continuous worker.</p>}
      </section>

      <section className="flex flex-wrap items-center gap-2 rounded-xl border border-[#D8EAE5] bg-[#F7FCFA] p-4 text-xs text-[#344054]"><ShieldCheck size={16} className="text-[#008B68]"/><b>Safety state:</b> {String(status?.tradingMode ?? 'unknown').toUpperCase()} · armed {status?.armed ? 'true' : 'false'} · kill switch {status?.killSwitch ? 'active' : 'inactive'} · live trading {status?.liveTradingEnabled ? 'enabled' : 'disabled'} · monitoring is observation-only.</section>
    </>}
  </main>;
}
