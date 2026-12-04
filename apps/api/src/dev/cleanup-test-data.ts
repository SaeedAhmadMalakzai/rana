import { randomUUID } from 'node:crypto';
import { lstat, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { ClientBase } from 'pg';
import { audit } from '../common/audit';
import { env, Env, isLoopbackHost, storageRoot } from '../config/env';
import { queryOne, queryRows } from '../db/pool';
import { assertSafeKey } from '../uploads/storage';

/**
 * Development only (W-38): removes what tests and live checks left in the development
 * database, so its numbers match the design again, without anyone switching the history
 * triggers off by hand.
 *
 * In one transaction, as the owner role, it removes:
 *  - every non-demo delivery and promise (the demo seed writes only demo ones), with its
 *    history, lines, correction proposals and replies;
 *  - every non-demo upload, and after the commit its file, plus files under uploads/ that
 *    have no row and are older than 10 minutes (an upload writes its file before its row);
 *  - bulk uploads, join requests and deletion requests (no seed writes them);
 *  - applications nobody decided whose applicant the seed did not create: the claim, the
 *    account and the organisation created only for it;
 *  - notifications the seed did not write, and the reminder marks the jobs put on demo
 *    promises before W-37;
 *  - every session, sign-in code, wrong-code counter and reset link (no seed writes them):
 *    everyone is signed out, and the hourly sign-in limits start again.
 *
 * The bypass: delivery and promise history is append-only (decision 9). This command, and
 * nothing else, switches the two row triggers off inside its transaction, removes the
 * history of the test rows and switches them on again before the commit. ALTER TABLE is
 * transactional and holds the table lock, so other sessions wait and never see them off.
 * One audit row (dev.cleanup_test_data) records each run that changed something.
 *
 * Rows written by a seed have fixed ids (uuid v5 from SEED_NAMESPACE, version digit 5);
 * the API's rows get gen_random_uuid() (v4). That is how seeded notifications and accounts
 * are told apart from the others.
 *
 * Not undone, only counted (`kept`): changes made to demo rows since the seed, and non-demo
 * assessments, assessment requests, villages, invitations, accounts and organisations.
 * Reseed for those.
 */

/** Files younger than this are left alone. */
export const ORPHAN_MIN_AGE_MS = 10 * 60_000;

/** Ids written by a seed: uuid v5 (common/ids.ts seedId). */
const SEEDED = (column: string): string => `substr(${column}::text, 15, 1) = '5'`;

export interface CleanupResult {
  applied: boolean;
  seededAt: string;
  removed: Record<string, number>;
  kept: Record<string, number>;
  files: { rowFiles: number; orphans: string[]; removed: number; missing: number; failed: string[] };
}

/** Why the command must not run with this configuration, or null. */
export function cleanupRefusal(e: Pick<Env, 'NODE_ENV'>, url: string | undefined): string | null {
  if (e.NODE_ENV !== 'development') return 'dev:cleanup-test-data runs only with NODE_ENV=development.';
  if (!url) return 'MIGRATION_DATABASE_URL (or DATABASE_URL) is not set.';
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return 'The database URL is not valid.';
  }
  if (!isLoopbackHost(host)) return 'dev:cleanup-test-data only works on a database on this machine (localhost).';
  return null;
}

/**
 * Runs the cleanup on `client` (connected as the table owner). Without `apply` the same
 * statements run and are rolled back, so the counts are exact and nothing changes.
 */
export async function cleanupTestData(client: ClientBase, opts: { apply: boolean; storageDir?: string; now?: Date }): Promise<CleanupResult> {
  // The CLI checks for development; this stops any other caller in production.
  if (env().NODE_ENV === 'production') throw new Error('dev:cleanup-test-data never runs when NODE_ENV=production.');
  const root = path.resolve(opts.storageDir ?? storageRoot());
  const now = opts.now ?? new Date();
  const removed: Record<string, number> = {};
  let kept: Record<string, number> = {};
  let seededAt: Date;
  let rowFiles: string[] = [];
  let orphans: string[] = [];

  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL lock_timeout = '5s'`);
    // Not while a seed runs (it holds the same lock), and one cleanup at a time.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('relief-ledger:seed'))`);
    const meta = await queryOne<{ seeded: Date | null }>(client, `SELECT (value #>> '{}')::timestamptz AS seeded FROM app_meta WHERE key = 'demo_seeded_at'`);
    if (!meta?.seeded) throw new Error('This database has no demo seed (app_meta demo_seeded_at), so there is no demo state to return to.');
    seededAt = meta.seeded;
    kept = await keptCounts(client, seededAt);

    const run = async (name: string, sql: string, params: unknown[] = []): Promise<void> => {
      removed[name] = (await client.query(sql, params)).rowCount ?? 0;
    };
    const cascaded = await queryOne<{ lines: number; corrections: number; replies: number }>(
      client,
      `SELECT (SELECT count(*)::int FROM distribution_lines x JOIN distributions d ON d.id = x.distribution_id WHERE NOT d.is_demo) AS lines,
              (SELECT count(*)::int FROM distribution_corrections x JOIN distributions d ON d.id = x.distribution_id WHERE NOT d.is_demo) AS corrections,
              (SELECT count(*)::int FROM distribution_replies x JOIN distributions d ON d.id = x.distribution_id WHERE NOT d.is_demo) AS replies`,
    );

    // The documented bypass (see above). Switched on again before anything else runs.
    await client.query('ALTER TABLE distribution_events DISABLE TRIGGER distribution_events_append_only');
    await client.query('ALTER TABLE pledge_events DISABLE TRIGGER pledge_events_append_only');
    await run('deliveryHistory', `DELETE FROM distribution_events WHERE distribution_id IN (SELECT id FROM distributions WHERE NOT is_demo)`);
    await run('promiseHistory', `DELETE FROM pledge_events WHERE pledge_id IN (SELECT id FROM pledges WHERE NOT is_demo)`);
    await client.query('ALTER TABLE distribution_events ENABLE TRIGGER distribution_events_append_only');
    await client.query('ALTER TABLE pledge_events ENABLE TRIGGER pledge_events_append_only');

    await run('deliveries', `DELETE FROM distributions WHERE NOT is_demo`);
    removed.deliveryLines = cascaded?.lines ?? 0;
    removed.correctionProposals = cascaded?.corrections ?? 0;
    removed.replies = cascaded?.replies ?? 0;
    await run('promises', `DELETE FROM pledges WHERE NOT is_demo`);
    rowFiles = (await queryRows<{ storage_key: string }>(client, `DELETE FROM uploads WHERE NOT is_demo RETURNING storage_key`)).map((r) => r.storage_key);
    removed.uploads = rowFiles.length;
    await run('bulkUploads', `DELETE FROM bulk_uploads`);
    await run('notifications', `DELETE FROM notifications WHERE NOT ${SEEDED('id')}`);
    await run(
      'demoPromiseReminderMarks',
      `UPDATE pledges SET due_reminded_at = NULL, overdue_reminded_at = NULL WHERE is_demo AND (due_reminded_at IS NOT NULL OR overdue_reminded_at IS NOT NULL)`,
    );
    await run('deletionRequests', `DELETE FROM deletion_requests`);
    await run('joinRequests', `DELETE FROM join_requests`);
    await run('sessions', `DELETE FROM refresh_tokens`);
    await run('signInCodes', `DELETE FROM auth_challenges`);
    await run('wrongCodeCounters', `DELETE FROM auth_failures`);
    await run('resetLinks', `DELETE FROM password_resets`);

    // Applications nobody decided, as a rejection would remove them (claim, account, new organisation).
    const claims = await queryRows<{ user_id: string; org_id: string; kind: string }>(
      client,
      `DELETE FROM org_claims c USING users u
        WHERE u.id = c.user_id AND c.status = 'pending' AND u.role = 'applicant' AND NOT ${SEEDED('u.id')}
        RETURNING c.user_id, c.org_id, c.kind`,
    );
    removed.applications = claims.length;
    await run('applicantAccounts', `DELETE FROM users WHERE id = ANY($1::uuid[]) AND role = 'applicant'`, [claims.map((c) => c.user_id)]);
    await run(
      'applicationOrganisations',
      `DELETE FROM organisations o
        WHERE o.id = ANY($1::uuid[]) AND o.status = 'pending' AND NOT ${SEEDED('o.id')}
          AND NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = o.id) AND NOT EXISTS (SELECT 1 FROM org_claims c WHERE c.org_id = o.id)`,
      [claims.filter((c) => c.kind === 'new').map((c) => c.org_id)],
    );

    const triggers = await queryRows<{ tgname: string; tgenabled: string }>(
      client,
      `SELECT tgname, tgenabled FROM pg_trigger WHERE tgname IN ('distribution_events_append_only', 'pledge_events_append_only')`,
    );
    if (triggers.length !== 2 || triggers.some((t) => t.tgenabled !== 'O')) throw new Error('The append-only triggers are not both on; nothing was changed.');

    const known = new Set((await queryRows<{ storage_key: string }>(client, `SELECT storage_key FROM uploads`)).map((r) => r.storage_key));
    const removing = new Set(rowFiles);
    orphans = (await filesUnder(root, 'uploads', now)).filter((key) => !known.has(key) && !removing.has(key));

    const changed = Object.values(removed).some((n) => n > 0) || orphans.length > 0;
    if (opts.apply && changed) {
      await audit(client, null, { ip: null, requestId: `dev-cleanup-${randomUUID()}`, userAgent: 'dev:cleanup-test-data' }, 'dev.cleanup_test_data', 'database', null, null, {
        seededAt: seededAt.toISOString(),
        removed,
        files: { rowFiles: rowFiles.length, orphans: orphans.length },
        appendOnlyBypass: ['distribution_events_append_only', 'pledge_events_append_only'],
      });
    }
    await client.query(opts.apply ? 'COMMIT' : 'ROLLBACK');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  }

  // Files go after the rows are gone (a file without a row is unreachable; a row without a file would 404).
  const files = { rowFiles: rowFiles.length, orphans, removed: 0, missing: 0, failed: [] as string[] };
  if (opts.apply) {
    for (const key of [...rowFiles, ...orphans]) {
      const outcome = await removeFile(root, key);
      if (outcome === 'removed') files.removed += 1;
      else if (outcome === 'missing') files.missing += 1;
      else files.failed.push(key);
    }
  }
  return { applied: opts.apply, seededAt: seededAt.toISOString(), removed, kept, files };
}

/** What the command leaves: changes to demo rows since the seed and non-demo rows it does not own. */
async function keptCounts(client: ClientBase, seededAt: Date): Promise<Record<string, number>> {
  const r = await queryOne<Record<string, number>>(
    client,
    `SELECT (SELECT count(*)::int FROM distributions WHERE is_demo AND updated_at > $1) AS "demoDeliveriesChanged",
            (SELECT count(*)::int FROM pledges WHERE is_demo AND updated_at > $1) AS "demoPromisesChanged",
            (SELECT count(*)::int FROM distribution_events e JOIN distributions d ON d.id = e.distribution_id WHERE d.is_demo AND e.at > $1) AS "demoDeliveryEvents",
            (SELECT count(*)::int FROM distribution_corrections x JOIN distributions d ON d.id = x.distribution_id WHERE d.is_demo AND x.created_at > $1) AS "demoCorrectionProposals",
            (SELECT count(*)::int FROM distribution_replies x JOIN distributions d ON d.id = x.distribution_id WHERE d.is_demo AND x.at > $1) AS "demoReplies",
            (SELECT count(*)::int FROM assessments WHERE NOT is_demo) AS "assessments",
            (SELECT count(*)::int FROM assessment_requests WHERE NOT is_demo) AS "assessmentRequests",
            (SELECT count(*)::int FROM places WHERE NOT is_demo AND source = 'field') AS "fieldVillages",
            (SELECT count(*)::int FROM org_invitations WHERE NOT is_demo) AS "invitations",
            (SELECT count(*)::int FROM users WHERE NOT ${SEEDED('id')} AND role <> 'applicant') AS "accounts",
            (SELECT count(*)::int FROM organisations WHERE NOT ${SEEDED('id')} AND status <> 'pending') AS "organisations"`,
    [seededAt],
  );
  return r ?? {};
}

/** Regular files under root/dir, as storage keys, older than ORPHAN_MIN_AGE_MS. Links are not followed. */
async function filesUnder(root: string, dir: string, now: Date): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string, depth: number): Promise<void> => {
    if (depth > 4) return;
    let entries: string[];
    try {
      entries = await readdir(path.join(root, rel));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const name of entries.sort()) {
      const key = `${rel}/${name}`;
      const st = await lstat(path.join(root, key));
      if (st.isDirectory()) await walk(key, depth + 1);
      else if (st.isFile() && now.getTime() - st.mtimeMs >= ORPHAN_MIN_AGE_MS) out.push(key);
    }
  };
  await walk(dir, 0);
  return out;
}

async function removeFile(root: string, key: string): Promise<'removed' | 'missing' | 'failed'> {
  try {
    assertSafeKey(key);
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) return 'failed';
    await unlink(full);
    return 'removed';
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'failed';
  }
}
