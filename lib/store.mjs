import { randomUUID } from 'node:crypto';
import { Problem, assertId, validateSnapshot, nextDeliveryState, retryDelayMs, MAX_ACTIVE_RUNS, RUN_LIFETIME_MS, LEASE_MS, SAMPLE_COUNT, SAMPLE_PRODUCT, MODES } from './policy.mjs';

const num = (v) => v == null ? null : Number(v);
const bool = (v) => Boolean(Number(v));

export function createStore(database) {
  const tx = (fn, readOnly = false) => database.transaction(fn, readOnly);
  const rowLock = database.dialect === 'postgres' ? ' FOR UPDATE' : '';
  async function requireRun(q, id, now, lock = false) {
    assertId(id);
    const rows = await q.query('SELECT * FROM runs WHERE id = ? AND created_ms >= ?' + (lock ? rowLock : ''), [id, now - RUN_LIFETIME_MS]);
    if (!rows.length) throw new Problem(404, 'Run not found.');
    return rows[0];
  }
  async function insertSnapshot(q, runId, mode, snapshot, now) {
    const id = randomUUID();
    let stream = null;
    if (mode === 'latest') {
      await q.query('INSERT INTO streams(run_id,product,version) VALUES(?,?,0) ON CONFLICT(run_id,product) DO NOTHING', [runId,snapshot.product]);
      const streams = await q.query('SELECT version, delivery_id FROM streams WHERE run_id = ? AND product = ?' + (database.dialect === 'postgres' ? ' FOR UPDATE' : ''), [runId, snapshot.product]);
      stream = streams[0];
    }
    const existing = await q.query('SELECT id, product, version, quantity FROM deliveries WHERE run_id = ? AND mode = ? AND event_key = ?', [runId, mode, snapshot.eventKey]);
    if (existing.length) {
      const row = existing[0];
      if (row.product === snapshot.product && Number(row.version) === snapshot.version && Number(row.quantity) === snapshot.quantity) return row.id;
      throw new Problem(409, 'Event ID was already used with different snapshot content.');
    }
    const sameVersion = await q.query('SELECT id,event_key,quantity FROM deliveries WHERE run_id = ? AND mode = ? AND product = ? AND version = ?', [runId, mode, snapshot.product, snapshot.version]);
    if (sameVersion.length) {
      if (sameVersion[0].event_key === snapshot.eventKey && Number(sameVersion[0].quantity) === snapshot.quantity) return sameVersion[0].id;
      throw new Problem(409, 'A different event already uses this product version.');
    }
    const olderThanStream=mode==='latest' && Number(stream.version)>snapshot.version;
    await q.query('INSERT INTO deliveries(id,run_id,mode,event_key,product,version,quantity,state,created_ms,ready_ms,superseded_by) VALUES(?,?,?,?,?,?,?, ?,?,?,?)', [id, runId, mode, snapshot.eventKey, snapshot.product, snapshot.version, snapshot.quantity, olderThanStream?'superseded':'queued', now, now, olderThanStream?stream.delivery_id:null]);
    if (mode === 'latest') {
      if (!olderThanStream && Number(stream.version)>0) {
        await q.query('UPDATE deliveries SET state = \'superseded\', superseded_by = ? WHERE run_id = ? AND mode = ? AND product = ? AND version < ? AND state IN (\'queued\',\'retry\')', [id, runId, mode, snapshot.product, snapshot.version]);
        await q.query('UPDATE streams SET version = ?, delivery_id = ? WHERE run_id = ? AND product = ?', [snapshot.version, id, runId, snapshot.product]);
      } else if (!olderThanStream) {
        await q.query('UPDATE streams SET version = ?, delivery_id = ? WHERE run_id = ? AND product = ?', [snapshot.version, id, runId, snapshot.product]);
      }
    }
    return id;
  }
  async function view(id, now) {
    return tx(async q => {
      const run = await requireRun(q, id, now);
        const ds = await q.query('SELECT d.*, s.version AS superseding_version, r.received_ms, r.simulated FROM deliveries d LEFT JOIN deliveries s ON s.id=d.superseded_by LEFT JOIN receipts r ON r.delivery_id=d.id WHERE d.run_id=? ORDER BY d.created_ms,d.id', [id]);
      const ats = await q.query('SELECT a.*, d.mode, d.version FROM attempts a JOIN deliveries d ON d.id=a.delivery_id WHERE d.run_id=? ORDER BY a.started_ms,a.id', [id]);
      const modes = {};
      for (const mode of MODES) {
        const rows = ds.filter(d => d.mode === mode);
        const delivered = rows.filter(d => d.state === 'delivered').length;
        const attempts = ats.filter(a => rows.some(d => d.id === a.delivery_id));
        const after = attempts.filter(a => run.recovered_ms != null && Number(a.started_ms) >= Number(run.recovered_ms)).length;
        const receiver = await q.query('SELECT version,quantity FROM receiver_state WHERE run_id=? AND mode=? AND product=?', [id, mode, SAMPLE_PRODUCT]);
        modes[mode] = { accepted: rows.length, delivered, superseded: rows.filter(d=>d.state==='superseded').length, exhausted: rows.filter(d=>d.state==='exhausted').length, pending: rows.filter(d=>['queued','retry','in_flight'].includes(d.state)).length, attempts: attempts.length, attemptsAfterResume: after, receiverVersion: receiver.length ? Number(receiver[0].version) : null, receiverQuantity: receiver.length ? Number(receiver[0].quantity) : null };
      }
      return { id: run.id, online: bool(run.online), seeded: bool(run.seeded), recoveredMs: num(run.recovered_ms), modes,
        deliveries: ds.map(d=>({id:d.id,mode:d.mode,eventKey:d.event_key,product:d.product,version:Number(d.version),quantity:Number(d.quantity),state:d.state,cycleAttempts:Number(d.cycle_attempts),supersedingVersion:num(d.superseding_version),receivedMs:num(d.received_ms),simulated:bool(d.simulated)})),
        attempts: ats.map(a=>({id:a.id,deliveryId:a.delivery_id,mode:a.mode,version:Number(a.version),startedMs:Number(a.started_ms),finishedMs:num(a.finished_ms),result:a.result,statusCode:num(a.status_code)})) };
    }, true);
  }
  return {
    async createRun(now) {
      return tx(async q => {
        await q.query('SELECT singleton FROM admission WHERE singleton=1' + (database.dialect === 'postgres' ? ' FOR UPDATE' : ''));
        await q.query('DELETE FROM runs WHERE created_ms < ?', [now - RUN_LIFETIME_MS]);
        const active = await q.query('SELECT COUNT(*) AS count FROM runs WHERE created_ms >= ?', [now - RUN_LIFETIME_MS]);
        if (Number(active[0].count) >= MAX_ACTIVE_RUNS) throw new Problem(429, 'Too many active demos. Try again later.');
        const id = randomUUID();
        await q.query('INSERT INTO runs(id,created_ms) VALUES(?,?)', [id, now]);
        return id;
      });
    },
    view,
    async setOnline(id, online, now) {
      await tx(async q => { const run=await requireRun(q,id,now,true); await q.query('UPDATE runs SET online=?, recovered_ms=? WHERE id=?', [online?1:0, online && !run.online ? now : run.recovered_ms, id]); });
    },
    async seed(id, now) {
      await tx(async q => {
        const run = await requireRun(q, id, now, true);
        if (bool(run.seeded)) return;
        if (bool(run.online)) throw new Problem(409, 'Pause the receiver before seeding the outage.');
        const existing = await q.query('SELECT id FROM deliveries WHERE run_id=? LIMIT 1', [id]);
        if (existing.length) throw new Problem(409, 'Create a fresh run before seeding the demo.');
        const latestId = randomUUID();
        const snapshots = MODES.flatMap(mode => Array.from({ length: SAMPLE_COUNT }, (_, index) => {
          const version = index + 1;
          const newest = mode === 'latest' && version === SAMPLE_COUNT;
          const superseded = mode === 'latest' && !newest;
          return [newest ? latestId : randomUUID(), id, mode, 'sample-' + version, SAMPLE_PRODUCT,
            version, version, superseded ? 'superseded' : 'queued', now, now, superseded ? latestId : null];
        }));
        await q.query('INSERT INTO deliveries(id,run_id,mode,event_key,product,version,quantity,state,created_ms,ready_ms,superseded_by) VALUES '
          + snapshots.map(() => '(?,?,?,?,?,?,?,?,?,?,?)').join(','), snapshots.flat());
        await q.query('INSERT INTO streams(run_id,product,version,delivery_id) VALUES(?,?,?,?)',
          [id, SAMPLE_PRODUCT, SAMPLE_COUNT, latestId]);
        await q.query('UPDATE runs SET seeded=1 WHERE id=?', [id]);
      });
    },
    async late(id, now) {
      await tx(async q => {
        const run = await requireRun(q, id, now, true);
        const latest = await q.query("SELECT version FROM receiver_state WHERE run_id=? AND mode='latest' AND product=?", [id, SAMPLE_PRODUCT]);
        if (!bool(run.online) || num(latest[0]?.version) !== SAMPLE_COUNT) {
          throw new Problem(409, 'Resume the receiver and wait for version 100.');
        }
        const rows = await q.query("SELECT id,version,quantity FROM deliveries WHERE run_id=? AND mode='latest' AND product=? AND version=?", [id, SAMPLE_PRODUCT, SAMPLE_COUNT - 1]);
        if (!rows.length) throw new Problem(409, 'Seed the sample workload before simulating late arrival.');
        await receiveTx(q, rows[0].id, rows[0], now, true);
      });
    },
    async enqueue(id, mode, snapshot, now) {
      if (!MODES.includes(mode)) throw new Problem(400,'Invalid delivery mode.');
      const clean=validateSnapshot(snapshot);
      return tx(async q=>{await requireRun(q,id,now,true); return insertSnapshot(q,id,mode,clean,now);});
    },
    async claim(id, now, limit) {
      const cap=Math.max(0,Math.min(32,Math.floor(limit)));
      return tx(async q=>{
        const run=await requireRun(q,id,now); if(!bool(run.online)||!cap)return [];
        const rows=await q.query('SELECT * FROM deliveries WHERE run_id=? AND state IN (\'queued\',\'retry\') AND ready_ms<=? ORDER BY ready_ms,created_ms,id LIMIT ?'+(database.dialect==='postgres'?' FOR UPDATE SKIP LOCKED':''),[id,now,cap]);
        const claims=[];
        for(const row of rows){const token=randomUUID(); await q.query('UPDATE deliveries SET state=\'in_flight\',lease_id=?,lease_until_ms=?,cycle_attempts=cycle_attempts+1 WHERE id=?',[token,now+LEASE_MS,row.id]); await q.query('INSERT INTO attempts(id,delivery_id,started_ms) VALUES(?,?,?)',[token,row.id,now]); claims.push({id:row.id,runId:id,mode:row.mode,token,snapshot:{eventKey:row.event_key,product:row.product,version:Number(row.version),quantity:Number(row.quantity)}});}
        return claims;
      });
    },
    async settle(claim, result, statusCode, now, jitter) {
      return tx(async q => {
        await requireRun(q, claim.runId, now, true);
        const rows = await q.query('SELECT * FROM deliveries WHERE id=? AND run_id=?' + rowLock, [claim.id, claim.runId]);
        const delivery = rows[0];
        if (!delivery || delivery.state !== 'in_flight' || delivery.lease_id !== claim.token
            || Number(delivery.lease_until_ms) <= now) return false;
        await finishAttempt(q, delivery, result, statusCode, now, jitter);
        return true;
      });
    },
    async recover(id, now) {
      return tx(async q => {
        await requireRun(q, id, now, true);
        const rows = await q.query("SELECT * FROM deliveries WHERE run_id=? AND state='in_flight' AND lease_until_ms<=?" + rowLock, [id, now]);
        for (const delivery of rows) await finishAttempt(q, delivery, 'lease_expired', null, now);
        return rows.length;
      });
    },
    async nextWake(id,now) { return tx(async q=>{const run=await requireRun(q,id,now); if(!bool(run.online)) return null; const r=await q.query('SELECT MIN(CASE WHEN state IN (\'queued\',\'retry\') THEN ready_ms ELSE lease_until_ms END) AS wake FROM deliveries WHERE run_id=? AND state IN (\'queued\',\'retry\',\'in_flight\')',[id]); return num(r[0]?.wake);},true); },
    async receive(deliveryId,snapshot,now) { const clean=validateSnapshot(snapshot); await tx(async q=>{const rows=await q.query('SELECT d.run_id,d.mode,d.product,d.version,d.quantity,d.event_key,r.online FROM deliveries d JOIN runs r ON r.id=d.run_id WHERE d.id=? AND r.created_ms>=?',[deliveryId,now-RUN_LIFETIME_MS]);if(!rows.length)throw new Problem(404,'Delivery not found.');const d=rows[0];if(!bool(d.online))throw new Problem(503,'Receiver is offline.');if(d.product!==clean.product||Number(d.version)!==clean.version||Number(d.quantity)!==clean.quantity||d.event_key!==clean.eventKey)throw new Problem(400,'Snapshot does not match the delivery.');await receiveTx(q,deliveryId,clean,now);}); },
    async replay(id,deliveryId,now) { return tx(async q=>{await requireRun(q,id,now,true);const rows=await q.query('SELECT * FROM deliveries WHERE id=? AND run_id=?'+rowLock,[deliveryId,id]);if(!rows.length)throw new Problem(404,'Delivery not found.');const d=rows[0];if(d.state!=='exhausted')throw new Problem(409,'Only exhausted deliveries can be replayed.');if(d.mode==='latest'){const s=await q.query('SELECT version FROM streams WHERE run_id=? AND product=?',[id,d.product]);if(s.length&&Number(s[0].version)>Number(d.version))throw new Problem(409,'A newer snapshot makes this delivery ineligible for replay.');}await q.query('UPDATE deliveries SET state=\'queued\',cycle_attempts=0,ready_ms=?,delivered_ms=NULL WHERE id=?',[now,deliveryId]);}); },
    async listDueRunIds(now,limit=100) { return tx(async q=>q.query('SELECT DISTINCT d.run_id FROM deliveries d JOIN runs r ON r.id=d.run_id WHERE r.online=1 AND r.created_ms>=? AND ((d.state IN (\'queued\',\'retry\') AND d.ready_ms<=?) OR (d.state=\'in_flight\' AND d.lease_until_ms<=?)) ORDER BY d.run_id LIMIT ?',[now-RUN_LIFETIME_MS,now,now,limit]),true).then(rows=>rows.map(r=>r.run_id)); }
  };
  async function finishAttempt(q, delivery, result, statusCode, now, jitter) {
    const streams = delivery.mode === 'latest'
      ? await q.query('SELECT version,delivery_id FROM streams WHERE run_id=? AND product=?', [delivery.run_id, delivery.product])
      : [];
    const newer = streams[0] && Number(streams[0].version) > Number(delivery.version);
    const count = Number(delivery.cycle_attempts);
    const state = nextDeliveryState(result, count, newer);
    const ready = now + (state === 'retry' && result !== 'lease_expired' ? retryDelayMs(count, jitter) : 0);
    await q.query('UPDATE attempts SET finished_ms=?,result=?,status_code=? WHERE id=? AND finished_ms IS NULL',
      [now, result, statusCode ?? null, delivery.lease_id]);
    await q.query('UPDATE deliveries SET state=?,ready_ms=?,lease_id=NULL,lease_until_ms=NULL,delivered_ms=?,superseded_by=? WHERE id=?',
      [state, ready, state === 'delivered' ? now : null, state === 'superseded' ? streams[0].delivery_id : null, delivery.id]);
  }
  async function receiveTx(q, deliveryId, snapshot, now, simulated = false) {
    const [delivery] = await q.query('SELECT run_id,mode,product FROM deliveries WHERE id=?', [deliveryId]);
    if (!delivery) throw new Problem(404, 'Delivery not found.');
    await q.query('INSERT INTO receipts(delivery_id,received_ms,simulated) VALUES(?,?,?) ON CONFLICT(delivery_id) DO NOTHING',
      [deliveryId, now, Number(simulated)]);
    await q.query('INSERT INTO receiver_state(run_id,mode,product,version,quantity) VALUES(?,?,?,?,?) '
      + 'ON CONFLICT(run_id,mode,product) DO UPDATE SET version=excluded.version,quantity=excluded.quantity '
      + 'WHERE excluded.version>receiver_state.version',
      [delivery.run_id, delivery.mode, delivery.product, Number(snapshot.version), Number(snapshot.quantity)]);
  }
}
