/**
 * e2e global setup: recreate the test database (it belongs to the tests and
 * never holds anything else), migrate and seed it as the owner, and let the
 * application role sign in. The API under test then connects as that role
 * (DATABASE_URL_TEST). The dev database is not touched.
 */
import { Client } from 'pg';
import { isDatabaseDown } from '../src/common/problem.filter';
import { env, migrationUrl } from '../src/config/env';
import { assertProjectDatabase, prepareDatabase } from '../src/db/migrate';
import { createPool } from '../src/db/pool';
import { runSeed } from '../src/seed/seed';

export default async function globalSetup(): Promise<void> {
  try {
    await prepareTestDatabase();
  } catch (err) {
    if (!isDatabaseDown(err)) throw err;
    throw new Error('e2e tests cannot reach the test database. Start it with `pnpm db:up` from the repository root, then run the tests again.');
  }
}

async function prepareTestDatabase(): Promise<void> {
  process.env.NODE_ENV = 'test';
  process.env.STORAGE_DIR = './storage/e2e';
  const e = env();
  const url = e.DATABASE_URL_TEST;
  const ownerUrl = migrationUrl(true);
  if (!url || !ownerUrl) throw new Error('DATABASE_URL_TEST must be set for e2e tests');
  assertProjectDatabase(url);
  assertProjectDatabase(ownerUrl);
  const target = new URL(url);
  const dbName = decodeURIComponent(target.pathname.slice(1));
  if (!/^relief_ledger_test[a-z0-9_]*$/.test(dbName)) throw new Error(`Refusing to reset ${dbName}: e2e tests only reset a relief_ledger_test database`);
  if (new URL(ownerUrl).pathname !== target.pathname) throw new Error('MIGRATION_DATABASE_URL_TEST must name the same database as DATABASE_URL_TEST');
  if (e.DATABASE_URL && new URL(e.DATABASE_URL).pathname === target.pathname) throw new Error('DATABASE_URL_TEST must differ from DATABASE_URL');

  if (process.env.E2E_REUSE_DB !== '1') {
    const admin = new URL(ownerUrl);
    admin.pathname = '/postgres';
    const c = new Client({ connectionString: admin.toString() });
    await c.connect();
    try {
      await c.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [dbName]);
      await c.query(`DROP DATABASE IF EXISTS "${dbName}"`);
      await c.query(`CREATE DATABASE "${dbName}"`);
    } finally {
      await c.end();
    }
  }
  const pool = createPool(ownerUrl, 2);
  try {
    await prepareDatabase(pool, url);
    await runSeed(pool, e.SEED_PASSWORD ?? 'test-password-0123456789', () => undefined);
  } finally {
    await pool.end();
  }
}
