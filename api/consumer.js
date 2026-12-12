import { runtime, publishWake } from '../lib/runtime.mjs';
import { Problem } from '../lib/policy.mjs';
import { processRun } from '../lib/worker.mjs';
import { fromNodeRequest, toNodeResponse } from '../lib/http.mjs';

export default async function handler(req, res) {
  const { store } = await runtime();
  const request = await fromNodeRequest(req);
  try {
    const { handleCallback } = await import('@vercel/queue');
    const response = await handleCallback(async (message) => {
      const runId = message?.runId;
      if (typeof runId !== 'string') return;
      try {
        await processRun({ store, runId, scheduleWake: publishWake });
      } catch (error) {
        if (!(error instanceof Problem && error.status === 404)) throw error;
      }
    })(request);
    return toNodeResponse(response, res);
  } catch {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: 'The worker could not process this message.' }));
  }
}
