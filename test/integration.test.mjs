import assert from 'node:assert/strict';
import test from 'node:test';
import { openSqlite } from '../lib/database.mjs';
import { routeRuns } from '../lib/http.mjs';
import { LEASE_MS } from '../lib/policy.mjs';
import { handleReceiver } from '../lib/receiver.mjs';
import { createStore } from '../lib/store.mjs';
import { processRun } from '../lib/worker.mjs';

const origin = 'https://webhook-engine.test';
process.env.WEBHOOK_RECEIVER_SECRET = 'integration-fixture-secret';

test('outage, recovery and late version exercise the API, worker and receiver together', async () => {
  const database = await openSqlite();
  try {
    const store = createStore(database);
    let timestamp = Date.now();
    const now = () => timestamp;
    const receiverSecret = process.env.WEBHOOK_RECEIVER_SECRET ?? '';
    const fetchImpl = (url, init) => handleReceiver(new Request(url, init), { store, receiverSecret, now });
    async function request(body, id) {
      const url = new URL('/api/runs', origin);
      if (id) url.searchParams.set('id', id);
      const response = await routeRuns(new Request(url, body ? { method: 'POST', body: JSON.stringify(body) } : {}), { store, now });
      const data = await response.json();
      assert(response.ok, JSON.stringify(data));
      return data;
    }

    const { id } = await request({});
    await request({ id, action: 'pause' });
    const seeded = await request({ id, action: 'seed' });
    assert.equal(seeded.modes.every.pending, 100);
    assert.equal(seeded.modes.latest.pending, 1);
    await request({ id, action: 'resume' });
    for (let index = 0; index < 20; index += 1) {
      timestamp += 1;
      const outcomes = await processRun({ store, runId: id, receiverOrigin: origin, fetchImpl, now });
      if (!outcomes.length) break;
    }
    const settled = await request(null, id);
    assert.equal(settled.modes.every.delivered, 100);
    assert.equal(settled.modes.latest.delivered, 1);
    assert.equal(settled.modes.latest.superseded, 99);
    assert.equal(settled.modes.every.receiverVersion, 100);
    assert.equal(settled.modes.latest.receiverVersion, 100);
    assert.equal(settled.modes.every.receiverQuantity, settled.modes.latest.receiverQuantity);

    const late = await request({ id, action: 'late' });
    assert.equal(late.modes.latest.receiverVersion, 100);
    assert(late.deliveries.some(delivery => delivery.mode === 'latest' && delivery.version === 99 && delivery.simulated));
    const another = await request({});
    assert.notEqual(another.id, id);
    assert.equal(another.modes.latest.accepted, 0);
    console.log('Outage comparison', JSON.stringify(settled.modes));
  } finally {
    await database.close();
  }
});

test('receiver commit followed by abandoned lease recovers without duplicating the receipt', async () => {
  const database = await openSqlite();
  try {
    const store = createStore(database);
    const now = Date.now();
    const runId = await store.createRun(now);
    const snapshot = { eventKey: 'test-1', product: 'coffee-beans', version: 1, quantity: 5 };
    const id = await store.enqueue(runId, 'latest', snapshot, now);
    const [first] = await store.claim(runId, now, 1);
    assert.equal(first.id, id);
    await store.receive(id, snapshot, now + 1);
    const recoveredAt = now + LEASE_MS + 1;
    await store.recover(runId, recoveredAt);
    const [second] = await store.claim(runId, recoveredAt + 180000, 1);
    assert.equal(second.id, id);
    assert.notEqual(second.token, first.token);
    assert.equal(await store.settle(first, 'success', 204, recoveredAt + 180000), false);
    await store.receive(id, snapshot, recoveredAt + 180001);
    assert.equal(await store.settle(second, 'success', 204, recoveredAt + 180002), true);
    const view = await store.view(runId, recoveredAt + 180003);
    assert.equal(view.attempts.length, 2);
    assert(view.attempts.some(attempt => attempt.result === 'lease_expired'));
    assert.equal(view.deliveries[0].receivedMs, now + 1);
    assert.equal(view.modes.latest.receiverQuantity, 5);
  } finally {
    await database.close();
  }
});
