import { openPostgres } from './database.mjs';
import { createStore } from './store.mjs';

let pending;
export function runtime() {
  if (!pending) pending = (async () => {
    const database = await openPostgres(process.env.POSTGRES_URL ?? process.env.DATABASE_URL);
    return { database, store: createStore(database) };
  })();
  return pending;
}

export async function publishWake(payload, { delaySeconds = 0 } = {}) {
  const { send } = await import('@vercel/queue');
  await send('delivery-wakeup', payload, { delaySeconds, retentionSeconds: 604800 });
}
