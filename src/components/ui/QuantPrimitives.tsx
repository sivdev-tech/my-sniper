import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  XCircle,
} from 'lucide-react';
import { formatInr } from '../../engine/indicators';

export type QuantTone = 'neutral' | 'brand' | 'bull' | 'bear' | 'flow' | 'warn' | 'info';

const TONE_TEXT: Record<QuantTone, string> = {
  neutral: 'text-[var(--qa-text-secondary)]',
  brand: 'text-[var(--qa-brand)]',
  bull: 'text-[var(--qa-bull)]',
  bear: 'text-[var(--qa-bear)]',
  flow: 'text-[var(--qa-flow)]',
  warn: 'text-[var(--qa-warn)]',
  info: 'text-[var(--qa-info)]',
};

const TONE_BG: Record<QuantTone, string> = {
  neutral: 'bg-[var(--qa-bg-secondary)] border-[var(--qa-border)] text-[var(--qa-text-secondary)]',
  brand: 'bg-[var(--qa-brand-soft)] border-[var(--qa-brand)]/35 text-[var(--qa-brand)]',
  bull: 'bg-[var(--qa-bull-soft)] border-[var(--qa-bull)]/35 text-[var(--qa-bull)]',
  bear: 'bg-[var(--qa-bear-soft)] border-[var(--qa-bear)]/35 text-[var(--qa-bear)]',
  flow: 'bg-[var(--qa-flow-soft)] border-[var(--qa-flow)]/35 text-[var(--qa-flow)]',
  warn: 'bg-[var(--qa-warn-soft)] border-[var(--qa-warn)]/35 text-[var(--qa-warn)]',
  info: 'bg-[var(--qa-info-soft)] border-[var(--qa-info)]/35 text-[var(--qa-info)]',
};

export function formatCompactInr(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_00_00_000) return `${sign}₹${(abs / 1_00_00_000).toFixed(2)}Cr`;
  if (abs >= 1_00_000) return `${sign}₹${(abs / 1_00_000).toFixed(2)}L`;
  return formatInr(value);
}

export function formatSignedInr(value: number): string {
  return `${value > 0 ? '+' : ''}${formatInr(value)}`;
}

/**
 * Reusable metric readout with optional delta and hover emphasis.
 */
export function MetricCard({
  label,
  value,
  sub,
  tone = 'neutral',
  className = '',
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: QuantTone;
  className?: string;
}) {
  return (
    <div
      className={`qa-card rounded-xl px-3.5 py-3 flex flex-col justify-between gap-1 min-w-0 ${className}`}
    >
      <div className="text-[11px] font-medium text-[var(--qa-text-secondary)] truncate">{label}</div>
      <div
        className={`font-mono text-lg font-semibold tabular-nums leading-tight truncate ${
          tone === 'neutral' ? 'text-[var(--qa-text-primary)]' : TONE_TEXT[tone]
        }`}
      >
        {value}
      </div>
      {sub && (
        <div className="text-[11px] text-[var(--qa-text-secondary)] truncate">{sub}</div>
      )}
    </div>
  );
}

/**
 * Semantic status indicator pairing color + icon + explicit text label (never color alone).
 */
export function StatusBadge({
  label,
  tone = 'neutral',
  kind,
  className = '',
}: {
  label: string;
  tone?: QuantTone;
  kind?: 'ok' | 'warn' | 'error' | 'pending' | 'info';
  className?: string;
}) {
  const Icon =
    kind === 'ok'
      ? CheckCircle2
      : kind === 'warn'
      ? AlertTriangle
      : kind === 'error'
      ? XCircle
      : kind === 'pending'
      ? Clock
      : kind === 'info'
      ? Info
      : AlertCircle;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${TONE_BG[tone]} ${className}`}
    >
      {kind && <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

/**
 * Live numeric price readout with a subtle directional flash on genuine value changes.
 */
export function PriceValue({
  value,
  formatted,
  className = '',
}: {
  value: number | null | undefined;
  formatted: string;
  className?: string;
}) {
  const prevRef = useRef<number | null>(null);
  const [flash, setFlash] = useState<'up' | 'down' | null>(null);

  useEffect(() => {
    if (value == null || !Number.isFinite(value)) return;
    const prev = prevRef.current;
    prevRef.current = value;
    if (prev == null || prev === value) return;
    setFlash(value > prev ? 'up' : 'down');
    const timer = window.setTimeout(() => setFlash(null), 440);
    return () => window.clearTimeout(timer);
  }, [value]);

  return (
    <span
      className={`font-mono tabular-nums px-0.5 transition-colors ${
        flash === 'up' ? 'qa-flash-up' : flash === 'down' ? 'qa-flash-down' : ''
      } ${className}`}
    >
      {formatted}
    </span>
  );
}

/**
 * Clean empty state container with helpful explanation and optional action.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="qa-panel rounded-xl px-6 py-12 text-center space-y-2.5">
      <div className="mx-auto w-10 h-10 rounded-full bg-[var(--qa-bg-secondary)] border border-[var(--qa-border)] flex items-center justify-center text-[var(--qa-text-secondary)]">
        {icon}
      </div>
      <p className="text-sm font-semibold text-[var(--qa-text-primary)]">{title}</p>
      <p className="text-xs text-[var(--qa-text-secondary)] max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function SkeletonBlock({ className = 'h-4 w-full' }: { className?: string }) {
  return <div className={`nd-shimmer rounded-md ${className}`} aria-hidden="true" />;
}

export function PanelHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-[var(--qa-border)] bg-[var(--qa-bg-secondary)]">
      <div className="min-w-0">
        <h2 className="text-xs font-semibold text-[var(--qa-text-primary)] truncate">{title}</h2>
        {subtitle && (
          <p className="text-[11px] text-[var(--qa-text-secondary)] truncate">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-1.5 shrink-0">{actions}</div>}
    </div>
  );
}
