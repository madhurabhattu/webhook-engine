import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { openSqlite, openPostgres } from '../lib/database.mjs';
import { createStore } from '../lib/store.mjs';
import { routeRuns, json } from '../lib/http.mjs';
import { processRun } from '../lib/worker.mjs';
import { handleReceiver } from '../lib/receiver.mjs';

if (!process.env.POSTGRES_URL && !process.env.DATABASE_URL && (process.env.SQLITE_PATH ?? '.data/webhook.sqlite') !== ':memory:') await mkdir(dirname(process.env.SQLITE_PATH ?? '.data/webhook.sqlite'), { recursive: true });
const database = process.env.POSTGRES_URL || process.env.DATABASE_URL
  ? await openPostgres(process.env.POSTGRES_URL ?? process.env.DATABASE_URL)
  : await openSqlite(process.env.SQLITE_PATH ?? '.data/webhook.sqlite');
if (database.migrate) await database.migrate();
const store = createStore(database);
const port = Number(process.env.PORT ?? 3000);
const origin = process.env.WEBHOOK_RECEIVER_ORIGIN ?? `http://127.0.0.1:${port}`;
const secret = process.env.WEBHOOK_OPERATOR_SECRET ?? 'local-operator-secret';
const receiverSecret = process.env.WEBHOOK_RECEIVER_SECRET ?? 'local-receiver-secret';
const runWorker = (runId) => processRun({ store, runId, receiverOrigin: origin, receiverSecret,
  scheduleWake: (payload, options) => setTimeout(() => runWorker(payload.runId).catch(console.error), options.delaySeconds * 1000)
});
const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const request = new Request(`http://${req.headers.host ?? '127.0.0.1'}${req.url}`, {
      method: req.method,
      headers: req.headers,
      ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body })
    });
    let response;
    const path = new URL(request.url).pathname;
    if (path === '/' || path === '/index.html' || path === '/styles.css' || path === '/app.js') {
      const { readFile } = await import('node:fs/promises');
      const name = path === '/' ? 'index.html' : path.slice(1);
      const contentType = name.endsWith('.css') ? 'text/css' : name.endsWith('.js') ? 'text/javascript' : 'text/html';
      response = new Response(await readFile(new URL(`../public/${name}`, import.meta.url)), { headers: { 'content-type': `${contentType}; charset=utf-8` } });
    } else if (path === '/api/runs') {
      response = await routeRuns(request, { store, operatorSecret: secret,
        wake: async ({ runId }, { delaySeconds = 0 } = {}) => {
          setTimeout(() => runWorker(runId).catch((error) => console.error('Worker wake failed:', error.message)), delaySeconds * 1000);
        }
      });
    } else if (path === '/api/consumer') {
      const id = new URL(request.url).searchParams.get('runId');
      if (!id) response = json(400, { error: 'runId is required.' });
      else response = json(200, { outcomes: await runWorker(id) });
    } else if (path === '/api/receiver') {
      response = await handleReceiver(request, { store, receiverSecret });
    } else response = json(404, { error: 'Not found.' });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'The request could not be completed.' }));
    console.error(error);
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Webhook Engine listening on http://127.0.0.1:${port}`));
async function shutdown() { server.close(); await database.close(); }
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
