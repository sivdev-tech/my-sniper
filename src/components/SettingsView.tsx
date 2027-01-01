import { Bell, Palette, Shield } from 'lucide-react';
import { AlgoDeskView } from './AlgoDeskView';
import { ThemeToggle } from './ThemeToggle';
import type { AlgoMode } from '../types/algo';
import type { ThemePreference } from '../lib/theme';
import type { DensityMode } from '../lib/density';

interface SettingsViewProps {
  onStatusChange?: (armed: boolean, mode: AlgoMode) => void;
  onNavigateTab: (tab: 'backtest' | 'snipper') => void;
  onRequestModeChange?: (mode: AlgoMode) => void;
  globalMode?: AlgoMode;
  themePreference?: ThemePreference;
  onThemeChange?: (next: ThemePreference) => void;
  density?: DensityMode;
  onDensityChange?: (next: DensityMode) => void;
}

export function SettingsView({
  onStatusChange,
  onNavigateTab,
  onRequestModeChange,
  globalMode,
  themePreference = 'light',
  onThemeChange,
  density = 'compact',
  onDensityChange,
}: SettingsViewProps) {
  return (
    <main className="mx-auto w-full max-w-[1440px] space-y-5 px-4 py-4 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">Settings</h1>
          <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
            All Kill Switch, trading, risk, strategy, alert, and display controls in one place.
          </p>
        </div>
        <a
          href="#automation"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] px-3 py-1.5 text-xs font-medium text-[var(--nd-body)] hover:text-[var(--nd-ink)] hover:bg-[var(--nd-surface-hover)]"
        >
          <Bell className="h-3.5 w-3.5 text-[var(--nd-accent)]" />
          Automation &amp; Telegram →
        </a>
      </header>

      {/* Display & System Strip — right on the same single page */}
      <section aria-label="Display and safety overview" className="nd-panel p-4 grid grid-cols-1 lg:grid-cols-3 gap-4 items-center">
        <div className="flex flex-wrap items-center justify-between gap-3 lg:border-r lg:border-[var(--nd-border)] lg:pr-4">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-[var(--nd-accent)] shrink-0" />
            <div>
              <div className="text-xs font-semibold text-[var(--nd-ink)]">Theme</div>
              <div className="text-[11px] text-[var(--nd-muted)]">Light, dark, or system</div>
            </div>
          </div>
          {onThemeChange && (
            <ThemeToggle value={themePreference} onChange={onThemeChange} />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 lg:border-r lg:border-[var(--nd-border)] lg:pr-4">
          <div>
            <div className="text-xs font-semibold text-[var(--nd-ink)]">Table Density</div>
            <div className="text-[11px] text-[var(--nd-muted)]">Row spacing across tables</div>
          </div>
          {onDensityChange && (
            <div className="inline-flex items-center rounded-lg border border-[var(--qa-border)] bg-[var(--qa-bg-secondary)] p-0.5">
              {(['compact', 'comfortable'] as const).map((mode) => {
                const active = density === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onDensityChange(mode)}
                    className={`px-3 py-1 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--qa-surface)] text-[var(--qa-text-primary)] shadow-xs'
                        : 'text-[var(--qa-text-secondary)] hover:text-[var(--qa-text-primary)]'
                    }`}
                  >
                    {mode}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-start gap-2 text-[11px] text-[var(--nd-muted)]">
          <Shield className="h-4 w-4 text-[var(--nd-amber)] shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-[var(--nd-ink)]">Mode: {(globalMode ?? 'paper').toUpperCase()}</span>
            {' · '}Live Upstox orders stay locked in <code className="font-mono">serverSafety.ts</code> (HTTP 403) until unlocked with static IP &amp; token. Credentials stay server-side.
          </div>
        </div>
      </section>

      {/* Unified Algo, Kill Switch, Risk & Strategy Settings */}
      <section className="nd-panel overflow-hidden p-3 sm:p-5">
        <AlgoDeskView
          onStatusChange={onStatusChange}
          onNavigateTab={onNavigateTab}
          onRequestModeChange={onRequestModeChange}
          globalMode={globalMode}
        />
      </section>
    </main>
  );
}
