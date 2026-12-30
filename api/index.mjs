import { createRequire as __createRequire } from 'module'; const require = __createRequire(import.meta.url);

// server.ts
import express from "express";
import { randomUUID as randomUUID4 } from "node:crypto";

// serverSafety.ts
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
var SESSION_COOKIE = "edrtrade_session";
var TOKEN_COOKIE = "upstox_token";
var SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
var TOKEN_MAX_AGE_SEC = 24 * 60 * 60;
function assertLiveTradingDisabled() {
  throw new Error("Live trading is disabled in this release.");
}
function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key2 = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key2) {
      try {
        cookies[key2] = decodeURIComponent(value);
      } catch {
        cookies[key2] = value;
      }
    }
  }
  return cookies;
}
function sessionSecret() {
  return createHmac("sha256", process.env.APP_PASSWORD.trim()).update("niftydesk-session-v1").digest("hex");
}
function signSession(expires) {
  return createHmac("sha256", sessionSecret()).update(`session:${expires}`).digest("hex");
}
function safeEqual(a, b) {
  const left = Buffer.from(createHash("sha256").update(a).digest("hex"), "hex");
  const right = Buffer.from(createHash("sha256").update(b).digest("hex"), "hex");
  return timingSafeEqual(left, right);
}
function isAppConfigured() {
  return Boolean(process.env.APP_PASSWORD?.trim());
}
function isAppAuthenticated(req) {
  if (!isAppConfigured()) return false;
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? "";
  const dot = token.indexOf(".");
  if (dot < 0) return false;
  const expires = Number(token.slice(0, dot));
  const signature = token.slice(dot + 1);
  if (!Number.isSafeInteger(expires) || expires <= Date.now()) return false;
  return safeEqual(signature, signSession(expires));
}
function isLoopbackRequest(req) {
  const address = req.socket.remoteAddress?.toLowerCase().split("%")[0] ?? "";
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}
function verifyPassword(candidate) {
  const password = process.env.APP_PASSWORD?.trim();
  if (!password || typeof candidate !== "string") return false;
  return safeEqual(candidate, password);
}
function cookieFlags(req, maxAgeSec) {
  const secure = process.env.VERCEL || req.get("x-forwarded-proto") === "https" || req.secure;
  return `Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}
function setSessionCookie(res, req) {
  const expires = Date.now() + SESSION_MAX_AGE_MS;
  const value = `${expires}.${signSession(expires)}`;
  res.append("Set-Cookie", `${SESSION_COOKIE}=${encodeURIComponent(value)}; ${cookieFlags(req, SESSION_MAX_AGE_MS / 1e3)}`);
}
function setUpstoxTokenCookie(res, req, token) {
  res.append("Set-Cookie", `${TOKEN_COOKIE}=${encodeURIComponent(token)}; ${cookieFlags(req, TOKEN_MAX_AGE_SEC)}`);
}
function clearAuthCookies(res, req) {
  res.append("Set-Cookie", `${SESSION_COOKIE}=; ${cookieFlags(req, 0)}`);
  res.append("Set-Cookie", `${TOKEN_COOKIE}=; ${cookieFlags(req, 0)}`);
}
var safetyMiddleware = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("X-Content-Type-Options", "nosniff");
  const route = req.path.toLowerCase().replace(/\/+$/, "");
  if (route === "/upstox/order" || /^\/snipper\/(pair|hlc)\//.test(route) && req.method !== "GET" && !route.endsWith("/stop") || route.startsWith("/algo/") && req.body?.mode === "live") {
    res.status(403).json({ error: "Live trading is disabled in this release.", liveTradingEnabled: false });
    return;
  }
  if (process.env.VERCEL) {
    const token = parseCookies(req.headers.cookie)[TOKEN_COOKIE]?.trim();
    if (token) process.env.UPSTOX_ACCESS_TOKEN = token;
    if (route.startsWith("/auth/")) {
      next();
      return;
    }
    if (/^\/upstox\/(funds|positions|orders|connect|auth-url|callback|verify)$/.test(route) || /^\/snipper\/(pair|hlc)\//.test(route) || route.startsWith("/algo/")) {
      if (!isAppConfigured()) {
        res.status(503).json({ error: "Account and algo features require application authentication and durable storage before hosted use." });
        return;
      }
      if (!isAppAuthenticated(req)) {
        res.status(401).json({ error: "Application login required.", loginRequired: true });
        return;
      }
      next();
      return;
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      res.status(503).json({ error: "Hosted writes are disabled until durable storage is connected. Existing records are preserved." });
      return;
    }
  }
  next();
};

// pairTrading.ts
import { existsSync as existsSync2, mkdirSync as mkdirSync2, readFileSync as readFileSync2, renameSync, writeFileSync as writeFileSync2 } from "node:fs";
import path2 from "node:path";

// hlcTrading.ts
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// src/engine/indicators.ts
function computeEMA(values, period) {
  const result = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return result;
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let ema = sum / period;
  result[period - 1] = Number(ema.toFixed(2));
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    result[i] = Number(ema.toFixed(2));
  }
  return result;
}
function computeSMA(values, period) {
  const result = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return result;
  let runningSum = 0;
  for (let i = 0; i < values.length; i++) {
    runningSum += values[i];
    if (i >= period) {
      runningSum -= values[i - period];
    }
    if (i >= period - 1) {
      result[i] = runningSum / period;
    }
  }
  return result;
}
function computeATR(candles, period = 14) {
  const result = new Array(candles.length).fill(null);
  if (candles.length < period + 1) return result;
  const tr = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const highLow = candles[i].high - candles[i].low;
    const highPrev = Math.abs(candles[i].high - prevClose);
    const lowPrev = Math.abs(candles[i].low - prevClose);
    tr.push(Math.max(highLow, highPrev, lowPrev));
  }
  let atrSum = 0;
  for (let i = 1; i <= period; i++) {
    atrSum += tr[i];
  }
  let atr2 = atrSum / period;
  result[period] = Number(atr2.toFixed(2));
  for (let i = period + 1; i < candles.length; i++) {
    atr2 = (atr2 * (period - 1) + tr[i]) / period;
    result[i] = Number(atr2.toFixed(2));
  }
  return result;
}
function getIstDateKey(unixSeconds) {
  const istMs = (unixSeconds + 5.5 * 3600) * 1e3;
  const d = new Date(istMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function getIstMinutesFromOpen(unixSeconds) {
  const istMs = (unixSeconds + 5.5 * 3600) * 1e3;
  const d = new Date(istMs);
  const totalMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  return totalMinutes - (9 * 60 + 15);
}
function formatIstDateTime(unixSeconds, includeTime = true) {
  const istMs = (unixSeconds + 5.5 * 3600) * 1e3;
  const d = new Date(istMs);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = months[d.getUTCMonth()];
  if (!includeTime) {
    return `${day} ${month} ${d.getUTCFullYear()}`;
  }
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${day} ${month} ${hh}:${mm}`;
}
function computeSessionVWAP(candles, isDaily) {
  const vwap = [];
  let cumPV = 0;
  let cumVol = 0;
  let lastSession = "";
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const sessionKey2 = getIstDateKey(c.time);
    if (!isDaily && sessionKey2 !== lastSession) {
      cumPV = 0;
      cumVol = 0;
      lastSession = sessionKey2;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = Math.max(c.volume, 1);
    cumPV += typical * vol;
    cumVol += vol;
    vwap.push(Number((cumPV / cumVol).toFixed(2)));
  }
  return vwap;
}
function computeLastNDaysLevels(candles, count = 5) {
  if (candles.length === 0) return [];
  const groups = /* @__PURE__ */ new Map();
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const key2 = getIstDateKey(c.time);
    const existing = groups.get(key2);
    if (!existing) {
      groups.set(key2, {
        high: c.high,
        low: c.low,
        open: c.open,
        close: c.close,
        startIndex: i,
        endIndex: i,
        highTime: c.time,
        lowTime: c.time
      });
    } else {
      if (c.high > existing.high) {
        existing.high = c.high;
        existing.highTime = c.time;
      }
      if (c.low < existing.low) {
        existing.low = c.low;
        existing.lowTime = c.time;
      }
      existing.close = c.close;
      existing.endIndex = i;
    }
  }
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const keys2 = Array.from(groups.keys()).sort().slice(-count).reverse();
  return keys2.map((dateKey, idx) => {
    const g = groups.get(dateKey);
    const [, mm, dd] = dateKey.split("-");
    const niceDate = `${Number(dd)} ${months[Number(mm) - 1]}`;
    const label = idx === 0 ? `Today (${niceDate})` : idx === 1 ? `Prev (${niceDate})` : niceDate;
    const shortLabel = idx === 0 ? `Today ${niceDate}` : niceDate;
    return {
      dateKey,
      label,
      shortLabel,
      rank: idx + 1,
      high: Number(g.high.toFixed(2)),
      low: Number(g.low.toFixed(2)),
      open: Number(g.open.toFixed(2)),
      close: Number(g.close.toFixed(2)),
      rangePts: Number((g.high - g.low).toFixed(2)),
      bias: g.close >= g.open ? "bullish" : "bearish",
      startIndex: g.startIndex,
      endIndex: g.endIndex,
      highTime: g.highTime,
      lowTime: g.lowTime
    };
  });
}

// src/engine/snipper.ts
var SNIPPER_FACTOR = 26.11;
var NSE_BSE_2027_WEEKDAY_TRADING_HOLIDAYS = [
  { date: "2027-01-26", name: "Republic Day", day: "Tuesday" },
  { date: "2027-03-10", name: "Id-Ul-Fitr (Ramadan Eid)", day: "Wednesday" },
  { date: "2027-03-22", name: "Holi", day: "Monday" },
  { date: "2027-03-26", name: "Good Friday", day: "Friday" },
  { date: "2027-04-14", name: "Dr. Baba Saheb Ambedkar Jayanti", day: "Wednesday" },
  { date: "2027-04-15", name: "Shri Ram Navami", day: "Thursday" },
  { date: "2027-04-19", name: "Shri Mahavir Jayanti", day: "Monday" },
  { date: "2027-05-17", name: "Bakri Id", day: "Monday" },
  { date: "2027-06-16", name: "Muharram", day: "Wednesday" },
  { date: "2027-10-29", name: "Diwali Laxmi Pujan", day: "Friday", specialSession: "Muhurat Trading" }
];
var SNIPPER_HOLIDAYS = /* @__PURE__ */ new Set([
  "2026-01-26",
  "2026-03-03",
  "2026-03-26",
  "2026-03-31",
  "2026-04-03",
  "2026-04-14",
  "2026-05-01",
  "2026-05-28",
  "2026-06-26",
  "2026-09-14",
  "2026-10-02",
  "2026-10-20",
  "2026-11-10",
  "2026-11-24",
  "2026-12-25",
  ...NSE_BSE_2027_WEEKDAY_TRADING_HOLIDAYS.map((holiday) => holiday.date)
]);
function isSnipperTradingDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = /* @__PURE__ */ new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return false;
  const day = parsed.getUTCDay();
  return day !== 0 && day !== 6 && !SNIPPER_HOLIDAYS.has(date);
}
function nextSnipperTradingDate(date) {
  const cursor = /* @__PURE__ */ new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(cursor.getTime())) throw new Error(`Invalid market date: ${date}`);
  for (let offset = 1; offset <= 370; offset++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const candidate = cursor.toISOString().slice(0, 10);
    if (isSnipperTradingDate(candidate)) return candidate;
  }
  throw new Error(`No trading session found after ${date}`);
}
function snipperInputLevelsFromClose(close) {
  if (!Number.isFinite(close) || close <= 0) {
    throw new Error("Market close must be a positive finite number.");
  }
  const fundFlow = Math.floor(close / 100 + 0.5) * 100;
  return {
    fundFlow,
    ceStrike: fundFlow + 100,
    peStrike: fundFlow - 100
  };
}
function snipperValueFromPremiums(cePremium, pePremium) {
  if (![cePremium, pePremium].every((value) => Number.isFinite(value) && value >= 0)) {
    throw new Error("CE and PE premiums must be finite non-negative numbers.");
  }
  return (cePremium + pePremium) / 2;
}
var SNIPPER_SEED = [
  {
    "id": "BANKNIFTY:2026-12-01",
    "symbol": "BANKNIFTY",
    "date": "2026-12-01",
    "high": 64787.15,
    "low": 63478.75,
    "close": 64787.15,
    "fundFlow": 64800,
    "ceStrike": 64900,
    "peStrike": 64700,
    "ce": 966.15,
    "pe": 1365.4,
    "inputDate": "2026-11-30"
  },
  {
    "id": "NIFTY50:2026-12-01",
    "symbol": "NIFTY50",
    "date": "2026-12-01",
    "high": 26150.55,
    "low": 25729.65,
    "close": 26150.55,
    "fundFlow": 26150,
    "ceStrike": 26200,
    "peStrike": 26100,
    "ce": 41.85,
    "pe": 136.9,
    "inputDate": "2026-11-30"
  },
  {
    "id": "SENSEX:2026-12-01",
    "symbol": "SENSEX",
    "date": "2026-12-01",
    "high": 85021.02,
    "low": 83767,
    "close": 85021.02,
    "fundFlow": 85e3,
    "ceStrike": 85100,
    "peStrike": 84900,
    "ce": 456,
    "pe": 580.05,
    "inputDate": "2026-11-30"
  },
  {
    "id": "BANKNIFTY:2026-12-02",
    "symbol": "BANKNIFTY",
    "date": "2026-12-02",
    "high": 64663,
    "low": 64015.15,
    "close": 64168.05,
    "fundFlow": 64200,
    "ceStrike": 64300,
    "peStrike": 64100,
    "ce": 1320.15,
    "pe": 948.15,
    "inputDate": "2026-12-01"
  },
  {
    "id": "NIFTY50:2026-12-02",
    "symbol": "NIFTY50",
    "date": "2026-12-02",
    "high": 26077.15,
    "low": 25864.35,
    "close": 25893.25,
    "fundFlow": 25900,
    "ceStrike": 25950,
    "peStrike": 25850,
    "ce": 249.3,
    "pe": 142.45,
    "inputDate": "2026-12-01"
  },
  {
    "id": "SENSEX:2026-12-02",
    "symbol": "SENSEX",
    "date": "2026-12-02",
    "high": 84982.23,
    "low": 84231.87,
    "close": 84483.08,
    "fundFlow": 84500,
    "ceStrike": 84600,
    "peStrike": 84400,
    "ce": 549.4,
    "pe": 308.05,
    "inputDate": "2026-12-01"
  },
  {
    "id": "BANKNIFTY:2026-12-03",
    "symbol": "BANKNIFTY",
    "date": "2026-12-03",
    "high": 64019.85,
    "low": 63239.25,
    "close": 63785.55,
    "fundFlow": 63800,
    "ceStrike": 63900,
    "peStrike": 63700,
    "ce": 1133.5,
    "pe": 1071.5,
    "inputDate": "2026-12-02"
  },
  {
    "id": "NIFTY50:2026-12-03",
    "symbol": "NIFTY50",
    "date": "2026-12-03",
    "high": 25813.85,
    "low": 25536.8,
    "close": 25670,
    "fundFlow": 25650,
    "ceStrike": 25700,
    "peStrike": 25600,
    "ce": 174.25,
    "pe": 173,
    "inputDate": "2026-12-02"
  },
  {
    "id": "SENSEX:2026-12-03",
    "symbol": "SENSEX",
    "date": "2026-12-03",
    "high": 84122.1,
    "low": 83215.06,
    "close": 83630.69,
    "fundFlow": 83600,
    "ceStrike": 83700,
    "peStrike": 83500,
    "ce": 258.9,
    "pe": 337.35,
    "inputDate": "2026-12-02"
  },
  {
    "id": "BANKNIFTY:2026-12-04",
    "symbol": "BANKNIFTY",
    "date": "2026-12-04",
    "high": 64086.95,
    "low": 62923.95,
    "close": 63275.7,
    "fundFlow": 63300,
    "ceStrike": 63400,
    "peStrike": 63200,
    "ce": 1203.5,
    "pe": 950.55,
    "inputDate": "2026-12-03"
  },
  {
    "id": "NIFTY50:2026-12-04",
    "symbol": "NIFTY50",
    "date": "2026-12-04",
    "high": 25820,
    "low": 25480.75,
    "close": 25648.5,
    "fundFlow": 25650,
    "ceStrike": 25700,
    "peStrike": 25600,
    "ce": 169.6,
    "pe": 124.45,
    "inputDate": "2026-12-03"
  },
  {
    "id": "SENSEX:2026-12-04",
    "symbol": "SENSEX",
    "date": "2026-12-04",
    "high": 84176.95,
    "low": 83001.21,
    "close": 83367.37,
    "fundFlow": 83400,
    "ceStrike": 83500,
    "peStrike": 83300,
    "ce": 833.7,
    "pe": 551.1,
    "inputDate": "2026-12-03"
  },
  {
    "id": "BANKNIFTY:2026-12-07",
    "symbol": "BANKNIFTY",
    "date": "2026-12-07",
    "high": 64379.7,
    "low": 62616,
    "close": 64118.75,
    "fundFlow": 64100,
    "ceStrike": 64200,
    "peStrike": 64e3,
    "ce": 1294.8,
    "pe": 850.45,
    "inputDate": "2026-12-04"
  },
  {
    "id": "NIFTY50:2026-12-07",
    "symbol": "NIFTY50",
    "date": "2026-12-07",
    "high": 25802.65,
    "low": 25457.15,
    "close": 25698.9,
    "fundFlow": 25700,
    "ceStrike": 25750,
    "peStrike": 25650,
    "ce": 147.3,
    "pe": 89.7,
    "inputDate": "2026-12-04"
  },
  {
    "id": "SENSEX:2026-12-07",
    "symbol": "SENSEX",
    "date": "2026-12-07",
    "high": 84178.36,
    "low": 82962.25,
    "close": 83796.94,
    "fundFlow": 83800,
    "ceStrike": 83900,
    "peStrike": 83700,
    "ce": 728.2,
    "pe": 498.15,
    "inputDate": "2026-12-04"
  },
  {
    "id": "BANKNIFTY:2026-12-08",
    "symbol": "BANKNIFTY",
    "date": "2026-12-08",
    "high": 64277,
    "low": 63698.35,
    "close": 64265.6,
    "fundFlow": 64300,
    "ceStrike": 64400,
    "peStrike": 64200,
    "ce": 1064.2,
    "pe": 932.45,
    "inputDate": "2026-12-07"
  },
  {
    "id": "NIFTY50:2026-12-08",
    "symbol": "NIFTY50",
    "date": "2026-12-08",
    "high": 25921.2,
    "low": 25677,
    "close": 25921.2,
    "fundFlow": 25900,
    "ceStrike": 25950,
    "peStrike": 25850,
    "ce": 58.5,
    "pe": 75.3,
    "inputDate": "2026-12-07"
  },
  {
    "id": "SENSEX:2026-12-08",
    "symbol": "SENSEX",
    "date": "2026-12-08",
    "high": 84505.04,
    "low": 83694.59,
    "close": 84478.13,
    "fundFlow": 84500,
    "ceStrike": 84600,
    "peStrike": 84400,
    "ce": 425.7,
    "pe": 512.3,
    "inputDate": "2026-12-07"
  },
  {
    "id": "BANKNIFTY:2026-12-09",
    "symbol": "BANKNIFTY",
    "date": "2026-12-09",
    "high": 64708.75,
    "low": 64097.9,
    "close": 64155.65,
    "fundFlow": 64200,
    "ceStrike": 64300,
    "peStrike": 64100,
    "ce": 1165.2,
    "pe": 797.8,
    "inputDate": "2026-12-08"
  },
  {
    "id": "NIFTY50:2026-12-09",
    "symbol": "NIFTY50",
    "date": "2026-12-09",
    "high": 26142.05,
    "low": 25873.95,
    "close": 25935.35,
    "fundFlow": 25950,
    "ceStrike": 26e3,
    "peStrike": 25900,
    "ce": 210.2,
    "pe": 139.3,
    "inputDate": "2026-12-08"
  },
  {
    "id": "SENSEX:2026-12-09",
    "symbol": "SENSEX",
    "date": "2026-12-09",
    "high": 85230.97,
    "low": 84325.91,
    "close": 84406.94,
    "fundFlow": 84400,
    "ceStrike": 84500,
    "peStrike": 84300,
    "ce": 575.5,
    "pe": 263.15,
    "inputDate": "2026-12-08"
  },
  {
    "id": "BANKNIFTY:2026-12-10",
    "symbol": "BANKNIFTY",
    "date": "2026-12-10",
    "high": 64570.75,
    "low": 63985.8,
    "close": 64295.95,
    "fundFlow": 64300,
    "ceStrike": 64400,
    "peStrike": 64200,
    "ce": 1057.05,
    "pe": 829.4,
    "inputDate": "2026-12-09"
  },
  {
    "id": "NIFTY50:2026-12-10",
    "symbol": "NIFTY50",
    "date": "2026-12-10",
    "high": 26041.85,
    "low": 25840.2,
    "close": 25963.35,
    "fundFlow": 25950,
    "ceStrike": 26e3,
    "peStrike": 25900,
    "ce": 180.25,
    "pe": 141.85,
    "inputDate": "2026-12-09"
  },
  {
    "id": "SENSEX:2026-12-10",
    "symbol": "SENSEX",
    "date": "2026-12-10",
    "high": 84925.69,
    "low": 84222.16,
    "close": 84512.45,
    "fundFlow": 84500,
    "ceStrike": 84600,
    "peStrike": 84400,
    "ce": 322.9,
    "pe": 253.5,
    "inputDate": "2026-12-09"
  },
  {
    "id": "BANKNIFTY:2026-12-11",
    "symbol": "BANKNIFTY",
    "date": "2026-12-11",
    "high": 64492.4,
    "low": 63833.45,
    "close": 63869.55,
    "fundFlow": 63900,
    "ceStrike": 64e3,
    "peStrike": 63800,
    "ce": 1066.7,
    "pe": 750,
    "inputDate": "2026-12-10"
  },
  {
    "id": "NIFTY50:2026-12-11",
    "symbol": "NIFTY50",
    "date": "2026-12-11",
    "high": 26008.25,
    "low": 25704.4,
    "close": 25719.45,
    "fundFlow": 25700,
    "ceStrike": 25750,
    "peStrike": 25650,
    "ce": 170.35,
    "pe": 106.8,
    "inputDate": "2026-12-10"
  },
  {
    "id": "SENSEX:2026-12-11",
    "symbol": "SENSEX",
    "date": "2026-12-11",
    "high": 84804.73,
    "low": 83792.71,
    "close": 83839.77,
    "fundFlow": 83800,
    "ceStrike": 83900,
    "peStrike": 83700,
    "ce": 772.7,
    "pe": 536.25,
    "inputDate": "2026-12-10"
  },
  {
    "id": "BANKNIFTY:2026-12-14",
    "symbol": "BANKNIFTY",
    "date": "2026-12-14",
    "high": 64639.85,
    "low": 63439.95,
    "close": 64552.9,
    "fundFlow": 64600,
    "ceStrike": 64700,
    "peStrike": 64500,
    "ce": 996.95,
    "pe": 810.5,
    "inputDate": "2026-12-11"
  },
  {
    "id": "NIFTY50:2026-12-14",
    "symbol": "NIFTY50",
    "date": "2026-12-14",
    "high": 25953.9,
    "low": 25549.9,
    "close": 25921.8,
    "fundFlow": 25900,
    "ceStrike": 25950,
    "peStrike": 25850,
    "ce": 140.5,
    "pe": 95,
    "inputDate": "2026-12-11"
  },
  {
    "id": "SENSEX:2026-12-14",
    "symbol": "SENSEX",
    "date": "2026-12-14",
    "high": 84708.39,
    "low": 83317.45,
    "close": 84605.19,
    "fundFlow": 84600,
    "ceStrike": 84700,
    "peStrike": 84500,
    "ce": 655.75,
    "pe": 555.8,
    "inputDate": "2026-12-11"
  },
  {
    "id": "BANKNIFTY:2026-12-15",
    "symbol": "BANKNIFTY",
    "date": "2026-12-15",
    "high": 64682.6,
    "low": 63899.45,
    "close": 64391.65,
    "fundFlow": 64400,
    "ceStrike": 64500,
    "peStrike": 64300,
    "ce": 852.3,
    "pe": 820.25,
    "inputDate": "2026-12-14"
  },
  {
    "id": "NIFTY50:2026-12-15",
    "symbol": "NIFTY50",
    "date": "2026-12-15",
    "high": 26046.4,
    "low": 25798.1,
    "close": 25931.5,
    "fundFlow": 25950,
    "ceStrike": 26e3,
    "peStrike": 25900,
    "ce": 54.95,
    "pe": 105.45,
    "inputDate": "2026-12-14"
  },
  {
    "id": "SENSEX:2026-12-15",
    "symbol": "SENSEX",
    "date": "2026-12-15",
    "high": 84980.45,
    "low": 84098.32,
    "close": 84602.55,
    "fundFlow": 84600,
    "ceStrike": 84700,
    "peStrike": 84500,
    "ce": 419.2,
    "pe": 562.2,
    "inputDate": "2026-12-14"
  },
  {
    "id": "BANKNIFTY:2026-12-16",
    "symbol": "BANKNIFTY",
    "date": "2026-12-16",
    "high": 64843.45,
    "low": 63950.05,
    "close": 64081.75,
    "fundFlow": 64100,
    "ceStrike": 64200,
    "peStrike": 64e3,
    "ce": 958.9,
    "pe": 596.05,
    "inputDate": "2026-12-15"
  },
  {
    "id": "NIFTY50:2026-12-16",
    "symbol": "NIFTY50",
    "date": "2026-12-16",
    "high": 26050.2,
    "low": 25815.25,
    "close": 25900.6,
    "fundFlow": 25900,
    "ceStrike": 25950,
    "peStrike": 25850,
    "ce": 214.6,
    "pe": 127.9,
    "inputDate": "2026-12-15"
  },
  {
    "id": "SENSEX:2026-12-16",
    "symbol": "SENSEX",
    "date": "2026-12-16",
    "high": 84984.44,
    "low": 84212.8,
    "close": 84459.91,
    "fundFlow": 84500,
    "ceStrike": 84600,
    "peStrike": 84400,
    "ce": 444.45,
    "pe": 301.55,
    "inputDate": "2026-12-15"
  },
  {
    "id": "BANKNIFTY:2026-12-17",
    "symbol": "BANKNIFTY",
    "date": "2026-12-17",
    "high": 64008.95,
    "low": 63070.8,
    "close": 63250.95,
    "fundFlow": 63300,
    "ceStrike": 63400,
    "peStrike": 63200,
    "ce": 868.2,
    "pe": 679.65,
    "inputDate": "2026-12-16"
  },
  {
    "id": "NIFTY50:2026-12-17",
    "symbol": "NIFTY50",
    "date": "2026-12-17",
    "high": 25880.4,
    "low": 25637,
    "close": 25666.7,
    "fundFlow": 25650,
    "ceStrike": 25700,
    "peStrike": 25600,
    "ce": 179.75,
    "pe": 129.8,
    "inputDate": "2026-12-16"
  },
  {
    "id": "SENSEX:2026-12-17",
    "symbol": "SENSEX",
    "date": "2026-12-17",
    "high": 84334.64,
    "low": 83449.81,
    "close": 83537.32,
    "fundFlow": 83500,
    "ceStrike": 83600,
    "peStrike": 83400,
    "ce": 287,
    "pe": 188.85,
    "inputDate": "2026-12-16"
  },
  {
    "id": "BANKNIFTY:2026-12-18",
    "symbol": "BANKNIFTY",
    "date": "2026-12-18",
    "high": 63702.7,
    "low": 62860.15,
    "close": 63579.75,
    "fundFlow": 63600,
    "ceStrike": 63700,
    "peStrike": 63500,
    "ce": 769.5,
    "pe": 599.8,
    "inputDate": "2026-12-17"
  },
  {
    "id": "NIFTY50:2026-12-18",
    "symbol": "NIFTY50",
    "date": "2026-12-18",
    "high": 25679.65,
    "low": 25455.9,
    "close": 25660.25,
    "fundFlow": 25650,
    "ceStrike": 25700,
    "peStrike": 25600,
    "ce": 137.9,
    "pe": 110.1,
    "inputDate": "2026-12-17"
  },
  {
    "id": "SENSEX:2026-12-18",
    "symbol": "SENSEX",
    "date": "2026-12-18",
    "high": 83669.79,
    "low": 82946.72,
    "close": 83586.55,
    "fundFlow": 83600,
    "ceStrike": 83700,
    "peStrike": 83500,
    "ce": 661.2,
    "pe": 540.65,
    "inputDate": "2026-12-17"
  },
  {
    "id": "BANKNIFTY:2026-12-21",
    "symbol": "BANKNIFTY",
    "date": "2026-12-21",
    "high": 64037,
    "low": 63229,
    "close": 63909.6,
    "fundFlow": 63900,
    "ceStrike": 64e3,
    "peStrike": 63800,
    "ce": 688.05,
    "pe": 500.35,
    "inputDate": "2026-12-18"
  },
  {
    "id": "NIFTY50:2026-12-21",
    "symbol": "NIFTY50",
    "date": "2026-12-21",
    "high": 25819.6,
    "low": 25543.3,
    "close": 25728.55,
    "fundFlow": 25750,
    "ceStrike": 25800,
    "peStrike": 25700,
    "ce": 114.45,
    "pe": 66.25,
    "inputDate": "2026-12-18"
  },
  {
    "id": "SENSEX:2026-12-21",
    "symbol": "SENSEX",
    "date": "2026-12-21",
    "high": 83987.3,
    "low": 83170.22,
    "close": 83654.4,
    "fundFlow": 83700,
    "ceStrike": 83800,
    "peStrike": 83600,
    "ce": 637.7,
    "pe": 378.8,
    "inputDate": "2026-12-18"
  },
  {
    "id": "BANKNIFTY:2026-12-22",
    "symbol": "BANKNIFTY",
    "date": "2026-12-22",
    "high": 63918.45,
    "low": 62876.5,
    "close": 62906.95,
    "fundFlow": 62900,
    "ceStrike": 63e3,
    "peStrike": 62800,
    "ce": 605.35,
    "pe": 472.15,
    "inputDate": "2026-12-21"
  },
  {
    "id": "NIFTY50:2026-12-22",
    "symbol": "NIFTY50",
    "date": "2026-12-22",
    "high": 25761.15,
    "low": 25532.85,
    "close": 25562.55,
    "fundFlow": 25550,
    "ceStrike": 25600,
    "peStrike": 25500,
    "ce": 65.7,
    "pe": 43.95,
    "inputDate": "2026-12-21"
  },
  {
    "id": "SENSEX:2026-12-22",
    "symbol": "SENSEX",
    "date": "2026-12-22",
    "high": 83802.17,
    "low": 83109.14,
    "close": 83277.82,
    "fundFlow": 83300,
    "ceStrike": 83400,
    "peStrike": 83200,
    "ce": 386.85,
    "pe": 398.9,
    "inputDate": "2026-12-21"
  },
  {
    "id": "BANKNIFTY:2026-12-23",
    "symbol": "BANKNIFTY",
    "date": "2026-12-23",
    "high": 63053.55,
    "low": 61822.9,
    "close": 62739,
    "fundFlow": 62700,
    "ceStrike": 62800,
    "peStrike": 62600,
    "ce": 544.25,
    "pe": 385.35,
    "inputDate": "2026-12-22"
  },
  {
    "id": "NIFTY50:2026-12-23",
    "symbol": "NIFTY50",
    "date": "2026-12-23",
    "high": 25609.55,
    "low": 25247.85,
    "close": 25465.2,
    "fundFlow": 25450,
    "ceStrike": 25500,
    "peStrike": 25400,
    "ce": 148.9,
    "pe": 108.95,
    "inputDate": "2026-12-22"
  },
  {
    "id": "SENSEX:2026-12-23",
    "symbol": "SENSEX",
    "date": "2026-12-23",
    "high": 83375.72,
    "low": 82152.71,
    "close": 82831.56,
    "fundFlow": 82800,
    "ceStrike": 82900,
    "peStrike": 82700,
    "ce": 351,
    "pe": 246.95,
    "inputDate": "2026-12-22"
  },
  {
    "id": "BANKNIFTY:2026-12-24",
    "symbol": "BANKNIFTY",
    "date": "2026-12-24",
    "high": 63028,
    "low": 62251.2,
    "close": 62990.5,
    "fundFlow": 63e3,
    "ceStrike": 63100,
    "peStrike": 62900,
    "ce": 349.65,
    "pe": 396.35,
    "inputDate": "2026-12-23"
  },
  {
    "id": "NIFTY50:2026-12-24",
    "symbol": "NIFTY50",
    "date": "2026-12-24",
    "inputDate": "2026-12-23",
    "high": 25526,
    "low": 25312,
    "close": 25526,
    "fundFlow": 25500,
    "ceStrike": 25600,
    "peStrike": 25400,
    "ce": 87,
    "pe": 89
  },
  {
    "id": "SENSEX:2026-12-24",
    "symbol": "SENSEX",
    "date": "2026-12-24",
    "high": 83070.55,
    "low": 82347.31,
    "close": 82965.33,
    "fundFlow": 83e3,
    "ceStrike": 83100,
    "peStrike": 82900,
    "ce": 179.45,
    "pe": 208.55,
    "inputDate": "2026-12-23"
  },
  {
    "id": "BANKNIFTY:2026-12-28",
    "symbol": "BANKNIFTY",
    "date": "2026-12-28",
    "inputDate": "2026-12-24",
    "high": 63235.45,
    "low": 62666,
    "close": 62977.1,
    "fundFlow": 63e3,
    "ceStrike": 63100,
    "peStrike": 62900,
    "ce": 280.05,
    "pe": 290.25
  },
  {
    "id": "NIFTY50:2026-12-28",
    "symbol": "NIFTY50",
    "date": "2026-12-28",
    "inputDate": "2026-12-24",
    "high": 25496.25,
    "low": 25253,
    "close": 25280.4,
    "fundFlow": 25300,
    "ceStrike": 25400,
    "peStrike": 25200,
    "ce": 56.4,
    "pe": 72.55
  },
  {
    "id": "SENSEX:2026-12-28",
    "symbol": "SENSEX",
    "date": "2026-12-28",
    "inputDate": "2026-12-24",
    "high": 82998.66,
    "low": 82102.55,
    "close": 82179.2,
    "fundFlow": 82200,
    "ceStrike": 82300,
    "peStrike": 82100,
    "ce": 465,
    "pe": 483.05
  },
  {
    "id": "BANKNIFTY:2026-12-29",
    "symbol": "BANKNIFTY",
    "date": "2026-12-29",
    "inputDate": "2026-12-28",
    "high": 63404.55,
    "low": 62438.3,
    "close": 63391.75,
    "fundFlow": 63400,
    "ceStrike": 63500,
    "peStrike": 63300,
    "ce": 146.7,
    "pe": 214.25
  },
  {
    "id": "NIFTY50:2026-12-29",
    "symbol": "NIFTY50",
    "date": "2026-12-29",
    "inputDate": "2026-12-28",
    "high": 25390.65,
    "low": 25163.55,
    "close": 25390.65,
    "fundFlow": 25400,
    "ceStrike": 25500,
    "peStrike": 25300,
    "ce": 22.8,
    "pe": 43
  },
  {
    "id": "SENSEX:2026-12-29",
    "symbol": "SENSEX",
    "date": "2026-12-29",
    "inputDate": "2026-12-28",
    "high": 82570.64,
    "low": 81864.4,
    "close": 82519.08,
    "fundFlow": 82500,
    "ceStrike": 82600,
    "peStrike": 82400,
    "ce": 399.55,
    "pe": 323.5
  }
];
var DEFAULT_SNIPPER_FORMULA = "snipper_2611";
var SNIPPER_FORMULAS = {
  snipper_2611: {
    id: "snipper_2611",
    label: "SNIPPER 26.11% (Fundflow \xB1 SNIPPER)",
    shortLabel: "SNIPPER 26.11%",
    formulaText: "H1 = FF + SNIPPER \xB7 L1 = FF \u2212 SNIPPER \xB7 26.11 value = SNIPPER\xD726.11\xF7100 \xB7 H2/L2 = FF \xB1 26.11 value",
    centerLabel: "FF"
  },
  classic_pivot: {
    id: "classic_pivot",
    label: "Classic Pivot (R1/R2 \xB7 S1/S2)",
    shortLabel: "Classic Pivot",
    formulaText: "P = (H+L+C)/3 \xB7 H2 = 2P\u2212L \xB7 H1 = P+(H\u2212L) \xB7 L2 = 2P\u2212H \xB7 L1 = P\u2212(H\u2212L)",
    centerLabel: "Pivot"
  },
  hybrid_2611: {
    id: "hybrid_2611",
    label: "Hybrid 26.11% (Range + SNIPPER)",
    shortLabel: "Hybrid 26.11%",
    formulaText: "Outer = (Range+SNIPPER)\xD726.11% \xB7 Inner H2/L2 = Outer\xF72 around Fundflow",
    centerLabel: "FF"
  },
  original_2611: {
    id: "original_2611",
    label: "Original 26.11% Sheet",
    shortLabel: "Original 26.11%",
    formulaText: "H2/L2 = FF \xB1 (SNIPPER\xD726.11%) \xB7 H1/L1 = FF \xB1 (SNIPPER + Range\xD713.055%)",
    centerLabel: "FF"
  }
};
function isSnipperFormulaId(value) {
  return value === "snipper_2611" || value === "classic_pivot" || value === "hybrid_2611" || value === "original_2611";
}
function deriveSnipperRecord(r, factor = SNIPPER_FACTOR, formula = DEFAULT_SNIPPER_FORMULA) {
  const diff = r.high - r.low;
  const sniper = snipperValueFromPremiums(r.ce, r.pe);
  const rangeFactor = diff * factor / 100;
  let sniperFactor = sniper * factor / 100;
  let outerFactor = sniper;
  let center = r.fundFlow;
  let high1 = r.fundFlow + outerFactor;
  let low1 = r.fundFlow - outerFactor;
  let high2 = r.fundFlow + sniperFactor;
  let low2 = r.fundFlow - sniperFactor;
  if (formula === "classic_pivot") {
    center = (r.high + r.low + r.close) / 3;
    high2 = 2 * center - r.low;
    high1 = center + diff;
    low2 = 2 * center - r.high;
    low1 = center - diff;
    outerFactor = diff;
  } else if (formula === "hybrid_2611") {
    center = r.fundFlow;
    outerFactor = (diff + sniper) * factor / 100;
    sniperFactor = outerFactor * 0.5;
    high2 = center + sniperFactor;
    low2 = center - sniperFactor;
    high1 = center + outerFactor;
    low1 = center - outerFactor;
  } else if (formula === "original_2611") {
    outerFactor = sniper + rangeFactor / 2;
    high1 = center + outerFactor;
    low1 = center - outerFactor;
  } else {
    high1 = center + sniper;
    low1 = center - sniper;
    high2 = center + sniperFactor;
    low2 = center - sniperFactor;
  }
  const belowCE = r.ce < sniper;
  const belowPE = r.pe < sniper;
  const potential = belowCE !== belowPE ? belowCE ? "PE" : "CE" : null;
  const premiumImbalance = r.ce + r.pe > 0 ? Math.abs(r.ce - r.pe) / (r.ce + r.pe) : 0;
  const premiumEdge = Math.abs(r.ce - r.pe);
  const centerLabel = SNIPPER_FORMULAS[formula].centerLabel;
  return {
    diff,
    sniper,
    rangeFactor,
    sniperFactor,
    outerFactor,
    premiumImbalance,
    premiumEdge,
    center,
    centerLabel,
    formula,
    high1,
    low1,
    high2,
    low2,
    potential,
    belowCE,
    belowPE
  };
}

// src/engine/hlcReplay.ts
function summarize(setup, trades, sessions) {
  const resolved = trades.filter((trade) => trade.outcome !== "ambiguous");
  const netPoints = resolved.reduce((sum, trade) => sum + trade.points, 0);
  return {
    setup,
    trades,
    sessions,
    wins: resolved.filter((trade) => trade.points > 0).length,
    losses: resolved.filter((trade) => trade.points < 0).length,
    ambiguous: trades.length - resolved.length,
    netPoints: Number(netPoints.toFixed(2))
  };
}
function simulateTrade(trade, bars, entryIndex, direction) {
  let t1Reached = false;
  let activeStop = trade.stop;
  let outcome = "session close";
  let exit = bars[bars.length - 1]?.close ?? trade.entry;
  let points = (exit - trade.entry) * direction;
  for (let index = entryIndex + 1; index < bars.length; index++) {
    const bar = bars[index];
    const stopHit = direction === 1 ? bar.low <= activeStop : bar.high >= activeStop;
    const target1Hit = direction === 1 ? bar.high >= trade.target1 : bar.low <= trade.target1;
    const target2Hit = direction === 1 ? bar.high >= trade.target2 : bar.low <= trade.target2;
    if (stopHit && (!t1Reached && target1Hit || target2Hit)) {
      return { ...trade, exit: activeStop, points: 0, outcome: "ambiguous" };
    }
    if (stopHit) {
      exit = activeStop;
      if (t1Reached) {
        points = (trade.target1 - trade.entry) * direction / 2;
        outcome = "T1 + BE";
      } else {
        points = (exit - trade.entry) * direction;
        outcome = "stop";
      }
      return { ...trade, exit, points: Number(points.toFixed(2)), outcome };
    }
    if (target2Hit) {
      points = ((trade.target1 - trade.entry) * direction + (trade.target2 - trade.entry) * direction) / 2;
      return { ...trade, exit: trade.target2, points: Number(points.toFixed(2)), outcome: "T2" };
    }
    if (target1Hit && !t1Reached) {
      t1Reached = true;
      activeStop = trade.entry;
    }
  }
  if (t1Reached) points = ((trade.target1 - trade.entry) * direction + points) / 2;
  return { ...trade, exit, points: Number(points.toFixed(2)), outcome };
}
function findTargets(entry, direction, levels) {
  const beyond = [...new Set(levels.filter((level) => direction === 1 ? level > entry : level < entry))].sort((a, b) => direction === 1 ? a - b : b - a);
  return beyond.length >= 2 ? [beyond[0], beyond[1]] : null;
}
function closedHlcBars(candles, now2 = Date.now() / 1e3) {
  const unique = /* @__PURE__ */ new Map();
  for (const bar of candles) {
    const start = getIstMinutesFromOpen(bar.time);
    if (bar.time + 900 > now2 || bar.time % 60 || start < 0 || start >= 375 || start % 15) continue;
    if (![bar.open, bar.high, bar.low, bar.close].every((v) => Number.isFinite(v) && v > 0) || bar.low > Math.min(bar.open, bar.close) || bar.high < Math.max(bar.open, bar.close)) continue;
    unique.set(bar.time, bar);
  }
  return [...unique.values()].sort((a, b) => a.time - b.time);
}
function detectHlcSignals(record, bars) {
  const signals = [];
  const levels = deriveSnipperRecord(record);
  if (levels.potential) {
    const direction = levels.potential === "CE" ? 1 : -1;
    const target1 = direction === 1 ? levels.high2 : levels.low2;
    const target2 = direction === 1 ? levels.high1 : levels.low1;
    const stop = direction === 1 ? levels.low2 : levels.high2;
    for (let i = 1; i < bars.length && getIstMinutesFromOpen(bars[i].time) < 360; i++) {
      const previous = bars[i - 1];
      const current = bars[i];
      const crossed = direction === 1 ? previous.close <= record.fundFlow && current.close > record.fundFlow : previous.close >= record.fundFlow && current.close < record.fundFlow;
      if (!crossed) continue;
      const entry = current.close;
      const hasRoom = direction === 1 ? entry < target1 : entry > target1;
      if (hasRoom) {
        signals.push({
          id: `flow-${record.date}`,
          date: record.date,
          setup: "fundflow-break",
          side: levels.potential,
          entry,
          stop,
          target1,
          target2,
          trigger: `15m close ${direction === 1 ? "above" : "below"} fundflow ${record.fundFlow}`,
          entryTime: current.time + 900
        });
      }
      break;
    }
  }
  for (let i = 0; i + 1 < bars.length && getIstMinutesFromOpen(bars[i + 1].time) < 360; i++) {
    const rejection = bars[i];
    const confirmation = bars[i + 1];
    let direction = null;
    let trigger = "";
    let stop = 0;
    if (rejection.high > record.high && rejection.close < record.high && confirmation.close < rejection.low) {
      direction = -1;
      trigger = `PDH ${record.high} rejected; next close broke rejection low`;
      stop = rejection.high;
    } else if (rejection.low < record.low && rejection.close > record.low && confirmation.close > rejection.high) {
      direction = 1;
      trigger = `PDL ${record.low} rejected; next close broke rejection high`;
      stop = rejection.low;
    }
    if (direction === null) continue;
    const entry = confirmation.close;
    const targets = findTargets(entry, direction, [record.fundFlow, levels.high2, levels.high1, levels.low2, levels.low1, direction === 1 ? record.high : record.low]);
    if (targets && (direction === 1 ? stop < entry : stop > entry)) {
      signals.push({
        id: `reject-${record.date}`,
        date: record.date,
        setup: "prior-level-rejection",
        side: direction === 1 ? "CE" : "PE",
        entry,
        stop,
        target1: targets[0],
        target2: targets[1],
        trigger,
        entryTime: confirmation.time + 900
      });
    }
    break;
  }
  return signals;
}
function replayHlcSetups(symbol, records, candles, source, sourceNote) {
  const byDate = /* @__PURE__ */ new Map();
  for (const candle of closedHlcBars(candles)) {
    const key2 = getIstDateKey(candle.time);
    const day = byDate.get(key2) ?? [];
    day.push(candle);
    byDate.set(key2, day);
  }
  const flowTrades = [];
  const rejectionTrades = [];
  let matchedSessions = 0;
  const orderedRecords = records.filter((record) => record.symbol === symbol).sort((a, b) => a.date.localeCompare(b.date));
  for (const record of orderedRecords) {
    const bars = byDate.get(record.date);
    if (!bars || bars.length !== 25) continue;
    matchedSessions++;
    for (const signal of detectHlcSignals(record, bars)) {
      const index = bars.findIndex((bar) => bar.time + 900 === signal.entryTime);
      const trade = simulateTrade(signal, bars, index, signal.side === "CE" ? 1 : -1);
      (signal.setup === "fundflow-break" ? flowTrades : rejectionTrades).push(trade);
    }
  }
  const dates = [...byDate.keys()].sort();
  return {
    symbol,
    source,
    sourceNote,
    candleCount: [...byDate.values()].reduce((total, bars) => total + bars.length, 0),
    matchedSessions,
    firstDate: dates[0] ?? "",
    lastDate: dates.at(-1) ?? "",
    setups: [
      summarize("fundflow-break", flowTrades, matchedSessions),
      summarize("prior-level-rejection", rejectionTrades, matchedSessions)
    ]
  };
}

// hlcTrading.ts
var Blocked = class extends Error {
};
async function read(token, route) {
  const response = await fetch("https://api.upstox.com/" + route, {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    signal: AbortSignal.timeout(6500)
  });
  if (response.status === 401) throw new Blocked("Session expired. Reconnect Upstox.");
  const result = await response.json();
  if (!response.ok || result.status !== "success" || !result.data) {
    throw new Blocked("Upstox could not verify " + route.split("?")[0] + ". Refresh or reconnect.");
  }
  return result.data;
}
var key = encodeURIComponent;
var nowSeconds = () => Date.now() / 1e3;
var validPrice = (price) => Number.isFinite(price) && price > 0;
function session() {
  const now2 = nowSeconds();
  const today = getIstDateKey(now2);
  const minutes = getIstMinutesFromOpen(now2);
  const date = isSnipperTradingDate(today) && minutes < 375 ? today : nextSnipperTradingDate(today);
  let prior = date;
  do {
    prior = new Date(Date.parse(prior) - 864e5).toISOString().slice(0, 10);
  } while (!isSnipperTradingDate(prior));
  return { date, prior, minutes, open: date === today && minutes >= 0 && minutes < 375 };
}
async function priorCandle(token, instrument, date) {
  const data = await read(token, `v3/historical-candle/${key(instrument)}/days/1/${date}/${date}`);
  const row = data.candles.find((r) => getIstDateKey(Date.parse(r[0]) / 1e3) === date);
  if (!row || !validPrice(row[4]) || !validPrice(row[3]) || !(row[2] >= row[4] && row[4] >= row[3])) {
    throw new Blocked(`Waiting for verified Upstox closes from ${date}.`);
  }
  return { high: row[2], low: row[3], close: row[4] };
}
async function loadHlcPlan(token, index, date, prior, selectedStrike) {
  const { id: symbol, upstoxInstrumentKey: underlying } = index;
  const [hlc, contracts] = await Promise.all([
    priorCandle(token, underlying, prior),
    read(token, "v2/option/contract?instrument_key=" + key(underlying))
  ]);
  const step = symbol === "NIFTY50" ? 50 : 100;
  const strike = selectedStrike ?? Math.round(hlc.close / step) * step;
  const segment = symbol === "SENSEX" ? "BSE_FO|" : "NSE_FO|";
  const eligible2 = contracts.filter((c) => c.underlying_key === underlying && c.instrument_key.startsWith(segment) && /^\d{4}-\d\d-\d\d$/.test(c.expiry) && c.expiry >= date);
  const expiry = eligible2.map((c) => c.expiry).sort()[0];
  const pair = eligible2.filter((c) => c.expiry === expiry && c.strike_price === strike);
  const CE = pair.find((c) => c.instrument_type === "CE");
  const PE = pair.find((c) => c.instrument_type === "PE");
  if (!CE || !PE || CE.instrument_key === PE.instrument_key || !Number.isInteger(CE.lot_size) || CE.lot_size < 1 || CE.lot_size > 1e4 || CE.lot_size !== PE.lot_size) {
    throw new Blocked("No matching Upstox call and put at the fundflow strike for the nearest expiry.");
  }
  const [call, put] = await Promise.all([CE, PE].map((c) => priorCandle(token, c.instrument_key, prior)));
  return {
    CE,
    PE,
    expiry,
    lotSize: CE.lot_size,
    record: {
      ...hlc,
      symbol,
      id: symbol + ":" + date,
      date,
      inputDate: prior,
      fundFlow: strike,
      ceStrike: strike,
      peStrike: strike,
      ce: call.close,
      pe: put.close
    }
  };
}
async function todayBars(token, index, date) {
  const data = await read(token, `v3/historical-candle/intraday/${key(index.upstoxInstrumentKey)}/minutes/15`);
  const candles = data.candles.map(([stamp, open, high, low, close, volume]) => ({
    time: Date.parse(stamp) / 1e3,
    open,
    high,
    low,
    close,
    volume
  })).filter((bar) => getIstDateKey(bar.time) === date);
  const bars = closedHlcBars(candles);
  if (bars.length !== Math.floor(getIstMinutesFromOpen(nowSeconds()) / 15) || bars.some((bar, i) => getIstMinutesFromOpen(bar.time) !== i * 15)) {
    throw new Blocked("Waiting for all completed 15-minute candles from Upstox.");
  }
  const start = bars.at(-1).time + 900;
  let forming = candles.find((bar) => bar.time === start);
  if (!forming && nowSeconds() - start >= 60 && nowSeconds() - start < 120) {
    const minute = await read(token, `v3/historical-candle/intraday/${key(index.upstoxInstrumentKey)}/minutes/1`);
    const rows = minute.candles.filter((row) => Date.parse(row[0]) / 1e3 >= start);
    if (rows.some((row) => Date.parse(row[0]) / 1e3 === start)) {
      forming = { high: Math.max(...rows.map((row) => row[2])), low: Math.min(...rows.map((row) => row[3])) };
    }
  }
  return { bars, forming };
}
var orderBook = (token) => read(token, "v2/order/retrieve-all");
function freshQuote(quotes, id) {
  const quote = Object.values(quotes).find((q) => q.instrument_token === id);
  const age = Date.now() - Date.parse(quote?.timestamp ?? "");
  if (!quote || !validPrice(quote.last_price) || !(age >= -2e3 && age <= 15e3)) {
    throw new Blocked("Waiting for fresh spot and option quotes.");
  }
  return quote;
}
async function entryQuote(token, index, contract, signal, tag) {
  const underlying = index.upstoxInstrumentKey;
  const instrument = contract.instrument_key;
  const [orders, positions, funds, quotes] = await Promise.all([
    orderBook(token),
    read(token, "v2/portfolio/short-term-positions"),
    read(token, "v2/user/get-funds-and-margin?segment=SEC"),
    read(token, "v2/market-quote/quotes?instrument_key=" + key(underlying + "," + instrument))
  ]);
  if (orders.some((o) => o.tag === tag || o.instrument_token === instrument && !["complete", "cancelled", "rejected"].includes(o.status.toLowerCase())) || positions.some((p) => p.instrument_token === instrument && p.quantity !== 0)) {
    throw new Blocked("An order or position already exists. Check Upstox Orders and Positions.");
  }
  const spot = freshQuote(quotes, underlying).last_price;
  const limit = freshQuote(quotes, instrument).depth?.sell?.[0]?.price ?? 0;
  const tick = contract.tick_size;
  if (!validPrice(limit) || !validPrice(tick) || Math.abs(limit * 100 / tick - Math.round(limit * 100 / tick)) > 1e-6) {
    throw new Blocked("No valid ask price for this contract.");
  }
  const direction = signal.side === "CE" ? 1 : -1;
  if ((spot - signal.stop) * direction <= 0 || (signal.target1 - spot) * direction <= 0 || (spot - signal.entry) * direction < 0) {
    throw new Blocked("Spot moved back through confirmation or reached T1. Skip this entry.");
  }
  const total = Number((limit * contract.lot_size).toFixed(2));
  if (!Number.isFinite(funds.equity?.available_margin) || funds.equity.available_margin < total) {
    throw new Blocked("Available margin does not cover one lot.");
  }
  return { limit, total, spot };
}
function mountHlcTrading(app2, indices, directory, autoActive) {
  const reviews = /* @__PURE__ */ new Map();
  const plans = /* @__PURE__ */ new Map();
  const accessToken2 = () => process.env.UPSTOX_ACCESS_TOKEN?.trim();
  const lockPath = (tag) => path.join(directory, tag + ".json");
  async function scan(token, index) {
    const { date, prior, open, minutes } = session();
    const exchange = index.id === "SENSEX" ? "BSE" : "NSE";
    const cached = plans.get(index.id);
    const [profile, ips, market2, plan] = await Promise.all([
      read(token, "v2/user/profile"),
      read(token, "v2/user/ip"),
      read(token, "v2/market/status/" + exchange),
      cached?.token === token && cached.plan.record.date === date ? cached.plan : loadHlcPlan(token, index, date, prior)
    ]);
    if (!profile.is_active || !profile.user_id || !profile.products.includes("I") || !profile.exchanges.includes(exchange === "NSE" ? "NFO" : "BFO")) {
      throw new Blocked("Check intraday derivatives access on this Upstox account.");
    }
    plans.set(index.id, { token, plan });
    const tag = "hlc" + index.id + date.replaceAll("-", "");
    const watch = {
      account: "\u2022\u2022\u2022" + profile.user_id.slice(-3),
      registeredIp: Boolean(ips.primary_ip),
      market: market2.status,
      plan: { record: plan.record, expiry: plan.expiry, lotSize: plan.lotSize },
      signals: [],
      checkedAt: Date.now(),
      message: ""
    };
    if (open && market2.status === "NORMAL_OPEN") {
      const keys2 = [index.upstoxInstrumentKey, plan.CE.instrument_key, plan.PE.instrument_key];
      try {
        const quotes = await read(token, "v2/market-quote/quotes?instrument_key=" + key(keys2.join(",")));
        const [spot, ce, pe] = keys2.map((id) => freshQuote(quotes, id).last_price);
        watch.quotes = { spot, ce, pe };
      } catch {
      }
    }
    if (autoActive(index.id)) {
      watch.message = "Automatic premium entries are armed. Manual setup orders are paused.";
    } else if (existsSync(lockPath(tag)) && JSON.parse(readFileSync(lockPath(tag), "utf8")).mode === "pair") {
      watch.message = "See the automatic entry panel for today\u2019s order status.";
    } else if (existsSync(lockPath(tag))) {
      const attempt = JSON.parse(readFileSync(lockPath(tag), "utf8"));
      const order = (await orderBook(token)).find((o) => o.tag === tag);
      watch.submitted = {
        ...attempt,
        id: order?.order_id,
        status: order?.status ?? "Unverified",
        filled: order?.filled_quantity,
        average: order?.average_price
      };
      watch.message = "Entry attempted today. Check fills and manage exits in Upstox.";
    } else if (!open || market2.status !== "NORMAL_OPEN") {
      watch.message = "Market closed. Watching resumes during the regular session.";
    } else if (!watch.quotes) {
      watch.message = "Waiting for current Upstox quotes at the fundflow strike.";
    } else if (!watch.registeredIp) {
      watch.message = "Register a static IP in Upstox My Apps for API orders.";
    } else if (minutes >= 345) {
      watch.message = "New intraday entries stop at 15:00 IST.";
    } else if (minutes < 30) {
      watch.message = "Waiting for two complete candles. First check at 09:45 IST.";
    } else {
      const { bars, forming } = await todayBars(token, index, date);
      watch.lastClose = bars.at(-1).close;
      const spot = watch.quotes.spot;
      watch.signals = detectHlcSignals(plan.record, bars).filter((signal) => {
        if (signal.entryTime !== bars.at(-1).time + 900 || nowSeconds() - signal.entryTime >= 120) return false;
        return forming && validPrice(forming.low) && forming.high >= forming.low && (signal.side === "CE" ? spot >= signal.entry && spot < signal.target1 && forming.high < signal.target1 && forming.low > signal.stop : spot <= signal.entry && spot > signal.target1 && forming.low > signal.target1 && forming.high < signal.stop);
      });
      watch.message = watch.signals.length ? "Confirmation valid for two minutes from candle close." : "Waiting for a fresh fundflow break or a confirmed rejection.";
    }
    return { watch, plan, tag };
  }
  async function handle(req, res, action) {
    res.set("Cache-Control", "no-store");
    const token = accessToken2();
    if (!token) return res.status(401).json({ error: "Connect Upstox to watch live setups." });
    for (const [id, review] of reviews) if (review.ticket.expires <= Date.now()) reviews.delete(id);
    const prior = action === "confirm" ? reviews.get(req.body?.id) : void 0;
    if (action === "confirm") {
      if (!prior || req.body?.confirmed !== true || prior.token !== token) {
        throw new Blocked("Review expired or already used. Check Upstox Orders before continuing.");
      }
      reviews.delete(prior.ticket.id);
    }
    const symbol = prior?.symbol ?? (action === "watch" ? req.query.symbol : req.body?.symbol);
    if (typeof symbol !== "string" || !["NIFTY50", "BANKNIFTY", "SENSEX"].includes(symbol)) {
      throw new Blocked("Choose a supported index.");
    }
    const index = indices[symbol];
    const { watch, plan, tag } = await scan(token, index);
    if (action === "watch") return res.json(watch);
    const signal = watch.signals.find((s) => s.id === (prior?.ticket.signal.id ?? req.body?.signalId));
    if (!signal) throw new Blocked("No matching active setup. " + watch.message);
    const contract = plan[signal.side];
    const quote = await entryQuote(token, index, contract, signal, tag);
    const current = session();
    if (autoActive(index.id) || accessToken2() !== token || !current.open || current.date !== signal.date || current.minutes >= 345 || nowSeconds() >= signal.entryTime + 120) throw new Blocked("Signal or session expired.");
    if (!prior) {
      const ticket2 = {
        ...quote,
        account: watch.account,
        id: randomUUID(),
        signal,
        contract: contract.trading_symbol,
        expiry: contract.expiry,
        quantity: contract.lot_size,
        expires: Math.min(Date.now() + 3e4, (signal.entryTime + 120) * 1e3)
      };
      reviews.set(ticket2.id, { ticket: ticket2, symbol: index.id, key: contract.instrument_key, token, tag });
      return res.json(ticket2);
    }
    const { ticket } = prior;
    if (prior.tag !== tag || contract.instrument_key !== prior.key || contract.lot_size !== ticket.quantity || ticket.account !== watch.account || JSON.stringify(ticket.signal) !== JSON.stringify(signal) || quote.limit > ticket.limit || Date.now() >= ticket.expires) {
      throw new Blocked("The setup, quote or review changed. Review the latest price again.");
    }
    const cap = req.body?.maxPremium;
    if (!Number.isFinite(cap) || cap < ticket.total || req.body?.manualExit !== true) {
      throw new Blocked("Confirm manual exits and enter a premium budget covering one lot.");
    }
    mkdirSync(directory, { recursive: true, mode: 448 });
    try {
      writeFileSync(lockPath(tag), JSON.stringify({ signal, limit: ticket.limit }), { flag: "wx", mode: 384 });
    } catch {
      throw new Blocked("Cannot reserve this entry. Check Upstox Orders for an earlier submission.");
    }
    try {
      const algo = process.env.UPSTOX_ALGO_NAME?.trim();
      assertLiveTradingDisabled();
      const response = await fetch("https://api-hft.upstox.com/v3/order/place", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8e3),
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          Accept: "application/json",
          ...algo ? { "X-Algo-Name": algo } : {}
        },
        body: JSON.stringify({
          instrument_token: prior.key,
          quantity: ticket.quantity,
          price: ticket.limit,
          tag,
          order_type: "LIMIT",
          product: "I",
          validity: "IOC",
          transaction_type: "BUY",
          trigger_price: 0,
          disclosed_quantity: 0,
          is_amo: false,
          slice: false
        })
      });
      const result = await response.json();
      const orderId = result.data?.order_ids?.[0];
      if (response.ok && result.status === "success" && orderId) return res.json({ orderId });
      if (response.status >= 400 && response.status < 500 && result.errors?.[0]?.message) {
        return res.status(409).json({ error: result.errors[0].message + " Entry locked for today." });
      }
    } catch {
    }
    return res.status(502).json({ error: "Order status unknown. Check Upstox Orders and Positions. Do not resubmit." });
  }
  for (const action of ["watch", "review", "confirm"]) {
    const route = "/api/snipper/" + action;
    const handler2 = (req, res) => {
      void handle(req, res, action).catch((error) => {
        res.status(error instanceof Blocked ? 409 : 502).json({
          error: error instanceof Blocked ? error.message : "Cannot verify Upstox data. Check your connection and Orders."
        });
      });
    };
    if (action === "watch") app2.get(route, handler2);
    else app2.post(route, handler2);
  }
}

// src/engine/premiumPair.ts
function pairSignal(prev, bar, plan) {
  if (bar.time - prev.time !== 300 || getIstMinutesFromOpen(bar.time) >= 340) return;
  for (const side of ["CE", "PE"]) {
    const weak = side === "CE" ? "PE" : "CE";
    const strong = bar[side];
    const spotBreak = side === "CE" ? bar.spot.close > Math.max(prev.spot.high, plan.strike) : bar.spot.close < Math.min(prev.spot.low, plan.strike);
    if (prev[weak].close < plan[weak] || bar[weak].close >= plan[weak] || strong.close <= Math.max(prev[side].high, plan[side]) || !spotBreak) continue;
    const stop = Number((strong.low - plan.tick).toFixed(2));
    if (stop <= 0 || stop >= strong.close) continue;
    return {
      side,
      time: bar.time + 300,
      entry: strong.close,
      stop,
      target: Number((strong.close + 2 * (strong.close - stop)).toFixed(2)),
      weak: bar[weak].close,
      priorHigh: prev[side].high,
      spot: bar.spot.close
    };
  }
}
function firstPairSignal(bars, plan) {
  for (let i = 1; i < bars.length; i++) {
    const signal = pairSignal(bars[i - 1], bars[i], plan);
    if (signal) return signal;
  }
}

// pairTrading.ts
var positive = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
var access = () => process.env.UPSTOX_ACCESS_TOKEN?.trim();
var now = () => Date.now() / 1e3;
var keys = ["CE", "PE", "spot"];
function barsFor(series, date, until) {
  const maps = keys.map((leg) => {
    const map = /* @__PURE__ */ new Map();
    for (const [stamp, open, high, low, close] of series[leg]) {
      const time = Date.parse(stamp) / 1e3;
      const minute = getIstMinutesFromOpen(time);
      if (getIstDateKey(time) !== date || time % 60 || minute < 0 || minute >= 375 || minute % 5 || time + 300 > until) continue;
      if (![open, high, low, close].every(positive) || low > Math.min(open, close) || high < Math.max(open, close) || map.has(time)) throw new Blocked("Invalid or duplicate candles.");
      map.set(time, { open, high, low, close });
    }
    return map;
  });
  const bars = [];
  for (const [time, spot] of maps[2]) {
    const CE = maps[0].get(time), PE = maps[1].get(time);
    if (CE && PE) bars.push({ time, spot, CE, PE });
  }
  return bars.sort((a, b) => a.time - b.time);
}
function makePlan(contracts, settings) {
  const { record, expiry, lotSize, CE, PE } = contracts;
  const midpoint = (record.ce + record.pe) / 2;
  if (!positive(CE.tick_size) || CE.tick_size !== PE.tick_size) throw new Blocked("Tick size unavailable.");
  return {
    symbol: record.symbol,
    date: record.date,
    expiry,
    lot: lotSize,
    strike: record.fundFlow,
    tick: CE.tick_size / 100,
    CE: settings.CE ?? midpoint,
    PE: settings.PE ?? midpoint
  };
}
async function loadBars(token, index, contracts) {
  const [CE, PE, spot] = await Promise.all([
    contracts.CE.instrument_key,
    contracts.PE.instrument_key,
    index.upstoxInstrumentKey
  ].map(async (id) => (await read(
    token,
    "v3/historical-candle/intraday/" + encodeURIComponent(id) + "/minutes/5"
  )).candles));
  const cutoff = now();
  const bars = barsFor({ CE, PE, spot }, contracts.record.date, cutoff);
  const expected = Math.floor(getIstMinutesFromOpen(cutoff) / 5);
  if (bars.length !== expected || bars.some((bar, i) => getIstMinutesFromOpen(bar.time) !== i * 5)) {
    throw new Blocked("Waiting for synchronized 5-minute CE, PE and spot candles.");
  }
  return bars;
}
async function market(token, index) {
  const exchange = index.id === "SENSEX" ? "BSE" : "NSE";
  const [profile, status] = await Promise.all([
    read(token, "v2/user/profile"),
    read(token, "v2/market/status/" + exchange)
  ]);
  if (!profile.is_active || !profile.user_id) throw new Blocked("Reconnect Upstox.");
  return { profile, open: session().open && status.status === "NORMAL_OPEN" && session().minutes < 345 };
}
async function eligible(run, signal) {
  const { token, contracts, plan, index } = run;
  const side = signal.side;
  const weak = side === "CE" ? "PE" : "CE";
  const contract = contracts[side];
  const instruments = [contract.instrument_key, contracts[weak].instrument_key, index.upstoxInstrumentKey];
  const [orders, gtts, positions, funds, quotes, intraday] = await Promise.all([
    orderBook(token),
    read(token, "v3/order/gtt"),
    read(token, "v2/portfolio/short-term-positions"),
    read(token, "v2/user/get-funds-and-margin?segment=SEC"),
    read(token, "v2/market-quote/quotes?instrument_key=" + encodeURIComponent(instruments.join(","))),
    read(token, "v3/historical-candle/intraday/" + encodeURIComponent(contract.instrument_key) + "/minutes/1")
  ]);
  const recent = intraday.candles.filter((row) => Date.parse(row[0]) / 1e3 >= signal.time);
  if (recent.some((row) => row[2] >= signal.target || row[3] <= signal.stop)) {
    run.since = signal.time;
    throw new Blocked("Skipped because stop or target already traded.");
  }
  const pair = instruments.slice(0, 2);
  if (orders.some((o) => pair.includes(o.instrument_token) && !["cancelled", "rejected", "complete"].includes(o.status.toLowerCase())) || positions.some((p) => pair.includes(p.instrument_token) && p.quantity !== 0) || gtts.some((g) => pair.includes(g.instrument_token))) throw new Blocked("An existing order or position conflicts with this pair.");
  const [buy, opposite, spot] = instruments.map((id) => freshQuote(quotes, id));
  const limit = buy.depth?.sell?.[0]?.price;
  if (!positive(limit) || Math.abs(limit / plan.tick - Math.round(limit / plan.tick)) > 1e-6 || buy.last_price >= signal.target || buy.last_price < signal.entry || opposite.last_price >= plan[weak] || (spot.last_price - signal.spot) * (side === "CE" ? 1 : -1) < 0 || limit < signal.entry || limit > signal.entry + (signal.entry - signal.stop) * 0.25) {
    throw new Blocked("Confirmation faded or the ask moved too far from entry.");
  }
  const cost = Math.round(limit * plan.lot * 100) / 100;
  const risk = Math.round((limit - signal.stop) * plan.lot * 100) / 100;
  if (cost > run.budget || risk > run.risk || !positive(funds.equity?.available_margin) || funds.equity.available_margin < cost) throw new Blocked("Skipped because premium, stop risk or available funds exceeded your limits.");
  return { contract, limit, target: Number((limit + 2 * (limit - signal.stop)).toFixed(2)) };
}
async function submit(run, attempt) {
  const { signal, limit, target } = attempt;
  const algo = process.env.UPSTOX_ALGO_NAME?.trim();
  assertLiveTradingDisabled();
  const response = await fetch("https://api.upstox.com/v3/order/gtt/place", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8e3),
    headers: {
      Authorization: "Bearer " + run.token,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...algo ? { "X-Algo-Name": algo } : {}
    },
    body: JSON.stringify({
      type: "MULTIPLE",
      product: "I",
      transaction_type: "BUY",
      quantity: run.plan.lot,
      instrument_token: run.contracts[signal.side].instrument_key,
      rules: [
        { strategy: "ENTRY", trigger_type: "IMMEDIATE", trigger_price: limit },
        { strategy: "TARGET", trigger_type: "IMMEDIATE", trigger_price: target },
        { strategy: "STOPLOSS", trigger_type: "IMMEDIATE", trigger_price: signal.stop }
      ]
    })
  });
  const result = await response.json();
  if (response.ok && result.status === "success" && result.data?.gtt_order_ids?.[0]) {
    attempt.id = result.data.gtt_order_ids[0];
    attempt.status = "Submitted. Check entry and exit legs in Upstox.";
  } else if (response.status >= 400 && response.status < 500 && result.errors?.[0]?.message) {
    attempt.status = "Rejected \xB7 " + result.errors[0].message;
  }
}
function mountPairTrading(app2, indices, directory) {
  let armed;
  let busy = false;
  let stopVersion = 0;
  const lock = (plan) => path2.join(directory, "hlc" + plan.symbol + plan.date.replaceAll("-", "") + ".json");
  const cache = /* @__PURE__ */ new Map();
  const state = () => armed ? {
    armed: { plan: armed.plan, risk: armed.risk, budget: armed.budget, message: armed.message }
  } : {};
  const active = (run) => {
    const s = session();
    return armed === run && run.token === access() && s.open && s.date === run.plan.date && s.minutes < 345;
  };
  async function tick(run) {
    if (!active(run) || existsSync2(lock(run.plan))) {
      armed = void 0;
      return;
    }
    const { profile, open } = await market(run.token, run.index);
    if (profile.user_id !== run.user || !open) {
      if (armed === run) armed = void 0;
      return;
    }
    const bars = await loadBars(run.token, run.index, run.contracts);
    if (bars.length < 2) return;
    const signal = pairSignal(bars.at(-2), bars.at(-1), run.plan);
    if (!signal || signal.time <= run.since || now() - signal.time >= 60) {
      run.message = "Watching for a new five-minute break.";
      return;
    }
    const { contract, limit, target } = await eligible(run, signal);
    if (!active(run) || now() - signal.time >= 60) return;
    const attempt = {
      mode: "pair",
      plan: run.plan,
      contract: contract.trading_symbol,
      signal,
      limit,
      target,
      status: "Submission unverified. Check Upstox GTT orders before trading."
    };
    const file = lock(run.plan);
    mkdirSync2(directory, { recursive: true, mode: 448 });
    writeFileSync2(file, JSON.stringify(attempt), { flag: "wx", mode: 384 });
    armed = void 0;
    await submit(run, attempt);
    writeFileSync2(file + ".tmp", JSON.stringify(attempt), { mode: 384 });
    renameSync(file + ".tmp", file);
  }
  if (!process.env.VERCEL) setInterval(() => {
    if (!armed || busy) return;
    const run = armed;
    busy = true;
    void tick(run).catch((e) => {
      run.message = e instanceof Blocked ? e.message : "Broker verification unavailable. Entry paused.";
    }).finally(() => {
      busy = false;
    });
  }, 1e4).unref();
  app2.get("/api/snipper/pair/status", (_req, res) => res.json(state()));
  app2.post("/api/snipper/pair/stop", (_req, res) => {
    stopVersion++;
    armed = void 0;
    res.json(state());
  });
  app2.get("/api/snipper/pair/example", (_req, res) => {
    const plan = {
      date: "2026-12-24",
      symbol: "NIFTY50",
      expiry: "2026-12-29",
      lot: 65,
      strike: 25500,
      CE: 88.2,
      PE: 88.56,
      tick: 0.05
    };
    const series = JSON.parse(readFileSync2(path2.join(directory, "..", "nifty-25500-20261224.json"), "utf8"));
    const bars = barsFor(series, plan.date, Infinity);
    res.json({
      plan,
      bars,
      signal: firstPairSignal(bars, plan),
      open: false,
      account: "",
      message: "Historical example \xB7 Upstox candles with the lower orange levels from your chart."
    });
  });
  async function handle(req, res, arm) {
    const version = stopVersion;
    const token = access();
    if (!token) throw new Blocked("Connect Upstox to load the current pair.");
    const body = req.body ?? {};
    const symbol = body.symbol;
    if (typeof symbol !== "string" || !["NIFTY50", "BANKNIFTY", "SENSEX"].includes(symbol)) throw new Blocked("Invalid index.");
    const index = indices[symbol];
    const { date, prior } = session();
    const inputs = { strike: body.strike, CE: body.CE, PE: body.PE };
    for (const v of Object.values(inputs)) if (v !== void 0 && !positive(v)) throw new Blocked("Use positive strike and premium values.");
    const cached = cache.get(symbol);
    const [contracts, { profile, open }] = await Promise.all([
      cached?.token === token && cached.plan.record.date === date && cached.strike === inputs.strike ? cached.plan : loadHlcPlan(token, index, date, prior, inputs.strike),
      market(token, index)
    ]);
    cache.set(symbol, { token, plan: contracts, strike: inputs.strike });
    const plan = makePlan(contracts, inputs);
    const account = "\u2022\u2022\u2022" + profile.user_id.slice(-3);
    const file = lock(plan);
    if (arm) {
      const ip = await read(token, "v2/user/ip");
      if (!open || !session().open || session().minutes >= 345 || session().date !== date || !ip.primary_ip || !profile.products.includes("I") || !profile.exchanges.includes(symbol === "SENSEX" ? "BFO" : "NFO")) {
        throw new Blocked("Arming requires an open session before 15:00 IST and registered derivatives access.");
      }
      if (version !== stopVersion) throw new Blocked("Arming cancelled.");
      if (armed || existsSync2(file)) throw new Blocked("An index is already armed or an order has been attempted today.");
      if (body.confirmed !== true || body.account !== account || token !== access() || JSON.stringify(plan) !== JSON.stringify(body.plan) || !positive(body.budget) || !positive(body.risk) || body.risk > body.budget) throw new Blocked("Refresh the plan and confirm the premium and risk limits.");
      armed = {
        plan,
        contracts,
        user: profile.user_id,
        token,
        index,
        since: now(),
        budget: body.budget,
        risk: body.risk,
        message: "Waiting for the next five-minute close."
      };
      return res.json(state());
    }
    const result = {
      plan,
      account,
      bars: [],
      open,
      ...state(),
      message: open ? "Waiting for a five-minute confirmation." : "Entries closed \xB7 Session opens at 09:15 IST. New entries stop at 15:00."
    };
    if (existsSync2(file)) {
      result.open = false;
      result.message = "Entry attempt recorded. No further automated entries today.";
      const attempt = JSON.parse(readFileSync2(file, "utf8"));
      if (attempt.mode === "pair") {
        result.attempt = attempt;
        result.plan = attempt.plan;
        if (plan.strike !== attempt.plan.strike) return res.json(result);
        if (attempt.id) {
          try {
            const orders = await read(token, "v3/order/gtt?gtt_order_id=" + encodeURIComponent(attempt.id));
            const match = orders.find((order) => order.gtt_order_id === attempt.id);
            if (match?.rules.length) attempt.status = match.rules.map((r) => r.strategy + " " + r.status).join(" \xB7 ");
            else attempt.status = "No active legs returned. Check Upstox Orders and Positions.";
          } catch {
            attempt.status = "Check Upstox for completed orders and current protection.";
          }
        }
      }
    }
    if (session().open && getIstDateKey(now()) === date && session().minutes >= 5) {
      try {
        result.bars = await loadBars(token, index, contracts);
        const n = result.bars.length;
        if (n >= 2) result.signal = pairSignal(result.bars[n - 2], result.bars[n - 1], result.plan);
        if (result.signal && result.open) result.message = now() - result.signal.time < 60 ? "Break confirmed. Live entries require prior arming and fresh quotes." : "Entry window expired.";
      } catch {
        result.message = "Waiting for synchronized five-minute candles.";
      }
    }
    res.json(result);
  }
  for (const operation of ["watch", "arm"]) {
    app2.post("/api/snipper/pair/" + operation, (req, res) => {
      void handle(req, res, operation === "arm").catch((e) => res.status(409).json({
        error: e instanceof Blocked ? e.message : "Unable to verify the pair with Upstox."
      }));
    });
  }
  return Object.assign(
    (symbol) => armed?.plan.symbol === symbol,
    {
      getArmedSymbol: () => armed?.plan.symbol ?? null,
      stop: () => {
        stopVersion++;
        armed = void 0;
      }
    }
  );
}

// algoEngine.ts
import { createHash as createHash3, randomUUID as randomUUID3 } from "node:crypto";
import { existsSync as existsSync4, mkdirSync as mkdirSync4, readFileSync as readFileSync4, renameSync as renameSync2, unlinkSync, writeFileSync as writeFileSync3 } from "node:fs";
import path4 from "node:path";

// src/engine/strategies.ts
function computeVolumeProfile(candles, numBins = 36, valueAreaPct = 70) {
  if (candles.length === 0) {
    return {
      bins: [],
      poc: 0,
      vah: 0,
      val: 0,
      totalVolume: 0,
      maxBinVolume: 0,
      highVolumeNodes: [],
      lowVolumeNodes: [],
      priceMin: 0,
      priceMax: 0
    };
  }
  let priceMin = Infinity;
  let priceMax = -Infinity;
  for (const c of candles) {
    if (c.low < priceMin) priceMin = c.low;
    if (c.high > priceMax) priceMax = c.high;
  }
  if (priceMax <= priceMin) priceMax = priceMin + 10;
  const binCount = Math.max(12, Math.min(80, Math.round(numBins)));
  const step = (priceMax - priceMin) / binCount;
  const bins = Array.from({ length: binCount }, (_, idx) => {
    const pLow = priceMin + idx * step;
    const pHigh = pLow + step;
    return {
      priceLow: Number(pLow.toFixed(2)),
      priceHigh: Number(pHigh.toFixed(2)),
      priceMid: Number(((pLow + pHigh) / 2).toFixed(2)),
      volume: 0,
      buyVolume: 0,
      sellVolume: 0,
      isValueArea: false,
      isPoc: false
    };
  });
  for (const c of candles) {
    const vol = Math.max(c.volume, 1);
    const range = Math.max(c.high - c.low, step * 0.1);
    const isBullish = c.close >= c.open;
    const startIdx = Math.max(0, Math.min(binCount - 1, Math.floor((c.low - priceMin) / step)));
    const endIdx = Math.max(0, Math.min(binCount - 1, Math.floor((c.high - priceMin) / step)));
    const touchedCount = endIdx - startIdx + 1;
    for (let b = startIdx; b <= endIdx; b++) {
      const overlapLow = Math.max(c.low, bins[b].priceLow);
      const overlapHigh = Math.min(c.high, bins[b].priceHigh);
      const fraction = touchedCount === 1 ? 1 : Math.max(0, (overlapHigh - overlapLow) / range);
      const slice = vol * fraction;
      bins[b].volume += slice;
      const buyRatio = isBullish ? 0.62 : 0.38;
      bins[b].buyVolume += slice * buyRatio;
      bins[b].sellVolume += slice * (1 - buyRatio);
    }
  }
  let totalVolume = 0;
  let pocIdx = 0;
  let maxBinVolume = 0;
  for (let i = 0; i < bins.length; i++) {
    bins[i].volume = Math.round(bins[i].volume);
    bins[i].buyVolume = Math.round(bins[i].buyVolume);
    bins[i].sellVolume = Math.round(bins[i].sellVolume);
    totalVolume += bins[i].volume;
    if (bins[i].volume > maxBinVolume) {
      maxBinVolume = bins[i].volume;
      pocIdx = i;
    }
  }
  bins[pocIdx].isPoc = true;
  bins[pocIdx].isValueArea = true;
  const targetVol = totalVolume * (Math.max(50, Math.min(90, valueAreaPct)) / 100);
  let captured = bins[pocIdx].volume;
  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  while (captured < targetVol && (lowIdx > 0 || highIdx < binCount - 1)) {
    const downVol = lowIdx > 0 ? bins[lowIdx - 1].volume : -1;
    const upVol = highIdx < binCount - 1 ? bins[highIdx + 1].volume : -1;
    if (upVol >= downVol && highIdx < binCount - 1) {
      highIdx++;
      bins[highIdx].isValueArea = true;
      captured += bins[highIdx].volume;
    } else if (lowIdx > 0) {
      lowIdx--;
      bins[lowIdx].isValueArea = true;
      captured += bins[lowIdx].volume;
    } else {
      break;
    }
  }
  const highVolumeNodes = [];
  const lowVolumeNodes = [];
  for (let i = 1; i < binCount - 1; i++) {
    const v = bins[i].volume;
    if (v > bins[i - 1].volume && v > bins[i + 1].volume && v >= maxBinVolume * 0.65) {
      highVolumeNodes.push(bins[i].priceMid);
    } else if (v < bins[i - 1].volume && v < bins[i + 1].volume && v <= maxBinVolume * 0.32) {
      lowVolumeNodes.push(bins[i].priceMid);
    }
  }
  return {
    bins,
    poc: bins[pocIdx].priceMid,
    vah: bins[highIdx].priceHigh,
    val: bins[lowIdx].priceLow,
    totalVolume,
    maxBinVolume,
    highVolumeNodes: highVolumeNodes.slice(0, 4),
    lowVolumeNodes: lowVolumeNodes.slice(0, 4),
    priceMin: Number(priceMin.toFixed(2)),
    priceMax: Number(priceMax.toFixed(2))
  };
}
function detectFairValueGaps(candles, atr14, minAtrRatio = 0.25) {
  const gaps = [];
  for (let i = 2; i < candles.length; i++) {
    const c1 = candles[i - 2];
    const c3 = candles[i];
    const atr2 = atr14[i] ?? Math.max(c3.high - c3.low, 15);
    const minGap = atr2 * minAtrRatio;
    if (c3.low - c1.high > minGap) {
      let filled = false;
      let filledTime;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].low <= c1.high) {
          filled = true;
          filledTime = candles[j].time;
          break;
        }
      }
      gaps.push({
        id: `fvg-b-${i}`,
        type: "bullish",
        startTime: candles[i - 1].time,
        startIndex: i - 1,
        top: Number(c3.low.toFixed(2)),
        bottom: Number(c1.high.toFixed(2)),
        filled,
        filledTime
      });
    }
    if (c1.low - c3.high > minGap) {
      let filled = false;
      let filledTime;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].high >= c1.low) {
          filled = true;
          filledTime = candles[j].time;
          break;
        }
      }
      gaps.push({
        id: `fvg-s-${i}`,
        type: "bearish",
        startTime: candles[i - 1].time,
        startIndex: i - 1,
        top: Number(c1.low.toFixed(2)),
        bottom: Number(c3.high.toFixed(2)),
        filled,
        filledTime
      });
    }
  }
  return gaps;
}
function detectOrderBlocks(candles, atr14, volSma, params) {
  const blocks = [];
  const lastEnd = candles.length - 1;
  for (let i = 15; i < candles.length - 2; i++) {
    const impulse = candles[i];
    const atr2 = atr14[i];
    if (!atr2 || atr2 <= 0) continue;
    const body = Math.abs(impulse.close - impulse.open);
    const range = Math.max(impulse.high - impulse.low, 0.01);
    const bodyRatio = body / range;
    const avgVol = volSma[i] ?? impulse.volume;
    const volumeRatio = avgVol > 0 ? impulse.volume / avgVol : 1;
    const displacementAtr = body / atr2;
    if (displacementAtr < params.obDisplacementAtr || bodyRatio < 0.48) continue;
    const isBullImpulse = impulse.close > impulse.open;
    let baseIdx = -1;
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      const candidate = candles[k];
      if (isBullImpulse && candidate.close < candidate.open) {
        baseIdx = k;
        break;
      }
      if (!isBullImpulse && candidate.close > candidate.open) {
        baseIdx = k;
        break;
      }
    }
    if (baseIdx === -1) continue;
    const prevBlock = blocks[blocks.length - 1];
    if (prevBlock && prevBlock.type === (isBullImpulse ? "bullish" : "bearish") && baseIdx - prevBlock.startIndex < 4) {
      continue;
    }
    const base = candles[baseIdx];
    const hasFvg = isBullImpulse ? i + 1 < candles.length && candles[i + 1].low > base.high : i + 1 < candles.length && candles[i + 1].high < base.low;
    let mitigated = false;
    let mitigatedTime;
    let mitigatedIndex;
    const searchLimit = Math.min(candles.length - 1, i + params.obMaxBarsToMitigate);
    for (let j = i + 2; j <= searchLimit; j++) {
      const bar = candles[j];
      if (isBullImpulse && bar.low <= base.high && bar.low >= base.low - atr2 * 0.8) {
        mitigated = true;
        mitigatedTime = bar.time;
        mitigatedIndex = j;
        break;
      }
      if (!isBullImpulse && bar.high >= base.low && bar.high <= base.high + atr2 * 0.8) {
        mitigated = true;
        mitigatedTime = bar.time;
        mitigatedIndex = j;
        break;
      }
    }
    const strength = hasFvg || displacementAtr >= params.obDisplacementAtr + 0.5 || volumeRatio >= 1.35 ? "strong" : "moderate";
    blocks.push({
      id: `ob-${isBullImpulse ? "bull" : "bear"}-${baseIdx}`,
      type: isBullImpulse ? "bullish" : "bearish",
      startTime: base.time,
      endTime: mitigatedTime ?? candles[lastEnd].time,
      startIndex: baseIdx,
      high: Number(base.high.toFixed(2)),
      low: Number(base.low.toFixed(2)),
      mid: Number(((base.high + base.low) / 2).toFixed(2)),
      displacementAtr: Number(displacementAtr.toFixed(2)),
      volumeRatio: Number(volumeRatio.toFixed(2)),
      strength,
      mitigated,
      mitigatedTime,
      mitigatedIndex,
      hasFvg
    });
  }
  return blocks;
}
function makeSignal(id, strategyId, strategyName, direction, barIndex, time, entryPrice, stopLoss, targetRR, quality, reason) {
  const rawRisk = direction === "long" ? entryPrice - stopLoss : stopLoss - entryPrice;
  if (!Number.isFinite(rawRisk) || rawRisk <= 2) return null;
  const rewardPoints = rawRisk * targetRR;
  const takeProfit = direction === "long" ? entryPrice + rewardPoints : entryPrice - rewardPoints;
  return {
    id,
    strategyId,
    strategyName,
    direction,
    barIndex,
    time,
    entryPrice: Number(entryPrice.toFixed(2)),
    stopLoss: Number(stopLoss.toFixed(2)),
    takeProfit: Number(takeProfit.toFixed(2)),
    riskPoints: Number(rawRisk.toFixed(2)),
    rewardPoints: Number(rewardPoints.toFixed(2)),
    rrRatio: Number(targetRR.toFixed(2)),
    quality: Math.max(40, Math.min(99, Math.round(quality))),
    reason
  };
}
function detectOrderBlockSignals(candles, orderBlocks, atr14, ema20, ema50, timeframe) {
  const signals = [];
  for (const ob of orderBlocks) {
    if (!ob.mitigated || ob.mitigatedIndex === void 0) continue;
    const idx = ob.mitigatedIndex;
    const bar = candles[idx];
    if (timeframe !== "1d" && getIstMinutesFromOpen(bar.time) > 330) continue;
    const atr2 = atr14[idx] ?? 25;
    const pad = atr2 * 0.45;
    const e20 = ema20[idx];
    const e50 = ema50[idx];
    const barRange = Math.max(bar.high - bar.low, 0.01);
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const upperWick = bar.high - Math.max(bar.open, bar.close);
    if (ob.type === "bullish") {
      if (e20 !== null && e50 !== null && e20 < e50 * 0.998) continue;
      if (bar.close < ob.low - pad * 0.5) continue;
      if (bar.close <= bar.open && lowerWick / barRange < 0.45) continue;
      const entry = bar.close;
      const sl = Math.min(ob.low, bar.low) - pad;
      const quality = 65 + (ob.hasFvg ? 14 : 0) + (ob.strength === "strong" ? 10 : 0) + Math.min(9, Math.round(ob.volumeRatio * 4));
      const sig = makeSignal(
        `sig-ob-${idx}`,
        "order_blocks",
        "Order Block",
        "long",
        idx,
        bar.time,
        entry,
        sl,
        2.2,
        quality,
        `Trend-aligned demand block (${ob.low.toFixed(0)}\u2013${ob.high.toFixed(0)}) rejection retest`
      );
      if (sig) signals.push(sig);
    } else {
      if (e20 !== null && e50 !== null && e20 > e50 * 1.002) continue;
      if (bar.close > ob.high + pad * 0.5) continue;
      if (bar.close >= bar.open && upperWick / barRange < 0.45) continue;
      const entry = bar.close;
      const sl = Math.max(ob.high, bar.high) + pad;
      const quality = 65 + (ob.hasFvg ? 14 : 0) + (ob.strength === "strong" ? 10 : 0) + Math.min(9, Math.round(ob.volumeRatio * 4));
      const sig = makeSignal(
        `sig-ob-${idx}`,
        "order_blocks",
        "Order Block",
        "short",
        idx,
        bar.time,
        entry,
        sl,
        2.2,
        quality,
        `Trend-aligned supply block (${ob.low.toFixed(0)}\u2013${ob.high.toFixed(0)}) rejection retest`
      );
      if (sig) signals.push(sig);
    }
  }
  return signals;
}
function detectSniperSignals(candles, atr14, ema20, ema50, params) {
  const signals = [];
  const lookback = Math.max(4, Math.min(20, params.sniperSwingLength));
  let lastSignalBar = -10;
  for (let i = Math.max(lookback * 2 + 2, 22); i < candles.length; i++) {
    if (i - lastSignalBar < 5) continue;
    const bar = candles[i];
    const atr2 = atr14[i];
    if (!atr2 || atr2 <= 0) continue;
    let priorHigh = -Infinity;
    let priorLow = Infinity;
    for (let k = i - lookback * 2; k < i - 1; k++) {
      if (candles[k].high > priorHigh) priorHigh = candles[k].high;
      if (candles[k].low < priorLow) priorLow = candles[k].low;
    }
    const barRange = Math.max(bar.high - bar.low, 0.01);
    const upperWick = bar.high - Math.max(bar.open, bar.close);
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const e20 = ema20[i];
    const e50 = ema50[i];
    const sweptLow = bar.low < priorLow - atr2 * 0.08 && bar.close > priorLow;
    const bullReject = lowerWick / barRange >= 0.36 || bar.close > bar.open;
    const bullTrendOk = !params.sniperRequireEmaFilter || e20 !== null && e50 !== null && e20 > e50 && bar.close >= e50 * 0.996;
    if (sweptLow && bullReject && bullTrendOk) {
      const sl = bar.low - atr2 * 0.48;
      const quality = 70 + (lowerWick / barRange >= 0.5 ? 12 : 5) + (e20 && e50 && e20 > e50 ? 10 : 0);
      const sig = makeSignal(
        `sig-snp-${i}`,
        "sniper",
        "Sniper",
        "long",
        i,
        bar.time,
        bar.close,
        sl,
        params.sniperTargetRR,
        quality,
        `Uptrend pullback swept ${priorLow.toFixed(0)} and reclaimed with rejection wick`
      );
      if (sig) {
        signals.push(sig);
        lastSignalBar = i;
        continue;
      }
    }
    const sweptHigh = bar.high > priorHigh + atr2 * 0.08 && bar.close < priorHigh;
    const bearReject = upperWick / barRange >= 0.36 || bar.close < bar.open;
    const bearTrendOk = !params.sniperRequireEmaFilter || e20 !== null && e50 !== null && e20 < e50 && bar.close <= e50 * 1.004;
    if (sweptHigh && bearReject && bearTrendOk) {
      const sl = bar.high + atr2 * 0.48;
      const quality = 70 + (upperWick / barRange >= 0.5 ? 12 : 5) + (e20 && e50 && e20 < e50 ? 10 : 0);
      const sig = makeSignal(
        `sig-snp-${i}`,
        "sniper",
        "Sniper",
        "short",
        i,
        bar.time,
        bar.close,
        sl,
        params.sniperTargetRR,
        quality,
        `Downtrend pullback swept ${priorHigh.toFixed(0)} and rejected with upper wick`
      );
      if (sig) {
        signals.push(sig);
        lastSignalBar = i;
      }
    }
  }
  return signals;
}
function detectVwapOrbSignals(candles, vwap, atr14, volSma, params, timeframe) {
  const signals = [];
  if (timeframe === "1d") {
    let lastBar = -10;
    for (let i = 21; i < candles.length; i++) {
      if (i - lastBar < 6) continue;
      const bar = candles[i];
      const prev = candles[i - 1];
      const atr2 = atr14[i] ?? 100;
      const volOk = (volSma[i] ?? 1) > 0 && bar.volume >= (volSma[i] ?? bar.volume) * params.orbVolumeMultiplier;
      if (prev.close <= vwap[i - 1] && bar.close > vwap[i] && volOk) {
        const sig = makeSignal(
          `sig-orb-${i}`,
          "vwap_orb",
          "VWAP ORB",
          "long",
          i,
          bar.time,
          bar.close,
          bar.low - atr2 * 0.4,
          2,
          74,
          `Daily close reclaimed rolling VWAP (${vwap[i].toFixed(0)}) with volume`
        );
        if (sig) {
          signals.push(sig);
          lastBar = i;
        }
      } else if (prev.close >= vwap[i - 1] && bar.close < vwap[i] && volOk) {
        const sig = makeSignal(
          `sig-orb-${i}`,
          "vwap_orb",
          "VWAP ORB",
          "short",
          i,
          bar.time,
          bar.close,
          bar.high + atr2 * 0.4,
          2,
          74,
          `Daily close broke below rolling VWAP (${vwap[i].toFixed(0)}) with volume`
        );
        if (sig) {
          signals.push(sig);
          lastBar = i;
        }
      }
    }
    return signals;
  }
  let currentDay = "";
  let orHigh = -Infinity;
  let orLow = Infinity;
  let longTakenToday = false;
  let shortTakenToday = false;
  for (let i = 1; i < candles.length; i++) {
    const bar = candles[i];
    const dayKey = getIstDateKey(bar.time);
    const minFromOpen = getIstMinutesFromOpen(bar.time);
    if (dayKey !== currentDay) {
      currentDay = dayKey;
      orHigh = bar.high;
      orLow = bar.low;
      longTakenToday = false;
      shortTakenToday = false;
      continue;
    }
    if (minFromOpen < params.orbMinutes) {
      orHigh = Math.max(orHigh, bar.high);
      orLow = Math.min(orLow, bar.low);
      continue;
    }
    if (minFromOpen > 335) continue;
    const atr2 = atr14[i] ?? 20;
    const avgVol = volSma[i] ?? bar.volume;
    const volRatio = avgVol > 0 ? bar.volume / avgVol : 1;
    if (volRatio < params.orbVolumeMultiplier) continue;
    if (!longTakenToday && bar.close > orHigh && bar.close > vwap[i] && candles[i - 1].close <= orHigh) {
      const sl = Math.max(orLow, bar.close - atr2 * 1.4, vwap[i] - atr2 * 0.35);
      const sig = makeSignal(
        `sig-orb-${i}`,
        "vwap_orb",
        "VWAP ORB",
        "long",
        i,
        bar.time,
        bar.close,
        sl,
        2,
        78 + Math.min(12, Math.round(volRatio * 5)),
        `Opening Range High (${orHigh.toFixed(0)}) breakout above VWAP (${vwap[i].toFixed(0)})`
      );
      if (sig) {
        signals.push(sig);
        longTakenToday = true;
      }
    } else if (!shortTakenToday && bar.close < orLow && bar.close < vwap[i] && candles[i - 1].close >= orLow) {
      const sl = Math.min(orHigh, bar.close + atr2 * 1.4, vwap[i] + atr2 * 0.35);
      const sig = makeSignal(
        `sig-orb-${i}`,
        "vwap_orb",
        "VWAP ORB",
        "short",
        i,
        bar.time,
        bar.close,
        sl,
        2,
        78 + Math.min(12, Math.round(volRatio * 5)),
        `Opening Range Low (${orLow.toFixed(0)}) breakdown below VWAP (${vwap[i].toFixed(0)})`
      );
      if (sig) {
        signals.push(sig);
        shortTakenToday = true;
      }
    }
  }
  return signals;
}
function runStrategyAnalysis(candles, timeframe, params) {
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const ema20 = computeEMA(closes, 20);
  const ema50 = computeEMA(closes, 50);
  const atr14 = computeATR(candles, 14);
  const volSma = computeSMA(volumes, 20);
  const vwap = computeSessionVWAP(candles, timeframe === "1d");
  const dailyLevels = computeLastNDaysLevels(candles, 5);
  const volumeProfile = computeVolumeProfile(candles, params.vpBins, params.vpValueAreaPct);
  const fairValueGaps = detectFairValueGaps(candles, atr14, 0.25);
  const orderBlocks = detectOrderBlocks(candles, atr14, volSma, params);
  const orbSignals = detectVwapOrbSignals(candles, vwap, atr14, volSma, params, timeframe);
  const obSignals = detectOrderBlockSignals(candles, orderBlocks, atr14, ema20, ema50, timeframe);
  const sniperSignals = detectSniperSignals(candles, atr14, ema20, ema50, params);
  const signals = [...orbSignals, ...obSignals, ...sniperSignals].sort(
    (a, b) => a.barIndex - b.barIndex
  );
  return {
    dailyLevels,
    volumeProfile,
    orderBlocks,
    fairValueGaps,
    signals,
    ema20,
    ema50,
    vwap,
    atr14
  };
}

// src/types/trading.ts
var STRATEGY_META = {
  vwap_orb: {
    name: "VWAP + Opening Range Breakout",
    shortName: "VWAP ORB",
    category: "Trend Momentum",
    summary: "Primary NSE cash-open breakout model (09:15\u201309:45 IST). Captures institutional trend days when price breaks out of the morning balance box strictly in the direction of session VWAP.",
    rules: [
      "Locks the high and low of the first 30 minutes of each IST trading session",
      "Buys above Opening Range High and session VWAP; sells below OR Low and VWAP",
      "Requires volume expansion above the configured average multiplier to filter chop"
    ],
    idealTimeframes: "5m, 15m",
    expectedRR: "1 : 2.0",
    accentColor: "#06B6D4"
  },
  order_blocks: {
    name: "Trend-Aligned Order Blocks",
    shortName: "Order Block",
    category: "Trend Continuation",
    summary: "Identifies institutional demand and supply bases created before ATR-verified displacement impulses, taking retest entries ONLY in the direction of the prevailing EMA 20 / 50 trend.",
    rules: [
      "Displacement candle must expand past the configured ATR threshold with decisive body",
      "Counter-trend Order Blocks are filtered out using EMA 20 vs EMA 50 alignment",
      "Enters on controlled first mitigation tap with stop padded outside the block edge"
    ],
    idealTimeframes: "15m, 1h",
    expectedRR: "1 : 2.2",
    accentColor: "#10B981"
  },
  sniper: {
    name: "Trend Sniper Pullback",
    shortName: "Sniper",
    category: "Liquidity Continuation",
    summary: "Waits for a brief pullback stop-hunt sweep against short-term swing lows (in uptrends) or swing highs (in downtrends) that snaps back in the dominant trend direction for crisp asymmetric R:R.",
    rules: [
      "Tracks rolling swing pivots and flags stop-hunt wicks reclaiming structure",
      "Strictly follows the EMA 20 / 50 trend bias to avoid fading strong index moves",
      "Pads stop loss by 0.48\xD7 ATR beyond the sweep wick to survive normal NIFTY noise"
    ],
    idealTimeframes: "5m, 15m",
    expectedRR: "1 : 2.0 \u2013 2.5",
    accentColor: "#3B82F6"
  }
};
var DEFAULT_STRATEGY_PARAMS = {
  vpBins: 36,
  vpValueAreaPct: 70,
  obDisplacementAtr: 1.25,
  obMaxBarsToMitigate: 80,
  sniperSwingLength: 8,
  sniperTargetRR: 2,
  sniperRequireEmaFilter: true,
  orbMinutes: 30,
  orbVolumeMultiplier: 1.1,
  capital: 5e6,
  riskPerTradePct: 1,
  sizingMode: "fixed_lot",
  lots: 4,
  brokeragePerTrade: 60,
  slippagePoints: 1,
  breakevenAtOneR: true
};

// src/engine/backtester.ts
var INTRADAY_SQUAREOFF_MINUTES = 360;
function detectIsIntraday(candles) {
  if (candles.length < 3) return false;
  const diffs = [];
  for (let i = 1; i < Math.min(candles.length, 15); i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return false;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] < 43200;
}
function runBacktest(candles, signals, params, lotSize, enabledStrategies) {
  const activeSet = new Set(enabledStrategies);
  const filteredSignals = signals.filter((s) => activeSet.has(s.strategyId)).sort((a, b) => a.barIndex - b.barIndex || b.quality - a.quality);
  const trades = [];
  const equityCurve = [];
  let equity = params.capital;
  let peakEquity = equity;
  let maxDrawdownRs = 0;
  let maxDrawdownPct = 0;
  let lastExitBar = -1;
  const isIntraday = detectIsIntraday(candles);
  if (candles.length > 0) {
    equityCurve.push({ time: candles[0].time, equity, drawdownPct: 0 });
  }
  for (const sig of filteredSignals) {
    if (sig.barIndex <= lastExitBar) continue;
    if (sig.barIndex >= candles.length - 1) continue;
    const slip = params.slippagePoints;
    const entryPrice = sig.direction === "long" ? sig.entryPrice + slip : sig.entryPrice - slip;
    let activeSl = sig.stopLoss;
    const tp = sig.takeProfit;
    const initialRiskPts = sig.direction === "long" ? entryPrice - sig.stopLoss : sig.stopLoss - entryPrice;
    if (!Number.isFinite(initialRiskPts) || initialRiskPts <= 1) continue;
    let quantity;
    if (params.sizingMode === "fixed_lot") {
      quantity = Math.max(lotSize, params.lots * lotSize);
    } else {
      const riskAmount = equity * (params.riskPerTradePct / 100);
      const rawQty = Math.floor(riskAmount / initialRiskPts);
      const lotCount = Math.max(1, Math.floor(rawQty / lotSize));
      quantity = lotCount * lotSize;
    }
    let exitIndex = candles.length - 1;
    let exitPrice = candles[exitIndex].close;
    let exitReason = "open_exit";
    let breakevenArmed = false;
    const oneRPrice = sig.direction === "long" ? entryPrice + initialRiskPts : entryPrice - initialRiskPts;
    const entryDay = isIntraday ? getIstDateKey(sig.time) : "";
    for (let j = sig.barIndex + 1; j < candles.length; j++) {
      const bar = candles[j];
      if (isIntraday && getIstDateKey(bar.time) !== entryDay) {
        exitIndex = j - 1;
        exitPrice = candles[exitIndex].close;
        exitReason = "eod_close";
        break;
      }
      if (sig.direction === "long") {
        if (bar.low <= activeSl) {
          exitIndex = j;
          exitPrice = activeSl - slip * 0.5;
          exitReason = "stop_loss";
          break;
        }
        if (bar.high >= tp) {
          exitIndex = j;
          exitPrice = tp;
          exitReason = "target";
          break;
        }
        if (params.breakevenAtOneR && !breakevenArmed && bar.high >= oneRPrice) {
          activeSl = entryPrice + slip * 0.5;
          breakevenArmed = true;
        }
      } else {
        if (bar.high >= activeSl) {
          exitIndex = j;
          exitPrice = activeSl + slip * 0.5;
          exitReason = "stop_loss";
          break;
        }
        if (bar.low <= tp) {
          exitIndex = j;
          exitPrice = tp;
          exitReason = "target";
          break;
        }
        if (params.breakevenAtOneR && !breakevenArmed && bar.low <= oneRPrice) {
          activeSl = entryPrice - slip * 0.5;
          breakevenArmed = true;
        }
      }
      if (isIntraday && getIstMinutesFromOpen(bar.time) >= INTRADAY_SQUAREOFF_MINUTES) {
        exitIndex = j;
        exitPrice = bar.close;
        exitReason = "eod_close";
        break;
      }
    }
    const points = sig.direction === "long" ? exitPrice - entryPrice : entryPrice - exitPrice;
    const grossPnl = points * quantity;
    const brokerage = params.brokeragePerTrade;
    const netPnl2 = grossPnl - brokerage;
    const rMultiple = points / initialRiskPts;
    const outcome = Math.abs(netPnl2) <= brokerage * 1.25 ? "breakeven" : netPnl2 > 0 ? "win" : "loss";
    equity += netPnl2;
    if (equity > peakEquity) peakEquity = equity;
    const ddRs = peakEquity - equity;
    const ddPct = peakEquity > 0 ? ddRs / peakEquity * 100 : 0;
    if (ddRs > maxDrawdownRs) maxDrawdownRs = ddRs;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
    equityCurve.push({
      time: candles[exitIndex].time,
      equity: Number(equity.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(2))
    });
    trades.push({
      id: `tr-${trades.length + 1}`,
      signalId: sig.id,
      strategyId: sig.strategyId,
      strategyName: sig.strategyName,
      direction: sig.direction,
      entryIndex: sig.barIndex,
      exitIndex,
      entryTime: sig.time,
      exitTime: candles[exitIndex].time,
      entryPrice: Number(entryPrice.toFixed(2)),
      exitPrice: Number(exitPrice.toFixed(2)),
      stopLoss: Number(sig.stopLoss.toFixed(2)),
      takeProfit: Number(tp.toFixed(2)),
      quantity,
      points: Number(points.toFixed(2)),
      grossPnl: Number(grossPnl.toFixed(2)),
      brokerage: Number(brokerage.toFixed(2)),
      netPnl: Number(netPnl2.toFixed(2)),
      rMultiple: Number(rMultiple.toFixed(2)),
      outcome,
      exitReason,
      reason: sig.reason,
      barsHeld: exitIndex - sig.barIndex
    });
    lastExitBar = exitIndex;
  }
  const winsArr = trades.filter((t) => t.outcome === "win");
  const lossArr = trades.filter((t) => t.outcome === "loss");
  const beArr = trades.filter((t) => t.outcome === "breakeven");
  const grossProfit = winsArr.reduce((acc, t) => acc + t.grossPnl, 0);
  const netProfit = winsArr.reduce((acc, t) => acc + t.netPnl, 0);
  const grossLossAbs = Math.abs(lossArr.reduce((acc, t) => acc + t.netPnl, 0));
  const grossLoss = Math.abs(lossArr.reduce((acc, t) => acc + t.grossPnl, 0));
  const totalBrokerage = trades.reduce((acc, t) => acc + t.brokerage, 0);
  const netPnl = trades.reduce((acc, t) => acc + t.netPnl, 0);
  const decisiveTrades = winsArr.length + lossArr.length;
  const winRate = decisiveTrades > 0 ? winsArr.length / decisiveTrades * 100 : 0;
  const allTradeWinRate = trades.length > 0 ? winsArr.length / trades.length * 100 : 0;
  const profitFactor = grossLossAbs > 0 ? netProfit / grossLossAbs : netProfit > 0 ? 9.99 : 0;
  const avgWinRs = winsArr.length > 0 ? netProfit / winsArr.length : 0;
  const avgLossRs = lossArr.length > 0 ? grossLossAbs / lossArr.length : 0;
  const avgRMultiple = trades.length > 0 ? trades.reduce((acc, t) => acc + t.rMultiple, 0) / trades.length : 0;
  const expectancyRs = trades.length > 0 ? netPnl / trades.length : 0;
  const avgBarsHeld = trades.length > 0 ? trades.reduce((acc, t) => acc + t.barsHeld, 0) / trades.length : 0;
  let sharpeRatio = 0;
  if (trades.length >= 3) {
    const returns = trades.map((t) => t.netPnl / params.capital);
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((a, r) => a + Math.pow(r - mean, 2), 0) / (returns.length - 1);
    const std = Math.sqrt(variance);
    if (std > 0) {
      sharpeRatio = mean / std * Math.sqrt(Math.min(trades.length, 252));
    }
  }
  let longestWinStreak = 0;
  let longestLossStreak = 0;
  let curW = 0;
  let curL = 0;
  for (const t of trades) {
    if (t.outcome === "win") {
      curW++;
      curL = 0;
      if (curW > longestWinStreak) longestWinStreak = curW;
    } else if (t.outcome === "loss") {
      curL++;
      curW = 0;
      if (curL > longestLossStreak) longestLossStreak = curL;
    }
  }
  const metrics = {
    totalTrades: trades.length,
    wins: winsArr.length,
    losses: lossArr.length,
    breakevens: beArr.length,
    winRate: Number(winRate.toFixed(1)),
    allTradeWinRate: Number(allTradeWinRate.toFixed(1)),
    nonBreakevenWinRate: Number(winRate.toFixed(1)),
    profitFactor: Number(profitFactor.toFixed(2)),
    netPnl: Number(netPnl.toFixed(2)),
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number((-grossLoss).toFixed(2)),
    totalBrokerage: Number(totalBrokerage.toFixed(2)),
    returnPct: Number((netPnl / params.capital * 100).toFixed(2)),
    maxDrawdownRs: Number(maxDrawdownRs.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    avgWinRs: Number(avgWinRs.toFixed(0)),
    avgLossRs: Number(avgLossRs.toFixed(0)),
    avgRMultiple: Number(avgRMultiple.toFixed(2)),
    expectancyRs: Number(expectancyRs.toFixed(0)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    avgBarsHeld: Number(avgBarsHeld.toFixed(1)),
    longestWinStreak,
    longestLossStreak
  };
  const allStrategyIds = ["vwap_orb", "order_blocks", "sniper"];
  const byStrategy = allStrategyIds.map((id) => {
    const subSignals = signals.filter((s) => s.strategyId === id);
    if (subSignals.length === 0) {
      return {
        strategyId: id,
        name: STRATEGY_META[id].name,
        trades: 0,
        winRate: 0,
        nonBreakevenWinRate: 0,
        profitFactor: 0,
        netPnl: 0,
        avgR: 0
      };
    }
    if (enabledStrategies.length === 1 && enabledStrategies[0] === id) {
      return {
        strategyId: id,
        name: STRATEGY_META[id].name,
        trades: metrics.totalTrades,
        winRate: metrics.winRate,
        nonBreakevenWinRate: metrics.nonBreakevenWinRate,
        profitFactor: metrics.profitFactor,
        netPnl: metrics.netPnl,
        avgR: metrics.avgRMultiple
      };
    }
    const solo = runBacktestSolo(candles, subSignals, params, lotSize);
    return {
      strategyId: id,
      name: STRATEGY_META[id].name,
      trades: solo.trades,
      winRate: solo.winRate,
      nonBreakevenWinRate: solo.winRate,
      profitFactor: solo.profitFactor,
      netPnl: solo.netPnl,
      avgR: solo.avgR
    };
  });
  return {
    metrics,
    trades,
    equityCurve,
    byStrategy
  };
}
function runBacktestSolo(candles, signals, params, lotSize) {
  const strategyId = signals[0]?.strategyId;
  if (!strategyId) return { trades: 0, winRate: 0, profitFactor: 0, netPnl: 0, avgR: 0 };
  const metrics = runBacktest(candles, signals, params, lotSize, [strategyId]).metrics;
  return {
    trades: metrics.totalTrades,
    winRate: metrics.nonBreakevenWinRate,
    profitFactor: metrics.profitFactor,
    netPnl: metrics.netPnl,
    avgR: metrics.avgRMultiple
  };
}

// src/engine/marketSession.ts
var IST_OFFSET_SECONDS = 5.5 * 3600;
var OPEN_MINUTES = 9 * 60 + 15;
var CASH_CLOSE_MINUTES = 15 * 60 + 30;
var CAS_ORDER_END_MINUTES = 15 * 60 + 40;
var DERIVATIVES_CLOSE_MINUTES = 15 * 60 + 45;
function istSessionTime(now2) {
  const local = new Date(now2.getTime() + IST_OFFSET_SECONDS * 1e3);
  return {
    date: local.toISOString().slice(0, 10),
    minutes: local.getUTCHours() * 60 + local.getUTCMinutes()
  };
}
function earliestTradableOptionDate(now2) {
  const { date, minutes } = istSessionTime(now2);
  return isSnipperTradingDate(date) && minutes >= CASH_CLOSE_MINUTES ? nextSnipperTradingDate(date) : date;
}
function snipperForecastTargetDate(now2) {
  const { date, minutes } = istSessionTime(now2);
  return isSnipperTradingDate(date) && minutes < 15 * 60 + 50 ? date : nextSnipperTradingDate(date);
}

// src/engine/options.ts
function detectCandlePatterns(candles) {
  const hits = [];
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const body = Math.abs(curr.close - curr.open);
    const range = Math.max(curr.high - curr.low, 0.01);
    const upperWick = curr.high - Math.max(curr.open, curr.close);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;
    const prevBody = Math.abs(prev.close - prev.open);
    const prevRange = Math.max(prev.high - prev.low, 0.01);
    const isBull = curr.close > curr.open;
    const isBear = curr.close < curr.open;
    const prevBull = prev.close > prev.open;
    const prevBear = prev.close < prev.open;
    if (i >= 2) {
      const c1 = candles[i - 2];
      const c1Body = Math.abs(c1.close - c1.open);
      const c1Range = Math.max(c1.high - c1.low, 0.01);
      const c1Bear = c1.close < c1.open && c1Body / c1Range > 0.45;
      const c2Small = prevBody / prevRange < 0.38;
      const c1Mid = (c1.open + c1.close) / 2;
      if (c1Bear && c2Small && isBull && curr.close > c1Mid && body / range > 0.45) {
        hits.push({
          id: `pat-ms-${i}`,
          barIndex: i,
          time: curr.time,
          pattern: "Morning Star",
          shortTag: "M-STR",
          bias: "bullish",
          price: curr.close,
          description: "3-candle bullish reversal after selling pressure \u2014 strong CE setup."
        });
        continue;
      }
      const c1Bull = c1.close > c1.open && c1Body / c1Range > 0.45;
      if (c1Bull && c2Small && isBear && curr.close < c1Mid && body / range > 0.45) {
        hits.push({
          id: `pat-es-${i}`,
          barIndex: i,
          time: curr.time,
          pattern: "Evening Star",
          shortTag: "E-STR",
          bias: "bearish",
          price: curr.close,
          description: "3-candle bearish reversal after rally \u2014 strong PE setup."
        });
        continue;
      }
    }
    if (prevBear && isBull && curr.open <= prev.close && curr.close >= prev.open && body > prevBody * 1.1 && body / range > 0.52) {
      hits.push({
        id: `pat-be-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: "Bullish Engulfing",
        shortTag: "ENG+",
        bias: "bullish",
        price: curr.close,
        description: "Green candle engulfed prior red candle \u2014 demand takeover (CE)."
      });
      continue;
    }
    if (prevBull && isBear && curr.open >= prev.close && curr.close <= prev.open && body > prevBody * 1.1 && body / range > 0.52) {
      hits.push({
        id: `pat-se-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: "Bearish Engulfing",
        shortTag: "ENG-",
        bias: "bearish",
        price: curr.close,
        description: "Red candle engulfed prior green candle \u2014 supply takeover (PE)."
      });
      continue;
    }
    if (lowerWick >= body * 2 && lowerWick / range >= 0.56 && upperWick <= range * 0.22) {
      hits.push({
        id: `pat-hm-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: "Hammer / Pin Bar",
        shortTag: "HMR",
        bias: "bullish",
        price: curr.close,
        description: "Long lower rejection wick absorbed selling near bar lows (CE)."
      });
      continue;
    }
    if (upperWick >= body * 2 && upperWick / range >= 0.56 && lowerWick <= range * 0.22) {
      hits.push({
        id: `pat-ss-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: "Shooting Star",
        shortTag: "S-STR",
        bias: "bearish",
        price: curr.close,
        description: "Long upper rejection wick rejected higher prices (PE)."
      });
      continue;
    }
    if (curr.high < prev.high && curr.low > prev.low && range < prevRange * 0.78) {
      hits.push({
        id: `pat-ib-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: "Inside Bar",
        shortTag: "IB",
        bias: "neutral",
        price: curr.close,
        description: "Tight coil inside prior bar high\u2013low; wait for breakout direction."
      });
      continue;
    }
    if (body / range <= 0.1 && range > 0) {
      hits.push({
        id: `pat-dj-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: "Doji",
        shortTag: "DOJ",
        bias: "neutral",
        price: curr.close,
        description: "Open and close nearly equal signaling temporary balance."
      });
    }
  }
  return hits;
}

// src/engine/sniperPair.ts
var DEFAULT_SNIPER_STRATEGY_SETTINGS = {
  strategyMode: "CONSERVATIVE",
  confirmationTimeframeSeconds: 300,
  wickRejectionThreshold: 0.28,
  momentumConfirmation: false,
  stopLossMethod: "setup_wick",
  target1RewardRisk: 1,
  target2RewardRisk: 2,
  cooldownSeconds: 900,
  brokeragePerOrderRs: 30,
  slippagePoints: 0.1,
  touchTolerancePoints: 0.5,
  touchTolerancePercent: 0.02,
  wickBasedTouch: true,
  candleCloseConfirmation: true,
  confirmationCandleHighBreakout: true,
  reclaimRequiresClose: true,
  oppositeMomentumConfirmation: true,
  stopLossBufferPoints: 0.25,
  rewardRisk: 2,
  trailingStopLoss: false,
  trailingStopBufferPoints: 0.5,
  duplicateSignalCooldownBars: 3,
  maximumDailyTrades: 5,
  maximumDailyLossRs: 3e3
};
function resolveSniperStrategySettings(input, compatibilityTouchPoints) {
  const settings = { ...DEFAULT_SNIPER_STRATEGY_SETTINGS, ...input };
  if (compatibilityTouchPoints !== void 0) settings.touchTolerancePoints = compatibilityTouchPoints;
  const numeric = [settings.touchTolerancePoints, settings.touchTolerancePercent, settings.stopLossBufferPoints, settings.rewardRisk, settings.trailingStopBufferPoints, settings.duplicateSignalCooldownBars, settings.maximumDailyTrades, settings.maximumDailyLossRs, settings.confirmationTimeframeSeconds, settings.wickRejectionThreshold, settings.target1RewardRisk, settings.target2RewardRisk, settings.cooldownSeconds, settings.brokeragePerOrderRs, settings.slippagePoints];
  if (!["AGGRESSIVE", "BALANCED", "CONSERVATIVE"].includes(settings.strategyMode) || !["setup_wick", "sniper_level", "fixed_buffer"].includes(settings.stopLossMethod) || numeric.some((value) => !Number.isFinite(value) || value < 0) || settings.rewardRisk < 0.5 || settings.maximumDailyTrades < 1 || settings.wickRejectionThreshold > 1 || settings.confirmationTimeframeSeconds <= 0 || settings.target2RewardRisk < settings.target1RewardRisk) {
    throw new Error("SNIPER settings contain invalid numeric values.");
  }
  return settings;
}
var IST_OFFSET_SECONDS2 = 5.5 * 60 * 60;
var ENTRY_TYPES = /* @__PURE__ */ new Set([
  "SNIPER_BREAKOUT",
  "SNIPER_RECLAIM",
  "SNIPER_SUPPORT_BOUNCE",
  "SNIPER_BEAR_TRAP",
  "MOMENTUM_TRANSFER"
]);
function istDateKey(timeSeconds) {
  return new Date((timeSeconds + IST_OFFSET_SECONDS2) * 1e3).toISOString().slice(0, 10);
}
function validCandle(candle) {
  return Number.isFinite(candle.time) && Number.isFinite(candle.open) && Number.isFinite(candle.high) && Number.isFinite(candle.low) && Number.isFinite(candle.close) && Number.isFinite(candle.volume) && candle.open > 0 && candle.high > 0 && candle.low > 0 && candle.close > 0 && candle.volume >= 0 && candle.high >= Math.max(candle.open, candle.close, candle.low) && candle.low <= Math.min(candle.open, candle.close, candle.high);
}
function validateSeries(candles, name) {
  let previous = -Infinity;
  for (const candle of candles) {
    if (!validCandle(candle)) return `${name} has an invalid OHLCV candle.`;
    if (candle.time <= previous) return `${name} timestamps are not strictly increasing.`;
    previous = candle.time;
  }
  return null;
}
function expectedContract(series, input, side) {
  return series.symbol === input.symbol && series.strike === input.strike && series.expiry === input.expiry && series.optionType === side && /^(NSE_FO|BSE_FO)\|[A-Za-z0-9 _-]+$/.test(series.instrumentKey) && series.lotSize > 0;
}
function synchronizeSniperPair(input) {
  const source = input.ce.source === "upstox_live" && input.pe.source === "upstox_live" ? "upstox_live" : input.ce.source === "fixture" || input.pe.source === "fixture" ? "fixture" : "historical";
  const fail = (reason, commonBars = 0, droppedUnalignedBars = 0) => ({
    readiness: { ready: false, reason, commonBars, droppedUnalignedBars, source },
    bars: []
  });
  if (!Number.isFinite(input.sniperLevel) || input.sniperLevel <= 0) return fail("SNIPPER level is unavailable.");
  const expiryDate = /* @__PURE__ */ new Date(`${input.expiry}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiry) || !Number.isFinite(expiryDate.getTime()) || expiryDate.toISOString().slice(0, 10) !== input.expiry) return fail("Selected expiry is invalid.");
  if (input.touchTolerance !== void 0 && (!Number.isFinite(input.touchTolerance) || input.touchTolerance < 0)) return fail("Touch tolerance must be zero or greater.");
  try {
    resolveSniperStrategySettings(input.settings, input.touchTolerance);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "SNIPER settings are invalid.");
  }
  if (!Number.isFinite(input.timeframeSeconds) || input.timeframeSeconds <= 0 || !Number.isFinite(input.asOfSeconds)) return fail("Invalid timeframe or clock.");
  if (!expectedContract(input.ce, input, "CE") || !expectedContract(input.pe, input, "PE")) return fail("CE and PE keys must match the selected symbol, strike and expiry.");
  if (input.ce.instrumentKey === input.pe.instrumentKey) return fail("CE and PE instrument keys must be different.");
  if (input.underlying.symbol !== input.symbol) return fail("Underlying candles do not match the selected symbol.");
  if (input.underlying.source === "modelled_from_spot") return fail("Real underlying candles are required; generated spot candles are not eligible.");
  if (input.ce.source === "modelled_from_spot" || input.pe.source === "modelled_from_spot") return fail("Real CE and PE option candles are required; modelled premium candles are not eligible.");
  for (const [name, candles] of [["CE", input.ce.candles], ["PE", input.pe.candles], ["underlying", input.underlying.candles]]) {
    const error = validateSeries(candles, name);
    if (error) return fail(error);
  }
  const interval = input.timeframeSeconds;
  const completed = (candles) => candles.filter((candle) => candle.time + interval <= input.asOfSeconds);
  const ce = completed(input.ce.candles);
  const pe = completed(input.pe.candles);
  const underlying = completed(input.underlying.candles);
  const peByTime = new Map(pe.map((candle) => [candle.time, candle]));
  const underByTime = new Map(underlying.map((candle) => [candle.time, candle]));
  const bars = ce.flatMap((ceCandle) => {
    const peCandle = peByTime.get(ceCandle.time);
    const underlyingCandle = underByTime.get(ceCandle.time);
    return peCandle && underlyingCandle ? [{ time: ceCandle.time, ce: ceCandle, pe: peCandle, underlying: underlyingCandle }] : [];
  });
  if (bars.length < 2) return fail("Need at least two completed, timestamp-aligned CE, PE and underlying candles.", bars.length, ce.length + pe.length + underlying.length - bars.length * 3);
  const latestCompletedTime = bars[bars.length - 1].time;
  const maxStale = input.maxStaleSeconds;
  if (maxStale !== void 0 && input.asOfSeconds - (latestCompletedTime + interval) > maxStale) {
    return fail("Synchronized option candles are stale.", bars.length, ce.length + pe.length + underlying.length - bars.length * 3);
  }
  return {
    readiness: {
      ready: true,
      reason: "CE, PE and underlying candles are validated and synchronized.",
      commonBars: bars.length,
      droppedUnalignedBars: ce.length + pe.length + underlying.length - bars.length * 3,
      latestCompletedTime,
      source
    },
    bars
  };
}
function movementPct(candles, index, bars = 3) {
  const startIndex = Math.max(0, index - bars);
  const start = candles[startIndex]?.close;
  const end = candles[index]?.close;
  return start && end ? (end - start) / start * 100 : 0;
}
function lowerWickRatio(candle) {
  const range = Math.max(0.01, candle.high - candle.low);
  return (Math.min(candle.open, candle.close) - candle.low) / range;
}
function upperWickRatio(candle) {
  const range = Math.max(0.01, candle.high - candle.low);
  return (candle.high - Math.max(candle.open, candle.close)) / range;
}
function analyzeSniperPair(input) {
  const settings = resolveSniperStrategySettings(input.settings, input.touchTolerance);
  if (settings.strategyMode === "CONSERVATIVE") settings.oppositeMomentumConfirmation = true;
  const synchronized = synchronizeSniperPair(input);
  const lifecycle = { CE: "WATCHING", PE: "WATCHING" };
  if (!synchronized.readiness.ready) return { readiness: synchronized.readiness, bars: synchronized.bars, timeframeSeconds: input.timeframeSeconds, strategyMode: settings.strategyMode, lifecycle, signals: [] };
  const signals = [];
  const emitted = /* @__PURE__ */ new Set();
  const previousClose = { CE: null, PE: null };
  const brokenBelow = { CE: false, PE: false };
  const activeEntry = { CE: null, PE: null };
  const pendingConfirmation = { CE: null, PE: null };
  const lastSignalIndex = /* @__PURE__ */ new Map();
  let sessionDate = "";
  let activeSniperLevel = input.sniperLevel;
  const emit = (bar, index, side, type, bias, reason, stop, timing) => {
    const candle = side === "CE" ? bar.ce : bar.pe;
    const oppositeSide = side === "CE" ? "PE" : "CE";
    const opposite = oppositeSide === "CE" ? bar.ce : bar.pe;
    const oppositeBars = synchronized.bars.map((item) => oppositeSide === "CE" ? item.ce : item.pe);
    const transferPct = movementPct(oppositeBars, index, 3);
    const oppositePrior = oppositeBars[index - 1];
    const momentumWeakening = Boolean(oppositePrior && (transferPct > 2 && opposite.close < oppositePrior.close || transferPct < -2 && opposite.close > oppositePrior.close));
    const setupId = `${input.symbol}:${input.expiry}:${input.strike}:${side}:${bar.time}`;
    const id = `${setupId}:${type}`;
    if (emitted.has(id)) return;
    const cooldownKey = `${side}:${type}`;
    const lastIndex = lastSignalIndex.get(cooldownKey);
    if (lastIndex !== void 0 && index - lastIndex <= settings.duplicateSignalCooldownBars) return;
    emitted.add(id);
    lastSignalIndex.set(cooldownKey, index);
    const risk = Math.max(0.05, candle.close - stop);
    const target = bias === "bullish" ? Number((candle.close + risk * settings.rewardRisk).toFixed(2)) : 0;
    const candleOpenTime = bar.time;
    const candleCloseTime = bar.time + input.timeframeSeconds;
    const confirmationTime = candleCloseTime;
    signals.push({
      id,
      setupId,
      type,
      lifecycle: type === "SNIPER_INVALIDATED" ? "INVALIDATED" : bias === "bullish" ? "ENTRY_ELIGIBLE" : "EXITED",
      symbol: input.symbol,
      strike: input.strike,
      expiry: input.expiry,
      optionType: side,
      instrumentKey: side === "CE" ? input.ce.instrumentKey : input.pe.instrumentKey,
      timestamp: confirmationTime,
      setupDetectedAt: timing?.setupDetectedAt ?? confirmationTime,
      setupCandleOpenTime: timing?.setupCandleOpenTime ?? bar.time,
      candleTime: bar.time,
      candleOpenTime,
      candleCloseTime,
      sniperTouchedAt: timing?.sniperTouchedAt ?? (candle.low <= activeSniperLevel && candle.high >= activeSniperLevel ? confirmationTime : void 0),
      reclaimDetectedAt: timing?.reclaimDetectedAt ?? (type === "SNIPER_RECLAIM" ? confirmationTime : void 0),
      confirmationTime,
      entryEligibleAt: confirmationTime,
      confirmationDelaySeconds: Math.max(0, confirmationTime - (timing?.setupDetectedAt ?? confirmationTime)),
      provisional: false,
      timeframeSeconds: input.timeframeSeconds,
      barIndex: index,
      sniperLevel: activeSniperLevel,
      triggerPrice: candle.close,
      confirmationReason: reason,
      invalidationLevel: stop,
      target1Price: Number((candle.close + risk * settings.target1RewardRisk).toFixed(2)),
      targetPrice: target,
      bias,
      oppositeOption: { optionType: oppositeSide, close: opposite.close, changePct3Bars: Number(transferPct.toFixed(2)), momentumWeakening, lifecycle: "WATCHING" },
      underlyingClose: bar.underlying.close
    });
    if (ENTRY_TYPES.has(type) && bias === "bullish") {
      activeEntry[side] = { stop, target };
    }
  };
  const submitCandidate = (bar, index, side, type, reason, stop) => {
    const candle = side === "CE" ? bar.ce : bar.pe;
    const tolerance = Math.max(settings.touchTolerancePoints, activeSniperLevel * settings.touchTolerancePercent / 100);
    const selectedStop = settings.stopLossMethod === "sniper_level" ? Number((activeSniperLevel - Math.max(tolerance, settings.stopLossBufferPoints)).toFixed(2)) : settings.stopLossMethod === "fixed_buffer" ? Number((candle.close - settings.stopLossBufferPoints).toFixed(2)) : stop;
    if (settings.momentumConfirmation && !transferContext(index, side).confirmed) return;
    if (settings.strategyMode === "CONSERVATIVE" && ["SNIPER_BREAKOUT", "SNIPER_RECLAIM", "SNIPER_SUPPORT_BOUNCE", "SNIPER_BEAR_TRAP", "MOMENTUM_TRANSFER"].includes(type)) {
      pendingConfirmation[side] = { type, reason, stop: selectedStop, referenceHigh: candle.high, index };
      lifecycle[side] = "CONFIRMATION_PENDING";
      return;
    }
    emit(bar, index, side, type, "bullish", reason, selectedStop);
  };
  const transferContext = (index, side) => {
    const oppositeSide = side === "CE" ? "PE" : "CE";
    const ownCandles = synchronized.bars.map((item) => side === "CE" ? item.ce : item.pe);
    const oppositeCandles = synchronized.bars.map((item) => oppositeSide === "CE" ? item.ce : item.pe);
    const oppositePct = movementPct(oppositeCandles, index, 3);
    const ownPct = movementPct(ownCandles, index, 3);
    const oppositePrior = oppositeCandles[index - 1];
    const ownPrior = ownCandles[index - 1];
    return {
      confirmed: oppositePrior !== void 0 && ownPrior !== void 0 && ownPct > 2 && ownCandles[index].close > ownPrior.close && oppositeCandles[index].close < oppositePrior.close,
      reason: `${side} gained ${ownPct.toFixed(1)}% over three bars and closed higher while ${oppositeSide} rolled over.`
    };
  };
  for (let index = 0; index < synchronized.bars.length; index++) {
    const bar = synchronized.bars[index];
    const currentSession = istDateKey(bar.time);
    const sniperLevel = input.sniperLevelsBySession ? input.sniperLevelsBySession[currentSession] : input.sniperLevel;
    if (!Number.isFinite(sniperLevel) || sniperLevel <= 0) continue;
    activeSniperLevel = sniperLevel;
    if (currentSession !== sessionDate) {
      sessionDate = currentSession;
      lastSignalIndex.clear();
      lifecycle.CE = "WATCHING";
      lifecycle.PE = "WATCHING";
      brokenBelow.CE = false;
      brokenBelow.PE = false;
      activeEntry.CE = null;
      activeEntry.PE = null;
      pendingConfirmation.CE = null;
      pendingConfirmation.PE = null;
      previousClose.CE = null;
      previousClose.PE = null;
    }
    for (const side of ["CE", "PE"]) {
      if (settings.strategyMode === "AGGRESSIVE") {
        if (index === synchronized.bars.length - 1) {
          const tick = input.liveTicks?.[side];
          const raw = (side === "CE" ? input.ce.candles : input.pe.candles).filter((item) => item.time + input.timeframeSeconds > input.asOfSeconds).at(-1);
          const freshness = Math.min(5, input.maxStaleSeconds ?? 5);
          const tolerance2 = Math.max(settings.touchTolerancePoints, sniperLevel * settings.touchTolerancePercent / 100);
          const fresh = Boolean(tick && raw && tick.time <= input.asOfSeconds && input.asOfSeconds - tick.time <= freshness);
          const touched2 = Boolean(raw && raw.low <= sniperLevel + tolerance2 && raw.high >= sniperLevel - tolerance2);
          const reclaimed = Boolean(fresh && touched2 && tick.price > sniperLevel + tolerance2);
          const failedIntrabarReclaim = Boolean(fresh && touched2 && raw.high > sniperLevel + tolerance2 && tick.price < sniperLevel - tolerance2);
          const earlyWarning = Boolean(fresh && touched2 && Math.abs(tick.price - sniperLevel) <= tolerance2 * 2 && !reclaimed);
          if (fresh && raw && tick && (reclaimed || failedIntrabarReclaim || earlyWarning)) {
            const oppositeSide = side === "CE" ? "PE" : "CE";
            const oppositeBar = side === "CE" ? bar.pe : bar.ce;
            const setupId = `${input.symbol}:${input.expiry}:${input.strike}:${side}:${raw.time}`;
            const type = failedIntrabarReclaim ? "SNIPER_INVALIDATED" : reclaimed ? "SNIPER_RECLAIM" : "SNIPER_SUPPORT_BOUNCE";
            const id = `${setupId}:${type}:LIVE`;
            if (!emitted.has(id)) {
              emitted.add(id);
              const stop = Number((raw.low - Math.max(tolerance2, settings.stopLossBufferPoints)).toFixed(2));
              signals.push({
                id,
                setupId,
                type,
                lifecycle: failedIntrabarReclaim ? "INVALIDATED" : reclaimed ? "RECLAIM_DETECTED" : "EARLY_WARNING",
                symbol: input.symbol,
                strike: input.strike,
                expiry: input.expiry,
                optionType: side,
                instrumentKey: side === "CE" ? input.ce.instrumentKey : input.pe.instrumentKey,
                timestamp: tick.time,
                setupDetectedAt: tick.time,
                setupCandleOpenTime: raw.time,
                candleTime: raw.time,
                candleOpenTime: raw.time,
                candleCloseTime: raw.time + input.timeframeSeconds,
                sniperTouchedAt: tick.time,
                reclaimDetectedAt: reclaimed ? tick.time : void 0,
                confirmationDelaySeconds: 0,
                provisional: !failedIntrabarReclaim,
                timeframeSeconds: input.timeframeSeconds,
                barIndex: index,
                sniperLevel,
                triggerPrice: tick.price,
                confirmationReason: failedIntrabarReclaim ? `Live ${side} quote fell back below SNIPER after the forming candle crossed above it; the intrabar setup is invalidated.` : reclaimed ? `Live ${side} quote reclaimed SNIPER after the forming candle traded into the touch zone; provisional until candle confirmation.` : `Live ${side} quote is within the configured SNIPER touch zone; early warning only, waiting for reclaim or rejection.`,
                invalidationLevel: stop,
                target1Price: Number((tick.price + Math.max(0.05, tick.price - stop) * settings.target1RewardRisk).toFixed(2)),
                targetPrice: Number((tick.price + Math.max(0.05, tick.price - stop) * settings.rewardRisk).toFixed(2)),
                bias: "bullish",
                oppositeOption: { optionType: oppositeSide, close: oppositeBar.close, changePct3Bars: movementPct(synchronized.bars.map((item) => oppositeSide === "CE" ? item.ce : item.pe), index, 3), momentumWeakening: false, lifecycle: "WATCHING" },
                underlyingClose: bar.underlying.close
              });
            }
          }
          if (fresh && raw && (reclaimed || failedIntrabarReclaim || earlyWarning)) continue;
        }
      }
      const candle = side === "CE" ? bar.ce : bar.pe;
      const priorClose = previousClose[side];
      const tolerance = Math.max(settings.touchTolerancePoints, sniperLevel * settings.touchTolerancePercent / 100);
      const touched = candle.low <= sniperLevel + tolerance && candle.high >= sniperLevel - tolerance;
      const lowerWick = lowerWickRatio(candle);
      const upperWick = upperWickRatio(candle);
      const closeAbove = settings.candleCloseConfirmation ? candle.close > sniperLevel + tolerance : candle.high > sniperLevel + tolerance;
      const closeBelow = settings.candleCloseConfirmation ? candle.close < sniperLevel - tolerance : candle.low < sniperLevel - tolerance;
      const trapSweep = Math.max(0.05, tolerance * 0.25);
      const sweptBelow = candle.low < sniperLevel - trapSweep;
      const sweptAbove = candle.high > sniperLevel + trapSweep;
      if (activeEntry[side]) {
        if (candle.low <= activeEntry[side].stop) {
          lifecycle[side] = "STOP_LOSS_HIT";
          emit(bar, index, side, "SNIPER_INVALIDATED", "bearish", "Confirmed premium setup crossed its invalidation level.", activeEntry[side].stop);
          activeEntry[side] = null;
          lifecycle[side] = "EXITED";
        } else if (candle.high >= activeEntry[side].target) {
          lifecycle[side] = "TARGET_2_HIT";
          activeEntry[side] = null;
        }
      }
      const pending = pendingConfirmation[side];
      if (pending) {
        const confirmed = settings.candleCloseConfirmation ? candle.close > pending.referenceHigh : candle.high > pending.referenceHigh;
        if (candle.low <= pending.stop || index - pending.index > 3) {
          pendingConfirmation[side] = null;
          lifecycle[side] = "INVALIDATED";
          emit(bar, index, side, "SNIPER_INVALIDATED", "bearish", candle.low <= pending.stop ? "Support or stop failed before the setup candle high was confirmed." : "Setup candle high was not confirmed within three completed candles.", pending.stop);
          previousClose[side] = candle.close;
          continue;
        }
        if (confirmed) {
          pendingConfirmation[side] = null;
          const momentum = transferContext(index, side);
          if (settings.strategyMode === "CONSERVATIVE" && settings.oppositeMomentumConfirmation && !momentum.confirmed) {
            previousClose[side] = candle.close;
            continue;
          }
          const pendingDetectedAt = synchronized.bars[pending.index].time + input.timeframeSeconds;
          emit(bar, index, side, pending.type, "bullish", `${pending.reason} Confirmation candle ${settings.candleCloseConfirmation ? "closed above" : "traded above"} the setup high at ${pending.referenceHigh.toFixed(2)}.${settings.oppositeMomentumConfirmation ? ` ${momentum.reason}` : ""}`, pending.stop, { setupDetectedAt: pendingDetectedAt, setupCandleOpenTime: synchronized.bars[pending.index].time, sniperTouchedAt: pendingDetectedAt, reclaimDetectedAt: pending.type === "SNIPER_RECLAIM" ? pendingDetectedAt : void 0 });
          lifecycle[side] = "ENTRY_ELIGIBLE";
          previousClose[side] = candle.close;
          continue;
        }
        previousClose[side] = candle.close;
        continue;
      }
      if (touched && lifecycle[side] === "WATCHING") lifecycle[side] = "SNIPER_TOUCHED";
      else if (!touched && Math.abs(candle.close - sniperLevel) <= tolerance * 3 && lifecycle[side] === "WATCHING") lifecycle[side] = "APPROACHING_SNIPER";
      if (closeBelow) brokenBelow[side] = true;
      if (touched && sweptBelow && closeAbove && (!settings.wickBasedTouch || lowerWick >= settings.wickRejectionThreshold)) {
        lifecycle[side] = "FALSE_BREAKOUT";
        const stop = Number((candle.low - Math.max(tolerance, settings.stopLossBufferPoints)).toFixed(2));
        submitCandidate(bar, index, side, "SNIPER_BEAR_TRAP", `Premium swept ${sniperLevel.toFixed(2)} support and recovered${settings.wickBasedTouch ? ` with a ${Math.round(lowerWick * 100)}% lower wick` : ""}.`, stop);
        const transfer = transferContext(index, side);
        if (transfer.confirmed) submitCandidate(bar, index, side, "MOMENTUM_TRANSFER", transfer.reason, stop);
        if (!settings.confirmationCandleHighBreakout) lifecycle[side] = "ENTRY_ELIGIBLE";
        brokenBelow[side] = false;
      } else if (brokenBelow[side] && (settings.reclaimRequiresClose ? candle.close > sniperLevel + tolerance : closeAbove)) {
        lifecycle[side] = "RECLAIM_DETECTED";
        submitCandidate(bar, index, side, "SNIPER_RECLAIM", "Completed candle reclaimed SNIPER after a confirmed close below support.", Number((candle.low - Math.max(tolerance, settings.stopLossBufferPoints)).toFixed(2)));
        if (!settings.confirmationCandleHighBreakout) lifecycle[side] = "ENTRY_ELIGIBLE";
        brokenBelow[side] = false;
      } else if (touched && closeAbove && lowerWick >= settings.wickRejectionThreshold) {
        lifecycle[side] = "CONFIRMATION_PENDING";
        const oppositeSide = side === "CE" ? "PE" : "CE";
        const oppositeCandles = synchronized.bars.map((item) => oppositeSide === "CE" ? item.ce : item.pe);
        const oppositePct = movementPct(oppositeCandles, index, 3);
        const oppositePrior = oppositeCandles[index - 1];
        const transferConfirmed = oppositePrior !== void 0 && oppositePct > 2 && oppositeCandles[index].close < oppositePrior.close;
        if (transferConfirmed && settings.momentumConfirmation) {
          emit(bar, index, side, "MOMENTUM_TRANSFER", "bullish", `${oppositeSide} had gained ${oppositePct.toFixed(1)}% over three bars and is fading while ${side} rejected SNIPPER support.`, Number((candle.low - tolerance).toFixed(2)));
        }
        emit(bar, index, side, "SNIPER_SUPPORT_BOUNCE", "bullish", `Completed candle touched SNIPPER support and recovered with a ${Math.round(lowerWick * 100)}% lower wick.`, Number((candle.low - tolerance).toFixed(2)));
        lifecycle[side] = "ENTRY_ELIGIBLE";
      } else if (priorClose !== null && priorClose <= sniperLevel + tolerance && closeAbove) {
        lifecycle[side] = "BREAKOUT_DETECTED";
        emit(bar, index, side, "SNIPER_BREAKOUT", "bullish", "Completed candle closed above SNIPPER; entry is considered from the next candle open in replay.", Number((sniperLevel - tolerance).toFixed(2)));
        lifecycle[side] = "ENTRY_ELIGIBLE";
      } else if (touched && sweptAbove && closeBelow && upperWick >= 0.18) {
        lifecycle[side] = "FALSE_BREAKOUT";
        emit(bar, index, side, "SNIPER_BULL_TRAP", "bearish", "Premium swept above SNIPPER and closed back below it with upper-wick rejection.", Number((candle.high + tolerance).toFixed(2)));
        emit(bar, index, side, "SNIPER_RESISTANCE_REJECTION", "bearish", "Completed candle rejected the SNIPPER level as resistance.", Number((candle.high + tolerance).toFixed(2)));
        lifecycle[side] = "EXITED";
      } else if (touched && closeBelow && upperWick >= 0.28) {
        lifecycle[side] = "CONFIRMATION_PENDING";
        emit(bar, index, side, "SNIPER_RESISTANCE_REJECTION", "bearish", "Completed candle tested SNIPPER resistance and closed below with an upper-wick rejection.", Number((candle.high + tolerance).toFixed(2)));
        lifecycle[side] = "EXITED";
      } else if (priorClose !== null && priorClose >= sniperLevel - tolerance && closeBelow) {
        lifecycle[side] = "BREAKOUT_DETECTED";
        emit(bar, index, side, "SNIPER_BREAKOUT", "bearish", "Completed candle broke below SNIPPER; no long-premium entry is generated.", Number((sniperLevel + tolerance).toFixed(2)));
        lifecycle[side] = "INVALIDATED";
      }
      previousClose[side] = candle.close;
    }
  }
  return { readiness: synchronized.readiness, bars: synchronized.bars, timeframeSeconds: input.timeframeSeconds, strategyMode: settings.strategyMode, lifecycle, signals };
}

// src/engine/sniperPositionManager.ts
var DEFAULT_POSITION_MANAGEMENT_CONFIG = {
  policy: "ORIGINAL_FIXED",
  reversalPolicy: "HOLD_EXISTING",
  lotSize: 65,
  lots: 1,
  brokeragePerOrderRs: 30,
  slippagePoints: 0.1,
  target1RewardRisk: 1,
  target2RewardRisk: 2,
  breakEvenAtR: 1,
  trailingBufferPoints: 1,
  atrPeriod: 5,
  atrMultiplier: 1.5,
  swingLookback: 3,
  maxHoldingBars: 24,
  maximumDailyTrades: 5,
  maximumDailyLossRs: 3e3,
  cooldownSeconds: 900
};
var ENTRY_TYPES2 = /* @__PURE__ */ new Set(["SNIPER_BREAKOUT", "SNIPER_RECLAIM", "SNIPER_SUPPORT_BOUNCE", "SNIPER_BEAR_TRAP", "MOMENTUM_TRANSFER"]);
var IST_OFFSET_SECONDS3 = 19800;
var sessionKey = (seconds) => new Date((seconds + IST_OFFSET_SECONDS3) * 1e3).toISOString().slice(0, 10);
function charges(entry, exit, quantity, brokerage, slippage) {
  const buy = entry * quantity;
  const sell = exit * quantity;
  const exchange = (buy + sell) * 3553e-7;
  const sebi = (buy + sell) * 1e-6;
  const stamp = buy * 3e-5;
  const stt = sell * 15e-4;
  const gst = (brokerage + exchange + sebi) * 0.18;
  return { brokerage, slippage, statutory: exchange + sebi + stamp + stt + gst };
}
function costAdjustedBreakEvenTrigger(entryExecutionPrice, quantity, brokeragePerOrderRs, slippagePoints) {
  const entryRaw = entryExecutionPrice - slippagePoints;
  let low = entryExecutionPrice;
  let high = entryExecutionPrice * 2 + 100;
  for (let iteration = 0; iteration < 60; iteration++) {
    const trigger = (low + high) / 2;
    const exitExecutionPrice = Math.max(0.05, trigger - slippagePoints);
    const costs = charges(entryExecutionPrice, exitExecutionPrice, quantity, brokeragePerOrderRs * 2, slippagePoints * quantity * 2);
    const pnl = (exitExecutionPrice - entryRaw) * quantity - costs.brokerage - costs.slippage - costs.statutory;
    if (pnl >= 0) high = trigger;
    else low = trigger;
  }
  return Number(high.toFixed(2));
}
function trueRange(candles, index) {
  const candle = candles[index];
  const previousClose = candles[index - 1]?.close ?? candle.close;
  return Math.max(candle.high - candle.low, Math.abs(candle.high - previousClose), Math.abs(candle.low - previousClose));
}
function atr(candles, index, period) {
  const start = Math.max(1, index - period + 1);
  const values = Array.from({ length: index - start + 1 }, (_, offset) => trueRange(candles, start + offset));
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : trueRange(candles, index);
}
function manageSniperPositions(result, config, forward) {
  if (forward?.state?.position && forward.state.configurationSnapshot) config = forward.state.configurationSnapshot;
  const numericConfig = [config.lotSize, config.lots ?? 1, config.brokeragePerOrderRs, config.slippagePoints, config.target1RewardRisk, config.target2RewardRisk, config.breakEvenAtR, config.trailingBufferPoints, config.atrPeriod, config.atrMultiplier, config.swingLookback, config.maxHoldingBars, config.maximumDailyTrades, config.maximumDailyLossRs, config.cooldownSeconds];
  if (numericConfig.some((value) => !Number.isFinite(value) || value < 0) || config.target2RewardRisk < config.target1RewardRisk || config.maximumDailyTrades < 1) throw new Error("Position management settings are invalid.");
  if (!result.readiness.ready || result.bars.length < 2) return {
    trades: [],
    events: [],
    openPosition: null,
    netPnlRs: 0,
    grossPnlRs: 0,
    maxDrawdownRs: 0,
    winRatePct: 0,
    totalBrokerageRs: 0,
    totalSlippageRs: 0,
    totalStatutoryChargesRs: 0,
    blockedSignals: [],
    note: result.readiness.reason
  };
  if (result.strategyMode === "AGGRESSIVE") return {
    trades: [],
    events: [],
    openPosition: null,
    netPnlRs: 0,
    grossPnlRs: 0,
    maxDrawdownRs: 0,
    winRatePct: 0,
    totalBrokerageRs: 0,
    totalSlippageRs: 0,
    totalStatutoryChargesRs: 0,
    blockedSignals: [],
    note: "Aggressive 5-minute OHLC management is unavailable; granular tick replay is required."
  };
  const quantity = Math.max(1, Math.floor(config.lotSize)) * Math.max(1, Math.floor(config.lots ?? 1));
  const slip = Math.max(0, config.slippagePoints);
  const signalsByBar = /* @__PURE__ */ new Map();
  for (const signal of result.signals) {
    if (!signal.provisional && ENTRY_TYPES2.has(signal.type) && signal.bias === "bullish") {
      signalsByBar.set(signal.barIndex, [...signalsByBar.get(signal.barIndex) ?? [], signal]);
    }
  }
  const trades = [];
  const events = [];
  const blockedSignals = [];
  const consumedSignalIds = /* @__PURE__ */ new Set();
  let position = forward?.state?.position ?? null;
  const getPosition = () => position;
  let scheduledExit = forward?.state?.scheduledExit ?? null;
  let scheduledEntry = forward?.state?.scheduledEntry ?? null;
  let lastEntryTime = forward?.state?.lastEntryTime ?? -Infinity;
  let currentDay = forward?.state?.sessionDate ?? "";
  let dailyTrades = forward?.state?.dailyTrades ?? 0;
  let dailyNet = forward?.state?.dailyNet ?? 0;
  const processedSignalIds = new Set(forward?.state?.processedSignalIds ?? []);
  let lastProcessedCandleTime = forward?.state?.lastProcessedCandleTime ?? (forward ? result.bars.at(-1)?.time ?? 0 : 0);
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  const closePosition = (index, rawExit, reason, exactExitTime) => {
    if (!position) return;
    const exitTime = exactExitTime ?? result.bars[index].time;
    const executionExit = Math.max(0.05, rawExit - slip);
    const brokerage = config.brokeragePerOrderRs * 2;
    const slippage = slip * quantity * 2;
    const cost = charges(position.entryPrice, executionExit, quantity, brokerage, slippage);
    const gross = (rawExit - position.entryRaw) * quantity;
    const net = gross - brokerage - slippage - cost.statutory;
    const event = { kind: reason === "OPPOSITE_REVERSAL" ? "REVERSAL_EXIT" : reason === "OWN_INVALIDATION" ? "INVALIDATION" : "EXIT", time: exitTime, price: executionExit, reason: `Position closed: ${reason.toLowerCase().replaceAll("_", " ")}.` };
    position.events.push(event);
    events.push(event);
    trades.push({
      signalId: position.signal.id,
      side: position.side,
      entryTime: position.entryTime,
      exitTime,
      entryPrice: Number(position.entryPrice.toFixed(2)),
      exitPrice: Number(executionExit.toFixed(2)),
      initialStop: Number(position.initialStop.toFixed(2)),
      finalStop: Number(position.stop.toFixed(2)),
      target1: Number(position.target1.toFixed(2)),
      target2: Number(position.target2.toFixed(2)),
      quantity,
      exitReason: reason,
      target1Reached: position.target1Reached,
      grossPnlRs: Number(gross.toFixed(2)),
      brokerageRs: Number(brokerage.toFixed(2)),
      slippageRs: Number(slippage.toFixed(2)),
      statutoryChargesRs: Number(cost.statutory.toFixed(2)),
      netPnlRs: Number(net.toFixed(2)),
      mfePoints: Number(position.mfe.toFixed(2)),
      maePoints: Number(position.mae.toFixed(2)),
      stopChanges: position.stopChanges,
      events: position.events
    });
    equity += net;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
    dailyNet += net;
    position = null;
  };
  const closeForwardAtQuote = (index, reason) => {
    if (!forward || !position) return false;
    const quote = forward.quotes[position.side];
    if (!quote || quote.source !== "upstox_live" || !quote.fresh || !Number.isFinite(quote.price) || quote.price <= 0 || quote.time <= position.entryTime || quote.time > forward.nowSeconds + 5 || scheduledExit?.signal && quote.time < (scheduledExit.signal.confirmationTime ?? scheduledExit.signal.candleCloseTime)) {
      scheduledExit = { reason, ...scheduledExit?.signal ? { signal: scheduledExit.signal } : {} };
      return false;
    }
    closePosition(index, quote.price, reason, quote.time);
    return true;
  };
  const openPosition = (signal, index, isScheduledReversal = false) => {
    if (processedSignalIds.has(signal.id) && !isScheduledReversal) return false;
    processedSignalIds.add(signal.id);
    const bar = result.bars[index];
    const candle = signal.optionType === "CE" ? bar.ce : bar.pe;
    let rawEntry = candle.open;
    let entryTime = bar.time;
    if (forward && forward.replaySignalIds.has(signal.id)) {
      const recorded = forward.replayEntryOverrides?.get(signal.id);
      if (recorded && Number.isFinite(recorded.executionPrice) && recorded.executionPrice > 0) {
        rawEntry = recorded.executionPrice - slip;
        entryTime = recorded.time;
      }
    } else if (forward) {
      const quote = forward.quotes[signal.optionType];
      const confirmedAt = signal.confirmationTime ?? signal.candleCloseTime;
      if (!forward.allowNewEntries) {
        blockedSignals.push({ signalId: signal.id, time: forward.nowSeconds, reason: "Paper engine is disarmed; signal is recorded but entry is blocked." });
        return false;
      }
      if (!quote || quote.source !== "upstox_live" || !quote.fresh || !Number.isFinite(quote.price) || quote.price <= 0) {
        blockedSignals.push({ signalId: signal.id, time: forward.nowSeconds, reason: "A fresh validated Upstox option quote is required; estimated or stale premium is not eligible." });
        return false;
      }
      const age = quote.time - confirmedAt;
      const staleWhenWorkerStarted = forward.workerStartedAt !== void 0 && confirmedAt + forward.maximumSignalAgeSeconds < forward.workerStartedAt;
      if (staleWhenWorkerStarted || age < 0 || age > forward.maximumSignalAgeSeconds || quote.time > forward.nowSeconds + 5) {
        blockedSignals.push({ signalId: signal.id, time: forward.nowSeconds, reason: "Confirmed Sniper setup is stale or quote timestamp precedes signal availability." });
        return false;
      }
      rawEntry = quote.price;
      entryTime = quote.time;
    }
    const entry = rawEntry + slip;
    const initialStop = signal.invalidationLevel;
    if (entry <= initialStop) {
      blockedSignals.push({ signalId: signal.id, time: bar.time, reason: "Next-candle open was at or below the signal stop." });
      return false;
    }
    const entryDecisionTime = forward?.nowSeconds ?? bar.time;
    if (dailyTrades >= config.maximumDailyTrades || dailyNet <= -config.maximumDailyLossRs || entryDecisionTime - lastEntryTime < config.cooldownSeconds) {
      blockedSignals.push({ signalId: signal.id, time: bar.time, reason: dailyTrades >= config.maximumDailyTrades ? "Daily trade limit reached." : dailyNet <= -config.maximumDailyLossRs ? "Daily loss limit reached." : "Entry cooldown is active." });
      return false;
    }
    const risk = entry - initialStop;
    if (forward && !forward.replaySignalIds.has(signal.id)) {
      const riskReason = forward.riskCheck?.(signal, entry, quantity);
      if (riskReason) {
        blockedSignals.push({ signalId: signal.id, time: forward.nowSeconds, reason: riskReason });
        return false;
      }
    }
    const state = {
      signal,
      side: signal.optionType,
      entryIndex: index,
      barsHeld: 0,
      entryTime,
      entryRaw: rawEntry,
      entryPrice: entry,
      initialStop,
      stop: initialStop,
      stopReason: "STOP_LOSS",
      target1: entry + risk * config.target1RewardRisk,
      target2: Math.max(signal.targetPrice, entry + risk * config.target2RewardRisk),
      quantity,
      mfe: 0,
      mae: 0,
      maxHigh: entry,
      target1Reached: false,
      breakEvenActive: false,
      stopChanges: [],
      events: [],
      momentumDownBars: 0
    };
    const event = { kind: "ENTRY", time: entryTime, price: entry, reason: forward && !forward.replaySignalIds.has(signal.id) ? `Fresh Upstox option quote after confirmed ${signal.type}.` : `Next candle open after confirmed ${signal.type}.`, stopPrice: initialStop, signalId: signal.id };
    state.events.push(event);
    events.push(event);
    position = state;
    dailyTrades++;
    lastEntryTime = entryTime;
    return true;
  };
  const forwardStartIndex = forward?.state ? result.bars.findIndex((bar) => bar.time > forward.state.lastProcessedCandleTime) : result.bars.length;
  const startIndex = forward ? forwardStartIndex < 0 ? result.bars.length : forwardStartIndex : 0;
  for (let index = startIndex; index < result.bars.length; index++) {
    const bar = result.bars[index];
    lastProcessedCandleTime = Math.max(lastProcessedCandleTime, bar.time);
    const day = sessionKey(bar.time);
    if (currentDay && currentDay !== day && getPosition()) {
      if (forward) closeForwardAtQuote(index, "SESSION_CLOSE");
      else closePosition(index - 1, (getPosition().side === "CE" ? result.bars[index - 1].ce : result.bars[index - 1].pe).close, "SESSION_CLOSE", result.bars[index - 1].time + result.timeframeSeconds);
    }
    if (day !== currentDay) {
      currentDay = day;
      dailyTrades = 0;
      dailyNet = 0;
    }
    if (getPosition() && scheduledExit) {
      const pending = scheduledExit;
      const didClose = forward ? closeForwardAtQuote(index, pending.reason) : (closePosition(index, (getPosition().side === "CE" ? bar.ce : bar.pe).open, pending.reason), true);
      if (didClose) {
        if (pending.reason === "OPPOSITE_REVERSAL" && config.reversalPolicy === "EXIT_AND_REEVALUATE") scheduledEntry = pending.signal ?? null;
        scheduledExit = null;
      }
    }
    if (!getPosition()) {
      const scheduledId = scheduledEntry?.id;
      const candidates = [scheduledEntry, ...(signalsByBar.get(index - 1) ?? []).filter((item) => !consumedSignalIds.has(item.id) && !processedSignalIds.has(item.id))].filter((item) => Boolean(item));
      scheduledEntry = null;
      const seen = /* @__PURE__ */ new Set();
      for (const signal of candidates) {
        if (seen.has(signal.id)) continue;
        seen.add(signal.id);
        if (openPosition(signal, index, signal.id === scheduledId)) break;
      }
    }
    const activePosition = getPosition();
    if (!activePosition) continue;
    if (forward && activePosition.entryTime >= bar.time) continue;
    activePosition.barsHeld++;
    const candle = activePosition.side === "CE" ? bar.ce : bar.pe;
    const stopReason = activePosition.stopReason;
    if (candle.open <= activePosition.stop) {
      if (forward) closeForwardAtQuote(index, stopReason);
      else closePosition(index, candle.open, stopReason);
      continue;
    }
    if (candle.low <= activePosition.stop) {
      if (forward) closeForwardAtQuote(index, stopReason);
      else closePosition(index, activePosition.stop, stopReason, bar.time + result.timeframeSeconds);
      continue;
    }
    activePosition.maxHigh = Math.max(activePosition.maxHigh, candle.high);
    activePosition.mfe = Math.max(activePosition.mfe, activePosition.maxHigh - activePosition.entryPrice);
    activePosition.mae = Math.max(activePosition.mae, activePosition.entryPrice - candle.low);
    if (candle.high >= activePosition.target1 && !activePosition.target1Reached) {
      activePosition.target1Reached = true;
      const event = { kind: "TARGET_1", time: bar.time + result.timeframeSeconds, price: activePosition.target1, reason: "Target 1 was reached; one-lot position remains whole." };
      activePosition.events.push(event);
      events.push(event);
    }
    if (candle.high >= activePosition.target2) {
      const targetEvent = { kind: "TARGET_2", time: bar.time + result.timeframeSeconds, price: activePosition.target2, reason: "Target 2 reached; full one-lot position closed." };
      activePosition.events.push(targetEvent);
      events.push(targetEvent);
      if (forward) closeForwardAtQuote(index, "TARGET_2");
      else closePosition(index, activePosition.target2, "TARGET_2", bar.time + result.timeframeSeconds);
      continue;
    }
    const completedAt = bar.time + result.timeframeSeconds;
    const ownMomentumDown = index > 0 && candle.close < (activePosition.side === "CE" ? result.bars[index - 1].ce.close : result.bars[index - 1].pe.close);
    activePosition.momentumDownBars = ownMomentumDown ? activePosition.momentumDownBars + 1 : 0;
    if (activePosition.momentumDownBars === 2) {
      const event = { kind: "MOMENTUM_WARNING", time: completedAt, price: candle.close, reason: "Two completed closes show premium momentum deterioration." };
      activePosition.events.push(event);
      events.push(event);
    }
    if (config.policy === "REVERSAL_EXIT" && activePosition.momentumDownBars >= 2) scheduledExit = { reason: "MOMENTUM_DETERIORATION" };
    const nextStops = [];
    if (config.policy === "BREAK_EVEN" && !activePosition.breakEvenActive && activePosition.maxHigh >= activePosition.entryPrice + (activePosition.entryPrice - activePosition.initialStop) * config.breakEvenAtR) {
      nextStops.push({ value: costAdjustedBreakEvenTrigger(activePosition.entryPrice, quantity, config.brokeragePerOrderRs, slip), reason: "Cost-adjusted break-even activated.", kind: "BREAK_EVEN" });
    }
    if (config.policy === "TARGET_TRAIL" && activePosition.target1Reached) nextStops.push({ value: activePosition.maxHigh - config.trailingBufferPoints, reason: "Target 1 based trailing stop advanced.", kind: "STOP_MOVED" });
    const sideCandles = activePosition.side === "CE" ? result.bars.map((item) => item.ce) : result.bars.map((item) => item.pe);
    if (config.policy === "ATR_TRAIL") nextStops.push({ value: activePosition.maxHigh - atr(sideCandles, index, config.atrPeriod) * config.atrMultiplier, reason: "ATR trailing stop advanced from completed candle data.", kind: "STOP_MOVED" });
    if (config.policy === "SWING_LOW_TRAIL") {
      const start = Math.max(0, index - config.swingLookback + 1);
      const swingLow = Math.min(...sideCandles.slice(start, index + 1).map((item) => item.low));
      nextStops.push({ value: swingLow - config.trailingBufferPoints, reason: "Completed-candle swing-low stop advanced.", kind: "STOP_MOVED" });
    }
    for (const update of nextStops) {
      const newStop = Number(update.value.toFixed(2));
      if (newStop > activePosition.stop) {
        activePosition.stop = newStop;
        activePosition.breakEvenActive ||= update.kind === "BREAK_EVEN";
        activePosition.stopReason = update.kind === "BREAK_EVEN" ? "BREAK_EVEN" : "TRAILING_STOP";
        activePosition.stopChanges.push({ time: completedAt, price: newStop, reason: update.reason });
        const event = { kind: update.kind, time: completedAt, price: newStop, reason: update.reason, stopPrice: newStop };
        activePosition.events.push(event);
        events.push(event);
        if (candle.close <= newStop) scheduledExit = { reason: activePosition.stopReason };
      }
    }
    if (activePosition.barsHeld >= config.maxHoldingBars) scheduledExit = { reason: "MAX_HOLD" };
    const oppositeSignals = (signalsByBar.get(index) ?? []).filter((signal) => signal.optionType !== activePosition.side);
    if (oppositeSignals.length) {
      const opposite = oppositeSignals[0];
      consumedSignalIds.add(opposite.id);
      const warning = { kind: "OPPOSITE_SIGNAL", time: completedAt, price: opposite.triggerPrice, reason: `Confirmed ${opposite.optionType} signal while holding ${activePosition.side}.`, signalId: opposite.id };
      activePosition.events.push(warning);
      events.push(warning);
      if (config.reversalPolicy === "EXIT_ON_CONFIRMED_REVERSAL" || config.reversalPolicy === "EXIT_AND_REEVALUATE") scheduledExit = { reason: "OPPOSITE_REVERSAL", signal: opposite };
    }
    const explicitOwnInvalidation = result.signals.some((signal) => signal.optionType === activePosition.side && signal.type === "SNIPER_INVALIDATED" && signal.barIndex === index);
    const closeLostSniper = candle.close < activePosition.signal.sniperLevel;
    if (config.reversalPolicy === "EXIT_ON_OWN_INVALIDATION" && (explicitOwnInvalidation || closeLostSniper)) {
      const event = { kind: "INVALIDATION", time: completedAt, price: candle.close, reason: explicitOwnInvalidation ? "Own SNIPER setup invalidation signal confirmed." : "Completed premium close lost the setup SNIPER level." };
      activePosition.events.push(event);
      events.push(event);
      scheduledExit = { reason: "OWN_INVALIDATION" };
    }
    const markExec = Math.max(0.05, candle.close - slip);
    const markCost = charges(activePosition.entryPrice, markExec, quantity, config.brokeragePerOrderRs * 2, slip * quantity * 2);
    const markedNet = (candle.close - activePosition.entryRaw) * quantity - config.brokeragePerOrderRs * 2 - slip * quantity * 2 - markCost.statutory;
    if (dailyNet + markedNet <= -config.maximumDailyLossRs) scheduledExit = { reason: "DAILY_LOSS_LIMIT" };
  }
  if (forward && !getPosition() && result.bars.length) {
    const latestIndex = result.bars.length - 1;
    const latestSignals = (signalsByBar.get(latestIndex) ?? []).filter((signal) => !consumedSignalIds.has(signal.id) && !processedSignalIds.has(signal.id));
    for (const signal of latestSignals) if (openPosition(signal, latestIndex)) break;
  }
  if (forward && getPosition() && result.bars.length) {
    const latestIndex = result.bars.length - 1;
    const opposite = (signalsByBar.get(latestIndex) ?? []).find((signal) => signal.optionType !== getPosition().side && !processedSignalIds.has(signal.id));
    if (opposite) {
      processedSignalIds.add(opposite.id);
      const event = { kind: "OPPOSITE_SIGNAL", time: opposite.confirmationTime ?? opposite.candleCloseTime, price: opposite.triggerPrice, reason: `Confirmed ${opposite.optionType} signal while holding ${getPosition().side}.`, signalId: opposite.id };
      getPosition().events.push(event);
      events.push(event);
      if (config.reversalPolicy === "EXIT_ON_CONFIRMED_REVERSAL" || config.reversalPolicy === "EXIT_AND_REEVALUATE") {
        const heldQuote = forward.quotes[getPosition().side];
        const reversalQuote = forward.quotes[opposite.optionType];
        if (heldQuote?.fresh && heldQuote.source === "upstox_live" && heldQuote.time >= (opposite.confirmationTime ?? opposite.candleCloseTime) && heldQuote.time <= forward.nowSeconds + 5 && reversalQuote?.fresh && reversalQuote.source === "upstox_live") {
          closePosition(latestIndex, heldQuote.price, "OPPOSITE_REVERSAL", heldQuote.time);
          if (config.reversalPolicy === "EXIT_AND_REEVALUATE") openPosition(opposite, latestIndex, true);
        } else {
          scheduledExit = { reason: "OPPOSITE_REVERSAL", signal: opposite };
        }
      }
    }
  }
  if (forward && getPosition() && scheduledExit) {
    const pending = scheduledExit;
    if (closeForwardAtQuote(Math.max(0, result.bars.length - 1), pending.reason)) {
      if (pending.reason === "OPPOSITE_REVERSAL" && config.reversalPolicy === "EXIT_AND_REEVALUATE") scheduledEntry = pending.signal ?? null;
      scheduledExit = null;
    }
  }
  if (forward && !getPosition() && scheduledEntry && result.bars.length) {
    const pending = scheduledEntry;
    scheduledEntry = null;
    openPosition(pending, result.bars.length - 1, true);
  }
  if (forward && position) {
    const quote = forward.quotes[position.side];
    if (quote?.fresh && quote.source === "upstox_live" && Number.isFinite(quote.price) && quote.price > 0 && quote.time > position.entryTime && quote.time <= forward.nowSeconds + 5) {
      position.mfe = Math.max(position.mfe, quote.price - position.entryPrice);
      position.mae = Math.max(position.mae, position.entryPrice - quote.price);
      position.maxHigh = Math.max(position.maxHigh, quote.price);
      if (quote.price <= position.stop) closePosition(Math.max(0, result.bars.length - 1), quote.price, position.stopReason, quote.time);
    }
  }
  if (getPosition()) {
    const lastIndex = result.bars.length - 1;
    const lastBar = result.bars[lastIndex];
    const localHourMinute = new Date((lastBar.time + IST_OFFSET_SECONDS3) * 1e3).toISOString().slice(11, 16);
    if (localHourMinute === "15:25") {
      if (forward) closeForwardAtQuote(lastIndex, "SESSION_CLOSE");
      else closePosition(lastIndex, (getPosition().side === "CE" ? lastBar.ce : lastBar.pe).close, "SESSION_CLOSE", lastBar.time + result.timeframeSeconds);
    }
  }
  const finalPosition = getPosition();
  const open = finalPosition ? (() => {
    const lastBar = result.bars.at(-1);
    const forwardQuote = forward?.quotes[finalPosition.side];
    const current = forward && forwardQuote?.fresh && forwardQuote.source === "upstox_live" && forwardQuote.time >= forward.nowSeconds - 20 ? forwardQuote.price : finalPosition.side === "CE" ? lastBar.ce.close : lastBar.pe.close;
    const execExit = Math.max(0.05, current - slip);
    const brokerage = config.brokeragePerOrderRs * 2;
    const slippage = slip * quantity * 2;
    const cost = charges(finalPosition.entryPrice, execExit, quantity, brokerage, slippage);
    const unrealized = (current - finalPosition.entryRaw) * quantity - brokerage - slippage - cost.statutory;
    return { signalId: finalPosition.signal.id, side: finalPosition.side, entryTime: finalPosition.entryTime, entryPrice: finalPosition.entryPrice, currentPrice: current, initialStop: finalPosition.initialStop, currentStop: finalPosition.stop, target1: finalPosition.target1, target2: finalPosition.target2, quantity, mfePoints: finalPosition.mfe, maePoints: finalPosition.mae, target1Reached: finalPosition.target1Reached, breakEvenActive: finalPosition.breakEvenActive, exitEligible: finalPosition.stop >= current || finalPosition.momentumDownBars >= 2, reversalEligible: finalPosition.momentumDownBars >= 2, unrealizedNetPnlRs: Number(unrealized.toFixed(2)) };
  })() : null;
  const wins = trades.filter((trade) => trade.netPnlRs > 0).length;
  const lastProcessedBar = result.bars.filter((bar) => bar.time <= lastProcessedCandleTime).at(-1);
  const newestQuote = Object.entries(forward?.quotes ?? {}).filter((entry) => Boolean(entry[1]?.fresh)).sort((a, b) => b[1].time - a[1].time)[0];
  const managerState = forward ? {
    schemaVersion: 1,
    strategyId: "sniper_dual_side",
    strategyVersion: forward.strategyVersion ?? "1.0.0",
    configurationFingerprint: forward.configurationFingerprint ?? "",
    configurationSnapshot: config,
    sessionDate: currentDay || sessionKey(forward.nowSeconds),
    initializedAt: forward.state?.initializedAt ?? forward.nowSeconds,
    lastProcessedAt: forward.nowSeconds,
    lastProcessedCandleTime: Math.max(lastProcessedCandleTime, forward.state?.lastProcessedCandleTime ?? 0),
    lastCandleCloseTime: lastProcessedBar ? lastProcessedBar.time + result.timeframeSeconds : forward.state?.lastCandleCloseTime ?? 0,
    lastSignalConfirmedAt: [...processedSignalIds].length ? result.signals.find((signal) => signal.id === [...processedSignalIds].at(-1))?.confirmationTime ?? forward.state?.lastSignalConfirmedAt ?? null : forward.state?.lastSignalConfirmedAt ?? null,
    lastEntryEligibleAt: finalPosition?.entryTime ?? forward.state?.lastEntryEligibleAt ?? null,
    lastExecutionAt: trades.at(-1)?.exitTime ?? finalPosition?.entryTime ?? forward.state?.lastExecutionAt ?? null,
    lastProcessedEventId: newestQuote ? `quote:${newestQuote[0]}:${newestQuote[1].time}:${newestQuote[1].price.toFixed(2)}` : forward.state?.lastProcessedEventId ?? null,
    lastProcessedSignalId: [...processedSignalIds].at(-1) ?? forward.state?.lastProcessedSignalId ?? null,
    processedSignalIds: [...processedSignalIds].slice(-1e3),
    position,
    scheduledExit,
    scheduledEntry,
    lastEntryTime,
    dailyTrades,
    dailyNet,
    lastSuccessfulReconciliationAt: forward.state?.lastSuccessfulReconciliationAt ?? null
  } : void 0;
  return {
    trades,
    events,
    openPosition: open,
    netPnlRs: Number(trades.reduce((sum, trade) => sum + trade.netPnlRs, 0).toFixed(2)),
    grossPnlRs: Number(trades.reduce((sum, trade) => sum + trade.grossPnlRs, 0).toFixed(2)),
    maxDrawdownRs: Number(maxDrawdown.toFixed(2)),
    winRatePct: trades.length ? Number((wins / trades.length * 100).toFixed(1)) : 0,
    totalBrokerageRs: Number(trades.reduce((sum, trade) => sum + trade.brokerageRs, 0).toFixed(2)),
    totalSlippageRs: Number(trades.reduce((sum, trade) => sum + trade.slippageRs, 0).toFixed(2)),
    totalStatutoryChargesRs: Number(trades.reduce((sum, trade) => sum + trade.statutoryChargesRs, 0).toFixed(2)),
    blockedSignals,
    managerState,
    note: "All stop changes use completed candles and apply from the next candle. Same-candle stop/target conflict resolves to the stop. Entry is next candle open; gap-through stops fill at the adverse open. One lot is never partially exited. Open positions remain marked to market when the archive ends before session close."
  };
}

// src/engine/localStore.ts
import { DatabaseSync } from "node:sqlite";
import { existsSync as existsSync3, mkdirSync as mkdirSync3, readFileSync as readFileSync3, readdirSync } from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";
import path3 from "node:path";

// src/types/algo.ts
var ALGO_STRATEGY_CATALOG = {
  vwap_orb: {
    id: "vwap_orb",
    name: "VWAP + Opening Range Breakout",
    shortName: "VWAP ORB",
    category: "Trend Momentum",
    timeframes: "5m, 15m",
    summary: "Breaks out of the opening balance box strictly with session VWAP and volume expansion.",
    source: "backtest",
    version: "1.0.0",
    validation: "EXPERIMENTAL",
    executionBasis: "SPOT_SIGNAL_OPTION_EXECUTION"
  },
  order_blocks: {
    id: "order_blocks",
    name: "Trend-Aligned Order Blocks",
    shortName: "Order Block",
    category: "Trend Continuation",
    timeframes: "5m, 15m",
    summary: "Mitigation retest of ATR-verified supply/demand blocks aligned with EMA 20/50 trend.",
    source: "backtest",
    version: "1.0.0",
    validation: "EXPERIMENTAL",
    executionBasis: "SPOT_SIGNAL_OPTION_EXECUTION"
  },
  sniper: {
    id: "sniper",
    name: "Trend Sniper Pullback",
    shortName: "Sniper",
    category: "Liquidity Sweep",
    timeframes: "5m, 15m",
    summary: "Enters when a pullback sweeps short-term liquidity and snaps back in the trend direction.",
    source: "backtest",
    version: "1.0.0",
    validation: "EXPERIMENTAL",
    executionBasis: "SPOT_SIGNAL_OPTION_EXECUTION"
  },
  sniper_dual_side: {
    id: "sniper_dual_side",
    name: "Premium Dual-Side Sniper",
    shortName: "Dual Sniper",
    category: "Option Premium Reversal",
    timeframes: "5m",
    summary: "Synchronized CE and PE premium break, reclaim, support reversal and momentum transfer. Requires fresh broker candles.",
    source: "snipper",
    version: "1.0.0",
    validation: "EXPERIMENTAL",
    executionBasis: "PREMIUM_PAIR"
  },
  hlc_fundflow: {
    id: "hlc_fundflow",
    name: "SNIPPER HLC Fundflow Break",
    shortName: "HLC Flow",
    category: "SNIPPER 15m",
    timeframes: "15m",
    summary: "15m candle close across prior-day fundflow strike aligned with CE/PE premium tilt.",
    source: "snipper",
    version: "1.0.0",
    validation: "EXPERIMENTAL",
    executionBasis: "SPOT_SIGNAL_OPTION_EXECUTION"
  },
  hlc_rejection: {
    id: "hlc_rejection",
    name: "SNIPPER Prior H/L Rejection",
    shortName: "HLC Sweep",
    category: "SNIPPER 15m",
    timeframes: "15m",
    summary: "Sweep of prior day high/low that closes back inside and breaks the rejection candle.",
    source: "snipper",
    version: "1.0.0",
    validation: "EXPERIMENTAL",
    executionBasis: "SPOT_SIGNAL_OPTION_EXECUTION"
  },
  pattern_engulfing_bullish: { id: "pattern_engulfing_bullish", name: "Bullish Engulfing", shortName: "ENG+", category: "Candlestick Pattern", timeframes: "5m, 15m", summary: "Bullish engulfing pattern on underlying bars; research classification.", source: "backtest", version: "1.0.0", validation: "RESEARCH_ONLY", executionBasis: "PATTERN_SIGNAL" },
  pattern_engulfing_bearish: { id: "pattern_engulfing_bearish", name: "Bearish Engulfing", shortName: "ENG-", category: "Candlestick Pattern", timeframes: "5m, 15m", summary: "Bearish engulfing pattern on underlying bars; research classification.", source: "backtest", version: "1.0.0", validation: "RESEARCH_ONLY", executionBasis: "PATTERN_SIGNAL" },
  pattern_morning_star: { id: "pattern_morning_star", name: "Morning Star", shortName: "M-STR", category: "Candlestick Pattern", timeframes: "5m, 15m", summary: "Morning Star pattern on underlying bars; research classification.", source: "backtest", version: "1.0.0", validation: "RESEARCH_ONLY", executionBasis: "PATTERN_SIGNAL" },
  pattern_evening_star: { id: "pattern_evening_star", name: "Evening Star", shortName: "E-STR", category: "Candlestick Pattern", timeframes: "5m, 15m", summary: "Evening Star pattern on underlying bars; research classification.", source: "backtest", version: "1.0.0", validation: "RESEARCH_ONLY", executionBasis: "PATTERN_SIGNAL" },
  pattern_hammer_pinbar: { id: "pattern_hammer_pinbar", name: "Hammer / Pin Bar", shortName: "HMR", category: "Candlestick Pattern", timeframes: "5m, 15m", summary: "Hammer or pin bar pattern on underlying bars; research classification.", source: "backtest", version: "1.0.0", validation: "RESEARCH_ONLY", executionBasis: "PATTERN_SIGNAL" },
  pattern_shooting_star: { id: "pattern_shooting_star", name: "Shooting Star", shortName: "S-STR", category: "Candlestick Pattern", timeframes: "5m, 15m", summary: "Shooting Star pattern on underlying bars; research classification.", source: "backtest", version: "1.0.0", validation: "RESEARCH_ONLY", executionBasis: "PATTERN_SIGNAL" }
};
var ALL_ALGO_STRATEGY_IDS = [
  "vwap_orb",
  "order_blocks",
  "sniper",
  "sniper_dual_side",
  "hlc_fundflow",
  "hlc_rejection",
  "pattern_engulfing_bullish",
  "pattern_engulfing_bearish",
  "pattern_morning_star",
  "pattern_evening_star",
  "pattern_hammer_pinbar",
  "pattern_shooting_star"
];
var ALL_CANDLE_PATTERN_TAGS = ["ENG+", "ENG-", "M-STR", "E-STR", "HMR", "S-STR"];
var DEFAULT_ALGO_CONFIG = {
  mode: "paper",
  armed: false,
  symbols: ["NIFTY50", "BANKNIFTY"],
  strategies: ["vwap_orb", "sniper"],
  timeframe: "5m",
  lots: 1,
  maxTradesPerDay: 4,
  maxDailyLossRs: 5e3,
  dailyProfitLockRs: 2e3,
  acceptAllSignals: true,
  candleCloseConfirm: true,
  slBufferPts: 5,
  cooldownBarsAfterSl: 3,
  enabledPatterns: ["ENG+", "ENG-", "M-STR", "E-STR", "HMR", "S-STR"],
  maxPremiumPerTradeRs: 25e3,
  breakevenAtOneR: true,
  entryStartMinutes: 5,
  // 09:20 IST
  entryCutoffMinutes: 345,
  // 15:00 IST
  autoSquareOffMinutes: 360,
  // 15:15 IST
  brokeragePerTrade: 60,
  slippagePoints: 1,
  paperCapital: 1e5,
  riskSizingMode: "fixed_lot",
  riskPerTradePct: 1,
  maxRiskPerTradeRs: 1e4,
  maxOpenRiskRs: 2e4,
  maxConcurrentPositions: 1,
  maxConsecutiveLosses: 3,
  // Fresh installs and isolated recovery stores must fail closed until an
  // operator explicitly reviews the configuration and clears the kill switch.
  killSwitch: true,
  sniperStrategyMode: "CONSERVATIVE",
  sniperExitPolicy: "ORIGINAL_FIXED",
  sniperReversalPolicy: "HOLD_EXISTING",
  strategyParams: {
    orbMinutes: 30,
    orbVolumeMultiplier: 1.1,
    obDisplacementAtr: 1.25,
    sniperSwingLength: 8,
    sniperTargetRR: 2,
    sniperRequireEmaFilter: true
  }
};

// src/engine/strategyRegistry.ts
var STRATEGY_REGISTRY = Object.freeze(
  Object.fromEntries(ALL_ALGO_STRATEGY_IDS.map((id) => {
    const metadata = ALGO_STRATEGY_CATALOG[id];
    const implementation = id === "sniper_dual_side" ? "analyzeSniperPair + manageSniperPositions" : id.startsWith("pattern_") ? "detectCandlePatterns" : id.startsWith("hlc_") ? "detectHlcSignals" : "runStrategyAnalysis";
    return [id, { id, version: metadata.version, name: metadata.name, timeframes: metadata.timeframes.split(",").map((item) => item.trim()), executionBasis: metadata.executionBasis, validation: metadata.validation, implementation }];
  }))
);

// src/engine/localStore.ts
var LocalTradingStore = class {
  constructor(dataDirectory) {
    this.leases = /* @__PURE__ */ new Map();
    this.dataDirectory = dataDirectory;
    mkdirSync3(dataDirectory, { recursive: true });
    this.db = new DatabaseSync(path3.join(dataDirectory, "niftydesk.sqlite"));
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS instruments (instrument_key TEXT PRIMARY KEY, symbol TEXT NOT NULL, expiry TEXT, strike REAL, option_type TEXT, lot_size INTEGER, metadata_json TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE IF NOT EXISTS candles (instrument_key TEXT NOT NULL, timeframe TEXT NOT NULL, candle_time INTEGER NOT NULL, data_source TEXT NOT NULL, open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL, volume REAL NOT NULL, quality TEXT NOT NULL, PRIMARY KEY (instrument_key, timeframe, candle_time));
      CREATE TABLE IF NOT EXISTS strategy_configs (strategy_id TEXT PRIMARY KEY, version TEXT NOT NULL, enabled INTEGER NOT NULL, config_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS signals (signal_id TEXT PRIMARY KEY, strategy_id TEXT NOT NULL, strategy_version TEXT NOT NULL, data_source TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, detected_at INTEGER NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS paper_orders (order_id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, signal_id TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS fills (fill_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, event_key TEXT NOT NULL UNIQUE, payload_json TEXT NOT NULL, filled_at INTEGER NOT NULL, FOREIGN KEY(order_id) REFERENCES paper_orders(order_id));
      CREATE TABLE IF NOT EXISTS positions (position_id TEXT PRIMARY KEY, strategy_id TEXT NOT NULL, signal_id TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS trade_events (event_id TEXT PRIMARY KEY, trade_id TEXT NOT NULL, event_type TEXT NOT NULL, event_time INTEGER NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS risk_state (session_date TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS daily_performance (session_date TEXT PRIMARY KEY, realized_pnl REAL NOT NULL, unrealized_pnl REAL NOT NULL, trade_count INTEGER NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS worker_health (worker_id TEXT PRIMARY KEY, pid INTEGER NOT NULL, heartbeat_at TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sniper_manager_state (strategy_id TEXT NOT NULL, session_date TEXT NOT NULL, contract_key TEXT NOT NULL, strategy_version TEXT NOT NULL, config_fingerprint TEXT NOT NULL, last_candle_time INTEGER NOT NULL, last_event_id TEXT, last_signal_id TEXT, status TEXT NOT NULL, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(strategy_id,session_date,contract_key));
      CREATE TABLE IF NOT EXISTS execution_intents (intent_id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, strategy_id TEXT NOT NULL, signal_id TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS market_event_checkpoints (stream_key TEXT PRIMARY KEY, event_id TEXT NOT NULL, event_time INTEGER NOT NULL, received_at INTEGER NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS worker_lease_epochs (worker_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS worker_leases (worker_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, epoch INTEGER NOT NULL, pid INTEGER NOT NULL, expires_at INTEGER NOT NULL, acquired_at INTEGER NOT NULL, heartbeat_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_settings (key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_sessions (session_id TEXT PRIMARY KEY, session_date TEXT NOT NULL UNIQUE, status TEXT NOT NULL, started_at TEXT, ended_at TEXT, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_events (event_id TEXT PRIMARY KEY, strategy_id TEXT NOT NULL, strategy_version TEXT NOT NULL, category TEXT NOT NULL, event_time INTEGER NOT NULL, detected_at INTEGER NOT NULL, notified_at INTEGER, data_source TEXT NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS automation_jobs (job_id TEXT PRIMARY KEY, job_key TEXT NOT NULL UNIQUE, job_type TEXT NOT NULL, scheduled_at TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS automation_job_runs (run_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, error TEXT, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notification_outbox (event_id TEXT PRIMARY KEY, category TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notification_delivery_attempts (attempt_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, attempted_at TEXT NOT NULL, status TEXT NOT NULL, response_code INTEGER, error TEXT);
      CREATE TABLE IF NOT EXISTS daily_monitoring_reports (report_id TEXT PRIMARY KEY, session_date TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, json_payload TEXT NOT NULL, csv_payload TEXT NOT NULL, html_payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_candles (session_date TEXT NOT NULL, instrument_key TEXT NOT NULL, option_type TEXT NOT NULL, timeframe TEXT NOT NULL, candle_time INTEGER NOT NULL, source TEXT NOT NULL, open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL, volume REAL NOT NULL, PRIMARY KEY(instrument_key,timeframe,candle_time));
      CREATE TABLE IF NOT EXISTS monitoring_outcomes (event_id TEXT PRIMARY KEY, status TEXT NOT NULL, outcome_json TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY(event_id) REFERENCES monitoring_events(event_id));
      CREATE INDEX IF NOT EXISTS idx_monitoring_candles_session ON monitoring_candles(session_date,option_type,candle_time);
      CREATE INDEX IF NOT EXISTS idx_signals_strategy_time ON signals(strategy_id, detected_at);
      CREATE INDEX IF NOT EXISTS idx_positions_status ON positions(status);
      CREATE INDEX IF NOT EXISTS idx_trade_events_trade_time ON trade_events(trade_id, event_time);
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (1, datetime('now'));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (2, datetime('now'));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (3, datetime('now'));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (4, datetime('now'));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (5, datetime('now'));
    `);
    const outboxColumns = new Set(this.db.prepare("PRAGMA table_info(notification_outbox)").all().map((row) => row.name));
    if (!outboxColumns.has("claimed_by")) this.db.exec("ALTER TABLE notification_outbox ADD COLUMN claimed_by TEXT");
    if (!outboxColumns.has("claimed_epoch")) this.db.exec("ALTER TABLE notification_outbox ADD COLUMN claimed_epoch INTEGER");
    if (!outboxColumns.has("claim_until")) this.db.exec("ALTER TABLE notification_outbox ADD COLUMN claim_until TEXT");
    this.db.exec("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (6, datetime('now'))");
    const jobColumns = new Set(this.db.prepare("PRAGMA table_info(automation_jobs)").all().map((row) => row.name));
    if (!jobColumns.has("claimed_by")) this.db.exec("ALTER TABLE automation_jobs ADD COLUMN claimed_by TEXT");
    if (!jobColumns.has("claimed_epoch")) this.db.exec("ALTER TABLE automation_jobs ADD COLUMN claimed_epoch INTEGER");
    if (!jobColumns.has("claim_until")) this.db.exec("ALTER TABLE automation_jobs ADD COLUMN claim_until TEXT");
    this.db.exec("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (7, datetime('now'))");
    this.importArchives(dataDirectory);
  }
  loadAppState(key2 = "algo") {
    return this.db.prepare("SELECT payload_json FROM app_state WHERE key=?").get(key2)?.payload_json ?? null;
  }
  loadSniperManagerState(contractKey) {
    const row = this.db.prepare("SELECT payload_json FROM sniper_manager_state WHERE strategy_id=? AND contract_key=? ORDER BY session_date DESC LIMIT 1").get("sniper_dual_side", contractKey);
    return row?.payload_json ? JSON.parse(row.payload_json) : null;
  }
  saveAlgoSnapshot(snapshot, lease) {
    const now2 = (/* @__PURE__ */ new Date()).toISOString();
    const config = snapshot.config ?? {};
    const positions = Array.isArray(snapshot.positions) ? snapshot.positions : [];
    const closed = positions.filter((position) => position.status === "closed");
    const sessionDate = String(positions[0]?.sessionDate ?? snapshot.riskHaltedDate ?? snapshot.profitLockedDate ?? new Date(Date.now() + 198e5).toISOString().slice(0, 10));
    const realized = closed.reduce((sum, position) => sum + Number(position.netPnlRs ?? 0), 0);
    const unrealized = positions.filter((position) => position.status === "open").reduce((sum, position) => sum + Number(position.netPnlRs ?? 0), 0);
    const transaction = this.db.prepare("BEGIN IMMEDIATE");
    transaction.run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare("INSERT INTO app_state(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at").run("algo", JSON.stringify(snapshot), now2);
      const managerStates = snapshot.sniperManagerStates && typeof snapshot.sniperManagerStates === "object" ? snapshot.sniperManagerStates : {};
      const saveManager = this.db.prepare("INSERT INTO sniper_manager_state(strategy_id,session_date,contract_key,strategy_version,config_fingerprint,last_candle_time,last_event_id,last_signal_id,status,payload_json,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(strategy_id,session_date,contract_key) DO UPDATE SET strategy_version=excluded.strategy_version,config_fingerprint=excluded.config_fingerprint,last_candle_time=excluded.last_candle_time,last_event_id=excluded.last_event_id,last_signal_id=excluded.last_signal_id,status=excluded.status,payload_json=excluded.payload_json,updated_at=excluded.updated_at");
      for (const [contractKey, manager] of Object.entries(managerStates)) {
        saveManager.run(String(manager.strategyId ?? "sniper_dual_side"), String(manager.sessionDate ?? ""), contractKey, String(manager.strategyVersion ?? "1.0.0"), String(manager.configurationFingerprint ?? ""), Number(manager.lastProcessedCandleTime ?? 0), manager.lastProcessedEventId == null ? null : String(manager.lastProcessedEventId), manager.lastProcessedSignalId == null ? null : String(manager.lastProcessedSignalId), manager.position ? "OPEN" : "FLAT", JSON.stringify(manager), now2);
      }
      const strategyIds = Array.isArray(config.strategies) ? config.strategies : [];
      this.db.prepare("UPDATE strategy_configs SET enabled=0,updated_at=?").run(now2);
      for (const [id, definition] of Object.entries(STRATEGY_REGISTRY)) {
        this.db.prepare("INSERT INTO strategy_configs(strategy_id,version,enabled,config_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(strategy_id) DO UPDATE SET version=excluded.version,enabled=excluded.enabled,config_json=excluded.config_json,updated_at=excluded.updated_at").run(id, definition.version, strategyIds.includes(id) ? 1 : 0, JSON.stringify({ ...definition, algoConfig: config }), now2);
      }
      for (const position of positions) {
        const id = String(position.id ?? "");
        if (!id) continue;
        this.db.prepare("INSERT INTO positions(position_id,strategy_id,signal_id,status,payload_json,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(position_id) DO UPDATE SET status=excluded.status,payload_json=excluded.payload_json,updated_at=excluded.updated_at").run(id, String(position.strategyId ?? "unknown"), String(position.signalId ?? id), String(position.status ?? "open"), JSON.stringify(position), now2);
        if (position.mode === "paper") {
          const signalId = String(position.signalId ?? id);
          const entryOrderId = `${id}:entry`;
          const entryKey = `${signalId}:entry`;
          const entryAt = Number(position.entryTime ?? 0);
          this.db.prepare("INSERT OR IGNORE INTO paper_orders(order_id,idempotency_key,signal_id,status,payload_json,created_at) VALUES(?,?,?,?,?,?)").run(entryOrderId, entryKey, signalId, "filled", JSON.stringify({ positionId: id, leg: "entry", position }), entryAt);
          this.db.prepare("INSERT OR IGNORE INTO fills(fill_id,order_id,event_key,payload_json,filled_at) VALUES(?,?,?,?,?)").run(`${entryOrderId}:fill`, `${entryOrderId}`, entryKey, JSON.stringify({ price: position.entryOptionPrice, quantity: position.quantity, leg: "entry" }), entryAt);
          if (position.status === "closed" && Number.isFinite(Number(position.exitTime))) {
            const exitOrderId = `${id}:exit`;
            const exitKey = `${signalId}:exit`;
            const exitAt = Number(position.exitTime);
            this.db.prepare("INSERT OR IGNORE INTO paper_orders(order_id,idempotency_key,signal_id,status,payload_json,created_at) VALUES(?,?,?,?,?,?)").run(exitOrderId, exitKey, signalId, "filled", JSON.stringify({ positionId: id, leg: "exit", position }), exitAt);
            this.db.prepare("INSERT OR IGNORE INTO fills(fill_id,order_id,event_key,payload_json,filled_at) VALUES(?,?,?,?,?)").run(`${exitOrderId}:fill`, exitOrderId, exitKey, JSON.stringify({ price: position.exitOptionPrice, quantity: position.quantity, leg: "exit", reason: position.exitReason }), exitAt);
          }
        }
      }
      this.db.prepare("INSERT INTO risk_state(session_date,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(session_date) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at").run(sessionDate, JSON.stringify({ config, riskHaltedDate: snapshot.riskHaltedDate, profitLockedDate: snapshot.profitLockedDate }), now2);
      this.db.prepare("INSERT INTO daily_performance(session_date,realized_pnl,unrealized_pnl,trade_count,payload_json) VALUES(?,?,?,?,?) ON CONFLICT(session_date) DO UPDATE SET realized_pnl=excluded.realized_pnl,unrealized_pnl=excluded.unrealized_pnl,trade_count=excluded.trade_count,payload_json=excluded.payload_json").run(sessionDate, realized, unrealized, positions.length, JSON.stringify({ positions: positions.map((position) => position.id) }));
      const logs = Array.isArray(snapshot.logs) ? snapshot.logs : [];
      for (const event of logs) {
        const eventId = String(event.id ?? "");
        if (eventId) this.db.prepare("INSERT OR IGNORE INTO trade_events(event_id,trade_id,event_type,event_time,payload_json) VALUES(?,?,?,?,?)").run(eventId, String(event.symbol ?? "algo"), String(event.level ?? "log"), Number(event.time ?? 0), JSON.stringify(event));
      }
      const workerPayload = { mode: String(config.mode ?? "paper"), armed: Boolean(config.armed), database: "sqlite" };
      this.db.prepare("INSERT INTO worker_health(worker_id,pid,heartbeat_at,status,payload_json) VALUES(?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET heartbeat_at=excluded.heartbeat_at,status=excluded.status,payload_json=excluded.payload_json").run("algo-engine", process.pid, now2, "RUNNING", JSON.stringify(workerPayload));
      this.db.prepare("COMMIT").run();
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  saveSignal(signal, lease, strategyVersion = "1.0.0", status = "DETECTED") {
    const id = String(signal.id ?? "");
    if (!id) throw new Error("Signal id is required for durable persistence.");
    const time = Number(signal.time ?? signal.timestamp ?? Math.floor(Date.now() / 1e3));
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare("INSERT INTO signals(signal_id,strategy_id,strategy_version,data_source,status,payload_json,detected_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(signal_id) DO UPDATE SET status=excluded.status,payload_json=excluded.payload_json,updated_at=excluded.updated_at").run(id, String(signal.strategyId ?? "unknown"), strategyVersion, String(signal.source ?? "UNAVAILABLE"), status, JSON.stringify(signal), time, (/* @__PURE__ */ new Date()).toISOString());
      this.db.prepare("COMMIT").run();
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  listSignals(limit = 200) {
    const bounded = Math.max(1, Math.min(1e3, Math.floor(limit)));
    return this.db.prepare("SELECT payload_json,status,data_source FROM signals ORDER BY detected_at DESC LIMIT ?").all(bounded).map((row) => ({
      ...JSON.parse(row.payload_json),
      ledgerStatus: row.status,
      ledgerSource: row.data_source
    }));
  }
  getMonitoringSettings(defaults) {
    const row = this.db.prepare("SELECT payload_json FROM monitoring_settings WHERE key=?").get("default");
    return row?.payload_json ? { ...defaults, ...JSON.parse(row.payload_json) } : defaults;
  }
  setMonitoringSettings(settings, lease) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare("INSERT INTO monitoring_settings(key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at").run("default", JSON.stringify(settings), (/* @__PURE__ */ new Date()).toISOString());
      this.db.prepare("COMMIT").run();
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  claimMonitoringJob(jobKey, jobType, scheduledAt, lease, ttlMs = 3e4) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      const existing = this.db.prepare("SELECT status,attempts,claim_until FROM automation_jobs WHERE job_key=?").get(jobKey);
      let claimed = false;
      if (!existing) {
        const now2 = /* @__PURE__ */ new Date();
        const result = this.db.prepare("INSERT INTO automation_jobs(job_id,job_key,job_type,scheduled_at,status,attempts,payload_json,updated_at,claimed_by,claimed_epoch,claim_until) VALUES(?,?,?,?, 'RUNNING',1,'{}',?,?,?,?)").run(jobKey, jobKey, jobType, scheduledAt, now2.toISOString(), lease.ownerId, lease.epoch, new Date(now2.getTime() + ttlMs).toISOString());
        claimed = Number(result.changes) === 1;
      } else if (existing.status === "FAILED" && existing.attempts < 3) {
        const now2 = /* @__PURE__ */ new Date();
        const result = this.db.prepare("UPDATE automation_jobs SET status='RUNNING',attempts=attempts+1,updated_at=?,claimed_by=?,claimed_epoch=?,claim_until=? WHERE job_key=? AND status='FAILED' AND attempts<3").run(now2.toISOString(), lease.ownerId, lease.epoch, new Date(now2.getTime() + ttlMs).toISOString(), jobKey);
        claimed = Number(result.changes) === 1;
      } else if (existing.status === "RUNNING" && (!existing.claim_until || existing.claim_until <= (/* @__PURE__ */ new Date()).toISOString()) && existing.attempts < 3) {
        const now2 = /* @__PURE__ */ new Date();
        const result = this.db.prepare("UPDATE automation_jobs SET attempts=attempts+1,updated_at=?,claimed_by=?,claimed_epoch=?,claim_until=? WHERE job_key=? AND status='RUNNING' AND (claim_until IS NULL OR claim_until<=?) AND attempts<3").run(now2.toISOString(), lease.ownerId, lease.epoch, new Date(now2.getTime() + ttlMs).toISOString(), jobKey, now2.toISOString());
        claimed = Number(result.changes) === 1;
      }
      this.db.prepare("COMMIT").run();
      return claimed;
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  claimedMonitoringJobKeys(date) {
    const now2 = (/* @__PURE__ */ new Date()).toISOString();
    const rows = this.db.prepare("SELECT job_key FROM automation_jobs WHERE job_key LIKE ? AND (status='COMPLETED' OR (status='RUNNING' AND (claim_until>? OR attempts>=3)) OR (status='FAILED' AND attempts>=3))").all(`${date}:%`, now2);
    return new Set(rows.map((row) => row.job_key));
  }
  upsertMonitoringSession(date, status, payload, lease, at = (/* @__PURE__ */ new Date()).toISOString()) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare("INSERT INTO monitoring_sessions(session_id,session_date,status,started_at,ended_at,payload_json) VALUES(?,?,?,?,?,?) ON CONFLICT(session_date) DO UPDATE SET status=excluded.status,started_at=COALESCE(monitoring_sessions.started_at,excluded.started_at),ended_at=excluded.ended_at,payload_json=excluded.payload_json").run(date, date, status, status === "OBSERVING" ? at : null, status === "FINALIZED" ? at : null, JSON.stringify(payload));
      this.db.prepare("COMMIT").run();
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  completeMonitoringJob(jobKey, status, payload, error, lease) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      const job = this.db.prepare("SELECT claimed_by,claimed_epoch FROM automation_jobs WHERE job_key=? AND status='RUNNING'").get(jobKey);
      if (!job || job.claimed_by !== lease.ownerId || job.claimed_epoch !== lease.epoch) throw new Error("Monitoring job completion rejected: claim owner or fencing epoch is stale.");
      this.db.prepare("UPDATE automation_jobs SET status=?,payload_json=?,updated_at=?,claimed_by=NULL,claimed_epoch=NULL,claim_until=NULL WHERE job_key=?").run(status, JSON.stringify(payload), (/* @__PURE__ */ new Date()).toISOString(), jobKey);
      this.db.prepare("INSERT INTO automation_job_runs(run_id,job_id,started_at,finished_at,status,error,payload_json) VALUES(?,?,?,?,?,?,?)").run(`${jobKey}:${Date.now()}`, jobKey, (/* @__PURE__ */ new Date()).toISOString(), (/* @__PURE__ */ new Date()).toISOString(), status, error, JSON.stringify(payload));
      this.db.prepare("COMMIT").run();
    } catch (e) {
      this.db.prepare("ROLLBACK").run();
      throw e;
    }
  }
  recordMonitoringEvent(event, lease) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      const result = this.db.prepare("INSERT OR IGNORE INTO monitoring_events(event_id,strategy_id,strategy_version,category,event_time,detected_at,data_source,payload_json) VALUES(?,?,?,?,?,?,?,?)").run(event.eventId, event.strategyId, event.version, event.category, event.eventTime, event.detectedAt, event.source, JSON.stringify(event.payload));
      if (Number(result.changes) === 1 && event.notify !== false) this.db.prepare("INSERT OR IGNORE INTO notification_outbox(event_id,category,status,payload_json,updated_at) VALUES(?,?,'PENDING',?,?)").run(event.eventId, event.category, JSON.stringify(event.payload), (/* @__PURE__ */ new Date()).toISOString());
      this.db.prepare("COMMIT").run();
      return Number(result.changes) === 1;
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  saveMonitoringCandles(sessionDate, bars, lease) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      const insert = this.db.prepare("INSERT OR IGNORE INTO monitoring_candles(session_date,instrument_key,option_type,timeframe,candle_time,source,open,high,low,close,volume) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
      for (const bar of bars) {
        if (!Number.isFinite(bar.time) || ![bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) || bar.low <= 0 || bar.high < Math.max(bar.open, bar.close, bar.low) || bar.low > Math.min(bar.open, bar.close, bar.high) || bar.volume < 0) continue;
        insert.run(sessionDate, bar.instrumentKey, bar.optionType, bar.timeframe, bar.time, bar.source, bar.open, bar.high, bar.low, bar.close, bar.volume);
      }
      this.db.prepare("COMMIT").run();
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  monitoringCandles(sessionDate, instrumentKey, fromTime) {
    return this.db.prepare("SELECT candle_time AS time,open,high,low,close,volume,source FROM monitoring_candles WHERE session_date=? AND instrument_key=? AND candle_time>=? ORDER BY candle_time").all(sessionDate, instrumentKey, fromTime);
  }
  monitoringSessionStats(sessionDate, expectedBars = 75) {
    const rows = this.db.prepare("SELECT option_type,COUNT(*) AS count FROM monitoring_candles WHERE session_date=? GROUP BY option_type").all(sessionDate);
    const bySide = Object.fromEntries(rows.map((row) => [row.option_type, Number(row.count)]));
    const synchronized = this.db.prepare("SELECT COUNT(DISTINCT ce.candle_time) AS count FROM monitoring_candles ce JOIN monitoring_candles pe ON pe.session_date=ce.session_date AND pe.candle_time=ce.candle_time AND pe.option_type='PE' AND pe.timeframe=ce.timeframe AND pe.instrument_key=substr(ce.instrument_key,1,length(ce.instrument_key)-2)||'PE' JOIN monitoring_candles spot ON spot.session_date=ce.session_date AND spot.candle_time=ce.candle_time AND spot.option_type='SPOT' AND spot.timeframe=ce.timeframe WHERE ce.session_date=? AND ce.option_type='CE'").get(sessionDate);
    const spotRow = this.db.prepare("SELECT COUNT(DISTINCT candle_time) AS count FROM monitoring_candles WHERE session_date=? AND option_type='SPOT'").get(sessionDate);
    const synchronizedBars = Number(synchronized.count);
    const spotBars = Number(spotRow.count);
    const expected = expectedBars;
    return { expectedBars: expected, synchronizedBars, spotBars, missingSynchronizedBars: Math.max(0, expected - synchronizedBars), bySide, complete: synchronizedBars >= expected && spotBars >= expected };
  }
  latestMonitoringCandleTime(sessionDate) {
    const row = this.db.prepare("SELECT MAX(candle_time) AS time FROM monitoring_candles WHERE session_date=?").get(sessionDate);
    return row?.time == null ? null : Number(row.time) + 300;
  }
  monitoringRuntimeStats(sessionDate) {
    const session2 = this.db.prepare("SELECT status,started_at,ended_at FROM monitoring_sessions WHERE session_date=?").get(sessionDate);
    const worker = this.db.prepare("SELECT status,heartbeat_at,payload_json FROM worker_health WHERE worker_id='niftydesk-algo-worker'").get();
    const deliveries = this.db.prepare("SELECT o.status,COUNT(*) AS count FROM notification_outbox o JOIN monitoring_events e ON e.event_id=o.event_id WHERE date(e.event_time,'unixepoch','+5 hours','+30 minutes')=? GROUP BY o.status").all(sessionDate);
    return { session: session2 ?? null, worker: worker ?? null, notificationDelivery: Object.fromEntries(deliveries.map((row) => [row.status, Number(row.count)])) };
  }
  saveMonitoringOutcome(eventId, status, outcome, lease) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare("INSERT INTO monitoring_outcomes(event_id,status,outcome_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(event_id) DO UPDATE SET status=excluded.status,outcome_json=excluded.outcome_json,updated_at=excluded.updated_at").run(eventId, status, JSON.stringify(outcome), (/* @__PURE__ */ new Date()).toISOString());
      this.db.prepare("COMMIT").run();
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  monitoringOutcomesForDate(date) {
    const rows = this.db.prepare("SELECT o.event_id,o.status,o.outcome_json FROM monitoring_outcomes o JOIN monitoring_events e ON e.event_id=o.event_id WHERE date(e.event_time,'unixepoch','+5 hours','+30 minutes')=?").all(date);
    return new Map(rows.map((row) => [row.event_id, { status: row.status, ...JSON.parse(row.outcome_json) }]));
  }
  pendingNotifications(limit = 20, independentOnly = false) {
    const now2 = (/* @__PURE__ */ new Date()).toISOString();
    return this.db.prepare("SELECT event_id,category,payload_json,attempts FROM notification_outbox WHERE ((status='PENDING' AND (next_attempt_at IS NULL OR next_attempt_at<=?)) OR (status='SENDING' AND claim_until<=?)) AND (?=0 OR category IN ('TELEGRAM_TEST','SNIPPER_FORECAST')) ORDER BY updated_at LIMIT ?").all(now2, now2, independentOnly ? 1 : 0, limit).map((row) => ({ eventId: row.event_id, category: row.category, payload: JSON.parse(row.payload_json), attempts: row.attempts }));
  }
  notificationHistory(limit = 30) {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db.prepare(`SELECT o.event_id,o.category,o.status,o.attempts,o.updated_at,
      (SELECT a.attempted_at FROM notification_delivery_attempts a WHERE a.event_id=o.event_id ORDER BY a.attempted_at DESC LIMIT 1) AS last_attempt_at,
      (SELECT a.status FROM notification_delivery_attempts a WHERE a.event_id=o.event_id ORDER BY a.attempted_at DESC LIMIT 1) AS last_attempt_status,
      (SELECT a.response_code FROM notification_delivery_attempts a WHERE a.event_id=o.event_id ORDER BY a.attempted_at DESC LIMIT 1) AS last_response_code,
      (SELECT a.error FROM notification_delivery_attempts a WHERE a.event_id=o.event_id ORDER BY a.attempted_at DESC LIMIT 1) AS last_error
      FROM notification_outbox o ORDER BY o.updated_at DESC LIMIT ?`).all(bounded);
    return rows;
  }
  suppressNotification(eventId, reason, lease) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      const result = this.db.prepare("UPDATE notification_outbox SET status='SUPPRESSED',claimed_by=NULL,claimed_epoch=NULL,claim_until=NULL,updated_at=? WHERE event_id=? AND status='PENDING'").run((/* @__PURE__ */ new Date()).toISOString(), eventId);
      if (Number(result.changes) === 1) this.db.prepare("INSERT INTO notification_delivery_attempts(attempt_id,event_id,attempted_at,status,response_code,error) VALUES(?,?,?,?,?,?)").run(`${eventId}:suppressed:${randomUUID2()}`, eventId, (/* @__PURE__ */ new Date()).toISOString(), "SUPPRESSED", null, reason.slice(0, 300));
      this.db.prepare("COMMIT").run();
      return Number(result.changes) === 1;
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  claimNotification(eventId, lease, ttlMs = 3e4) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      const now2 = /* @__PURE__ */ new Date();
      const nowIso = now2.toISOString();
      const result = this.db.prepare("UPDATE notification_outbox SET status='SENDING',claimed_by=?,claimed_epoch=?,claim_until=?,updated_at=? WHERE event_id=? AND ((status='PENDING' AND (next_attempt_at IS NULL OR next_attempt_at<=?)) OR (status='SENDING' AND claim_until<=?))").run(lease.ownerId, lease.epoch, new Date(now2.getTime() + ttlMs).toISOString(), nowIso, eventId, nowIso, nowIso);
      this.db.prepare("COMMIT").run();
      return Number(result.changes) === 1;
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  notificationStatus(eventId) {
    const row = this.db.prepare("SELECT status,attempts,next_attempt_at,claimed_by,claimed_epoch,claim_until FROM notification_outbox WHERE event_id=?").get(eventId);
    return row ?? null;
  }
  finishNotification(eventId, ok, statusCode, error, lease, retryAfterSeconds) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      const row = this.db.prepare("SELECT attempts,claimed_by,claimed_epoch FROM notification_outbox WHERE event_id=? AND status='SENDING'").get(eventId);
      if (!row || row.claimed_by !== lease.ownerId || row.claimed_epoch !== lease.epoch) throw new Error("Notification delivery commit rejected: claim owner or fencing epoch is stale.");
      const attempts = Number(row?.attempts ?? 0) + 1;
      const done = ok || attempts >= 5;
      const delay = Math.min(3600, Math.max(1, retryAfterSeconds ?? 15 * 2 ** Math.max(0, attempts - 1)));
      this.db.prepare("UPDATE notification_outbox SET status=?,attempts=?,next_attempt_at=?,claimed_by=NULL,claimed_epoch=NULL,claim_until=NULL,updated_at=? WHERE event_id=?").run(ok ? "DELIVERED" : done ? "FAILED" : "PENDING", attempts, ok || done ? null : new Date(Date.now() + delay * 1e3).toISOString(), (/* @__PURE__ */ new Date()).toISOString(), eventId);
      this.db.prepare("INSERT INTO notification_delivery_attempts(attempt_id,event_id,attempted_at,status,response_code,error) VALUES(?,?,?,?,?,?)").run(`${eventId}:${attempts}`, eventId, (/* @__PURE__ */ new Date()).toISOString(), ok ? "DELIVERED" : done ? "FAILED" : "RETRY", statusCode, error);
      this.db.prepare("COMMIT").run();
    } catch (e) {
      this.db.prepare("ROLLBACK").run();
      throw e;
    }
  }
  saveMonitoringReport(date, payload, csv, html, lease) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare("INSERT INTO daily_monitoring_reports(report_id,session_date,created_at,json_payload,csv_payload,html_payload) VALUES(?,?,?,?,?,?) ON CONFLICT(session_date) DO UPDATE SET created_at=excluded.created_at,json_payload=excluded.json_payload,csv_payload=excluded.csv_payload,html_payload=excluded.html_payload").run(date, date, (/* @__PURE__ */ new Date()).toISOString(), JSON.stringify(payload), csv, html);
      this.db.prepare("COMMIT").run();
    } catch (e) {
      this.db.prepare("ROLLBACK").run();
      throw e;
    }
  }
  monitoringReport(date) {
    const row = this.db.prepare("SELECT json_payload,csv_payload,html_payload FROM daily_monitoring_reports WHERE session_date=?").get(date);
    return row ? { json: JSON.parse(row.json_payload), csv: row.csv_payload, html: row.html_payload } : null;
  }
  monitoringReportHistory(limit = 30) {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    return this.db.prepare("SELECT session_date AS sessionDate,created_at AS createdAt FROM daily_monitoring_reports ORDER BY session_date DESC LIMIT ?").all(bounded);
  }
  monitoringCounts(date) {
    const row = this.db.prepare("SELECT COUNT(*) AS events, SUM(CASE WHEN category='CONFIRMED' THEN 1 ELSE 0 END) AS confirmed, SUM(CASE WHEN category='PROVISIONAL' THEN 1 ELSE 0 END) AS provisional FROM monitoring_events WHERE date(event_time,'unixepoch','+5 hours','+30 minutes')=?").get(date);
    return { events: Number(row.events), confirmed: Number(row.confirmed ?? 0), provisional: Number(row.provisional ?? 0) };
  }
  monitoringEventsForDate(date) {
    const rows = this.db.prepare("SELECT event_id,strategy_id,strategy_version,category,event_time,detected_at,data_source,payload_json FROM monitoring_events WHERE date(event_time,'unixepoch','+5 hours','+30 minutes')=? ORDER BY event_time").all(date);
    return rows.map((row) => ({ eventId: row.event_id, strategyId: row.strategy_id, version: row.strategy_version, category: row.category, eventTime: row.event_time, detectedAt: row.detected_at, source: row.data_source, payload: JSON.parse(row.payload_json) }));
  }
  latestMonitoringEvents(limit = 10) {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db.prepare("SELECT event_id,strategy_id,strategy_version,category,event_time,detected_at,data_source,payload_json FROM monitoring_events ORDER BY event_time DESC LIMIT ?").all(bounded);
    return rows.map((row) => ({ eventId: row.event_id, strategyId: row.strategy_id, version: row.strategy_version, category: row.category, eventTime: row.event_time, detectedAt: row.detected_at, source: row.data_source, payload: JSON.parse(row.payload_json) }));
  }
  monitoringStatus() {
    const row = this.db.prepare("SELECT job_type,status,scheduled_at,updated_at FROM automation_jobs ORDER BY updated_at DESC LIMIT 1").get();
    const worker = this.db.prepare("SELECT status,heartbeat_at,payload_json FROM worker_health WHERE worker_id='niftydesk-algo-worker'").get();
    const settings = this.getMonitoringSettings({ enabled: false });
    return { ...settings, scheduler: worker?.status === "RUNNING" ? "RUNNING" : "STOPPED", workerHeartbeatAt: worker?.heartbeat_at ?? null, workerHealth: worker?.payload_json ? JSON.parse(worker.payload_json) : null, lastJob: row ?? null, workerFenced: true, storage: "sqlite" };
  }
  setWorkerHealth(workerId, pid, status, lease, payload = {}) {
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      this.assertLeaseInTransaction(lease);
      this.db.prepare("INSERT INTO worker_health(worker_id,pid,heartbeat_at,status,payload_json) VALUES(?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET pid=excluded.pid,heartbeat_at=excluded.heartbeat_at,status=excluded.status,payload_json=excluded.payload_json").run(workerId, pid, (/* @__PURE__ */ new Date()).toISOString(), status, JSON.stringify(payload));
      this.db.prepare("COMMIT").run();
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  acquireFencedWorkerLease(workerId, ttlMs = 3e4) {
    const now2 = Date.now();
    this.db.prepare("BEGIN IMMEDIATE").run();
    try {
      const active = this.db.prepare("SELECT owner_id,epoch,expires_at FROM worker_leases WHERE worker_id=?").get(workerId);
      if (active && active.expires_at > now2) {
        this.db.prepare("ROLLBACK").run();
        return null;
      }
      const epochRow = this.db.prepare("SELECT epoch FROM worker_lease_epochs WHERE worker_id=?").get(workerId);
      const epoch = Number(epochRow?.epoch ?? active?.epoch ?? 0) + 1;
      const ownerId = randomUUID2();
      this.db.prepare("INSERT INTO worker_lease_epochs(worker_id,epoch) VALUES(?,?) ON CONFLICT(worker_id) DO UPDATE SET epoch=excluded.epoch").run(workerId, epoch);
      this.db.prepare("INSERT INTO worker_leases(worker_id,owner_id,epoch,pid,expires_at,acquired_at,heartbeat_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET owner_id=excluded.owner_id,epoch=excluded.epoch,pid=excluded.pid,expires_at=excluded.expires_at,acquired_at=excluded.acquired_at,heartbeat_at=excluded.heartbeat_at").run(workerId, ownerId, epoch, process.pid, now2 + ttlMs, now2, now2);
      this.db.prepare("COMMIT").run();
      const token = { workerId, ownerId, epoch };
      this.leases.set(workerId, token);
      return token;
    } catch (error) {
      this.db.prepare("ROLLBACK").run();
      throw error;
    }
  }
  acquireWorkerLease(workerId) {
    return this.acquireFencedWorkerLease(workerId) !== null;
  }
  renewWorkerLease(lease, ttlMs = 3e4) {
    const now2 = Date.now();
    const result = this.db.prepare("UPDATE worker_leases SET expires_at=?,heartbeat_at=? WHERE worker_id=? AND owner_id=? AND epoch=? AND expires_at>?").run(now2 + ttlMs, now2, lease.workerId, lease.ownerId, lease.epoch, now2);
    if (Number(result.changes) !== 1) {
      this.leases.delete(lease.workerId);
      return false;
    }
    return true;
  }
  assertLease(lease) {
    const row = this.db.prepare("SELECT 1 AS valid FROM worker_leases WHERE worker_id=? AND owner_id=? AND epoch=? AND expires_at>?").get(lease.workerId, lease.ownerId, lease.epoch, Date.now());
    if (!row) throw new Error(`Worker lease rejected: expired or superseded epoch for ${lease.workerId}.`);
  }
  releaseWorkerLease(workerId, token = this.leases.get(workerId)) {
    if (!token) return;
    this.db.prepare("DELETE FROM worker_leases WHERE worker_id=? AND owner_id=? AND epoch=?").run(workerId, token.ownerId, token.epoch);
    this.leases.delete(workerId);
  }
  leaseEpoch(workerId) {
    return Number(this.db.prepare("SELECT epoch FROM worker_lease_epochs WHERE worker_id=?").get(workerId)?.epoch ?? 0);
  }
  assertLeaseInTransaction(lease) {
    this.assertLease(lease);
  }
  stats() {
    const count = (table) => Number(this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
    return { instruments: count("instruments"), candles: count("candles"), strategies: count("strategy_configs"), signals: count("signals"), orders: count("paper_orders"), fills: count("fills"), positions: count("positions") };
  }
  close() {
    this.db.close();
  }
  importArchives(dataDirectory) {
    const archiveDirectory = path3.join(dataDirectory, "historical");
    if (!existsSync3(archiveDirectory)) return;
    const files = readdirSync(archiveDirectory).filter((name) => name.endsWith(".json"));
    const insertInstrument = this.db.prepare("INSERT OR IGNORE INTO instruments(instrument_key,symbol,expiry,strike,option_type,lot_size,metadata_json) VALUES(?,?,?,?,?,?,?)");
    const insertCandle = this.db.prepare("INSERT OR IGNORE INTO candles(instrument_key,timeframe,candle_time,data_source,open,high,low,close,volume,quality) VALUES(?,?,?,?,?,?,?,?,?,?)");
    for (const filename of files) {
      const file = path3.join(archiveDirectory, filename);
      if (!existsSync3(file)) continue;
      try {
        const archive = JSON.parse(readFileSync3(file, "utf8"));
        for (const [side, series] of Object.entries(archive.sources ?? {})) {
          if (!series.instrumentKey || !series.candles?.length) continue;
          const optionType = side.toUpperCase().includes("CE") ? "CE" : side.toUpperCase().includes("PE") ? "PE" : "UNDERLYING";
          insertInstrument.run(series.instrumentKey, archive.symbol ?? "UNKNOWN", archive.expiry ?? null, archive.strike ?? null, optionType, null, JSON.stringify({ sourceFile: filename }));
          for (const candle of series.candles) insertCandle.run(series.instrumentKey, series.interval ?? "5m", candle.time, series.source ?? "HISTORICAL_BROKER", candle.open, candle.high, candle.low, candle.close, candle.volume, "IMPORTED_UNVERIFIED_COMPLETENESS");
        }
      } catch {
      }
    }
  }
};

// src/engine/marketData.ts
function classifyMarketDataSource(source, stale = false) {
  if (stale) return "STALE";
  switch (String(source ?? "").toLowerCase()) {
    case "upstox_live":
      return "LIVE_BROKER";
    case "historical":
    case "historical_broker":
      return "HISTORICAL_BROKER";
    case "yahoo_live":
    case "delayed_index":
      return "DELAYED_INDEX";
    case "spot_delta_sim":
    case "estimated_option":
    case "modelled_from_spot":
      return "ESTIMATED_OPTION";
    case "fixture":
    case "simulated":
      return "SIMULATED";
    default:
      return "UNAVAILABLE";
  }
}
function isBrokerPaperDataEligible(source, quoteFresh) {
  return String(source ?? "").toLowerCase() === "upstox_live" && quoteFresh;
}

// src/engine/riskEngine.ts
function evaluateCentralRisk(config, context) {
  const reject = (reason, budget2 = 0) => ({ allowed: false, reason, approvedLots: 0, maximumLossAtRiskRs: 0, availableRiskBudgetRs: Math.max(0, budget2) });
  const finite = [config.availableCapitalRs, config.fixedLots, config.riskPerTradePct, config.maximumRiskPerTradeRs, config.maximumDailyLossRs, config.dailyProfitLockRs, config.maximumOpenRiskRs, config.maximumTradesPerDay, config.maximumConcurrentPositions, config.maximumConsecutiveLosses, context.dailyRealizedPnlRs, context.dailyUnrealizedPnlRs, context.tradesToday, context.concurrentPositions, context.currentOpenRiskRs, context.consecutiveLosses, context.optionPremium, context.lotSize];
  if (finite.some((value) => !Number.isFinite(value)) || context.optionPremium <= 0 || context.lotSize <= 0 || config.availableCapitalRs <= 0) return reject("Risk inputs or contract metadata are invalid.");
  if (config.killSwitch) return reject("Kill switch is active.");
  if (!context.dataFresh) return reject("Fresh validated broker data is required.");
  const dailyPnl = context.dailyRealizedPnlRs + context.dailyUnrealizedPnlRs;
  if (dailyPnl <= -Math.abs(config.maximumDailyLossRs)) return reject("Maximum daily loss limit reached.");
  if (config.dailyProfitLockRs > 0 && dailyPnl >= config.dailyProfitLockRs) return reject("Daily profit lock is active.");
  if (context.tradesToday >= config.maximumTradesPerDay) return reject("Maximum trades per day reached.");
  if (context.concurrentPositions >= config.maximumConcurrentPositions) return reject("Maximum concurrent positions reached.");
  if (context.consecutiveLosses >= config.maximumConsecutiveLosses) return reject("Maximum consecutive losses reached.");
  if (context.secondsSinceStopLoss >= 0 && context.secondsSinceStopLoss < config.cooldownSeconds) return reject("Cooldown after stop loss is active.");
  const riskPerLot = context.optionPremium * context.lotSize + Math.max(0, context.estimatedEntryFeesPerLotRs ?? 0);
  const tradeBudget = config.sizingMode === "risk_percent" ? Math.min(config.maximumRiskPerTradeRs, config.availableCapitalRs * config.riskPerTradePct / 100) : config.maximumRiskPerTradeRs;
  const portfolioBudget = config.maximumOpenRiskRs - context.currentOpenRiskRs;
  const budget = Math.min(tradeBudget, portfolioBudget, config.availableCapitalRs);
  const lots = Math.min(Math.max(1, Math.floor(context.requestedLots ?? config.fixedLots)), Math.floor(budget / riskPerLot), Math.floor(config.availableCapitalRs / riskPerLot));
  if (lots < 1) return reject("Premium capital or remaining risk budget is insufficient for one complete contract lot.", budget);
  return { allowed: true, reason: "Central risk checks passed; premium-at-risk is fully funded.", approvedLots: lots, maximumLossAtRiskRs: Number((riskPerLot * lots).toFixed(2)), availableRiskBudgetRs: Number(budget.toFixed(2)) };
}

// src/engine/dailyMonitoring.ts
import { createHash as createHash2 } from "node:crypto";
var DEFAULT_MONITORING_SCHEDULE = [
  ["health", "08:45"],
  ["calendar", "09:00"],
  ["prepare", "09:10"],
  ["observe_start", "09:15"],
  ["first_candle_check", "09:20"],
  ["entry_alert_cutoff", "15:15"],
  ["session_finalize", "15:30"],
  ["archive", "15:50"],
  ["daily_report", "16:00"],
  ["telegram_summary", "16:10"]
];
var DEFAULT_MONITORING_SETTINGS = {
  enabled: false,
  schedule: Object.fromEntries(DEFAULT_MONITORING_SCHEDULE),
  enabledStrategies: ["sniper_dual_side"],
  telegramEnabled: false,
  dailyReportsEnabled: true,
  notificationCategories: ["CONFIRMED_SIGNAL", "AUTHENTICATION_FAILURE", "CONNECTION_FAILURE", "CONNECTION_RESTORED", "DAILY_REPORT", "SNIPPER_FORECAST"],
  provisionalAlerts: false,
  snipperForecastTelegramEnabled: true
};
function currentMonitoringSettings(saved) {
  const oldDefaults = {
    archive: "15:35",
    daily_report: "15:45",
    telegram_summary: "16:00"
  };
  const schedule = { ...DEFAULT_MONITORING_SETTINGS.schedule, ...saved.schedule };
  for (const [job, oldTime] of Object.entries(oldDefaults)) {
    if (schedule[job] === oldTime) schedule[job] = DEFAULT_MONITORING_SETTINGS.schedule[job];
  }
  return { ...saved, schedule };
}
function istParts(date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}
function nextDueMonitoringJob(now2, settings, claimedKeys = /* @__PURE__ */ new Set()) {
  const local = istParts(now2);
  if (!settings.enabled || !isSnipperTradingDate(local.date)) return null;
  for (const [job, defaultTime] of DEFAULT_MONITORING_SCHEDULE) {
    const time = settings.schedule[job] ?? defaultTime;
    if (time <= local.time) {
      const key2 = `${local.date}:${job}:${time}`;
      if (!claimedKeys.has(key2)) return { job, key: key2, date: local.date, time };
    }
  }
  return null;
}
function nextMonitoringJob(now2, settings) {
  if (!settings.enabled) return null;
  for (let offset = 0; offset < 15; offset++) {
    const date = new Date(now2.getTime() + offset * 864e5);
    const local = istParts(date);
    if (!isSnipperTradingDate(local.date)) continue;
    for (const [job, defaultTime] of DEFAULT_MONITORING_SCHEDULE) {
      const time = settings.schedule[job] ?? defaultTime;
      const epoch = Date.parse(`${local.date}T${time}:00+05:30`);
      if (epoch > now2.getTime()) return { job, time, date: local.date, at: new Date(epoch).toISOString() };
    }
  }
  return null;
}
function monitoringEventId(input) {
  return createHash2("sha256").update([input.strategyId, input.strategyVersion, input.contract, input.candleTime, input.kind].join("|")).digest("hex");
}
async function sendTelegramMessage(text, env = process.env) {
  if (env.TELEGRAM_ENABLED !== "true") return { ok: false, status: 0, error: "Telegram is disabled." };
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return { ok: false, status: 0, error: "Telegram credentials are not configured." };
  if (!/^-?\d{1,20}$/.test(chatId)) return { ok: false, status: 0, error: "Configured Telegram chat ID must be a numeric chat identifier." };
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4e3), disable_web_page_preview: true }), signal: AbortSignal.timeout(8e3) });
    const body = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, retryAfterSeconds: body.parameters?.retry_after, ...response.ok ? {} : { error: `Telegram request failed (${response.status}).` } };
  } catch {
    return { ok: false, status: 0, error: "Telegram transport is unavailable." };
  }
}
function buildDailyObservationReport(input) {
  const events = input.events;
  const count = (predicate) => events.filter(predicate).length;
  const confirmed = count((event) => event.category === "CONFIRMED");
  const provisional = count((event) => event.category === "PROVISIONAL");
  const invalidated = count((event) => event.category === "INVALIDATED");
  const signalEvents = events.filter((event) => event.strategyId === "sniper_dual_side");
  const delays = signalEvents.map((event) => Number(event.payload?.confirmationDelaySeconds)).filter((value) => Number.isFinite(value) && value >= 0);
  const typeCount = (type) => count((event) => event.type === type || event.payload?.type === type);
  const targetTouches = typeCount("TARGET_1_HIT") + typeCount("TARGET_2_HIT");
  const stopTouches = typeCount("STOP_LOSS_HIT");
  const connectionFailures = count((event) => event.category === "CONNECTION_FAILURE");
  const outcomes = signalEvents.map((event) => input.outcomesByEvent?.get(String(event.eventId))).filter((outcome) => Boolean(outcome));
  const finiteMean = (key2) => {
    const values = outcomes.map((item) => Number(item[key2])).filter(Number.isFinite);
    return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : null;
  };
  const categories = events.reduce((total, event) => {
    const key2 = String(event.type ?? event.category ?? "OTHER");
    total[key2] = (total[key2] ?? 0) + 1;
    return total;
  }, {});
  return {
    version: 2,
    generatedAt: input.generatedAt ?? (/* @__PURE__ */ new Date()).toISOString(),
    sessionDate: input.date,
    market: { status: isSnipperTradingDate(input.date) ? "TRADING_DAY" : "CLOSED", source: input.source, complete: input.complete, missingCandles: input.missingCandles, interruptions: connectionFailures, dataStats: input.marketDataStats ?? null },
    strategies: {
      observedProvisionalOpportunities: provisional,
      observedConfirmedOpportunities: confirmed,
      invalidatedOpportunities: invalidated,
      ceSignals: count((event) => event.payload?.optionType === "CE"),
      peSignals: count((event) => event.payload?.optionType === "PE"),
      categories,
      meanConfirmationDelaySeconds: delays.length ? Number((delays.reduce((sum, value) => sum + value, 0) / delays.length).toFixed(1)) : null
    },
    outcomes: { observedTargetTouches: Math.max(targetTouches, outcomes.filter((item) => String(item.status).startsWith("TARGET")).length), observedStopTouches: Math.max(stopTouches, outcomes.filter((item) => item.status === "STOP_OBSERVED").length), unresolved: Math.max(0, confirmed - outcomes.filter((item) => ["TARGET_1_OBSERVED", "TARGET_2_OBSERVED", "STOP_OBSERVED", "AMBIGUOUS_INTRABAR"].includes(String(item.status))).length), ambiguousIntrabar: Math.max(typeCount("AMBIGUOUS_OUTCOME"), outcomes.filter((item) => item.status === "AMBIGUOUS_INTRABAR").length), mfePoints: finiteMean("mfePoints"), maePoints: finiteMean("maePoints"), dataSufficient: outcomes.length > 0 },
    hypotheticalPerformance: null,
    actualPaperFills: null,
    liveTrades: null,
    connectionFailures,
    system: { monitoringOnly: true, runtime: input.runtimeStats ?? null, dataFreshness: input.marketDataStats ?? null },
    eventCount: events.length,
    safety: { ...input.safety, monitoringOnly: true },
    note: "Observed strategy events only. Outcomes and hypothetical P&L are null where validated post-signal market observations are unavailable. No order or fill was created."
  };
}
function observationReportExports(report, events) {
  const csvCell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const rows = [
    ["event_time", "detected_at", "strategy_id", "category", "type", "option_type", "data_source", "confirmation_delay_seconds"],
    ...events.map((event) => {
      const payload = event.payload ?? {};
      return [event.eventTime, event.detectedAt, event.strategyId, event.category, payload.type, payload.optionType, event.source, payload.confirmationDelaySeconds];
    })
  ];
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
  const json = JSON.stringify(report, null, 2);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>NiftyDesk observation report</title></head><body><h1>NiftyDesk observation report</h1><p>Observation only. No orders or fills were created.</p><pre>${json.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</pre></body></html>`;
  return { json, csv, html };
}

// algoEngine.ts
var VALID_SYMBOLS = ["NIFTY50", "SENSEX", "BANKNIFTY"];
var ATM_OPTION_DELTA = 0.52;
var MAX_LOGS = 250;
var MAX_POSITIONS = 200;
var MAX_PROCESSED_IDS = 500;
function isPaperAutoExecutionEligible(mode, armed, marketOpen) {
  return mode === "paper" && armed && marketOpen;
}
var round2 = (n) => Math.round(n * 100) / 100;
var clampNum = (v, min, max, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};
var accessToken = () => process.env.UPSTOX_ACCESS_TOKEN?.trim() || "";
function strikeStepFor(symbol) {
  return symbol === "BANKNIFTY" || symbol === "SENSEX" ? 100 : 50;
}
function estimateOptionPremium(spot, symbol) {
  const pct = symbol === "BANKNIFTY" ? 46e-4 : symbol === "SENSEX" ? 48e-4 : 42e-4;
  return Math.max(15, round2(spot * pct));
}
function formatIstNowLabel() {
  const nowSec = Math.floor(Date.now() / 1e3);
  return `${formatIstDateTime(nowSec)} IST`;
}
function isRegularMarketWindow(nowSec = Date.now() / 1e3) {
  const date = getIstDateKey(nowSec);
  const minutes = getIstMinutesFromOpen(nowSec);
  const open = isSnipperTradingDate(date) && minutes >= 0 && minutes < 375;
  return { open, date, minutes };
}
async function fetchUpstoxJson(url, token, timeoutMs = 5500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` }
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json.status === "success" && json.data !== void 0 ? json.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function resolveOptionQuote(token, symbol, meta, spot, optionType, sessionDate) {
  const step = strikeStepFor(symbol);
  const atmStrike = Math.round(spot / step) * step;
  const fallback = {
    strike: atmStrike,
    tradingSymbol: `${symbol} ${atmStrike} ${optionType} (SIM)`,
    lotSize: meta.lotSize,
    tickSize: meta.tickSize,
    askPrice: estimateOptionPremium(spot, symbol),
    ltp: estimateOptionPremium(spot, symbol),
    priceSource: "spot_delta_sim",
    quoteFresh: false,
    quoteTime: 0
  };
  if (!token) return fallback;
  const contracts = await fetchUpstoxJson(
    `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(meta.upstoxInstrumentKey)}`,
    token
  );
  if (!contracts || contracts.length === 0) return fallback;
  const segment = symbol === "SENSEX" ? "BSE_FO|" : "NSE_FO|";
  const eligible2 = contracts.filter(
    (c) => c.instrument_key?.startsWith(segment) && /^\d{4}-\d{2}-\d{2}$/.test(c.expiry) && c.expiry >= sessionDate && c.instrument_type === optionType
  );
  if (eligible2.length === 0) return fallback;
  const nearestExpiry = eligible2.map((c) => c.expiry).sort()[0];
  const atExpiry = eligible2.filter((c) => c.expiry === nearestExpiry);
  const best = atExpiry.reduce(
    (prev, cur) => Math.abs(cur.strike_price - atmStrike) < Math.abs(prev.strike_price - atmStrike) ? cur : prev
  );
  const quotes = await fetchUpstoxJson(
    `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(best.instrument_key)}`,
    token
  );
  const quote = quotes ? Object.values(quotes).find((q) => q.instrument_token === best.instrument_key) : void 0;
  const ltp = Number(quote?.last_price ?? 0);
  const ask = Number(quote?.depth?.sell?.[0]?.price ?? ltp);
  const ageMs = quote?.timestamp ? Date.now() - Date.parse(quote.timestamp) : Infinity;
  const quoteFresh = Number.isFinite(ltp) && ltp > 0 && ageMs >= -5e3 && ageMs <= 2e4;
  if (ltp <= 0) return { ...fallback, strike: best.strike_price, tradingSymbol: best.trading_symbol, instrumentKey: best.instrument_key, lotSize: best.lot_size || meta.lotSize, expiry: best.expiry };
  return {
    strike: best.strike_price,
    tradingSymbol: best.trading_symbol,
    instrumentKey: best.instrument_key,
    lotSize: best.lot_size || meta.lotSize,
    tickSize: best.tick_size ? best.tick_size / 100 : meta.tickSize,
    askPrice: round2(ask > 0 ? ask : ltp),
    ltp: round2(ltp),
    priceSource: "upstox_live",
    quoteFresh,
    quoteTime: quote?.timestamp ? Math.floor(Date.parse(quote.timestamp) / 1e3) : 0,
    expiry: best.expiry
  };
}
function buildStrategyParams(cfg) {
  return {
    ...DEFAULT_STRATEGY_PARAMS,
    ...cfg.strategyParams,
    breakevenAtOneR: cfg.breakevenAtOneR,
    brokeragePerTrade: cfg.brokeragePerTrade,
    slippagePoints: cfg.slippagePoints,
    lots: cfg.lots
  };
}
function strategyConfigFingerprint(config, strategyId) {
  const stable = JSON.stringify({
    strategyId,
    version: ALGO_STRATEGY_CATALOG[strategyId].version,
    mode: config.mode,
    strategies: config.strategies,
    timeframe: config.timeframe,
    lots: config.lots,
    paperCapital: config.paperCapital,
    maxTradesPerDay: config.maxTradesPerDay,
    maxDailyLossRs: config.maxDailyLossRs,
    dailyProfitLockRs: config.dailyProfitLockRs,
    maxRiskPerTradeRs: config.maxRiskPerTradeRs,
    maxOpenRiskRs: config.maxOpenRiskRs,
    maxConcurrentPositions: config.maxConcurrentPositions,
    maxConsecutiveLosses: config.maxConsecutiveLosses,
    cooldownBarsAfterSl: config.cooldownBarsAfterSl,
    brokeragePerTrade: config.brokeragePerTrade,
    slippagePoints: config.slippagePoints,
    strategyParams: config.strategyParams
  });
  return createHash3("sha256").update(stable).digest("hex");
}
function defaultState() {
  return {
    config: { ...DEFAULT_ALGO_CONFIG },
    positions: [],
    logs: [
      {
        id: randomUUID3(),
        time: Math.floor(Date.now() / 1e3),
        level: "info",
        message: "Algo engine initialized in Paper Mode (safe dry-run). Run a scan or deploy a strategy from Backtest."
      }
    ],
    processedSignalIds: [],
    riskHaltedDate: null,
    profitLockedDate: null,
    lastScanAt: null,
    lastScanNote: "Ready to scan strategies.",
    sniperManagerStates: {}
  };
}
function mountAlgoEngine(app2, deps) {
  const stateFilePath = path4.join(deps.dataDirectory, "algo-state.json");
  const localStore = process.env.VERCEL ? null : new LocalTradingStore(deps.dataDirectory);
  const nowSeconds2 = () => Math.floor(deps.now?.() ?? Date.now() / 1e3);
  const marketWindow = () => isRegularMarketWindow(nowSeconds2());
  const workerStartedAt = nowSeconds2();
  const resolveOption = (symbol, meta, spot, optionType, sessionDate) => deps.resolveOptionQuote ? deps.resolveOptionQuote(symbol, spot, optionType, sessionDate) : resolveOptionQuote(accessToken(), symbol, meta, spot, optionType, sessionDate);
  function loadState() {
    const dbSnapshot = localStore?.loadAppState();
    if (!dbSnapshot && !existsSync4(stateFilePath)) return defaultState();
    try {
      const parsed = JSON.parse(dbSnapshot ?? readFileSync4(stateFilePath, "utf8"));
      const mergedConfig = {
        ...DEFAULT_ALGO_CONFIG,
        ...parsed.config ?? {},
        strategyParams: {
          ...DEFAULT_ALGO_CONFIG.strategyParams,
          ...parsed.config?.strategyParams ?? {}
        }
      };
      if (mergedConfig.mode === "live" && mergedConfig.armed) {
        mergedConfig.armed = false;
      }
      return {
        config: {
          ...mergedConfig,
          symbols: mergedConfig.symbols.filter((s) => VALID_SYMBOLS.includes(s)).length > 0 ? mergedConfig.symbols.filter((s) => VALID_SYMBOLS.includes(s)) : ["NIFTY50", "BANKNIFTY"],
          enabledPatterns: Array.isArray(parsed.config?.enabledPatterns) ? parsed.config.enabledPatterns : [...ALL_CANDLE_PATTERN_TAGS]
        },
        positions: Array.isArray(parsed.positions) ? parsed.positions.slice(0, MAX_POSITIONS) : [],
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, MAX_LOGS) : defaultState().logs,
        processedSignalIds: Array.isArray(parsed.processedSignalIds) ? parsed.processedSignalIds.slice(-MAX_PROCESSED_IDS) : [],
        riskHaltedDate: typeof parsed.riskHaltedDate === "string" ? parsed.riskHaltedDate : null,
        sniperManagerStates: parsed.sniperManagerStates && typeof parsed.sniperManagerStates === "object" ? parsed.sniperManagerStates : {},
        profitLockedDate: typeof parsed.profitLockedDate === "string" ? parsed.profitLockedDate : null,
        lastScanAt: typeof parsed.lastScanAt === "number" ? parsed.lastScanAt : null,
        lastScanNote: typeof parsed.lastScanNote === "string" ? parsed.lastScanNote : "Ready to scan."
      };
    } catch {
      return defaultState();
    }
  }
  let state = loadState();
  let workerLeaseToken = localStore?.acquireFencedWorkerLease("niftydesk-algo-worker") ?? null;
  let workerLeaseOwned = Boolean(workerLeaseToken);
  if (localStore && !localStore.loadAppState() && workerLeaseToken) localStore.saveAlgoSnapshot(state, workerLeaseToken);
  if (localStore && workerLeaseToken) localStore.setWorkerHealth("niftydesk-algo-worker", process.pid, "RUNNING", workerLeaseToken, { armed: state.config.armed, broker: accessToken() ? "configured" : "disconnected" });
  let scanning = false;
  let monitoringSettings = currentMonitoringSettings(localStore?.getMonitoringSettings(DEFAULT_MONITORING_SETTINGS) ?? DEFAULT_MONITORING_SETTINGS);
  let monitoringLastError = null;
  let monitoringLastJob = null;
  let monitoringBrokerStatus = accessToken() ? "CONFIGURED_NOT_VERIFIED" : "NOT_CONFIGURED";
  const generateMonitoringReport = (date) => {
    if (!localStore || !workerLeaseToken) throw new Error("Local worker storage is unavailable.");
    const events = localStore.monitoringEventsForDate(date);
    const marketDataStats = localStore.monitoringSessionStats(date, isSnipperTradingDate(date) ? 75 : 0);
    const report = buildDailyObservationReport({
      date,
      events,
      source: events.some((event) => event.source === "LIVE_BROKER") ? "LIVE_BROKER" : "UNAVAILABLE",
      complete: marketDataStats.complete === true,
      missingCandles: Number(marketDataStats.missingSynchronizedBars ?? 0),
      safety: { mode: state.config.mode, armed: state.config.armed, killSwitch: state.config.killSwitch },
      outcomesByEvent: localStore.monitoringOutcomesForDate(date),
      marketDataStats,
      runtimeStats: localStore.monitoringRuntimeStats(date),
      generatedAt: new Date(nowSeconds2() * 1e3).toISOString()
    });
    const exports = observationReportExports(report, events);
    localStore.saveMonitoringReport(date, report, exports.csv, exports.html, workerLeaseToken);
    const reportDirectory = path4.join(deps.dataDirectory, "reports", "monitoring");
    mkdirSync4(reportDirectory, { recursive: true, mode: 448 });
    for (const [extension, content] of Object.entries({ json: exports.json, csv: exports.csv, html: exports.html })) {
      const reportPath = path4.join(reportDirectory, `${date}.${extension}`);
      const tempPath = `${reportPath}.${process.pid}.tmp`;
      writeFileSync3(tempPath, `${content}
`, { encoding: "utf8", mode: 384 });
      renameSync2(tempPath, reportPath);
    }
    return { report, events };
  };
  const updateMonitoringOutcomes = (date) => {
    if (!localStore || !workerLeaseToken) return;
    const events = localStore.monitoringEventsForDate(date).filter((event) => event.strategyId === "sniper_dual_side" && event.category === "CONFIRMED");
    for (const event of events) {
      const payload = event.payload ?? {};
      const instrumentKey = String(payload.instrumentKey ?? "");
      const candleCloseTime = Number(payload.candleCloseTime ?? event.eventTime);
      const entry = Number(payload.triggerPrice);
      const stop = Number(payload.invalidationLevel);
      const target1 = Number(payload.target1Price);
      const target2 = Number(payload.targetPrice);
      const side = payload.bias === "bearish" ? "short" : "long";
      if (!instrumentKey || ![candleCloseTime, entry, stop, target1, target2].every(Number.isFinite) || entry <= 0 || stop <= 0 || target1 <= 0 || target2 <= 0) continue;
      const bars = localStore.monitoringCandles(date, instrumentKey, candleCloseTime);
      if (bars.length === 0) continue;
      let mfe = 0;
      let mae = 0;
      let status = "UNRESOLVED";
      let outcomeAt = null;
      let observedBars = 0;
      for (const bar of bars) {
        observedBars++;
        const favourable = side === "long" ? Number(bar.high) - entry : entry - Number(bar.low);
        const adverse = side === "long" ? entry - Number(bar.low) : Number(bar.high) - entry;
        mfe = Math.max(mfe, favourable);
        mae = Math.max(mae, adverse);
        const hitStop = side === "long" ? Number(bar.low) <= stop : Number(bar.high) >= stop;
        const hitTarget2 = side === "long" ? Number(bar.high) >= target2 : Number(bar.low) <= target2;
        const hitTarget1 = side === "long" ? Number(bar.high) >= target1 : Number(bar.low) <= target1;
        if (status === "UNRESOLVED" && hitStop && (hitTarget1 || hitTarget2)) {
          status = "AMBIGUOUS_INTRABAR";
          outcomeAt = Number(bar.time);
        } else if (status === "UNRESOLVED" && hitStop) {
          status = "STOP_OBSERVED";
          outcomeAt = Number(bar.time);
        } else if (status === "UNRESOLVED" && hitTarget2) {
          status = "TARGET_2_OBSERVED";
          outcomeAt = Number(bar.time);
        } else if (status === "UNRESOLVED" && hitTarget1) {
          status = "TARGET_1_OBSERVED";
          outcomeAt = Number(bar.time);
        }
        if (status !== "UNRESOLVED") break;
      }
      const outcome = { status, mfePoints: round2(mfe), maePoints: round2(mae), postSignalCandleCount: observedBars, outcomeAt, entryReference: entry, stopReference: stop, target1Reference: target1, target2Reference: target2, observationOnly: true };
      localStore.saveMonitoringOutcome(String(event.eventId), status, outcome, workerLeaseToken);
      if (outcomeAt && status !== "UNRESOLVED") {
        const outcomeType = status === "STOP_OBSERVED" ? "STOP_LOSS_HIT" : status === "AMBIGUOUS_INTRABAR" ? "AMBIGUOUS_OUTCOME" : status;
        const outcomeId = monitoringEventId({ strategyId: "sniper_dual_side", strategyVersion: String(event.version ?? "1.0.0"), contract: `${instrumentKey}:${event.eventId}`, candleTime: outcomeAt, kind: outcomeType });
        localStore.recordMonitoringEvent({ eventId: outcomeId, strategyId: "sniper_dual_side", version: String(event.version ?? "1.0.0"), category: "OUTCOME", eventTime: outcomeAt, detectedAt: nowSeconds2(), source: String(event.source ?? "UNAVAILABLE"), notify: false, payload: { type: outcomeType, signalEventId: event.eventId, optionType: payload.optionType, status, observationOnly: true } }, workerLeaseToken);
      }
    }
  };
  const runMonitoringTick = async () => {
    if (!localStore || !workerLeaseToken || !workerLeaseOwned || !monitoringSettings.enabled) return;
    const due = nextDueMonitoringJob(new Date(nowSeconds2() * 1e3), monitoringSettings, localStore.claimedMonitoringJobKeys(istParts(new Date(nowSeconds2() * 1e3)).date));
    if (!due || !localStore.claimMonitoringJob(due.key, due.job, `${due.date}T${due.time}:00+05:30`, workerLeaseToken)) return;
    try {
      let payload = { monitoringOnly: true, executionArmed: state.config.armed, killSwitch: state.config.killSwitch };
      if (due.job === "health") {
        let broker = "NOT_CONFIGURED";
        const token = accessToken();
        if (token) {
          try {
            const response = await fetch("https://api.upstox.com/v2/user/profile", { headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5e3) });
            broker = response.ok ? "AUTHENTICATED" : response.status === 401 ? "AUTH_INVALID" : `AUTH_HTTP_${response.status}`;
          } catch {
            broker = "AUTH_UNAVAILABLE";
          }
        }
        monitoringBrokerStatus = broker;
        payload = { ...payload, broker, workerEpoch: workerLeaseToken.epoch };
        if (broker !== "AUTHENTICATED") {
          const eventId = createHash3("sha256").update(`upstox-auth:${due.date}:${broker}`).digest("hex");
          localStore.recordMonitoringEvent({ eventId, strategyId: "monitoring", version: "1.0.0", category: "AUTHENTICATION_FAILURE", eventTime: nowSeconds2(), detectedAt: nowSeconds2(), source: "UNAVAILABLE", payload: { brokerStatus: broker, message: "Upstox read-only authentication did not validate; broker market observation is blocked.", monitoringOnly: true } }, workerLeaseToken);
        }
      }
      if (due.job === "calendar") payload = { ...payload, tradingDate: due.date, exchangeCalendar: "NSE_REGULAR_SESSION", tradingSession: "verified-by-existing-calendar", symbols: state.config.symbols.filter((symbol) => Boolean(deps.symbols[symbol])) };
      if (due.job === "prepare") {
        localStore.upsertMonitoringSession(due.date, "PREPARED", { monitoringOnly: true, strategyIds: monitoringSettings.enabledStrategies }, workerLeaseToken);
        payload = { ...payload, enabledStrategies: monitoringSettings.enabledStrategies };
      }
      if (due.job === "observe_start") {
        localStore.upsertMonitoringSession(due.date, "OBSERVING", { monitoringOnly: true, strategyIds: monitoringSettings.enabledStrategies }, workerLeaseToken);
        payload = { ...payload, observationStarted: true };
      }
      if (due.job === "first_candle_check") {
        await runScan(false, false, true);
        payload = { ...payload, scanNote: state.lastScanNote, observationOnly: true };
      }
      if (due.job === "entry_alert_cutoff") payload = { ...payload, actionableEntryAlertsStopped: true };
      if (due.job === "session_finalize") {
        localStore.upsertMonitoringSession(due.date, "FINALIZED", { monitoringOnly: true, finalizedAt: new Date(nowSeconds2() * 1e3).toISOString() }, workerLeaseToken);
        payload = { ...payload, observationFinalized: true };
      }
      if (due.job === "archive") {
        await runScan(false, false, true);
        updateMonitoringOutcomes(due.date);
        payload = { ...payload, archive: localStore.monitoringSessionStats(due.date, isSnipperTradingDate(due.date) ? 75 : 0), storage: "sqlite+local-report-files" };
      }
      if (due.job === "daily_report") {
        if (monitoringSettings.dailyReportsEnabled) {
          updateMonitoringOutcomes(due.date);
          generateMonitoringReport(due.date);
          const counts = localStore.monitoringCounts(due.date);
          const reportEventId = createHash3("sha256").update(`daily-report:${due.date}`).digest("hex");
          localStore.recordMonitoringEvent({ eventId: reportEventId, strategyId: "monitoring", version: "1.0.0", category: "DAILY_REPORT", eventTime: nowSeconds2(), detectedAt: nowSeconds2(), source: "SIMULATED", payload: { date: due.date, confirmed: counts.confirmed, provisional: counts.provisional, note: "Observation report only; no orders or fills." } }, workerLeaseToken);
          payload = { reportDate: due.date, counts };
        } else payload = { reportDate: due.date, skipped: true, reason: "Daily reports are disabled in monitoring settings." };
      }
      if (due.job === "telegram_summary") {
        if (monitoringSettings.dailyReportsEnabled) {
          const counts = localStore.monitoringCounts(due.date);
          const eventId = createHash3("sha256").update(`telegram-summary:${due.date}`).digest("hex");
          localStore.recordMonitoringEvent({ eventId, strategyId: "monitoring", version: "1.0.0", category: "DAILY_REPORT", eventTime: nowSeconds2(), detectedAt: nowSeconds2(), source: "SIMULATED", payload: { date: due.date, confirmed: counts.confirmed, provisional: counts.provisional, note: "Daily observation summary. No orders or fills." } }, workerLeaseToken);
          payload = { date: due.date, confirmed: counts.confirmed, provisional: counts.provisional };
        } else payload = { date: due.date, skipped: true, reason: "Daily reports are disabled in monitoring settings." };
      }
      localStore.completeMonitoringJob(due.key, "COMPLETED", payload, null, workerLeaseToken);
      monitoringLastJob = `${due.job} ${due.date}`;
      monitoringLastError = null;
    } catch (error) {
      monitoringLastError = error instanceof Error ? error.message : "Monitoring job failed.";
      try {
        localStore.completeMonitoringJob(due.key, "FAILED", {}, monitoringLastError, workerLeaseToken);
      } catch {
      }
    }
  };
  const runSnipperForecastTick = async () => {
    if (!localStore || !workerLeaseToken || !workerLeaseOwned || !deps.runSnipperForecast) return;
    const now2 = new Date(nowSeconds2() * 1e3);
    const local = istParts(now2);
    if (local.time < "20:05") return;
    const jobKey = `${local.date}:snipper_forecast:20:05`;
    if (!localStore.claimMonitoringJob(jobKey, "snipper_forecast", `${local.date}T20:05:00+05:30`, workerLeaseToken)) return;
    try {
      const result = await deps.runSnipperForecast();
      const payload = { ...result, source: result.records.length ? "HISTORICAL_BROKER" : "UNAVAILABLE", observationOnly: true, ordersCreated: 0, fillsCreated: 0 };
      const eventId = createHash3("sha256").update(`snipper-forecast:${local.date}`).digest("hex");
      localStore.recordMonitoringEvent({ eventId, strategyId: "snipper_daily_forecast", version: "1.0.0", category: "SNIPPER_FORECAST", eventTime: nowSeconds2(), detectedAt: nowSeconds2(), source: String(payload.source), payload }, workerLeaseToken);
      localStore.completeMonitoringJob(jobKey, "COMPLETED", payload, null, workerLeaseToken);
      monitoringLastJob = `snipper_forecast ${local.date}`;
      monitoringLastError = result.status === "BLOCKED" ? result.errors.join(" \xB7 ") || "Verified Snipper inputs were unavailable." : null;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Snipper forecast job failed.";
      monitoringLastError = reason;
      try {
        localStore.completeMonitoringJob(jobKey, "FAILED", {}, reason, workerLeaseToken);
      } catch {
      }
    }
  };
  let lastCandidates = [];
  let cachedAccount = { expiresAt: 0, hasStaticIp: null, availableMargin: null, accountMask: "", userId: "", exchanges: [], products: [] };
  function saveState() {
    if (process.env.VERCEL) return;
    if (localStore && !workerLeaseToken) throw new Error("Execution state write rejected: this process has no current fenced worker lease.");
    mkdirSync4(deps.dataDirectory, { recursive: true });
    const tempPath = `${stateFilePath}.${process.pid}.tmp`;
    try {
      const payload = {
        ...state,
        positions: state.positions.slice(0, MAX_POSITIONS),
        logs: state.logs.slice(0, MAX_LOGS),
        processedSignalIds: state.processedSignalIds.slice(-MAX_PROCESSED_IDS),
        sniperManagerStates: state.sniperManagerStates
      };
      if (localStore && workerLeaseToken) localStore.saveAlgoSnapshot(payload, workerLeaseToken);
      writeFileSync3(tempPath, `${JSON.stringify(payload, null, 2)}
`, { encoding: "utf8", mode: 384 });
      renameSync2(tempPath, stateFilePath);
    } catch (error) {
      if (existsSync4(tempPath)) {
        try {
          unlinkSync(tempPath);
        } catch {
        }
      }
      console.error("[Algo] State persistence failed; paper execution must remain blocked.", error instanceof Error ? error.message : "unknown error");
    }
  }
  function addLog(level, message, symbol, strategyId) {
    state.logs.unshift({
      id: randomUUID3(),
      time: Math.floor(Date.now() / 1e3),
      level,
      symbol,
      strategyId,
      message
    });
    if (state.logs.length > MAX_LOGS) state.logs.length = MAX_LOGS;
  }
  async function refreshAccountSnapshot(force = false) {
    const token = accessToken();
    if (!token) {
      return { hasStaticIp: null, availableMargin: null, accountMask: "", userId: "", exchanges: [], products: [] };
    }
    if (!force && cachedAccount.expiresAt > Date.now()) {
      return cachedAccount;
    }
    const [profile, ip, funds] = await Promise.all([
      fetchUpstoxJson(
        "https://api.upstox.com/v2/user/profile",
        token,
        4500
      ),
      fetchUpstoxJson("https://api.upstox.com/v2/user/ip", token, 4500),
      fetchUpstoxJson(
        "https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC",
        token,
        4500
      )
    ]);
    cachedAccount = {
      expiresAt: Date.now() + 25e3,
      hasStaticIp: ip ? Boolean(ip.primary_ip) : null,
      availableMargin: typeof funds?.equity?.available_margin === "number" ? round2(funds.equity.available_margin) : null,
      accountMask: profile?.user_id ? `\u2022\u2022\u2022${profile.user_id.slice(-3)}` : "",
      userId: profile?.user_id ?? "",
      exchanges: profile?.exchanges ?? [],
      products: profile?.products ?? []
    };
    return cachedAccount;
  }
  function computeSummary() {
    const sessionDate = marketWindow().date;
    const todayPositions = state.positions.filter((p) => p.sessionDate === sessionDate);
    const closedToday = todayPositions.filter((p) => p.status === "closed");
    const openToday = todayPositions.filter((p) => p.status === "open");
    const allClosed = state.positions.filter((p) => p.status === "closed");
    const realizedPnlRs = round2(closedToday.reduce((sum, p) => sum + p.netPnlRs, 0));
    const unrealizedPnlRs = round2(openToday.reduce((sum, p) => sum + p.netPnlRs, 0));
    const dailyPnlRs = round2(realizedPnlRs + unrealizedPnlRs);
    const winsToday = closedToday.filter((p) => p.netPnlRs > 0).length;
    const lossesToday = closedToday.filter((p) => p.netPnlRs < 0).length;
    const allWins = allClosed.filter((p) => p.netPnlRs > 0).length;
    const cumulativePnlRs = round2(allClosed.reduce((sum, p) => sum + p.netPnlRs, 0));
    const paperBalanceRs = round2(state.config.paperCapital + cumulativePnlRs + unrealizedPnlRs);
    return {
      sessionDate,
      tradesToday: todayPositions.length,
      openCount: openToday.length,
      winsToday,
      lossesToday,
      realizedPnlRs,
      unrealizedPnlRs,
      dailyPnlRs,
      riskHalted: state.riskHaltedDate === sessionDate,
      profitLocked: state.profitLockedDate === sessionDate,
      winRatePct: allClosed.length > 0 ? round2(allWins / allClosed.length * 100) : 0,
      totalClosed: allClosed.length,
      cumulativePnlRs,
      paperBalanceRs
    };
  }
  function checkCentralPaperRisk(input) {
    const summary = computeSummary();
    const today = summary.sessionDate;
    const includedPositions = state.positions.filter((position) => position.signalId !== input.excludeSignalId);
    const includedOpen = includedPositions.filter((position) => position.sessionDate === today && position.status === "open");
    const closedToday = state.positions.filter((position) => position.sessionDate === today && position.status === "closed").sort((a, b) => (b.exitTime ?? 0) - (a.exitTime ?? 0));
    let consecutiveLosses = 0;
    for (const position of closedToday) {
      if (position.netPnlRs >= 0) break;
      consecutiveLosses++;
    }
    const lastStop = closedToday.find((position) => position.exitReason === "stop_loss");
    const currentOpenRiskRs = includedPositions.filter((position) => position.status === "open").reduce((sum, position) => sum + position.currentOptionPrice * position.quantity, 0);
    const config = {
      availableCapitalRs: state.config.paperCapital,
      sizingMode: state.config.riskSizingMode,
      fixedLots: state.config.lots,
      riskPerTradePct: state.config.riskPerTradePct,
      maximumRiskPerTradeRs: state.config.maxRiskPerTradeRs,
      maximumDailyLossRs: state.config.maxDailyLossRs,
      dailyProfitLockRs: state.config.dailyProfitLockRs,
      maximumOpenRiskRs: state.config.maxOpenRiskRs,
      maximumTradesPerDay: state.config.maxTradesPerDay,
      maximumConcurrentPositions: state.config.maxConcurrentPositions,
      maximumConsecutiveLosses: state.config.maxConsecutiveLosses,
      cooldownSeconds: state.config.cooldownBarsAfterSl * (state.config.timeframe === "15m" ? 900 : 300),
      killSwitch: state.config.killSwitch
    };
    const decision = evaluateCentralRisk(config, {
      dataFresh: input.dataFresh,
      dailyRealizedPnlRs: summary.realizedPnlRs,
      dailyUnrealizedPnlRs: summary.unrealizedPnlRs,
      tradesToday: summary.tradesToday,
      concurrentPositions: includedOpen.length,
      currentOpenRiskRs,
      consecutiveLosses,
      secondsSinceStopLoss: lastStop?.exitTime ? Math.floor(Date.now() / 1e3) - lastStop.exitTime : Number.POSITIVE_INFINITY,
      optionPremium: input.optionPremium,
      lotSize: input.lotSize,
      requestedLots: input.requestedLots,
      estimatedEntryFeesPerLotRs: state.config.brokeragePerTrade / 2
    });
    return decision;
  }
  function closePositionRecord(pos, exitSpot, exitReason, optionPriceOverride) {
    const dir = pos.direction === "long" ? 1 : -1;
    const spotPts = round2((exitSpot - pos.entrySpot) * dir);
    const estOptionExit = optionPriceOverride !== void 0 ? round2(Math.max(0.05, optionPriceOverride)) : round2(Math.max(0.05, pos.entryOptionPrice + spotPts * ATM_OPTION_DELTA));
    const optionPts = round2(estOptionExit - pos.entryOptionPrice);
    const grossPnlRs = round2(optionPts * pos.quantity);
    const netPnlRs = round2(grossPnlRs - pos.brokerageRs);
    const riskPts = Math.max(0.5, Math.abs(pos.entrySpot - pos.initialStopSpot));
    pos.status = "closed";
    pos.exitTime = Math.floor(Date.now() / 1e3);
    pos.exitSpot = round2(exitSpot);
    pos.currentSpot = round2(exitSpot);
    pos.exitOptionPrice = estOptionExit;
    pos.currentOptionPrice = estOptionExit;
    pos.exitReason = exitReason;
    pos.points = spotPts;
    pos.grossPnlRs = grossPnlRs;
    pos.netPnlRs = netPnlRs;
    pos.rMultiple = round2(spotPts / riskPts);
    const sign = netPnlRs >= 0 ? "+" : "";
    addLog(
      "trade",
      `${pos.mode.toUpperCase()} EXIT \xB7 ${pos.symbol} ${pos.optionType} (${pos.strategyName}) closed via ${exitReason.replaceAll("_", " ")} at spot ${round2(exitSpot)} \xB7 Net ${sign}\u20B9${netPnlRs.toFixed(2)}`,
      pos.symbol,
      pos.strategyId
    );
  }
  async function updateOpenPositionsWithSpot(symbol, latestSpot, marketMinutes, marketOpen, dataSource) {
    for (const pos of state.positions) {
      if (pos.status !== "open" || pos.symbol !== symbol) continue;
      if (pos.priceBasis === "option_premium") continue;
      if (dataSource !== "upstox_live" || !pos.instrumentKey) {
        pos.dataSourceClassification = dataSource === "unavailable" ? "UNAVAILABLE" : "STALE";
        continue;
      }
      const quote = await deps.getOptionQuote(pos.instrumentKey);
      if (!isBrokerPaperDataEligible(quote.source, quote.fresh) || quote.time < Math.floor(Date.now() / 1e3) - 20) {
        pos.dataSourceClassification = "STALE";
        continue;
      }
      const dir = pos.direction === "long" ? 1 : -1;
      const spotPts = round2((latestSpot - pos.entrySpot) * dir);
      pos.currentSpot = round2(latestSpot);
      pos.currentOptionPrice = round2(Math.max(0.05, quote.price));
      pos.dataSourceClassification = "LIVE_BROKER";
      pos.points = spotPts;
      pos.grossPnlRs = round2((pos.currentOptionPrice - pos.entryOptionPrice) * pos.quantity);
      pos.netPnlRs = round2(pos.grossPnlRs - pos.brokerageRs);
      const riskPts = Math.max(0.5, Math.abs(pos.entrySpot - pos.initialStopSpot));
      pos.rMultiple = round2(spotPts / riskPts);
      if (state.config.breakevenAtOneR && !pos.breakevenArmed && spotPts >= riskPts) {
        pos.stopSpot = pos.entrySpot;
        pos.breakevenArmed = true;
        addLog("info", `SL moved to breakeven (${round2(pos.entrySpot)}) on ${pos.symbol} ${pos.optionType} at +1R.`, symbol, pos.strategyId);
      }
      const slHit = (latestSpot - pos.stopSpot) * dir <= 0;
      const tpHit = (latestSpot - pos.targetSpot) * dir >= 0;
      if (slHit) {
        closePositionRecord(pos, pos.stopSpot, pos.breakevenArmed ? "breakeven" : "stop_loss", quote.price);
      } else if (tpHit) {
        closePositionRecord(pos, pos.targetSpot, "target", quote.price);
      } else if (marketOpen && marketMinutes >= state.config.autoSquareOffMinutes) {
        closePositionRecord(pos, latestSpot, "auto_squareoff", quote.price);
      }
    }
  }
  async function detectCandidatesForSymbol(symbol, candles, source) {
    const out = [];
    if (candles.length < 30) return out;
    const latestBarTime = candles[candles.length - 1].time;
    const stratParams = buildStrategyParams(state.config);
    const wantsBacktest = state.config.strategies.some(
      (s) => s === "vwap_orb" || s === "order_blocks" || s === "sniper"
    );
    if (wantsBacktest) {
      const analysis = runStrategyAnalysis(candles, state.config.timeframe, stratParams);
      const enabledSet = new Set(state.config.strategies);
      const recent = analysis.signals.filter((s) => enabledSet.has(s.strategyId)).slice(-4).reverse();
      for (const sig of recent) {
        const isFresh = sig.barIndex >= candles.length - 2 || latestBarTime - sig.time <= 900;
        out.push({
          id: `${symbol}:${sig.strategyId}:${sig.time}:${sig.direction}`,
          symbol,
          strategyId: sig.strategyId,
          strategyName: sig.strategyName,
          direction: sig.direction,
          optionType: sig.direction === "long" ? "CE" : "PE",
          time: sig.time,
          entrySpot: sig.entryPrice,
          stopSpot: sig.stopLoss,
          targetSpot: sig.takeProfit,
          riskPoints: sig.riskPoints,
          rrRatio: sig.rrRatio,
          reason: sig.reason,
          source,
          isFresh,
          strategyVersion: ALGO_STRATEGY_CATALOG[sig.strategyId].version,
          dataSourceClassification: classifyMarketDataSource(source),
          confirmationStatus: "CONFIRMED"
        });
      }
    }
    const wantsHlc = state.config.strategies.some(
      (s) => s === "hlc_fundflow" || s === "hlc_rejection"
    );
    if (wantsHlc) {
      const records = deps.getSnipperRecords().filter((r) => r.symbol === symbol);
      const bars15m = state.config.timeframe === "15m" ? closedHlcBars(candles) : closedHlcBars((await deps.getCandles(symbol, "15m")).candles);
      const latestDate = bars15m.length > 0 ? getIstDateKey(bars15m[bars15m.length - 1].time) : "";
      const record = records.find((r) => r.date === latestDate);
      if (record && bars15m.length >= 2) {
        const dayBars = bars15m.filter((b) => getIstDateKey(b.time) === latestDate);
        const hlcSignals = detectHlcSignals(record, dayBars);
        for (const sig of hlcSignals) {
          const stratId = sig.setup === "fundflow-break" ? "hlc_fundflow" : "hlc_rejection";
          if (!state.config.strategies.includes(stratId)) continue;
          const isFresh = latestBarTime - sig.entryTime <= 900;
          out.push({
            id: `${symbol}:${stratId}:${sig.entryTime}:${sig.side}`,
            symbol,
            strategyId: stratId,
            strategyName: ALGO_STRATEGY_CATALOG[stratId].shortName,
            direction: sig.side === "CE" ? "long" : "short",
            optionType: sig.side,
            time: sig.entryTime,
            entrySpot: sig.entry,
            stopSpot: sig.stop,
            targetSpot: sig.target1,
            riskPoints: round2(Math.abs(sig.entry - sig.stop)),
            rrRatio: Math.abs(sig.entry - sig.stop) > 0 ? round2(Math.abs(sig.target1 - sig.entry) / Math.abs(sig.entry - sig.stop)) : 1.5,
            reason: sig.trigger,
            source,
            isFresh,
            strategyVersion: ALGO_STRATEGY_CATALOG[stratId].version,
            dataSourceClassification: classifyMarketDataSource(source),
            confirmationStatus: "CONFIRMED"
          });
        }
      }
    }
    const patternMap = {
      "ENG+": "pattern_engulfing_bullish",
      "ENG-": "pattern_engulfing_bearish",
      "M-STR": "pattern_morning_star",
      "E-STR": "pattern_evening_star",
      HMR: "pattern_hammer_pinbar",
      "S-STR": "pattern_shooting_star"
    };
    const enabledPatternStrategies = state.config.strategies.filter((id) => id.startsWith("pattern_"));
    if (enabledPatternStrategies.length) {
      const enabled = new Set(enabledPatternStrategies);
      for (const hit of detectCandlePatterns(candles).slice(-8)) {
        const strategyId = patternMap[hit.shortTag];
        if (!strategyId || !enabled.has(strategyId)) continue;
        const bullish = hit.bias === "bullish";
        const riskPoints = Math.max(deps.symbols[symbol].tickSize, bullish ? hit.price - candles[hit.barIndex].low : candles[hit.barIndex].high - hit.price);
        out.push({
          id: `${symbol}:${strategyId}:${hit.time}:${hit.bias}`,
          symbol,
          strategyId,
          strategyName: ALGO_STRATEGY_CATALOG[strategyId].shortName,
          direction: bullish ? "long" : "short",
          optionType: bullish ? "CE" : "PE",
          time: hit.time,
          entrySpot: hit.price,
          stopSpot: bullish ? hit.price - riskPoints : hit.price + riskPoints,
          targetSpot: bullish ? hit.price + riskPoints * 1.5 : hit.price - riskPoints * 1.5,
          riskPoints,
          rrRatio: 1.5,
          reason: hit.description,
          source,
          isFresh: latestBarTime - hit.time <= 900,
          strategyVersion: ALGO_STRATEGY_CATALOG[strategyId].version,
          dataSourceClassification: classifyMarketDataSource(source),
          confirmationStatus: "CONFIRMED"
        });
      }
    }
    return out.sort((a, b) => b.time - a.time);
  }
  async function scanDualSideSniper(symbol, spotCandles, spotSource, sessionDate, monitoringOnly = false) {
    if (!(monitoringOnly ? monitoringSettings.enabledStrategies.includes("sniper_dual_side") : state.config.strategies.includes("sniper_dual_side"))) return [];
    const block = (reason) => {
      if (state.lastScanNote !== reason) addLog("skip", `Dual-Side Sniper blocked: ${reason}`, symbol, "sniper_dual_side");
      state.lastScanNote = reason;
      for (const position of state.positions) {
        if (position.strategyId === "sniper_dual_side" && position.status === "open") {
          position.dataSourceClassification = "STALE";
        }
      }
      if (monitoringOnly && localStore && workerLeaseToken) {
        const category = /stale|unavailable|feed|quote|data gap|disconnect|authentication/i.test(reason) ? "CONNECTION_FAILURE" : "DATA_QUALITY_BLOCK";
        const minute = Math.floor(nowSeconds2() / 60);
        const eventId = createHash3("sha256").update(`monitor-block:${symbol}:${category}:${minute}:${reason}`).digest("hex");
        localStore.recordMonitoringEvent({ eventId, strategyId: "sniper_dual_side", version: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, category, eventTime: nowSeconds2(), detectedAt: nowSeconds2(), source: "UNAVAILABLE", payload: { symbol, reason, monitoringOnly: true } }, workerLeaseToken);
      }
      return [];
    };
    if (state.config.mode !== "paper") return block("PAPER mode is required. Live execution remains disabled.");
    if (monitoringOnly && !deps.resolveOptionQuote && (!accessToken() || monitoringBrokerStatus !== "AUTHENTICATED")) return block("Upstox read-only authentication has not been validated for this worker session; monitoring remains blocked.");
    if (spotSource !== "upstox_live") return block(`underlying feed is ${spotSource || "unavailable"}; broker-only execution is fail-closed.`);
    const record = deps.getSnipperRecords().find((row) => row.symbol === symbol && row.date === sessionDate && row.sessionStatus !== "holiday");
    if (!record) return block(`no saved SNIPPER calculation record for ${sessionDate}; existing formula was not recomputed from substitute data.`);
    const sniperLevel = deriveSnipperRecord(record).sniper;
    const spot = spotCandles.at(-1)?.close;
    if (!spot || !Number.isFinite(spot)) return block("underlying candle is missing or invalid.");
    const meta = deps.symbols[symbol];
    const [ceQuote, peQuote] = await Promise.all([
      resolveOption(symbol, meta, spot, "CE", sessionDate),
      resolveOption(symbol, meta, spot, "PE", sessionDate)
    ]);
    if (!ceQuote.instrumentKey || !peQuote.instrumentKey || ceQuote.instrumentKey === peQuote.instrumentKey || ceQuote.strike !== peQuote.strike || ceQuote.expiry !== peQuote.expiry) {
      return block("CE and PE contract identity, strike, or expiry does not match.");
    }
    if (monitoringOnly && (!isBrokerPaperDataEligible(ceQuote.priceSource, ceQuote.quoteFresh) || !isBrokerPaperDataEligible(peQuote.priceSource, peQuote.quoteFresh) || nowSeconds2() - ceQuote.quoteTime > 20 || nowSeconds2() - peQuote.quoteTime > 20 || ceQuote.quoteTime > nowSeconds2() + 1 || peQuote.quoteTime > nowSeconds2() + 1)) {
      return block("monitoring requires fresh broker quotes for both matching option contracts; stale or estimated premiums are rejected.");
    }
    const [ceData, peData] = await Promise.all([
      deps.getContractCandles(ceQuote.instrumentKey, "5m"),
      deps.getContractCandles(peQuote.instrumentKey, "5m")
    ]);
    if (ceData.source !== "upstox_live" || peData.source !== "upstox_live" || ceData.candles.length < 2 || peData.candles.length < 2) {
      return block("fresh Upstox CE and PE candles are unavailable; Yahoo and estimated premiums are excluded.");
    }
    const now2 = nowSeconds2();
    const pair = analyzeSniperPair({
      symbol,
      strike: ceQuote.strike,
      expiry: ceQuote.expiry,
      sniperLevel,
      timeframeSeconds: 300,
      asOfSeconds: now2,
      maxStaleSeconds: 360,
      sniperLevelsBySession: Object.fromEntries(deps.getSnipperRecords().filter((row) => row.symbol === symbol).map((row) => [row.date, deriveSnipperRecord(row).sniper])),
      settings: { ...DEFAULT_SNIPER_STRATEGY_SETTINGS, strategyMode: state.config.sniperStrategyMode },
      ce: { symbol, strike: ceQuote.strike, expiry: ceQuote.expiry, optionType: "CE", instrumentKey: ceQuote.instrumentKey, lotSize: ceQuote.lotSize, source: "upstox_live", candles: ceData.candles },
      pe: { symbol, strike: peQuote.strike, expiry: peQuote.expiry, optionType: "PE", instrumentKey: peQuote.instrumentKey, lotSize: peQuote.lotSize, source: "upstox_live", candles: peData.candles },
      underlying: { symbol, source: "upstox_live", candles: spotCandles }
    });
    if (!pair.readiness.ready) return block(pair.readiness.reason);
    if (monitoringOnly) {
      const history = localStore?.monitoringEventsForDate(sessionDate) ?? [];
      const lastFailure = [...history].reverse().find((event) => event.category === "CONNECTION_FAILURE");
      const lastRecovery = [...history].reverse().find((event) => event.category === "CONNECTION_RESTORED");
      if (lastFailure && (!lastRecovery || Number(lastRecovery.eventTime) < Number(lastFailure.eventTime))) {
        const recoveryId = createHash3("sha256").update(`monitor-recovered:${lastFailure.eventId}`).digest("hex");
        localStore?.recordMonitoringEvent({ eventId: recoveryId, strategyId: "sniper_dual_side", version: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, category: "CONNECTION_RESTORED", eventTime: now2, detectedAt: now2, source: "LIVE_BROKER", payload: { symbol, recoveredAfterEventId: lastFailure.eventId, message: "Fresh synchronized broker data is available again.", monitoringOnly: true } }, workerLeaseToken);
      }
      const monitorBars = pair.bars.flatMap((bar) => [
        { instrumentKey: ceQuote.instrumentKey, optionType: "CE", timeframe: "5m", time: bar.time, source: "LIVE_BROKER", open: bar.ce.open, high: bar.ce.high, low: bar.ce.low, close: bar.ce.close, volume: bar.ce.volume },
        { instrumentKey: peQuote.instrumentKey, optionType: "PE", timeframe: "5m", time: bar.time, source: "LIVE_BROKER", open: bar.pe.open, high: bar.pe.high, low: bar.pe.low, close: bar.pe.close, volume: bar.pe.volume },
        { instrumentKey: meta.upstoxInstrumentKey, optionType: "SPOT", timeframe: "5m", time: bar.time, source: "LIVE_BROKER", open: bar.underlying.open, high: bar.underlying.high, low: bar.underlying.low, close: bar.underlying.close, volume: bar.underlying.volume }
      ]);
      localStore?.saveMonitoringCandles(sessionDate, monitorBars, workerLeaseToken);
      const actionableWindow = marketWindow().minutes >= 5 && marketWindow().minutes < 360;
      const recentSignals = pair.signals.filter((signal) => (signal.confirmationTime ?? signal.candleCloseTime) >= now2 - 360 && (signal.confirmationTime ?? signal.candleCloseTime) <= now2 + 1);
      for (const signal of recentSignals) {
        const category = signal.provisional ? "PROVISIONAL" : signal.type === "SNIPER_INVALIDATED" ? "INVALIDATED" : "CONFIRMED";
        const eventId = monitoringEventId({ strategyId: "sniper_dual_side", strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, contract: `${symbol}:${ceQuote.strike}:${ceQuote.expiry}:${signal.optionType}`, candleTime: signal.candleOpenTime, kind: `${signal.type}:${category}` });
        const notificationCategory = category === "PROVISIONAL" ? "PROVISIONAL_SIGNAL" : "CONFIRMED_SIGNAL";
        const alertEnabled = category === "CONFIRMED" ? monitoringSettings.notificationCategories.includes("CONFIRMED_SIGNAL") : category === "PROVISIONAL" && monitoringSettings.provisionalAlerts && monitoringSettings.notificationCategories.includes("PROVISIONAL_SIGNAL");
        localStore?.recordMonitoringEvent({ eventId, strategyId: "sniper_dual_side", version: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, category, eventTime: signal.confirmationTime ?? signal.candleCloseTime, detectedAt: now2, source: "LIVE_BROKER", notify: alertEnabled && actionableWindow, payload: { ...signal, symbol, dataSource: "LIVE_BROKER", monitoringOnly: true, actionableWindow, notificationCategory } }, workerLeaseToken);
      }
      updateMonitoringOutcomes(sessionDate);
      return [];
    }
    const managerKey = `${symbol}:${ceQuote.strike}:${ceQuote.expiry}`;
    const persistedManager = state.sniperManagerStates[managerKey];
    const configFingerprint = createHash3("sha256").update(JSON.stringify({
      strategyId: "sniper_dual_side",
      strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
      mode: state.config.sniperStrategyMode,
      exit: state.config.sniperExitPolicy,
      reversal: state.config.sniperReversalPolicy,
      lots: state.config.lots,
      brokerage: state.config.brokeragePerTrade,
      slippage: state.config.slippagePoints,
      capital: state.config.paperCapital,
      maxRisk: state.config.maxRiskPerTradeRs,
      maxOpenRisk: state.config.maxOpenRiskRs,
      maxConcurrent: state.config.maxConcurrentPositions,
      cooldown: state.config.cooldownBarsAfterSl,
      maxDailyLoss: state.config.maxDailyLossRs,
      profitLock: state.config.dailyProfitLockRs,
      maxTrades: state.config.maxTradesPerDay
    })).digest("hex");
    if (persistedManager?.position && persistedManager.sessionDate !== sessionDate) {
      return block("an open Sniper position belongs to another session; manual reconciliation is required before new execution.");
    }
    if (persistedManager?.position && persistedManager.configurationFingerprint && persistedManager.configurationFingerprint !== configFingerprint) {
      return block("Sniper settings changed while a position was active; manual reconciliation is required before management resumes.");
    }
    if (persistedManager?.lastProcessedCandleTime) {
      const nextBar = pair.bars.find((bar) => bar.time > persistedManager.lastProcessedCandleTime);
      if (nextBar && getIstDateKey(nextBar.time) === persistedManager.sessionDate && nextBar.time > persistedManager.lastProcessedCandleTime + 300) {
        return block("market-data gap detected after the durable candle checkpoint; reconciliation is required before resuming.");
      }
    }
    const bothQuotesFresh = isBrokerPaperDataEligible(ceQuote.priceSource, ceQuote.quoteFresh) && isBrokerPaperDataEligible(peQuote.priceSource, peQuote.quoteFresh);
    const forwardExecution = {
      nowSeconds: now2,
      allowNewEntries: state.config.armed && bothQuotesFresh,
      maximumSignalAgeSeconds: 300,
      replaySignalIds: /* @__PURE__ */ new Set(),
      state: state.sniperManagerStates[managerKey],
      strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
      configurationFingerprint: configFingerprint,
      workerStartedAt,
      quotes: {
        CE: { price: ceQuote.ltp, time: ceQuote.quoteTime, source: "upstox_live", fresh: ceQuote.quoteFresh && ceQuote.quoteTime >= now2 - 20 },
        PE: { price: peQuote.ltp, time: peQuote.quoteTime, source: "upstox_live", fresh: peQuote.quoteFresh && peQuote.quoteTime >= now2 - 20 }
      },
      riskCheck: (signal, entryExecutionPrice, quantity) => {
        const risk = checkCentralPaperRisk({ dataFresh: bothQuotesFresh, optionPremium: entryExecutionPrice, lotSize: ceQuote.lotSize, requestedLots: state.config.lots, symbol, excludeSignalId: state.sniperManagerStates[managerKey]?.position?.signal.id });
        if (!risk.allowed) return risk.reason;
        if (risk.approvedLots * ceQuote.lotSize < quantity) return `Central risk permits ${risk.approvedLots} lot(s); configured quantity requires ${state.config.lots}. Reduce configured lots before enabling this entry.`;
        return null;
      }
    };
    const managed = manageSniperPositions(pair, {
      ...DEFAULT_POSITION_MANAGEMENT_CONFIG,
      policy: state.config.sniperExitPolicy,
      reversalPolicy: state.config.sniperReversalPolicy,
      lotSize: ceQuote.lotSize,
      lots: state.config.lots,
      brokeragePerOrderRs: state.config.brokeragePerTrade / 2,
      slippagePoints: state.config.slippagePoints,
      maximumDailyTrades: state.config.maxTradesPerDay,
      maximumDailyLossRs: state.config.maxDailyLossRs,
      cooldownSeconds: state.config.cooldownBarsAfterSl * 300
    }, forwardExecution);
    if (managed.managerState) {
      managed.managerState.lastSuccessfulReconciliationAt = bothQuotesFresh ? now2 : managed.managerState.lastSuccessfulReconciliationAt;
      state.sniperManagerStates[managerKey] = managed.managerState;
    }
    const signalById = new Map(pair.signals.map((signal) => [signal.id, signal]));
    for (const signal of pair.signals) {
      if (localStore && workerLeaseToken) localStore.saveSignal({ ...signal, strategyId: "sniper_dual_side", strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, source: "upstox_live" }, workerLeaseToken, ALGO_STRATEGY_CATALOG.sniper_dual_side.version, signal.provisional ? "PROVISIONAL" : "CONFIRMED");
    }
    for (const event of managed.events) {
      const eventKey = `sniper-event:${event.signalId ?? "position"}:${event.kind}:${event.time}`;
      if (state.processedSignalIds.includes(eventKey)) continue;
      state.processedSignalIds.push(eventKey);
      addLog(event.kind === "ENTRY" || event.kind === "EXIT" || event.kind === "REVERSAL_EXIT" ? "trade" : event.kind === "ENTRY_BLOCKED" ? "skip" : "signal", `${event.kind}: ${event.reason}`, symbol, "sniper_dual_side");
    }
    for (const rejected of managed.blockedSignals) {
      const key2 = `sniper-blocked:${rejected.signalId}:${rejected.reason}`;
      if (!state.processedSignalIds.includes(key2)) {
        state.processedSignalIds.push(key2);
        addLog("skip", `Dual-Side Sniper blocked ${rejected.signalId}: ${rejected.reason}`, symbol, "sniper_dual_side");
        const signal = signalById.get(rejected.signalId);
        if (signal && localStore && workerLeaseToken) localStore.saveSignal({ ...signal, strategyId: "sniper_dual_side", source: "upstox_live", blockedReason: rejected.reason }, workerLeaseToken, ALGO_STRATEGY_CATALOG.sniper_dual_side.version, "BLOCKED");
      }
    }
    for (const trade of managed.trades) {
      const existingIndex = state.positions.findIndex((position2) => position2.strategyId === "sniper_dual_side" && position2.signalId === trade.signalId);
      const signal = signalById.get(trade.signalId);
      const underlying = pair.bars.find((bar) => bar.time === trade.entryTime)?.underlying.close ?? spot;
      const position = {
        id: existingIndex >= 0 ? state.positions[existingIndex].id : `dual-${trade.signalId}`,
        signalId: trade.signalId,
        signalVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
        sessionDate: getIstDateKey(trade.entryTime),
        mode: "paper",
        symbol,
        strategyId: "sniper_dual_side",
        strategyName: ALGO_STRATEGY_CATALOG.sniper_dual_side.shortName,
        direction: "long",
        optionType: trade.side,
        strike: signal?.strike ?? ceQuote.strike,
        tradingSymbol: `${symbol} ${signal?.strike ?? ceQuote.strike} ${trade.side} ${ceQuote.expiry}`,
        instrumentKey: trade.side === "CE" ? ceQuote.instrumentKey : peQuote.instrumentKey,
        expiry: ceQuote.expiry,
        lotSize: ceQuote.lotSize,
        lots: state.config.lots,
        quantity: trade.quantity,
        entryTime: trade.entryTime,
        entrySpot: underlying,
        currentSpot: spot,
        entryOptionPrice: trade.entryPrice,
        currentOptionPrice: trade.exitPrice,
        stopSpot: trade.finalStop,
        initialStopSpot: trade.initialStop,
        targetSpot: trade.target2,
        target1OptionPrice: trade.target1,
        target2OptionPrice: trade.target2,
        mfePoints: trade.mfePoints,
        maePoints: trade.maePoints,
        breakevenArmed: trade.stopChanges.some((change) => /break-even/i.test(change.reason)),
        status: "closed",
        exitTime: trade.exitTime,
        exitSpot: spot,
        exitOptionPrice: trade.exitPrice,
        exitReason: trade.exitReason.toLowerCase(),
        grossPnlRs: trade.grossPnlRs,
        brokerageRs: trade.brokerageRs,
        statutoryChargesRs: trade.statutoryChargesRs,
        netPnlRs: trade.netPnlRs,
        points: round2(trade.exitPrice - trade.entryPrice),
        rMultiple: 0,
        signalReason: signal?.confirmationReason ?? "Confirmed synchronized CE/PE Sniper setup.",
        priceSource: "upstox_live",
        priceBasis: "option_premium",
        dataSourceClassification: "LIVE_BROKER"
      };
      if (existingIndex >= 0) state.positions[existingIndex] = position;
      else state.positions.unshift(position);
      state.processedSignalIds.push(trade.signalId);
    }
    const open = managed.openPosition;
    if (open) {
      const existingIndex = state.positions.findIndex((position) => position.strategyId === "sniper_dual_side" && position.signalId === open.signalId);
      if (!bothQuotesFresh && existingIndex >= 0) {
        state.positions[existingIndex].dataSourceClassification = "STALE";
      } else {
        const signal = signalById.get(open.signalId);
        const position = {
          id: existingIndex >= 0 ? state.positions[existingIndex].id : `dual-${open.signalId}`,
          signalId: open.signalId,
          signalVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
          sessionDate: getIstDateKey(open.entryTime),
          mode: "paper",
          symbol,
          strategyId: "sniper_dual_side",
          strategyName: ALGO_STRATEGY_CATALOG.sniper_dual_side.shortName,
          direction: "long",
          optionType: open.side,
          strike: signal?.strike ?? ceQuote.strike,
          tradingSymbol: `${symbol} ${signal?.strike ?? ceQuote.strike} ${open.side} ${ceQuote.expiry}`,
          instrumentKey: open.side === "CE" ? ceQuote.instrumentKey : peQuote.instrumentKey,
          expiry: ceQuote.expiry,
          lotSize: ceQuote.lotSize,
          lots: state.config.lots,
          quantity: open.quantity,
          entryTime: open.entryTime,
          entrySpot: spot,
          currentSpot: spot,
          entryOptionPrice: open.entryPrice,
          currentOptionPrice: open.side === "CE" ? ceQuote.ltp : peQuote.ltp,
          stopSpot: open.currentStop,
          initialStopSpot: open.initialStop,
          targetSpot: open.target2,
          target1OptionPrice: open.target1,
          target2OptionPrice: open.target2,
          mfePoints: open.mfePoints,
          maePoints: open.maePoints,
          breakevenArmed: open.breakEvenActive,
          status: "open",
          grossPnlRs: 0,
          brokerageRs: state.config.brokeragePerTrade,
          netPnlRs: open.unrealizedNetPnlRs,
          points: round2(open.currentPrice - open.entryPrice),
          rMultiple: 0,
          signalReason: signal?.confirmationReason ?? "Confirmed synchronized CE/PE Sniper setup.",
          priceSource: "upstox_live",
          priceBasis: "option_premium",
          dataSourceClassification: "LIVE_BROKER"
        };
        if (existingIndex >= 0) state.positions[existingIndex] = position;
        else state.positions.unshift(position);
        if (state.processedSignalIds.includes(open.signalId) === false) state.processedSignalIds.push(open.signalId);
      }
    }
    return pair.signals.map((signal) => ({
      id: signal.id,
      symbol,
      strategyId: "sniper_dual_side",
      strategyName: ALGO_STRATEGY_CATALOG.sniper_dual_side.shortName,
      direction: signal.bias === "bullish" ? "long" : "short",
      optionType: signal.optionType,
      time: signal.timestamp,
      entrySpot: signal.underlyingClose,
      stopSpot: signal.invalidationLevel,
      targetSpot: signal.targetPrice,
      riskPoints: Math.abs(signal.triggerPrice - signal.invalidationLevel),
      rrRatio: 2,
      reason: signal.confirmationReason,
      source: "upstox_live",
      isFresh: !signal.provisional && now2 - (signal.confirmationTime ?? signal.candleCloseTime) <= 300,
      strategyVersion: ALGO_STRATEGY_CATALOG.sniper_dual_side.version,
      dataSourceClassification: "LIVE_BROKER",
      confirmationStatus: signal.provisional ? "PROVISIONAL" : "CONFIRMED"
    }));
  }
  async function submitLiveGttOrder(token, instrumentKey, quantity, entryLimit, stopPrice, targetPrice) {
    const algoName = process.env.UPSTOX_ALGO_NAME?.trim();
    try {
      assertLiveTradingDisabled();
      const resp = await fetch("https://api.upstox.com/v3/order/gtt/place", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8e3),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          ...algoName ? { "X-Algo-Name": algoName } : {}
        },
        body: JSON.stringify({
          type: "MULTIPLE",
          product: "I",
          transaction_type: "BUY",
          quantity,
          instrument_token: instrumentKey,
          rules: [
            { strategy: "ENTRY", trigger_type: "IMMEDIATE", trigger_price: round2(entryLimit) },
            { strategy: "TARGET", trigger_type: "IMMEDIATE", trigger_price: round2(targetPrice) },
            { strategy: "STOPLOSS", trigger_type: "IMMEDIATE", trigger_price: round2(stopPrice) }
          ]
        })
      });
      const json = await resp.json();
      if (resp.ok && json.status === "success" && json.data?.gtt_order_ids?.[0]) {
        return {
          ok: true,
          orderId: json.data.gtt_order_ids[0],
          message: "Multi-leg GTT bracket order submitted to Upstox."
        };
      }
      return {
        ok: false,
        message: json.errors?.[0]?.message ?? `Upstox rejected order (HTTP ${resp.status}).`
      };
    } catch {
      return {
        ok: false,
        message: "Network timeout contacting Upstox GTT endpoint. Check Upstox Orders before retrying."
      };
    }
  }
  async function executeCandidate(candidate, allowExecution, marketOpen, sessionDate, minutes) {
    if (localStore && !workerLeaseOwned) {
      addLog("risk", `Execution blocked for ${candidate.symbol}: this server does not own the durable worker lease.`, candidate.symbol, candidate.strategyId);
      return;
    }
    if (!allowExecution || !state.config.armed) return;
    if (state.processedSignalIds.includes(candidate.id)) return;
    if (!candidate.isFresh) return;
    if (!state.config.acceptAllSignals) {
      addLog("skip", `Queued ${candidate.symbol} ${candidate.optionType}: auto-accept all signals is OFF (review manually).`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.riskHaltedDate === sessionDate) {
      addLog("skip", `Skipped ${candidate.symbol} ${candidate.optionType}: daily loss limit halt active.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.profitLockedDate === sessionDate) {
      addLog("skip", `Skipped ${candidate.symbol} ${candidate.optionType}: daily profit target (\u20B9${state.config.dailyProfitLockRs}) already locked for today.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.config.cooldownBarsAfterSl > 0) {
      const tfSec = state.config.timeframe === "15m" ? 900 : 300;
      const lastSl = state.positions.find(
        (p) => p.symbol === candidate.symbol && p.sessionDate === sessionDate && p.exitReason === "stop_loss" && p.exitTime
      );
      if (lastSl && lastSl.exitTime && Math.floor(Date.now() / 1e3) - lastSl.exitTime < state.config.cooldownBarsAfterSl * tfSec) {
        addLog("skip", `Cooldown active on ${candidate.symbol} after recent SL hit (waiting ${state.config.cooldownBarsAfterSl} candles).`, candidate.symbol, candidate.strategyId);
        state.processedSignalIds.push(candidate.id);
        return;
      }
    }
    if (minutes < state.config.entryStartMinutes || minutes >= state.config.entryCutoffMinutes) {
      addLog("skip", `Skipped ${candidate.symbol} ${candidate.optionType}: outside entry window.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const summary = computeSummary();
    if (summary.tradesToday >= state.config.maxTradesPerDay) {
      addLog("skip", `Skipped ${candidate.symbol} ${candidate.optionType}: max ${state.config.maxTradesPerDay} trades/day reached.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.positions.some((p) => p.status === "open" && p.symbol === candidate.symbol)) {
      addLog("skip", `Skipped ${candidate.symbol} ${candidate.optionType}: position already open for ${candidate.symbol}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const token = accessToken();
    const meta = deps.symbols[candidate.symbol];
    const opt = await resolveOption(candidate.symbol, meta, candidate.entrySpot, candidate.optionType, sessionDate);
    if (state.config.mode === "paper" && !isBrokerPaperDataEligible(opt.priceSource, opt.quoteFresh)) {
      addLog("skip", `Skipped ${candidate.symbol} ${candidate.optionType}: fresh Upstox option quote required; estimated or stale option prices are blocked in PAPER execution.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (candidate.source !== "upstox_live") {
      addLog("skip", `Skipped ${candidate.symbol} ${candidate.optionType}: signal data source ${candidate.source || "unavailable"} is not eligible for broker-data PAPER execution.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const riskDecision = checkCentralPaperRisk({ dataFresh: isBrokerPaperDataEligible(opt.priceSource, opt.quoteFresh), optionPremium: opt.askPrice, lotSize: opt.lotSize, requestedLots: state.config.lots, symbol: candidate.symbol });
    if (!riskDecision.allowed) {
      addLog("risk", `Blocked ${candidate.symbol} ${candidate.optionType}: ${riskDecision.reason}`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const approvedLots = riskDecision.approvedLots;
    const qty = opt.lotSize * approvedLots;
    const estCostRs = round2(opt.askPrice * qty);
    if (estCostRs > state.config.maxPremiumPerTradeRs) {
      addLog("skip", `Skipped ${candidate.symbol} ${candidate.optionType}: premium \u20B9${estCostRs.toFixed(0)} exceeds max \u20B9${state.config.maxPremiumPerTradeRs}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.config.mode === "paper") {
      const slipSpot = candidate.direction === "long" ? state.config.slippagePoints : -state.config.slippagePoints;
      const entrySpot = round2(candidate.entrySpot + slipSpot);
      const entryOpt = round2(opt.askPrice + Math.abs(state.config.slippagePoints) * ATM_OPTION_DELTA);
      const slBuf = Math.max(0, state.config.slBufferPts);
      const bufferedStop = round2(
        candidate.direction === "long" ? candidate.stopSpot - slBuf : candidate.stopSpot + slBuf
      );
      const pos = {
        id: `algo-${randomUUID3().slice(0, 8)}`,
        signalId: candidate.id,
        signalVersion: candidate.strategyVersion ?? ALGO_STRATEGY_CATALOG[candidate.strategyId].version,
        configurationFingerprint: strategyConfigFingerprint(state.config, candidate.strategyId),
        sessionDate,
        mode: "paper",
        symbol: candidate.symbol,
        strategyId: candidate.strategyId,
        strategyName: candidate.strategyName,
        direction: candidate.direction,
        optionType: candidate.optionType,
        strike: opt.strike,
        tradingSymbol: opt.tradingSymbol,
        instrumentKey: opt.instrumentKey,
        lotSize: opt.lotSize,
        lots: approvedLots,
        quantity: qty,
        entryTime: nowSeconds2(),
        entrySpot,
        currentSpot: entrySpot,
        entryOptionPrice: entryOpt,
        currentOptionPrice: entryOpt,
        stopSpot: bufferedStop,
        initialStopSpot: bufferedStop,
        targetSpot: candidate.targetSpot,
        breakevenArmed: false,
        status: "open",
        grossPnlRs: 0,
        brokerageRs: state.config.brokeragePerTrade,
        netPnlRs: -state.config.brokeragePerTrade,
        points: 0,
        rMultiple: 0,
        signalReason: candidate.reason,
        priceSource: opt.priceSource,
        expiry: opt.expiry,
        priceBasis: "underlying_spot",
        dataSourceClassification: "LIVE_BROKER"
      };
      state.positions.unshift(pos);
      state.processedSignalIds.push(candidate.id);
      addLog(
        "trade",
        `PAPER BUY \xB7 ${opt.tradingSymbol} \xD7${qty} at \u20B9${entryOpt.toFixed(2)} (${candidate.strategyName}) \xB7 Spot SL ${candidate.stopSpot} / Target ${candidate.targetSpot}`,
        candidate.symbol,
        candidate.strategyId
      );
      return;
    }
    if (!marketOpen) {
      addLog("skip", `LIVE skipped ${candidate.symbol} ${candidate.optionType}: exchange session is closed.`, candidate.symbol, candidate.strategyId);
      return;
    }
    if (!token || candidate.source !== "upstox_live" || !opt.instrumentKey || opt.priceSource !== "upstox_live" || !opt.quoteFresh) {
      addLog("skip", `LIVE skipped ${candidate.symbol} ${candidate.optionType}: live Upstox feed/quote unavailable or stale.`, candidate.symbol, candidate.strategyId);
      return;
    }
    const acct = await refreshAccountSnapshot(true);
    if (!acct.hasStaticIp) {
      addLog("risk", `LIVE blocked ${candidate.symbol}: register a static IP in Upstox My Apps before API execution.`, candidate.symbol, candidate.strategyId);
      state.config.armed = false;
      return;
    }
    if (acct.availableMargin === null || acct.availableMargin < estCostRs) {
      addLog("skip", `LIVE skipped ${candidate.symbol} ${candidate.optionType}: available margin \u20B9${acct.availableMargin ?? 0} below \u20B9${estCostRs}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const optRiskPts = Math.max(opt.tickSize * 5, round2(candidate.riskPoints * ATM_OPTION_DELTA));
    const optSl = round2(Math.max(opt.tickSize, opt.askPrice - optRiskPts));
    const optTarget = round2(opt.askPrice + optRiskPts * Math.max(1.5, candidate.rrRatio));
    state.processedSignalIds.push(candidate.id);
    const submitRes = await submitLiveGttOrder(
      token,
      opt.instrumentKey,
      qty,
      opt.askPrice,
      optSl,
      optTarget
    );
    if (submitRes.ok) {
      const pos = {
        id: `live-${randomUUID3().slice(0, 8)}`,
        sessionDate,
        mode: "live",
        symbol: candidate.symbol,
        strategyId: candidate.strategyId,
        strategyName: candidate.strategyName,
        direction: candidate.direction,
        optionType: candidate.optionType,
        strike: opt.strike,
        tradingSymbol: opt.tradingSymbol,
        instrumentKey: opt.instrumentKey,
        lotSize: opt.lotSize,
        lots: state.config.lots,
        quantity: qty,
        entryTime: nowSeconds2(),
        entrySpot: candidate.entrySpot,
        currentSpot: candidate.entrySpot,
        entryOptionPrice: opt.askPrice,
        currentOptionPrice: opt.askPrice,
        stopSpot: candidate.stopSpot,
        initialStopSpot: candidate.stopSpot,
        targetSpot: candidate.targetSpot,
        breakevenArmed: false,
        status: "open",
        grossPnlRs: 0,
        brokerageRs: state.config.brokeragePerTrade,
        netPnlRs: -state.config.brokeragePerTrade,
        points: 0,
        rMultiple: 0,
        brokerOrderId: submitRes.orderId,
        signalReason: candidate.reason,
        priceSource: "upstox_live"
      };
      state.positions.unshift(pos);
      addLog(
        "trade",
        `LIVE GTT SUBMITTED \xB7 ${opt.tradingSymbol} \xD7${qty} (ID ${submitRes.orderId}) \xB7 Entry \u20B9${opt.askPrice} / SL \u20B9${optSl} / Tgt \u20B9${optTarget}`,
        candidate.symbol,
        candidate.strategyId
      );
    } else {
      addLog("error", `LIVE GTT not placed for ${opt.tradingSymbol}: ${submitRes.message}`, candidate.symbol, candidate.strategyId);
    }
  }
  async function runScan(allowExecution, manualTrigger = false, monitoringOnly = false) {
    if (localStore && !workerLeaseOwned) {
      state.lastScanNote = "Scan blocked: another local process owns the worker lease.";
      return;
    }
    if (scanning) return;
    scanning = true;
    try {
      const { open, date, minutes } = marketWindow();
      const collected = [];
      for (const symbol of state.config.symbols) {
        if (!deps.symbols[symbol]) continue;
        const { candles, source } = await deps.getCandles(symbol, state.config.timeframe);
        if (candles.length < 25) continue;
        const latestSpot = candles[candles.length - 1].close;
        if (!monitoringOnly) await updateOpenPositionsWithSpot(symbol, latestSpot, minutes, open, source);
        const symCandidates = await detectCandidatesForSymbol(symbol, candles, source);
        const premiumSniperCandidates = await scanDualSideSniper(symbol, candles, source, date, monitoringOnly);
        collected.push(...symCandidates, ...premiumSniperCandidates);
        for (const candidate of [...symCandidates, ...premiumSniperCandidates]) {
          if (localStore && workerLeaseToken) localStore.saveSignal(candidate, workerLeaseToken, candidate.strategyVersion ?? "1.0.0", candidate.confirmationStatus ?? "CONFIRMED");
        }
        if (allowExecution && state.config.armed && open && state.profitLockedDate !== date) {
          for (const cand of symCandidates.filter((c) => c.isFresh && c.strategyId !== "sniper_dual_side")) {
            await executeCandidate(cand, true, open, date, minutes);
          }
        }
      }
      const summary = computeSummary();
      if (state.config.armed && summary.dailyPnlRs <= -Math.abs(state.config.maxDailyLossRs)) {
        state.config.armed = false;
        state.riskHaltedDate = date;
        addLog(
          "risk",
          `RISK HALT \xB7 Daily P&L \u20B9${summary.dailyPnlRs.toFixed(2)} breached max loss limit of \u20B9${state.config.maxDailyLossRs}. Auto-execution disarmed.`
        );
      } else if (state.config.armed && state.profitLockedDate !== date && state.config.dailyProfitLockRs > 0 && summary.dailyPnlRs >= state.config.dailyProfitLockRs) {
        for (const p of state.positions) {
          if (p.status === "open" && p.mode === "paper") {
            closePositionRecord(p, p.currentSpot, "profit_lock");
          }
        }
        state.profitLockedDate = date;
        addLog(
          "risk",
          `PROFIT LOCKED \xB7 Daily target \u20B9${state.config.dailyProfitLockRs} reached (P&L \u20B9${summary.dailyPnlRs.toFixed(2)}). New entries paused today; scanner stays armed for the next session.`
        );
      }
      lastCandidates = collected.sort((a, b) => b.time - a.time).slice(0, 12);
      state.lastScanAt = nowSeconds2();
      state.lastScanNote = open ? `Scanned ${state.config.symbols.length} indices \xB7 ${lastCandidates.length} signals detected.` : `Market closed \xB7 Scanned latest real candles across ${state.config.symbols.length} indices (${lastCandidates.length} recent signals ready to review).`;
      if (manualTrigger) {
        addLog("info", `Manual scan completed: ${state.lastScanNote}`);
      }
      saveState();
    } catch (err) {
      if (monitoringOnly && localStore && workerLeaseToken) {
        const message = err instanceof Error ? err.message : "Market observation failed.";
        const eventId = createHash3("sha256").update(`monitor-scan-error:${istParts(new Date(nowSeconds2() * 1e3)).date}:${Math.floor(nowSeconds2() / 60)}:${message}`).digest("hex");
        try {
          localStore.recordMonitoringEvent({ eventId, strategyId: "sniper_dual_side", version: ALGO_STRATEGY_CATALOG.sniper_dual_side.version, category: "CONNECTION_FAILURE", eventTime: nowSeconds2(), detectedAt: nowSeconds2(), source: "UNAVAILABLE", payload: { reason: message, monitoringOnly: true } }, workerLeaseToken);
        } catch {
        }
      }
      addLog("error", `Scan error: ${err instanceof Error ? err.message : "Unexpected failure"}`);
      saveState();
    } finally {
      scanning = false;
    }
  }
  if (localStore) {
    const configuredWorkerInterval = Number(process.env.NIFTYDESK_WORKER_INTERVAL_MS ?? 15e3);
    const workerIntervalMs = Number.isFinite(configuredWorkerInterval) ? Math.max(250, Math.min(15e3, configuredWorkerInterval)) : 15e3;
    const workerTimer = setInterval(() => {
      if (!workerLeaseToken) {
        const recoveredLease = localStore.acquireFencedWorkerLease("niftydesk-algo-worker");
        if (!recoveredLease) return;
        workerLeaseToken = recoveredLease;
        workerLeaseOwned = true;
        state = loadState();
        localStore.setWorkerHealth("niftydesk-algo-worker", process.pid, "RUNNING", recoveredLease, { armed: state.config.armed, recovered: true });
      }
      if (!workerLeaseToken || !localStore.renewWorkerLease(workerLeaseToken)) {
        workerLeaseOwned = false;
        workerLeaseToken = null;
        state.lastScanNote = "Worker lease expired or was superseded; execution is fenced until restart/reconciliation.";
        return;
      }
      const hasOpenPosition = state.positions.some((p) => p.status === "open");
      localStore.setWorkerHealth("niftydesk-algo-worker", process.pid, "RUNNING", workerLeaseToken, {
        armed: state.config.armed,
        lastScanAt: state.lastScanAt,
        broker: accessToken() ? "configured" : "disconnected",
        marketOpen: marketWindow().open
      });
      void runMonitoringTick();
      void runSnipperForecastTick();
      const marketMinutes = marketWindow().minutes;
      if (monitoringSettings.enabled && marketWindow().open && marketMinutes >= 0 && marketMinutes < 375) void runScan(false, false, true);
      void (async () => {
        const item = localStore.pendingNotifications(1, !monitoringSettings.enabled)[0];
        if (!item || !deps.sendTelegram && process.env.TELEGRAM_ENABLED !== "true") return;
        const payload = item.payload;
        if (item.category === "SNIPPER_FORECAST") {
          const today = istParts(new Date(nowSeconds2() * 1e3));
          const targetDate = String(payload.targetDate ?? "");
          if (!monitoringSettings.snipperForecastTelegramEnabled) {
            if (workerLeaseToken) localStore.suppressNotification(item.eventId, "Daily Snipper Telegram notifications are disabled in settings.", workerLeaseToken);
            return;
          }
          if (!targetDate || targetDate < today.date || targetDate === today.date && today.time >= "09:15") {
            if (workerLeaseToken) localStore.suppressNotification(item.eventId, "Tomorrow\u2019s Snipper notification became stale after its target session began.", workerLeaseToken);
            return;
          }
        } else if (item.category !== "TELEGRAM_TEST") {
          if (!monitoringSettings.enabled || !monitoringSettings.telegramEnabled) return;
          const categoryPreference = { CONFIRMED: "CONFIRMED_SIGNAL", PROVISIONAL: "PROVISIONAL_SIGNAL", AUTHENTICATION_FAILURE: "AUTHENTICATION_FAILURE", CONNECTION_FAILURE: "CONNECTION_FAILURE", CONNECTION_RESTORED: "CONNECTION_RESTORED", DAILY_REPORT: "DAILY_REPORT" };
          const preference = categoryPreference[item.category];
          if (!preference || !monitoringSettings.notificationCategories.includes(preference) || item.category === "PROVISIONAL" && !monitoringSettings.provisionalAlerts || item.category === "DAILY_REPORT" && !monitoringSettings.dailyReportsEnabled) {
            if (workerLeaseToken) localStore.suppressNotification(item.eventId, "Notification category is disabled in monitoring settings.", workerLeaseToken);
            return;
          }
          if (item.category === "CONFIRMED" || item.category === "PROVISIONAL") {
            const signalAt = Number(payload.confirmationTime ?? payload.candleCloseTime ?? 0);
            if (!signalAt || nowSeconds2() - signalAt > 360 || nowSeconds2() < signalAt - 1) {
              if (workerLeaseToken) localStore.suppressNotification(item.eventId, "Signal alert became stale before Telegram delivery.", workerLeaseToken);
              return;
            }
          }
        }
        if (!workerLeaseToken || !localStore.claimNotification(item.eventId, workerLeaseToken)) return;
        const side = payload.optionType === "PE" ? "PE" : payload.optionType === "CE" ? "CE" : "";
        const message = item.category === "TELEGRAM_TEST" ? String(payload.message ?? "NiftyDesk Automation Center connected successfully. Observation-only monitoring. Automatic orders disabled.") : item.category === "SNIPPER_FORECAST" ? `NIFTYDESK \u2014 TOMORROW'S SNIPPER LEVELS
Trading date: ${String(payload.targetDate ?? "unavailable")}
Status: ${String(payload.status ?? "BLOCKED")}
Source: ${String(payload.source ?? "UNAVAILABLE")}
${(Array.isArray(payload.records) ? payload.records : []).map((record) => `${String(record.symbol)} \xB7 Input close date ${String(record.inputDate)}
Fundflow ${String(record.fundFlow)} \xB7 CE ${String(record.ceStrike)} @ \u20B9${String(record.ce)} \xB7 PE ${String(record.peStrike)} @ \u20B9${String(record.pe)}
SNIPPER \u20B9${String(record.sniper)}`).join("\n\n") || "No verified levels generated. No prices were substituted."}${Array.isArray(payload.errors) && payload.errors.length ? `

Issues: ${payload.errors.join(" \xB7 ")}` : ""}

Observation and reference levels only. No orders or fills were created.` : item.category === "DAILY_REPORT" ? `NIFTYDESK \u2014 DAILY OBSERVATION SUMMARY
Date: ${String(payload.date ?? "")}
Confirmed: ${String(payload.confirmed ?? "n/a")} \xB7 Provisional: ${String(payload.provisional ?? "n/a")}
Observation only. No orders or fills were created.` : item.category === "AUTHENTICATION_FAILURE" ? `NIFTYDESK \u2014 UPSTOX AUTHENTICATION BLOCKED
Status: ${String(payload.brokerStatus ?? "unavailable")}
Monitoring requiring broker data is paused. Reconnect through the existing authorized Upstox login workflow. No orders were placed.` : item.category === "CONNECTION_FAILURE" ? `NIFTYDESK \u2014 MARKET DATA INTERRUPTION
${String(payload.reason ?? "Broker market data is unavailable or stale.")}
Broker-data observation is blocked. No orders or fills were created.` : item.category === "CONNECTION_RESTORED" ? `NIFTYDESK \u2014 MARKET DATA RESTORED
${String(payload.message ?? "Fresh synchronized broker data is available again.")}
Observation has resumed. No order or fill was created during the outage.` : `NIFTYDESK \u2014 CONFIRMED ${side || "SNIPER"} SIGNAL
Strategy: Dual-Side Sniper
Contract: ${String(payload.symbol ?? "")} ${String(payload.strike ?? "")} ${side}
Expiry: ${String(payload.expiry ?? "")}
Sniper reference: \u20B9${String(payload.sniperLevel ?? "n/a")} \xB7 Premium: \u20B9${String(payload.triggerPrice ?? "n/a")}
Reason: ${String(payload.confirmationReason ?? payload.reason ?? item.category)}
Confirmation: ${payload.confirmationTime ? formatIstDateTime(Number(payload.confirmationTime)) : "n/a"}
Data source: ${String(payload.dataSource ?? "LIVE_BROKER")}
Mode: OBSERVATION ONLY. No order has been placed.`;
        const result = await (deps.sendTelegram?.(message) ?? sendTelegramMessage(message));
        if (workerLeaseToken) localStore.finishNotification(item.eventId, result.ok, result.status, result.error ?? null, workerLeaseToken, result.retryAfterSeconds);
      })().catch((error) => {
        monitoringLastError = error instanceof Error ? error.message : "Telegram dispatch failed.";
      });
      if (!state.config.armed && !hasOpenPosition || !marketWindow().open && !hasOpenPosition) return;
      void runScan(true, false);
    }, workerIntervalMs);
    workerTimer.unref();
    process.once("exit", () => {
      if (workerLeaseToken) {
        try {
          localStore.setWorkerHealth("niftydesk-algo-worker", process.pid, "STOPPED", workerLeaseToken, { armed: state.config.armed });
        } catch {
        }
        localStore.releaseWorkerLease("niftydesk-algo-worker", workerLeaseToken);
      }
      localStore.close();
    });
  }
  async function buildStatusResponse() {
    const token = accessToken();
    const acct = process.env.VERCEL ? cachedAccount : token ? await refreshAccountSnapshot(false) : { hasStaticIp: null, availableMargin: null, accountMask: "" };
    return {
      config: state.config,
      summary: computeSummary(),
      positions: state.positions.slice(0, 100),
      logs: state.logs.slice(0, 120),
      candidates: lastCandidates,
      lastScanAt: state.lastScanAt,
      lastScanNote: state.lastScanNote,
      marketOpen: marketWindow().open,
      istLabel: formatIstNowLabel(),
      hasUpstoxToken: Boolean(token),
      hasStaticIp: acct.hasStaticIp,
      availableMargin: acct.availableMargin,
      accountMask: acct.accountMask,
      pairAutoArmedSymbol: deps.getPairAutoArmedSymbol(),
      durableStorage: !process.env.VERCEL,
      backgroundExecution: !process.env.VERCEL,
      worker: {
        running: workerLeaseOwned,
        browserIndependent: workerLeaseOwned,
        lastScanAt: state.lastScanAt,
        pid: workerLeaseOwned ? process.pid : null,
        storage: localStore ? "sqlite" : "unavailable"
      }
    };
  }
  const monitoringAuthorized = (req, res) => {
    if (process.env.VERCEL || !localStore) {
      res.status(503).json({ error: "Continuous monitoring requires the authenticated local worker and durable SQLite." });
      return false;
    }
    const authenticated = isAppConfigured() && isAppAuthenticated(req);
    const localDevelopmentAccess = !isAppConfigured() && process.env.NODE_ENV !== "production" && isLoopbackRequest(req);
    if (!authenticated && !localDevelopmentAccess) {
      res.status(401).json({ error: "Application login required. Configure APP_PASSWORD or access the local development server from loopback." });
      return false;
    }
    if (!workerLeaseOwned || !workerLeaseToken) {
      res.status(503).json({ error: "The local worker lease is unavailable; monitoring controls are fenced." });
      return false;
    }
    return true;
  };
  app2.get("/api/automation/status", (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    const now2 = new Date(nowSeconds2() * 1e3);
    const today = istParts(now2).date;
    const counts = localStore.monitoringCounts(today);
    const health = localStore.monitoringStatus();
    health.schedule = monitoringSettings.schedule;
    const persistedJob = health.lastJob;
    const lastCompletedTask = monitoringLastJob ?? (persistedJob ? `${String(persistedJob.job_type)} ${String(persistedJob.scheduled_at)} (${String(persistedJob.status)})` : null);
    const lastMarketDataAt = localStore.latestMonitoringCandleTime(today);
    const telegramCredentialsConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim());
    const lastTelegramDelivery = localStore.notificationHistory(30).find((item) => item.category === "TELEGRAM_TEST" || item.category === "CONFIRMED" || item.category === "DAILY_REPORT" || item.category === "SNIPPER_FORECAST" || item.category === "AUTHENTICATION_FAILURE" || item.category === "CONNECTION_FAILURE" || item.category === "CONNECTION_RESTORED") ?? null;
    const recentEvents = localStore.latestMonitoringEvents(30);
    res.set("Cache-Control", "no-store").json({ ...health, enabled: monitoringSettings.enabled, nextScheduledTask: nextMonitoringJob(now2, monitoringSettings), lastJob: lastCompletedTask, lastCompletedTask, lastJobExecution: persistedJob, lastError: monitoringLastError, recentErrors: recentEvents.filter((event) => ["CONNECTION_FAILURE", "DATA_QUALITY_BLOCK", "AUTHENTICATION_FAILURE"].includes(String(event.category))).slice(0, 8), tradingMode: state.config.mode, armed: state.config.armed, acceptAllSignals: state.config.acceptAllSignals, killSwitch: state.config.killSwitch, liveTradingEnabled: false, brokerConfigured: Boolean(accessToken()), brokerStatus: monitoringBrokerStatus, telegramConfigured: telegramCredentialsConfigured, telegramCredentialsConfigured, telegramTransportEnabled: process.env.TELEGRAM_ENABLED === "true", telegramEnabled: monitoringSettings.telegramEnabled, telegramNotificationsEnabled: monitoringSettings.telegramEnabled, snipperForecastTelegramEnabled: monitoringSettings.snipperForecastTelegramEnabled, dailyReportsEnabled: monitoringSettings.dailyReportsEnabled, notificationCategories: monitoringSettings.notificationCategories, telegramConnectionStatus: !telegramCredentialsConfigured || process.env.TELEGRAM_ENABLED !== "true" ? "NOT_CONFIGURED_OR_DISABLED" : lastTelegramDelivery?.status === "DELIVERED" ? "VERIFIED_BY_DELIVERY" : lastTelegramDelivery?.status === "FAILED" ? "LAST_DELIVERY_FAILED" : "CONFIGURED_NOT_VERIFIED", lastTelegramDelivery, notificationHistory: localStore.notificationHistory(20), schedulerRunning: workerLeaseOwned && health.scheduler === "RUNNING", workerHeartbeatAt: health.workerHeartbeatAt, todayConfirmedSignals: counts.confirmed, latestSignals: localStore.latestMonitoringEvents(8), lastMarketDataAt, dataFreshness: lastMarketDataAt ? Math.max(0, nowSeconds2() - lastMarketDataAt) : null, lastScanAt: state.lastScanAt, latestReport: localStore.monitoringReport(today) ? today : null, reportHistory: localStore.monitoringReportHistory(30), vercelUnavailable: Boolean(process.env.VERCEL) });
  });
  app2.post("/api/automation/snipper-forecast/refresh", async (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    if (!deps.runSnipperForecast) {
      res.status(503).json({ error: "The local SNIPPER forecast source is unavailable." });
      return;
    }
    try {
      const result = await deps.runSnipperForecast();
      if (result.status === "BLOCKED" || !result.targetDate || !result.records.length) {
        res.status(422).json(result);
        return;
      }
      const eventId = createHash3("sha256").update(`snipper-forecast-correction:${result.targetDate}:${JSON.stringify(result.records)}`).digest("hex");
      const payload = { ...result, corrected: true, source: "HISTORICAL_BROKER", observationOnly: true, ordersCreated: 0, fillsCreated: 0 };
      localStore.recordMonitoringEvent({ eventId, strategyId: "snipper_daily_forecast", version: "1.0.0", category: "SNIPPER_FORECAST", eventTime: nowSeconds2(), detectedAt: nowSeconds2(), source: "HISTORICAL_BROKER", payload }, workerLeaseToken);
      res.json({ ...result, correctionEventId: eventId, ordersCreated: 0, fillsCreated: 0 });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : "SNIPPER forecast refresh failed." });
    }
  });
  app2.post("/api/automation/start", (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    monitoringSettings = { ...monitoringSettings, enabled: true };
    localStore.setMonitoringSettings(monitoringSettings, workerLeaseToken);
    res.json({ enabled: true, tradingArmed: state.config.armed, killSwitch: state.config.killSwitch, monitoringOnly: true });
  });
  app2.post("/api/automation/stop", (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    monitoringSettings = { ...monitoringSettings, enabled: false };
    localStore.setMonitoringSettings(monitoringSettings, workerLeaseToken);
    res.json({ enabled: false, tradingArmed: state.config.armed, killSwitch: state.config.killSwitch, monitoringOnly: true });
  });
  app2.put("/api/automation/settings", (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    const body = req.body;
    const allowedNotificationCategories = /* @__PURE__ */ new Set(["CONFIRMED_SIGNAL", "PROVISIONAL_SIGNAL", "AUTHENTICATION_FAILURE", "CONNECTION_FAILURE", "CONNECTION_RESTORED", "DAILY_REPORT", "SNIPPER_FORECAST"]);
    const allowedStrategyIds = new Set(Object.keys(ALGO_STRATEGY_CATALOG));
    if (body.enabledStrategies !== void 0 && (!Array.isArray(body.enabledStrategies) || !body.enabledStrategies.every((id) => typeof id === "string" && allowedStrategyIds.has(id)))) {
      res.status(400).json({ error: "Select strategy IDs from the registered strategy catalog." });
      return;
    }
    if (body.notificationCategories !== void 0 && (!Array.isArray(body.notificationCategories) || !body.notificationCategories.every((category) => typeof category === "string" && allowedNotificationCategories.has(category)))) {
      res.status(400).json({ error: "Select notification categories from the supported list." });
      return;
    }
    if (body.snipperForecastTelegramEnabled !== void 0 && typeof body.snipperForecastTelegramEnabled !== "boolean") {
      res.status(400).json({ error: "snipperForecastTelegramEnabled must be boolean." });
      return;
    }
    const next = { ...monitoringSettings, ...typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}, ...typeof body.telegramEnabled === "boolean" ? { telegramEnabled: body.telegramEnabled } : {}, ...typeof body.snipperForecastTelegramEnabled === "boolean" ? { snipperForecastTelegramEnabled: body.snipperForecastTelegramEnabled } : {}, ...typeof body.dailyReportsEnabled === "boolean" ? { dailyReportsEnabled: body.dailyReportsEnabled } : {}, ...typeof body.provisionalAlerts === "boolean" ? { provisionalAlerts: body.provisionalAlerts } : {}, ...Array.isArray(body.notificationCategories) && body.notificationCategories.every((category) => typeof category === "string" && allowedNotificationCategories.has(category)) ? { notificationCategories: body.notificationCategories } : {}, ...Array.isArray(body.enabledStrategies) && body.enabledStrategies.every((id) => typeof id === "string" && /^[a-z0-9_]{1,64}$/.test(id)) ? { enabledStrategies: body.enabledStrategies } : {} };
    if (body.schedule && Object.entries(body.schedule).some(([job, time]) => !Object.hasOwn(monitoringSettings.schedule, job) || typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
      res.status(400).json({ error: "Invalid IST schedule time or job name." });
      return;
    }
    monitoringSettings = { ...next, ...body.schedule ? { schedule: { ...monitoringSettings.schedule, ...body.schedule } } : {} };
    localStore.setMonitoringSettings(monitoringSettings, workerLeaseToken);
    res.json({ ...monitoringSettings, tradingArmed: state.config.armed, killSwitch: state.config.killSwitch });
  });
  app2.post("/api/automation/health-check", async (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    const token = accessToken();
    let broker = "NOT_CONFIGURED";
    if (token) try {
      const response = await fetch("https://api.upstox.com/v2/user/profile", { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(5e3) });
      broker = response.ok ? "AUTHENTICATED" : response.status === 401 ? "AUTH_INVALID" : `AUTH_HTTP_${response.status}`;
    } catch {
      broker = "AUTH_UNAVAILABLE";
    }
    monitoringBrokerStatus = broker;
    res.json({ localWorker: workerLeaseOwned ? "RUNNING" : "STOPPED", broker, storage: "sqlite", monitoringEnabled: monitoringSettings.enabled, tradingArmed: state.config.armed, killSwitch: state.config.killSwitch, liveTradingEnabled: false });
  });
  app2.post("/api/automation/report", (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    const date = typeof req.body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : istParts(new Date(nowSeconds2() * 1e3)).date;
    try {
      const result = generateMonitoringReport(date);
      res.json({ ok: true, date, report: result.report, eventCount: result.events.length, monitoringOnly: true });
    } catch (error) {
      res.status(503).json({ error: error instanceof Error ? error.message : "Report generation failed." });
    }
  });
  app2.post("/api/automation/observe-now", async (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    if (!monitoringSettings.enabled) {
      res.status(409).json({ error: "Monitoring is disabled." });
      return;
    }
    await runScan(false, false, true);
    res.json({ ok: true, monitoringOnly: true, candidates: lastCandidates.length, ordersCreated: 0, armed: state.config.armed, killSwitch: state.config.killSwitch });
  });
  app2.get("/api/automation/report/:date", (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    const report = localStore.monitoringReport(String(req.params.date));
    if (!report) {
      res.status(404).json({ error: "No persisted monitoring report for that date." });
      return;
    }
    const format = String(req.query.format ?? "json");
    if (format === "csv") {
      res.type("text/csv").send(report.csv);
      return;
    }
    if (format === "html") {
      res.type("text/html").send(report.html);
      return;
    }
    res.json(report.json);
  });
  app2.post("/api/automation/telegram-test", async (req, res) => {
    if (!monitoringAuthorized(req, res)) return;
    const message = "NiftyDesk Automation Center connected successfully. Observation-only monitoring. Automatic orders disabled.";
    const credentialsConfigured = Boolean(deps.sendTelegram || process.env.TELEGRAM_ENABLED === "true" && process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim());
    if (!credentialsConfigured) {
      res.status(503).json({ ok: false, error: "Telegram transport is disabled or credentials are not configured in the local server environment." });
      return;
    }
    const clientRequestId = String(req.get("Idempotency-Key") ?? "").trim();
    if (clientRequestId && !/^[A-Za-z0-9_-]{8,100}$/.test(clientRequestId)) {
      res.status(400).json({ ok: false, error: "Invalid idempotency key." });
      return;
    }
    const requestKey = clientRequestId || randomUUID3();
    const eventId = createHash3("sha256").update(`telegram-test:${requestKey}`).digest("hex");
    localStore.recordMonitoringEvent({ eventId, strategyId: "monitoring", version: "1.0.0", category: "TELEGRAM_TEST", eventTime: nowSeconds2(), detectedAt: nowSeconds2(), source: "SIMULATED", payload: { message, monitoringOnly: true, testRequestId: requestKey } }, workerLeaseToken);
    const current = localStore.notificationStatus(eventId);
    if (current?.status === "DELIVERED") {
      res.json({ ok: true, status: 200, eventId, deliveryStatus: current.status, deduplicated: true, monitoringOnly: true });
      return;
    }
    if (!localStore.claimNotification(eventId, workerLeaseToken)) {
      res.status(202).json({ ok: false, status: 202, eventId, deliveryStatus: current?.status ?? "PENDING", retrying: true, monitoringOnly: true });
      return;
    }
    try {
      const result = await (deps.sendTelegram?.(message) ?? sendTelegramMessage(message));
      localStore.finishNotification(eventId, result.ok, result.status, result.error ?? null, workerLeaseToken, result.retryAfterSeconds);
      res.status(result.ok ? 200 : result.status === 429 ? 429 : 503).json({ ok: result.ok, status: result.status, eventId, deliveryStatus: localStore.notificationStatus(eventId)?.status ?? "UNKNOWN", error: result.error ?? null, monitoringOnly: true });
    } catch (error) {
      try {
        localStore.finishNotification(eventId, false, 0, error instanceof Error ? error.message : "Telegram transport failed.", workerLeaseToken);
      } catch {
      }
      res.status(503).json({ ok: false, status: 0, eventId, error: "Telegram transport failed; retry is persisted in the notification outbox.", monitoringOnly: true });
    }
  });
  app2.get("/api/algo/status", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await buildStatusResponse());
  });
  app2.get("/api/algo/signals", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ source: localStore ? "sqlite" : "unavailable", signals: localStore?.listSignals(500) ?? [] });
  });
  app2.post("/api/algo/config", async (req, res) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: "Algo settings cannot be saved on this hosted deployment until durable storage is connected." });
      return;
    }
    const body = req.body ?? {};
    const nextSymbols = Array.isArray(body.symbols) ? Array.from(new Set(body.symbols.filter((s) => VALID_SYMBOLS.includes(s)))) : state.config.symbols;
    const nextStrategies = Array.isArray(body.strategies) ? Array.from(new Set(body.strategies.filter((s) => ALL_ALGO_STRATEGY_IDS.includes(s)))) : state.config.strategies;
    if (nextSymbols.length === 0) {
      res.status(400).json({ error: "Select at least one index." });
      return;
    }
    if (nextStrategies.length === 0) {
      res.status(400).json({ error: "Select at least one strategy." });
      return;
    }
    const willDisarm = body.armed === false || body.mode !== void 0 && body.mode !== state.config.mode;
    const strategyChanged = nextStrategies.join(",") !== state.config.strategies.join(",");
    const sniperSettingsChanged = body.sniperStrategyMode !== void 0 && body.sniperStrategyMode !== state.config.sniperStrategyMode || body.sniperExitPolicy !== void 0 && body.sniperExitPolicy !== state.config.sniperExitPolicy || body.sniperReversalPolicy !== void 0 && body.sniperReversalPolicy !== state.config.sniperReversalPolicy;
    const riskLoosened = Number(body.maxDailyLossRs) > state.config.maxDailyLossRs || Number(body.dailyProfitLockRs) < state.config.dailyProfitLockRs || Number(body.maxTradesPerDay) > state.config.maxTradesPerDay || Number(body.maxRiskPerTradeRs) > state.config.maxRiskPerTradeRs || Number(body.maxOpenRiskRs) > state.config.maxOpenRiskRs || Number(body.maxConcurrentPositions) > state.config.maxConcurrentPositions || Number(body.maxConsecutiveLosses) > state.config.maxConsecutiveLosses || Number(body.cooldownBarsAfterSl) < state.config.cooldownBarsAfterSl;
    if (state.config.armed && !willDisarm && (strategyChanged || sniperSettingsChanged || riskLoosened)) {
      res.status(409).json({ error: "Disarm paper automation before changing active strategies, Sniper policies, or loosening risk limits." });
      return;
    }
    if (state.config.killSwitch && body.killSwitch === false && (state.config.armed || state.positions.some((position) => position.mode === "paper" && position.status === "open"))) {
      res.status(409).json({ error: "Kill switch cannot be cleared while paper automation is armed or a paper position is open." });
      return;
    }
    const nextMode = body.mode === "live" ? "live" : body.mode === "paper" ? "paper" : state.config.mode;
    const modeChanged = nextMode !== state.config.mode;
    state.config = {
      ...state.config,
      mode: nextMode,
      armed: modeChanged || body.armed === false ? false : state.config.armed,
      symbols: nextSymbols,
      strategies: nextStrategies,
      timeframe: body.timeframe === "15m" ? "15m" : body.timeframe === "5m" ? "5m" : state.config.timeframe,
      lots: Math.round(clampNum(body.lots, 1, 25, state.config.lots)),
      maxTradesPerDay: Math.round(clampNum(body.maxTradesPerDay, 1, 25, state.config.maxTradesPerDay)),
      maxDailyLossRs: round2(clampNum(body.maxDailyLossRs, 500, 5e5, state.config.maxDailyLossRs)),
      dailyProfitLockRs: round2(clampNum(body.dailyProfitLockRs, 0, 5e5, state.config.dailyProfitLockRs)),
      acceptAllSignals: typeof body.acceptAllSignals === "boolean" ? body.acceptAllSignals : state.config.acceptAllSignals,
      candleCloseConfirm: typeof body.candleCloseConfirm === "boolean" ? body.candleCloseConfirm : state.config.candleCloseConfirm,
      slBufferPts: round2(clampNum(body.slBufferPts, 0, 40, state.config.slBufferPts)),
      cooldownBarsAfterSl: Math.round(clampNum(body.cooldownBarsAfterSl, 0, 12, state.config.cooldownBarsAfterSl)),
      enabledPatterns: Array.isArray(body.enabledPatterns) ? Array.from(new Set(body.enabledPatterns.filter((p) => ALL_CANDLE_PATTERN_TAGS.includes(String(p))))) : state.config.enabledPatterns,
      maxPremiumPerTradeRs: round2(clampNum(body.maxPremiumPerTradeRs, 1e3, 1e6, state.config.maxPremiumPerTradeRs)),
      breakevenAtOneR: typeof body.breakevenAtOneR === "boolean" ? body.breakevenAtOneR : state.config.breakevenAtOneR,
      entryStartMinutes: Math.round(clampNum(body.entryStartMinutes, 0, 300, state.config.entryStartMinutes)),
      entryCutoffMinutes: Math.round(clampNum(body.entryCutoffMinutes, 30, 360, state.config.entryCutoffMinutes)),
      autoSquareOffMinutes: Math.round(clampNum(body.autoSquareOffMinutes, 60, 372, state.config.autoSquareOffMinutes)),
      brokeragePerTrade: round2(clampNum(body.brokeragePerTrade, 0, 500, state.config.brokeragePerTrade)),
      slippagePoints: round2(clampNum(body.slippagePoints, 0, 10, state.config.slippagePoints)),
      paperCapital: round2(clampNum(body.paperCapital, 1e4, 1e7, state.config.paperCapital)),
      riskSizingMode: body.riskSizingMode === "risk_percent" ? "risk_percent" : body.riskSizingMode === "fixed_lot" ? "fixed_lot" : state.config.riskSizingMode,
      riskPerTradePct: round2(clampNum(body.riskPerTradePct, 0.1, 10, state.config.riskPerTradePct)),
      maxRiskPerTradeRs: round2(clampNum(body.maxRiskPerTradeRs, 500, 1e6, state.config.maxRiskPerTradeRs)),
      maxOpenRiskRs: round2(clampNum(body.maxOpenRiskRs, 500, 2e6, state.config.maxOpenRiskRs)),
      maxConcurrentPositions: Math.round(clampNum(body.maxConcurrentPositions, 1, 10, state.config.maxConcurrentPositions)),
      maxConsecutiveLosses: Math.round(clampNum(body.maxConsecutiveLosses, 1, 25, state.config.maxConsecutiveLosses)),
      killSwitch: typeof body.killSwitch === "boolean" ? body.killSwitch : state.config.killSwitch,
      sniperStrategyMode: body.sniperStrategyMode === "AGGRESSIVE" || body.sniperStrategyMode === "BALANCED" || body.sniperStrategyMode === "CONSERVATIVE" ? body.sniperStrategyMode : state.config.sniperStrategyMode,
      sniperExitPolicy: body.sniperExitPolicy === "BREAK_EVEN" || body.sniperExitPolicy === "TARGET_TRAIL" || body.sniperExitPolicy === "ATR_TRAIL" || body.sniperExitPolicy === "SWING_LOW_TRAIL" || body.sniperExitPolicy === "REVERSAL_EXIT" || body.sniperExitPolicy === "ORIGINAL_FIXED" ? body.sniperExitPolicy : state.config.sniperExitPolicy,
      sniperReversalPolicy: body.sniperReversalPolicy === "EXIT_ON_CONFIRMED_REVERSAL" || body.sniperReversalPolicy === "EXIT_AND_REEVALUATE" || body.sniperReversalPolicy === "EXIT_ON_OWN_INVALIDATION" || body.sniperReversalPolicy === "HOLD_EXISTING" ? body.sniperReversalPolicy : state.config.sniperReversalPolicy,
      strategyParams: {
        orbMinutes: Math.round(clampNum(body.strategyParams?.orbMinutes, 15, 60, state.config.strategyParams.orbMinutes)),
        orbVolumeMultiplier: round2(clampNum(body.strategyParams?.orbVolumeMultiplier, 0.8, 2.5, state.config.strategyParams.orbVolumeMultiplier)),
        obDisplacementAtr: round2(clampNum(body.strategyParams?.obDisplacementAtr, 1, 2.5, state.config.strategyParams.obDisplacementAtr)),
        sniperSwingLength: Math.round(clampNum(body.strategyParams?.sniperSwingLength, 4, 16, state.config.strategyParams.sniperSwingLength)),
        sniperTargetRR: round2(clampNum(body.strategyParams?.sniperTargetRR, 1.5, 4, state.config.strategyParams.sniperTargetRR)),
        sniperRequireEmaFilter: typeof body.strategyParams?.sniperRequireEmaFilter === "boolean" ? body.strategyParams.sniperRequireEmaFilter : state.config.strategyParams.sniperRequireEmaFilter
      }
    };
    addLog(
      "info",
      `Updated config: ${state.config.mode.toUpperCase()} mode \xB7 ${state.config.symbols.join(", ")} \xB7 ${state.config.strategies.map((s) => ALGO_STRATEGY_CATALOG[s].shortName).join(", ")} \xB7 ${state.config.timeframe}`
    );
    saveState();
    res.json(await buildStatusResponse());
  });
  app2.post("/api/algo/arm", async (req, res) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: "Algo execution needs durable storage and a background worker. Run the persistent local server for paper automation." });
      return;
    }
    const body = req.body ?? {};
    const mode = body.mode === "live" ? "live" : "paper";
    const { open, date } = marketWindow();
    if (state.config.killSwitch) {
      res.status(409).json({ error: "Kill switch is active. Disarm, close positions, and explicitly clear it in risk settings before arming." });
      return;
    }
    if (state.riskHaltedDate === date) {
      res.status(409).json({
        error: `Daily loss limit (\u20B9${state.config.maxDailyLossRs}) was already hit today. Reset or raise limit before re-arming.`
      });
      return;
    }
    if (mode === "live") {
      if (body.confirmed !== true) {
        res.status(400).json({ error: "Explicit live trading consent is required before arming." });
        return;
      }
      if (!accessToken()) {
        res.status(400).json({ error: "Connect Upstox before arming live auto-execution." });
        return;
      }
      const acct = await refreshAccountSnapshot(true);
      if (!acct.hasStaticIp) {
        res.status(409).json({ error: "Register a static IP in Upstox My Apps before enabling live API orders." });
        return;
      }
      if (!open) {
        res.status(409).json({ error: "Market session is closed. Switch to Paper Mode or arm during regular market hours (09:15\u201315:30 IST)." });
        return;
      }
    }
    state.config.mode = mode;
    state.config.armed = true;
    addLog(
      mode === "live" ? "risk" : "info",
      state.profitLockedDate === date ? "PAPER AUTO-TRADING ARMED \xB7 Daily target already reached; no more entries today. Scanner resumes next session." : mode === "live" ? `LIVE AUTO-EXECUTION ARMED \xB7 Watching ${state.config.symbols.join(", ")} with max loss \u20B9${state.config.maxDailyLossRs}.` : `PAPER AUTO-TRADING ARMED \xB7 Watching ${state.config.symbols.join(", ")} using live quotes/candles (no real money).`
    );
    saveState();
    if (open && state.profitLockedDate !== date) void runScan(true, false);
    res.json(await buildStatusResponse());
  });
  app2.post("/api/algo/stop", async (_req, res) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: "Algo state is not durable on this hosted deployment." });
      return;
    }
    state.config.armed = false;
    state.config.killSwitch = true;
    deps.stopPairAuto();
    addLog("risk", "KILL SWITCH \xB7 All automated entries stopped across Algo Desk and 5m Pair Watch. Existing broker positions remain in Upstox.");
    saveState();
    res.json(await buildStatusResponse());
  });
  app2.post("/api/algo/scan-now", async (_req, res) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: "Algo scans need a persistent server and durable state on this deployment." });
      return;
    }
    const allowPaperExecution = isPaperAutoExecutionEligible(
      state.config.mode,
      state.config.armed,
      marketWindow().open
    );
    await runScan(allowPaperExecution, true);
    res.json(await buildStatusResponse());
  });
  app2.post("/api/algo/simulate-trade", async (req, res) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: "Paper positions cannot be stored durably on this hosted deployment." });
      return;
    }
    if (state.config.mode !== "paper") {
      res.status(409).json({ error: "Switch to Paper mode before opening a paper test position." });
      return;
    }
    if (!workerLeaseOwned) {
      res.status(503).json({ error: "This process does not own the durable PAPER worker lease." });
      return;
    }
    if (state.config.killSwitch) {
      res.status(409).json({ error: "Kill switch is active; manual and automatic paper entries are blocked." });
      return;
    }
    const candidateId = String(req.body?.candidateId ?? "");
    const candidate = candidateId ? lastCandidates.find((c) => c.id === candidateId) : lastCandidates[0];
    if (!candidate) {
      res.status(404).json({ error: "No detected signal available. Run Scan Now first." });
      return;
    }
    if (!candidate.isFresh) {
      res.status(409).json({ error: "This signal is stale. Run Scan Now during the market session for a fresh paper entry." });
      return;
    }
    if (state.processedSignalIds.includes(candidate.id)) {
      res.status(409).json({ error: "This signal was already handled; duplicate paper entry is blocked." });
      return;
    }
    if (state.positions.some((p) => p.status === "open" && p.symbol === candidate.symbol)) {
      res.status(409).json({ error: `Close the open ${candidate.symbol} paper position first.` });
      return;
    }
    const { date } = marketWindow();
    const meta = deps.symbols[candidate.symbol];
    const opt = await resolveOption(candidate.symbol, meta, candidate.entrySpot, candidate.optionType, date);
    if (!isBrokerPaperDataEligible(opt.priceSource, opt.quoteFresh) || candidate.source !== "upstox_live") {
      res.status(409).json({ error: "Fresh Upstox underlying and option quotes are required for broker-data PAPER trades. Estimated or stale prices are restricted to separate research mode." });
      return;
    }
    const riskDecision = checkCentralPaperRisk({ dataFresh: true, optionPremium: opt.askPrice, lotSize: opt.lotSize, requestedLots: state.config.lots, symbol: candidate.symbol });
    if (!riskDecision.allowed) {
      res.status(409).json({ error: `Central risk blocked the paper entry: ${riskDecision.reason}` });
      return;
    }
    const qty = opt.lotSize * riskDecision.approvedLots;
    const entryOpt = round2(opt.askPrice + Math.abs(state.config.slippagePoints) * ATM_OPTION_DELTA);
    const pos = {
      id: `sim-${randomUUID3().slice(0, 8)}`,
      signalId: candidate.id,
      signalVersion: candidate.strategyVersion ?? ALGO_STRATEGY_CATALOG[candidate.strategyId].version,
      configurationFingerprint: strategyConfigFingerprint(state.config, candidate.strategyId),
      sessionDate: date,
      mode: "paper",
      symbol: candidate.symbol,
      strategyId: candidate.strategyId,
      strategyName: candidate.strategyName,
      direction: candidate.direction,
      optionType: candidate.optionType,
      strike: opt.strike,
      tradingSymbol: opt.tradingSymbol,
      instrumentKey: opt.instrumentKey,
      lotSize: opt.lotSize,
      lots: riskDecision.approvedLots,
      quantity: qty,
      entryTime: Math.floor(Date.now() / 1e3),
      entrySpot: candidate.entrySpot,
      currentSpot: candidate.entrySpot,
      entryOptionPrice: entryOpt,
      currentOptionPrice: entryOpt,
      stopSpot: candidate.stopSpot,
      initialStopSpot: candidate.stopSpot,
      targetSpot: candidate.targetSpot,
      breakevenArmed: false,
      status: "open",
      grossPnlRs: 0,
      brokerageRs: state.config.brokeragePerTrade,
      netPnlRs: -state.config.brokeragePerTrade,
      points: 0,
      rMultiple: 0,
      signalReason: candidate.reason,
      priceSource: opt.priceSource,
      expiry: opt.expiry,
      priceBasis: "underlying_spot",
      dataSourceClassification: "LIVE_BROKER"
    };
    state.positions.unshift(pos);
    state.processedSignalIds.push(candidate.id);
    addLog(
      "trade",
      `PAPER TEST ENTRY \xB7 ${opt.tradingSymbol} \xD7${qty} at \u20B9${entryOpt.toFixed(2)} (${candidate.strategyName}) \xB7 Spot SL ${candidate.stopSpot} / Tgt ${candidate.targetSpot}`,
      candidate.symbol,
      candidate.strategyId
    );
    saveState();
    res.json(await buildStatusResponse());
  });
  app2.post("/api/algo/close-position", async (req, res) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: "Paper positions cannot be updated durably on this hosted deployment." });
      return;
    }
    const id = String(req.body?.id ?? "");
    const pos = state.positions.find((p) => p.id === id && p.status === "open");
    if (!pos) {
      res.status(404).json({ error: "Open position not found." });
      return;
    }
    if (pos.mode === "live") {
      res.status(400).json({ error: "Live broker positions must be closed directly in Upstox for safety." });
      return;
    }
    closePositionRecord(pos, pos.currentSpot, "manual_close");
    saveState();
    res.json(await buildStatusResponse());
  });
  app2.post("/api/algo/evaluate-strategies", async (req, res) => {
    const body = req.body ?? {};
    const symbol = VALID_SYMBOLS.includes(body.symbol) ? body.symbol : state.config.symbols[0] ?? "NIFTY50";
    const timeframe = body.timeframe === "15m" ? "15m" : "5m";
    const meta = deps.symbols[symbol];
    try {
      const { candles, source } = await deps.getRangeCandles(symbol, timeframe, "1mo");
      if (candles.length < 30) {
        res.status(422).json({ error: `Not enough ${symbol} ${timeframe} history to evaluate strategies.` });
        return;
      }
      const stratParams = buildStrategyParams(state.config);
      stratParams.capital = state.config.paperCapital;
      stratParams.sizingMode = "fixed_lot";
      const analysis = runStrategyAnalysis(candles, timeframe, stratParams);
      const classify = (trades, winRate, netPnlRs) => {
        if (trades >= 3 && winRate >= 50 && netPnlRs > 0) return "keep";
        if (trades >= 3 && netPnlRs < 0) return "drop";
        return "watch";
      };
      const rows = [];
      const coreIds = ["vwap_orb", "order_blocks", "sniper"];
      for (const id of coreIds) {
        const bt = runBacktest(candles, analysis.signals, stratParams, meta.lotSize, [id]);
        const m = bt.metrics;
        const verdict = classify(m.totalTrades, m.winRate, m.netPnl);
        rows.push({
          strategyId: id,
          strategyName: ALGO_STRATEGY_CATALOG[id].shortName,
          trades: m.totalTrades,
          wins: m.wins,
          losses: m.losses,
          winRate: round2(m.winRate),
          profitFactor: Number.isFinite(m.profitFactor) ? round2(m.profitFactor) : 0,
          netPnlRs: round2(m.netPnl),
          avgR: round2(m.avgRMultiple),
          maxDrawdownPct: round2(m.maxDrawdownPct),
          verdict,
          source,
          candleCount: candles.length,
          note: m.totalTrades === 0 ? "No signals in window" : verdict === "keep" ? "Positive edge in past data" : verdict === "drop" ? "Negative net P&L \u2014 consider removing" : "Low sample or flat edge"
        });
      }
      const hlcCandles = timeframe === "15m" ? candles : (await deps.getRangeCandles(symbol, "15m", "1mo")).candles;
      const snipperRecs = deps.getSnipperRecords();
      const hlcReplay = replayHlcSetups(symbol, snipperRecs, hlcCandles, source, "1mo replay");
      const qty = meta.lotSize * state.config.lots;
      for (const setup of hlcReplay.setups) {
        const stratId = setup.setup === "fundflow-break" ? "hlc_fundflow" : "hlc_rejection";
        const resolved = setup.trades.filter((t) => t.outcome !== "ambiguous");
        const total = resolved.length;
        const wins = setup.wins;
        const losses = setup.losses;
        const winRate = total > 0 ? round2(wins / total * 100) : 0;
        const grossWin = resolved.filter((t) => t.points > 0).reduce((s, t) => s + t.points, 0);
        const grossLoss = Math.abs(resolved.filter((t) => t.points < 0).reduce((s, t) => s + t.points, 0));
        const pf = grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 3 : 0;
        const netPnlRs = round2(setup.netPoints * ATM_OPTION_DELTA * qty - total * state.config.brokeragePerTrade);
        const avgR = total > 0 ? round2(setup.netPoints / Math.max(1, total) / 25) : 0;
        const verdict = classify(total, winRate, netPnlRs);
        rows.push({
          strategyId: stratId,
          strategyName: ALGO_STRATEGY_CATALOG[stratId].shortName,
          trades: total,
          wins,
          losses,
          winRate,
          profitFactor: pf,
          netPnlRs,
          avgR,
          maxDrawdownPct: 0,
          verdict,
          source,
          candleCount: hlcReplay.candleCount,
          note: hlcReplay.matchedSessions === 0 ? "No matching saved SNIPPER sessions in 1mo window" : total === 0 ? `${hlcReplay.matchedSessions} sessions checked \xB7 no triggers` : `${hlcReplay.matchedSessions} sessions \xB7 Delta-est. opt P&L`
        });
      }
      rows.sort((a, b) => {
        const order = { keep: 0, watch: 1, drop: 2 };
        if (order[a.verdict] !== order[b.verdict]) return order[a.verdict] - order[b.verdict];
        if (b.winRate !== a.winRate) return b.winRate - a.winRate;
        return b.netPnlRs - a.netPnlRs;
      });
      const patterns = detectCandlePatterns(candles).filter(
        (p) => ALL_CANDLE_PATTERN_TAGS.includes(p.shortTag) && (p.bias === "bullish" || p.bias === "bearish")
      );
      const patNames = {
        "ENG+": { name: "Bullish Engulfing", optionType: "CE" },
        "ENG-": { name: "Bearish Engulfing", optionType: "PE" },
        "M-STR": { name: "Morning Star", optionType: "CE" },
        "E-STR": { name: "Evening Star", optionType: "PE" },
        HMR: { name: "Hammer / Pin Bar", optionType: "CE" },
        "S-STR": { name: "Shooting Star", optionType: "PE" }
      };
      const patBuckets = /* @__PURE__ */ new Map();
      for (const tag of ALL_CANDLE_PATTERN_TAGS) {
        patBuckets.set(tag, { wins: 0, losses: 0, netPoints: 0 });
      }
      const slBuf = Math.max(0, state.config.slBufferPts);
      for (const p of patterns) {
        const i = p.barIndex;
        if (i + 2 >= candles.length) continue;
        const bar = candles[i];
        const entry = bar.close;
        const isBull = p.bias === "bullish";
        const rawRisk = isBull ? entry - bar.low : bar.high - entry;
        const risk = Math.max(8, rawRisk + slBuf);
        const sl = isBull ? entry - risk : entry + risk;
        const tp = isBull ? entry + risk * 1.6 : entry - risk * 1.6;
        let resolved = null;
        let exitPx = entry;
        for (let k = i + 1; k < Math.min(candles.length, i + 14); k++) {
          const fk = candles[k];
          const slHit = isBull ? state.config.candleCloseConfirm ? fk.close <= sl : fk.low <= sl : state.config.candleCloseConfirm ? fk.close >= sl : fk.high >= sl;
          const tpHit = isBull ? fk.high >= tp : fk.low <= tp;
          if (slHit) {
            resolved = "loss";
            exitPx = sl;
            break;
          }
          if (tpHit) {
            resolved = "win";
            exitPx = tp;
            break;
          }
        }
        if (resolved) {
          const b = patBuckets.get(p.shortTag);
          if (b) {
            if (resolved === "win") b.wins += 1;
            else b.losses += 1;
            b.netPoints += isBull ? exitPx - entry : entry - exitPx;
          }
        }
      }
      const patternStats = ALL_CANDLE_PATTERN_TAGS.map((tag) => {
        const b = patBuckets.get(tag);
        const trades = b.wins + b.losses;
        const winRate = trades > 0 ? round2(b.wins / trades * 100) : 0;
        const verdict = trades >= 3 && winRate >= 48 && b.netPoints > 0 ? "keep" : trades >= 3 && b.netPoints < 0 ? "drop" : "watch";
        return {
          tag,
          name: patNames[tag].name,
          optionType: patNames[tag].optionType,
          trades,
          wins: b.wins,
          losses: b.losses,
          winRate,
          netPoints: round2(b.netPoints),
          verdict
        };
      }).sort((a, b) => b.winRate - a.winRate);
      res.json({
        symbol,
        timeframe,
        source,
        candleCount: candles.length,
        rows,
        patternStats
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Strategy test failed." });
    }
  });
  app2.post("/api/algo/keep-winning", async (req, res) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: "Algo settings cannot be saved on this hosted deployment until durable storage is connected." });
      return;
    }
    const raw = req.body?.strategyIds;
    const valid = Array.isArray(raw) ? Array.from(
      new Set(raw.filter((id) => ALL_ALGO_STRATEGY_IDS.includes(id)))
    ) : [];
    if (valid.length === 0) {
      res.status(400).json({ error: "No winning strategies to keep. Select at least one strategy." });
      return;
    }
    state.config.strategies = valid;
    addLog(
      "info",
      `Pruned weak strategies \xB7 Active algo strategies: ${valid.map((s) => ALGO_STRATEGY_CATALOG[s].shortName).join(", ")}.`
    );
    saveState();
    res.json(await buildStatusResponse());
  });
  app2.post("/api/algo/reset-paper", async (_req, res) => {
    if (process.env.VERCEL) {
      res.status(503).json({ error: "Paper state cannot be reset durably on this hosted deployment." });
      return;
    }
    res.status(409).json({ error: "Reset cannot clear paper positions, processed signal IDs, daily loss/profit locks, or kill-switch state. These safeguards remain in the persistent ledger." });
  });
}

// newsService.ts
import { createHash as createHash4 } from "node:crypto";
var NEWS_FEEDS = [
  {
    name: "ET Markets",
    url: "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms",
    maxItems: 25,
    weight: 1.2
  },
  {
    name: "Business Standard",
    url: "https://www.business-standard.com/rss/markets-106.rss",
    maxItems: 22,
    weight: 1.15
  },
  {
    name: "LiveMint",
    url: "https://www.livemint.com/rss/markets",
    maxItems: 22,
    weight: 1.15
  },
  {
    name: "CNBC-TV18",
    url: "https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml",
    maxItems: 25,
    weight: 1.15
  },
  {
    name: "Google \xB7 India Markets",
    url: "https://news.google.com/rss/search?q=NIFTY+OR+Sensex+OR+RBI+OR+BankNifty+OR+FII+DII+when:2d&hl=en-IN&gl=IN&ceid=IN:en",
    maxItems: 25,
    weight: 1
  },
  {
    name: "Google \xB7 Global Macro",
    url: "https://news.google.com/rss/search?q=crude+oil+OR+Federal+Reserve+OR+Wall+Street+OR+gold+price+OR+USD+INR+when:2d&hl=en-IN&gl=IN&ceid=IN:en",
    maxItems: 20,
    weight: 0.95
  }
];
var SENTIMENT_RULES = [
  // Strong Bullish
  { pattern: /\brecord high(s)?\b/i, label: "record high", score: 3.2 },
  { pattern: /\ball[- ]time high\b/i, label: "all-time high", score: 3.4 },
  { pattern: /\b(strong|sharp|massive)\s+(rally|buying|rebound|bounce|recovery|inflow)/i, label: "strong rally", score: 3 },
  { pattern: /\brate cut(s)?\b/i, label: "rate cut", score: 2.6 },
  { pattern: /\b(fii|fpi)\s+(buy|buying|inflow|net buyer)/i, label: "FII buying", score: 2.7 },
  { pattern: /\b(dii)\s+(buy|buying|inflow|net buyer)/i, label: "DII buying", score: 2 },
  { pattern: /\b(beats?|topped|surpassed)\s+(estimates?|expectations?|street|forecast)/i, label: "beats estimates", score: 2.6 },
  { pattern: /\b(bullish breakout|breakout above|golden cross)\b/i, label: "breakout", score: 2.5 },
  { pattern: /\b(crude|oil)\s+(falls?|drops?|slips?|eases?|cools?|slides?|declines?)/i, label: "crude cools", score: 2.1 },
  { pattern: /\b(cuts?|trims?|erases?|pares?)\s+losses\b/i, label: "pares losses", score: 2.2 },
  { pattern: /\b(ceasefire|peace deal|trade deal|tariff relief)\b/i, label: "de-escalation", score: 2.8 },
  { pattern: /\b(stimulus|liquidity boost|gdp growth beats|strong gdp)\b/i, label: "growth boost", score: 2.5 },
  { pattern: /\b(upgrades?|buy rating|target raised|raises? target)\b/i, label: "upgrade", score: 2.3 },
  // Strong Bearish
  { pattern: /\b(no|rule(s|d) out|unlikely|delays?)\s+rate cut/i, label: "no rate cut", score: -2.6 },
  { pattern: /\b(market|sensex|nifty|stocks?)\s+(crash|plunge|tumble|tank|bloodbath|meltdown)/i, label: "market plunge", score: -3.4 },
  { pattern: /\b(heavy|sharp|massive|relentless)\s+(sell[- ]?off|selling|outflow|fall|drop|slump)/i, label: "heavy sell-off", score: -3.1 },
  { pattern: /\b(fii|fpi)\s+(sell|selling|outflow|dump|net seller|exits?)/i, label: "FII selling", score: -2.8 },
  { pattern: /\brate hike(s)?\b/i, label: "rate hike", score: -2.7 },
  { pattern: /\b(crude|oil)\s+(surges?|jumps?|spikes?|soars?|rallies?|hits? high)/i, label: "crude surges", score: -2.3 },
  { pattern: /\b(misses?|below|disappoints?)\s+(estimates?|expectations?|street|forecast)/i, label: "misses estimates", score: -2.6 },
  { pattern: /\b(erases?|wipes? out|gives? up|pares?)\s+(all\s+)?gains\b/i, label: "erases gains", score: -2.6 },
  { pattern: /\b(52[- ]week low|record low|all[- ]time low|multi[- ]month low)\b/i, label: "new low", score: -2.6 },
  { pattern: /\b(downgrades?|sell rating|target cut|cuts? target|slashed? target)\b/i, label: "downgrade", score: -2.4 },
  { pattern: /\b(recession|stagflation|default|war escalat|geopolitical tension|missile|sanctions?|tariff hike|trade war)\b/i, label: "macro risk", score: -2.8 },
  { pattern: /\b(rupee\s+(hits?\s+low|weakens?|slides?|falls?|plunges?))\b/i, label: "rupee weakness", score: -1.8 },
  // Moderate Bullish words
  { pattern: /\b(surges?|soars?|zooms?|jumps?|rallies?|rally)\b/i, label: "rally", score: 2 },
  { pattern: /\b(gains?|advances?|climbs?|rebounds?|recovers?|recovery|bounces?|uptick|upside|bullish|optimis|upbeat|dovish|stronger)\b/i, label: "bullish move", score: 1.5 },
  { pattern: /\b(rises?|rise|higher|green|positive|outperform|buoyant|accumulat|expansion|profit rises|revenue rises|net profit up)\b/i, label: "positive", score: 1.3 },
  { pattern: /\b(dividend|buyback|bonus issue|order win|contract win|expansion plan|inflows?)\b/i, label: "corporate boost", score: 1.6 },
  { pattern: /\b(inflation\s+(eases?|cools?|drops?|falls?|moderates?))\b/i, label: "inflation cools", score: 2 },
  { pattern: /\b(rupee\s+(rises?|gains?|strengthens?|recovers?))\b/i, label: "rupee strengthens", score: 1.4 },
  // Moderate Bearish words
  { pattern: /\b(plunges?|tumbles?|crashes?|slumps?|tanks?|sinks?|sell[- ]?off|rout)\b/i, label: "sharp fall", score: -2.1 },
  { pattern: /\b(falls?|drops?|slides?|slips?|declines?|tumbles?|sheds?|loses?|loss|losses|bearish|weak|weaker|hawkish|pressure|drag)\b/i, label: "bearish move", score: -1.5 },
  { pattern: /\b(lower|red|negative|cautious|volatile|volatility|concern|fear|risk|slowdown|outflows?|deficit|debt|fraud|penalty|probe|ban|litigation)\b/i, label: "caution / risk", score: -1.25 },
  { pattern: /\b(inflation\s+(rises?|jumps?|spikes?|hot|higher))\b/i, label: "inflation spike", score: -2.1 },
  { pattern: /\b(profit falls?|profit drops?|revenue falls?|net loss|margin pressure|layoffs?)\b/i, label: "weak earnings", score: -2 },
  { pattern: /\b(gap[- ]down|lower circuit|breakdown)\b/i, label: "breakdown", score: -2.2 }
];
var CATEGORY_RULES = [
  { category: "FII / DII", pattern: /\b(fii|fpi|dii|foreign institutional|domestic institutional|inflows?|outflows?)\b/i },
  { category: "RBI & Rates", pattern: /\b(rbi|reserve bank|repo rate|mpc|monetary policy|inflation|cpi|wpi|fed|fomc|powell|interest rate|yield|bond)\b/i },
  { category: "Commodities", pattern: /\b(crude|brent|wti|oil|gold|silver|copper|commodity|commodities|natural gas|opec)\b/i },
  { category: "Banking", pattern: /\b(banknifty|bank nifty|hdfc|icici|sbi|axis bank|kotak|indusind|psu bank|nbfc|credit growth|lending)\b/i },
  { category: "Global & US", pattern: /\b(wall street|dow jones|nasdaq|s&p|us market|asian market|nikkei|hang seng|gift nifty|china|europe|dollar index|usd\/inr|rupee)\b/i },
  { category: "Earnings", pattern: /\b(q1|q2|q3|q4|earnings|results|net profit|revenue|ebitda|margin|guidance|dividend|buyback)\b/i },
  { category: "Policy & Geopolitics", pattern: /\b(budget|tariff|sebi|government|ministry|tax|gst|war|sanction|election|geopolit|trump|trade deal|ceasefire)\b/i },
  { category: "Indices", pattern: /\b(nifty|sensex|dalal street|bse|nse|midcap|smallcap|equity|stock market|markets?)\b/i }
];
function decodeHtmlEntities(input) {
  return input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_m, dec) => {
    const code = Number(dec);
    return Number.isFinite(code) && code > 0 && code < 1114111 ? String.fromCodePoint(code) : "";
  }).replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
    const code = parseInt(hex, 16);
    return Number.isFinite(code) && code > 0 && code < 1114111 ? String.fromCodePoint(code) : "";
  });
}
function stripTags(input) {
  return decodeHtmlEntities(input).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function sanitizeHttpUrl(raw) {
  const cleaned = decodeHtmlEntities(raw).trim();
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
  }
  return "";
}
function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = block.match(re);
  return m ? m[1] : "";
}
function normalizeFingerprint(title) {
  return title.toLowerCase().replace(/\b(the|a|an|in|on|at|to|for|of|with|by|from|as|and|or|is|are|be|says|amid|after|ahead|over|into)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).slice(0, 7).join(" ");
}
function classifyCategory(text) {
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(text)) return rule.category;
  }
  return "Indices";
}
function scoreArticleSentiment(title, summary) {
  const titleText = title;
  const bodyText = summary.slice(0, 260);
  let total = 0;
  let hits = 0;
  const matchedSignals = [];
  const seenLabels = /* @__PURE__ */ new Set();
  for (const rule of SENTIMENT_RULES) {
    const titleHit = rule.pattern.test(titleText);
    const bodyHit = !titleHit && rule.pattern.test(bodyText);
    if (!titleHit && !bodyHit) continue;
    if (seenLabels.has(rule.label)) continue;
    seenLabels.add(rule.label);
    const contrib = titleHit ? rule.score * 1.15 : rule.score * 0.55;
    total += contrib;
    hits += 1;
    if (matchedSignals.length < 4) matchedSignals.push(rule.label);
  }
  const score = Math.max(-10, Math.min(10, Math.round(total * 10) / 10));
  const sentiment = score >= 0.9 ? "bullish" : score <= -0.9 ? "bearish" : "neutral";
  const confidence = sentiment === "neutral" ? Math.max(25, Math.min(55, 35 + hits * 6)) : Math.max(48, Math.min(96, Math.round(48 + Math.abs(score) * 7.5 + Math.min(hits, 3) * 4)));
  return { sentiment, score, confidence, matchedSignals };
}
function verdictFromScore(netScore) {
  if (netScore >= 28) return "Strong Bullish";
  if (netScore >= 10) return "Mild Bullish";
  if (netScore <= -28) return "Strong Bearish";
  if (netScore <= -10) return "Mild Bearish";
  return "Neutral / Mixed";
}
function parseFeedItems(xml, feed) {
  const matches = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  const now2 = Date.now();
  const out = [];
  for (const block of matches.slice(0, feed.maxItems)) {
    const rawTitle = stripTags(extractTag(block, "title"));
    if (!rawTitle || rawTitle.length < 12) continue;
    let source = feed.name;
    let title = rawTitle;
    const gSource = stripTags(extractTag(block, "source"));
    if (gSource) {
      source = gSource;
      if (title.endsWith(` - ${gSource}`)) {
        title = title.slice(0, -` - ${gSource}`.length).trim();
      }
    }
    const rawDesc = stripTags(extractTag(block, "description"));
    const summary = rawDesc && rawDesc.toLowerCase() !== title.toLowerCase() && !rawDesc.startsWith("http") ? rawDesc.slice(0, 220) : "";
    const link = sanitizeHttpUrl(extractTag(block, "link"));
    if (!link) continue;
    const rawDate = stripTags(extractTag(block, "pubDate"));
    const parsedMs = rawDate ? Date.parse(rawDate) : NaN;
    const publishedMs = Number.isFinite(parsedMs) ? Math.min(parsedMs, now2) : now2;
    const publishedAt = new Date(publishedMs).toISOString();
    const combined = `${title} ${summary}`;
    const category = classifyCategory(combined);
    const { sentiment, score, confidence, matchedSignals } = scoreArticleSentiment(title, summary);
    const hash = createHash4("sha1").update(`${feed.name}|${link}|${title}`).digest("hex").slice(0, 16);
    const id = `${feed.name}:${hash}`;
    out.push({
      id,
      title,
      summary,
      link,
      source,
      feedName: feed.name,
      publishedAt,
      publishedMs,
      sentiment,
      score,
      confidence,
      category,
      matchedSignals
    });
  }
  return out;
}
function buildExpectation(verdict, bullishPct, bearishPct, agreeingSources, totalActive, topBullish, topBearish) {
  const bullLead = topBullish[0]?.matchedSignals[0] ?? "positive momentum";
  const bearLead = topBearish[0]?.matchedSignals[0] ?? "selling pressure";
  if (verdict === "Strong Bullish") {
    return {
      expectation: `Bullish headlines dominate (${bullishPct}% bullish vs ${bearishPct}% bearish across ${agreeingSources}/${totalActive} sources). Expect dip-buying interest and upside follow-through on NIFTY & SENSEX if price holds above key support.`,
      confirmationNote: `Confirm trend only when 5m candles break above Today's High or SNIPPER upside level with Put OI building. News alone is not an entry trigger.`
    };
  }
  if (verdict === "Mild Bullish") {
    return {
      expectation: `Sentiment leans mildly bullish (${bullishPct}% bullish vs ${bearishPct}% bearish), led by ${bullLead}. Expect cautious upward drift with intraday pullbacks rather than a one-way rally.`,
      confirmationNote: `Look for CE strength above VWAP / resistance flip before confirming long bias. Keep watch on counter-risks like ${bearLead}.`
    };
  }
  if (verdict === "Strong Bearish") {
    return {
      expectation: `Bearish headlines dominate (${bearishPct}% bearish vs ${bullishPct}% bullish across ${agreeingSources}/${totalActive} sources). Expect sell-on-rise pressure, wider volatility, and downside tests if support cracks.`,
      confirmationNote: `Confirm breakdown only when candles close below Today's Low or SNIPPER downside level with Call OI building. Avoid blind chasing on stretched red bars.`
    };
  }
  if (verdict === "Mild Bearish") {
    return {
      expectation: `Sentiment leans mildly bearish (${bearishPct}% bearish vs ${bullishPct}% bullish), pressured by ${bearLead}. Expect choppy bounces that face resistance on higher levels.`,
      confirmationNote: `Confirm PE setups only near failed highs or liquidity traps (B-TRAP) aligned with your Terminal levels.`
    };
  }
  return {
    expectation: `News flow is mixed and balanced (${bullishPct}% bullish vs ${bearishPct}% bearish). Expect range-bound, two-sided price action where technical levels matter more than headlines.`,
    confirmationNote: `Wait for a clean breakout outside Previous Day / Today's High-Low range before trusting any directional move.`
  };
}
var newsCache = null;
var NEWS_CACHE_TTL_MS = 5 * 60 * 1e3;
async function fetchMarketNewsSentiment(forceRefresh = false) {
  if (!forceRefresh && newsCache && newsCache.expiresAt > Date.now()) {
    return { ...newsCache.payload, cached: true };
  }
  const results = await Promise.all(
    NEWS_FEEDS.map(async (feed) => {
      try {
        const resp = await fetch(feed.url, {
          signal: AbortSignal.timeout(6e3),
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; NiftyDesk/1.0)",
            Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8"
          }
        });
        if (!resp.ok) {
          return { feed, status: "error", items: [], error: `HTTP ${resp.status}` };
        }
        const xml = await resp.text();
        const items = parseFeedItems(xml, feed);
        return { feed, status: "ok", items };
      } catch (err) {
        return {
          feed,
          status: "error",
          items: [],
          error: err instanceof Error ? err.message : "Feed timeout"
        };
      }
    })
  );
  const seenFingerprints = /* @__PURE__ */ new Set();
  const seenIds = /* @__PURE__ */ new Set();
  const allArticles = [];
  const sourceWeightMap = new Map(NEWS_FEEDS.map((f) => [f.name, f.weight]));
  const sources = results.map((res) => {
    const uniqueForFeed = [];
    for (const item of res.items) {
      if (seenIds.has(item.id)) continue;
      const fp = normalizeFingerprint(item.title);
      if (fp.length >= 8 && seenFingerprints.has(fp)) continue;
      if (fp.length >= 8) seenFingerprints.add(fp);
      seenIds.add(item.id);
      uniqueForFeed.push(item);
      allArticles.push(item);
    }
    const bullish = res.items.filter((i) => i.sentiment === "bullish").length;
    const bearish = res.items.filter((i) => i.sentiment === "bearish").length;
    const neutral = res.items.filter((i) => i.sentiment === "neutral").length;
    const total = res.items.length;
    const rawNet = total > 0 ? Math.round((bullish - bearish) / total * 100) : 0;
    return {
      feedName: res.feed.name,
      status: res.status,
      total: uniqueForFeed.length > 0 ? uniqueForFeed.length : total,
      bullish,
      bearish,
      neutral,
      netScore: rawNet,
      verdict: verdictFromScore(rawNet),
      error: res.error
    };
  });
  allArticles.sort((a, b) => b.publishedMs - a.publishedMs);
  const now2 = Date.now();
  let weightedSum = 0;
  let weightedAbs = 0;
  for (const a of allArticles) {
    const ageHours = Math.max(0, (now2 - a.publishedMs) / 36e5);
    const recency = ageHours <= 6 ? 1.5 : ageHours <= 24 ? 1.2 : 0.85;
    const sWeight = sourceWeightMap.get(a.feedName) ?? 1;
    const w = recency * sWeight;
    weightedSum += a.score * w;
    weightedAbs += Math.max(1.5, Math.abs(a.score)) * w;
  }
  const bullishCount = allArticles.filter((a) => a.sentiment === "bullish").length;
  const bearishCount = allArticles.filter((a) => a.sentiment === "bearish").length;
  const neutralCount = allArticles.filter((a) => a.sentiment === "neutral").length;
  const totalArticles = allArticles.length;
  const bullishPct = totalArticles > 0 ? Math.round(bullishCount / totalArticles * 100) : 0;
  const bearishPct = totalArticles > 0 ? Math.round(bearishCount / totalArticles * 100) : 0;
  const neutralPct = Math.max(0, 100 - bullishPct - bearishPct);
  const lexiconNet = weightedAbs > 0 ? weightedSum / weightedAbs * 100 : 0;
  const countNet = totalArticles > 0 ? (bullishCount - bearishCount) / totalArticles * 100 : 0;
  const netScore = Math.max(-100, Math.min(100, Math.round(lexiconNet * 0.65 + countNet * 0.35)));
  const verdict = verdictFromScore(netScore);
  const activeSources = sources.filter((s) => s.status === "ok" && s.total > 0).length;
  const agreeingDirection = netScore >= 10 ? "bullish" : netScore <= -10 ? "bearish" : "neutral";
  const agreeingSources = sources.filter((s) => {
    if (s.status !== "ok" || s.total === 0) return false;
    if (agreeingDirection === "bullish") return s.netScore > 0;
    if (agreeingDirection === "bearish") return s.netScore < 0;
    return Math.abs(s.netScore) <= 10;
  }).length;
  const catMap = /* @__PURE__ */ new Map();
  for (const a of allArticles) {
    const cur = catMap.get(a.category) ?? { total: 0, bullish: 0, bearish: 0, neutral: 0 };
    cur.total += 1;
    cur[a.sentiment] += 1;
    catMap.set(a.category, cur);
  }
  const categories = Array.from(catMap.entries()).map(([category, v]) => ({
    category,
    ...v,
    netScore: v.total > 0 ? Math.round((v.bullish - v.bearish) / v.total * 100) : 0
  })).sort((a, b) => b.total - a.total);
  const topBullish = [...allArticles].filter((a) => a.sentiment === "bullish").sort((a, b) => b.score - a.score || b.publishedMs - a.publishedMs).slice(0, 4);
  const topBearish = [...allArticles].filter((a) => a.sentiment === "bearish").sort((a, b) => a.score - b.score || b.publishedMs - a.publishedMs).slice(0, 4);
  const { expectation, confirmationNote } = buildExpectation(
    verdict,
    bullishPct,
    bearishPct,
    agreeingSources,
    Math.max(1, activeSources),
    topBullish,
    topBearish
  );
  const payload = {
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    cached: false,
    totalArticles,
    activeSources,
    totalSources: NEWS_FEEDS.length,
    bullishCount,
    bearishCount,
    neutralCount,
    bullishPct,
    bearishPct,
    neutralPct,
    netScore,
    verdict,
    expectation,
    confirmationNote,
    agreeingSources,
    agreeingDirection,
    sources,
    categories,
    topBullish,
    topBearish,
    articles: allArticles
  };
  newsCache = { expiresAt: Date.now() + NEWS_CACHE_TTL_MS, payload };
  return payload;
}

// server.ts
import dotenv from "dotenv";
import { existsSync as existsSync5, mkdirSync as mkdirSync5, readFileSync as readFileSync5, readdirSync as readdirSync2, renameSync as renameSync3, unlinkSync as unlinkSync2, writeFileSync as writeFileSync4 } from "node:fs";
import path5 from "path";
import { fileURLToPath } from "url";

// src/engine/giftNifty.ts
var GIFT_NIFTY_INSTRUMENT_KEY = "GLOBAL_INDEX|SGX NIFTY";
var GIFT_NIFTY_SOURCE_DELAY_SECONDS = 120;
function giftBiasForGap(gap, referencePrice) {
  const neutralBand = Math.max(5, Math.abs(referencePrice) * 1e-3);
  if (gap > neutralBand) return "up";
  if (gap < -neutralBand) return "down";
  return "flat";
}
function buildGiftPremarketBacktest(giftMinuteCandles, niftyDailyCandles) {
  const morningQuotes = /* @__PURE__ */ new Map();
  for (const candle of giftMinuteCandles) {
    const local = new Date((candle.time + 5.5 * 3600) * 1e3);
    const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
    if (minute > 9 * 60 + 12) continue;
    const date = getIstDateKey(candle.time);
    const previous = morningQuotes.get(date);
    if (!previous || candle.time > previous.time) morningQuotes.set(date, candle);
  }
  const daily = [...niftyDailyCandles].sort((a, b) => a.time - b.time);
  const rows = [];
  for (let index = 1; index < daily.length; index++) {
    const previous = daily[index - 1];
    const current = daily[index];
    const date = getIstDateKey(current.time);
    const giftQuote = morningQuotes.get(date);
    if (!giftQuote || previous.close <= 0) continue;
    const indicatedGap = Number((giftQuote.close - previous.close).toFixed(2));
    const actualGap = Number((current.open - previous.close).toFixed(2));
    const indicatedBias = giftBiasForGap(indicatedGap, previous.close);
    const actualBias = giftBiasForGap(actualGap, previous.close);
    rows.push({
      date,
      giftAt914: giftQuote.close,
      previousNiftyClose: previous.close,
      indicatedGap,
      actualNiftyOpen: current.open,
      actualGap,
      indicatedBias,
      actualBias,
      correct: indicatedBias === actualBias
    });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}
function createGiftSnapshot(input) {
  const rawGapPoints = Number((input.giftPrice - input.niftyPreviousClose).toFixed(2));
  const rawGapPercent = input.niftyPreviousClose > 0 ? Number((rawGapPoints / input.niftyPreviousClose * 100).toFixed(2)) : 0;
  return {
    ...input,
    rawGapPoints,
    rawGapPercent,
    bias: giftBiasForGap(rawGapPoints, input.niftyPreviousClose)
  };
}

// src/engine/sessionCandles.ts
var IST_OFFSET_SECONDS4 = 5.5 * 3600;
var OPEN_SECONDS = (9 * 60 + 15) * 60;
var END_SECONDS = (15 * 60 + 45) * 60;
function aggregateSessionCandles(raw, targetMinutes) {
  if (targetMinutes <= 1 || targetMinutes >= 390) return raw;
  const buckets = /* @__PURE__ */ new Map();
  const bucketSeconds = targetMinutes * 60;
  for (const bar of raw) {
    const istSeconds = bar.time + IST_OFFSET_SECONDS4;
    const dayStart = Math.floor(istSeconds / 86400) * 86400;
    const secondsOfDay = istSeconds - dayStart;
    if (secondsOfDay < OPEN_SECONDS || secondsOfDay > END_SECONDS) continue;
    const sinceOpen = Math.min(secondsOfDay, END_SECONDS - 1) - OPEN_SECONDS;
    const bucketUtc = dayStart + OPEN_SECONDS + Math.floor(sinceOpen / bucketSeconds) * bucketSeconds - IST_OFFSET_SECONDS4;
    const existing = buckets.get(bucketUtc);
    if (!existing) buckets.set(bucketUtc, { ...bar, time: bucketUtc });
    else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}
function verifiedOptionSessionClose(candles, inputDate, expiry) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inputDate) || expiry < inputDate) return null;
  const expiring = expiry === inputDate;
  const minimumMinute = expiring ? 15 * 60 + 25 : 15 * 60 + 40;
  const finalMinute = expiring ? 15 * 60 + 30 : 15 * 60 + 45;
  let latest = null;
  for (const candle of candles) {
    if (!Number.isFinite(candle.time) || !Number.isFinite(candle.close) || candle.close <= 0) continue;
    const local = new Date((candle.time + IST_OFFSET_SECONDS4) * 1e3);
    if (local.toISOString().slice(0, 10) !== inputDate) continue;
    const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
    if (minute < minimumMinute || minute >= finalMinute) continue;
    if (!latest || candle.time > latest.time) latest = candle;
  }
  return latest ? Number(latest.close.toFixed(2)) : null;
}

// server.ts
dotenv.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path5.dirname(__filename);
var envFilePath = path5.join(__dirname, ".env");
var snipperDbPath = [path5.join(__dirname, "data", "snipper-records.json"), path5.join(process.cwd(), "data", "snipper-records.json")].find((p) => existsSync5(p)) ?? path5.join(__dirname, "data", "snipper-records.json");
var giftNiftySnapshotsPath = [path5.join(__dirname, "data", "gift-nifty-snapshots.json"), path5.join(process.cwd(), "data", "gift-nifty-snapshots.json")].find((p) => existsSync5(p)) ?? path5.join(__dirname, "data", "gift-nifty-snapshots.json");
var marketArchiveDir = path5.join(__dirname, "data", "historical", "archive");
function persistUpstoxMarketCandles(fileKey, metadata, candles) {
  if (process.env.VERCEL) return "hosted_ephemeral";
  if (!candles.length || !/^[A-Z0-9_-]{1,80}$/.test(fileKey)) return "not_written";
  const filePath = path5.join(marketArchiveDir, `${fileKey}.json`);
  let previous = {};
  try {
    if (existsSync5(filePath)) previous = JSON.parse(readFileSync5(filePath, "utf8"));
  } catch {
    previous = {};
  }
  const merged = /* @__PURE__ */ new Map();
  for (const candle of [...previous.candles ?? [], ...candles]) {
    if (Number.isInteger(candle.time) && [candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite) && candle.low > 0 && candle.high >= Math.max(candle.open, candle.close, candle.low) && candle.low <= Math.min(candle.open, candle.close, candle.high) && candle.volume >= 0) merged.set(candle.time, candle);
  }
  const output = { version: 1, source: "Upstox authorized API", archivedAt: (/* @__PURE__ */ new Date()).toISOString(), ...metadata, candles: [...merged.values()].sort((a, b) => a.time - b.time).slice(-5e3) };
  mkdirSync5(marketArchiveDir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  try {
    writeFileSync4(tempPath, `${JSON.stringify(output)}
`, { encoding: "utf8", mode: 384 });
    renameSync3(tempPath, filePath);
  } catch (error) {
    if (existsSync5(tempPath)) unlinkSync2(tempPath);
    throw error;
  }
  return "local_file";
}
function readSnipperDatabase() {
  if (!existsSync5(snipperDbPath)) return SNIPPER_SEED;
  try {
    const records = JSON.parse(readFileSync5(snipperDbPath, "utf8"));
    return Array.isArray(records) ? records : SNIPPER_SEED;
  } catch {
    return SNIPPER_SEED;
  }
}
function writeSnipperDatabase(records) {
  mkdirSync5(path5.dirname(snipperDbPath), { recursive: true });
  const tempPath = `${snipperDbPath}.${process.pid}.tmp`;
  try {
    writeFileSync4(tempPath, `${JSON.stringify(records, null, 2)}
`, { encoding: "utf8", mode: 384 });
    renameSync3(tempPath, snipperDbPath);
  } catch (error) {
    if (existsSync5(tempPath)) unlinkSync2(tempPath);
    throw error;
  }
}
function readGiftNiftySnapshots() {
  if (!existsSync5(giftNiftySnapshotsPath)) return [];
  try {
    const snapshots = JSON.parse(readFileSync5(giftNiftySnapshotsPath, "utf8"));
    return Array.isArray(snapshots) ? snapshots : [];
  } catch {
    return [];
  }
}
function writeGiftNiftySnapshots(snapshots) {
  mkdirSync5(path5.dirname(giftNiftySnapshotsPath), { recursive: true });
  const tempPath = `${giftNiftySnapshotsPath}.${process.pid}.tmp`;
  try {
    writeFileSync4(tempPath, `${JSON.stringify(snapshots, null, 2)}
`, { encoding: "utf8", mode: 384 });
    renameSync3(tempPath, giftNiftySnapshotsPath);
  } catch (error) {
    if (existsSync5(tempPath)) unlinkSync2(tempPath);
    throw error;
  }
}
function isSnipperRecord(value) {
  if (!value || typeof value !== "object") return false;
  const record = value;
  const numeric = [record.high, record.low, record.close, record.fundFlow, record.ceStrike, record.peStrike, record.ce, record.pe];
  return typeof record.id === "string" && typeof record.date === "string" && ["NIFTY50", "SENSEX", "BANKNIFTY"].includes(String(record.symbol)) && (record.inputDate === void 0 || typeof record.inputDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.inputDate)) && (record.expiry === void 0 || typeof record.expiry === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.expiry)) && (record.closeSource === void 0 || record.closeSource === "UPSTOX_DAILY_OHLC") && (record.premiumSource === void 0 || record.premiumSource === "UPSTOX_HISTORICAL_CANDLES") && (record.sessionStatus === void 0 || record.sessionStatus === "trading" || record.sessionStatus === "holiday") && numeric.every((number) => typeof number === "number" && Number.isFinite(number) && number >= 0);
}
function persistUpstoxAccessToken(token) {
  const existing = existsSync5(envFilePath) ? readFileSync5(envFilePath, "utf8") : "";
  const lines = existing.split(/\r?\n/);
  const keyLine = lines.findIndex((line) => /^\s*(?:export\s+)?UPSTOX_ACCESS_TOKEN\s*=/.test(line));
  const assignment = `UPSTOX_ACCESS_TOKEN=${JSON.stringify(token)}`;
  if (keyLine >= 0) lines[keyLine] = assignment;
  else lines.push(assignment);
  const tempPath = `${envFilePath}.${process.pid}.tmp`;
  try {
    writeFileSync4(tempPath, `${lines.join("\n").replace(/\n*$/, "")}
`, { encoding: "utf8", mode: 384 });
    renameSync3(tempPath, envFilePath);
  } catch (error) {
    if (existsSync5(tempPath)) unlinkSync2(tempPath);
    throw error;
  }
}
var SYMBOLS = {
  NIFTY50: {
    id: "NIFTY50",
    displayName: "NIFTY 50",
    yahooTicker: "^NSEI",
    tradingViewSymbol: "NSE:NIFTY",
    upstoxInstrumentKey: "NSE_INDEX|Nifty 50",
    lotSize: 65,
    tickSize: 0.05,
    basePrice: 25280,
    dailyVol: 82e-4
  },
  SENSEX: {
    id: "SENSEX",
    displayName: "BSE SENSEX",
    yahooTicker: "^BSESN",
    tradingViewSymbol: "BSE:SENSEX",
    upstoxInstrumentKey: "BSE_INDEX|SENSEX",
    lotSize: 20,
    tickSize: 0.05,
    basePrice: 82179,
    dailyVol: 88e-4
  },
  BANKNIFTY: {
    id: "BANKNIFTY",
    displayName: "NIFTY Bank",
    yahooTicker: "^NSEBANK",
    tradingViewSymbol: "NSE:BANKNIFTY",
    upstoxInstrumentKey: "NSE_INDEX|Nifty Bank",
    lotSize: 30,
    tickSize: 0.05,
    basePrice: 62977,
    dailyVol: 0.0108
  },
  INDIAVIX: {
    id: "INDIAVIX",
    displayName: "India VIX",
    yahooTicker: "^INDIAVIX",
    tradingViewSymbol: "NSE:INDIAVIX",
    upstoxInstrumentKey: "NSE_INDEX|India VIX",
    lotSize: 1,
    tickSize: 0.01,
    basePrice: 12.66,
    dailyVol: 0.04
  },
  CRUDEOIL: {
    id: "CRUDEOIL",
    displayName: "Crude Oil (WTI)",
    yahooTicker: "CL=F",
    tradingViewSymbol: "TVC:USOIL",
    upstoxInstrumentKey: "",
    lotSize: 100,
    tickSize: 0.01,
    basePrice: 80.93,
    dailyVol: 0.022
  },
  GOLD: {
    id: "GOLD",
    displayName: "Gold Futures",
    yahooTicker: "GC=F",
    tradingViewSymbol: "TVC:GOLD",
    upstoxInstrumentKey: "",
    lotSize: 100,
    tickSize: 0.1,
    basePrice: 3646.7,
    dailyVol: 0.012
  },
  USDINR: {
    id: "USDINR",
    displayName: "USD / INR",
    yahooTicker: "INR=X",
    tradingViewSymbol: "FX_IDC:USDINR",
    upstoxInstrumentKey: "",
    lotSize: 1e3,
    tickSize: 25e-4,
    basePrice: 92.93,
    dailyVol: 35e-4
  }
};
var VALID_INTERVALS = {
  "5m": { minutes: 5, maxRangeDays: 55, upstox: "1minute" },
  "15m": { minutes: 15, maxRangeDays: 55, upstox: "30minute" },
  "1h": { minutes: 60, maxRangeDays: 365, upstox: "30minute" },
  "1d": { minutes: 375, maxRangeDays: 730, upstox: "day" }
};
var VALID_RANGES = {
  "5d": 5,
  "1mo": 30,
  "3mo": 90,
  "6mo": 180,
  "1y": 365
};
function sanitizeRangeForInterval(interval, requested) {
  if (interval === "5m" && (requested === "3mo" || requested === "6mo" || requested === "1y")) {
    return "1mo";
  }
  if (interval === "15m" && (requested === "6mo" || requested === "1y")) {
    return "1mo";
  }
  return requested;
}
function maxHistoryCandles(interval) {
  if (interval === "1h") return 2600;
  if (interval === "1d") return 1500;
  return 750;
}
var historyCache = /* @__PURE__ */ new Map();
var optionChainCache = /* @__PURE__ */ new Map();
var contractCandleCache = /* @__PURE__ */ new Map();
var contractMetaCache = /* @__PURE__ */ new Map();
var IST_OFFSET_SEC = 5.5 * 3600;
var INSTRUMENT_KEY_REGEX = /^(NSE_INDEX|NSE_FO|BSE_INDEX|BSE_FO)\|[A-Za-z0-9 _-]+$/;
async function resolveContractMeta(cfg, accessToken2, requiredSessionDate = earliestTradableOptionDate(/* @__PURE__ */ new Date())) {
  const cacheKey = `${cfg.id}:${requiredSessionDate}`;
  const cached = contractMetaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      nearestExpiry: cached.nearestExpiry,
      lotSize: cached.lotSize,
      strikeStep: cached.strikeStep
    };
  }
  const url = `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(
    cfg.upstoxInstrumentKey
  )}`;
  let json;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6e3);
    let resp;
    try {
      resp = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: "application/json", Authorization: `Bearer ${accessToken2}` }
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!resp.ok) {
      return { error: `Upstox option contracts returned HTTP ${resp.status}. Reconnect Upstox if the access token expired.` };
    }
    json = await resp.json();
  } catch {
    return { error: "Could not reach the Upstox option contracts endpoint." };
  }
  const list = json?.data ?? [];
  if (list.length === 0) return { error: "Upstox returned no option contracts for this index." };
  const futureExpiries = Array.from(
    new Set(
      list.map((x) => x.expiry ?? "").filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= requiredSessionDate)
    )
  ).sort();
  const nearestExpiry = futureExpiries[0];
  if (!nearestExpiry) return { error: "Upstox returned no current or future option expiry." };
  const sample = list.filter((x) => x.expiry === nearestExpiry);
  const lotSize = sample.find((x) => typeof x.lot_size === "number" && x.lot_size > 0)?.lot_size ?? cfg.lotSize;
  const strikes = Array.from(
    new Set(sample.map((x) => x.strike_price ?? 0).filter((s) => s > 0))
  ).sort((a, b) => a - b);
  let strikeStep = cfg.id === "BANKNIFTY" || cfg.id === "SENSEX" ? 100 : 50;
  if (strikes.length >= 2) {
    const diffs = [];
    for (let i = 1; i < Math.min(strikes.length, 30); i++) {
      const d = strikes[i] - strikes[i - 1];
      if (d > 0) diffs.push(d);
    }
    if (diffs.length > 0) strikeStep = Math.min(...diffs);
  }
  contractMetaCache.set(cacheKey, {
    expiresAt: Date.now() + 60 * 60 * 1e3,
    nearestExpiry,
    lotSize,
    strikeStep
  });
  return { nearestExpiry, lotSize, strikeStep };
}
function formatIsoDate(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function parseUpstoxRows(rows) {
  return rows.map((row) => ({
    time: Math.floor(new Date(row[0]).getTime() / 1e3),
    open: Number(Number(row[1]).toFixed(2)),
    high: Number(Number(row[2]).toFixed(2)),
    low: Number(Number(row[3]).toFixed(2)),
    close: Number(Number(row[4]).toFixed(2)),
    volume: Math.max(0, Math.round(row[5] ?? 0))
  })).filter(
    (c) => Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && c.high >= c.low
  );
}
async function fetchUpstoxJson2(url, accessToken2, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken2}`
      }
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function fetchUpstoxSeries(instrumentKey, interval, range, accessToken2, baseVolScale = 2e3) {
  const now2 = /* @__PURE__ */ new Date();
  const requestedDays = VALID_RANGES[range];
  const upstoxUnit = interval === "1d" ? "day" : interval === "5m" ? "1minute" : interval === "15m" && requestedDays <= 30 ? "1minute" : "30minute";
  const lookbackDays = upstoxUnit === "1minute" ? Math.min(requestedDays, 28) : upstoxUnit === "30minute" ? Math.min(requestedDays, 365) : requestedDays;
  const fromDate = new Date(now2.getTime() - lookbackDays * 86400 * 1e3);
  const toStr = formatIsoDate(now2);
  const fromStr = formatIsoDate(fromDate);
  const encKey = encodeURIComponent(instrumentKey);
  const histUrl = `https://api.upstox.com/v2/historical-candle/${encKey}/${encodeURIComponent(
    upstoxUnit
  )}/${encodeURIComponent(toStr)}/${encodeURIComponent(fromStr)}`;
  const intraUrl = interval === "1d" ? null : `https://api.upstox.com/v2/historical-candle/intraday/${encKey}/${encodeURIComponent(upstoxUnit)}`;
  const [histJson, intraJson] = await Promise.all([
    fetchUpstoxJson2(histUrl, accessToken2),
    intraUrl ? fetchUpstoxJson2(intraUrl, accessToken2) : Promise.resolve(null)
  ]);
  const histRows = histJson?.data?.candles ?? [];
  const intraRows = intraJson?.data?.candles ?? [];
  const combined = [...parseUpstoxRows(histRows), ...parseUpstoxRows(intraRows)];
  if (combined.length < 5) return null;
  const byTime = /* @__PURE__ */ new Map();
  for (const c of combined) {
    byTime.set(c.time, c);
  }
  let sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  if (interval === "5m" && upstoxUnit === "1minute") {
    sorted = aggregateSessionCandles(sorted, 5);
  } else if (interval === "15m" && upstoxUnit === "1minute") {
    sorted = aggregateSessionCandles(sorted, 15);
  } else if (interval === "1h" && upstoxUnit === "30minute") {
    sorted = aggregateSessionCandles(sorted, 60);
  }
  if (sorted.length < 5) return null;
  const isSpotIndex = instrumentKey.includes("INDEX|");
  const zeroVolCount = sorted.filter((c) => c.volume <= 0).length;
  const volumeEstimated = isSpotIndex && zeroVolCount > sorted.length * 0.4;
  if (volumeEstimated) {
    sorted.forEach((c, idx) => {
      if (c.volume <= 0) {
        c.volume = estimateProxyVolume(c, idx, baseVolScale);
        c.volumeEstimated = true;
      }
    });
  }
  return {
    candles: sorted.slice(-maxHistoryCandles(interval)),
    volumeEstimated
  };
}
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = state * 1664525 + 1013904223 >>> 0;
    return state / 4294967296;
  };
}
function normalLike(rand) {
  const u1 = Math.max(rand(), 1e-7);
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
function sessionVolumeMultiplier(istMinutesFromOpen, intervalMinutes) {
  if (intervalMinutes >= 375) return 1;
  const progress = Math.max(0, Math.min(1, istMinutesFromOpen / 375));
  return 0.65 + 1.35 * Math.pow(progress - 0.48, 2) * 4;
}
function estimateProxyVolume(candle, idx, baseFactor) {
  const range = Math.max(candle.high - candle.low, Math.abs(candle.close - candle.open), 1.5);
  const bodyRatio = Math.abs(candle.close - candle.open) / range;
  const seasonal = 0.8 + 0.4 * Math.abs(Math.sin(idx * 0.45));
  return Math.round(range * baseFactor * (0.75 + bodyRatio * 0.6) * seasonal);
}
function generateCalibratedArchive(cfg, interval, range) {
  const seedMap = {
    NIFTY50: 243501,
    SENSEX: 821793,
    BANKNIFTY: 521807,
    INDIAVIX: 126551,
    CRUDEOIL: 809311,
    GOLD: 364673,
    USDINR: 929319
  };
  const seed = seedMap[cfg.id] + interval.charCodeAt(0) * 97 + range.length * 131 + range.charCodeAt(0) * 53;
  const rand = seededRandom(seed);
  const days = VALID_RANGES[range];
  const intervalMeta = VALID_INTERVALS[interval];
  const candles = [];
  const now2 = /* @__PURE__ */ new Date();
  const endDate = new Date(Date.UTC(now2.getUTCFullYear(), now2.getUTCMonth(), now2.getUTCDate(), 10, 0, 0));
  while (endDate.getUTCDay() === 0 || endDate.getUTCDay() === 6) {
    endDate.setUTCDate(endDate.getUTCDate() - 1);
  }
  const sessionDates = [];
  const cursor = new Date(endDate);
  const targetSessions = interval === "5m" ? Math.min(days, 18) : interval === "15m" ? Math.min(days, 30) : Math.max(10, Math.round(days * 0.69));
  while (sessionDates.length < targetSessions) {
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) {
      sessionDates.push(new Date(cursor));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  sessionDates.reverse();
  let price = cfg.basePrice * (0.97 + rand() * 0.04);
  const barsPerDay = interval === "1d" ? 1 : Math.floor(375 / intervalMeta.minutes);
  const barVolPct = cfg.dailyVol / Math.sqrt(Math.max(1, barsPerDay));
  let trendRegime = rand() > 0.45 ? 1 : -1;
  let regimeBarsLeft = Math.floor(18 + rand() * 35);
  let barCounter = 0;
  for (let s = 0; s < sessionDates.length; s++) {
    const sessionDay = sessionDates[s];
    const gap = normalLike(rand) * cfg.dailyVol * 0.35;
    price = price * (1 + gap);
    if (s > 0 && rand() < 0.25) {
      trendRegime = -trendRegime;
    }
    const sessionStartUtcMs = Date.UTC(
      sessionDay.getUTCFullYear(),
      sessionDay.getUTCMonth(),
      sessionDay.getUTCDate(),
      3,
      45,
      0
    );
    for (let b = 0; b < barsPerDay; b++) {
      regimeBarsLeft--;
      if (regimeBarsLeft <= 0) {
        const roll = rand();
        trendRegime = roll < 0.38 ? 1 : roll < 0.76 ? -1 : 0;
        regimeBarsLeft = Math.floor(14 + rand() * 40);
      }
      const barTimeSec = Math.floor((sessionStartUtcMs + b * intervalMeta.minutes * 60 * 1e3) / 1e3);
      const drift = trendRegime * barVolPct * 0.22;
      const isImpulse = rand() < 0.075;
      const isSweep = rand() < 0.09;
      const impulseMult = isImpulse ? 2.15 + rand() * 0.9 : 1;
      const bodyMove = (drift + normalLike(rand) * barVolPct * impulseMult) * price;
      const open = price;
      const close = Math.max(price * 0.5, open + bodyMove);
      const baseWick = Math.abs(bodyMove) * (0.25 + rand() * 0.55) + price * barVolPct * 0.35;
      const sweepBoost = isSweep ? price * barVolPct * (1.2 + rand() * 1.1) : 0;
      const high = Math.max(open, close) + baseWick * (0.4 + rand() * 0.8) + (isSweep && bodyMove < 0 ? sweepBoost : 0);
      const low = Math.min(open, close) - baseWick * (0.4 + rand() * 0.8) + (isSweep && bodyMove >= 0 ? -sweepBoost : 0);
      const volMult = sessionVolumeMultiplier(b * intervalMeta.minutes, intervalMeta.minutes);
      const rawRange = Math.max(high - low, cfg.basePrice * 4e-4);
      const baseVolScale = cfg.id === "BANKNIFTY" ? 1450 : 2100;
      const volume = Math.round(
        rawRange * baseVolScale * volMult * (isImpulse ? 1.85 : isSweep ? 1.45 : 1) * (0.8 + rand() * 0.45)
      );
      candles.push({
        time: barTimeSec,
        open: Number(open.toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(Math.max(100, low).toFixed(2)),
        close: Number(close.toFixed(2)),
        volume,
        volumeEstimated: true
      });
      price = close;
      barCounter++;
      if (barCounter > 900) break;
    }
  }
  return candles.slice(-maxHistoryCandles(interval));
}
async function fetchYahooHistory(cfg, interval, range, maxCandles = maxHistoryCandles(interval), timeoutMs = 7500) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const encodedTicker = encodeURIComponent(cfg.yahooTicker);
    const archiveStart = range === "max" ? Math.floor((Date.now() - 16 * 366 * 86400 * 1e3) / 1e3) : 0;
    const archiveEnd = Math.floor(Date.now() / 1e3);
    const historyQuery = range === "max" ? `interval=1d&period1=${archiveStart}&period2=${archiveEnd}` : `interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?${historyQuery}&includePrePost=false`;
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; NiftyDesk/1.0)",
        Accept: "application/json"
      }
    });
    if (!resp.ok) {
      return null;
    }
    const json = await resp.json();
    const result = json.chart?.result?.[0];
    const timestamps = result?.timestamp;
    const quote = result?.indicators?.quote?.[0];
    if (!timestamps || !quote || timestamps.length < 15) {
      return null;
    }
    const rawCandles = [];
    let zeroVolCount = 0;
    for (let i = 0; i < timestamps.length; i++) {
      const t = timestamps[i];
      const o = quote.open?.[i];
      const h = quote.high?.[i];
      const l = quote.low?.[i];
      const c = quote.close?.[i];
      const v = quote.volume?.[i] ?? 0;
      if (typeof t !== "number" || typeof o !== "number" || typeof h !== "number" || typeof l !== "number" || typeof c !== "number" || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c) || o <= 0 || h < l) {
        continue;
      }
      if (v <= 0) zeroVolCount++;
      rawCandles.push({
        time: t,
        open: Number(o.toFixed(2)),
        high: Number(h.toFixed(2)),
        low: Number(l.toFixed(2)),
        close: Number(c.toFixed(2)),
        volume: Math.max(0, Math.round(v))
      });
    }
    if (rawCandles.length < 20) {
      return null;
    }
    const seen = /* @__PURE__ */ new Set();
    const deduped = [];
    rawCandles.sort((a, b) => a.time - b.time);
    for (const c of rawCandles) {
      if (!seen.has(c.time)) {
        seen.add(c.time);
        deduped.push(c);
      }
    }
    const volumeEstimated = zeroVolCount > deduped.length * 0.4;
    if (volumeEstimated) {
      const scale = cfg.id === "BANKNIFTY" ? 1400 : 2e3;
      deduped.forEach((c, idx) => {
        if (c.volume <= 0) {
          c.volume = estimateProxyVolume(c, idx, scale);
          c.volumeEstimated = true;
        }
      });
    }
    return {
      candles: deduped.slice(-maxCandles),
      volumeEstimated
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
function getBaseAppUrl(req) {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const forwardedHost = (req.get("x-forwarded-host") ?? "").split(",")[0].trim();
  const host = forwardedHost || req.get("host") || "";
  const forwardedProto = (req.get("x-forwarded-proto") ?? "").split(",")[0].trim();
  if (host) return `${forwardedProto || (process.env.VERCEL ? "https" : "http")}://${host}`;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}
async function createApp() {
  const app2 = express();
  app2.disable("x-powered-by");
  app2.use(express.json({ limit: "1mb" }));
  app2.use("/api", safetyMiddleware);
  const loginAttempts = /* @__PURE__ */ new Map();
  app2.get("/api/auth/session", (req, res) => {
    res.json({ configured: isAppConfigured(), authenticated: isAppAuthenticated(req) });
  });
  app2.post("/api/auth/login", (req, res) => {
    const ip = req.get("x-forwarded-for")?.split(",")[0].trim() || req.ip || "local";
    const now2 = Date.now();
    const attempt = loginAttempts.get(ip);
    if (attempt && attempt.resetAt > now2 && attempt.count >= 8) {
      res.status(429).json({ error: "Too many login attempts. Try again later." });
      return;
    }
    if (!verifyPassword(req.body?.password)) {
      const next = attempt && attempt.resetAt > now2 ? attempt.count + 1 : 1;
      loginAttempts.set(ip, { count: next, resetAt: now2 + 15 * 6e4 });
      res.status(401).json({ error: "Invalid password." });
      return;
    }
    loginAttempts.delete(ip);
    setSessionCookie(res, req);
    res.json({ authenticated: true });
  });
  app2.post("/api/auth/logout", (req, res) => {
    clearAuthCookies(res, req);
    res.json({ authenticated: false });
  });
  app2.use(["/api/upstox", "/api/snipper", "/api/algo"], (req, res, next) => {
    const origin = req.get("origin");
    if (req.method !== "GET" && origin) {
      const forwardedHost = (req.get("x-forwarded-host") ?? "").split(",")[0].trim();
      const host = forwardedHost || (req.get("host") ?? "");
      try {
        const originHost = new URL(origin).host;
        if (host && originHost !== host) {
          res.status(403).json({ error: "Cross-origin request blocked." });
          return;
        }
      } catch {
        res.status(403).json({ error: "Invalid Origin header." });
        return;
      }
    }
    res.set("Cache-Control", "no-store");
    next();
  });
  const orderDirectory = path5.join(__dirname, "data", ".hlc-orders");
  const autoActive = mountPairTrading(app2, SYMBOLS, orderDirectory);
  mountHlcTrading(app2, SYMBOLS, orderDirectory, autoActive);
  let snipperRecords = readSnipperDatabase();
  let giftNiftySnapshots = readGiftNiftySnapshots();
  if (!process.env.VERCEL && !existsSync5(snipperDbPath)) writeSnipperDatabase(snipperRecords);
  const snipperAutomationStatus = { lastAttemptAt: null, lastCompletedAt: null, lastGenerated: [], lastError: null, lastStatus: null, targetDate: null };
  let snipperAutomationRunning = false;
  const latestCompleteSession = (candles) => {
    const sessions = /* @__PURE__ */ new Map();
    for (const candle of candles) {
      const date2 = getIstDateKey(candle.time);
      const ist = new Date((candle.time + IST_OFFSET_SEC) * 1e3);
      const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      if (minute < 555 || minute > 930) continue;
      const session2 = sessions.get(date2) ?? [];
      session2.push(candle);
      sessions.set(date2, session2);
    }
    const eligible2 = [...sessions.entries()].filter(([, bars2]) => {
      const last = bars2.reduce((latest, bar) => Math.max(latest, bar.time), 0);
      const ist = new Date((last + IST_OFFSET_SEC) * 1e3);
      const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      return bars2.length >= 70 && minute >= 925;
    }).sort(([a], [b]) => b.localeCompare(a));
    const [date, bars] = eligible2[0] ?? [];
    if (!date || !bars) return null;
    const ordered = [...bars].sort((a, b) => a.time - b.time);
    return {
      date,
      high: Math.max(...ordered.map((bar) => bar.high)),
      low: Math.min(...ordered.map((bar) => bar.low)),
      close: ordered[ordered.length - 1].close
    };
  };
  const getVerifiedFinalIndexOhlc = async (cfg, token, inputDate) => {
    const url = `https://api.upstox.com/v3/market-quote/ohlc?instrument_key=${encodeURIComponent(cfg.upstoxInstrumentKey)}&interval=1d`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8e3);
    let response;
    try {
      response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json", Authorization: `Bearer ${token}` } });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) throw new Error(`Upstox final daily OHLC returned HTTP ${response.status}.`);
    const payload = await response.json();
    const quote = Object.values(payload.data ?? {}).find((row) => row.instrument_token === cfg.upstoxInstrumentKey);
    const ohlc = quote?.live_ohlc;
    const timestamp = Number(ohlc?.ts);
    if (payload.status !== "success" || !ohlc || !Number.isFinite(timestamp) || getIstDateKey(Math.floor(timestamp / 1e3)) !== inputDate) {
      throw new Error(`Upstox final daily OHLC is unavailable for ${inputDate}; continuous-session candle close cannot replace CAS close.`);
    }
    const { open, high, low, close } = ohlc;
    if (![open, high, low, close].every((value) => typeof value === "number" && Number.isFinite(value) && value > 0) || high < Math.max(open, close) || low > Math.min(open, close)) {
      throw new Error("Upstox returned an invalid final daily OHLC.");
    }
    return { high: Number(high), low: Number(low), close: Number(close) };
  };
  const getVerifiedOptionCloses = async (cfg, token, expiry, ceStrike, peStrike, inputDate) => {
    const url = `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(cfg.upstoxInstrumentKey)}&expiry_date=${encodeURIComponent(expiry)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8e3);
    let response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` }
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) throw new Error(`Upstox option chain returned HTTP ${response.status}.`);
    const payload = await response.json();
    if (payload.status !== "success") throw new Error("Upstox did not return a successful option-chain response.");
    const rows = payload.data ?? [];
    const callKey = rows.find((row) => row.strike_price === ceStrike)?.call_options?.instrument_key;
    const putKey = rows.find((row) => row.strike_price === peStrike)?.put_options?.instrument_key;
    const segment = cfg.id === "SENSEX" ? "BSE_FO|" : "NSE_FO|";
    if (!callKey?.startsWith(segment) || !putKey?.startsWith(segment)) {
      throw new Error(`Verified ${expiry} CE/PE contract keys are unavailable at ${ceStrike}/${peStrike}.`);
    }
    const [callSeries, putSeries] = await Promise.all([
      fetchUpstoxSeries(callKey, "5m", "5d", token, 1),
      fetchUpstoxSeries(putKey, "5m", "5d", token, 1)
    ]);
    const ce = verifiedOptionSessionClose(callSeries?.candles ?? [], inputDate, expiry);
    const pe = verifiedOptionSessionClose(putSeries?.candles ?? [], inputDate, expiry);
    if (ce === null || pe === null) {
      throw new Error(`Verified ${inputDate} closing-session CE/PE candles are unavailable at ${ceStrike}/${peStrike}.`);
    }
    return { ce, pe };
  };
  const runSnipperAutomation = async () => {
    if (process.env.VERCEL || snipperAutomationRunning) return { status: "BLOCKED", targetDate: null, records: [], errors: ["Local worker unavailable or forecast already running."] };
    snipperAutomationRunning = true;
    snipperAutomationStatus.lastAttemptAt = (/* @__PURE__ */ new Date()).toISOString();
    snipperAutomationStatus.lastGenerated = [];
    snipperAutomationStatus.lastError = null;
    snipperAutomationStatus.lastStatus = null;
    const errors = [];
    const generated = [];
    const prepared = [];
    const today = getIstDateKey(Math.floor(Date.now() / 1e3));
    const expectedTargetDate = snipperForecastTargetDate(/* @__PURE__ */ new Date());
    try {
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      if (!token || /^(your_access_token|replace|changeme|xxx)/i.test(token)) {
        throw new Error("Upstox session is unavailable or expired. Reconnect before verified closing prices can be used.");
      }
      for (const symbol of ["NIFTY50", "BANKNIFTY", "SENSEX"]) {
        const cfg = SYMBOLS[symbol];
        try {
          const scale = symbol === "BANKNIFTY" ? 1400 : 2e3;
          const upstox = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, "5m", "5d", token, scale);
          const input = latestCompleteSession(upstox?.candles ?? []);
          if (!input || !isSnipperTradingDate(input.date)) {
            throw new Error("No complete Upstox prior cash-session candles are available.");
          }
          const date = nextSnipperTradingDate(input.date);
          if (date !== expectedTargetDate) throw new Error(`Upstox session ${input.date} is stale; expected the latest session inputs for ${expectedTargetDate}.`);
          const id = `${symbol}:${date}`;
          const finalIndex = await getVerifiedFinalIndexOhlc(cfg, token, input.date);
          const levels = snipperInputLevelsFromClose(finalIndex.close);
          const contract = await resolveContractMeta(cfg, token, date);
          if (!contract?.nearestExpiry) {
            throw new Error(contract?.error ?? "Upstox did not provide a current option expiry.");
          }
          const premiums = await getVerifiedOptionCloses(
            cfg,
            token,
            contract.nearestExpiry,
            levels.ceStrike,
            levels.peStrike,
            input.date
          );
          const verifiedRecord = {
            id,
            symbol,
            date,
            inputDate: input.date,
            expiry: contract.nearestExpiry,
            closeSource: "UPSTOX_DAILY_OHLC",
            premiumSource: "UPSTOX_HISTORICAL_CANDLES",
            high: Number(finalIndex.high.toFixed(2)),
            low: Number(finalIndex.low.toFixed(2)),
            close: Number(finalIndex.close.toFixed(2)),
            fundFlow: levels.fundFlow,
            ceStrike: levels.ceStrike,
            peStrike: levels.peStrike,
            ce: premiums.ce,
            pe: premiums.pe
          };
          const existing = snipperRecords.find((record) => record.id === id);
          if (existing) {
            const matchesVerified = existing.inputDate === input.date && existing.close === verifiedRecord.close && existing.expiry === verifiedRecord.expiry && existing.premiumSource === verifiedRecord.premiumSource && existing.fundFlow === verifiedRecord.fundFlow && existing.ceStrike === verifiedRecord.ceStrike && existing.peStrike === verifiedRecord.peStrike && existing.ce === verifiedRecord.ce && existing.pe === verifiedRecord.pe;
            if (matchesVerified) {
              const sniper = deriveSnipperRecord(existing).sniper;
              prepared.push({ symbol, date, inputDate: input.date, expiry: existing.expiry, close: existing.close, fundFlow: existing.fundFlow, ceStrike: existing.ceStrike, peStrike: existing.peStrike, ce: existing.ce, pe: existing.pe, sniper });
              continue;
            }
            const auditDir = path5.join(__dirname, "data", "audit", "snipper-forecast-revisions");
            mkdirSync5(auditDir, { recursive: true });
            writeFileSync4(path5.join(auditDir, `${date}-${symbol}-${Date.now()}.json`), `${JSON.stringify({ revisedAt: (/* @__PURE__ */ new Date()).toISOString(), previous: existing, verified: verifiedRecord }, null, 2)}
`, { mode: 384 });
            snipperRecords = snipperRecords.map((record) => record.id === id ? verifiedRecord : record);
            writeSnipperDatabase(snipperRecords);
            generated.push(id);
            prepared.push({ symbol, date, inputDate: input.date, expiry: verifiedRecord.expiry, close: verifiedRecord.close, fundFlow: verifiedRecord.fundFlow, ceStrike: verifiedRecord.ceStrike, peStrike: verifiedRecord.peStrike, ce: verifiedRecord.ce, pe: verifiedRecord.pe, sniper: deriveSnipperRecord(verifiedRecord).sniper });
            continue;
          }
          snipperRecords = [...snipperRecords, verifiedRecord].sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
          writeSnipperDatabase(snipperRecords);
          generated.push(id);
          prepared.push({ symbol, date, inputDate: input.date, expiry: verifiedRecord.expiry, close: verifiedRecord.close, fundFlow: verifiedRecord.fundFlow, ceStrike: verifiedRecord.ceStrike, peStrike: verifiedRecord.peStrike, ce: verifiedRecord.ce, pe: verifiedRecord.pe, sniper: deriveSnipperRecord(verifiedRecord).sniper });
        } catch (error) {
          errors.push(`${symbol}: ${error instanceof Error ? error.message : "record generation failed"}`);
        }
      }
      snipperAutomationStatus.lastGenerated = generated;
      snipperAutomationStatus.lastError = errors.length ? errors.join(" \xB7 ") : null;
      snipperAutomationStatus.lastCompletedAt = (/* @__PURE__ */ new Date()).toISOString();
      const status = errors.length ? prepared.length ? "PARTIAL" : "BLOCKED" : prepared.length === 3 ? "READY" : prepared.length ? "PARTIAL" : "BLOCKED";
      snipperAutomationStatus.lastStatus = status;
      snipperAutomationStatus.targetDate = expectedTargetDate;
      return { status, targetDate: expectedTargetDate, records: prepared, errors };
    } catch (error) {
      snipperAutomationStatus.lastError = error instanceof Error ? error.message : "SNIPPER automation failed.";
      snipperAutomationStatus.lastCompletedAt = (/* @__PURE__ */ new Date()).toISOString();
      errors.push(snipperAutomationStatus.lastError);
      snipperAutomationStatus.lastStatus = "BLOCKED";
      snipperAutomationStatus.targetDate = expectedTargetDate;
      return { status: "BLOCKED", targetDate: expectedTargetDate, records: prepared, errors };
    } finally {
      snipperAutomationRunning = false;
    }
  };
  let giftTrackerLastError = null;
  let giftOverviewCache = null;
  let giftCaptureRunning = false;
  const fetchGiftNiftyQuote = async () => {
    const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!token || /^(your_access_token|replace|changeme|xxx)/i.test(token)) {
      throw new Error("Connect Upstox to load GIFT Nifty market data.");
    }
    const keys2 = `${GIFT_NIFTY_INSTRUMENT_KEY},NSE_INDEX|Nifty 50`;
    const raw = await fetchUpstoxJson2(
      `https://api.upstox.com/v3/market-quote/quotes?instrument_key=${encodeURIComponent(keys2)}`,
      token,
      6500
    );
    if (raw?.status !== "success" || !raw.data) throw new Error("Upstox could not return GIFT Nifty quotes.");
    const rows = Object.entries(raw.data);
    const findQuote = (key2, symbolMatch) => rows.find(
      ([entryKey, quote]) => quote.instrument_token === key2 || entryKey === key2.replace("|", ":") || symbolMatch.test(quote.symbol ?? "")
    )?.[1];
    const gift = findQuote(GIFT_NIFTY_INSTRUMENT_KEY, /SGX\s*NIFTY|GIFT\s*NIFTY/i);
    const nifty = findQuote("NSE_INDEX|Nifty 50", /NIFTY\s*50/i);
    if (!gift || !nifty || typeof gift.last_price !== "number" || gift.last_price <= 0) {
      throw new Error("Upstox returned no usable GIFT Nifty or NIFTY 50 quote.");
    }
    const niftyPreviousClose = Number(nifty.prev_close_price ?? nifty.ohlc?.close ?? 0);
    const giftPreviousClose = Number(gift.prev_close_price ?? gift.ohlc?.close ?? 0);
    if (niftyPreviousClose <= 0 || giftPreviousClose <= 0) {
      throw new Error("Prior session close is missing from the Upstox quote.");
    }
    const timestamp = gift.timestamp ?? (/* @__PURE__ */ new Date()).toISOString();
    const rawTradeTime = gift.last_trade_time;
    let exchangeTimestamp;
    if (typeof rawTradeTime === "number" && Number.isFinite(rawTradeTime)) {
      const ms = rawTradeTime < 1e12 ? rawTradeTime * 1e3 : rawTradeTime;
      exchangeTimestamp = new Date(ms).toISOString();
    } else if (typeof rawTradeTime === "string" && Number.isFinite(Date.parse(rawTradeTime))) {
      exchangeTimestamp = new Date(rawTradeTime).toISOString();
    }
    return {
      price: Number(gift.last_price.toFixed(2)),
      previousClose: giftPreviousClose,
      niftyPreviousClose,
      open: Number((gift.ohlc?.open ?? 0).toFixed(2)),
      high: Number((gift.ohlc?.high ?? 0).toFixed(2)),
      low: Number((gift.ohlc?.low ?? 0).toFixed(2)),
      netChange: Number((gift.net_change ?? gift.last_price - giftPreviousClose).toFixed(2)),
      exchangeTimestamp,
      quoteTimestamp: timestamp,
      source: "upstox_global_index",
      sourceDelaySeconds: GIFT_NIFTY_SOURCE_DELAY_SECONDS
    };
  };
  const captureGiftSnapshot = async (kind, slot) => {
    if (giftCaptureRunning) return;
    const id = `${slot}:${kind}`;
    if (giftNiftySnapshots.some((snapshot) => snapshot.id === id)) return;
    giftCaptureRunning = true;
    try {
      const quote = await fetchGiftNiftyQuote();
      const now2 = /* @__PURE__ */ new Date();
      const capturedAt = now2.toISOString();
      const sessionDate = getIstDateKey(Math.floor(now2.getTime() / 1e3));
      const snapshot = createGiftSnapshot({
        id,
        capturedAt,
        sessionDate,
        kind,
        giftPrice: quote.price,
        giftPreviousClose: quote.previousClose,
        niftyPreviousClose: quote.niftyPreviousClose,
        exchangeTimestamp: quote.exchangeTimestamp
      });
      giftNiftySnapshots = [...giftNiftySnapshots, snapshot].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
      writeGiftNiftySnapshots(giftNiftySnapshots);
      giftTrackerLastError = null;
    } catch (error) {
      giftTrackerLastError = error instanceof Error ? error.message : "GIFT Nifty tracking failed.";
    } finally {
      giftCaptureRunning = false;
    }
  };
  const giftTrackerSlotNow = () => {
    const local = new Date(Date.now() + IST_OFFSET_SEC * 1e3);
    const weekday = local.getUTCDay();
    if (weekday === 0 || weekday === 6) return null;
    const hour = local.getUTCHours();
    const minute = local.getUTCMinutes();
    const date = formatIsoDate(local);
    if (hour === 9 && minute === 14) return { kind: "premarket", slot: `${date}:09:14` };
    if (minute === 45 && (hour >= 15 || hour <= 2)) {
      return { kind: "hourly", slot: `${date}:${String(hour).padStart(2, "0")}:45` };
    }
    return null;
  };
  if (!process.env.VERCEL) {
    const timer = setInterval(() => {
      const slot = giftTrackerSlotNow();
      if (slot) void captureGiftSnapshot(slot.kind, slot.slot);
    }, 15e3);
    timer.unref();
  }
  mountAlgoEngine(app2, {
    symbols: SYMBOLS,
    dataDirectory: path5.join(__dirname, "data"),
    getCandles: async (sym, interval) => {
      const cfg = SYMBOLS[sym];
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      const scale = cfg.id === "BANKNIFTY" ? 1400 : 2e3;
      if (token) {
        const upstox = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, interval, "5d", token, scale);
        if (upstox && upstox.candles.length >= 20) {
          return { candles: upstox.candles, source: "upstox_live" };
        }
      }
      const yahoo = await fetchYahooHistory(cfg, interval, "5d");
      if (yahoo && yahoo.candles.length >= 20) {
        return { candles: yahoo.candles, source: "yahoo_live" };
      }
      return { candles: [], source: "unavailable" };
    },
    getRangeCandles: async (sym, interval, range) => {
      const cfg = SYMBOLS[sym];
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      const scale = cfg.id === "BANKNIFTY" ? 1400 : 2e3;
      if (token) {
        const upstox = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, interval, range, token, scale);
        if (upstox && upstox.candles.length >= 30) {
          return { candles: upstox.candles, source: "upstox_live" };
        }
      }
      const yahoo = await fetchYahooHistory(cfg, interval, range);
      if (yahoo && yahoo.candles.length >= 30) {
        return { candles: yahoo.candles, source: "yahoo_live" };
      }
      return { candles: generateCalibratedArchive(cfg, interval, range), source: "calibrated_archive" };
    },
    getContractCandles: async (instrumentKey, interval) => {
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      if (!token || !INSTRUMENT_KEY_REGEX.test(instrumentKey)) return { candles: [], source: "unavailable" };
      const series = await fetchUpstoxSeries(instrumentKey, interval, "5d", token, 1);
      return series?.candles?.length ? { candles: series.candles, source: "upstox_live" } : { candles: [], source: "unavailable" };
    },
    getOptionQuote: async (instrumentKey) => {
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      if (!token || !INSTRUMENT_KEY_REGEX.test(instrumentKey)) return { price: 0, source: "unavailable", time: 0, fresh: false };
      const payload = await fetchUpstoxJson2(
        `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(instrumentKey)}`,
        token
      );
      const quoteRows = payload && typeof payload === "object" && "data" in payload ? payload.data : void 0;
      const quote = quoteRows ? Object.values(quoteRows).find((row) => row.instrument_token === instrumentKey) : void 0;
      const time = quote?.timestamp ? Math.floor(Date.parse(quote.timestamp) / 1e3) : 0;
      const age = Date.now() / 1e3 - time;
      return { price: Number(quote?.last_price ?? 0), source: quote ? "upstox_live" : "unavailable", time, fresh: Boolean(quote?.last_price && Number.isFinite(age) && age >= -5 && age <= 20) };
    },
    getSnipperRecords: () => snipperRecords,
    runSnipperForecast: runSnipperAutomation,
    getPairAutoArmedSymbol: () => autoActive.getArmedSymbol(),
    stopPairAuto: () => autoActive.stop()
  });
  app2.get("/api/algo/feeds", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    const ids = ["NIFTY50", "BANKNIFTY", "SENSEX"];
    const feeds = await Promise.all(
      ids.map(async (id) => {
        const cfg = SYMBOLS[id];
        const scale = id === "BANKNIFTY" ? 1400 : 2e3;
        if (token) {
          const up = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, "5m", "5d", token, scale);
          if (up && up.candles.length >= 10) {
            return {
              symbol: id,
              displayName: cfg.displayName,
              lotSize: cfg.lotSize,
              source: "upstox_live",
              candles: up.candles.length,
              lastTime: up.candles[up.candles.length - 1].time,
              lastClose: up.candles[up.candles.length - 1].close
            };
          }
        }
        const yh = await fetchYahooHistory(cfg, "5m", "5d");
        if (yh && yh.candles.length >= 10) {
          return {
            symbol: id,
            displayName: cfg.displayName,
            lotSize: cfg.lotSize,
            source: "yahoo_live",
            candles: yh.candles.length,
            lastTime: yh.candles[yh.candles.length - 1].time,
            lastClose: yh.candles[yh.candles.length - 1].close
          };
        }
        return {
          symbol: id,
          displayName: cfg.displayName,
          lotSize: cfg.lotSize,
          source: "unavailable",
          candles: 0,
          lastTime: null,
          lastClose: null
        };
      })
    );
    res.json({ feeds, checkedAt: (/* @__PURE__ */ new Date()).toISOString() });
  });
  app2.get("/api/snipper/records", (_req, res) => {
    res.json({ records: snipperRecords, durableStorage: !process.env.VERCEL });
  });
  app2.get("/api/snipper/automation", (_req, res) => {
    const localFileStorage = !process.env.VERCEL;
    const targetDate = snipperForecastTargetDate(/* @__PURE__ */ new Date());
    const savedTargetRecords = snipperRecords.filter((record) => record.date === targetDate);
    const savedStatus = savedTargetRecords.length === 3 ? "READY" : savedTargetRecords.length ? "PARTIAL" : null;
    res.json({
      enabled: localFileStorage,
      storage: localFileStorage ? "local-file" : "unavailable",
      schedule: localFileStorage ? "Daily after 20:05 IST; the next verified trading session is selected from the exchange calendar. The shared fenced worker recovers a missed same-day job after restart." : null,
      telegramConfigured: process.env.TELEGRAM_ENABLED === "true" && Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()),
      formula: "Fundflow = nearest 100 to prior session close; CE = Fundflow + 100; PE = Fundflow - 100; SNIPER = (CE premium + PE premium) / 2.",
      tokenConfigured: Boolean(
        process.env.UPSTOX_ACCESS_TOKEN?.trim() && !/^(your_access_token|replace|changeme|xxx)/i.test(process.env.UPSTOX_ACCESS_TOKEN.trim())
      ),
      running: snipperAutomationRunning,
      ...snipperAutomationStatus,
      lastStatus: snipperAutomationStatus.lastStatus ?? savedStatus,
      targetDate: snipperAutomationStatus.targetDate ?? (savedStatus ? targetDate : null),
      lastGenerated: snipperAutomationStatus.lastGenerated.length ? snipperAutomationStatus.lastGenerated : savedTargetRecords.map((record) => record.id)
    });
  });
  app2.get("/api/gift-nifty/overview", async (_req, res) => {
    const localTrackingEnabled = !process.env.VERCEL;
    const cached = giftOverviewCache;
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    try {
      const quote = await fetchGiftNiftyQuote();
      const token = process.env.UPSTOX_ACCESS_TOKEN.trim();
      const istNow = new Date(Date.now() + IST_OFFSET_SEC * 1e3);
      const toDate = formatIsoDate(istNow);
      const fromDate = formatIsoDate(new Date(istNow.getTime() - 30 * 86400 * 1e3));
      const instrument = encodeURIComponent(GIFT_NIFTY_INSTRUMENT_KEY);
      const [historyRaw, intradayRaw, niftySeries, yahooNifty] = await Promise.all([
        fetchUpstoxJson2(
          `https://api.upstox.com/v3/historical-candle/${instrument}/minutes/1/${toDate}/${fromDate}`,
          token,
          9e3
        ),
        fetchUpstoxJson2(
          `https://api.upstox.com/v3/historical-candle/intraday/${instrument}/minutes/1`,
          token,
          9e3
        ),
        fetchUpstoxSeries(SYMBOLS.NIFTY50.upstoxInstrumentKey, "1d", "1mo", token),
        fetchYahooHistory(SYMBOLS.NIFTY50, "1d", "1mo")
      ]);
      const historyRows = historyRaw?.data?.candles ?? [];
      const intradayRows = intradayRaw?.data?.candles ?? [];
      const giftMinuteCandles = parseUpstoxRows([...historyRows, ...intradayRows]);
      const niftyDailyCandles = niftySeries?.candles?.length ? niftySeries.candles : yahooNifty?.candles ?? [];
      const historicalRows = buildGiftPremarketBacktest(giftMinuteCandles, niftyDailyCandles);
      const directionalRows = historicalRows.filter((row) => row.indicatedBias !== "flat");
      const correctDirectional = directionalRows.filter((row) => row.indicatedBias === row.actualBias).length;
      const tracking = {
        enabled: localTrackingEnabled,
        storage: localTrackingEnabled ? "local-file" : "unavailable",
        lastError: giftTrackerLastError,
        lastCapturedAt: giftNiftySnapshots.at(-1)?.capturedAt ?? null,
        hourlySnapshots: giftNiftySnapshots.filter((snapshot) => snapshot.kind === "hourly").length,
        premarketSnapshots: giftNiftySnapshots.filter((snapshot) => snapshot.kind === "premarket").length
      };
      const payload = {
        connected: true,
        quote,
        source: "Upstox Global Index",
        sourceDelaySeconds: GIFT_NIFTY_SOURCE_DELAY_SECONDS,
        tracking,
        snapshots: giftNiftySnapshots.slice(-72).reverse(),
        backtest: {
          rows: historicalRows.slice(0, 20),
          sampleCount: historicalRows.length,
          correctCount: historicalRows.filter((row) => row.correct).length,
          directionalCount: directionalRows.length,
          directionalCorrectCount: correctDirectional,
          directionalAccuracy: directionalRows.length ? Number((correctDirectional / directionalRows.length * 100).toFixed(1)) : null
        },
        checkedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      giftOverviewCache = { expiresAt: Date.now() + 45e3, payload };
      res.set("Cache-Control", "no-store");
      res.json(payload);
    } catch (error) {
      res.status(503).json({
        connected: false,
        error: error instanceof Error ? error.message : "Unable to load GIFT Nifty data.",
        tracking: {
          enabled: localTrackingEnabled,
          storage: localTrackingEnabled ? "local-file" : "unavailable",
          lastError: giftTrackerLastError,
          lastCapturedAt: giftNiftySnapshots.at(-1)?.capturedAt ?? null,
          hourlySnapshots: giftNiftySnapshots.filter((snapshot) => snapshot.kind === "hourly").length,
          premarketSnapshots: giftNiftySnapshots.filter((snapshot) => snapshot.kind === "premarket").length
        },
        snapshots: giftNiftySnapshots.slice(-72).reverse(),
        backtest: { rows: [], sampleCount: 0, correctCount: 0, directionalCount: 0, directionalCorrectCount: 0, directionalAccuracy: null }
      });
    }
  });
  app2.get("/api/snipper/level-stats", async (req, res) => {
    const rawSym = String(req.query.symbol ?? "NIFTY50").toUpperCase();
    const symbolId = rawSym === "BANKNIFTY" || rawSym === "SENSEX" ? rawSym : "NIFTY50";
    const rawFormula = String(req.query.formula ?? DEFAULT_SNIPPER_FORMULA);
    const activeFormula = isSnipperFormulaId(rawFormula) ? rawFormula : DEFAULT_SNIPPER_FORMULA;
    const cfg = SYMBOLS[symbolId];
    try {
      let source = "unavailable";
      let rawCandles = [];
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      const scale = symbolId === "BANKNIFTY" ? 1400 : 2e3;
      if (token) {
        const up = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, "15m", "1mo", token, scale);
        if (up && up.candles.length >= 25) {
          rawCandles = up.candles;
          source = "upstox_live";
        }
      }
      if (rawCandles.length < 25) {
        const yh = await fetchYahooHistory(cfg, "15m", "1mo");
        if (yh && yh.candles.length >= 25) {
          rawCandles = yh.candles;
          source = "yahoo_live";
        }
      }
      const bars = closedHlcBars(rawCandles);
      const byDate = /* @__PURE__ */ new Map();
      for (const bar of bars) {
        const k = getIstDateKey(bar.time);
        const arr = byDate.get(k) ?? [];
        arr.push(bar);
        byDate.set(k, arr);
      }
      const symRecords = snipperRecords.filter((r) => r.symbol === symbolId).sort((a, b) => a.date.localeCompare(b.date));
      let matched = 0;
      let touchH2 = 0;
      let touchH1 = 0;
      let touchL2 = 0;
      let touchL1 = 0;
      let rejectH1 = 0;
      let rejectL1 = 0;
      let closeInsideOuter = 0;
      let breakH2Count = 0;
      let breakH2ToH1 = 0;
      let breakL2Count = 0;
      let breakL2ToL1 = 0;
      const perDate = {};
      for (const rec of symRecords) {
        const dayBars = byDate.get(rec.date);
        if (!dayBars || dayBars.length < 10) continue;
        matched++;
        const lv = deriveSnipperRecord(rec, SNIPPER_FACTOR, activeFormula);
        const dayHigh = Math.max(...dayBars.map((b) => b.high));
        const dayLow = Math.min(...dayBars.map((b) => b.low));
        const dayClose = dayBars[dayBars.length - 1].close;
        const hitH2 = dayHigh >= lv.high2;
        const hitH1 = dayHigh >= lv.high1;
        const hitL2 = dayLow <= lv.low2;
        const hitL1 = dayLow <= lv.low1;
        if (hitH2) touchH2++;
        if (hitH1) {
          touchH1++;
          if (dayClose < lv.high1) rejectH1++;
        }
        if (hitL2) touchL2++;
        if (hitL1) {
          touchL1++;
          if (dayClose > lv.low1) rejectL1++;
        }
        if (dayClose >= lv.low1 && dayClose <= lv.high1) closeInsideOuter++;
        const brkH2 = dayBars.findIndex((b) => b.close > lv.high2);
        if (brkH2 >= 0 && brkH2 < dayBars.length - 2) {
          breakH2Count++;
          if (dayBars.slice(brkH2 + 1).some((b) => b.high >= lv.high1)) breakH2ToH1++;
        }
        const brkL2 = dayBars.findIndex((b) => b.close < lv.low2);
        if (brkL2 >= 0 && brkL2 < dayBars.length - 2) {
          breakL2Count++;
          if (dayBars.slice(brkL2 + 1).some((b) => b.low <= lv.low1)) breakL2ToL1++;
        }
        perDate[rec.date] = {
          dayHigh: Number(dayHigh.toFixed(2)),
          dayLow: Number(dayLow.toFixed(2)),
          dayClose: Number(dayClose.toFixed(2)),
          hitH2,
          hitH1,
          hitL2,
          hitL1
        };
      }
      const matchedRecs = symRecords.filter((rec) => {
        const dayBars = byDate.get(rec.date);
        return Boolean(dayBars && dayBars.length >= 10);
      });
      const splitIdx = Math.floor(matchedRecs.length * 2 / 3);
      const splitDate = matchedRecs[splitIdx]?.date ?? "2026-12-17";
      const slipPts = symbolId === "NIFTY50" ? 3 : symbolId === "BANKNIFTY" ? 8 : symbolId === "SENSEX" ? 10 : 3;
      const pct = (n, d) => d > 0 ? Number((n / d * 100).toFixed(0)) : 0;
      const formulaOrder = ["snipper_2611", "classic_pivot", "hybrid_2611", "original_2611"];
      const formulaComparison = formulaOrder.map((fid) => {
        let trades = 0;
        let wins = 0;
        let totalR = 0;
        let netR = 0;
        let trainR = 0;
        let holdoutR = 0;
        let trainTrades = 0;
        let holdoutTrades = 0;
        let netPoints = 0;
        let rrSum = 0;
        let bothInner = 0;
        let closeIn = 0;
        for (const rec of matchedRecs) {
          const dayBars = byDate.get(rec.date);
          const lv = deriveSnipperRecord(rec, SNIPPER_FACTOR, fid);
          const dayHigh = Math.max(...dayBars.map((b) => b.high));
          const dayLow = Math.min(...dayBars.map((b) => b.low));
          const dayClose = dayBars[dayBars.length - 1].close;
          if (dayHigh >= lv.high2 && dayLow <= lv.low2) bothInner++;
          if (dayClose >= lv.low1 && dayClose <= lv.high1) closeIn++;
          let trade = null;
          for (let i = 0; i < dayBars.length - 1; i++) {
            const b = dayBars[i];
            if (b.close > lv.high2 && b.close < lv.high1) {
              trade = { dir: 1, entry: b.close, stop: lv.center, target: lv.high1, idx: i };
              break;
            }
            if (b.close < lv.low2 && b.close > lv.low1) {
              trade = { dir: -1, entry: b.close, stop: lv.center, target: lv.low1, idx: i };
              break;
            }
          }
          if (!trade) continue;
          const risk = Math.abs(trade.entry - trade.stop);
          const reward = Math.abs(trade.target - trade.entry);
          if (risk <= 1) continue;
          rrSum += reward / risk;
          let exit = dayClose;
          for (let j = trade.idx + 1; j < dayBars.length; j++) {
            const b = dayBars[j];
            if (trade.dir === 1) {
              if (b.low <= trade.stop) {
                exit = trade.stop;
                break;
              }
              if (b.high >= trade.target) {
                exit = trade.target;
                break;
              }
            } else {
              if (b.high >= trade.stop) {
                exit = trade.stop;
                break;
              }
              if (b.low <= trade.target) {
                exit = trade.target;
                break;
              }
            }
          }
          const pts = trade.dir === 1 ? exit - trade.entry : trade.entry - exit;
          const nPts = pts - slipPts;
          const rMult = pts / risk;
          const nR = nPts / risk;
          trades++;
          if (pts > 0) wins++;
          totalR += rMult;
          netR += nR;
          netPoints += nPts;
          if (rec.date < splitDate) {
            trainR += nR;
            trainTrades++;
          } else {
            holdoutR += nR;
            holdoutTrades++;
          }
        }
        return {
          formula: fid,
          label: SNIPPER_FORMULAS[fid].shortLabel,
          trades,
          winRate: pct(wins, trades),
          avgRR: trades > 0 ? Number((rrSum / trades).toFixed(2)) : 0,
          totalR: Number(totalR.toFixed(1)),
          netR: Number(netR.toFixed(1)),
          trainR: Number(trainR.toFixed(1)),
          holdoutR: Number(holdoutR.toFixed(1)),
          trainTrades,
          holdoutTrades,
          netPoints: Number(netPoints.toFixed(0)),
          bothInnerPct: pct(bothInner, matchedRecs.length),
          closeInsidePct: pct(closeIn, matchedRecs.length)
        };
      });
      const lastClose = bars.length > 0 ? bars[bars.length - 1].close : null;
      res.json({
        symbol: symbolId,
        formula: activeFormula,
        splitDate,
        source,
        matched,
        lastClose,
        stats: {
          touchH2,
          touchH2Pct: pct(touchH2, matched),
          touchH1,
          touchH1Pct: pct(touchH1, matched),
          touchL2,
          touchL2Pct: pct(touchL2, matched),
          touchL1,
          touchL1Pct: pct(touchL1, matched),
          rejectH1,
          rejectL1,
          closeInsideOuter,
          closeInsideOuterPct: pct(closeInsideOuter, matched),
          breakH2Count,
          breakH2ToH1,
          breakH2ToH1Pct: pct(breakH2ToH1, breakH2Count),
          breakL2Count,
          breakL2ToL1,
          breakL2ToL1Pct: pct(breakL2ToL1, breakL2Count)
        },
        formulaComparison,
        perDate
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Unable to compute level stats." });
    }
  });
  app2.put("/api/snipper/records", (req, res) => {
    const records = req.body?.records;
    if (!Array.isArray(records) || records.length > 2e4 || !records.every(isSnipperRecord)) {
      res.status(400).json({ error: "Records must be a valid SNIPPER record array." });
      return;
    }
    const ids = /* @__PURE__ */ new Set();
    for (const record of records) {
      if (ids.has(record.id) || record.id !== `${record.symbol}:${record.date}` || record.high < record.low) {
        res.status(400).json({ error: "SNIPPER record IDs must be unique and match symbol/date; high must be at least low." });
        return;
      }
      ids.add(record.id);
    }
    try {
      writeSnipperDatabase(records);
      snipperRecords = records;
      res.json({ saved: records.length });
    } catch {
      res.status(500).json({ error: "Could not persist SNIPPER records." });
    }
  });
  app2.post("/api/snipper/backfill-december", (_req, res) => {
    const records = snipperRecords.filter((record) => record.date >= "2026-12-01" && record.date <= "2026-12-31");
    res.json({
      imported: records.length,
      skippedExisting: 0,
      skippedMissing: [],
      records: snipperRecords,
      source: "saved-exchange-history"
    });
  });
  app2.post("/api/snipper/restore-all", (_req, res) => {
    const backupPath = path5.join(__dirname, "data", "snipper-records.backup.json");
    let baseline = SNIPPER_SEED;
    if (existsSync5(backupPath)) {
      try {
        const parsed = JSON.parse(readFileSync5(backupPath, "utf8"));
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isSnipperRecord)) {
          baseline = parsed;
        }
      } catch {
        baseline = SNIPPER_SEED;
      }
    }
    const merged = /* @__PURE__ */ new Map();
    for (const r of baseline) merged.set(r.id, r);
    for (const r of SNIPPER_SEED) if (!merged.has(r.id)) merged.set(r.id, r);
    for (const r of snipperRecords) merged.set(r.id, r);
    const restored = Array.from(merged.values()).sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
    const addedCount = Math.max(0, restored.length - snipperRecords.length);
    try {
      writeSnipperDatabase(restored);
      snipperRecords = restored;
      res.json({ restored: addedCount, total: restored.length, records: restored });
    } catch {
      res.status(500).json({ error: "Could not restore SNIPPER records." });
    }
  });
  app2.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "NiftyDesk API", liveTradingEnabled: false, appAuthEnabled: isAppConfigured(), durableStorage: !process.env.VERCEL, backgroundExecution: !process.env.VERCEL });
  });
  app2.get("/api/news/sentiment", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const payload = await fetchMarketNewsSentiment(forceRefresh);
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Unable to fetch market news right now."
      });
    }
  });
  let quotesCache = null;
  app2.get("/api/nifty/quotes", async (_req, res) => {
    if (quotesCache && quotesCache.expiresAt > Date.now()) {
      res.json(quotesCache.payload);
      return;
    }
    const tickerDefs = [
      { id: "NIFTY50", label: "NIFTY", yahoo: "^NSEI", upstox: "NSE_INDEX|Nifty 50", fallback: 25280.4, switchable: true },
      { id: "SENSEX", label: "SENSEX", yahoo: "^BSESN", upstox: "BSE_INDEX|SENSEX", fallback: 82179.2, switchable: true },
      { id: "BANKNIFTY", label: "BANKNIFTY", yahoo: "^NSEBANK", upstox: "NSE_INDEX|Nifty Bank", fallback: 62977.1, switchable: true },
      { id: "INDIAVIX", label: "INDIA VIX", yahoo: "^INDIAVIX", upstox: "NSE_INDEX|India VIX", fallback: 12.66, switchable: true },
      { id: "CRUDEOIL", label: "CRUDE OIL", yahoo: "CL=F", upstox: "", fallback: 80.93, switchable: true },
      { id: "GOLD", label: "GOLD", yahoo: "GC=F", upstox: "", fallback: 3646.7, switchable: true },
      { id: "USDINR", label: "USD/INR", yahoo: "INR=X", upstox: "", fallback: 92.93, switchable: true }
    ];
    const upstoxMap = /* @__PURE__ */ new Map();
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (accessToken2) {
      const upKeys = tickerDefs.filter((t) => t.upstox).map((t) => t.upstox);
      const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(upKeys.join(","))}`;
      const json = await fetchUpstoxJson2(url, accessToken2, 5e3);
      if (json?.status === "success" && json.data) {
        const entries = Object.values(json.data);
        for (const item of tickerDefs) {
          if (!item.upstox) continue;
          const hit = entries.find((e) => e.instrument_token === item.upstox);
          if (hit && typeof hit.last_price === "number" && hit.last_price > 0) {
            const price = hit.last_price;
            const prevClose = hit.ohlc?.close ?? price;
            const change = typeof hit.net_change === "number" ? hit.net_change : price - prevClose;
            const denom = price - change;
            const changePct = denom > 0 ? change / denom * 100 : 0;
            upstoxMap.set(item.id, {
              price: Number(price.toFixed(2)),
              change: Number(change.toFixed(2)),
              changePct: Number(changePct.toFixed(2))
            });
          }
        }
      }
    }
    const results = await Promise.all(
      tickerDefs.map(async (item) => {
        const up = upstoxMap.get(item.id);
        if (up) {
          return {
            id: item.id,
            label: item.label,
            ...up,
            switchable: item.switchable,
            live: true
          };
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5e3);
        try {
          const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
            item.yahoo
          )}?interval=1d&range=5d`;
          const resp = await fetch(url, {
            signal: controller.signal,
            headers: {
              "User-Agent": "Mozilla/5.0 (compatible; NiftyDesk/1.0)",
              Accept: "application/json"
            }
          });
          if (!resp.ok) throw new Error("upstream");
          const json = await resp.json();
          const meta = json.chart?.result?.[0]?.meta;
          const closes = (json.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []).filter(
            (v) => typeof v === "number" && Number.isFinite(v)
          );
          const price = meta?.regularMarketPrice ?? closes[closes.length - 1];
          if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
            throw new Error("Yahoo returned no market price.");
          }
          const prev = closes.length >= 2 ? closes[closes.length - 2] : meta?.previousClose ?? meta?.chartPreviousClose ?? price;
          const change = price - prev;
          const changePct = prev > 0 ? change / prev * 100 : 0;
          return {
            id: item.id,
            label: item.label,
            price: Number(price.toFixed(2)),
            change: Number(change.toFixed(2)),
            changePct: Number(changePct.toFixed(2)),
            switchable: item.switchable,
            live: true
          };
        } catch {
          return {
            id: item.id,
            label: item.label,
            price: item.fallback,
            change: 0,
            changePct: 0,
            switchable: item.switchable,
            live: false
          };
        } finally {
          clearTimeout(timeout);
        }
      })
    );
    const payload = {
      quotes: results,
      source: "yahoo_live",
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    quotesCache = { expiresAt: Date.now() + 15 * 1e3, payload };
    res.json(payload);
  });
  app2.get("/api/nifty/history", async (req, res) => {
    const rawSymbol = String(req.query.symbol ?? "NIFTY50").toUpperCase();
    const rawInterval = String(req.query.interval ?? "15m");
    const rawRange = String(req.query.range ?? "1mo");
    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: "Invalid symbol parameter." });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: "Invalid interval parameter." });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_RANGES, rawRange)) {
      res.status(400).json({ error: "Invalid range parameter." });
      return;
    }
    const effectiveRange = sanitizeRangeForInterval(rawInterval, rawRange);
    const cacheKey = `${rawSymbol}:${rawInterval}:${effectiveRange}`;
    const cached = historyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    const cfg = SYMBOLS[rawSymbol];
    const marketLabel = cfg.id === "CRUDEOIL" ? "NYMEX WTI crude oil" : cfg.id === "GOLD" ? "COMEX gold" : cfg.id === "USDINR" ? "USD/INR FX" : cfg.id === "SENSEX" ? "BSE SENSEX" : cfg.displayName;
    const exchangeLabel = cfg.id === "CRUDEOIL" ? "NYMEX" : cfg.id === "GOLD" ? "COMEX" : cfg.id === "USDINR" ? "FX" : cfg.id === "SENSEX" ? "BSE" : "NSE";
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    const scale = cfg.id === "BANKNIFTY" ? 1400 : 2e3;
    let payload = null;
    if (accessToken2 && cfg.upstoxInstrumentKey) {
      const upstoxResult = await fetchUpstoxSeries(
        cfg.upstoxInstrumentKey,
        rawInterval,
        effectiveRange,
        accessToken2,
        scale
      );
      if (upstoxResult && upstoxResult.candles.length >= 20) {
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: exchangeLabel,
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: "upstox_live",
          sourceNote: upstoxResult.volumeEstimated ? `Live Upstox v2 ${marketLabel} candles (historical + intraday) with proxy volume.` : `Live Upstox v2 ${marketLabel} candles (historical + intraday).`,
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: (/* @__PURE__ */ new Date()).toISOString(),
          candles: upstoxResult.candles,
          volumeEstimated: upstoxResult.volumeEstimated
        };
      }
    }
    if (!payload) {
      const yahooResult = await fetchYahooHistory(cfg, rawInterval, effectiveRange);
      if (yahooResult && yahooResult.candles.length >= 20) {
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: exchangeLabel,
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: "yahoo_live",
          sourceNote: yahooResult.volumeEstimated ? `Live ${marketLabel} OHLC via Yahoo Finance with range-weighted proxy volume.` : `Live ${marketLabel} historical OHLCV via Yahoo Finance.`,
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: (/* @__PURE__ */ new Date()).toISOString(),
          candles: yahooResult.candles,
          volumeEstimated: yahooResult.volumeEstimated
        };
      } else {
        const archiveCandles = generateCalibratedArchive(cfg, rawInterval, effectiveRange);
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: exchangeLabel,
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: "calibrated_archive",
          sourceNote: `SIMULATED synthetic candles \u2014 not ${marketLabel} historical or live market data (upstream feed unreachable). Upload a valid history CSV or refresh Upstox token.`,
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: (/* @__PURE__ */ new Date()).toISOString(),
          candles: archiveCandles,
          volumeEstimated: true
        };
      }
    }
    historyCache.set(cacheKey, {
      expiresAt: Date.now() + (payload.source === "upstox_live" ? 20 * 1e3 : 30 * 1e3),
      payload
    });
    res.json(payload);
  });
  app2.get("/api/nifty/long-history", async (req, res) => {
    const symbol = String(req.query.symbol ?? "NIFTY50").toUpperCase();
    if (!["NIFTY50", "BANKNIFTY", "SENSEX"].includes(symbol)) {
      res.status(400).json({ error: "Long-term archive supports NIFTY50, BANKNIFTY, and SENSEX." });
      return;
    }
    const cacheKey = `long-history:${symbol}`;
    const cached = historyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    const cfg = SYMBOLS[symbol];
    const result = await fetchYahooHistory(cfg, "1d", "max", 6e3, 2e4);
    if (!result || result.candles.length < 200) {
      res.status(503).json({ error: "Provider did not return enough real daily candles for long-term context. Try again later." });
      return;
    }
    const payload = {
      symbol,
      displayName: cfg.displayName,
      interval: "1d",
      range: "max",
      source: "yahoo_live",
      sourceNote: "Actual Yahoo Finance daily index OHLC. Index volume is unavailable and is not used for this research view. This is spot-index context, not historical option-premium data.",
      lastUpdated: (/* @__PURE__ */ new Date()).toISOString(),
      candles: result.candles.map((candle) => ({ ...candle, volume: 0, volumeEstimated: false }))
    };
    historyCache.set(cacheKey, { expiresAt: Date.now() + 6 * 60 * 60 * 1e3, payload });
    res.json(payload);
  });
  app2.get("/api/upstox/status", (req, res) => {
    const hasApiKey = Boolean(process.env.UPSTOX_API_KEY?.trim());
    const hasApiSecret = Boolean(process.env.UPSTOX_API_SECRET?.trim());
    const hasRedirectUri = Boolean(process.env.UPSTOX_REDIRECT_URI?.trim());
    const hasAccessToken = Boolean(process.env.UPSTOX_ACCESS_TOKEN?.trim());
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUriHint = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;
    const configured = hasAccessToken || hasApiKey && hasApiSecret;
    res.json({
      configured,
      hasApiKey,
      hasApiSecret,
      hasRedirectUri,
      hasAccessToken,
      redirectUriHint,
      instrumentKeys: {
        NIFTY50: SYMBOLS.NIFTY50.upstoxInstrumentKey,
        SENSEX: SYMBOLS.SENSEX.upstoxInstrumentKey,
        BANKNIFTY: SYMBOLS.BANKNIFTY.upstoxInstrumentKey,
        INDIAVIX: SYMBOLS.INDIAVIX.upstoxInstrumentKey,
        CRUDEOIL: SYMBOLS.CRUDEOIL.upstoxInstrumentKey,
        GOLD: SYMBOLS.GOLD.upstoxInstrumentKey,
        USDINR: SYMBOLS.USDINR.upstoxInstrumentKey
      },
      endpoints: [
        {
          method: "GET",
          path: "/api/nifty/history",
          description: "Live NSE index OHLCV (Upstox v2 first, Yahoo Finance fallback)",
          ready: true
        },
        {
          method: "GET",
          path: "/api/upstox/options",
          description: "Live Upstox v2 option chain with normalized strikes, Greeks, and OI",
          ready: hasAccessToken
        },
        {
          method: "GET",
          path: "/api/upstox/contract-candles",
          description: "Exact NSE option contract candles (historical + intraday) from Upstox v2",
          ready: hasAccessToken
        }
      ]
    });
  });
  let verifyCache = null;
  app2.get("/api/upstox/verify", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const force = req.query.force === "1";
    if (!force && verifyCache && verifyCache.expiresAt > Date.now()) {
      res.json(verifyCache.payload);
      return;
    }
    const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    const hasApiKey = Boolean(process.env.UPSTOX_API_KEY?.trim());
    const hasApiSecret = Boolean(process.env.UPSTOX_API_SECRET?.trim());
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUriHint = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;
    if (!token) {
      const payload = {
        state: "disconnected",
        connected: false,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        redirectUriHint,
        message: "No active Upstox session. Click Connect Upstox to sign in."
      };
      verifyCache = { expiresAt: Date.now() + 1e4, payload };
      res.json(payload);
      return;
    }
    try {
      const profileResp = await fetch("https://api.upstox.com/v2/user/profile", {
        signal: AbortSignal.timeout(5e3),
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` }
      });
      if (profileResp.status === 401) {
        const payload2 = {
          state: "expired",
          connected: false,
          hasApiKey,
          hasApiSecret,
          canConnect: hasApiKey && hasApiSecret,
          redirectUriHint,
          message: "Daily session expired. Upstox tokens reset at 3:30 AM IST \u2014 reconnect to resume live data and orders."
        };
        verifyCache = { expiresAt: Date.now() + 15e3, payload: payload2 };
        res.json(payload2);
        return;
      }
      if (!profileResp.ok) {
        const payload2 = {
          state: "error",
          connected: false,
          hasApiKey,
          hasApiSecret,
          canConnect: hasApiKey && hasApiSecret,
          redirectUriHint,
          message: `Upstox returned HTTP ${profileResp.status}. Try again in a moment.`
        };
        verifyCache = { expiresAt: Date.now() + 1e4, payload: payload2 };
        res.json(payload2);
        return;
      }
      const profileJson = await profileResp.json();
      const user = profileJson.data;
      const [ipJson, fundsJson] = await Promise.all([
        fetchUpstoxJson2("https://api.upstox.com/v2/user/ip", token, 4500),
        fetchUpstoxJson2("https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC", token, 4500)
      ]);
      const payload = {
        state: "connected",
        connected: true,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        accountMask: user?.user_id ? `\u2022\u2022\u2022${user.user_id.slice(-3)}` : "",
        userName: user?.user_name ?? "",
        hasStaticIp: Boolean(ipJson?.data?.primary_ip),
        derivativesEnabled: Boolean(user?.exchanges?.includes("NFO") && user?.products?.includes("I")),
        availableMargin: typeof fundsJson?.data?.equity?.available_margin === "number" ? Number(fundsJson.data.equity.available_margin.toFixed(2)) : null,
        redirectUriHint,
        checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
        message: "Upstox connected and ready for live quotes and orders."
      };
      verifyCache = { expiresAt: Date.now() + 2e4, payload };
      res.json(payload);
    } catch {
      const payload = {
        state: "error",
        connected: false,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        redirectUriHint,
        message: "Could not reach Upstox API. Check network and retry."
      };
      verifyCache = { expiresAt: Date.now() + 1e4, payload };
      res.json(payload);
    }
  });
  app2.get("/api/upstox/options", async (req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.json({ connected: false, source: "modelled_from_spot", error: "Upstox access token is not configured." });
      return;
    }
    const rawSymbol = String(req.query.symbol ?? "NIFTY50").toUpperCase();
    const requestedExpiry = String(req.query.expiry ?? "auto").trim();
    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: "Invalid symbol parameter." });
      return;
    }
    const cfg = SYMBOLS[rawSymbol];
    const meta = await resolveContractMeta(cfg, accessToken2);
    const expiryDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedExpiry) && requestedExpiry !== "auto" ? requestedExpiry : meta?.nearestExpiry ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      res.json({ connected: false, source: "modelled_from_spot", error: meta?.error ?? "No active expiry found." });
      return;
    }
    const cacheKey = `${rawSymbol}:${expiryDate}`;
    const cached = optionChainCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    const params = new URLSearchParams({
      instrument_key: cfg.upstoxInstrumentKey,
      expiry_date: expiryDate
    });
    const url = `https://api.upstox.com/v2/option/chain?${params.toString()}`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8e3);
      let resp;
      try {
        resp = await fetch(url, {
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${accessToken2}`
          }
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!resp.ok) {
        const responseText = await resp.text();
        let upstreamMessage = "";
        try {
          const body = JSON.parse(responseText);
          upstreamMessage = body.errors?.[0]?.message ?? body.errors?.[0]?.error ?? body.message ?? body.error ?? "";
        } catch {
          upstreamMessage = responseText.slice(0, 240);
        }
        const reason = upstreamMessage ? ` ${upstreamMessage}` : "";
        res.status(resp.status).json({
          connected: false,
          source: "modelled_from_spot",
          error: `Upstox option chain returned HTTP ${resp.status}.${reason}`
        });
        return;
      }
      const raw = await resp.json();
      if (raw.status !== "success") {
        const reason = raw.errors?.[0]?.message ?? raw.errors?.[0]?.error ?? raw.message;
        res.status(502).json({
          connected: false,
          source: "modelled_from_spot",
          error: reason ? `Upstox option chain failed: ${reason}` : "Upstox returned an unsuccessful option-chain response."
        });
        return;
      }
      const rawRows = raw.data ?? [];
      if (rawRows.length === 0) {
        res.json({ connected: false, source: "modelled_from_spot", error: `Upstox returned no strikes for expiry ${expiryDate}.` });
        return;
      }
      const spotPrice = Number((rawRows[0]?.underlying_spot_price ?? cfg.basePrice).toFixed(2));
      const sorted = [...rawRows].sort((a, b) => a.strike_price - b.strike_price);
      let nearestIdx = 0;
      let minDiff = Infinity;
      for (let i = 0; i < sorted.length; i++) {
        const diff = Math.abs(sorted[i].strike_price - spotPrice);
        if (diff < minDiff) {
          minDiff = diff;
          nearestIdx = i;
        }
      }
      const atmStrike = sorted[nearestIdx].strike_price;
      const start = Math.max(0, nearestIdx - 10);
      const end = Math.min(sorted.length, nearestIdx + 11);
      const windowRows = sorted.slice(start, end);
      let totalCallOi = 0;
      let totalPutOi = 0;
      let supportStrike = atmStrike;
      let resistanceStrike = atmStrike;
      let maxPutOi = -1;
      let maxCallOi = -1;
      const mapLeg = (leg, intrinsic) => {
        const md = leg?.market_data;
        const gk = leg?.option_greeks;
        const ltp = Number((md?.ltp ?? 0).toFixed(2));
        const closePrice = md?.close_price ?? ltp;
        const changePct = closePrice > 0 ? Number(((ltp - closePrice) / closePrice * 100).toFixed(2)) : 0;
        const oi = Math.round(md?.oi ?? 0);
        const prevOi = Math.round(md?.prev_oi ?? oi);
        return {
          instrumentKey: leg?.instrument_key,
          ltp,
          closePrice: Number(closePrice.toFixed(2)),
          bid: typeof md?.bid_price === "number" ? Number(md.bid_price.toFixed(2)) : void 0,
          ask: typeof md?.ask_price === "number" ? Number(md.ask_price.toFixed(2)) : void 0,
          changePct,
          iv: Number((gk?.iv ?? 0).toFixed(2)),
          delta: Number((gk?.delta ?? 0).toFixed(3)),
          gamma: Number((gk?.gamma ?? 0).toFixed(5)),
          theta: Number((gk?.theta ?? 0).toFixed(2)),
          oi,
          prevOi,
          chgOi: oi - prevOi,
          volume: Math.round(md?.volume ?? 0),
          intrinsic: Number(intrinsic.toFixed(2)),
          timeValue: Number(Math.max(0, ltp - intrinsic).toFixed(2))
        };
      };
      const rows = windowRows.map((item) => {
        const ce = mapLeg(item.call_options, Math.max(0, spotPrice - item.strike_price));
        const pe = mapLeg(item.put_options, Math.max(0, item.strike_price - spotPrice));
        totalCallOi += ce.oi;
        totalPutOi += pe.oi;
        if (ce.oi > maxCallOi) {
          maxCallOi = ce.oi;
          resistanceStrike = item.strike_price;
        }
        if (pe.oi > maxPutOi) {
          maxPutOi = pe.oi;
          supportStrike = item.strike_price;
        }
        return {
          strike: item.strike_price,
          isAtm: item.strike_price === atmStrike,
          ce,
          pe
        };
      });
      const atmRow = rows.find((r) => r.isAtm);
      if (!atmRow || atmRow.ce.ltp <= 0 || atmRow.pe.ltp <= 0) {
        res.json({
          connected: false,
          source: "modelled_from_spot",
          error: `Upstox returned the ${expiryDate} chain, but ATM CE/PE prices are missing or zero.`
        });
        return;
      }
      let maxPain = atmStrike;
      let minPainVal = Infinity;
      for (const candidate of rows) {
        let pain = 0;
        for (const r of rows) {
          if (candidate.strike > r.strike) pain += (candidate.strike - r.strike) * r.ce.oi;
          if (candidate.strike < r.strike) pain += (r.strike - candidate.strike) * r.pe.oi;
        }
        if (pain < minPainVal) {
          minPainVal = pain;
          maxPain = candidate.strike;
        }
      }
      const atmIv = Number((((atmRow?.ce.iv ?? 0) + (atmRow?.pe.iv ?? 0)) / 2).toFixed(2));
      const daysToExpiry = Math.max(
        1,
        Math.round(((/* @__PURE__ */ new Date(`${expiryDate}T10:00:00Z`)).getTime() - Date.now()) / 864e5)
      );
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const expObj = /* @__PURE__ */ new Date(`${expiryDate}T00:00:00Z`);
      const expiryLabel = `${String(expObj.getUTCDate()).padStart(2, "0")} ${months[expObj.getUTCMonth()]}`;
      const payload = {
        connected: true,
        source: "upstox_live",
        chain: {
          symbol: cfg.id,
          spotPrice,
          expiryDate,
          expiryLabel,
          daysToExpiry,
          atmStrike,
          strikeStep: meta?.strikeStep ?? (cfg.id === "BANKNIFTY" || cfg.id === "SENSEX" ? 100 : 50),
          lotSize: meta?.lotSize ?? cfg.lotSize,
          pcr: totalCallOi > 0 ? Number((totalPutOi / totalCallOi).toFixed(2)) : 1,
          maxPain,
          supportStrike,
          resistanceStrike,
          totalCallOi,
          totalPutOi,
          atmIv,
          source: "upstox_live",
          rows
        },
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      optionChainCache.set(cacheKey, { expiresAt: Date.now() + 4 * 1e3, payload });
      res.json(payload);
    } catch {
      res.status(502).json({ connected: false, source: "modelled_from_spot", error: "Failed to reach Upstox option chain API." });
    }
  });
  app2.get("/api/upstox/contract-candles", async (req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.status(401).json({ error: "UPSTOX_ACCESS_TOKEN is not configured." });
      return;
    }
    const instrumentKey = String(req.query.instrumentKey ?? "").trim();
    const rawInterval = String(req.query.interval ?? "5m");
    const rawRange = String(req.query.range ?? "5d");
    const archiveSymbol = String(req.query.symbol ?? "").toUpperCase();
    const archiveExpiry = String(req.query.expiry ?? "");
    const archiveStrike = Number(req.query.strike);
    const archiveOptionType = String(req.query.optionType ?? "").toUpperCase();
    const archiveAuthorized = isAppConfigured() && isAppAuthenticated(req);
    if (!INSTRUMENT_KEY_REGEX.test(instrumentKey)) {
      res.status(400).json({ error: "Invalid instrumentKey format." });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: "Invalid interval parameter." });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_RANGES, rawRange)) {
      res.status(400).json({ error: "Invalid range parameter." });
      return;
    }
    const cacheKey = `${instrumentKey}:${rawInterval}:${rawRange}`;
    const cached = contractCandleCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      const expiryDate2 = /* @__PURE__ */ new Date(`${archiveExpiry}T00:00:00Z`);
      const validExpiry2 = /^\d{4}-\d{2}-\d{2}$/.test(archiveExpiry) && Number.isFinite(expiryDate2.getTime()) && expiryDate2.toISOString().slice(0, 10) === archiveExpiry;
      const cachedCandles = cached.payload.candles;
      if (archiveAuthorized && cachedCandles && ["NIFTY50", "BANKNIFTY", "SENSEX"].includes(archiveSymbol) && validExpiry2 && Number.isFinite(archiveStrike) && archiveStrike > 0 && ["CE", "PE"].includes(archiveOptionType)) {
        try {
          persistUpstoxMarketCandles(`OPTION_${archiveSymbol}_${archiveExpiry}_${archiveStrike}_${archiveOptionType}_${rawInterval}`, { instrumentKey, symbol: archiveSymbol, expiry: archiveExpiry, strike: archiveStrike, optionType: archiveOptionType, interval: rawInterval }, cachedCandles);
        } catch {
        }
      }
      res.json(cached.payload);
      return;
    }
    const result = await fetchUpstoxSeries(instrumentKey, rawInterval, rawRange, accessToken2, 500);
    if (!result || result.candles.length === 0) {
      res.status(404).json({ error: "No Upstox candles available for this contract." });
      return;
    }
    let archive = "not_written";
    const expiryDate = /* @__PURE__ */ new Date(`${archiveExpiry}T00:00:00Z`);
    const validExpiry = /^\d{4}-\d{2}-\d{2}$/.test(archiveExpiry) && Number.isFinite(expiryDate.getTime()) && expiryDate.toISOString().slice(0, 10) === archiveExpiry;
    if (archiveAuthorized && ["NIFTY50", "BANKNIFTY", "SENSEX"].includes(archiveSymbol) && validExpiry && Number.isFinite(archiveStrike) && archiveStrike > 0 && ["CE", "PE"].includes(archiveOptionType)) {
      try {
        archive = persistUpstoxMarketCandles(`OPTION_${archiveSymbol}_${archiveExpiry}_${archiveStrike}_${archiveOptionType}_${rawInterval}`, { instrumentKey, symbol: archiveSymbol, expiry: archiveExpiry, strike: archiveStrike, optionType: archiveOptionType, interval: rawInterval }, result.candles);
      } catch {
        archive = "not_written";
      }
    }
    const payload = {
      instrumentKey,
      interval: rawInterval,
      range: rawRange,
      source: "upstox_live",
      archive,
      volumeEstimated: result.volumeEstimated,
      candles: result.candles,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    contractCandleCache.set(cacheKey, { expiresAt: Date.now() + 8 * 1e3, payload });
    res.json(payload);
  });
  app2.get("/api/history/archive", (req, res) => {
    if (!isAppConfigured() || !isAppAuthenticated(req)) {
      res.status(401).json({ error: "Sign in to inspect the private local market archive." });
      return;
    }
    if (process.env.VERCEL) {
      res.status(409).json({ error: "The Vercel filesystem is ephemeral; collect on the authenticated local server." });
      return;
    }
    let files = [];
    try {
      files = readdirSync2(marketArchiveDir).filter((file) => /^[A-Z0-9_-]{1,80}\.json$/.test(file));
    } catch {
      files = [];
    }
    const records = files.flatMap((file) => {
      try {
        const parsed = JSON.parse(readFileSync5(path5.join(marketArchiveDir, file), "utf8"));
        const candles = Array.isArray(parsed.candles) ? parsed.candles : [];
        return [{ file, symbol: parsed.symbol ?? null, expiry: parsed.expiry ?? null, strike: parsed.strike ?? null, optionType: parsed.optionType ?? null, instrumentKey: parsed.instrumentKey ?? null, interval: parsed.interval ?? null, archivedAt: parsed.archivedAt ?? null, candleCount: candles.length, firstTime: candles[0]?.time ?? null, lastTime: candles.at(-1)?.time ?? null }];
      } catch {
        return [];
      }
    });
    res.json({ storage: "local-private-json", restartRecovery: true, records });
  });
  app2.get("/api/history/archive/export", (req, res) => {
    if (!isAppConfigured() || !isAppAuthenticated(req)) {
      res.status(401).json({ error: "Sign in to export the private local market archive." });
      return;
    }
    if (process.env.VERCEL) {
      res.status(409).json({ error: "The Vercel filesystem is ephemeral; export from the authenticated local server." });
      return;
    }
    let files = [];
    try {
      files = readdirSync2(marketArchiveDir).filter((file) => /^[A-Z0-9_-]{1,80}\.json$/.test(file));
    } catch {
      files = [];
    }
    const archive = {};
    for (const file of files) {
      try {
        archive[file.replace(/\.json$/, "")] = JSON.parse(readFileSync5(path5.join(marketArchiveDir, file), "utf8"));
      } catch {
      }
    }
    res.setHeader("Content-Disposition", 'attachment; filename="niftydesk-market-archive.json"');
    res.json({ exportedAt: (/* @__PURE__ */ new Date()).toISOString(), source: "private local Upstox archive", records: archive });
  });
  app2.get("/api/upstox/funds", async (_req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.json({ connected: false, availableMargin: 0, usedMargin: 0 });
      return;
    }
    const json = await fetchUpstoxJson2(
      "https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC",
      accessToken2,
      5e3
    );
    if (json?.status === "success") {
      res.json({
        connected: true,
        availableMargin: Number((json.data?.equity?.available_margin ?? 0).toFixed(2)),
        usedMargin: Number((json.data?.equity?.used_margin ?? 0).toFixed(2))
      });
      return;
    }
    res.status(502).json({ connected: false, availableMargin: 0, usedMargin: 0, error: "Unable to fetch Upstox funds." });
  });
  app2.get("/api/upstox/positions", async (_req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.json({ connected: false, positions: [] });
      return;
    }
    const json = await fetchUpstoxJson2(
      "https://api.upstox.com/v2/portfolio/short-term-positions",
      accessToken2,
      5e3
    );
    if (json?.status === "success") {
      const positions = (json.data ?? []).map((p) => ({
        instrumentToken: p.instrument_token ?? "",
        tradingSymbol: p.trading_symbol ?? "",
        quantity: Number(p.quantity ?? 0),
        averagePrice: Number((p.average_price ?? 0).toFixed(2)),
        lastPrice: Number((p.last_price ?? 0).toFixed(2)),
        pnl: Number((p.pnl ?? 0).toFixed(2)),
        product: p.product ?? "I"
      }));
      res.json({ connected: true, positions });
      return;
    }
    res.status(502).json({ connected: false, positions: [], error: "Unable to fetch Upstox positions." });
  });
  app2.get("/api/upstox/orders", async (_req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.json({ connected: false, orders: [] });
      return;
    }
    const json = await fetchUpstoxJson2(
      "https://api.upstox.com/v2/order/retrieve-all",
      accessToken2,
      5e3
    );
    if (json?.status === "success") {
      const orders = (json.data ?? []).map((o) => ({
        orderId: o.order_id ?? "",
        tradingSymbol: o.trading_symbol ?? "",
        transactionType: o.transaction_type ?? "",
        quantity: Number(o.quantity ?? 0),
        orderType: o.order_type ?? "",
        price: Number((o.price ?? 0).toFixed(2)),
        status: o.status ?? "",
        product: o.product ?? "I",
        orderTimestamp: o.order_timestamp ?? ""
      }));
      res.json({ connected: true, orders });
      return;
    }
    res.status(502).json({ connected: false, orders: [], error: "Unable to fetch Upstox orders." });
  });
  app2.get("/api/upstox/portfolio-stream/authorize", async (_req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.status(401).json({ connected: false, error: "Connect Upstox before opening live order updates." });
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6e3);
    try {
      const response = await fetch("https://api.upstox.com/v2/feed/portfolio-stream-feed/authorize?update_types=order", {
        signal: controller.signal,
        headers: { Accept: "application/json", Authorization: `Bearer ${accessToken2}` }
      });
      if (!response.ok) {
        res.status(response.status).json({ connected: false, error: `Upstox stream authorization returned HTTP ${response.status}.` });
        return;
      }
      const payload = await response.json();
      const url = payload.data?.authorized_redirect_uri ?? payload.data?.authorizedRedirectUri;
      if (payload.status !== "success" || !url || !url.startsWith("wss://")) {
        res.status(502).json({ connected: false, error: "Upstox did not provide a valid portfolio stream URL." });
        return;
      }
      res.set("Cache-Control", "no-store");
      res.json({ connected: true, url });
    } catch {
      res.status(502).json({ connected: false, error: "Could not authorize the Upstox portfolio stream." });
    } finally {
      clearTimeout(timeout);
    }
  });
  app2.get("/api/upstox/market-data-feed/authorize", async (_req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.status(401).json({ connected: false, error: "Connect Upstox to receive tick-by-tick market data." });
      return;
    }
    try {
      const response = await fetch("https://api.upstox.com/v3/feed/market-data-feed/authorize", {
        signal: AbortSignal.timeout(6e3),
        headers: { Accept: "application/json", Authorization: `Bearer ${accessToken2}` }
      });
      if (!response.ok) {
        res.status(response.status).json({ connected: false, error: `Upstox market feed authorization returned HTTP ${response.status}.` });
        return;
      }
      const payload = await response.json();
      const url = payload.data?.authorized_redirect_uri ?? payload.data?.authorizedRedirectUri;
      if (payload.status !== "success" || !url || !url.startsWith("wss://")) {
        res.status(502).json({ connected: false, error: "Upstox did not provide a valid market feed URL." });
        return;
      }
      res.set("Cache-Control", "no-store");
      res.json({ connected: true, url });
    } catch {
      res.status(502).json({ connected: false, error: "Could not authorize the Upstox market feed." });
    }
  });
  app2.post("/api/upstox/order", async (req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.status(401).json({ error: "UPSTOX_ACCESS_TOKEN is not configured on the server." });
      return;
    }
    const body = req.body ?? {};
    if (body.confirmed !== true) {
      res.status(400).json({ error: "Order must be explicitly confirmed before execution." });
      return;
    }
    const instrumentToken = String(body.instrumentToken ?? "").trim();
    const transactionType = String(body.transactionType ?? "").toUpperCase();
    const orderType = String(body.orderType ?? "MARKET").toUpperCase();
    const product = String(body.product ?? "I").toUpperCase();
    const quantity = Number(body.quantity);
    const price = orderType === "LIMIT" ? Number(body.price) : 0;
    const triggerPrice = Number(body.triggerPrice ?? 0);
    if (!INSTRUMENT_KEY_REGEX.test(instrumentToken)) {
      res.status(400).json({ error: "Invalid option contract instrument key." });
      return;
    }
    if (transactionType !== "BUY" && transactionType !== "SELL") {
      res.status(400).json({ error: "transactionType must be BUY or SELL." });
      return;
    }
    if (orderType !== "MARKET" && orderType !== "LIMIT") {
      res.status(400).json({ error: "orderType must be MARKET or LIMIT." });
      return;
    }
    if (product !== "I" && product !== "D") {
      res.status(400).json({ error: "product must be I (Intraday) or D (Delivery)." });
      return;
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 1e4) {
      res.status(400).json({ error: "Quantity must be a valid positive integer." });
      return;
    }
    if (orderType === "LIMIT" && (!Number.isFinite(price) || price <= 0)) {
      res.status(400).json({ error: "Limit orders require a valid positive price." });
      return;
    }
    const payload = {
      quantity,
      product,
      validity: "DAY",
      price: orderType === "LIMIT" ? Number(price.toFixed(2)) : 0,
      tag: "niftydesk_terminal",
      instrument_token: instrumentToken,
      order_type: orderType,
      transaction_type: transactionType,
      disclosed_quantity: 0,
      trigger_price: Number.isFinite(triggerPrice) && triggerPrice > 0 ? Number(triggerPrice.toFixed(2)) : 0,
      is_amo: false
    };
    try {
      assertLiveTradingDisabled();
      const resp = await fetch("https://api.upstox.com/v2/order/place", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken2}`
        },
        body: JSON.stringify(payload)
      });
      const data = await resp.json();
      if (!resp.ok || data.status !== "success") {
        const msg = data.errors?.[0]?.message ?? `Upstox rejected order (${resp.status}).`;
        res.status(resp.ok ? 400 : resp.status).json({ ok: false, error: msg });
        return;
      }
      res.json({
        ok: true,
        orderId: data.data?.order_id ?? "",
        message: `${transactionType} order submitted to Upstox.`
      });
    } catch {
      res.status(502).json({ ok: false, error: "Failed to reach Upstox order execution API." });
    }
  });
  const loginStates = /* @__PURE__ */ new Map();
  function loginState() {
    for (const [state2, expires] of loginStates) if (expires <= Date.now()) loginStates.delete(state2);
    const state = randomUUID4();
    loginStates.set(state, Date.now() + 10 * 6e4);
    return state;
  }
  app2.get("/api/upstox/connect", (req, res) => {
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const apiSecret = process.env.UPSTOX_API_SECRET?.trim();
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;
    if (!apiKey || !apiSecret) {
      res.status(400).send("Configure UPSTOX_API_KEY and UPSTOX_API_SECRET in the server environment before connecting.");
      return;
    }
    const params = new URLSearchParams({
      response_type: "code",
      state: loginState(),
      client_id: apiKey,
      redirect_uri: redirectUri
    });
    res.redirect(`https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`);
  });
  app2.post("/api/upstox/auth-url", (req, res) => {
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const apiSecret = process.env.UPSTOX_API_SECRET?.trim();
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;
    if (!apiKey || !apiSecret) {
      res.status(400).json({
        error: "Configure UPSTOX_API_KEY and UPSTOX_API_SECRET in the server environment before connecting."
      });
      return;
    }
    const params = new URLSearchParams({
      response_type: "code",
      state: loginState(),
      client_id: apiKey,
      redirect_uri: redirectUri
    });
    res.json({
      authUrl: `https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`
    });
  });
  app2.get("/api/upstox/callback", async (req, res) => {
    const failRedirect = (reason) => {
      res.redirect(`/?upstox=error&reason=${encodeURIComponent(reason)}#automation`);
    };
    const state = String(req.query.state ?? "");
    const expires = loginStates.get(state);
    loginStates.delete(state);
    if (!expires || expires <= Date.now()) {
      failRedirect("Login link expired. Click Reconnect Upstox to try again.");
      return;
    }
    const code = String(req.query.code ?? "").trim();
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const apiSecret = process.env.UPSTOX_API_SECRET?.trim();
    const baseAppUrl = getBaseAppUrl(req);
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;
    if (!code) {
      failRedirect("Upstox did not return an authorization code. Confirm the Redirect URI matches exactly.");
      return;
    }
    if (!apiKey || !apiSecret) {
      failRedirect("Server is missing UPSTOX_API_KEY or UPSTOX_API_SECRET.");
      return;
    }
    try {
      const body = new URLSearchParams({
        code,
        client_id: apiKey,
        client_secret: apiSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code"
      });
      const tokenResp = await fetch("https://api.upstox.com/v2/login/authorization/token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: body.toString()
      });
      const tokenJson = await tokenResp.json();
      if (!tokenResp.ok || !tokenJson.access_token) {
        const msg = tokenJson.errors?.[0]?.message ?? tokenJson.message ?? `Upstox token exchange failed (HTTP ${tokenResp.status}). Verify Redirect URI in Upstox Developer Portal.`;
        failRedirect(msg);
        return;
      }
      try {
        persistUpstoxAccessToken(tokenJson.access_token);
      } catch {
      }
      process.env.UPSTOX_ACCESS_TOKEN = tokenJson.access_token;
      setUpstoxTokenCookie(res, req, tokenJson.access_token);
      historyCache.clear();
      optionChainCache.clear();
      contractCandleCache.clear();
      contractMetaCache.clear();
      verifyCache = null;
      res.redirect("/?upstox=connected#automation");
    } catch (err) {
      failRedirect(err instanceof Error ? err.message : "Upstox callback error.");
    }
  });
  app2.get("/api/upstox/candles", async (req, res) => {
    const accessToken2 = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken2) {
      res.status(401).json({
        error: "UPSTOX_ACCESS_TOKEN is not configured on the server yet."
      });
      return;
    }
    const rawSymbol = String(req.query.symbol ?? "NIFTY50").toUpperCase();
    const rawInterval = String(req.query.interval ?? "15m");
    const fromDate = String(req.query.from ?? "").trim();
    const toDate = String(req.query.to ?? "").trim();
    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: "Invalid symbol parameter." });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: "Invalid interval parameter." });
      return;
    }
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(fromDate) || !datePattern.test(toDate)) {
      res.status(400).json({ error: "Dates must follow YYYY-MM-DD format." });
      return;
    }
    const cfg = SYMBOLS[rawSymbol];
    const upstoxInterval = VALID_INTERVALS[rawInterval].upstox;
    const encodedInstrument = encodeURIComponent(cfg.upstoxInstrumentKey);
    const url = `https://api.upstox.com/v2/historical-candle/${encodedInstrument}/${encodeURIComponent(upstoxInterval)}/${encodeURIComponent(toDate)}/${encodeURIComponent(fromDate)}`;
    try {
      const resp = await fetch(url, {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken2}`
        }
      });
      if (!resp.ok) {
        res.status(resp.status).json({ error: `Upstox API responded with status ${resp.status}.` });
        return;
      }
      const data = await resp.json();
      const candles = parseUpstoxRows(data.data?.candles ?? []).sort((a, b) => a.time - b.time);
      let archive = "not_written";
      try {
        if (isAppConfigured() && isAppAuthenticated(req)) archive = persistUpstoxMarketCandles(`INDEX_${cfg.id}_${rawInterval}`, { instrumentKey: cfg.upstoxInstrumentKey, symbol: cfg.id, assetType: "underlying_index", interval: rawInterval }, candles);
      } catch {
        archive = "not_written";
      }
      res.json({
        symbol: cfg.id,
        displayName: cfg.displayName,
        source: "upstox_live",
        archive,
        candles
      });
    } catch {
      res.status(502).json({ error: "Failed to reach Upstox historical candle endpoint." });
    }
  });
  app2.use("/api", (_req, res) => {
    res.status(404).json({ error: "Unknown API route." });
  });
  if (process.env.VERCEL) return app2;
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app2.use(vite.middlewares);
  } else {
    const distDir = path5.resolve(__dirname, "dist");
    app2.use(express.static(distDir));
    app2.get("*", (_req, res) => {
      res.sendFile(path5.join(distDir, "index.html"));
    });
  }
  return app2;
}
async function startServer() {
  const app2 = await createApp();
  const port = Number(process.env.PORT) || 3e3;
  app2.listen(port, "0.0.0.0", () => {
    console.log(`NiftyDesk server listening on port ${port}`);
  });
}
if (process.argv[1] && path5.resolve(process.argv[1]) === __filename) startServer().catch((err) => {
  console.error("Failed to start NiftyDesk server:", err);
  process.exit(1);
});

// api-handler-source.ts
var app = createApp();
async function handler(req, res) {
  try {
    (await app)(req, res);
  } catch {
    res.status(500).json({ error: "API initialization failed." });
  }
}
export {
  handler as default
};
