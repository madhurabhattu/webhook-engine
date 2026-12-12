import { openPostgres } from '../lib/database.mjs';

const db = await openPostgres(process.env.POSTGRES_URL || process.env.DATABASE_URL);
try {
  await db.migrate();
  console.log('Applied the Webhook Engine schema.');
} finally {
  await db.close();
}
