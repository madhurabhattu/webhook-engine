import { readFile } from 'node:fs/promises';

const schema = new URL('../db/schema.sql', import.meta.url);

function sqliteExecutor(database) {
  return {
    async query(sql, args = []) {
      const statement = database.prepare(sql);
      if (/^\s*(SELECT|WITH)\b/i.test(sql)) return statement.all(...args);
      statement.run(...args);
      return [];
    }
  };
}

export async function openSqlite(file = ':memory:') {
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(file);
  database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  database.exec(await readFile(schema, 'utf8'));
  let next = Promise.resolve();
  return {
    dialect: 'sqlite',
    transaction(work) {
      const result = next.then(async () => {
        database.exec('BEGIN IMMEDIATE');
        try {
          const data = await work(sqliteExecutor(database));
          database.exec('COMMIT');
          return data;
        } catch (error) {
          database.exec('ROLLBACK');
          throw error;
        }
      });
      next = result.catch(() => {});
      return result;
    },
    async close() {
      await next;
      database.close();
    }
  };
}

export async function openPostgres(connectionString, { ssl } = {}) {
  if (!connectionString) throw new Error('Configure POSTGRES_URL or DATABASE_URL before opening PostgreSQL.');
  const { Pool } = (await import('pg')).default;
  const pool = new Pool({
    connectionString,
    ssl,
    max: 4,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 5_000
  });
  pool.on('error', (error) => console.error('PostgreSQL idle connection error:', error.code ?? error.name));
  return {
    dialect: 'postgres',
    async migrate() {
      // Execute the small, idempotent migration as a single transaction.
      await pool.query(await readFile(schema, 'utf8'));
    },
    async transaction(work, consistentRead = false) {
      const client = await pool.connect();
      try {
        await client.query(consistentRead ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
        const value = await work({
          async query(sql, args = []) {
            let index = 0;
            // The store uses question marks only as bound-parameter placeholders.
            const bound = sql.replace(/\?/g, () => '$' + ++index);
            return (await client.query(bound, args)).rows;
          }
        });
        await client.query('COMMIT');
        return value;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end()
  };
}
