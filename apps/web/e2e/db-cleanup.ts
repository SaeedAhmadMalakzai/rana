import { execFileSync } from 'node:child_process';

// Removes what an e2e run wrote to the development database, by the run's own markers. Development
// only: it talks to the local Postgres container (E2E_DB_CONTAINER, default relief-ledger-db), to the
// database E2E_DB_NAME (default relief_ledger, for a run against a scratch copy), and is skipped
// with E2E_DB_CLEANUP=off. History tables (audit log, record events) are append-only
// by design and keep their rows.

const CONTAINER = process.env.E2E_DB_CONTAINER ?? 'relief-ledger-db';
const DB_NAME = process.env.E2E_DB_NAME ?? 'relief_ledger';
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(DB_NAME)) throw new Error('E2E_DB_NAME: unexpected database name');
const RUN_ID = /^[a-z0-9]{4,20}$/;
const EMAIL = /^[a-z0-9.@-]{3,120}$/i;

function psql(sql: string): string {
  return execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'relief_ledger', '-d', DB_NAME, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A'], {
    input: sql,
    encoding: 'utf8',
    timeout: 30_000,
  });
}

/**
 * The join e2e (decision 2): applicants `e2e-join-<run>-…@example.org`, organisations
 * `E2E Join … <run>`, their claims, deletion requests and notifications, invitations to such
 * addresses (the sign-in e2e invites one), the join requests of the run, and the join requests made
 * for `knownEmail` since `since` (an address that already has an account: nothing else is created for it).
 */
export function cleanJoinRun(run: string, knownEmail: string, since: Date): void {
  if (process.env.E2E_DB_CLEANUP === 'off') return;
  if (!RUN_ID.test(run) || !EMAIL.test(knownEmail)) throw new Error('cleanJoinRun: unexpected marker');
  const users = `SELECT id FROM users WHERE email LIKE 'e2e-join-${run}-%@example.org'`;
  const orgs = `SELECT id FROM organisations WHERE name LIKE 'E2E Join % ${run}'`;
  psql(`BEGIN;
DELETE FROM notifications WHERE (title LIKE '%E2E Join % ${run}%' OR body LIKE '%E2E Join % ${run}%');
DELETE FROM deletion_requests WHERE user_id IN (${users});
DELETE FROM org_claims WHERE user_id IN (${users}) OR org_id IN (${orgs});
DELETE FROM org_invitations WHERE email LIKE 'e2e-join-${run}-%@example.org';
DELETE FROM users WHERE id IN (${users});
DELETE FROM organisations WHERE id IN (${orgs});
DELETE FROM join_requests WHERE email LIKE 'e2e-join-${run}-%@example.org' OR (email = '${knownEmail}' AND created_at >= '${since.toISOString()}');
COMMIT;`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Accounts an e2e run created and then had deleted (anonymised as "Former member"): their deletion
 * requests, the administrators' notifications about them, any claim left, and the rows themselves.
 */
export function cleanUsers(ids: string[]): void {
  if (process.env.E2E_DB_CLEANUP === 'off' || ids.length === 0) return;
  if (!ids.every((id) => UUID.test(id))) throw new Error('cleanUsers: unexpected id');
  const list = ids.map((id) => `'${id}'`).join(',');
  psql(`BEGIN;
DELETE FROM notifications WHERE kind = 'account_deletion_requested' AND link LIKE ANY (SELECT '%' || id::text || '%' FROM deletion_requests WHERE user_id IN (${list}));
DELETE FROM deletion_requests WHERE user_id IN (${list});
DELETE FROM org_claims WHERE user_id IN (${list});
DELETE FROM users WHERE id IN (${list});
COMMIT;`);
}
