import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';
import type { UpstoxOrderRecord } from '../types/trading';
import type { AlgoStatusResponse } from '../types/algo';

type SignalRevision = {
  revision: number;
  recordedAt: string;
  detectedAt: number;
  status: string;
  entryPrice: number | null;
  stopLoss: number | null;
  targetPrice: number | null;
  changedFields: string[];
};

type LedgerSignal = {
  id: string;
  symbol?: string;
  optionType?: string;
  strike?: number;
  expiry?: string;
  instrumentKey?: string;
  direction?: 'long' | 'short';
  strategyId?: string;
  strategyName?: string;
  time?: number;
  timestamp?: number;
  source?: string;
  reason?: string;
  confirmationReason?: string;
  confirmationStatus?: string;
  ledgerStatus: string;
  ledgerSource: string;
  updatedAt?: string;
  entryPrice?: number | null;
  stopLoss?: number | null;
  targetPrice?: number | null;
  outcome?: {
    status?: string;
    points?: number | null;
    optionPoints?: number | null;
    optionPnlRs?: number | null;
    pointBasis?: string;
    exitPrice?: number | null;
    exitAt?: number | null;
    source?: string;
    reason?: string;
  };
  revisions?: SignalRevision[];
};

type BrokerRealizedTrade = {
  symbol: string;
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  points: number;
  grossPnl: number;
  entryTime: string;
  exitTime: string;
};

type SignalFilter = 'all' | 'current' | 'historical' | 'active' | 'confirmed' | 'rejected' | 'expired' | 'completed';

const brokerOrderIsComplete = (order: UpstoxOrderRecord) => /complete|filled|executed/i.test(order.status);
const brokerOrderTime = (order: UpstoxOrderRecord) => order.exchangeTimestamp || order.orderTimestamp;

/** Pair only completed BUY/SELL fills from the broker order history. Never uses a live mark as a fill. */
export function pairBrokerFills(orders: UpstoxOrderRecord[]): BrokerRealizedTrade[] {
  const queues = new Map<string, Array<{ quantity: number; price: number; time: string }>>();
  const result: BrokerRealizedTrade[] = [];
  const completed = orders
    .filter((order) => brokerOrderIsComplete(order) && Number(order.averagePrice) > 0)
    .sort((a, b) => Date.parse(brokerOrderTime(a)) - Date.parse(brokerOrderTime(b)));
  for (const order of completed) {
    const symbol = order.tradingSymbol || order.orderId;
    const quantity = Math.max(0, Number(order.filledQuantity || order.quantity || 0));
    const price = Number(order.averagePrice);
    if (!quantity || !Number.isFinite(price)) continue;
    if (order.transactionType.toUpperCase() === 'BUY') {
      queues.set(symbol, [...(queues.get(symbol) ?? []), { quantity, price, time: brokerOrderTime(order) }]);
      continue;
    }
    if (order.transactionType.toUpperCase() !== 'SELL') continue;
    let remaining = quantity;
    const queue = queues.get(symbol) ?? [];
    while (remaining > 0 && queue.length) {
      const entry = queue[0];
      const matched = Math.min(remaining, entry.quantity);
      const points = Number((price - entry.price).toFixed(2));
      result.push({
        symbol,
        quantity: matched,
        entryPrice: entry.price,
        exitPrice: price,
        points,
        grossPnl: Number((points * matched).toFixed(2)),
        entryTime: entry.time,
        exitTime: brokerOrderTime(order),
      });
      remaining -= matched;
      entry.quantity -= matched;
      if (entry.quantity <= 0) queue.shift();
    }
    queues.set(symbol, queue);
  }
  return result;
}

function toIstDate(epochOrMs: number | undefined): string {
  if (!epochOrMs || !Number.isFinite(epochOrMs)) return '';
  const ms = epochOrMs > 1e12 ? epochOrMs : epochOrMs * 1000;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms));
  } catch {
    return '';
  }
}

export function SignalOutcomesView() {
  const [status, setStatus] = useState<AlgoStatusResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [ledgerSignals, setLedgerSignals] = useState<LedgerSignal[]>([]);
  const [filter, setFilter] = useState<SignalFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    const load = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setRefreshing(true);
      try {
        const [response, ledgerResponse] = await Promise.all([
          fetch('/api/algo/status', { cache: 'no-store', signal: controller.signal }),
          fetch('/api/algo/signals', { cache: 'no-store', signal: controller.signal }),
        ]);
        if (!response.ok) throw new Error(`Algo service returned ${response.status}`);
        const data = (await response.json()) as AlgoStatusResponse;
        if (ledgerResponse.ok) {
          const ledger = await ledgerResponse.json() as { signals?: LedgerSignal[] };
          if (active) setLedgerSignals(ledger.signals ?? []);
        }
        if (active) { setStatus(data); setError(''); }
      } catch (err) {
        if (active && !controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load signal outcomes.');
      } finally {
        if (active && !controller.signal.aborted) { setLoading(false); setRefreshing(false); }
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => { active = false; window.clearInterval(timer); request?.abort(); };
  }, [refreshTick]);

  const todayIst = useMemo(
    () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
    [],
  );

  const enriched = useMemo(() => ledgerSignals.map((signal) => {
    const ts = signal.time ?? signal.timestamp ?? 0;
    const sessionDate = toIstDate(ts);
    const isHistorical = Boolean(sessionDate && sessionDate < todayIst);
    const outcomeStatus = (signal.outcome?.status ?? 'TRACKING').toUpperCase();
    const isUnresolved = ['OPEN', 'TRACKING', ''].includes(outcomeStatus);
    const sessionEndedNoExit = isHistorical && isUnresolved;
    const confirmStatus = (signal.confirmationStatus ?? signal.ledgerStatus ?? '').toUpperCase();
    const isConfirmed = /CONFIRM/.test(confirmStatus);
    const isRejected = /REJECT|INVALID/.test(confirmStatus) || outcomeStatus === 'REJECTED';
    const isExpired = /EXPIRE/.test(confirmStatus) || outcomeStatus === 'EXPIRED';
    const isCompleted = ['WIN', 'LOSS', 'BREAKEVEN', 'AMBIGUOUS'].includes(outcomeStatus);
    return {
      signal,
      ts,
      sessionDate,
      isHistorical,
      outcomeStatus,
      isUnresolved,
      sessionEndedNoExit,
      isConfirmed,
      isRejected,
      isExpired,
      isCompleted,
    };
  }), [ledgerSignals, todayIst]);

  const wins = enriched.filter((e) => e.outcomeStatus === 'WIN').length;
  const losses = enriched.filter((e) => e.outcomeStatus === 'LOSS').length;
  const tracking = enriched.filter((e) => e.isUnresolved).length;
  const staleExitCount = enriched.filter((e) => e.sessionEndedNoExit).length;
  const decisiveCount = wins + losses;
  const allOutcomeRate = enriched.length > 0 ? (wins / enriched.length) * 100 : 0;
  const decisiveWinRate = decisiveCount > 0 ? (wins / decisiveCount) * 100 : null;
  const totalOptionPoints = enriched.reduce((sum, e) => sum + (e.signal.outcome?.optionPoints != null ? Number(e.signal.outcome.optionPoints) : 0), 0);
  const totalSpotPoints = enriched.reduce((sum, e) => sum + (e.signal.outcome?.optionPoints == null && e.signal.outcome?.points != null ? Number(e.signal.outcome.points) : 0), 0);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched.filter((e) => {
      if (filter === 'current' && e.isHistorical) return false;
      if (filter === 'historical' && !e.isHistorical) return false;
      if (filter === 'active' && !e.isUnresolved) return false;
      if (filter === 'confirmed' && !e.isConfirmed) return false;
      if (filter === 'rejected' && !e.isRejected) return false;
      if (filter === 'expired' && !e.isExpired) return false;
      if (filter === 'completed' && !e.isCompleted) return false;
      if (q) {
        const hay = `${e.signal.symbol ?? ''} ${e.signal.optionType ?? ''} ${e.signal.strategyName ?? ''} ${e.signal.strategyId ?? ''} ${e.signal.id} ${e.outcomeStatus}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enriched, filter, query]);

  const formatLevel = (value: number | null | undefined) => (value == null ? '—' : formatPrice(value));

  const filterTabs: Array<[SignalFilter, string]> = [
    ['all', 'All'],
    ['current', 'Current session'],
    ['historical', 'Historical'],
    ['active', 'Active'],
    ['confirmed', 'Confirmed'],
    ['rejected', 'Rejected'],
    ['expired', 'Expired'],
    ['completed', 'Completed'],
  ];

  return (
    <main className="mx-auto w-full max-w-[1520px] space-y-4 px-4 py-4 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--nd-border)] pb-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">Signals</h1>
          <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
            Observed signal ledger separating spot triggers from verified option-premium outcomes.
          </p>
        </div>
        <div className="flex items-center gap-2.5 text-[11px] text-[var(--nd-muted)]">
          <span className={status?.config.mode === 'live' ? 'text-[var(--nd-danger)] font-semibold' : 'text-[var(--nd-accent)] font-semibold'}>
            {status?.config.mode === 'live' ? 'LIVE' : 'PAPER'} · {status?.config.armed ? 'Armed' : 'Disarmed'}
          </span>
          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            aria-label="Refresh signal outcomes"
            className="nd-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <span className="font-mono">{status?.istLabel ?? (loading ? 'Loading…' : '—')}</span>
        </div>
      </header>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-[var(--nd-danger)]/30 bg-[var(--nd-danger)]/5 px-3.5 py-2.5 text-xs text-[var(--nd-danger)]">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Strip: explicitly separates all-signal outcome rate vs decisive win rate */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-px overflow-hidden rounded-lg border border-[var(--nd-border)] bg-[var(--nd-border)]">
        <div className="bg-[var(--nd-surface)] px-3.5 py-3">
          <div className="text-[11px] text-[var(--nd-muted)]">Persisted Signals</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--nd-ink)]">{enriched.length}</div>
          <div className="text-[10px] text-[var(--nd-muted)]">{tracking} unresolved{staleExitCount ? ` · ${staleExitCount} ended` : ''}</div>
        </div>
        <div className="bg-[var(--nd-surface)] px-3.5 py-3">
          <div className="text-[11px] text-[var(--nd-muted)]">All-Signal Outcome Rate</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--nd-ink)]">{allOutcomeRate.toFixed(1)}%</div>
          <div className="text-[10px] text-[var(--nd-muted)]">{wins} wins / {enriched.length} total</div>
        </div>
        <div className="bg-[var(--nd-surface)] px-3.5 py-3">
          <div className="text-[11px] text-[var(--nd-muted)]">Decisive Win Rate</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--nd-ink)]">
            {decisiveWinRate == null ? '—' : `${decisiveWinRate.toFixed(1)}%`}
          </div>
          <div className="text-[10px] text-[var(--nd-muted)]">Wins / (Wins + Losses): {wins}/{decisiveCount}</div>
        </div>
        <div className="bg-[var(--nd-surface)] px-3.5 py-3">
          <div className="text-[11px] text-[var(--nd-muted)]">Option Premium Pts</div>
          <div className={`mt-1 font-mono text-lg font-semibold tabular-nums ${totalOptionPoints >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
            {totalOptionPoints >= 0 ? '+' : ''}{formatPrice(totalOptionPoints)}
          </div>
          <div className="text-[10px] text-[var(--nd-muted)]">Measured CE/PE only</div>
        </div>
        <div className="bg-[var(--nd-surface)] px-3.5 py-3">
          <div className="text-[11px] text-[var(--nd-muted)]">Spot Trigger Pts</div>
          <div className={`mt-1 font-mono text-lg font-semibold tabular-nums ${totalSpotPoints >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
            {totalSpotPoints >= 0 ? '+' : ''}{formatPrice(totalSpotPoints)}
          </div>
          <div className="text-[10px] text-[var(--nd-muted)]">Spot basis (not option P&amp;L)</div>
        </div>
      </section>

      {/* Filter Toolbar & Compact Table */}
      <section className="nd-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Signal filters">
            {filterTabs.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer transition-colors ${
                  filter === id
                    ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] font-semibold ring-1 ring-[var(--nd-accent)]'
                    : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="nd-input flex h-8 w-52 items-center gap-1.5 px-2">
            <Search className="h-3.5 w-3.5 text-[var(--nd-muted)] shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search symbol or strategy"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--nd-muted)]"
            />
          </label>
        </div>

        {visible.length ? (
          <div className="overflow-x-auto max-h-[64vh]">
            <table className="w-full min-w-[960px] text-left text-xs border-collapse">
              <thead className="nd-table-head sticky top-0 z-10 border-b border-[var(--nd-border)]">
                <tr>
                  <th className="w-8 px-2 py-2.5" aria-label="Expand" />
                  <th className="px-3 py-2.5">Time / Source</th>
                  <th className="px-3 py-2.5">Contract / Strategy</th>
                  <th className="px-3 py-2.5 text-right">Spot Entry / SL / Tgt</th>
                  <th className="px-3 py-2.5 text-right">Option Premium Result</th>
                  <th className="px-3 py-2.5 text-right">Spot Outcome</th>
                  <th className="px-3 py-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nd-border)]">
                {visible.map((item) => {
                  const { signal, sessionEndedNoExit, outcomeStatus } = item;
                  const isOpen = expandedId === signal.id;
                  const revisions = signal.revisions ?? [];
                  const hasExactContract = signal.strike != null && Boolean(signal.expiry) && Boolean(signal.optionType);
                  const optionPoints = signal.outcome?.optionPoints;
                  const optionPnl = signal.outcome?.optionPnlRs;
                  const spotPts = signal.outcome?.optionPoints == null ? signal.outcome?.points : null;
                  const statusTone = outcomeStatus === 'WIN'
                    ? 'text-[var(--nd-accent)]'
                    : outcomeStatus === 'LOSS'
                    ? 'text-[var(--nd-danger)]'
                    : sessionEndedNoExit
                    ? 'text-[var(--nd-amber)]'
                    : 'text-[var(--nd-muted)]';
                  return (
                    <Fragment key={signal.id}>
                      <tr className="nd-table-row">
                        <td className="px-2 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : signal.id)}
                            aria-expanded={isOpen}
                            aria-label={`Toggle details for signal ${signal.id}`}
                            className="p-0.5 text-[var(--nd-muted)] hover:text-[var(--nd-ink)] cursor-pointer"
                          >
                            {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-mono text-[11px] tabular-nums text-[var(--nd-ink)]">{formatIstDateTime(item.ts)}</div>
                          <div className="text-[10px] text-[var(--nd-muted)]">{signal.ledgerSource}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-[var(--nd-ink)]">
                            {signal.optionType ? `BUY ${signal.optionType}` : 'Directional'} · {signal.symbol ?? 'Index'}
                          </div>
                          <div className="text-[10px] text-[var(--nd-muted)]">
                            {hasExactContract ? `${signal.strike} ${signal.optionType} (${signal.expiry})` : 'Strike / expiry unavailable'} · {signal.strategyName ?? signal.strategyId ?? 'Strategy'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                          <span className="text-[var(--nd-ink)]">{formatLevel(signal.entryPrice)}</span>
                          <span className="mx-1 text-[var(--nd-muted)]">/</span>
                          <span className="text-[var(--nd-danger)]">{formatLevel(signal.stopLoss)}</span>
                          <span className="mx-1 text-[var(--nd-muted)]">/</span>
                          <span className="text-[var(--nd-accent)]">{formatLevel(signal.targetPrice)}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums">
                          {optionPoints != null ? (
                            <div>
                              <span className={optionPoints >= 0 ? 'text-[var(--nd-accent)] font-semibold' : 'text-[var(--nd-danger)] font-semibold'}>
                                {optionPoints >= 0 ? '+' : ''}{optionPoints.toFixed(2)} pts
                              </span>
                              {optionPnl != null && (
                                <div className="text-[10px] text-[var(--nd-muted)]">{formatInr(optionPnl)}</div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[var(--nd-muted)]">Not measured</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums">
                          {spotPts != null ? (
                            <span className={spotPts >= 0 ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>
                              {spotPts >= 0 ? '+' : ''}{formatPrice(spotPts)} pts
                            </span>
                          ) : (
                            <span className="text-[var(--nd-muted)]">{formatLevel(signal.outcome?.exitPrice)}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className={`text-[10px] font-semibold uppercase tracking-wide ${statusTone}`}>
                            {sessionEndedNoExit ? 'Session ended — exit unavailable' : outcomeStatus}
                          </div>
                          {revisions.length > 0 && (
                            <div className="text-[10px] text-[var(--nd-muted)]">{revisions.length} rev</div>
                          )}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-[var(--nd-surface-muted)]">
                          <td colSpan={7} className="px-6 py-3 text-[11px] space-y-2">
                            <p className="text-[var(--nd-body)]">
                              <strong className="text-[var(--nd-ink)]">Reason: </strong>
                              {signal.confirmationReason ?? signal.reason ?? 'No explanation persisted.'}
                            </p>
                            {revisions.length > 0 && (
                              <div className="space-y-1 border-t border-[var(--nd-border)] pt-2">
                                <div className="text-[10px] font-semibold uppercase text-[var(--nd-muted)]">Revisions</div>
                                {revisions.map((rev) => (
                                  <div key={`${signal.id}:${rev.revision}`} className="font-mono text-[10px] text-[var(--nd-body)]">
                                    Rev {rev.revision} · {formatIstDateTime(rev.detectedAt)} · {rev.changedFields.join(', ')} · Entry {formatLevel(rev.entryPrice)} / SL {formatLevel(rev.stopLoss)} / Tgt {formatLevel(rev.targetPrice)}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-[var(--nd-ink)]">
              {enriched.length === 0 ? 'No persisted signals recorded yet' : 'No signals match this filter'}
            </p>
            <p className="mt-1 text-xs text-[var(--nd-muted)]">
              Observation signals appear here once captured by the authenticated local monitoring session.
            </p>
          </div>
        )}
        <div className="border-t border-[var(--nd-border)] px-3.5 py-2 text-[10px] text-[var(--nd-muted)] flex flex-wrap justify-between gap-2">
          <span>Showing {visible.length} of {enriched.length} persisted signals</span>
          <span>Spot trigger points are kept separate from measured option-premium P&amp;L.</span>
        </div>
      </section>
    </main>
  );
}
