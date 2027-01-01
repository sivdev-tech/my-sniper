import { useState } from 'react';
import {
  Activity,
  Link2,
  Palette,
  Settings2,
  Shield,
  SlidersHorizontal,
  Terminal,
  Wallet,
} from 'lucide-react';
import { AlgoDeskView } from './AlgoDeskView';
import { ThemeToggle } from './ThemeToggle';
import type { AlgoMode } from '../types/algo';
import type { ThemePreference } from '../lib/theme';

interface SettingsViewProps {
  onStatusChange?: (armed: boolean, mode: AlgoMode) => void;
  onNavigateTab: (tab: 'backtest' | 'snipper') => void;
  onRequestModeChange?: (mode: AlgoMode) => void;
  globalMode?: AlgoMode;
  themePreference?: ThemePreference;
  onThemeChange?: (next: ThemePreference) => void;
}

type SettingsSection =
  | 'all'
  | 'appearance'
  | 'broker'
  | 'strategy'
  | 'risk'
  | 'paper'
  | 'observation'
  | 'security'
  | 'diagnostics';

const SECTIONS: Array<{ id: SettingsSection; label: string; Icon: typeof Settings2 }> = [
  { id: 'all', label: 'Overview & Engine', Icon: Settings2 },
  { id: 'appearance', label: 'Appearance', Icon: Palette },
  { id: 'broker', label: 'Broker Connection', Icon: Link2 },
  { id: 'strategy', label: 'Strategy Selection', Icon: SlidersHorizontal },
  { id: 'risk', label: 'Risk Management', Icon: Shield },
  { id: 'paper', label: 'Paper Execution', Icon: Wallet },
  { id: 'observation', label: 'Observation & Automation', Icon: Activity },
  { id: 'security', label: 'Security', Icon: Shield },
  { id: 'diagnostics', label: 'Diagnostics', Icon: Terminal },
];

export function SettingsView({
  onStatusChange,
  onNavigateTab,
  onRequestModeChange,
  globalMode,
  themePreference = 'light',
  onThemeChange,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSection>('all');

  const showAlgoEngine =
    section === 'all' ||
    section === 'broker' ||
    section === 'strategy' ||
    section === 'risk' ||
    section === 'paper';

  return (
    <main className="mx-auto w-full max-w-[1520px] space-y-4 px-4 py-4 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-[var(--nd-accent)]" />
            <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">Settings</h1>
          </div>
          <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
            Configure appearance, review broker status, and manage strategy and safety controls. Dangerous execution controls remain isolated and disarmed by default.
          </p>
        </div>
        {onThemeChange && (
          <ThemeToggle value={themePreference} onChange={onThemeChange} />
        )}
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] gap-4">
        <nav aria-label="Settings sections" className="nd-panel p-2 h-fit lg:sticky lg:top-16">
          <ul className="space-y-0.5">
            {SECTIONS.map(({ id, label, Icon }) => {
              const active = section === id;
              return (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => setSection(id)}
                    className={`w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--nd-surface-muted)] text-[var(--nd-ink)] font-semibold ring-1 ring-inset ring-[var(--nd-accent)]/40'
                        : 'text-[var(--nd-muted)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)]'
                    }`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0 space-y-4">
          {(section === 'all' || section === 'appearance') && (
            <section className="nd-panel p-4 space-y-3" aria-label="Appearance settings">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Appearance</h2>
                  <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
                    Switch between light trading theme, deep navy/charcoal dark theme, or follow your OS preference.
                  </p>
                </div>
                {onThemeChange && (
                  <ThemeToggle value={themePreference} onChange={onThemeChange} />
                )}
              </div>
              <p className="text-[11px] text-[var(--nd-muted)]">
                Preference is saved locally in this browser (`niftydesk.theme`) and applied to charts, option chain, and every workspace view.
              </p>
            </section>
          )}

          {section === 'observation' && (
            <section className="nd-panel p-4 space-y-2">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Observation &amp; Automation</h2>
              <p className="text-xs text-[var(--nd-body)] leading-relaxed">
                Continuous observation monitoring, Telegram alerts, daily data health checks, and recovery controls live in the dedicated <b>Automation</b> view so they never interfere with execution settings.
              </p>
              <a
                href="#automation"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--nd-accent)] hover:underline"
              >
                Open Automation Center →
              </a>
            </section>
          )}

          {section === 'security' && (
            <section className="nd-panel p-4 space-y-3">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Security &amp; Execution Safety</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-3">
                  <div className="font-semibold text-[var(--nd-ink)]">Credentials Storage</div>
                  <p className="mt-1 text-[var(--nd-muted)]">
                    Upstox API key, secret, and access tokens stay strictly on the server. They are never displayed or stored in browser JavaScript.
                  </p>
                </div>
                <div className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-3">
                  <div className="font-semibold text-[var(--nd-ink)]">Live Trading Lock</div>
                  <p className="mt-1 text-[var(--nd-muted)]">
                    Live order routing is disabled in this release. PAPER mode starts disarmed with the kill switch active until explicitly changed by the operator.
                  </p>
                </div>
              </div>
            </section>
          )}

          {section === 'diagnostics' && (
            <section className="nd-panel p-4 space-y-3">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Diagnostics &amp; Data Sources</h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-3">
                  <dt className="text-[11px] text-[var(--nd-muted)]">Primary Ledger</dt>
                  <dd className="mt-0.5 font-mono text-[var(--nd-ink)]">SQLite execution coordinator</dd>
                </div>
                <div className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-3">
                  <dt className="text-[11px] text-[var(--nd-muted)]">Canonical Strategy Formula</dt>
                  <dd className="mt-0.5 font-mono text-[var(--nd-ink)]">fundflow_opposite_premium_sniper_v1 · snipper_2611 (+8)</dd>
                </div>
                <div className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-3">
                  <dt className="text-[11px] text-[var(--nd-muted)]">Environment Mode</dt>
                  <dd className="mt-0.5 font-mono text-[var(--nd-ink)]">{(globalMode ?? 'paper').toUpperCase()} · Observation-only safe mode</dd>
                </div>
                <div className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-3">
                  <dt className="text-[11px] text-[var(--nd-muted)]">Browser Theme Key</dt>
                  <dd className="mt-0.5 font-mono text-[var(--nd-ink)]">niftydesk.theme ({themePreference})</dd>
                </div>
              </dl>
            </section>
          )}

          {showAlgoEngine && (
            <section className="space-y-3">
              {section !== 'all' && (
                <div className="rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-3.5 py-2 text-[11px] text-[var(--nd-muted)]">
                  Showing full Algo &amp; Execution controls below. All safety rules, risk caps, and confirmation gates are preserved without modification.
                </div>
              )}
              <div className="nd-panel overflow-hidden p-1 sm:p-2">
                <AlgoDeskView
                  onStatusChange={onStatusChange}
                  onNavigateTab={onNavigateTab}
                  onRequestModeChange={onRequestModeChange}
                  globalMode={globalMode}
                />
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
