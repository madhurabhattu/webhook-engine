import test from 'node:test';
import assert from 'node:assert/strict';
import { openSqlite } from '../lib/database.mjs';
import { createStore } from '../lib/store.mjs';

test('sqlite store persists run history, supersedes snapshots, leases and fences stale completion', async () => {
  const db=await openSqlite(); const store=createStore(db); const now=1_700_000_000_000;
  try {
    const id=await store.createRun(now);
    await store.setOnline(id,false,now);
    await store.seed(id,now);
    let view=await store.view(id,now);
    assert.equal(view.modes.every.accepted,100);
    assert.equal(view.modes.latest.accepted,100);
    assert.equal(view.modes.latest.pending,1);
    assert.equal(view.deliveries.filter(d=>d.mode==='latest'&&d.state==='superseded').length,99);
    await store.setOnline(id,true,now+1);
    const claims = [];
    for (let index = 0; index < 4; index += 1) {
      claims.push(...await store.claim(id, now + 1, 32));
    }
    assert.equal(claims.length, 101);
    const claim = claims.find(delivery => delivery.mode === 'latest');
    assert.ok(claim);
    assert.equal(await store.settle(claim,'success',200,now+2,0),true);
    assert.equal(await store.settle(claim,'success',200,now+3,0),false);
    await store.receive(claim.id,claim.snapshot,now+4);
    view=await store.view(id,now+5);
    assert.equal(view.modes.latest.attempts,1);
    assert.equal(view.modes.latest.receiverVersion,100);
    assert.equal(view.deliveries.find(d=>d.id===claim.id).receivedMs,now+4);
    await store.late(id,now+6);
    view=await store.view(id,now+7);
    assert.equal(view.modes.latest.receiverVersion,100);
    assert.equal(view.deliveries.find(d=>d.mode==='latest'&&d.version===99).simulated,true);
  } finally { await db.close(); }
});

test('duplicate event IDs are idempotent and conflicting content is rejected', async()=>{
  const db=await openSqlite(); const store=createStore(db); const now=1_700_000_000_000;
  try {
    const id=await store.createRun(now);
    const snapshot={eventKey:'custom-a',product:'widget',version:1,quantity:4};
    const first=await store.enqueue(id,'every',snapshot,now);
    assert.equal(await store.enqueue(id,'every',snapshot,now+1),first);
    await assert.rejects(store.enqueue(id,'every',{...snapshot,quantity:5},now+2),e=>e.status===409);
  } finally { await db.close(); }
});
