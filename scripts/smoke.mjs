import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000');

async function request(body, id) {
  const url = new URL('/api/runs', origin);
  if (id) url.searchParams.set('id', id);
  const response = await fetch(url, body ? {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35_000)
  } : { signal: AbortSignal.timeout(35_000) });
  const result = await response.json();
  assert(response.ok, JSON.stringify(result));
  return result;
}

const run = await request({});
const { id } = run;
assert.equal(run.modes.every.accepted, 0);
await request({ id, action: 'pause' });
const paused = await request({ id, action: 'seed' });
assert.equal(paused.modes.every.accepted, 100);
assert.equal(paused.modes.latest.superseded, 99);
const start = performance.now();
await request({ id, action: 'resume' });

// Read-only polls let the worker advance independently.
const deadline = Date.now() + 90_000;
let view;
do {
  view = await request(null, id);
  if (view.modes.every.delivered === 100 && view.modes.latest.delivered === 1) break;
  await sleep(750);
} while (Date.now() < deadline);
const durationMs = Math.round(performance.now() - start);
assert.equal(view.modes.every.delivered, 100);
assert.equal(view.modes.latest.delivered, 1);
assert.equal(view.modes.every.receiverVersion, 100);
assert.equal(view.modes.latest.receiverVersion, 100);
assert.equal(view.modes.every.receiverQuantity, view.modes.latest.receiverQuantity);
const late = await request({ id, action: 'late' });
assert.equal(late.modes.latest.receiverVersion, 100);
assert(late.deliveries.some(delivery => delivery.mode === 'latest' &&
  delivery.version === 99 && delivery.simulated && delivery.receivedMs !== null));
const another = await request({});
assert.notEqual(another.id, id);
assert.equal(another.modes.every.accepted, 0);
console.log(JSON.stringify({ durationMs, modes: view.modes, lateVersionStayedAt: late.modes.latest.receiverVersion,
  isolatedSecondRun: true }, null, 2));
