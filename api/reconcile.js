import { runtime, publishWake } from '../lib/runtime.mjs';
import { processRun } from '../lib/worker.mjs';
import { toNodeResponse, json } from '../lib/http.mjs';

export default async function handler(req, res) {
  try {
    if (req.method !== 'GET') return toNodeResponse(json(405, { error: 'Method not allowed.' }), res);
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) return toNodeResponse(json(403, { error: 'Scheduled access required.' }), res);
    const { store } = await runtime();
    const ids = await store.listDueRunIds(Date.now(), 100);
    await Promise.all(ids.map((runId) => processRun({ store, runId, scheduleWake: publishWake })));
    return toNodeResponse(json(200, { reconciled: ids.length }), res);
  } catch {
    return toNodeResponse(json(500, { error: 'Reconciliation failed.' }), res);
  }
}
