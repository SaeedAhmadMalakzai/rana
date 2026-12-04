/* Usage: pnpm --filter @relief-ledger/api migrate [--test]
 * Connects as the owner (MIGRATION_DATABASE_URL, else DATABASE_URL), applies new migrations,
 * then lets the application role sign in with the password in DATABASE_URL. */
import { env, migrationUrl } from '../config/env';
import { assertProjectDatabase, describeDatabaseUrl, prepareDatabase } from './migrate';
import { createPool } from './pool';

async function main(): Promise<void> {
  const e = env();
  const test = process.argv.includes('--test');
  const url = migrationUrl(test);
  if (!url) throw new Error(test ? 'DATABASE_URL_TEST is not set' : 'DATABASE_URL is not set');
  assertProjectDatabase(url);
  process.stdout.write(`Migrating ${describeDatabaseUrl(url)}\n`);
  const pool = createPool(url, 2);
  try {
    const res = await prepareDatabase(pool, test ? e.DATABASE_URL_TEST : e.DATABASE_URL);
    process.stdout.write(`Applied: ${res.applied.length ? res.applied.join(', ') : 'none'}; already applied: ${res.skipped.length}\n`);
    const role = {
      set: 'Application role: sign-in password set from DATABASE_URL',
      kept: 'Application role: already signs in with the password in DATABASE_URL',
      skipped: 'Application role: unchanged (DATABASE_URL does not use relief_ledger_app)',
    }[res.appRole];
    process.stdout.write(`${role}\n`);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
