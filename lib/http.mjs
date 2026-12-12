import { Problem, assertId, validateSnapshot, MODES, RUN_LIFETIME_MS, MAX_ACTIVE_RUNS } from './policy.mjs';

export function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function fromNodeRequest(req) {
  const chunks = [];
  if (req.body !== undefined) {
    chunks.push(Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body)));
  } else {
    for await (const chunk of req) chunks.push(chunk);
  }
  return new Request(`https://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
    method: req.method ?? 'GET', headers: req.headers,
    ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: Buffer.concat(chunks) })
  });
}
export async function toNodeResponse(response, res) {
  res.statusCode = response.status;
  for (const [key, value] of response.headers) res.setHeader(key, value);
  res.end(Buffer.from(await response.arrayBuffer()));
}

export async function routeRuns(request, { store, wake = async () => {}, operatorSecret = '', now = Date.now }) {
  try {
    if (request.method === 'GET') {
      const id = assertId(new URL(request.url).searchParams.get('id'));
      return json(200, await store.view(id, now()));
    }
    if (request.method !== 'POST') return json(405, { error: 'Use GET or POST.' });
    const body = await request.json().catch(() => { throw new Problem(400, 'Request body must be valid JSON.'); });
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Problem(400, 'Request body must be a JSON object.');
    if (!body.id && !body.action) {
      const id = await store.createRun(now());
      return json(201, await store.view(id, now()));
    }
    const id = assertId(body.id);
    const action = body.action;
    const stamp = now();
    let invoke;
    if (action === 'pause') invoke = () => store.setOnline(id, false, stamp);
    else if (action === 'resume') invoke = () => store.setOnline(id, true, stamp);
    else if (action === 'seed') invoke = () => store.seed(id, stamp);
    else if (action === 'late') invoke = () => store.late(id, stamp);
    else if (action === 'replay') invoke = () => store.replay(id, body.deliveryId, stamp);
    else if (action === 'enqueue') {
      if (!operatorSecret || request.headers.get('authorization') !== `Bearer ${operatorSecret}`) throw new Problem(403, 'Operator authorization is required.');
      if (!MODES.includes(body.mode)) throw new Problem(400, 'Choose a supported delivery mode.');
      const snapshot = validateSnapshot(body.snapshot);
      invoke = () => store.enqueue(id, body.mode, snapshot, stamp);
    } else if (action === 'kick') {
      const due = await store.nextWake(id, stamp);
      if (due == null || due > stamp) throw new Problem(429, 'There is no work ready to wake yet.');
      invoke = async () => null;
    }
    else throw new Problem(400, 'Unknown run action.');

    // Publish before the mutation so a successful durable write can never be stranded by
    // a failed initial publish. This wake may be early; the consumer safely finds no work.
    const preWake = await wake({ runId: id }, { delaySeconds: 45 }).then(() => true, () => false);
    if (!preWake && action !== 'kick') throw new Problem(503, 'The queue is unavailable; no change was made.');
    await invoke();
    const postWake = await wake({ runId: id }).then(() => true, () => false);
    return json(200, { ...(await store.view(id, now())), ...(!postWake ? { wakePending: true } : {}) });
  } catch (error) {
    return json(error instanceof Problem ? error.status : 500, { error: error instanceof Problem ? error.message : 'The request could not be completed.' });
  }
}
