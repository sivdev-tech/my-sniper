import type { SymbolId } from '../types/trading';
import type { UpstoxMarketTick } from '../utils/upstoxFeed';

export const MANUAL_PAPER_ORDERS_KEY = 'niftydesk.manual-paper-orders.v1';
export const MANUAL_PAPER_ORDERS_EVENT = 'niftydesk:manual-paper-orders-updated';

export interface ManualPaperOrder {
  id: string;
  symbol: SymbolId;
  contractLabel: string;
  instrumentKey?: string;
  strike: number;
  optionType: 'CE' | 'PE';
  expiryDate?: string;
  lotSize: number;
  lots: number;
  quantity: number;
  entryTime: number;
  entrySpot: number;
  delta: number;
  entryPrice: number;
  currentPrice: number;
  currentSpot: number;
  status: 'open' | 'closed';
  exitPrice?: number;
  exitTime?: number;
  lastTickAt?: number;
  priceSource: 'upstox_live' | 'spot_delta_estimate';
  dataStatus?: 'LIVE_BROKER' | 'ESTIMATED_OPTION' | 'STALE';
}

interface OptionKeyLookupResponse {
  connected?: boolean;
  chain?: {
    expiryDate?: string;
    rows?: Array<{
      strike?: number;
      ce?: { instrumentKey?: string };
      pe?: { instrumentKey?: string };
    }>;
  };
}

export function readManualPaperOrders(): ManualPaperOrder[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(MANUAL_PAPER_ORDERS_KEY) || '[]') as unknown;
    return Array.isArray(parsed) ? parsed as ManualPaperOrder[] : [];
  } catch {
    return [];
  }
}

export function writeManualPaperOrders(orders: ManualPaperOrder[]): void {
  try {
    window.localStorage.setItem(MANUAL_PAPER_ORDERS_KEY, JSON.stringify(orders.slice(0, 500)));
    window.dispatchEvent(new Event(MANUAL_PAPER_ORDERS_EVENT));
  } catch {
    throw new Error('Browser storage is unavailable. Enable local storage to save this paper order.');
  }
}

export function addManualPaperOrder(order: Omit<ManualPaperOrder, 'id' | 'entryTime' | 'currentPrice' | 'currentSpot' | 'status'>): ManualPaperOrder {
  const created: ManualPaperOrder = {
    ...order,
    id: `chain-${crypto.randomUUID()}`,
    entryTime: Date.now(),
    currentPrice: order.entryPrice,
    currentSpot: order.entrySpot,
    status: 'open',
  };
  writeManualPaperOrders([created, ...readManualPaperOrders()]);
  return created;
}

/** Persist new manual paper entries through the fenced Node coordinator. The
 * localStorage reader remains for backwards-compatible display/migration of
 * older browser-only paper buys. */
export async function createDurableManualPaperOrder(order: Omit<ManualPaperOrder, 'id' | 'entryTime' | 'currentPrice' | 'currentSpot' | 'status'>): Promise<ManualPaperOrder & { orderId?: string }> {
  const idempotencyKey = `manual-${crypto.randomUUID()}`;
  const response = await fetch('/api/algo/execution/manual-paper', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({
      idempotencyKey,
      signalId: `manual:${order.symbol}:${order.strike}:${order.optionType}:${Date.now()}`,
      symbol: order.symbol,
      tradingSymbol: order.contractLabel,
      contractLabel: order.contractLabel,
      instrumentKey: order.instrumentKey,
      strike: order.strike,
      optionType: order.optionType,
      expiry: order.expiryDate,
      expiryDate: order.expiryDate,
      lotSize: order.lotSize,
      lots: order.lots,
      quantity: order.quantity,
      requestedPrice: order.entryPrice,
      fillPrice: order.entryPrice,
      dataSource: order.priceSource === 'upstox_live' ? 'UPSTOX_LIVE' : 'ESTIMATED_OPTION',
      quoteTime: order.lastTickAt ? Math.floor(order.lastTickAt / 1000) : 0,
    }),
  });
  const payload = await response.json().catch(() => ({})) as { order?: Record<string, unknown>; error?: string };
  if (!response.ok || !payload.order) throw new Error(payload.error ?? `Paper order returned ${response.status}`);
  const now = Number(payload.order.createdAt ?? Math.floor(Date.now() / 1000)) * 1000;
  return {
    ...order,
    id: String(payload.order.orderId ?? `paper-${crypto.randomUUID()}`),
    entryTime: now,
    currentPrice: order.entryPrice,
    currentSpot: order.entrySpot,
    status: 'open',
    dataStatus: order.priceSource === 'upstox_live' ? 'LIVE_BROKER' : 'ESTIMATED_OPTION',
    orderId: String(payload.order.orderId ?? ''),
  };
}

export function isFreshManualPaperTick(tick: UpstoxMarketTick, now = Date.now()): boolean {
  if (!tick.ltp || tick.ltp <= 0 || !tick.lastTradeTime) return false;
  const timeMs = tick.lastTradeTime > 1e12 ? tick.lastTradeTime : tick.lastTradeTime * 1000;
  return now - timeMs >= -5_000 && now - timeMs <= 3_000;
}

export function applyManualPaperTicks(orders: ManualPaperOrder[], ticks: UpstoxMarketTick[]): ManualPaperOrder[] {
  const byKey = new Map(ticks.map((tick) => [tick.instrumentKey, tick]));
  const now = Date.now();
  return orders.map((order) => {
    if (order.status !== 'open' || !order.instrumentKey) return order;
    const tick = byKey.get(order.instrumentKey);
    if (!tick || !tick.ltp || tick.ltp <= 0 || !tick.lastTradeTime) return order;
    const tickAt = tick.lastTradeTime! > 1e12 ? tick.lastTradeTime! : tick.lastTradeTime! * 1000;
    const fresh = isFreshManualPaperTick(tick, now);
    return {
      ...order,
      currentPrice: tick.ltp,
      lastTickAt: tickAt,
      dataStatus: fresh ? 'LIVE_BROKER' as const : 'STALE' as const,
      priceSource: 'upstox_live' as const,
    };
  });
}

const VALID_INSTRUMENT_KEY = /^(NSE_INDEX|NSE_FO|BSE_FO|NSE_EQ|BSE_EQ)\|[A-Za-z0-9 _-]+$/;

function normalizedContract(order: ManualPaperOrder): { strike: number; optionType: 'CE' | 'PE'; expiry: string } {
  const match = order.contractLabel.match(/(?:^|\s)(\d{4,6})\s+(Call|Put|CE|PE)\b/i);
  const parsedStrike = match ? Number(match[1]) : order.strike;
  const parsedType = match?.[2]?.toUpperCase();
  const optionType = parsedType === 'PUT' || parsedType === 'PE' ? 'PE' : parsedType === 'CALL' || parsedType === 'CE' ? 'CE' : order.optionType;
  return {
    strike: Number.isFinite(parsedStrike) && parsedStrike > 0 ? parsedStrike : order.strike,
    optionType,
    expiry: /^\d{4}-\d{2}-\d{2}$/.test(order.expiryDate ?? '') ? order.expiryDate! : 'auto',
  };
}

/**
 * Older browser-only paper orders may have been created before the chain
 * returned instrument keys. Resolve those contracts once so the shared feed
 * can mark them tick by tick instead of leaving them at "Awaiting tick".
 */
export async function resolveManualPaperOrderKeys(orders: ManualPaperOrder[]): Promise<ManualPaperOrder[]> {
  const unresolved = orders.filter((order) => order.status === 'open' && (!order.instrumentKey || !VALID_INSTRUMENT_KEY.test(order.instrumentKey)));
  if (!unresolved.length) return orders;

  const groups = new Map<string, ManualPaperOrder[]>();
  for (const order of unresolved) {
    const contract = normalizedContract(order);
    const key = `${order.symbol}:${contract.expiry}`;
    const group = groups.get(key) ?? [];
    group.push(order);
    groups.set(key, group);
  }

  const resolvedById = new Map<string, { instrumentKey: string; expiryDate?: string; strike: number; optionType: 'CE' | 'PE' }>();
  await Promise.all([...groups.entries()].map(async ([groupKey, group]) => {
    const [symbol, expiry] = groupKey.split(':');
    try {
      const response = await fetch(`/api/upstox/options?symbol=${encodeURIComponent(symbol)}&expiry=${encodeURIComponent(expiry)}`, { cache: 'no-store' });
      if (!response.ok) return;
      const payload = await response.json() as OptionKeyLookupResponse;
      if (payload.connected !== true || !payload.chain?.rows) return;
      for (const order of group) {
        const contract = normalizedContract(order);
        const row = payload.chain.rows.find((candidate) => Number(candidate.strike) === contract.strike);
        const instrumentKey = contract.optionType === 'CE' ? row?.ce?.instrumentKey : row?.pe?.instrumentKey;
        if (instrumentKey && VALID_INSTRUMENT_KEY.test(instrumentKey)) {
          resolvedById.set(order.id, { instrumentKey, expiryDate: payload.chain.expiryDate, strike: contract.strike, optionType: contract.optionType });
        }
      }
    } catch {
      // The page still shows the order; the next refresh can retry resolution.
    }
  }));

  if (!resolvedById.size) return orders;
  const updated = orders.map((order) => {
    const resolved = resolvedById.get(order.id);
    return resolved ? {
      ...order,
      instrumentKey: resolved.instrumentKey,
      expiryDate: order.expiryDate ?? resolved.expiryDate,
      strike: resolved.strike,
      optionType: resolved.optionType,
    } : order;
  });
  writeManualPaperOrders(updated);
  return updated;
}
