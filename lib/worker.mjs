import { LEASE_MS, REMOTE_TIMEOUT_MS, classifyResponse } from './policy.mjs';

export async function processRun({ store, runId, fetchImpl = fetch, receiverOrigin = process.env.WEBHOOK_RECEIVER_ORIGIN, receiverSecret = process.env.WEBHOOK_RECEIVER_SECRET ?? '', now = Date.now, limit = 8, beforeSend = async () => {}, scheduleWake = async () => {} }) {
  if (!receiverOrigin) throw new Error('WEBHOOK_RECEIVER_ORIGIN must be configured.');
  const timestamp = now();
  await store.recover(runId, timestamp);
  const claims = await store.claim(runId, timestamp, limit);
  const outcomes = await Promise.all(claims.map(async (claim) => {
    await beforeSend(claim);
    let result = 'transient';
    let status = null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(REMOTE_TIMEOUT_MS, LEASE_MS - 2_000));
    try {
      const response = await fetchImpl(new URL('/api/receiver', receiverOrigin), {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-secret': receiverSecret },
        body: JSON.stringify({ deliveryId: claim.id, runId: claim.runId, mode: claim.mode, ...claim.snapshot }), signal: controller.signal
      });
      status = response.status;
      result = classifyResponse(status);
    } catch { result = 'transient'; }
    finally { clearTimeout(timer); }
    const settled = await store.settle(claim, result, status, now());
    return { id: claim.id, result, statusCode: status, settled };
  }));
  const due = await store.nextWake(runId, now());
  if (due != null) {
    const seconds = Math.max(1, Math.min(604800, Math.ceil((due - now()) / 1000)));
    await scheduleWake({ runId }, { delaySeconds: seconds });
  }
  return outcomes;
}
