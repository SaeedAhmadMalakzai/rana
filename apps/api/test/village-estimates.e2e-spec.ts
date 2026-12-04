import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { VillageEstimates } from '../src/contract/schemas';
import { dataPath, intOrNull, readCsv } from '../src/seed/files';
import { createApp, http, KUNAR, testPool } from './helpers';

/**
 * Village-level model estimates (2026-11-21): WorldPop 2026 people and OSM buildings in each
 * mapped place's nearest-place area, scaled to the district's COD-PS 2027 population, with
 * UNOSAT damaged structures. Checked against data/processed/village_estimates.csv.
 */
const FLOODS_2024 = 'north-floods-2024';
const QUAKE_2022 = 'paktika-khost-earthquake-2022';

/** Reads whole processed files or many pages: more than Jest's 5 s default on a busy machine. */
const SLOW = 30_000;

describe('village estimates', () => {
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

  it('answers in the contract shape, labelled as a model estimate with its sources', async () => {
    const res = await http(app).get(`/v1/emergencies/${FLOODS_2024}/villages?limit=25`);
    expect(res.status).toBe(200);
    const body = VillageEstimates.parse(res.body);
    expect(body.items.length).toBe(25);
    expect(body.nextCursor).toEqual(expect.any(String));
    expect(body.method).toMatch(/model estimate, not a count/);
    const names = body.sources.map((s) => s.name).join(' | ');
    expect(names).toMatch(/WorldPop/);
    expect(names).toMatch(/COD-PS/);
    expect(names).toMatch(/OpenStreetMap/);
    for (const s of body.sources) expect(s.licence.length).toBeGreaterThan(2);
    expect(body.summary.populationYear).toBe(2027);
    expect(body.summary.villages).toBeGreaterThan(400);
    expect(body.summary.districts + body.summary.districtsWithoutPlaces).toBe(74);
  });

  it('sorts by people, publishes village points at 2 decimals only, and never an estimate under 5', async () => {
    const res = await http(app).get(`/v1/emergencies/${FLOODS_2024}/villages?limit=200`);
    const items = VillageEstimates.parse(res.body).items;
    const people = items.map((i) => i.people ?? -1);
    expect([...people].sort((a, b) => b - a)).toEqual(people);
    for (const i of items) {
      expect(i.place.confirmed).toBe(true);
      for (const v of [i.place.lon, i.place.lat]) {
        expect(v).not.toBeNull();
        expect(Math.round(v! * 100) / 100).toBe(v);
      }
      if (i.people !== null) expect(i.people).toBeGreaterThanOrEqual(5);
      if (i.peopleSuppressed) expect(i.people).toBeNull();
    }
  });

  it('pages with a cursor without repeating or skipping a village', async () => {
    const first = await http(app).get(`/v1/emergencies/${QUAKE_2022}/villages?limit=5`);
    const second = await http(app).get(`/v1/emergencies/${QUAKE_2022}/villages?limit=5&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    const all = await http(app).get(`/v1/emergencies/${QUAKE_2022}/villages?limit=10`);
    expect([...first.body.items, ...second.body.items].map((i: { place: { id: string } }) => i.place.id)).toEqual(
      all.body.items.slice(0, 10).map((i: { place: { id: string } }) => i.place.id),
    );
    const bad = await http(app).get(`/v1/emergencies/${QUAKE_2022}/villages?cursor=nonsense`);
    expect(bad.status).toBe(400);
  });

  it('adds every district with places up to its 2027 population exactly', async () => {
    const r = await db.query<{ pcode: string; people: string; population: number }>(
      `SELECT v.district_pcode AS pcode, sum(v.people)::text AS people, d.population
         FROM village_estimates v JOIN districts d ON d.pcode = v.district_pcode
        GROUP BY v.district_pcode, d.population`,
    );
    expect(r.rows.length).toBe(384);
    for (const row of r.rows) expect(Number(row.people)).toBe(row.population);
  }, SLOW);

  it('loads every row of the processed file, with the same buildings total', async () => {
    const csv = readCsv(dataPath('processed', 'village_estimates.csv'));
    const r = await db.query<{ n: number; buildings: string }>('SELECT count(*)::int AS n, sum(buildings)::text AS buildings FROM village_estimates');
    expect(r.rows[0]!.n).toBe(csv.length);
    expect(Number(r.rows[0]!.buildings)).toBe(csv.reduce((s, row) => s + (intOrNull(row.buildings) ?? 0), 0));
    const dmg = readCsv(dataPath('processed', 'village_damage_unosat.csv'));
    const d = await db.query<{ n: number; s: string }>('SELECT count(*)::int AS n, sum(structures)::text AS s FROM village_damage');
    expect(d.rows[0]!.n).toBe(dmg.length);
    expect(Number(d.rows[0]!.s)).toBe(dmg.reduce((s, row) => s + (intOrNull(row.structures) ?? 0), 0));
  }, SLOW);

  it('gives the district view all its villages, and the same figures as the emergency view', async () => {
    const r = await db.query<{ pcode: string; n: number; pop: number }>(
      `SELECT v.district_pcode AS pcode, count(*)::int AS n, d.population AS pop
         FROM village_estimates v JOIN districts d ON d.pcode = v.district_pcode
         JOIN emergency_districts ed ON ed.district_pcode = v.district_pcode JOIN emergencies e ON e.id = ed.emergency_id AND e.slug = $1
        GROUP BY v.district_pcode, d.population ORDER BY count(*) DESC, v.district_pcode LIMIT 1`,
      [FLOODS_2024],
    );
    const { pcode, n, pop } = r.rows[0]!;
    const res = await http(app).get(`/v1/emergencies/${FLOODS_2024}/villages?district=${pcode}&limit=200`);
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({ villages: n, districts: 1, districtsWithoutPlaces: 0, people: pop });
    expect(res.body.items.every((i: { districtPcode: string }) => i.districtPcode === pcode)).toBe(true);
  });

  it('counts UNOSAT damaged structures per village for the matched analyses only', async () => {
    const quake = VillageEstimates.parse((await http(app).get(`/v1/emergencies/${QUAKE_2022}/villages?limit=200`)).body);
    expect(quake.summary.damageAnalyses.length).toBeGreaterThan(0);
    expect(quake.sources.some((s) => /UNOSAT/.test(s.name) && /CC BY-SA/.test(s.licence))).toBe(true);
    const damaged = quake.items.filter((i) => i.damage);
    expect(damaged.length).toBeGreaterThan(0);
    for (const i of damaged) {
      expect(quake.summary.damageAnalyses).toContain(i.damage!.analysis);
      expect(i.damage!.destroyed).toBeLessThanOrEqual(i.damage!.structures);
    }
    // A village's figure is one analysis, never a sum: it cannot exceed that analysis's total.
    const totals = new Map(
      (await db.query<{ analysis: string; n: number }>(`SELECT analysis, sum(destroyed + severe + moderate + possible + damaged)::int AS n FROM damage_assessments GROUP BY analysis`)).rows.map(
        (r) => [r.analysis, r.n],
      ),
    );
    for (const i of damaged) expect(i.damage!.structures).toBeLessThanOrEqual(totals.get(i.damage!.analysis)!);
    const herat = VillageEstimates.parse((await http(app).get('/v1/emergencies/herat-earthquakes-2023/villages')).body);
    expect(herat.summary.damageAnalyses).toEqual([]);
    expect(herat.items.every((i) => i.damage === null)).toBe(true);
    expect(herat.sources.some((s) => /UNOSAT/.test(s.name))).toBe(false);
  }, SLOW);

  it('answers 404 for an unknown emergency or a district outside it, and 400 for a bad district code', async () => {
    expect((await http(app).get('/v1/emergencies/no-such-emergency/villages')).status).toBe(404);
    expect((await http(app).get(`/v1/emergencies/${KUNAR}/villages?district=AF0101`)).status).toBe(404);
    expect((await http(app).get(`/v1/emergencies/${KUNAR}/villages?district=kabul`)).status).toBe(400);
    expect((await http(app).get(`/v1/emergencies/${KUNAR}/villages?limit=500`)).status).toBe(400);
  });

  it('cannot be changed by the application role', async () => {
    for (const table of ['village_estimates', 'village_damage']) {
      await expect(db.query(`DELETE FROM ${table}`)).rejects.toMatchObject({ code: '42501' });
    }
  });
});
