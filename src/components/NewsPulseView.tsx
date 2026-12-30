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
    return { text: 'text-[#008B68]', bg: 'bg-[#EBFCF7]', border: 'border-[#B6EBD9]', label: 'Bullish' };
  }
  if (s === 'bearish') {
    return { text: 'text-[#C94126]', bg: 'bg-[#FEF2F0]', border: 'border-[#F8C4BC]', label: 'Bearish' };
  }
  return { text: 'text-[#475467]', bg: 'bg-[#F3F4F6]', border: 'border-[#E5E7EB]', label: 'Neutral' };
}

function verdictStyle(verdict: NewsSentimentResponse['verdict']): {
  text: string;
  surface: string;
  border: string;
  bar: string;
} {
  if (verdict === 'Strong Bullish') {
    return {
      text: 'text-[#008B68]',
      surface: 'bg-[#EBFCF7]',
      border: 'border-[#A7E6D0]',
      bar: 'bg-[#00B386]',
    };
  }
  if (verdict === 'Mild Bullish') {
    return {
      text: 'text-[#047857]',
      surface: 'bg-[#F2FCF8]',
      border: 'border-[#C6EFE0]',
      bar: 'bg-[#10B981]',
    };
  }
  if (verdict === 'Strong Bearish') {
    return {
      text: 'text-[#C94126]',
      surface: 'bg-[#FEF2F0]',
      border: 'border-[#F6BCB4]',
      bar: 'bg-[#EB5B3C]',
    };
  }
  if (verdict === 'Mild Bearish') {
    return {
      text: 'text-[#B91C1C]',
      surface: 'bg-[#FFF5F3]',
      border: 'border-[#FAD2CC]',
      bar: 'bg-[#EF4444]',
    };
  }
  return {
    text: 'text-[#344054]',
    surface: 'bg-[#F8F9FB]',
    border: 'border-[#E2E5EC]',
    bar: 'bg-[#64748B]',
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
    <div className="space-y-5 nd-reveal">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            className="text-2xl font-bold tracking-tight text-[#1E2233]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Market News &amp; Trend Confirmation
          </h1>
          <p className="mt-1 text-sm text-[#5A6072]">
            Live headlines aggregated across {data?.totalSources ?? 6} Indian &amp; global financial sources to gauge whether bearish or bullish news dominates.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 min-w-0">
          {data?.updatedAt && (
            <span className="text-xs font-mono text-[#667085] tabular-nums">
              Updated {formatIstTime(data.updatedAt)}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadNews(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F8F9FB] text-xs font-semibold text-[#1E2233] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing…' : 'Refresh Live'}
          </button>
          <button
            type="button"
            onClick={onOpenTerminal}
            className="px-4 py-2 rounded-lg bg-[#00B386] hover:bg-[#009E76] text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            Confirm on Terminal
          </button>
        </div>
      </div>

      {/* Confirmation-Only Guardrail Notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-[#DCE2FF] bg-[#F6F8FF] text-xs text-[#344054]">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 text-[#4353C8] shrink-0" />
          <span>
            <strong className="font-semibold text-[#1E2233]">Confirmation View Only:</strong> Use news sentiment strictly as a secondary check alongside Terminal levels, OI, and Traps. It does not change or trigger your automated paper/live algo trades.
          </span>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl border border-[#F6BCB4] bg-[#FEF2F0] flex items-center justify-between gap-3 text-sm text-[#C94126]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Could not load market news: {error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadNews(true)}
            className="px-3 py-1 rounded-md border border-[#EB5B3C]/50 text-xs font-semibold hover:bg-[#EB5B3C]/10 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 h-48 rounded-2xl bg-white border border-[#E6E9EF] animate-pulse" />
          <div className="lg:col-span-6 grid grid-cols-3 gap-4">
            <div className="h-48 rounded-2xl bg-white border border-[#E6E9EF] animate-pulse" />
            <div className="h-48 rounded-2xl bg-white border border-[#E6E9EF] animate-pulse" />
            <div className="h-48 rounded-2xl bg-white border border-[#E6E9EF] animate-pulse" />
          </div>
        </div>
      ) : data ? (
        <>
          {/* Hero Sentiment Verdict & Market Expectation */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
            {/* Primary Verdict Card */}
            <div className={`xl:col-span-7 rounded-2xl border p-5 flex flex-col justify-between gap-4 ${vStyle.surface} ${vStyle.border}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-[#5A6072]">
                    Overall News Sentiment · {data.totalArticles} unique headlines · {data.activeSources}/{data.totalSources} live sources
                  </div>
                  <div className="mt-1 flex items-center gap-2.5">
                    {data.netScore > 8 ? (
                      <TrendingUp className={`w-6 h-6 ${vStyle.text}`} />
                    ) : data.netScore < -8 ? (
                      <TrendingDown className={`w-6 h-6 ${vStyle.text}`} />
                    ) : (
                      <Newspaper className={`w-6 h-6 ${vStyle.text}`} />
                    )}
                    <h2
                      className={`text-2xl sm:text-3xl font-bold tracking-tight ${vStyle.text}`}
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      {data.verdict}
                    </h2>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-[11px] text-[#5A6072]">Sentiment Score</div>
                  <div className={`text-2xl font-bold ${vStyle.text}`}>
                    {data.netScore > 0 ? `+${data.netScore}` : data.netScore}
                    <span className="text-xs font-normal text-[#667085]"> / 100</span>
                  </div>
                </div>
              </div>

              {/* Sentiment Gauge Bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums font-medium">
                  <span className="text-[#C94126]">Bearish −100</span>
                  <span className="text-[#667085]">Neutral 0</span>
                  <span className="text-[#008B68]">+100 Bullish</span>
                </div>
                <div className="relative h-2.5 rounded-full overflow-hidden bg-gradient-to-r from-[#EB5B3C]/25 via-[#E5E7EB] to-[#00B386]/25">
                  <div className="absolute top-0 bottom-0 left-1/2 w-px bg-[#64748B]/60" />
                  <div
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full border-2 border-white shadow ${vStyle.bar}`}
                    style={{ left: `${gaugePct}%` }}
                  />
                </div>
              </div>

              {/* What to Expect Summary */}
              <div className="pt-3 border-t border-black/8 space-y-1.5">
                <p className="text-sm font-medium text-[#1E2233] leading-relaxed">
                  {data.expectation}
                </p>
                <p className="text-xs text-[#475467] leading-relaxed">
                  {data.confirmationNote}
                </p>
              </div>
            </div>

            {/* 3 Quantitative Breakdown Cards */}
            <div className="xl:col-span-5 grid grid-cols-1 sm:grid-cols-3 xl:grid-cols-1 gap-3">
              <div className="grid grid-cols-2 gap-3 h-full">
                <button
                  type="button"
                  onClick={() => setSentimentFilter((f) => (f === 'bullish' ? 'all' : 'bullish'))}
                  className={`rounded-2xl border p-4 text-left bg-white transition-colors cursor-pointer ${
                    sentimentFilter === 'bullish'
                      ? 'border-[#00B386] ring-1 ring-[#00B386]/30'
                      : 'border-[#E6E9EF] hover:border-[#A7E6D0]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-medium text-[#5A6072]">
                    <span>Bullish News</span>
                    <ArrowUpRight className="w-4 h-4 text-[#00B386]" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-3xl font-bold text-[#008B68]">{data.bullishPct}%</span>
                    <span className="text-xs text-[#667085]">{data.bullishCount} stories</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-[#F2F4F7] overflow-hidden">
                    <div className="h-full bg-[#00B386]" style={{ width: `${data.bullishPct}%` }} />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSentimentFilter((f) => (f === 'bearish' ? 'all' : 'bearish'))}
                  className={`rounded-2xl border p-4 text-left bg-white transition-colors cursor-pointer ${
                    sentimentFilter === 'bearish'
                      ? 'border-[#EB5B3C] ring-1 ring-[#EB5B3C]/30'
                      : 'border-[#E6E9EF] hover:border-[#F6BCB4]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-medium text-[#5A6072]">
                    <span>Bearish News</span>
                    <ArrowDownRight className="w-4 h-4 text-[#EB5B3C]" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-3xl font-bold text-[#C94126]">{data.bearishPct}%</span>
                    <span className="text-xs text-[#667085]">{data.bearishCount} stories</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-[#F2F4F7] overflow-hidden">
                    <div className="h-full bg-[#EB5B3C]" style={{ width: `${data.bearishPct}%` }} />
                  </div>
                </button>
              </div>

              <div className="rounded-2xl border border-[#E6E9EF] bg-white p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between text-xs text-[#5A6072]">
                  <span>Source Consensus</span>
                  <span className="font-mono tabular-nums font-medium text-[#1E2233]">
                    {data.agreeingSources} of {data.activeSources} agree
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full overflow-hidden flex bg-[#F2F4F7]">
                  <div className="h-full bg-[#00B386]" style={{ width: `${data.bullishPct}%` }} />
                  <div className="h-full bg-[#CBD5E1]" style={{ width: `${data.neutralPct}%` }} />
                  <div className="h-full bg-[#EB5B3C]" style={{ width: `${data.bearishPct}%` }} />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#667085]">
                  <span>Bullish {data.bullishCount}</span>
                  <span>Neutral {data.neutralCount} ({data.neutralPct}%)</span>
                  <span>Bearish {data.bearishCount}</span>
                </div>
              </div>
            </div>
          </section>

          {/* Top Bullish Catalysts vs Top Bearish Risks */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <div className="rounded-2xl border border-[#E6E9EF] bg-white p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-[#F2F4F7] pb-2.5">
                <h3 className="text-sm font-semibold text-[#1E2233] inline-flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#00B386]" />
                  Top Bullish Drivers
                </h3>
                <span className="text-xs font-mono text-[#008B68] tabular-nums">{data.topBullish.length} highlighted</span>
              </div>
              {data.topBullish.length === 0 ? (
                <p className="text-xs text-[#667085] py-4">No strong bullish headlines detected in this batch.</p>
              ) : (
                <div className="divide-y divide-[#F2F4F7]">
                  {data.topBullish.map((item) => (
                    <a
                      key={item.id}
                      href={item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block py-2.5 hover:bg-[#F8F9FB] -mx-2 px-2 rounded-lg transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[13px] font-medium text-[#1E2233] group-hover:text-[#008B68] leading-snug">
                          {item.title}
                        </span>
                        <span className="text-[11px] font-mono font-semibold text-[#008B68] tabular-nums shrink-0">
                          +{item.score.toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-[#667085]">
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

            <div className="rounded-2xl border border-[#E6E9EF] bg-white p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-[#F2F4F7] pb-2.5">
                <h3 className="text-sm font-semibold text-[#1E2233] inline-flex items-center gap-2">
                  <TrendingDown className="w-4 h-4 text-[#EB5B3C]" />
                  Top Bearish Risks
                </h3>
                <span className="text-xs font-mono text-[#C94126] tabular-nums">{data.topBearish.length} highlighted</span>
              </div>
              {data.topBearish.length === 0 ? (
                <p className="text-xs text-[#667085] py-4">No strong bearish headlines detected in this batch.</p>
              ) : (
                <div className="divide-y divide-[#F2F4F7]">
                  {data.topBearish.map((item) => (
                    <a
                      key={item.id}
                      href={item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block py-2.5 hover:bg-[#F8F9FB] -mx-2 px-2 rounded-lg transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[13px] font-medium text-[#1E2233] group-hover:text-[#C94126] leading-snug">
                          {item.title}
                        </span>
                        <span className="text-[11px] font-mono font-semibold text-[#C94126] tabular-nums shrink-0">
                          {item.score.toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-[#667085]">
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
          <section className="rounded-2xl border border-[#E6E9EF] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#1E2233]">Breakdown by Source</h3>
              {sourceFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSourceFilter('all')}
                  className="text-xs font-medium text-[#008B68] hover:underline cursor-pointer"
                >
                  Clear source filter ({sourceFilter})
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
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
                    className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#00B386] bg-[#EBFCF7]/60'
                        : 'border-[#ECEDF0] bg-[#FAFBFC] hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-[#1E2233] truncate">{src.feedName}</span>
                      <span
                        className={`text-[11px] font-mono font-semibold tabular-nums ${
                          src.status === 'error'
                            ? 'text-[#98A2B3]'
                            : src.netScore >= 10
                            ? 'text-[#008B68]'
                            : src.netScore <= -10
                            ? 'text-[#C94126]'
                            : 'text-[#667085]'
                        }`}
                      >
                        {src.status === 'error'
                          ? 'Offline'
                          : src.netScore > 0
                          ? `+${src.netScore}`
                          : src.netScore}
                      </span>
                    </div>
                    <div className="mt-2 w-full h-1.5 rounded-full overflow-hidden flex bg-[#E5E7EB]">
                      <div className="h-full bg-[#00B386]" style={{ width: `${bPct}%` }} />
                      <div className="h-full bg-[#CBD5E1]" style={{ width: `${nPct}%` }} />
                      <div className="h-full bg-[#EB5B3C]" style={{ width: `${rPct}%` }} />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono tabular-nums text-[#667085]">
                      <span>B {src.bullish}</span>
                      <span>N {src.neutral}</span>
                      <span>S {src.bearish}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-[#F2F4F7] flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  categoryFilter === 'all'
                    ? 'bg-[#1E2233] text-white'
                    : 'bg-[#F3F4F6] text-[#475467] hover:bg-[#E5E7EB]'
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
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-[#00B386] text-white'
                        : 'bg-[#F3F4F6] text-[#475467] hover:bg-[#E5E7EB]'
                    }`}
                  >
                    <span>{cat.category}</span>
                    <span className={`font-mono text-[10.5px] tabular-nums ${active ? 'text-white/90' : 'text-[#667085]'}`}>
                      {cat.total}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Filterable All-Headlines Feed */}
          <section className="rounded-2xl border border-[#E6E9EF] bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg max-w-full">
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
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                      sentimentFilter === tab.id
                        ? 'bg-white text-[#1E2233] shadow-xs'
                        : 'text-[#667085] hover:text-[#1E2233]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#98A2B3] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search NIFTY, RBI, crude, HDFC…"
                    className="w-56 pl-8 pr-3 py-1.5 rounded-lg border border-[#D0D5DD] text-xs text-[#1E2233] focus:outline-none focus:border-[#00B386]"
                  />
                </div>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'newest' | 'impact')}
                  aria-label="Sort news articles"
                  className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] bg-white text-xs text-[#1E2233] focus:outline-none cursor-pointer"
                >
                  <option value="newest">Newest First</option>
                  <option value="impact">Highest Impact</option>
                </select>
              </div>
            </div>

            {filteredArticles.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#667085]">
                No headlines match the current filter. Try clearing the search or topic filter.
              </div>
            ) : (
              <div className="divide-y divide-[#F2F4F7]">
                {filteredArticles.map((article) => {
                  const tone = sentimentTone(article.sentiment);
                  return (
                    <article
                      key={article.id}
                      className="px-5 py-3.5 hover:bg-[#FAFBFC] transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#667085]">
                          <span className="font-medium text-[#344054]">{article.source}</span>
                          <span aria-hidden="true">·</span>
                          <span>{article.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatAgeIst(article.publishedAt)}</span>
                          {article.matchedSignals.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#475467]">
                                Drivers: {article.matchedSignals.join(', ')}
                              </span>
                            </>
                          )}
                        </div>
                        <a
                          href={article.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-start gap-1.5 text-[14px] font-semibold text-[#1E2233] hover:text-[#008B68] leading-snug"
                        >
                          <span>{article.title}</span>
                          <ExternalLink className="w-3.5 h-3.5 text-[#98A2B3] shrink-0 mt-1" />
                        </a>
                        {article.summary && (
                          <p className="text-xs text-[#5A6072] leading-relaxed line-clamp-2">
                            {article.summary}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex sm:flex-col items-center sm:items-end gap-1.5 pt-0.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${tone.bg} ${tone.border} ${tone.text}`}
                        >
                          {tone.label}
                        </span>
                        <span className={`font-mono text-[11px] tabular-nums font-medium ${tone.text}`}>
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
