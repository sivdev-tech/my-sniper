import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLoopbackRequest, isRequestAuthorized } from '../serverSafety';

test('unauthenticated local monitoring exception recognizes only direct loopback clients', () => {
  const requestFor = (remoteAddress: string) => ({ socket: { remoteAddress } }) as Parameters<typeof isLoopbackRequest>[0];
  assert.equal(isLoopbackRequest(requestFor('127.0.0.1')), true);
  assert.equal(isLoopbackRequest(requestFor('::1')), true);
  assert.equal(isLoopbackRequest(requestFor('::ffff:127.0.0.1')), true);
  assert.equal(isLoopbackRequest(requestFor('192.168.1.44')), false);
  assert.equal(isLoopbackRequest(requestFor('::ffff:192.168.1.44')), false);
});

test('local control authorization never treats a remote address as the development exception', () => {
  const requestFor = (remoteAddress: string) => ({ socket: { remoteAddress } }) as Parameters<typeof isRequestAuthorized>[0];
  const previousPassword = process.env.APP_PASSWORD;
  const previousVercel = process.env.VERCEL;
  const previousNodeEnv = process.env.NODE_ENV;
  try {
    delete process.env.APP_PASSWORD;
    delete process.env.VERCEL;
    process.env.NODE_ENV = 'development';
    assert.equal(isRequestAuthorized(requestFor('127.0.0.1')), true);
    assert.equal(isRequestAuthorized(requestFor('192.168.1.44')), false);
  } finally {
    if (previousPassword === undefined) delete process.env.APP_PASSWORD; else process.env.APP_PASSWORD = previousPassword;
    if (previousVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = previousVercel;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
  }
});
