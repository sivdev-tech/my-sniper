import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';

const SESSION_COOKIE = 'edrtrade_session';
const TOKEN_COOKIE = 'upstox_token';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_MAX_AGE_SEC = 24 * 60 * 60;

export function assertLiveTradingDisabled(): void {
  throw new Error('Live trading is disabled in this release.');
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(value);
      } catch {
        cookies[key] = value;
      }
    }
  }
  return cookies;
}

function sessionSecret(): string {
  return createHmac('sha256', process.env.APP_PASSWORD!.trim()).update('niftydesk-session-v1').digest('hex');
}

function signSession(expires: number): string {
  return createHmac('sha256', sessionSecret()).update(`session:${expires}`).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(createHash('sha256').update(a).digest('hex'), 'hex');
  const right = Buffer.from(createHash('sha256').update(b).digest('hex'), 'hex');
  return timingSafeEqual(left, right);
}

export function isAppConfigured(): boolean {
  return Boolean(process.env.APP_PASSWORD?.trim());
}

export function createSessionToken(): string {
  const expires = Date.now() + SESSION_MAX_AGE_MS;
  return `${expires}.${signSession(expires)}`;
}

function verifySessionToken(token: string): boolean {
  if (!isAppConfigured() || !token) return false;
  const dot = token.indexOf('.');
  if (dot < 0) return false;
  const expires = Number(token.slice(0, dot));
  const signature = token.slice(dot + 1);
  if (!Number.isSafeInteger(expires) || expires <= Date.now()) return false;
  return safeEqual(signature, signSession(expires));
}

export function isAppAuthenticated(req: Request): boolean {
  if (!isAppConfigured()) return false;
  const authHeader = req.get?.('authorization') ?? (typeof req.headers?.authorization === 'string' ? req.headers.authorization : '');
  if (authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.slice(7).trim();
    if (verifySessionToken(bearerToken)) return true;
  }
  const cookieToken = parseCookies(req.headers?.cookie)[SESSION_COOKIE] ?? '';
  return verifySessionToken(cookieToken);
}

/** Local development may omit APP_PASSWORD. In that case, monitoring controls
 * are available only to a direct loopback client. A configured password always
 * takes precedence, and hosted/production callers do not get this exception. */
export function isLoopbackRequest(req: Pick<Request, 'socket'>): boolean {
  const address = req.socket.remoteAddress?.toLowerCase().split('%')[0] ?? '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/**
 * Server-side authorization for local controls.  A missing APP_PASSWORD is a
 * deliberate local-development mode, but it is only valid for a direct
 * loopback client; a listener bound to 0.0.0.0 must not turn that exception
 * into an unauthenticated remote control surface.
 */
export function isRequestAuthorized(req: Request): boolean {
  if (isAppConfigured()) return isAppAuthenticated(req);
  return !process.env.VERCEL && process.env.NODE_ENV !== 'production' && isLoopbackRequest(req);
}

export function verifyPassword(candidate: unknown): boolean {
  const password = process.env.APP_PASSWORD?.trim();
  if (!password || typeof candidate !== 'string') return false;
  return safeEqual(candidate, password);
}

function cookieFlags(req: Request, maxAgeSec: number): string {
  const forwardedProto = (req.get('x-forwarded-proto') ?? '').split(',')[0].trim().toLowerCase();
  const isHttps = forwardedProto === 'https' || req.secure;
  if (isHttps) {
    return `Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`;
  }
  return `Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${process.env.VERCEL ? '; Secure' : ''}`;
}

export function setSessionCookie(res: Response, req: Request, token = createSessionToken()): string {
  res.append('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieFlags(req, SESSION_MAX_AGE_MS / 1000)}`);
  return token;
}

export function setUpstoxTokenCookie(res: Response, req: Request, token: string): void {
  res.append('Set-Cookie', `${TOKEN_COOKIE}=${encodeURIComponent(token)}; ${cookieFlags(req, TOKEN_MAX_AGE_SEC)}`);
}

export function clearAuthCookies(res: Response, req: Request): void {
  res.append('Set-Cookie', `${SESSION_COOKIE}=; ${cookieFlags(req, 0)}`);
  res.append('Set-Cookie', `${TOKEN_COOKIE}=; ${cookieFlags(req, 0)}`);
}

export const safetyMiddleware: RequestHandler = (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  const route = req.path.toLowerCase().replace(/\/+$/, '');
  if (route === '/upstox/order' ||
      (/^\/snipper\/(pair|hlc)\//.test(route) && req.method !== 'GET' && !route.endsWith('/stop')) ||
      (route.startsWith('/algo/') && req.body?.mode === 'live')) {
    res.status(403).json({ error: 'Live trading is disabled in this release.', liveTradingEnabled: false });
    return;
  }
  const isProtectedMutation = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS'
    && (route.startsWith('/algo/') || route.startsWith('/snipper/') || route.startsWith('/upstox/'));
  if (!process.env.VERCEL && isProtectedMutation && !isRequestAuthorized(req)) {
    res.status(401).json({ error: 'Application login required for account and trading controls.' });
    return;
  }
  if (process.env.VERCEL) {
    const token = parseCookies(req.headers.cookie)[TOKEN_COOKIE]?.trim();
    if (token) process.env.UPSTOX_ACCESS_TOKEN = token;
    if (route.startsWith('/auth/')) {
      next();
      return;
    }
    if (/^\/upstox\/(funds|positions|orders|connect|auth-url|callback|verify)$/.test(route) ||
        /^\/snipper\/(pair|hlc)\//.test(route) || route.startsWith('/algo/')) {
      if (!isAppConfigured()) {
        res.status(503).json({ error: 'Account and algo features require application authentication and durable storage before hosted use.' });
        return;
      }
      if (!isAppAuthenticated(req)) {
        res.status(401).json({ error: 'Application login required.', loginRequired: true });
        return;
      }
      next();
      return;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.status(503).json({ error: 'Hosted writes are disabled until durable storage is connected. Existing records are preserved.' });
      return;
    }
  }
  next();
};
