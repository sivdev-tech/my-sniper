import { test } from 'node:test';
import assert from 'node:assert/strict';

test('hosted API routes respond with JSON and fail closed without mutating records or placing orders', async () => {
  process.env.VERCEL = '1';
  delete process.env.APP_PASSWORD;
  const { createApp } = await import('../server');
  const app = await createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).liveTradingEnabled, false);
    assert.equal((await fetch(`${base}/api/snipper/records`)).status, 200);
    const snipperAutomation = await (await fetch(`${base}/api/snipper/automation`)).json() as { enabled: boolean; storage: string };
    assert.equal(snipperAutomation.enabled, false);
    assert.equal(snipperAutomation.storage, 'unavailable');
    const originalGiftToken = process.env.UPSTOX_ACCESS_TOKEN;
    delete process.env.UPSTOX_ACCESS_TOKEN;
    try {
      const giftResponse = await fetch(`${base}/api/gift-nifty/overview`);
      assert.equal(giftResponse.status, 503);
      const giftPayload = await giftResponse.json() as { tracking?: { enabled?: boolean }; snapshots?: unknown[] };
      assert.equal(giftPayload.tracking?.enabled, false);
      assert.ok(Array.isArray(giftPayload.snapshots));
    } finally {
      if (originalGiftToken === undefined) delete process.env.UPSTOX_ACCESS_TOKEN;
      else process.env.UPSTOX_ACCESS_TOKEN = originalGiftToken;
    }
    for (const route of ['/upstox/order', '/UPSTOX/ORDER/', '/snipper/pair/arm', '/snipper/hlc/execute']) {
      const response = await fetch(`${base}/api${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmed: true }) });
      assert.equal(response.status, 403, route);
    }
    for (const route of ['/upstox/funds', '/upstox/positions', '/upstox/connect', '/upstox/callback', '/algo/status']) {
      assert.equal((await fetch(`${base}/api${route}`)).status, 503, route);
    }
    assert.equal((await fetch(`${base}/api/automation/data-health`)).status, 503);
    assert.equal((await fetch(`${base}/api/automation/recover-missing`, { method: 'POST' })).status, 503);
    assert.equal((await fetch(`${base}/api/snipper/records`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '[]' })).status, 503);
    const missing = await fetch(`${base}/api/does-not-exist`);
    assert.equal(missing.status, 404); assert.match(missing.headers.get('content-type')!, /json/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('hosted password login unlocks account routes and cookie token is applied per request', async () => {
  process.env.VERCEL = '1';
  process.env.APP_PASSWORD = 'correct horse battery staple';
  const originalApiKey = process.env.UPSTOX_API_KEY;
  const originalApiSecret = process.env.UPSTOX_API_SECRET;
  const originalRedirectUri = process.env.UPSTOX_REDIRECT_URI;
  process.env.UPSTOX_API_KEY = 'test-api-key';
  process.env.UPSTOX_API_SECRET = 'test-api-secret';
  process.env.UPSTOX_REDIRECT_URI = 'https://niftydesk.test/api/upstox/callback';
  const { createApp } = await import('../server');
  const app = await createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  const originalToken = process.env.UPSTOX_ACCESS_TOKEN;
  try {
    const session = await (await fetch(`${base}/api/auth/session`)).json();
    assert.deepEqual(session, { configured: true, authenticated: false });
    assert.equal((await fetch(`${base}/api/upstox/connect`)).status, 401);

    const bad = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(bad.status, 401);

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: process.env.APP_PASSWORD }),
    });
    assert.equal(login.status, 200);
    const cookieHeader = login.headers.get('set-cookie') ?? '';
    assert.match(cookieHeader, /edrtrade_session=/);
    assert.match(cookieHeader, /HttpOnly/);
    assert.match(cookieHeader, /SameSite=Lax/);
    const sessionCookie = cookieHeader.split(';')[0];

    const status = await fetch(`${base}/api/upstox/status`, { headers: { Cookie: sessionCookie } });
    assert.equal(status.status, 200);
    const statusBody = await status.json() as { redirectUriHint?: string; hasApiKey?: boolean; hasApiSecret?: boolean; hasRedirectUri?: boolean };
    assert.equal(statusBody.redirectUriHint, process.env.UPSTOX_REDIRECT_URI);
    assert.equal(statusBody.hasApiKey, true);
    assert.equal(statusBody.hasApiSecret, true);
    assert.equal(statusBody.hasRedirectUri, true);

    delete process.env.UPSTOX_API_SECRET;
    const incomplete = await fetch(`${base}/api/upstox/connect`, { headers: { Cookie: sessionCookie }, redirect: 'manual' });
    assert.equal(incomplete.status, 400);
    assert.match(await incomplete.text(), /UPSTOX_API_KEY and UPSTOX_API_SECRET/);
    process.env.UPSTOX_API_SECRET = 'test-api-secret';

    const connect = await fetch(`${base}/api/upstox/connect`, { headers: { Cookie: sessionCookie }, redirect: 'manual' });
    assert.equal(connect.status, 302);
    assert.match(connect.headers.get('location') ?? '', /^https:\/\/api\.upstox\.com\/v2\/login\/authorization\/dialog\?/);
    assert.match(decodeURIComponent(connect.headers.get('location') ?? ''), /https:\/\/niftydesk\.test\/api\/upstox\/callback/);

    const algoStatus = await fetch(`${base}/api/algo/status`, { headers: { Cookie: sessionCookie } });
    assert.equal(algoStatus.status, 200);
    const algoStatusBody = await algoStatus.json() as { durableStorage?: boolean; backgroundExecution?: boolean };
    assert.equal(algoStatusBody.durableStorage, false);
    assert.equal(algoStatusBody.backgroundExecution, false);
    const arm = await fetch(`${base}/api/algo/arm`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'paper', confirmed: true }),
    });
    assert.equal(arm.status, 503);
    assert.match((await arm.json()).error, /durable storage and a background worker/);

    const tokenCookie = 'upstox_token=cookie-access-token';
    const verify = await fetch(`${base}/api/upstox/verify`, { headers: { Cookie: `${sessionCookie}; ${tokenCookie}` } });
    assert.equal(verify.status, 200);
    assert.equal(process.env.UPSTOX_ACCESS_TOKEN, 'cookie-access-token');

    const logout = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Cookie: sessionCookie } });
    assert.equal(logout.status, 200);
    assert.equal((await fetch(`${base}/api/upstox/connect`, { headers: { Cookie: sessionCookie } })).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    delete process.env.APP_PASSWORD;
    if (originalApiKey === undefined) delete process.env.UPSTOX_API_KEY;
    else process.env.UPSTOX_API_KEY = originalApiKey;
    if (originalApiSecret === undefined) delete process.env.UPSTOX_API_SECRET;
    else process.env.UPSTOX_API_SECRET = originalApiSecret;
    if (originalRedirectUri === undefined) delete process.env.UPSTOX_REDIRECT_URI;
    else process.env.UPSTOX_REDIRECT_URI = originalRedirectUri;
    if (originalToken === undefined) delete process.env.UPSTOX_ACCESS_TOKEN;
    else process.env.UPSTOX_ACCESS_TOKEN = originalToken;
  }
});
