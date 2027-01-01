import { Monitor, Moon, Sun } from 'lucide-react';
import type { ThemePreference } from '../lib/theme';

interface ThemeToggleProps {
  value: ThemePreference;
  onChange: (next: ThemePreference) => void;
  compact?: boolean;
}

const OPTIONS: Array<{ id: ThemePreference; label: string; Icon: typeof Sun }> = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
  { id: 'system', label: 'System', Icon: Monitor },
];

export function ThemeToggle({ value, onChange, compact = false }: ThemeToggleProps) {
  if (compact) {
    const nextOrder: ThemePreference = value === 'light' ? 'dark' : value === 'dark' ? 'system' : 'light';
    const current = OPTIONS.find((o) => o.id === value) ?? OPTIONS[0];
    const CurrentIcon = current.Icon;
    return (
      <button
        type="button"
        onClick={() => onChange(nextOrder)}
        title={`Theme: ${current.label} (click to switch to ${nextOrder})`}
        aria-label={`Theme: ${current.label}. Switch to ${nextOrder}.`}
        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface)] text-[var(--nd-body)] hover:bg-[var(--nd-surface-hover)] hover:text-[var(--nd-ink)] cursor-pointer transition-colors"
      >
        <CurrentIcon className="h-3.5 w-3.5" />
      </button>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label="Theme preference"
      className="inline-flex items-center rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] p-0.5"
    >
      {OPTIONS.map(({ id, label, Icon }) => {
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              active
                ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs border border-[var(--nd-border)]'
                : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)] border border-transparent'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
