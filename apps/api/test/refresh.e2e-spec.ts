import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { IncidentsStats, RefreshRun, SchedulerRun, SourcesResponse } from '../src/contract/schemas';
import { JobsService } from '../src/jobs/jobs.service';
import { SourceFetchError } from '../src/refresh/fetch';
import { RefreshService } from '../src/refresh/refresh.service';
import { createApp, expectProblem, http, testPool } from './helpers';

/**
 * Automatic source refresh (2026-11-29). The publishers are never called: each test gives the
 * service canned replies. Rows the tests add carry ids and file names of their own (year 2011,
 * before the real record starts) and are removed afterwards.
 */
const CRON = { Authorization: `Bearer ${process.env.CRON_SECRET}` };
const EQ_ID = 'e2etestquake01';
const MARCH = 'afghanistan-natural-disaster-incidents-from-january-to-march-2011.csv';
const JUNE = 'afghanistan-natural-disaster-incidents-from-january-to-june-2011.csv';
const SEPT = 'afghanistan-natural-disaster-incidents-from-january-to-september-2011.csv';
const HEADER = 'REGION,PROV_CODE,PROV_NAME,DIST_CODE,DIST_NAME,INC_DATE,INC_TYPE,Persons_killed,Persons_injured,Families_affected,Individuals_affected,Houses_damaged,Houses_destroyed';
const csv = (rows: string[]): string => [HEADER, ...rows].join('\n');
// The same two incidents appear in both files, written month/day in March and day/month in June; June revises one and adds one.
const MARCH_ROWS = ['Eastern,6,Nangarhar,605,Behsud,2/14/2011,Flood,1,0,10,70,4,2', 'Eastern,6,Nangarhar,605,Behsud,3/5/2011,Flood,0,0,5,35,5,0'];
const JUNE_ROWS = ['Eastern,6,Nangarhar,605,Behsud,14/02/2011,Flood,1,0,10,70,4,2', 'Eastern,6,Nangarhar,605,Behsud,05/03/2011,Flood,0,0,6,42,6,0', 'Eastern,6,Nangarhar,605,Behsud,20/05/2011,Flood,2,3,30,210,20,9'];

const usgsReply = (mag: number) =>
  JSON.stringify({
    features: [
      {
        id: EQ_ID,
        properties: { time: Date.UTC(2011, 2, 1, 10, 0, 0), mag, magType: 'mb', place: 'Test event near Jalalabad', url: `https://earthquake.usgs.gov/earthquakes/eventpage/${EQ_ID}` },
        geometry: { type: 'Point', coordinates: [70.45, 34.43, 12] },
      },
    ],
  });

const hdxReply = (files: Record<string, string>) =>
  JSON.stringify({
    success: true,
    result: {
      last_modified: Object.values(files).sort().at(-1),
      resources: Object.entries(files).map(([file, modified]) => ({ format: 'CSV', last_modified: modified, url: `https://data.humdata.org/dataset/d/resource/r/download/${file}` })),
    },
  });

describe('automatic source refresh', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let refresh: RefreshService;
  let calls: string[];

  /** Canned publisher replies by a piece of the address; anything else fails like a network error. */
  const publisher = (replies: Record<string, string | Error>): void => {
    calls = [];
    refresh.fetcher = async (url) => {
      calls.push(url);
      const hit = Object.entries(replies).find(([part]) => url.includes(part));
      if (!hit) throw new SourceFetchError(`no canned reply for ${url}`, true);
      if (hit[1] instanceof Error) throw hit[1];
      return Buffer.from(hit[1]);
    };
  };
  const cleanup = async (): Promise<void> => {
    await db.query('DELETE FROM earthquakes WHERE event_id = $1', [EQ_ID]);
    await db.query('DELETE FROM incidents WHERE source_file = ANY($1)', [[MARCH, JUNE, SEPT]]);
    await db.query(`DELETE FROM source_refresh`);
  };
  const state = async (source: string) =>
    (await db.query<{ status: string; error: string | null; last_changed_at: Date | null; last_checked_at: Date | null; claimed_until: Date | null }>(
      'SELECT status, error, last_changed_at, last_checked_at, claimed_until FROM source_refresh WHERE source = $1',
      [source],
    )).rows[0];
  const stats2011 = async () => IncidentsStats.parse((await http(app).get('/v1/incidents/stats?year=2011&bucket=month')).body);

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    refresh = app.get(RefreshService);
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await db.end();
    await app.close();
  });

  it('adds a new earthquake, then changes nothing when the publisher has nothing new', async () => {
    publisher({ 'earthquake.usgs.gov': usgsReply(5.1) });
    const first = await refresh.runDue({ only: 'usgs-earthquakes' });
    expect(first).toEqual({ ran: [{ source: 'usgs-earthquakes', ok: true, changed: 1 }], skipped: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('minmagnitude=3');
    const row = await db.query<{ magnitude: number; place: string }>('SELECT magnitude, place FROM earthquakes WHERE event_id = $1', [EQ_ID]);
    expect(row.rows[0]).toEqual({ magnitude: 5.1, place: 'Test event near Jalalabad' });
    expect(await state('usgs-earthquakes')).toMatchObject({ status: 'ok', error: null, claimed_until: null });

    // Not due again for an hour: the publisher is not asked.
    expect(await refresh.runDue({ only: 'usgs-earthquakes' })).toEqual({ ran: [], skipped: ['usgs-earthquakes'] });
    expect(calls).toHaveLength(1);

    const changedAt = (await state('usgs-earthquakes'))!.last_changed_at;
    expect(await refresh.runDue({ only: 'usgs-earthquakes', force: true })).toEqual({ ran: [{ source: 'usgs-earthquakes', ok: true, changed: 0 }], skipped: [] });
    expect((await state('usgs-earthquakes'))!.last_changed_at).toEqual(changedAt);
  });

  it('takes a revised magnitude from the publisher', async () => {
    publisher({ 'earthquake.usgs.gov': usgsReply(5.4) });
    expect((await refresh.runDue({ only: 'usgs-earthquakes', force: true })).ran[0]).toEqual({ source: 'usgs-earthquakes', ok: true, changed: 1 });
    expect((await db.query<{ magnitude: number }>('SELECT magnitude FROM earthquakes WHERE event_id = $1', [EQ_ID])).rows[0]!.magnitude).toBe(5.4);
  });

  it('keeps the stored data and records the failure when the publisher cannot be read', async () => {
    const before = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM earthquakes')).rows[0]!.n;
    publisher({ 'earthquake.usgs.gov': new SourceFetchError('earthquake.usgs.gov: HTTP 503', true) });
    expect((await refresh.runDue({ only: 'usgs-earthquakes', force: true })).ran[0]).toEqual({ source: 'usgs-earthquakes', ok: false, changed: 0 });
    expect((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM earthquakes')).rows[0]!.n).toBe(before);
    expect(await state('usgs-earthquakes')).toMatchObject({ status: 'error', error: 'earthquake.usgs.gov: HTTP 503', claimed_until: null });
    // The public page says the check failed; it never shows the internal message.
    const body = SourcesResponse.parse((await http(app).get('/v1/sources')).body);
    expect(body.sources.find((s) => s.id === 'usgs-earthquakes')!.status).toBe('error');
    expect(JSON.stringify(body)).not.toContain('503');

    publisher({ 'earthquake.usgs.gov': 'this is not json' });
    expect((await refresh.runDue({ only: 'usgs-earthquakes', force: true })).ran[0]!.ok).toBe(false);
    publisher({ 'earthquake.usgs.gov': usgsReply(5.4) });
    expect((await refresh.runDue({ only: 'usgs-earthquakes', force: true })).ran[0]).toEqual({ source: 'usgs-earthquakes', ok: true, changed: 0 });
    expect(await state('usgs-earthquakes')).toMatchObject({ status: 'ok', error: null });
  });

  it('does not run a source another instance is refreshing', async () => {
    await db.query(`UPDATE source_refresh SET claimed_until = now() + interval '5 minutes' WHERE source = 'usgs-earthquakes'`);
    publisher({ 'earthquake.usgs.gov': usgsReply(5.4) });
    expect(await refresh.runDue({ only: 'usgs-earthquakes', force: true })).toEqual({ ran: [], skipped: ['usgs-earthquakes'] });
    expect(calls).toEqual([]);
    await db.query(`UPDATE source_refresh SET claimed_until = NULL WHERE source = 'usgs-earthquakes'`);
  });

  it('gives every publisher request the deadline of the run, and starts no job after it', async () => {
    const deadlines: (number | undefined)[] = [];
    refresh.fetcher = async (_url, opts) => {
      deadlines.push(opts.deadline);
      return Buffer.from(usgsReply(5.4));
    };
    const deadline = Date.now() + 60_000;
    expect((await refresh.runDue({ only: 'usgs-earthquakes', force: true, deadline })).ran[0]).toMatchObject({ source: 'usgs-earthquakes', ok: true });
    expect(deadlines).toEqual([deadline]);

    expect(await refresh.runDue({ only: 'usgs-earthquakes', force: true, deadline: Date.now() - 1 })).toEqual({ ran: [], skipped: ['usgs-earthquakes'] });
    expect(deadlines).toHaveLength(1);
  });

  it('loads a new incident file, then replaces it with the longer file for the same year without counting anything twice', async () => {
    publisher({ package_show: hdxReply({ [MARCH]: '2011-04-02T08:00:00' }), [MARCH]: csv(MARCH_ROWS) });
    expect((await refresh.runDue({ only: 'ocha-incidents' })).ran[0]).toEqual({ source: 'ocha-incidents', ok: true, changed: 2 });
    let s = await stats2011();
    expect(s.totals).toMatchObject({ incidents: 2, killed: 1, families: 15 });
    expect(s.buckets.map((b) => b.key)).toEqual(['2011-02', '2011-03']);

    // Nothing new on the publisher's side: the file is not downloaded again.
    publisher({ package_show: hdxReply({ [MARCH]: '2011-04-02T08:00:00' }), [MARCH]: csv(MARCH_ROWS) });
    expect((await refresh.runDue({ only: 'ocha-incidents', force: true })).ran[0]).toEqual({ source: 'ocha-incidents', ok: true, changed: 0 });
    expect(calls.filter((u) => u.includes('/download/'))).toEqual([]);

    // The longer file arrives. It repeats the two incidents (dates written the other way round), revises one and adds one.
    publisher({ package_show: hdxReply({ [MARCH]: '2011-04-02T08:00:00', [JUNE]: '2011-07-03T08:00:00' }), [JUNE]: csv(JUNE_ROWS), [MARCH]: csv(MARCH_ROWS) });
    const run = await refresh.runDue({ only: 'ocha-incidents', force: true });
    expect(run.ran[0]).toEqual({ source: 'ocha-incidents', ok: true, changed: 5 }); // 3 written, 2 removed
    expect(calls.filter((u) => u.includes('/download/')).map((u) => u.split('/').pop())).toEqual([JUNE]);
    s = await stats2011();
    expect(s.totals).toMatchObject({ incidents: 3, killed: 3, injured: 3, families: 46, homesDestroyed: 11 });
    expect(s.buckets.map((b) => [b.key, b.incidents])).toEqual([['2011-02', 1], ['2011-03', 1], ['2011-05', 1]]);
    const files = await db.query<{ source_file: string }>(`SELECT DISTINCT source_file FROM incidents WHERE year = 2011`);
    expect(files.rows).toEqual([{ source_file: JUNE }]);
  });

  it('never goes back to the shorter file, and takes a corrected copy of the current one', async () => {
    // The publisher re-uploads the March file: it stays replaced.
    publisher({ package_show: hdxReply({ [MARCH]: '2011-09-01T08:00:00', [JUNE]: '2011-07-03T08:00:00' }), [MARCH]: csv(MARCH_ROWS), [JUNE]: csv(JUNE_ROWS) });
    expect((await refresh.runDue({ only: 'ocha-incidents', force: true })).ran[0]).toEqual({ source: 'ocha-incidents', ok: true, changed: 0 });
    expect(calls.filter((u) => u.includes('/download/'))).toEqual([]);

    // A corrected June file (one row changed): the old reading of that row goes, the new one comes.
    const corrected = [JUNE_ROWS[0]!, JUNE_ROWS[1]!, JUNE_ROWS[2]!.replace(',2,3,30,210,20,9', ',2,3,32,224,20,9')];
    publisher({ package_show: hdxReply({ [JUNE]: '2011-08-10T08:00:00' }), [JUNE]: csv(corrected) });
    expect((await refresh.runDue({ only: 'ocha-incidents', force: true })).ran[0]).toEqual({ source: 'ocha-incidents', ok: true, changed: 2 });
    expect((await stats2011()).totals).toMatchObject({ incidents: 3, families: 48 });
  });

  it('refuses a copy that lost most of its rows or cannot be read, and keeps what it holds', async () => {
    const real = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM incidents WHERE year <> 2011`)).rows[0]!.n;
    publisher({ package_show: hdxReply({ [JUNE]: '2011-08-20T08:00:00' }), [JUNE]: csv([JUNE_ROWS[0]!]) });
    expect((await refresh.runDue({ only: 'ocha-incidents', force: true })).ran[0]).toEqual({ source: 'ocha-incidents', ok: false, changed: 0 });
    expect((await state('ocha-incidents'))!.error).toContain('not loaded');

    publisher({ package_show: hdxReply({ [JUNE]: '2011-08-21T08:00:00' }), [JUNE]: 'a,b,c\n1,2,3\n' });
    expect((await refresh.runDue({ only: 'ocha-incidents', force: true })).ran[0]!.ok).toBe(false);

    publisher({ package_show: JSON.stringify({ success: false }) });
    expect((await refresh.runDue({ only: 'ocha-incidents', force: true })).ran[0]!.ok).toBe(false);

    expect((await stats2011()).totals).toMatchObject({ incidents: 3, families: 48 });
    // The real record (2012 on) was never touched by any of this.
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM incidents WHERE year <> 2011`)).rows[0]!.n).toBe(real);
  });

  it('refuses a longer-named file that would wipe the year it replaces, and one whose rows belong to another year', async () => {
    // By its name the September file replaces June, but it was cut short: one row where the year holds three.
    publisher({ package_show: hdxReply({ [JUNE]: '2011-08-10T08:00:00', [SEPT]: '2011-10-02T08:00:00' }), [SEPT]: csv([JUNE_ROWS[0]!]) });
    expect((await refresh.runDue({ only: 'ocha-incidents', force: true })).ran[0]).toEqual({ source: 'ocha-incidents', ok: false, changed: 0 });
    expect(calls.filter((u) => u.includes('/download/')).map((u) => u.split('/').pop())).toEqual([SEPT]);
    expect((await state('ocha-incidents'))!.error).toContain('1 rows where we hold 3 for 2011; not loaded');

    // A file named for 2011 that holds another year's incidents.
    const other = ['14/02/2015', '20/05/2015', '25/06/2015', '28/07/2015'].map((d) => `Eastern,6,Nangarhar,605,Behsud,${d},Flood,1,0,10,70,4,2`);
    publisher({ package_show: hdxReply({ [JUNE]: '2011-08-10T08:00:00', [SEPT]: '2011-10-03T08:00:00' }), [SEPT]: csv(other) });
    expect((await refresh.runDue({ only: 'ocha-incidents', force: true })).ran[0]).toEqual({ source: 'ocha-incidents', ok: false, changed: 0 });
    expect((await state('ocha-incidents'))!.error).toContain('4 of 4 rows dated outside 2011; not loaded');

    // The year is as it was, still from the June file.
    expect((await stats2011()).totals).toMatchObject({ incidents: 3, families: 48 });
    const files = await db.query<{ source_file: string }>(`SELECT DISTINCT source_file FROM incidents WHERE year = 2011`);
    expect(files.rows).toEqual([{ source_file: JUNE }]);
  });

  it('records the publisher date of each watched dataset, one failure not stopping the rest', async () => {
    refresh.fetcher = async (url) => {
      if (url.includes('cod-ps-afg')) throw new SourceFetchError('data.humdata.org: HTTP 500', true);
      return Buffer.from(JSON.stringify({ success: true, result: { last_modified: '2026-12-01T09:00:00', resources: [] } }));
    };
    const run = await refresh.runDue({ only: 'hdx-watch' });
    expect(run.ran[0]).toMatchObject({ source: 'hdx-watch', ok: true });
    const body = SourcesResponse.parse((await http(app).get('/v1/sources')).body);
    const of = (id: string) => body.sources.find((s) => s.id === id)!;
    expect(of('hdx:cod-ab-afg')).toMatchObject({ status: 'ok', publisherUpdatedAt: '2026-12-01T09:00:00.000Z', loadedOn: '2026-11-19', newerPublished: true });
    expect(of('hdx:cod-ps-afg')).toMatchObject({ status: 'error', publisherUpdatedAt: null, newerPublished: null });
  });

  it('runs from the scheduler route only with the cron secret', async () => {
    expectProblem(await http(app).get('/v1/internal/refresh'), 401, 'unauthenticated');
    expectProblem(await http(app).get('/v1/internal/refresh').set('Authorization', 'Bearer not-the-secret'), 401, 'unauthenticated');
    expectProblem(await http(app).get('/v1/internal/refresh?source=../etc').set(CRON), 400, 'validation');

    publisher({ 'earthquake.usgs.gov': usgsReply(5.4) });
    const res = await http(app).get('/v1/internal/refresh?source=usgs-earthquakes&force=true').set(CRON);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(RefreshRun.parse(res.body)).toEqual({ ran: [{ source: 'usgs-earthquakes', ok: true, changed: 0 }], skipped: [] });
    // A source name that is not a job runs nothing.
    expect((await http(app).get('/v1/internal/refresh?source=nothing-here').set(CRON)).body).toEqual({ ran: [], skipped: [] });
  });

  it('runs the background jobs, then the due sources, in one scheduler call', async () => {
    expectProblem(await http(app).get('/v1/internal/tick'), 401, 'unauthenticated');
    expectProblem(await http(app).get('/v1/internal/tick').set('Authorization', 'Bearer not-the-secret'), 401, 'unauthenticated');

    const jobs = jest.spyOn(app.get(JobsService), 'tick').mockResolvedValue({ 'expire-pledges': { expired: 0 }, digests: { error: 'mail down' } });
    const due = jest.spyOn(refresh, 'runDue').mockResolvedValue({ ran: [{ source: 'usgs-earthquakes', ok: true, changed: 2 }], skipped: ['fts-funding'] });
    try {
      const res = await http(app).get('/v1/internal/tick').set(CRON);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(SchedulerRun.parse(res.body)).toEqual({
        jobs: { 'expire-pledges': { expired: 0 }, digests: { error: 'mail down' } },
        refresh: { ran: [{ source: 'usgs-earthquakes', ok: true, changed: 2 }], skipped: ['fts-funding'] },
      });
      // Only the sources that are due: the scheduler never forces a source. It passes the time by which the whole call must end.
      expect(due).toHaveBeenCalledWith({ deadline: expect.any(Number) });
      expect(jobs.mock.invocationCallOrder[0]!).toBeLessThan(due.mock.invocationCallOrder[0]!);

      // Another instance holds the jobs: the sources still run.
      jobs.mockResolvedValue(null);
      expect((await http(app).get('/v1/internal/tick').set(CRON)).body.jobs).toBeNull();
      expect(due).toHaveBeenCalledTimes(2);
    } finally {
      jobs.mockRestore();
      due.mockRestore();
    }
  });
});
