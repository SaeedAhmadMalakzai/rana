/*
 * Usage (from the repository root):
 *   pnpm --filter @relief-ledger/api seed:reference [--test]   reference data only; allowed in production
 *   pnpm --filter @relief-ledger/api seed:demo [--test]        reference and demo data; development only
 *   pnpm --filter @relief-ledger/api seed [--test]             same as seed:demo
 * Migrations run first. Both connect as the owner (MIGRATION_DATABASE_URL, else DATABASE_URL).
 */
import { env, migrationUrl } from '../config/env';
import { assertProjectDatabase, describeDatabaseUrl, prepareDatabase } from '../db/migrate';
import { createPool } from '../db/pool';
import { demoSeedRefusal, runReferenceSeed, runSeed } from './seed';

async function main(): Promise<void> {
  const e = env();
  const test = process.argv.includes('--test');
  const referenceOnly = process.argv.includes('--reference');
  const url = migrationUrl(test);
  if (!url) throw new Error(test ? 'DATABASE_URL_TEST is not set' : 'DATABASE_URL is not set');
  assertProjectDatabase(url);
  if (!referenceOnly) {
    const refusal = demoSeedRefusal(e, url);
    if (refusal) throw new Error(refusal);
  }
  process.stdout.write(`Seeding ${referenceOnly ? 'reference data' : 'reference and demo data'} into ${describeDatabaseUrl(url)}\n`);
  const pool = createPool(url, 2);
  const started = Date.now();
  const log = (m: string): void => {
    process.stdout.write(`  ${m}\n`);
  };
  try {
    const prepared = await prepareDatabase(pool, test ? e.DATABASE_URL_TEST : e.DATABASE_URL);
    if (prepared.applied.length) log(`migrations applied: ${prepared.applied.join(', ')}`);
    if (referenceOnly) await runReferenceSeed(pool, log);
    else await runSeed(pool, e.SEED_PASSWORD!, log);
    process.stdout.write(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s\n`);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
