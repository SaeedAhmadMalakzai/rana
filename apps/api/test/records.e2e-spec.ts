import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { AlertRow, EarthquakeRow, IncidentRow, IncidentsStats, page, SourcesResponse } from '../src/contract/schemas';
import { dataPath, int, readCsv } from '../src/seed/files';
import { createApp, expectProblem, http, testPool } from './helpers';

/**
 * Records by date (2026-11-29): incident records, earthquakes and alerts for a day, a month,
 * a year or a range. Checked against data/processed/disaster_incidents_2012_to_now.csv.
 */
describe('records by date', () => {
  let app: NestExpressApplication;
  let db: Pool;
  const source = readCsv(dataPath('processed', 'disaster_incidents_2012_to_now.csv')).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.incident_date ?? ''));
  const inRange = (from: string, to: string) => source.filter((r) => r.incident_date! >= from && r.incident_date! <= to);
  const sum = (rows: Record<string, string>[], col: string) => rows.reduce((s, r) => s + int(r[col]), 0);

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('holds each incident once: one file per year, none from a file a longer one replaced', async () => {
    const files = await db.query<{ year: number; files: number }>(
      `SELECT substring(source_file from '20[0-9][0-9]')::int AS year, count(DISTINCT source_file)::int AS files FROM incidents GROUP BY 1 HAVING count(DISTINCT source_file) > 1`,
    );
    expect(files.rows).toEqual([]);
    const total = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM incidents');
    expect(total.rows[0]!.n).toBe(source.length);
    const res = await http(app).get('/v1/incidents/stats?year=2026');
    expect(IncidentsStats.parse(res.body).totals.incidents).toBe(inRange('2026-01-01', '2026-12-31').length);
  });

  it('reads the 2026 file with the right day and month: no incident after the months it covers', async () => {
    const late = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM incidents WHERE source_file LIKE '%-to-august-2026.csv' AND incident_date > '2026-08-31'`);
    expect(late.rows[0]!.n).toBe(0);
    const res = await http(app).get('/v1/incidents/stats?month=2026-03');
    const body = IncidentsStats.parse(res.body);
    // 31/03/2026 and 01/04/2026 sit in the day/month part of the file; read as month/day they would land in January and April.
    expect(body.totals.incidents).toBe(inRange('2026-03-01', '2026-03-31').length);
    expect(body.buckets.find((b) => b.key === '2026-03-31')!.incidents).toBe(inRange('2026-03-31', '2026-03-31').length);
  });

  it.each([
    ['year=2024', '2024-01-01', '2024-12-31', 'month'],
    ['month=2026-03', '2026-03-01', '2026-03-31', 'day'],
    ['date=2026-03-30', '2026-03-30', '2026-03-30', 'day'],
    ['from=2025-08-31&to=2025-09-01', '2025-08-31', '2025-09-01', 'day'],
    ['from=2019-01-01&to=2024-12-31', '2019-01-01', '2024-12-31', 'year'],
  ])('gives the totals of %s as the source file has them', async (query, from, to, bucket) => {
    const res = await http(app).get(`/v1/incidents/stats?${query}`);
    expect(res.status).toBe(200);
    const body = IncidentsStats.parse(res.body);
    const rows = inRange(from, to);
    expect(body.range).toEqual({ from, to });
    expect(body.bucket).toBe(bucket);
    expect(body.totals).toMatchObject({
      incidents: rows.length, killed: sum(rows, 'killed'), injured: sum(rows, 'injured'), families: sum(rows, 'families_affected'),
      people: sum(rows, 'individuals_affected'), homesDestroyed: sum(rows, 'houses_destroyed'), homesDamaged: sum(rows, 'houses_damaged'),
    });
    // The parts add up to the whole.
    for (const part of [body.buckets, body.byHazard, body.byProvince]) {
      expect(part.reduce((s, x) => s + x.incidents, 0)).toBe(rows.length);
      expect(part.reduce((s, x) => s + x.killed, 0)).toBe(sum(rows, 'killed'));
    }
    expect(body.recorded.from! >= from && body.recorded.to! <= to).toBe(true);
  });

  it('groups the whole record by year and states what it covers', async () => {
    const body = IncidentsStats.parse((await http(app).get('/v1/incidents/stats')).body);
    expect(body.bucket).toBe('year');
    expect(body.buckets.map((b) => b.key)).toEqual([...new Set(source.map((r) => r.incident_date!.slice(0, 4)))].sort());
    expect(body.coverage).toEqual({ from: source.map((r) => r.incident_date!).sort()[0], to: source.map((r) => r.incident_date!).sort().at(-1), incidents: source.length });
  });

  it('lists the incidents of one day, newest first, and pages through a month without gaps or repeats', async () => {
    const day = await http(app).get('/v1/incidents?date=2026-03-30&limit=200');
    const items = page(IncidentRow).parse(day.body).items;
    expect(items.length).toBe(Math.min(200, inRange('2026-03-30', '2026-03-30').length));
    expect(items.every((i) => i.date === '2026-03-30')).toBe(true);

    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await http(app).get(`/v1/incidents?month=2026-04&limit=40${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      const body = page(IncidentRow).parse(res.body);
      ids.push(...body.items.map((i) => i.id));
      expect(body.items.every((i) => i.date.startsWith('2026-04'))).toBe(true);
      cursor = body.nextCursor;
    } while (cursor);
    expect(ids.length).toBe(inRange('2026-04-01', '2026-04-30').length);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('narrows by hazard and province together with the dates', async () => {
    const res = await http(app).get('/v1/incidents/stats?year=2023&hazard=earthquake&province=AF32');
    const body = IncidentsStats.parse(res.body);
    expect(body.totals.incidents).toBeGreaterThan(0);
    expect(body.byHazard.map((h) => h.hazard)).toEqual(['earthquake']);
    expect(body.byProvince.map((p) => p.pcode)).toEqual(['AF32']);
    const list = page(IncidentRow).parse((await http(app).get('/v1/incidents?year=2023&hazard=earthquake&province=AF32&limit=200')).body);
    expect(list.items.every((i) => i.hazard === 'earthquake' && i.provincePcode === 'AF32' && i.date.startsWith('2023'))).toBe(true);
  });

  it('answers a period with no records with zeros, not an error', async () => {
    for (const q of ['date=2026-02-14', 'year=2026&month=2025-03', 'from=2026-05-01&to=2026-01-01']) {
      const body = IncidentsStats.parse((await http(app).get(`/v1/incidents/stats?${q}`)).body);
      expect(body.totals.incidents).toBe(0);
      expect(body.buckets).toEqual([]);
      expect(body.recorded).toEqual({ from: null, to: null });
    }
  });

  it('rejects dates that are not real and cursors that are not ours', async () => {
    for (const q of ['date=2026-02-30', 'month=2026-13', 'month=2026-3', 'year=20x6', 'from=tomorrow', 'to=2026-04-31']) {
      expectProblem(await http(app).get(`/v1/incidents?${q}`), 400, 'validation');
      expectProblem(await http(app).get(`/v1/incidents/stats?${q}`), 400, 'validation');
      expectProblem(await http(app).get(`/v1/incidents.csv?${q}`), 400, 'validation');
    }
    const crafted = Buffer.from(JSON.stringify(["2026-13-45'; DROP TABLE incidents;--", 1])).toString('base64url');
    expectProblem(await http(app).get(`/v1/incidents?cursor=${crafted}`), 400, 'validation');
    expectProblem(await http(app).get(`/v1/earthquakes?cursor=${crafted}`), 400, 'validation');
    expectProblem(await http(app).get('/v1/incidents/stats?bucket=week'), 400, 'validation');
  });

  it('gives the selection as a CSV file named after the period', async () => {
    const res = await http(app).get('/v1/incidents.csv?date=2026-03-30');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toBe('attachment; filename="relief-ledger-incidents-2026-03-30.csv"');
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toContain('"date","hazard","province_pcode"');
    expect(lines.length - 1).toBe(inRange('2026-03-30', '2026-03-30').length);
    expect(lines.slice(1).every((l) => l.startsWith('"2026-03-30"'))).toBe(true);
  });

  it('lists earthquakes by Afghanistan date, strongest filter applied', async () => {
    // The Balkh earthquake struck at 20:29 UTC on 2 November 2025, which is 00:59 on 3 November in Afghanistan.
    const res = await http(app).get('/v1/earthquakes?date=2025-11-03&minMagnitude=6');
    const items = page(EarthquakeRow).parse(res.body).items;
    expect(items.map((e) => e.id)).toContain('us6000rl31');
    expect(items.every((e) => e.localDate === '2025-11-03' && e.magnitude >= 6)).toBe(true);
    const before = page(EarthquakeRow).parse((await http(app).get('/v1/earthquakes?date=2025-11-02&minMagnitude=6')).body).items;
    expect(before.map((e) => e.id)).not.toContain('us6000rl31');

    const year = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM earthquakes WHERE magnitude >= 5 AND (time_utc AT TIME ZONE 'Asia/Kabul')::date BETWEEN '2023-01-01' AND '2023-12-31'`,
    );
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const body = page(EarthquakeRow).parse((await http(app).get(`/v1/earthquakes?year=2023&minMagnitude=5&limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).body);
      ids.push(...body.items.map((e) => e.id));
      cursor = body.nextCursor;
    } while (cursor);
    expect(ids.length).toBe(year.rows[0]!.n);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('lists the alerts that started in a period', async () => {
    const all = page(AlertRow).parse((await http(app).get('/v1/alerts?limit=200')).body).items;
    expect(all.length).toBeGreaterThan(0);
    const year = all[0]!.from.slice(0, 4);
    const some = page(AlertRow).parse((await http(app).get(`/v1/alerts?year=${year}&limit=200`)).body).items;
    expect(some.length).toBeGreaterThan(0);
    expect(some.every((a) => a.url === null || a.url.startsWith('https://www.gdacs.org/'))).toBe(true);
    expect(page(AlertRow).parse((await http(app).get('/v1/alerts?year=1999')).body).items).toEqual([]);
  });

  it('describes every source with its check interval and the date of the newest record', async () => {
    const res = await http(app).get('/v1/sources');
    expect(res.status).toBe(200);
    const body = SourcesResponse.parse(res.body);
    const of = (id: string) => body.sources.find((s) => s.id === id)!;
    const newest = source.map((r) => r.incident_date!).sort().at(-1);
    expect(of('ocha-incidents')).toMatchObject({ mode: 'automatic', checkEveryMinutes: 1440, records: source.length, dataThrough: newest });
    expect(of('usgs-earthquakes')).toMatchObject({ mode: 'automatic', checkEveryMinutes: 60 });
    expect(of('usgs-earthquakes').records).toBeGreaterThan(10_000);
    expect(of('hdx:cod-ab-afg')).toMatchObject({ mode: 'watched', loadedOn: '2026-11-19', records: null });
    expect(of('unosat-products')).toMatchObject({ mode: 'fixed', checkEveryMinutes: null, status: 'never' });
    // Nothing internal leaves the service: no error text, no claim state.
    expect(JSON.stringify(body)).not.toMatch(/claimed|"error"|"detail"/);
  });
});
