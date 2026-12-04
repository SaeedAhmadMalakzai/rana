import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { API_ROOT } from '../config/env';

export const MIGRATIONS_DIR = path.join(API_ROOT, 'migrations');

/** A file whose first line is this runs outside a transaction (for CREATE INDEX CONCURRENTLY). */
export const NO_TRANSACTION_MARKER = '-- migrate:no-transaction';

/** The role the API connects as (decision 9). Migrations and seeds run as the owner. */
export const APP_ROLE = 'relief_ledger_app';

const LOCK_KEY = 'relief-ledger:migrations';
/** A migration that waits longer than this for a table lock stops instead of blocking every query on the table (DB-15). */
const LOCK_TIMEOUT = '5s';

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export function migrationFiles(dir = MIGRATIONS_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort();
}

/**
 * Compares the folder with what the database has applied (DB-15): every applied file must
 * still be in the folder, and a new file must sort after the last applied one. Exported for tests.
 */
export function migrationProblems(files: string[], applied: string[]): string[] {
  const present = new Set(files);
  const done = new Set(applied);
  const last = [...applied].sort().at(-1);
  const problems: string[] = [];
  for (const name of [...applied].sort()) if (!present.has(name)) problems.push(`Migration ${name} was applied but its file is missing.`);
  for (const file of files) {
    if (!done.has(file) && last !== undefined && file < last) problems.push(`Migration ${file} sorts before ${last}, which is already applied. Give it a later number.`);
  }
  return problems;
}

/**
 * Statements of a no-transaction file: split at a semicolon that ends a line. Such files
 * hold plain statements (CREATE INDEX CONCURRENTLY and the like), never function bodies.
 */
export function splitStatements(sql: string): string[] {
  return sql
    .split(/;[ \t]*(?:--[^\n]*)?\r?\n|;[ \t]*$/)
    .map((s) => s.replace(/^\s*--[^\n]*$/gm, '').trim())
    .filter(Boolean);
}

/**
 * Applies plain SQL migrations in file-name order, each recorded with a SHA-256 checksum.
 * Migrations are append-only: a changed checksum, a missing applied file or a new file
 * that sorts before the last applied one stops the run. Each file runs in its own
 * transaction unless it starts with the no-transaction marker. One runner at a time.
 */
export async function runMigrations(pool: Pool, dir = MIGRATIONS_DIR): Promise<MigrationResult> {
  const client = await pool.connect();
  let locked = false;
  try {
    // The lock comes first, so two runners on an empty database cannot race on the bookkeeping table.
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK_KEY]);
    locked = true;
    // An index build may take long; waiting for a lock may not (DB-15).
    await client.query('SET statement_timeout = 0');
    await client.query(`SET lock_timeout = '${LOCK_TIMEOUT}'`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       text PRIMARY KEY,
        checksum   text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const done = new Map(
      (await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations')).rows.map((r) => [r.name, r.checksum]),
    );
    const files = migrationFiles(dir);
    const problems = migrationProblems(files, [...done.keys()]);
    if (problems.length) throw new Error(problems.join(' '));

    const result: MigrationResult = { applied: [], skipped: [] };
    for (const file of files) {
      const sql = readFileSync(path.join(dir, file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const prior = done.get(file);
      if (prior) {
        if (prior !== checksum) throw new Error(`Migration ${file} was changed after it was applied. Add a new migration instead.`);
        result.skipped.push(file);
        continue;
      }
      if (sql.trimStart().startsWith(NO_TRANSACTION_MARKER)) {
        try {
          for (const statement of splitStatements(sql)) await client.query(statement);
        } catch (err) {
          throw new Error(`Migration ${file} failed outside a transaction: ${(err as Error).message}. Check what it already changed before running it again.`);
        }
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum]);
        result.applied.push(file);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum]);
        await client.query('COMMIT');
        result.applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
    }
    return result;
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
    // The session settings above must not reach later users of the pool.
    client.release(true);
  }
}

/**
 * A SCRAM-SHA-256 verifier for a password, in the form Postgres stores. Sending the
 * verifier instead of the password keeps the password out of server logs.
 */
export function scramVerifier(password: string, salt: Buffer = randomBytes(16), iterations = 4096): string {
  const salted = pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

/**
 * Lets the application role sign in with the password in the API's database URL
 * (decision 9). Nothing is printed or logged. Skipped when that URL is not the
 * application role's or carries no password. Left alone ('kept') when the role
 * already signs in with that password: nothing to change, and a host that takes
 * no pre-hashed passwords (Neon) works once its owner has set the password there.
 */
export async function setAppRolePassword(pool: Pool, appUrl: string | undefined): Promise<AppRoleResult> {
  if (!appUrl) return 'skipped';
  const u = new URL(appUrl);
  if (decodeURIComponent(u.username) !== APP_ROLE || !u.password) return 'skipped';
  if (await signsIn(appUrl)) return 'kept';
  const password = decodeURIComponent(u.password);
  // Postgres prepares passwords with SASLprep; plain printable ASCII is unchanged by it.
  if (!/^[\x21-\x7e]{16,}$/.test(password)) throw new Error(`The ${APP_ROLE} password in the database URL must be 16+ printable ASCII characters without spaces.`);
  const statement = await pool.query<{ q: string }>(`SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS q`, [APP_ROLE, scramVerifier(password)]);
  await pool.query(statement.rows[0]!.q);
  return 'set';
}

export type AppRoleResult = 'set' | 'kept' | 'skipped';

/** True when a connection with this URL is accepted. */
async function signsIn(url: string): Promise<boolean> {
  const probe = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 });
  probe.on('error', () => undefined);
  try {
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => undefined);
  }
}

/** Migrations, then the application role's password: what the CLIs and the e2e setup run as the owner. */
export async function prepareDatabase(pool: Pool, appUrl: string | undefined, dir = MIGRATIONS_DIR): Promise<MigrationResult & { appRole: AppRoleResult }> {
  const result = await runMigrations(pool, dir);
  return { ...result, appRole: await setAppRolePassword(pool, appUrl) };
}

/** host:port/db for logs, never the password. */
export function describeDatabaseUrl(url: string): string {
  const u = new URL(url);
  return `${u.username ? `${decodeURIComponent(u.username)}@` : ''}${u.hostname}:${u.port || '5432'}/${u.pathname.replace(/^\//, '')}`;
}

export function assertProjectDatabase(url: string): void {
  const db = new URL(url).pathname.replace(/^\//, '');
  if (!db.startsWith('relief_ledger')) {
    throw new Error(`Refusing to run: database "${db}" does not look like a ReliefLedger database (expected relief_ledger*)`);
  }
}
