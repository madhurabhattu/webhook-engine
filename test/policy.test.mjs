import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyResponse, MAX_ATTEMPTS, nextDeliveryState, retryDelayMs, validateSnapshot } from '../lib/policy.mjs';

test('retry classification and backoff handle temporary and permanent responses', () => {
  for (const code of [200, 204, 299]) assert.equal(classifyResponse(code), 'success');
  for (const code of [408, 425, 429, 500, 503, 599]) assert.equal(classifyResponse(code), 'transient');
  for (const code of [300, 400, 404, 410]) assert.equal(classifyResponse(code), 'permanent');
  assert.equal(retryDelayMs(1, 0), 1500);
  assert.equal(retryDelayMs(2, 1), 4000);
  assert.equal(retryDelayMs(12, 1), 120000);
});

test('stale retries are superseded and expired worker leases consume budget', () => {
  assert.equal(nextDeliveryState('transient', 1, true), 'superseded');
  assert.equal(nextDeliveryState('success', 1, true), 'delivered');
  assert.equal(nextDeliveryState('lease_expired', MAX_ATTEMPTS, false), 'exhausted');
  assert.equal(nextDeliveryState('permanent', 1, false), 'exhausted');
  assert.equal(nextDeliveryState('transient', MAX_ATTEMPTS - 1, false), 'retry');
});

test('snapshot accepts integer values and rejects invalid identity, version and quantity', () => {
  const valid = { eventKey: 'stock-1', product: 'beans', version: 1, quantity: 0 };
  assert.deepEqual(validateSnapshot(valid), valid);
  for (const patch of [{ eventKey: '' }, { product: '/' }, { version: 0 }, { version: Number.MAX_SAFE_INTEGER + 1 }, { quantity: -2 }, { quantity: 0.5 }]) {
    assert.throws(() => validateSnapshot({ ...valid, ...patch }), { status: 400 });
  }
});
