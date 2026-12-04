import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { z } from 'zod';
import { iso } from '../common/time';
import { env } from '../config/env';
import { SourcesResponse, SourceStatus } from '../contract/schemas';
import { DbService } from '../db/db.service';
import { Fetcher, fetchSource } from './fetch';
import { checkEveryMinutes, REFRESH_JOBS, RefreshJob, SOURCES } from './sources';
import { isRecord } from './types';

/**
 * Keeps the public-source tables current (USGS, GDACS, FTS, OCHA incidents)
 * and records when each source was last asked.
 *
 * A job runs when it is due and no other instance holds it: the claim is one
 * UPDATE on source_refresh, so it is safe with several instances and with
 * pooled connections. A failed check changes no data; it is recorded and tried
 * again after RETRY_AFTER_ERROR_MIN.
 *
 * REFRESH_MODE=timer checks from this process; REFRESH_MODE=cron leaves it to
 * a scheduler calling GET /v1/internal/refresh (serverless hosting).
 */

const TICK_MS = 10 * 60_000;
const FIRST_TICK_MS = 20_000;
const CLAIM_MINUTES = 10;
const RETRY_AFTER_ERROR_MIN = 15;
/**
 * One call must be done asking publishers after this long, so a serverless invocation (300 seconds
 * on Vercel) ends by itself with every result recorded. No job starts after it, and a request to a
 * publisher that would run past it fails instead (fetch.ts `deadline`).
 */
export const RUN_BUDGET_MS = 240_000;

export interface RefreshRunResult {
  ran: { source: string; ok: boolean; changed: number }[];
  skipped: string[];
}

interface StateRow {
  source: string;
  last_checked_at: Date | null;
  last_changed_at: Date | null;
  source_modified_at: Date | null;
  status: 'never' | 'ok' | 'error';
}

@Injectable()
export class RefreshService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Refresh');
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;
  private busy = false;
  /** Tests replace this with fixtures. */
  fetcher: Fetcher = fetchSource;

  constructor(private readonly db: DbService) {}

  onApplicationBootstrap(): void {
    if (env().REFRESH_MODE !== 'timer') return;
    const tick = (): void => void this.runDue().catch((err: unknown) => this.log.error(`refresh tick failed: ${(err as Error).message}`));
    this.first = setTimeout(tick, FIRST_TICK_MS);
    this.timer = setInterval(tick, TICK_MS);
    this.first.unref();
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Runs every job that is due (or, with `force`, every job; with `only`, just that one).
   * `deadline` is the clock time by which publishers must have answered; a caller that did other
   * work first in the same request (the scheduler tick) passes the time it started plus the budget.
   */
  async runDue(opts: { force?: boolean; only?: string; now?: Date; deadline?: number } = {}): Promise<RefreshRunResult> {
    const result: RefreshRunResult = { ran: [], skipped: [] };
    const jobs = REFRESH_JOBS.filter((j) => !opts.only || j.id === opts.only);
    if (this.busy) return { ran: [], skipped: jobs.map((j) => j.id) };
    this.busy = true;
    const deadline = opts.deadline ?? Date.now() + RUN_BUDGET_MS;
    try {
      for (const job of jobs) {
        if (Date.now() >= deadline) {
          result.skipped.push(job.id);
          continue;
        }
        const previous = await this.claim(job, opts.force ?? false);
        if (!previous) {
          result.skipped.push(job.id);
          continue;
        }
        result.ran.push(await this.runJob(job, previous, opts.now ?? new Date(), deadline));
      }
    } finally {
      this.busy = false;
    }
    return result;
  }

  /** Takes the job if it is due and free. Returns the detail of its last successful check, or null when not taken. */
  private async claim(job: RefreshJob, force: boolean): Promise<Record<string, unknown> | null> {
    const row = await this.db.one<{ detail: unknown }>(
      `INSERT INTO source_refresh (source, claimed_until) VALUES ($1, now() + make_interval(mins => $2))
       ON CONFLICT (source) DO UPDATE SET claimed_until = now() + make_interval(mins => $2)
        WHERE (source_refresh.claimed_until IS NULL OR source_refresh.claimed_until < now())
          AND ($3::boolean OR source_refresh.last_checked_at IS NULL
               OR source_refresh.last_checked_at < now() - make_interval(mins => CASE WHEN source_refresh.status = 'error' THEN LEAST($4::int, $5::int) ELSE $4::int END))
       RETURNING detail`,
      [job.id, CLAIM_MINUTES, force, job.everyMinutes, RETRY_AFTER_ERROR_MIN],
    );
    if (!row) return null;
    return isRecord(row.detail) ? row.detail : {};
  }

  private async runJob(job: RefreshJob, previous: Record<string, unknown>, now: Date, deadline: number): Promise<{ source: string; ok: boolean; changed: number }> {
    try {
      // Every request of the job carries the run's deadline, so a slow publisher ends here as a recorded failure.
      const fetch: Fetcher = (url, o) => this.fetcher(url, { ...o, deadline });
      const out = await job.run({ pool: this.db.pool, fetch, now, previous, log: (msg) => this.log.log(msg) });
      await this.db.pool.query(
        `UPDATE source_refresh
            SET last_checked_at = now(), last_ok_at = now(), status = 'ok', error = NULL, detail = $2::jsonb, claimed_until = NULL,
                source_modified_at = COALESCE($3::timestamptz, source_modified_at),
                last_changed_at = CASE WHEN $4::int > 0 THEN now() ELSE last_changed_at END
          WHERE source = $1`,
        [job.id, JSON.stringify(out.detail), out.sourceModifiedAt ?? null, out.changed],
      );
      if (out.changed > 0) this.log.log({ source: job.id, changed: out.changed }, 'source refreshed');
      return { source: job.id, ok: true, changed: out.changed };
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 300) : 'error';
      this.log.error({ source: job.id, err: message }, 'source refresh failed');
      await this.db.pool
        .query(`UPDATE source_refresh SET last_checked_at = now(), status = 'error', error = $2, claimed_until = NULL WHERE source = $1`, [job.id, message])
        .catch(() => undefined);
      return { source: job.id, ok: false, changed: 0 };
    }
  }

  /** Every source with when it was last checked and what the stored data covers. */
  async sources(now: Date = new Date()): Promise<z.infer<typeof SourcesResponse>> {
    const [state, coverage] = await Promise.all([
      this.db.rows<StateRow>('SELECT source, last_checked_at, last_changed_at, source_modified_at, status FROM source_refresh'),
      this.db.rows<{ id: string; n: number; first: string | null; last: string | null }>(
        `SELECT 'usgs-earthquakes' AS id, count(*)::int AS n, (min(time_utc) AT TIME ZONE 'Asia/Kabul')::date AS first, (max(time_utc) AT TIME ZONE 'Asia/Kabul')::date AS last FROM earthquakes
         UNION ALL SELECT 'gdacs-alerts', count(*)::int, (min(from_date) AT TIME ZONE 'Asia/Kabul')::date, (max(from_date) AT TIME ZONE 'Asia/Kabul')::date FROM gdacs_events
         UNION ALL SELECT 'fts-funding', count(*)::int, min(date), max(date) FROM funding_flows
         UNION ALL SELECT 'ocha-incidents', count(*)::int, min(incident_date), max(incident_date) FROM incidents`,
      ),
    ]);
    const stateOf = new Map(state.map((s) => [s.source, s]));
    const coverageOf = new Map(coverage.map((c) => [c.id, c]));
    const sources = SOURCES.map((s): z.infer<typeof SourceStatus> => {
      const st = stateOf.get(s.id);
      const cov = coverageOf.get(s.id);
      const publisherUpdatedAt = iso(st?.source_modified_at);
      return {
        id: s.id,
        title: s.title,
        publisher: s.publisher,
        what: s.what,
        licence: s.licence,
        url: s.url,
        mode: s.mode,
        publisherUpdates: s.publisherUpdates,
        checkEveryMinutes: checkEveryMinutes(s),
        lastCheckedAt: iso(st?.last_checked_at),
        lastChangedAt: iso(st?.last_changed_at),
        status: st?.status ?? 'never',
        publisherUpdatedAt,
        loadedOn: s.loadedOn ?? null,
        newerPublished: s.mode === 'watched' && s.loadedOn && publisherUpdatedAt ? publisherUpdatedAt.slice(0, 10) > s.loadedOn : null,
        records: cov?.n ?? null,
        dataFrom: cov?.first ?? null,
        dataThrough: cov?.last ?? null,
      };
    });
    const due = REFRESH_JOBS.some((j) => {
      const at = stateOf.get(j.id)?.last_checked_at;
      return !at || now.getTime() - at.getTime() > j.everyMinutes * 60_000;
    });
    return { asOf: now.toISOString(), refresh: env().REFRESH_MODE, due, sources };
  }
}
