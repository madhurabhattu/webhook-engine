import test from 'node:test';
import assert from 'node:assert/strict';
import { openPostgres } from '../lib/database.mjs';
import { createStore } from '../lib/store.mjs';

const connectionString=process.env.POSTGRES_URL || process.env.DATABASE_URL;
test('postgres concurrent latest writes and claims remain serialized and lease fenced', {skip:!connectionString}, async()=>{
  const db=await openPostgres(connectionString); const store=createStore(db); const now=Date.now(); let id;
  try {
    await db.migrate();
    id=await store.createRun(now);
    await store.setOnline(id,false,now);
    const submissions=[];
    for(let v=1;v<=20;v++) submissions.push(store.enqueue(id,'latest',{eventKey:`pg-v${v}`,product:'pg-widget',version:v,quantity:v},now+v));
    await Promise.all(submissions);
    let view=await store.view(id,now+30);
    assert.equal(view.modes.latest.accepted,20);
    assert.equal(view.modes.latest.pending,1);
    await store.setOnline(id,true,now+31);
    const batches=await Promise.all(Array.from({length:4},()=>store.claim(id,now+31,10)));
    const claims=batches.flat();
    assert.equal(claims.length,1);
    const claim=claims[0];
    assert.equal(await store.recover(id,now+22_032),1);
    assert.equal(await store.settle(claim,'success',200,now+22_033,0),false);
    view=await store.view(id,now+22_034);
    assert.equal(view.deliveries.find(d=>d.id===claim.id).state,'retry');
    assert.equal(view.attempts.find(a=>a.id===claim.token).result,'lease_expired');
    const retry=(await store.claim(id,now+22_034,10))[0];
    assert.ok(retry);
    assert.notEqual(retry.token,claim.token);
  } finally {
    if(id) await db.transaction(q=>q.query('DELETE FROM runs WHERE id=?',[id])).catch(()=>{});
    await db.close();
  }
});
