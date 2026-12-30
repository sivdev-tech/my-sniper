export interface UpstoxMarketTick {
  instrumentKey: string;
  ltp: number;
  lastTradeTime?: number;
  previousClose?: number;
  bid?: number;
  ask?: number;
  iv?: number;
}

interface Reader { bytes: Uint8Array; pos: number; end: number }

function varint(reader: Reader): number {
  let value = 0;
  let multiplier = 1;
  while (reader.pos < reader.end && multiplier <= 2 ** 49) {
    const byte = reader.bytes[reader.pos++];
    value += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) return value;
    multiplier *= 128;
  }
  throw new Error('Invalid protobuf varint');
}

function field(reader: Reader): { number: number; wire: number; start: number; end: number } | null {
  if (reader.pos >= reader.end) return null;
  const tag = varint(reader);
  const number = tag >>> 3;
  const wire = tag & 7;
  if (wire === 0) {
    const start = reader.pos;
    varint(reader);
    return { number, wire, start, end: reader.pos };
  }
  if (wire === 1) {
    const start = reader.pos;
    reader.pos += 8;
    return { number, wire, start, end: reader.pos };
  }
  if (wire === 2) {
    const length = varint(reader);
    const start = reader.pos;
    reader.pos += length;
    return { number, wire, start, end: reader.pos };
  }
  if (wire === 5) {
    const start = reader.pos;
    reader.pos += 4;
    return { number, wire, start, end: reader.pos };
  }
  throw new Error(`Unsupported protobuf wire type ${wire}`);
}

function nested(reader: Reader, item: { start: number; end: number }): Reader {
  let start = item.start;
  if (item.end > item.start && item.end <= reader.end) {
    // Length-delimited fields start after the encoded length; field() returns that payload range.
    start = item.start;
  }
  return { bytes: reader.bytes, pos: start, end: item.end };
}

function double(reader: Reader, item: { wire: number; start: number; end: number }): number | undefined {
  if (item.wire !== 1 || item.end - item.start !== 8) return undefined;
  return new DataView(reader.bytes.buffer, reader.bytes.byteOffset + item.start, 8).getFloat64(0, true);
}

function parseLtpc(reader: Reader): Pick<UpstoxMarketTick, 'ltp' | 'lastTradeTime' | 'previousClose'> {
  const value = { ltp: 0, lastTradeTime: undefined as number | undefined, previousClose: undefined as number | undefined };
  for (let item; (item = field(reader));) {
    if (item.number === 1) value.ltp = double(reader, item) ?? value.ltp;
    else if (item.number === 2 && item.wire === 0) value.lastTradeTime = varint({ ...reader, pos: item.start });
    else if (item.number === 4) value.previousClose = double(reader, item);
  }
  return value;
}

function parseQuote(reader: Reader): { bid?: number; ask?: number } {
  const value: { bid?: number; ask?: number } = {};
  for (let item; (item = field(reader));) {
    if (item.number === 2) value.bid = double(reader, item);
    else if (item.number === 4) value.ask = double(reader, item);
  }
  return value;
}

function parseMarketLevel(reader: Reader): { bid?: number; ask?: number } {
  let bestBid: number | undefined;
  let bestAsk: number | undefined;
  for (let item; (item = field(reader));) {
    if (item.number !== 1 || item.wire !== 2) continue;
    const quote = parseQuote(nested(reader, item));
    if (quote.bid && quote.bid > 0) bestBid = bestBid === undefined ? quote.bid : Math.max(bestBid, quote.bid);
    if (quote.ask && quote.ask > 0) bestAsk = bestAsk === undefined ? quote.ask : Math.min(bestAsk, quote.ask);
  }
  return { bid: bestBid, ask: bestAsk };
}

function parseMarketFull(reader: Reader): Pick<UpstoxMarketTick, 'ltp' | 'lastTradeTime' | 'previousClose' | 'bid' | 'ask' | 'iv'> {
  let quote: Pick<UpstoxMarketTick, 'ltp' | 'lastTradeTime' | 'previousClose' | 'bid' | 'ask' | 'iv'> = { ltp: 0 };
  for (let item; (item = field(reader));) {
    if (item.number === 1 && item.wire === 2) quote = { ...quote, ...parseLtpc(nested(reader, item)) };
    else if (item.number === 2 && item.wire === 2) quote = { ...quote, ...parseMarketLevel(nested(reader, item)) };
    else if (item.number === 8) quote.iv = double(reader, item);
  }
  return quote;
}

function parseFullFeed(reader: Reader): ReturnType<typeof parseMarketFull> {
  let quote: ReturnType<typeof parseMarketFull> = { ltp: 0 };
  for (let item; (item = field(reader));) {
    if (item.wire !== 2) continue;
    if (item.number === 1) quote = parseMarketFull(nested(reader, item));
    else if (item.number === 2) quote = parseMarketFull(nested(reader, item));
  }
  return quote;
}

function parseFeed(reader: Reader): ReturnType<typeof parseMarketFull> {
  let quote: ReturnType<typeof parseMarketFull> = { ltp: 0 };
  for (let item; (item = field(reader));) {
    if (item.wire !== 2) continue;
    if (item.number === 1) quote = parseLtpc(nested(reader, item));
    else if (item.number === 2) quote = parseFullFeed(nested(reader, item));
    else if (item.number === 3) {
      const firstLevel = nested(reader, item);
      for (let part; (part = field(firstLevel));) {
        if (part.number === 1 && part.wire === 2) quote = { ...quote, ...parseLtpc(nested(firstLevel, part)) };
        else if (part.number === 2 && part.wire === 2) quote = { ...quote, ...parseQuote(nested(firstLevel, part)) };
        else if (part.number === 6) quote.iv = double(firstLevel, part);
      }
    }
  }
  return quote;
}

export function decodeUpstoxMarketFeed(data: ArrayBuffer): UpstoxMarketTick[] {
  const reader: Reader = { bytes: new Uint8Array(data), pos: 0, end: data.byteLength };
  const ticks: UpstoxMarketTick[] = [];
  for (let item; (item = field(reader));) {
    if (item.number !== 2 || item.wire !== 2) continue;
    const entry = nested(reader, item);
    let key = '';
    let quote: ReturnType<typeof parseMarketFull> = { ltp: 0 };
    for (let part; (part = field(entry));) {
      if (part.number === 1 && part.wire === 2) {
        key = new TextDecoder().decode(entry.bytes.subarray(part.start, part.end));
      } else if (part.number === 2 && part.wire === 2) {
        quote = parseFeed(nested(entry, part));
      }
    }
    if (key && Number.isFinite(quote.ltp) && quote.ltp > 0) ticks.push({ instrumentKey: key, ...quote });
  }
  return ticks;
}
