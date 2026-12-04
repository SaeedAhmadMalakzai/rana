import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { DisplacementDistrict, DisplacementDistricts, DisplacementOverview } from '../src/contract/schemas';
import { dataPath, intOrNull, readCsv } from '../src/seed/files';
import { createApp, http, testPool } from './helpers';

/**
 * Displacement (2026-11-21): IOM DTM district rounds moved through the 401 → 457 crosswalk,
 * IDMC's national series and IOM flow monitoring. Checked against data/processed.
 */
/** Reads whole processed files or many pages: more than Jest's 5 s default on a busy machine. */
const SLOW = 30_000;

describe('displacement', () => {
  let app: NestExpressApplication;
  let db: Pool;

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('moves every IOM district figure to the 2026 districts without losing or adding anyone', async () => {
    const csv = readCsv(dataPath('processed', 'displacement_districts_iom.csv'));
    const source = new Map<string, number>();
    for (const r of csv) {
      const key = `${r.dataset}|${r.category}|${r.period}`;
      source.set(key, (source.get(key) ?? 0) + (intOrNull(r.people) ?? 0));
    }
    const loaded = await db.query<{ key: string; people: string }>(
      `SELECT dataset || '|' || category || '|' || period AS key, sum(people)::text AS people FROM displacement_district GROUP BY 1`,
    );
    expect(loaded.rows.length).toBe(source.size);
    for (const r of loaded.rows) expect([r.key, Number(r.people)]).toEqual([r.key, source.get(r.key)]);
    const districts = await db.query<{ dataset: string; n: number }>('SELECT dataset, count(DISTINCT district_pcode)::int AS n FROM displacement_district GROUP BY dataset');
    for (const r of districts.rows) expect(r.n).toBe(457);
  }, SLOW);

  it('keeps the national tables equal to the processed file', async () => {
    const csv = readCsv(dataPath('processed', 'displacement_national.csv'));
    const r = await db.query<{ n: number; people: string }>('SELECT count(*)::int AS n, sum(people)::text AS people FROM displacement_national');
    expect(r.rows[0]!.n).toBe(csv.length);
    expect(Number(r.rows[0]!.people)).toBe(csv.reduce((s, row) => s + (intOrNull(row.people) ?? 0), 0));
  }, SLOW);

  it('answers the national view with every source, its licence and the note that keeps it apart', async () => {
    const res = await http(app).get('/v1/displacement');
    expect(res.status).toBe(200);
    const body = DisplacementOverview.parse(res.body);
    expect(body.datasets.map((d) => d.key)).toEqual(['iom-cva-r3', 'iom-cva-r2', 'iom-cva-r1', 'iom-bma-r16', 'iom-bma-r15', 'idmc', 'iom-fmc']);
    for (const d of body.datasets) expect(d.licence.length).toBeGreaterThan(2);
    expect(body.note).toMatch(/never added/);
    expect(body.note).toMatch(/own geography and method/);
    const y2018 = body.idmc.find((y) => y.year === 2018)!;
    // IDMC's "IDPs" file is the conflict series: lower than the disaster figure alone in 2018.
    expect(y2018).toMatchObject({ newConflict: 371779, newDisaster: 435446 });
    const fmc = await db.query<{ inflow: string; outflow: string }>(
      `SELECT sum(people) FILTER (WHERE category = 'border_inflow')::text AS inflow, sum(people) FILTER (WHERE category = 'border_outflow')::text AS outflow
         FROM displacement_national WHERE dataset = 'iom-fmc'`,
    );
    expect(body.borderCrossings.years.reduce((s, y) => s + y.inflow, 0)).toBe(Number(fmc.rows[0]!.inflow));
    expect(body.borderCrossings.points.reduce((s, p) => s + p.outflow, 0)).toBe(Number(fmc.rows[0]!.outflow));
    expect(body.borderCrossings.points.length).toBe(11);
  });

  it('ranks districts by the newest round, with totals that match the database', async () => {
    const res = await http(app).get('/v1/displacement/districts?limit=20');
    expect(res.status).toBe(200);
    const body = DisplacementDistricts.parse(res.body);
    expect(body.dataset.key).toBe('iom-cva-r3');
    expect(body.sort).toBe('returns_from_abroad');
    expect([body.firstYear, body.latestYear]).toEqual([2021, 2025]);
    expect(body.districts).toBe(457);
    const latest = body.items.map((i) => i.returnsFromAbroad.latest.people ?? 0);
    expect([...latest].sort((a, b) => b - a)).toEqual(latest);
    const t = await db.query<{ people: string }>(
      `SELECT sum(people)::text AS people FROM displacement_district WHERE dataset = 'iom-cva-r3' AND category = 'returns_from_abroad' AND period = '2025'`,
    );
    expect(body.totals.returnsFromAbroad.latest).toBe(Number(t.rows[0]!.people));
  });

  it('pages with a cursor, filters by province and never publishes 1 to 4 people', async () => {
    const first = await http(app).get('/v1/displacement/districts?sort=idp_arrivals&limit=5');
    const second = await http(app).get(`/v1/displacement/districts?sort=idp_arrivals&limit=5&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    const ten = await http(app).get('/v1/displacement/districts?sort=idp_arrivals&limit=10');
    expect([...first.body.items, ...second.body.items].map((i: { pcode: string }) => i.pcode)).toEqual(ten.body.items.map((i: { pcode: string }) => i.pcode));

    const kabul = DisplacementDistricts.parse((await http(app).get('/v1/displacement/districts?province=AF01&limit=200')).body);
    expect(kabul.items.every((i) => i.pcode.startsWith('AF01'))).toBe(true);
    expect(kabul.districts).toBe(kabul.items.length);

    const all = DisplacementDistricts.parse((await http(app).get('/v1/displacement/districts?sort=idp_returns&limit=200')).body);
    for (const i of all.items) {
      for (const f of [i.idpArrivals.latest, i.idpArrivals.total, i.idpReturns.latest, i.idpReturns.total, i.returnsFromAbroad.latest, i.returnsFromAbroad.total]) {
        if (f.people !== null) expect(f.people === 0 || f.people >= 5).toBe(true);
        if (f.suppressed) expect(f.people).toBeNull();
      }
    }
    expect((await http(app).get('/v1/displacement/districts?cursor=nonsense')).status).toBe(400);
    expect((await http(app).get('/v1/displacement/districts?sort=people')).status).toBe(400);
    expect((await http(app).get('/v1/displacement/districts?province=Kabul')).status).toBe(400);
  }, SLOW);

  it('shows one district with every round, how it was moved and the source codes', async () => {
    // A district split since IOM's list: the figure is a share, said so on the row.
    const split = await db.query<{ pcode: string }>(`SELECT district_pcode AS pcode FROM displacement_district WHERE basis = 'split' ORDER BY district_pcode LIMIT 1`);
    const pcode = split.rows[0]!.pcode;
    const res = await http(app).get(`/v1/displacement/districts/${pcode}`);
    expect(res.status).toBe(200);
    const body = DisplacementDistrict.parse(res.body);
    expect(body.district.pcode).toBe(pcode);
    expect(body.rounds.map((r) => r.dataset)).toEqual(['iom-cva-r3', 'iom-cva-r2', 'iom-cva-r1', 'iom-bma-r16', 'iom-bma-r15']);
    expect(body.rounds.every((r) => r.basis === 'split')).toBe(true);
    expect(body.datasets.map((d) => d.key)).toEqual(body.rounds.map((r) => r.dataset));
    const r16 = body.rounds.find((r) => r.dataset === 'iom-bma-r16')!;
    expect(r16.figures.map((f) => f.category).sort()).toEqual(['idp_arrivals', 'idp_departures', 'idp_returns', 'out_migrants', 'returns_from_abroad']);
  });

  it('answers 404 for an unknown or malformed district code, as /districts/:pcode does', async () => {
    expect((await http(app).get('/v1/displacement/districts/AF9999')).status).toBe(404);
    expect((await http(app).get('/v1/displacement/districts/kabul')).status).toBe(404);
  });

  it('cannot be changed by the application role', async () => {
    for (const table of ['displacement_datasets', 'displacement_district', 'displacement_national']) {
      await expect(db.query(`DELETE FROM ${table}`)).rejects.toMatchObject({ code: '42501' });
    }
  });
});
