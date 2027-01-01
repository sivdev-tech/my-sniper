import { decodeUpstoxMarketFeed, type UpstoxMarketTick } from '../utils/upstoxFeed';

export type BackendFeedMode = 'ltpc' | 'full';
export type BackendFeedState = 'idle' | 'connecting' | 'live' | 'polling' | 'reconnecting' | 'unavailable';

export interface CachedUpstoxTick extends UpstoxMarketTick {
  receivedAt: number;
}

export interface LiveOptionQuote {
  price: number;
  bid?: number;
  ask?: number;
  time: number;
  fresh: boolean;
}

type FeedClient = {
  keys: Set<string>;
  fullKeys: Set<string>;
  send: (payload: Record<string, unknown>) => void;
};

const KEY_PATTERN = /^(NSE_INDEX|NSE_FO|BSE_FO|NSE_EQ|BSE_EQ)\|[A-Za-z0-9 _-]+$/;
const MAX_CLIENT_KEYS = 5000;
const FRESHNESS_MS = 2_000;

function cleanKeys(keys: string[]): string[] {
  return [...new Set(keys.map((key) => key.trim()).filter((key) => KEY_PATTERN.test(key)))].slice(0, MAX_CLIENT_KEYS);
}

function feedRequest(mode: BackendFeedMode, instrumentKeys: string[]) {
  return new TextEncoder().encode(JSON.stringify({
    guid: crypto.randomUUID(),
    method: 'sub',
    data: { mode, instrumentKeys },
  }));
}

/** One process-wide Upstox market stream shared by the UI and the algo worker. */
export class UpstoxMarketFeed {
  private readonly clients = new Map<string, FeedClient>();
  private readonly internalKeys = new Set<string>();
  private readonly internalFullKeys = new Set<string>();
  private readonly cache = new Map<string, CachedUpstoxTick>();
  private socket: WebSocket | null = null;
  private state: BackendFeedState = 'idle';
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private connecting = false;
  private desiredSignature = '';
  private lastTickAt: number | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollInFlight = false;

  constructor(private readonly tokenProvider: () => string | undefined) {}

  register(clientId: string, keys: string[], mode: BackendFeedMode, send: FeedClient['send']): () => void {
    const normalized = cleanKeys(keys);
    this.clients.set(clientId, {
      keys: new Set(normalized),
      fullKeys: mode === 'full' ? new Set(normalized) : new Set(),
      send,
    });
    send({ type: 'status', state: this.state, lastTickAt: this.lastTickAt, cached: this.snapshot(normalized) });
    this.refreshConnection();
    return () => {
      this.clients.delete(clientId);
      this.refreshConnection();
    };
  }

  ensure(instrumentKey: string, mode: BackendFeedMode = 'full'): void {
    this.ensureMany([instrumentKey], mode);
  }

  ensureMany(instrumentKeys: string[], mode: BackendFeedMode = 'full'): void {
    let changed = false;
    for (const instrumentKey of instrumentKeys) {
      if (!KEY_PATTERN.test(instrumentKey)) continue;
      if (!this.internalKeys.has(instrumentKey)) {
        this.internalKeys.add(instrumentKey);
        changed = true;
      }
      if (mode === 'full' && !this.internalFullKeys.has(instrumentKey)) {
        this.internalFullKeys.add(instrumentKey);
        changed = true;
      }
    }
    if (changed) this.refreshConnection();
  }

  snapshot(keys: string[]): CachedUpstoxTick[] {
    return cleanKeys(keys).flatMap((key) => {
      const tick = this.cache.get(key);
      return tick ? [tick] : [];
    });
  }

  quote(instrumentKey: string): LiveOptionQuote | null {
    const tick = this.cache.get(instrumentKey);
    if (!tick || tick.ltp <= 0) return null;
    const now = Date.now();
    const exchangeTime = tick.lastTradeTime
      ? (tick.lastTradeTime > 1e12 ? tick.lastTradeTime : tick.lastTradeTime * 1000)
      : tick.receivedAt;
    const age = Math.max(now - tick.receivedAt, now - exchangeTime);
    return {
      price: tick.ltp,
      bid: tick.bid,
      ask: tick.ask,
      time: Math.floor((tick.lastTradeTime ?? tick.receivedAt) / (tick.lastTradeTime && tick.lastTradeTime > 1e12 ? 1_000 : 1)),
      fresh: age >= -5_000 && age <= FRESHNESS_MS,
    };
  }

  status() {
    return {
      state: this.state,
      connected: this.state === 'live',
      clients: this.clients.size,
      cached: this.cache.size,
      lastTickAt: this.lastTickAt,
    };
  }

  private hasRecentTick(now = Date.now()) {
    return this.lastTickAt !== null && now - this.lastTickAt <= FRESHNESS_MS;
  }

  private desiredSubscriptions() {
    const ltpc = new Set(this.internalKeys);
    const full = new Set(this.internalFullKeys);
    for (const client of this.clients.values()) {
      for (const key of client.keys) ltpc.add(key);
      for (const key of client.fullKeys) full.add(key);
    }
    for (const key of full) ltpc.delete(key);
    return { ltpc: [...ltpc].sort(), full: [...full].sort() };
  }

  private refreshConnection() {
    const desired = this.desiredSubscriptions();
    const signature = `${desired.ltpc.join(',')}|${desired.full.join(',')}`;
    if (signature === this.desiredSignature && (this.socket || this.connecting || !signature)) return;
    this.desiredSignature = signature;
    this.clearReconnect();
    this.closeSocket();
    this.stopRestPolling();
    if (!signature) {
      this.setState('idle');
      return;
    }
    this.startRestPolling();
    void this.connect(desired, ++this.generation);
  }

  private async connect(desired: { ltpc: string[]; full: string[] }, generation: number) {
    if (this.connecting) return;
    this.connecting = true;
    this.setState('connecting');
    try {
      const token = this.tokenProvider();
      if (!token) throw new Error('Upstox access token is unavailable.');
      const response = await fetch('https://api.upstox.com/v3/feed/market-data-feed/authorize', {
        signal: AbortSignal.timeout(6_000),
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
      const payload = await response.json() as { status?: string; data?: { authorized_redirect_uri?: string; authorizedRedirectUri?: string } };
      const url = payload.data?.authorized_redirect_uri ?? payload.data?.authorizedRedirectUri;
      if (!response.ok || payload.status !== 'success' || !url?.startsWith('wss://')) throw new Error('Upstox did not provide a market feed URL.');
      if (generation !== this.generation || !this.desiredSignature) return;
      const socket = new WebSocket(url);
      socket.binaryType = 'arraybuffer';
      this.socket = socket;
      socket.onopen = () => {
        if (generation !== this.generation) return;
        this.setState('live');
        if (desired.ltpc.length) socket.send(feedRequest('ltpc', desired.ltpc));
        if (desired.full.length) socket.send(feedRequest('full', desired.full));
      };
      socket.onmessage = (event) => {
        if (generation !== this.generation) return;
        void this.consumeMessage(event.data);
      };
      let disconnectHandled = false;
      const handleDisconnect = () => {
        // undici can dispatch an error while close() is already unwinding. Do
        // not call close() from onerror: that recursive close path can crash
        // the whole Node worker with a maximum-call-stack error.
        if (disconnectHandled || generation !== this.generation || this.socket !== socket) return;
        disconnectHandled = true;
        this.socket = null;
        this.generation++;
        this.setState('reconnecting');
        this.scheduleReconnect();
      };
      socket.onerror = handleDisconnect;
      socket.onclose = handleDisconnect;
    } catch {
      if (generation === this.generation) {
        this.setState('unavailable');
        this.scheduleReconnect(10_000);
      }
    } finally {
      this.connecting = false;
    }
  }

  private async consumeMessage(data: unknown) {
    let buffer: ArrayBuffer | null = null;
    if (data instanceof ArrayBuffer) buffer = data;
    else if (data instanceof Blob) buffer = await data.arrayBuffer();
    else if (ArrayBuffer.isView(data)) buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    if (!buffer) return;
    const ticks = decodeUpstoxMarketFeed(buffer);
    if (!ticks.length) return;
    this.consumeTicks(ticks, Date.now());
  }

  private consumeTicks(ticks: UpstoxMarketTick[], receivedAt: number) {
    const byKey = new Map<string, CachedUpstoxTick>();
    for (const tick of ticks) {
      const cached = { ...tick, receivedAt };
      this.cache.set(tick.instrumentKey, cached);
      byKey.set(tick.instrumentKey, cached);
    }
    this.lastTickAt = receivedAt;
    for (const client of this.clients.values()) {
      const clientTicks = [...byKey.values()].filter((tick) => client.keys.has(tick.instrumentKey) || client.fullKeys.has(tick.instrumentKey));
      if (clientTicks.length) client.send({ type: 'ticks', ticks: clientTicks, receivedAt });
    }
  }

  private setState(state: BackendFeedState) {
    this.state = state;
    const payload = { type: 'status', ...this.status() };
    for (const client of this.clients.values()) client.send(payload);
  }

  private scheduleReconnect(delay = 2_000) {
    this.clearReconnect();
    if (!this.desiredSignature) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      const desired = this.desiredSubscriptions();
      void this.connect(desired, ++this.generation);
    }, delay);
  }

  private clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  /**
   * Keep one broker REST fallback in the Node process. Upstox can throttle the
   * websocket authorization endpoint while its v2 quote endpoint remains
   * available. The browser still receives the result through the same SSE
   * channel, so tabs never fan out broker polling themselves.
   */
  private startRestPolling() {
    if (this.pollTimer || !this.desiredSignature) return;
    void this.pollRestQuotes();
    this.pollTimer = setInterval(() => void this.pollRestQuotes(), 2_500);
    this.pollTimer.unref?.();
  }

  private stopRestPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.pollInFlight = false;
  }

  private async pollRestQuotes() {
    // A connected socket is not proof that the subscribed instruments are
    // producing usable ticks. Keep the bounded REST fallback alive whenever
    // the shared stream has gone quiet; quote freshness remains enforced by
    // quote() and by the strategy gates.
    if (this.pollInFlight || !this.desiredSignature || this.hasRecentTick()) return;
    const token = this.tokenProvider();
    if (!token) return;
    this.pollInFlight = true;
    try {
      const desired = this.desiredSubscriptions();
      const keys = [...new Set([...desired.ltpc, ...desired.full])];
      const nextTicks: UpstoxMarketTick[] = [];
      for (let index = 0; index < keys.length; index += 100) {
        const batch = keys.slice(index, index + 100);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6_000);
        try {
          const response = await fetch(
            `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(batch.join(','))}`,
            { signal: controller.signal, headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } },
          );
          if (!response.ok) continue;
          const payload = await response.json() as {
            status?: string;
            data?: Record<string, {
              instrument_token?: string;
              last_price?: number;
              last_trade_time?: number | string;
              timestamp?: number | string;
              prev_close_price?: number;
              ohlc?: { close?: number };
              depth?: { buy?: Array<{ price?: number }>; sell?: Array<{ price?: number }> };
            }>;
          };
          if (payload.status !== 'success' || !payload.data) continue;
          for (const entry of Object.values(payload.data)) {
            const key = entry.instrument_token;
            const price = Number(entry.last_price ?? 0);
            if (!key || !batch.includes(key) || !Number.isFinite(price) || price <= 0) continue;
            const rawTime = entry.last_trade_time ?? entry.timestamp;
            const parsedTime = typeof rawTime === 'number'
              ? (rawTime > 1e12 ? rawTime : rawTime * 1000)
              : rawTime && Number.isFinite(Date.parse(rawTime)) ? Date.parse(rawTime) : Date.now();
            nextTicks.push({
              instrumentKey: key,
              ltp: price,
              lastTradeTime: parsedTime,
              previousClose: Number(entry.prev_close_price ?? entry.ohlc?.close ?? 0) || undefined,
              bid: Number(entry.depth?.buy?.[0]?.price ?? 0) || undefined,
              ask: Number(entry.depth?.sell?.[0]?.price ?? 0) || undefined,
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      }
      if (nextTicks.length) {
        this.consumeTicks(nextTicks, Date.now());
        if (!this.status().connected) this.setState('polling');
      }
    } catch {
      if (!this.status().connected) this.setState('unavailable');
    } finally {
      this.pollInFlight = false;
    }
  }

  private closeSocket() {
    this.generation++;
    this.socket?.close();
    this.socket = null;
    this.connecting = false;
  }
}
