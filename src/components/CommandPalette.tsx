import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BriefcaseBusiness,
  CornerDownLeft,
  FileText,
  FlaskConical,
  Globe,
  HelpCircle,
  Keyboard,
  LineChart,
  Link2,
  Monitor,
  Moon,
  Newspaper,
  Search,
  Settings2,
  Sun,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { ALL_SYMBOL_IDS, SYMBOL_CATALOG, type SymbolId } from '../types/trading';
import type { ThemePreference } from '../lib/theme';

export type PaletteTab =
  | 'terminal'
  | 'orders'
  | 'positions'
  | 'outcomes'
  | 'performance'
  | 'research'
  | 'automation'
  | 'settings'
  | 'backtest'
  | 'strategies'
  | 'history'
  | 'snipper'
  | 'gift'
  | 'news'
  | 'ai-intelligence'
  | 'guide';

interface PaletteItem {
  id: string;
  group: 'Pages' | 'Markets' | 'Actions';
  label: string;
  hint: string;
  keywords?: string;
  icon: typeof LineChart;
  badge?: string;
  disabled?: boolean;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectTab: (tab: PaletteTab) => void;
  onSelectSymbol: (sym: SymbolId) => void;
  onThemeChange: (pref: ThemePreference) => void;
  onReconnectUpstox: () => void;
  onOpenShortcuts?: () => void;
  currentTab: string;
  currentSymbol: SymbolId;
  themePreference: ThemePreference;
}

export function CommandPalette({
  open,
  onClose,
  onSelectTab,
  onSelectSymbol,
  onThemeChange,
  onReconnectUpstox,
  onOpenShortcuts,
  currentTab,
  currentSymbol,
  themePreference,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo<PaletteItem[]>(() => {
    const pages: PaletteItem[] = [
      { id: 'tab-terminal', group: 'Pages', label: 'Terminal', hint: 'Live charts, drawings & option chain', keywords: 'chart scalp groww tradingview', icon: LineChart, run: () => onSelectTab('terminal') },
      { id: 'tab-orders', group: 'Pages', label: 'Orders', hint: 'Paper & broker order book', keywords: 'fills executions', icon: FileText, run: () => onSelectTab('orders') },
      { id: 'tab-positions', group: 'Pages', label: 'Positions', hint: 'Open & closed intraday positions', keywords: 'pnl holdings', icon: BriefcaseBusiness, run: () => onSelectTab('positions') },
      { id: 'tab-outcomes', group: 'Pages', label: 'Signals', hint: 'Signal journal & outcome grading', keywords: 'journal setups', icon: Activity, run: () => onSelectTab('outcomes') },
      { id: 'tab-performance', group: 'Pages', label: 'Performance', hint: 'Separated execution ledgers & curves', keywords: 'equity drawdown winrate', icon: BarChart3, run: () => onSelectTab('performance') },
      { id: 'tab-backtest', group: 'Pages', label: 'Backtest', hint: 'Estimated spot/delta simulation', keywords: 'replay simulator', icon: TrendingUp, run: () => onSelectTab('backtest') },
      { id: 'tab-strategies', group: 'Pages', label: 'Strategy Lab', hint: 'Tune ORB, Sniper & OB parameters', keywords: 'parameters lab config', icon: FlaskConical, run: () => onSelectTab('strategies') },
      { id: 'tab-research', group: 'Pages', label: 'Actual Option Research', hint: 'Persisted CE/PE candle replay', keywords: 'fund flow phase3', icon: BarChart3, run: () => onSelectTab('research') },
      { id: 'tab-ai-intelligence', group: 'Pages', label: 'AI Intelligence', hint: 'ML readiness, adapters & safety gates', keywords: 'ml ai model readiness shadow', icon: FlaskConical, run: () => onSelectTab('ai-intelligence') },
      { id: 'tab-history', group: 'Pages', label: '15-Year Context', hint: 'Long-term daily regime archive', keywords: 'historical macro', icon: LineChart, run: () => onSelectTab('history') },
      { id: 'tab-snipper', group: 'Pages', label: 'SNIPPER Levels', hint: 'Formulas, ladders & session inputs', keywords: 'fundflow h1 h2 l1 l2 ff', icon: Zap, run: () => onSelectTab('snipper') },
      { id: 'tab-gift', group: 'Pages', label: 'GIFT Nifty', hint: 'Premarket futures & 9:14 indication', keywords: 'premarket gap', icon: Globe, run: () => onSelectTab('gift') },
      { id: 'tab-news', group: 'Pages', label: 'News Pulse', hint: 'Headline feed & sentiment overview', keywords: 'headlines sentiment macro', icon: Newspaper, run: () => onSelectTab('news') },
      { id: 'tab-automation', group: 'Pages', label: 'Automation', hint: 'Upstox auth, monitoring & schedules', keywords: 'cron scheduler telegram', icon: Settings2, run: () => onSelectTab('automation') },
      { id: 'tab-settings', group: 'Pages', label: 'Settings', hint: 'Algo guardrails, risk limits & theme', keywords: 'risk kill switch paper live', icon: Settings2, run: () => onSelectTab('settings') },
      { id: 'tab-guide', group: 'Pages', label: 'Help / Guide', hint: 'Keyboard shortcuts & strategy docs', keywords: 'docs tutorial', icon: HelpCircle, run: () => onSelectTab('guide') },
    ];

    const markets: PaletteItem[] = ALL_SYMBOL_IDS.map((symId) => {
      const meta = SYMBOL_CATALOG[symId];
      return {
        id: `sym-${symId}`,
        group: 'Markets',
        label: meta.shortName,
        hint: `${meta.displayName}${symId === currentSymbol ? ' · active' : ''}`,
        keywords: `${symId} ${meta.exchange}`,
        icon: LineChart,
        run: () => {
          onSelectSymbol(symId);
          onSelectTab('terminal');
        },
      };
    });

    const futureMarkets: PaletteItem[] = [
      { id: 'soon-forex', group: 'Markets', label: 'Forex (FX Majors)', hint: 'EUR/USD, USD/INR, GBP/USD — integration planned', keywords: 'forex fx currency coming soon', icon: Globe, badge: 'Soon', disabled: true, run: () => {} },
      { id: 'soon-crypto', group: 'Markets', label: 'Crypto Markets', hint: 'BTC, ETH spot & perpetuals — integration planned', keywords: 'crypto bitcoin ethereum coming soon', icon: Globe, badge: 'Soon', disabled: true, run: () => {} },
      { id: 'soon-global', group: 'Markets', label: 'Global Indices', hint: 'S&P 500, NASDAQ, Nikkei — integration planned', keywords: 'global international sp500 nasdaq coming soon', icon: Globe, badge: 'Soon', disabled: true, run: () => {} },
    ];

    const actions: PaletteItem[] = [
      ...(onOpenShortcuts
        ? [{ id: 'act-shortcuts', group: 'Actions' as const, label: 'Keyboard Shortcuts', hint: 'View terminal & global hotkeys (?)', keywords: 'keys help hotkeys', icon: Keyboard, run: onOpenShortcuts }]
        : []),
      { id: 'act-theme-light', group: 'Actions', label: 'Theme: Light', hint: themePreference === 'light' ? 'Active' : 'Crisp bright terminal', keywords: 'appearance mode', icon: Sun, run: () => onThemeChange('light') },
      { id: 'act-theme-dark', group: 'Actions', label: 'Theme: Dark', hint: themePreference === 'dark' ? 'Active' : 'Deep obsidian trading desk', keywords: 'appearance night mode', icon: Moon, run: () => onThemeChange('dark') },
      { id: 'act-theme-system', group: 'Actions', label: 'Theme: System', hint: themePreference === 'system' ? 'Active' : 'Match device preference', keywords: 'appearance auto', icon: Monitor, run: () => onThemeChange('system') },
      { id: 'act-upstox', group: 'Actions', label: 'Reconnect Upstox', hint: 'Refresh broker session', keywords: 'broker login token auth', icon: Link2, run: onReconnectUpstox },
    ];

    return [...pages, ...markets, ...futureMarkets, ...actions];
  }, [currentSymbol, onOpenShortcuts, onReconnectUpstox, onSelectSymbol, onSelectTab, onThemeChange, themePreference]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) =>
      `${item.label} ${item.hint} ${item.group} ${item.keywords ?? ''}`.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    setActiveIndex((prev) => (filtered.length === 0 ? 0 : Math.min(prev, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLButtonElement>(`[data-idx="${activeIndex}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const grouped: Array<{ name: PaletteItem['group']; rows: Array<{ item: PaletteItem; index: number }> }> = [];
  filtered.forEach((item, index) => {
    let bucket = grouped.find((g) => g.name === item.group);
    if (!bucket) {
      bucket = { name: item.group, rows: [] };
      grouped.push(bucket);
    }
    bucket.rows.push({ item, index });
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      if (filtered[activeIndex].disabled) return;
      filtered[activeIndex].run();
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center pt-[10vh] px-3 bg-black/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Quick command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] shadow-2xl overflow-hidden nd-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--nd-border)]">
          <Search className="w-4 h-4 text-[var(--nd-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="QuantAxis — Jump to page, market, or action..."
            className="flex-1 bg-transparent text-sm text-[var(--nd-ink)] placeholder:text-[var(--nd-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="nd-kbd cursor-pointer hover:text-[var(--nd-ink)]"
          >
            Esc
          </button>
        </div>

        <div ref={listRef} className="max-h-[58vh] overflow-y-auto p-1.5 space-y-2">
          {grouped.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--nd-muted)]">
              No matching pages, symbols, or actions.
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.name}>
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--nd-muted)]">
                  {group.name}
                </div>
                <div className="space-y-0.5">
                  {group.rows.map(({ item, index }) => {
                    const Icon = item.icon;
                    const selected = index === activeIndex;
                    const isCurrentPage = item.id === `tab-${currentTab}`;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-idx={index}
                        disabled={item.disabled}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => {
                          if (item.disabled) return;
                          item.run();
                          onClose();
                        }}
                        className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-left transition-colors ${
                          item.disabled
                            ? 'opacity-65 cursor-not-allowed text-[var(--nd-muted)]'
                            : selected
                            ? 'bg-[var(--nd-accent-soft)] text-[var(--nd-ink)] cursor-pointer'
                            : 'text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)] cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              item.disabled
                                ? 'text-[var(--nd-muted)]'
                                : selected
                                ? 'text-[var(--nd-accent)]'
                                : 'text-[var(--nd-muted)]'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate flex items-center gap-1.5">
                              <span>{item.label}</span>
                              {isCurrentPage && (
                                <span className="text-[10px] font-normal text-[var(--nd-accent)]">
                                  current
                                </span>
                              )}
                              {item.badge && (
                                <span className="rounded border border-[var(--qa-border-strong)] bg-[var(--qa-bg-secondary)] px-1.5 py-0 text-[9.5px] font-medium text-[var(--qa-text-secondary)]">
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--nd-muted)] truncate">
                              {item.hint}
                            </div>
                          </div>
                        </div>
                        {selected && !item.disabled && (
                          <CornerDownLeft className="w-3.5 h-3.5 text-[var(--nd-accent)] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)] text-[10px] text-[var(--nd-muted)]">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <span className="nd-kbd">↑</span>
              <span className="nd-kbd">↓</span>
              navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="nd-kbd">↵</span>
              open
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <span className="nd-kbd">⌘K</span>
            or
            <span className="nd-kbd">Ctrl+K</span>
          </span>
        </div>
      </div>
    </div>
  );
}
