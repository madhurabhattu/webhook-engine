import { Problem } from './policy.mjs';
import { json } from './http.mjs';

export async function handleReceiver(request, { store, receiverSecret, now = Date.now }) {
  try {
    if (!receiverSecret || request.headers.get('x-webhook-secret') !== receiverSecret) return json(403, { error: 'Receiver authorization failed.' });
    if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
    const body = await request.json().catch(() => { throw new Problem(400, 'Request body must be valid JSON.'); });
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Problem(400, 'Invalid receiver payload.');
    const { deliveryId, eventKey, product, version, quantity } = body;
    if (typeof deliveryId !== 'string') throw new Problem(400, 'Delivery ID is required.');
    await store.receive(deliveryId, { eventKey, product, version, quantity }, now());
    return json(200, { ok: true });
  } catch (error) {
    const status = error instanceof Problem ? error.status : Number.isInteger(error?.status) ? error.status : 500;
    return json(status, { error: status === 500 ? 'Receiver could not apply the delivery.' : error.message });
  }
}
