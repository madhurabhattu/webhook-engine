import { runtime } from '../lib/runtime.mjs';
import { fromNodeRequest, toNodeResponse } from '../lib/http.mjs';
import { handleReceiver } from '../lib/receiver.mjs';

export default async function handler(req, res) {
  try {
    const request = await fromNodeRequest(req);
    const { store } = await runtime();
    return toNodeResponse(await handleReceiver(request, { store, receiverSecret: process.env.WEBHOOK_RECEIVER_SECRET ?? '' }), res);
  } catch (error) {
    return toNodeResponse(new Response(JSON.stringify({ error: 'Receiver could not apply the delivery.' }), { status: 500, headers: { 'content-type': 'application/json' } }), res);
  }
}
