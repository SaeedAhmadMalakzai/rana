/*
 * Usage (from the repository root), development only:
 *   pnpm --filter @relief-ledger/api dev:cleanup-test-data          lists what would be removed; changes nothing
 *   pnpm --filter @relief-ledger/api dev:cleanup-test-data --yes    removes it (one transaction, then the files)
 * Refuses unless NODE_ENV=development and the database is on this machine. Connects as the
 * owner (MIGRATION_DATABASE_URL, else DATABASE_URL). What it removes: src/dev/cleanup-test-data.ts.
 */
import { env, migrationUrl } from '../config/env';
import { assertProjectDatabase, describeDatabaseUrl } from '../db/migrate';
import { createPool } from '../db/pool';
import { cleanupRefusal, cleanupTestData, CleanupResult } from './cleanup-test-data';

function print(result: CleanupResult, where: string): void {
  const out: string[] = [`${result.applied ? 'Removed from' : 'Would remove from'} ${where} (demo seeded at ${result.seededAt}):`];
  for (const [name, n] of Object.entries(result.removed)) out.push(`  ${name.padEnd(28)} ${n}`);
  out.push(`  ${'files of removed uploads'.padEnd(28)} ${result.files.rowFiles}`);
  out.push(`  ${'files without a row'.padEnd(28)} ${result.files.orphans.length}`);
  for (const key of result.files.orphans) out.push(`    ${key}`);
  out.push('Left as they are (reseed to reset them):');
  for (const [name, n] of Object.entries(result.kept)) out.push(`  ${name.padEnd(28)} ${n}`);
  if (result.applied) {
    out.push(`Files: ${result.files.removed} removed, ${result.files.missing} already gone, ${result.files.failed.length} failed.`);
    for (const key of result.files.failed) out.push(`  could not remove ${key}`);
    out.push('An audit row (dev.cleanup_test_data) records the run when it changed something.');
  } else {
    out.push('Dry run: nothing was changed. Run again with --yes to remove these.');
  }
  process.stdout.write(`${out.join('\n')}\n`);
}

async function main(): Promise<void> {
  const e = env();
  const url = migrationUrl(false);
  const refusal = cleanupRefusal(e, url);
  if (refusal) throw new Error(refusal);
  assertProjectDatabase(url!);
  const pool = createPool(url!, 1);
  try {
    const client = await pool.connect();
    try {
      print(await cleanupTestData(client, { apply: process.argv.includes('--yes') }), describeDatabaseUrl(url!));
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`dev:cleanup-test-data failed, nothing was changed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
