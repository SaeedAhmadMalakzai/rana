import { Pool, PoolClient, QueryResultRow, types } from 'pg';

// int8 (COUNT/SUM) -> number. Values in this domain stay far below 2^53.
types.setTypeParser(20, (v) => Number.parseInt(v, 10));
// numeric -> number (GPS accuracy, areas). Money is stored as integers, never numeric floats.
types.setTypeParser(1700, (v) => Number.parseFloat(v));
// date -> 'YYYY-MM-DD' string; never a JS Date (avoids time-zone shifts).
types.setTypeParser(1082, (v) => v);

export type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export function createPool(connectionString: string, max = 10, onIdleError?: (err: Error) => void): Pool {
  const pool = new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 30_000,
    application_name: 'relief-ledger-api',
  });
  // An idle connection can drop (database restart, network). pg reports it on the pool;
  // without a listener Node would end the process. The pool replaces the connection on next use.
  pool.on('error', (err) => (onIdleError ? onIdleError(err) : process.stderr.write(`Database connection lost: ${err.message}\n`)));
  return pool;
}

const RETRYABLE = new Set(['40001', '40P01']); // serialization failure, deadlock
const MAX_TX_ATTEMPTS = 3;

/**
 * Runs `fn` in a transaction. Retries a bounded number of times on
 * serialization failures and deadlocks. No network calls inside `fn`.
 */
export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
  isolation: 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE' = 'READ COMMITTED',
  readOnly = false,
): Promise<T> {
  let attempt = 0;
  for (;;) {
    attempt += 1;
    const client = await pool.connect();
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${isolation}${readOnly ? ' READ ONLY' : ''}`);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      const code = (err as { code?: string }).code;
      if (code && RETRYABLE.has(code) && attempt < MAX_TX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 20 * attempt + Math.floor(Math.random() * 30)));
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }
}

/**
 * Runs independent queries together: in parallel on a pool, one after another
 * on a single client (inside a transaction a client runs one query at a time,
 * and pg 9 refuses overlapping calls).
 */
export async function parallel<T extends unknown[]>(db: Queryable, ...tasks: { [K in keyof T]: () => Promise<T[K]> }): Promise<T> {
  if (db instanceof Pool) return (await Promise.all(tasks.map((t) => t()))) as T;
  const out: unknown[] = [];
  for (const t of tasks) out.push(await t());
  return out as T;
}

export async function queryRows<T extends QueryResultRow>(db: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await db.query<T>(sql, params);
  return res.rows;
}

export async function queryOne<T extends QueryResultRow>(db: Queryable, sql: string, params: unknown[] = []): Promise<T | null> {
  const res = await db.query<T>(sql, params);
  return res.rows[0] ?? null;
}
