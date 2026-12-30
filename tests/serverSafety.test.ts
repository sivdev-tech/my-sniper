import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLoopbackRequest } from '../serverSafety';

test('unauthenticated local monitoring exception recognizes only direct loopback clients', () => {
  const requestFor = (remoteAddress: string) => ({ socket: { remoteAddress } }) as Parameters<typeof isLoopbackRequest>[0];
  assert.equal(isLoopbackRequest(requestFor('127.0.0.1')), true);
  assert.equal(isLoopbackRequest(requestFor('::1')), true);
  assert.equal(isLoopbackRequest(requestFor('::ffff:127.0.0.1')), true);
  assert.equal(isLoopbackRequest(requestFor('192.168.1.44')), false);
  assert.equal(isLoopbackRequest(requestFor('::ffff:192.168.1.44')), false);
});
