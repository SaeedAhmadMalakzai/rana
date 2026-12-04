import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { queryOne, queryRows } from '../db/pool';
import { Mailer, oneLine } from '../auth/mailer';
import { appToday, pledgeExpiryCutoff } from '../common/clock';
import { IDEMPOTENCY_KEEP_DAYS } from '../common/idempotency';
import { kabulToday } from '../common/time';
import { env } from '../config/env';
import { pledgeEvent, SYSTEM_ACTOR } from '../ledger/ledger.repo';
import { DEFAULT_SETTINGS, notify, orgAdminIds } from '../notifications/notifications.service';
import { UploadsService } from '../uploads/uploads.service';

/**
 * In-process job runner (decision 12). Every JOB_INTERVAL_MS one API instance (a
 * Postgres advisory lock decides which) runs the jobs below in order and records
 * each run in job_runs. Jobs are idempotent and work in small batches, so a run
 * that stops halfway is finished by the next one. Mail is sent outside any
 * transaction. Tests set JOBS_ENABLED=false and call the jobs directly.
 *
 * Clocks (decision 10, W-37): business dates (due soon, overdue, expiry) come from the
 * application clock, which is the pinned demo day (GET /meta asOf) while DEMO_AS_OF is
 * set. Retention, digests and the run log use the real clock. The demo data is a fixed
 * picture of the demo day: the jobs never change demo pledges or write notes about them.
 */

export const JOB_INTERVAL_MS = 15 * 60_000;
const FIRST_RUN_DELAY_MS = 30_000;
const BATCH = 500;
/** "Due soon" reminders go out this many days before expectedBy. */
export const DUE_SOON_DAYS = 3;
/** Sign-in rows (sessions, codes, resets, applications) are kept at most this long. */
export const AUTH_RETENTION_DAYS = 90;
const DIGEST_MAX_ITEMS = 20;
/** One digest per user per day; a little under 24 h so a fixed daily run time does not drift a day. */
const DIGEST_MIN_HOURS = 20;
const LOCK_KEY = 'relief-ledger:jobs';

export type JobName = 'expire-pledges' | 'pledge-reminders' | 'digests' | 'purge-uploads' | 'purge-auth';
type JobResult = Record<string, number>;

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Jobs');
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly db: DbService,
    private readonly uploads: UploadsService,
    private readonly mailer: Mailer,
  ) {}

  onApplicationBootstrap(): void {
    if (!env().JOBS_ENABLED) return;
    this.first = setTimeout(() => void this.tick(), FIRST_RUN_DELAY_MS);
    this.timer = setInterval(() => void this.tick(), JOB_INTERVAL_MS);
    this.first.unref();
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  private jobs(): [JobName, () => Promise<JobResult>][] {
    return [
      ['expire-pledges', async () => ({ expired: await this.expirePledges() })],
      ['pledge-reminders', () => this.pledgeReminders()],
      ['digests', () => this.digests()],
      ['purge-uploads', async () => ({ removed: await this.uploads.purgeUnattached(BATCH) })],
      ['purge-auth', () => this.purgeAuth()],
    ];
  }

  /** One pass of every job, unless another instance holds the lock. Returns what each job did. */
  async tick(): Promise<Partial<Record<JobName, JobResult | { error: string }>> | null> {
    if (this.busy) return null;
    this.busy = true;
    const client = await this.db.pool.connect();
    try {
      const got = await queryOne<{ ok: boolean }>(client, `SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [LOCK_KEY]);
      if (!got?.ok) return null;
      const out: Partial<Record<JobName, JobResult | { error: string }>> = {};
      try {
        for (const [name, run] of this.jobs()) out[name] = await this.runJob(name, run);
      } finally {
        await client.query(`SELECT pg_advisory_unlock(hashtext($1))`, [LOCK_KEY]);
      }
      return out;
    } finally {
      client.release();
      this.busy = false;
    }
  }

  /** Runs one job and records it; a failing job is logged and does not stop the others. */
  async runJob(name: JobName, run: () => Promise<JobResult>): Promise<JobResult | { error: string }> {
    const day = kabulToday();
    await this.db.pool.query(
      `INSERT INTO job_runs (job, day) VALUES ($1, $2) ON CONFLICT (job, day) DO UPDATE SET started_at = now(), finished_at = NULL, error = NULL`,
      [name, day],
    );
    try {
      const result = await run();
      await this.db.pool.query(`UPDATE job_runs SET finished_at = now(), result = $3::jsonb WHERE job = $1 AND day = $2`, [name, day, JSON.stringify(result)]);
      if (Object.values(result).some((n) => n > 0)) this.log.log({ job: name, ...result }, 'job done');
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 300) : 'error';
      this.log.error({ job: name, err: message }, 'job failed');
      await this.db.pool.query(`UPDATE job_runs SET finished_at = now(), error = $3 WHERE job = $1 AND day = $2`, [name, day, message]).catch(() => undefined);
      return { error: message };
    }
  }

  /**
   * Open pledges whose expectedBy is more than 14 days past (decision 10) become expired,
   * with a pledge event by the system and a note to the organisation. The grid already
   * leaves them out on read; this makes the status say so. Demo pledges keep their status.
   */
  async expirePledges(): Promise<number> {
    const cutoff = pledgeExpiryCutoff();
    let total = 0;
    for (;;) {
      const n = await this.db.tx(async (tx) => {
        const rows = await queryRows<{ id: string; org_id: string; reference: string; item_code: string; expected_by: string; created_by: string | null }>(
          tx,
          `WITH due AS (
             SELECT id FROM pledges WHERE status = 'open' AND NOT is_demo AND expected_by IS NOT NULL AND expected_by < $1::date
              ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED)
           UPDATE pledges p SET status = 'expired', expired_at = now() FROM due WHERE p.id = due.id
           RETURNING p.id, p.org_id, p.reference, p.item_code, p.expected_by::text, p.created_by`,
          [cutoff, BATCH],
        );
        for (const r of rows) await pledgeEvent(tx, r.id, SYSTEM_ACTOR, 'expired', [{ field: 'status', from: 'open', to: 'expired' }]);
        for (const [orgId, list] of groupBy(rows, (r) => r.org_id)) {
          await notify(tx, [...(await orgAdminIds(tx, orgId)), ...list.map((r) => r.created_by)], {
            kind: 'pledge_expired',
            title: list.length === 1 ? `Pledge ${list[0]!.reference} expired` : `${list.length} pledges expired`,
            body: `${list.map((r) => `${r.reference} (${r.item_code}, expected by ${r.expected_by})`).slice(0, 10).join('; ')}. They no longer count as promised. Record the delivery or make a new pledge.`,
            link: '/workspace/pledges?status=expired',
            setting: 'pledge_due',
          });
        }
        return rows.length;
      });
      total += n;
      if (n < BATCH) return total;
    }
  }

  /** "Due in 3 days" and "overdue" notes, once each per pledge (due_reminded_at, overdue_reminded_at); none for demo pledges. */
  async pledgeReminders(): Promise<JobResult> {
    const today = appToday();
    const cutoff = pledgeExpiryCutoff(today);
    const remind = async (column: 'due_reminded_at' | 'overdue_reminded_at', where: string, params: unknown[], kind: string, title: (n: number, ref: string) => string, body: string) =>
      this.db.tx(async (tx) => {
        const rows = await queryRows<{ id: string; org_id: string; reference: string; item_code: string; expected_by: string; created_by: string | null }>(
          tx,
          `WITH due AS (SELECT id FROM pledges WHERE status = 'open' AND NOT is_demo AND ${column} IS NULL AND ${where} ORDER BY id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
           UPDATE pledges p SET ${column} = now() FROM due WHERE p.id = due.id
           RETURNING p.id, p.org_id, p.reference, p.item_code, p.expected_by::text, p.created_by`,
          params,
        );
        for (const [orgId, list] of groupBy(rows, (r) => r.org_id)) {
          await notify(tx, [...(await orgAdminIds(tx, orgId)), ...list.map((r) => r.created_by)], {
            kind,
            title: title(list.length, list[0]!.reference),
            body: `${list.map((r) => `${r.reference} (${r.item_code}, expected by ${r.expected_by})`).slice(0, 10).join('; ')}. ${body}`,
            link: '/workspace/pledges',
            setting: 'pledge_due',
          });
        }
        return rows.length;
      });
    const due = await remind(
      'due_reminded_at',
      `expected_by BETWEEN $1::date AND $1::date + $2::int`,
      [today, DUE_SOON_DAYS],
      'pledge_due',
      (n, ref) => (n === 1 ? `Pledge ${ref} is due soon` : `${n} pledges are due soon`),
      'Record the delivery when it happens, or change the date.',
    );
    const overdue = await remind(
      'overdue_reminded_at',
      `expected_by < $1::date AND expected_by >= $2::date`,
      [today, cutoff],
      'pledge_overdue',
      (n, ref) => (n === 1 ? `Pledge ${ref} is overdue` : `${n} pledges are overdue`),
      'It stops counting as promised 14 days after its date. Record the delivery, change the date or withdraw it.',
    );
    return { due, overdue };
  }

  /**
   * One e-mail a day per person with the unread notifications of the kinds they set to
   * "daily" (decision 12). The day is claimed before sending (last_digest_at), so a crash
   * loses at most one digest and never sends two.
   */
  async digests(): Promise<JobResult> {
    const users = await queryRows<{ id: string; email: string; name: string; last_digest_at: Date | null; n: number }>(
      this.db.pool,
      `SELECT u.id, u.email::text AS email, u.name, u.last_digest_at, count(*)::int AS n
         FROM users u
         JOIN notifications n ON n.user_id = u.id AND n.read_at IS NULL AND n.setting IS NOT NULL
                             AND n.at > COALESCE(u.last_digest_at, now() - interval '1 day')
         LEFT JOIN user_notification_settings s ON s.user_id = u.id
        WHERE u.status = 'active' AND (u.last_digest_at IS NULL OR u.last_digest_at < now() - make_interval(hours => $2))
          AND COALESCE(s.settings ->> n.setting, $1::jsonb ->> n.setting) = 'daily'
        GROUP BY u.id ORDER BY u.id LIMIT ${BATCH}`,
      [JSON.stringify(DEFAULT_SETTINGS), DIGEST_MIN_HOURS],
    );
    let sent = 0;
    let failed = 0;
    for (const u of users) {
      const claimed = await queryOne<{ id: string }>(
        this.db.pool,
        `UPDATE users SET last_digest_at = now() WHERE id = $1 AND last_digest_at IS NOT DISTINCT FROM $2::timestamptz RETURNING id`,
        [u.id, u.last_digest_at],
      );
      if (!claimed) continue;
      const items = await queryRows<{ title: string }>(
        this.db.pool,
        `SELECT n.title FROM notifications n LEFT JOIN user_notification_settings s ON s.user_id = n.user_id
          WHERE n.user_id = $1 AND n.read_at IS NULL AND n.setting IS NOT NULL AND n.at > COALESCE($2::timestamptz, now() - interval '1 day')
            AND COALESCE(s.settings ->> n.setting, $3::jsonb ->> n.setting) = 'daily'
          ORDER BY n.at DESC LIMIT ${DIGEST_MAX_ITEMS}`,
        [u.id, u.last_digest_at, JSON.stringify(DEFAULT_SETTINGS)],
      );
      if (!items.length) continue;
      const web = env().WEB_BASE_URL.replace(/\/$/, '');
      try {
        await this.mailer.send({
          to: u.email,
          subject: `ReliefLedger: ${u.n} update${u.n === 1 ? '' : 's'} for you`,
          text: [
            `Hello ${oneLine(u.name, 120)},`,
            '',
            `Since your last summary:`,
            ...items.map((i) => `- ${oneLine(i.title, 200)}`),
            ...(u.n > items.length ? [`- and ${u.n - items.length} more`] : []),
            '',
            `Open them, or change how often you get this e-mail: ${web}/notifications`,
          ].join('\n'),
        });
        sent += 1;
      } catch {
        failed += 1; // the Mailer logged the class of error; the notifications stay in the app
      }
    }
    return { sent, failed };
  }

  /**
   * Retention (SEC-14, decision 12): ended sessions, old sign-in codes, reset links,
   * join applications, wrong-code counters and retry keys are deleted; sealed refresh
   * pairs are dropped once the 60-second grace has passed.
   */
  async purgeAuth(): Promise<JobResult> {
    const del = async (sql: string, params: unknown[] = []): Promise<number> => (await this.db.pool.query(sql, params)).rowCount ?? 0;
    return {
      sessions: await del(
        `DELETE FROM refresh_tokens WHERE id IN (
           SELECT id FROM refresh_tokens
            WHERE session_expires_at < now() OR created_at < now() - make_interval(days => $1) OR revoked_at < now() - interval '30 days'
            LIMIT ${BATCH * 10})`,
        [AUTH_RETENTION_DAYS],
      ),
      seals: await del(`UPDATE refresh_tokens SET successor_sealed = NULL WHERE successor_sealed IS NOT NULL AND rotated_at < now() - interval '2 minutes'`),
      codes: await del(`DELETE FROM auth_challenges WHERE created_at < now() - interval '1 day'`),
      resets: await del(`DELETE FROM password_resets WHERE created_at < now() - interval '7 days'`),
      joins: await del(`DELETE FROM join_requests WHERE created_at < now() - interval '7 days'`),
      failures: await del(`DELETE FROM auth_failures WHERE at < now() - interval '1 day'`),
      retryKeys: await del(`DELETE FROM idempotency_keys WHERE created_at < now() - make_interval(days => $1)`, [IDEMPOTENCY_KEEP_DAYS]),
    };
  }
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(key(r), [...(out.get(key(r)) ?? []), r]);
  return out;
}
