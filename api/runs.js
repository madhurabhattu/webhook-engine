import { routeRuns, fromNodeRequest, toNodeResponse } from '../lib/http.mjs';
import { publishWake, runtime } from '../lib/runtime.mjs';

export default async function handler(req, res) {
  const { store } = await runtime();
  try {
    const response = await routeRuns(await fromNodeRequest(req), { store, wake: publishWake, operatorSecret: process.env.WEBHOOK_OPERATOR_SECRET ?? '' });
    await toNodeResponse(response, res);
  } catch { res.statusCode = 500; res.end(JSON.stringify({ error: 'The request could not be completed.' })); }
}
