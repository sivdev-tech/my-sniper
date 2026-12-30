import type { SymbolId } from '../types/trading';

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
  priceSource: 'upstox_live' | 'spot_delta_estimate';
  dataStatus?: 'LIVE_BROKER' | 'ESTIMATED_OPTION' | 'STALE';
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
