import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ExternalLink,
  Newspaper,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  NewsArticle,
  NewsCategory,
  NewsSentiment,
  NewsSentimentResponse,
} from '../types/news';

interface NewsPulseViewProps {
  onOpenTerminal: () => void;
}

function formatAgeIst(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const d = new Date(ts + 5.5 * 3600 * 1000);
  const mon = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  return `${d.getUTCDate()} ${mon}`;
}

function formatIstTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts + 5.5 * 3600 * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} IST`;
}

function sentimentTone(s: NewsSentiment): { text: string; bg: string; border: string; label: string } {
  if (s === 'bullish') {
    return {
      text: 'text-[var(--nd-accent)]',
      bg: 'bg-[var(--nd-accent-soft)]',
      border: 'border-[var(--nd-accent)]',
      label: 'Bullish',
    };
  }
  if (s === 'bearish') {
    return {
      text: 'text-[var(--nd-danger)]',
      bg: 'bg-[var(--nd-danger-soft)]',
      border: 'border-[var(--nd-danger)]',
      label: 'Bearish',
    };
  }
  return {
    text: 'text-[var(--nd-body)]',
    bg: 'bg-[var(--nd-surface-muted)]',
    border: 'border-[var(--nd-border)]',
    label: 'Neutral',
  };
}

function verdictStyle(verdict: NewsSentimentResponse['verdict']): {
  text: string;
  surface: string;
  border: string;
  bar: string;
} {
  if (verdict === 'Strong Bullish' || verdict === 'Mild Bullish') {
    return {
      text: 'text-[var(--nd-accent)]',
      surface: 'bg-[var(--nd-accent-soft)]',
      border: 'border-[var(--nd-accent)]',
      bar: 'bg-[var(--nd-accent)]',
    };
  }
  if (verdict === 'Strong Bearish' || verdict === 'Mild Bearish') {
    return {
      text: 'text-[var(--nd-danger)]',
      surface: 'bg-[var(--nd-danger-soft)]',
      border: 'border-[var(--nd-danger)]',
      bar: 'bg-[var(--nd-danger)]',
    };
  }
  return {
    text: 'text-[var(--nd-ink)]',
    surface: 'bg-[var(--nd-surface-muted)]',
    border: 'border-[var(--nd-border)]',
    bar: 'bg-[var(--nd-muted)]',
  };
}

export function NewsPulseView({ onOpenTerminal }: NewsPulseViewProps) {
  const [data, setData] = useState<NewsSentimentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sentimentFilter, setSentimentFilter] = useState<'all' | NewsSentiment>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | NewsCategory>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'impact'>('newest');
  const [query, setQuery] = useState('');

  const loadNews = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`/api/news/sentiment${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
      const json = (await resp.json()) as NewsSentimentResponse & { error?: string };
      if (!resp.ok || !Array.isArray(json.articles)) {
        throw new Error(json.error || `Server returned HTTP ${resp.status}`);
      }
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load latest market news.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadNews(false);
    const timer = window.setInterval(() => void loadNews(false), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [loadNews]);

  const filteredArticles = useMemo<NewsArticle[]>(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const list = data.articles.filter((a) => {
      if (sentimentFilter !== 'all' && a.sentiment !== sentimentFilter) return false;
      if (categoryFilter !== 'all' && a.category !== categoryFilter) return false;
      if (sourceFilter !== 'all' && a.feedName !== sourceFilter) return false;
      if (
        q &&
        !a.title.toLowerCase().includes(q) &&
        !a.source.toLowerCase().includes(q) &&
        !a.summary.toLowerCase().includes(q) &&
        !a.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    if (sortBy === 'impact') {
      return [...list].sort((a, b) => Math.abs(b.score) - Math.abs(a.score) || b.publishedMs - a.publishedMs);
    }
    return list;
  }, [data, sentimentFilter, categoryFilter, sourceFilter, query, sortBy]);

  const vStyle = verdictStyle(data?.verdict ?? 'Neutral / Mixed');
  const gaugePct = data ? Math.max(2, Math.min(98, Math.round((data.netScore + 100) / 2))) : 50;

  return (
    <div className="space-y-3.5 nd-reveal">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-3">
        <div>
          <h1
            className="text-lg sm:text-xl font-bold tracking-tight text-[var(--nd-ink)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Market News &amp; Trend Confirmation
          </h1>
          <p className="mt-0.5 text-xs text-[var(--nd-body)]">
            Live headlines aggregated across {data?.totalSources ?? 6} Indian &amp; global financial sources to gauge whether bearish or bullish news dominates.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
          {data?.updatedAt && (
            <span className="text-[11px] font-mono text-[var(--nd-muted)] tabular-nums">
              Updated {formatIstTime(data.updatedAt)}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadNews(true)}
            disabled={refreshing || loading}
            className="nd-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing…' : 'Refresh Live'}
          </button>
          <button
            type="button"
            onClick={onOpenTerminal}
            className="nd-btn-primary px-3.5 py-1.5 text-xs cursor-pointer whitespace-nowrap shrink-0"
          >
            Confirm on Terminal
          </button>
        </div>
      </div>

      {/* Confirmation-Only Guardrail Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)] text-[11px] text-[var(--nd-body)]">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-3.5 h-3.5 text-[var(--nd-accent)] shrink-0" />
          <span>
            <strong className="font-semibold text-[var(--nd-ink)]">Confirmation View Only:</strong> Use news sentiment strictly as a secondary check alongside Terminal levels, OI, and Traps. It does not change or trigger your automated paper/live algo trades.
          </span>
        </div>
      </div>

      {error && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[var(--nd-danger)]/35 bg-[var(--nd-danger-soft)] flex items-center justify-between gap-3 text-xs text-[var(--nd-danger)]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Could not load market news: {error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadNews(true)}
            className="px-2.5 py-1 rounded border border-[var(--nd-danger)] text-[11px] font-semibold hover:bg-[var(--nd-danger)]/10 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-6 h-40 rounded-xl bg-[var(--nd-surface)] border border-[var(--nd-border)] nd-shimmer" />
          <div className="lg:col-span-6 grid grid-cols-3 gap-3">
            <div className="h-40 rounded-xl bg-[var(--nd-surface)] border border-[var(--nd-border)] nd-shimmer" />
            <div className="h-40 rounded-xl bg-[var(--nd-surface)] border border-[var(--nd-border)] nd-shimmer" />
            <div className="h-40 rounded-xl bg-[var(--nd-surface)] border border-[var(--nd-border)] nd-shimmer" />
          </div>
        </div>
      ) : data ? (
        <>
          {/* Hero Sentiment Verdict & Market Expectation */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-stretch">
            {/* Primary Verdict Card */}
            <div className={`xl:col-span-7 rounded-xl border p-4 flex flex-col justify-between gap-3 ${vStyle.surface} ${vStyle.border}`}>
              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div>
                  <div className="text-[11px] font-medium text-[var(--nd-body)]">
                    Overall News Sentiment · {data.totalArticles} unique headlines · {data.activeSources}/{data.totalSources} live sources
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    {data.netScore > 8 ? (
                      <TrendingUp className={`w-5 h-5 ${vStyle.text}`} />
                    ) : data.netScore < -8 ? (
                      <TrendingDown className={`w-5 h-5 ${vStyle.text}`} />
                    ) : (
                      <Newspaper className={`w-5 h-5 ${vStyle.text}`} />
                    )}
                    <h2
                      className={`text-xl sm:text-2xl font-bold tracking-tight ${vStyle.text}`}
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      {data.verdict}
                    </h2>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-[10px] text-[var(--nd-body)]">Sentiment Score</div>
                  <div className={`text-xl font-bold ${vStyle.text}`}>
                    {data.netScore > 0 ? `+${data.netScore}` : data.netScore}
                    <span className="text-[11px] font-normal text-[var(--nd-muted)]"> / 100</span>
                  </div>
                </div>
              </div>

              {/* Sentiment Gauge Bar */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums font-medium">
                  <span className="text-[var(--nd-danger)]">Bearish −100</span>
                  <span className="text-[var(--nd-muted)]">Neutral 0</span>
                  <span className="text-[var(--nd-accent)]">+100 Bullish</span>
                </div>
                <div className="relative h-2 rounded-full overflow-hidden bg-gradient-to-r from-[#EB5B3C]/25 via-[var(--nd-border-strong)]/40 to-[#00B386]/25">
                  <div className="absolute top-0 bottom-0 left-1/2 w-px bg-[var(--nd-muted)]/60" />
                  <div
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full border-2 border-[var(--nd-surface)] shadow transition-[left] duration-300 ${vStyle.bar}`}
                    style={{ left: `${gaugePct}%` }}
                  />
                </div>
              </div>

              {/* What to Expect Summary */}
              <div className="pt-2.5 border-t border-[var(--nd-border)]/70 space-y-1">
                <p className="text-xs font-medium text-[var(--nd-ink)] leading-relaxed">
                  {data.expectation}
                </p>
                <p className="text-[11px] text-[var(--nd-body)] leading-relaxed">
                  {data.confirmationNote}
                </p>
              </div>
            </div>

            {/* 3 Quantitative Breakdown Cards */}
            <div className="xl:col-span-5 grid grid-cols-1 sm:grid-cols-3 xl:grid-cols-1 gap-2.5">
              <div className="grid grid-cols-2 gap-2.5 h-full">
                <button
                  type="button"
                  onClick={() => setSentimentFilter((f) => (f === 'bullish' ? 'all' : 'bullish'))}
                  className={`nd-card-interactive rounded-xl border p-3.5 text-left bg-[var(--nd-surface)] cursor-pointer ${
                    sentimentFilter === 'bullish'
                      ? 'border-[var(--nd-accent)] ring-1 ring-[var(--nd-accent)]/30'
                      : 'border-[var(--nd-border)] hover:border-[var(--nd-accent)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--nd-body)]">
                    <span>Bullish News</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                    <span className="text-2xl font-bold text-[var(--nd-accent)]">{data.bullishPct}%</span>
                    <span className="text-[11px] text-[var(--nd-muted)]">{data.bullishCount} stories</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--nd-surface-muted)] overflow-hidden">
                    <div className="h-full bg-[var(--nd-accent)] transition-[width] duration-300" style={{ width: `${data.bullishPct}%` }} />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSentimentFilter((f) => (f === 'bearish' ? 'all' : 'bearish'))}
                  className={`nd-card-interactive rounded-xl border p-3.5 text-left bg-[var(--nd-surface)] cursor-pointer ${
                    sentimentFilter === 'bearish'
                      ? 'border-[var(--nd-danger)] ring-1 ring-[var(--nd-danger)]/30'
                      : 'border-[var(--nd-border)] hover:border-[var(--nd-danger)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--nd-body)]">
                    <span>Bearish News</span>
                    <ArrowDownRight className="w-3.5 h-3.5 text-[var(--nd-danger)]" />
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                    <span className="text-2xl font-bold text-[var(--nd-danger)]">{data.bearishPct}%</span>
                    <span className="text-[11px] text-[var(--nd-muted)]">{data.bearishCount} stories</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--nd-surface-muted)] overflow-hidden">
                    <div className="h-full bg-[var(--nd-danger)] transition-[width] duration-300" style={{ width: `${data.bearishPct}%` }} />
                  </div>
                </button>
              </div>

              <div className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-3.5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between text-[11px] text-[var(--nd-body)]">
                  <span>Source Consensus</span>
                  <span className="font-mono tabular-nums font-semibold text-[var(--nd-ink)]">
                    {data.agreeingSources} of {data.activeSources} agree
                  </span>
                </div>
                <div className="w-full h-2 rounded-full overflow-hidden flex bg-[var(--nd-surface-muted)]">
                  <div className="h-full bg-[var(--nd-accent)]" style={{ width: `${data.bullishPct}%` }} />
                  <div className="h-full bg-[var(--nd-muted)]/40" style={{ width: `${data.neutralPct}%` }} />
                  <div className="h-full bg-[var(--nd-danger)]" style={{ width: `${data.bearishPct}%` }} />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[var(--nd-muted)]">
                  <span>Bullish {data.bullishCount}</span>
                  <span>Neutral {data.neutralCount} ({data.neutralPct}%)</span>
                  <span>Bearish {data.bearishCount}</span>
                </div>
              </div>
            </div>
          </section>

          {/* Top Bullish Catalysts vs Top Bearish Risks */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch">
            <div className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between border-b border-[var(--nd-border)] pb-2">
                <h3 className="text-xs font-semibold text-[var(--nd-ink)] inline-flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                  Top Bullish Drivers
                </h3>
                <span className="text-[10px] font-mono text-[var(--nd-accent)] tabular-nums">{data.topBullish.length} highlighted</span>
              </div>
              {data.topBullish.length === 0 ? (
                <p className="text-xs text-[var(--nd-muted)] py-3">No strong bullish headlines detected in this batch.</p>
              ) : (
                <div className="divide-y divide-[var(--nd-border)]">
                  {data.topBullish.map((item) => (
                    <a
                      key={item.id}
                      href={item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block py-2 hover:bg-[var(--nd-surface-hover)] -mx-2 px-2 rounded-md transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--nd-ink)] group-hover:text-[var(--nd-accent)] leading-snug">
                          {item.title}
                        </span>
                        <span className="text-[10px] font-mono font-semibold text-[var(--nd-accent)] tabular-nums shrink-0">
                          +{item.score.toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--nd-muted)]">
                        <span>{item.source}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatAgeIst(item.publishedAt)}</span>
                      </div>
                    </a>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between border-b border-[var(--nd-border)] pb-2">
                <h3 className="text-xs font-semibold text-[var(--nd-ink)] inline-flex items-center gap-1.5">
                  <TrendingDown className="w-3.5 h-3.5 text-[var(--nd-danger)]" />
                  Top Bearish Risks
                </h3>
                <span className="text-[10px] font-mono text-[var(--nd-danger)] tabular-nums">{data.topBearish.length} highlighted</span>
              </div>
              {data.topBearish.length === 0 ? (
                <p className="text-xs text-[var(--nd-muted)] py-3">No strong bearish headlines detected in this batch.</p>
              ) : (
                <div className="divide-y divide-[var(--nd-border)]">
                  {data.topBearish.map((item) => (
                    <a
                      key={item.id}
                      href={item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block py-2 hover:bg-[var(--nd-surface-hover)] -mx-2 px-2 rounded-md transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--nd-ink)] group-hover:text-[var(--nd-danger)] leading-snug">
                          {item.title}
                        </span>
                        <span className="text-[10px] font-mono font-semibold text-[var(--nd-danger)] tabular-nums shrink-0">
                          {item.score.toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--nd-muted)]">
                        <span>{item.source}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatAgeIst(item.publishedAt)}</span>
                      </div>
                    </a>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Source Comparison Grid + Category Filter Strip */}
          <section className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[var(--nd-ink)]">Breakdown by Source</h3>
              {sourceFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSourceFilter('all')}
                  className="text-[11px] font-medium text-[var(--nd-accent)] hover:underline cursor-pointer"
                >
                  Clear source filter ({sourceFilter})
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {data.sources.map((src) => {
                const selected = sourceFilter === src.feedName;
                const total = Math.max(1, src.bullish + src.bearish + src.neutral);
                const bPct = Math.round((src.bullish / total) * 100);
                const rPct = Math.round((src.bearish / total) * 100);
                const nPct = Math.max(0, 100 - bPct - rPct);
                return (
                  <button
                    key={src.feedName}
                    type="button"
                    onClick={() => setSourceFilter((prev) => (prev === src.feedName ? 'all' : src.feedName))}
                    className={`nd-card-interactive rounded-lg border p-2.5 text-left cursor-pointer ${
                      selected
                        ? 'border-[var(--nd-accent)]/35 bg-[var(--nd-accent-soft)]'
                        : 'border-[var(--nd-border)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-[var(--nd-ink)] truncate">{src.feedName}</span>
                      <span
                        className={`text-[10px] font-mono font-semibold tabular-nums ${
                          src.status === 'error'
                            ? 'text-[var(--nd-muted)]'
                            : src.netScore >= 10
                            ? 'text-[var(--nd-accent)]'
                            : src.netScore <= -10
                            ? 'text-[var(--nd-danger)]'
                            : 'text-[var(--nd-body)]'
                        }`}
                      >
                        {src.status === 'error'
                          ? 'Offline'
                          : src.netScore > 0
                          ? `+${src.netScore}`
                          : src.netScore}
                      </span>
                    </div>
                    <div className="mt-1.5 w-full h-1.5 rounded-full overflow-hidden flex bg-[var(--nd-surface-muted)]">
                      <div className="h-full bg-[var(--nd-accent)]" style={{ width: `${bPct}%` }} />
                      <div className="h-full bg-[var(--nd-muted)]/35" style={{ width: `${nPct}%` }} />
                      <div className="h-full bg-[var(--nd-danger)]" style={{ width: `${rPct}%` }} />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[9.5px] font-mono tabular-nums text-[var(--nd-muted)]">
                      <span>B {src.bullish}</span>
                      <span>N {src.neutral}</span>
                      <span>S {src.bearish}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-[var(--nd-border)] flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  categoryFilter === 'all'
                    ? 'bg-[var(--nd-ink)] text-[var(--nd-surface)]'
                    : 'bg-[var(--nd-surface-muted)] text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
                }`}
              >
                All Topics ({data.totalArticles})
              </button>
              {data.categories.map((cat) => {
                const active = categoryFilter === cat.category;
                return (
                  <button
                    key={cat.category}
                    type="button"
                    onClick={() => setCategoryFilter((prev) => (prev === cat.category ? 'all' : cat.category))}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-[var(--nd-accent)] text-white'
                        : 'bg-[var(--nd-surface-muted)] text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    <span>{cat.category}</span>
                    <span className={`font-mono text-[10px] tabular-nums ${active ? 'text-white/90' : 'text-[var(--nd-muted)]'}`}>
                      {cat.total}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Filterable All-Headlines Feed */}
          <section className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--nd-border)] flex flex-wrap items-center justify-between gap-2.5 bg-[var(--nd-surface-muted)]">
              <div className="flex flex-wrap items-center gap-0.5 p-0.5 bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] rounded-lg max-w-full">
                {([
                  { id: 'all', label: `All (${data.totalArticles})` },
                  { id: 'bullish', label: `Bullish (${data.bullishCount})` },
                  { id: 'bearish', label: `Bearish (${data.bearishCount})` },
                  { id: 'neutral', label: `Neutral (${data.neutralCount})` },
                ] as const).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSentimentFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                      sentimentFilter === tab.id
                        ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                        : 'text-[var(--nd-body)] hover:text-[var(--nd-ink)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--nd-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search NIFTY, RBI, crude, HDFC…"
                    className="nd-input w-52 pl-8 pr-2.5 py-1 text-xs"
                  />
                </div>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'newest' | 'impact')}
                  aria-label="Sort news articles"
                  className="nd-input px-2.5 py-1 text-xs cursor-pointer"
                >
                  <option value="newest">Newest First</option>
                  <option value="impact">Highest Impact</option>
                </select>
              </div>
            </div>

            {filteredArticles.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--nd-muted)]">
                No headlines match the current filter. Try clearing the search or topic filter.
              </div>
            ) : (
              <div className="divide-y divide-[var(--nd-border)]">
                {filteredArticles.map((article) => {
                  const tone = sentimentTone(article.sentiment);
                  return (
                    <article
                      key={article.id}
                      className="px-4 py-2.5 hover:bg-[var(--nd-surface-hover)] transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--nd-muted)]">
                          <span className="font-semibold text-[var(--nd-body)]">{article.source}</span>
                          <span aria-hidden="true">·</span>
                          <span>{article.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatAgeIst(article.publishedAt)}</span>
                          {article.matchedSignals.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--nd-body)]">
                                Drivers: {article.matchedSignals.join(', ')}
                              </span>
                            </>
                          )}
                        </div>
                        <a
                          href={article.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-start gap-1.5 text-[13px] font-semibold text-[var(--nd-ink)] hover:text-[var(--nd-accent)] leading-snug"
                        >
                          <span>{article.title}</span>
                          <ExternalLink className="w-3 h-3 text-[var(--nd-muted)] shrink-0 mt-1" />
                        </a>
                        {article.summary && (
                          <p className="text-[11px] text-[var(--nd-body)] leading-relaxed line-clamp-2">
                            {article.summary}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex sm:flex-col items-center sm:items-end gap-1 pt-0.5">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${tone.bg} ${tone.border} ${tone.text}`}
                        >
                          {tone.label}
                        </span>
                        <span className={`font-mono text-[10.5px] tabular-nums font-medium ${tone.text}`}>
                          {article.score > 0 ? `+${article.score.toFixed(1)}` : article.score.toFixed(1)}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
