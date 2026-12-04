import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { dataPath, intOrNull, readCsv } from '../src/seed/files';
import { createApp, http, KUNAR, testPool } from './helpers';

/**
 * Public context loaded by seed:reference (2026-11-21): people in need per district (JIAF 2026),
 * OSM facilities, OCHA 3W presence, UNOSAT damage and past emergencies from public records.
 * The figures are checked against the processed source files, so a loader that drops or
 * doubles rows fails here.
 */
const csvColumnSum = (file: string, column: string): number =>
  readCsv(dataPath('processed', file)).reduce((s, r) => s + (intOrNull(r[column]) ?? 0), 0);

const SECTORS = ['Education', 'Food security', 'Health', 'Nutrition', 'Protection', 'Shelter and NFI', 'WASH'];

describe('public context from reference data', () => {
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

  describe('people in need (JIAF 2026)', () => {
    it('gives a district its people in need, severity and sectors, with source and date', async () => {
      const res = await http(app).get('/v1/districts/AF1215');
      expect(res.status).toBe(200);
      const needs = res.body.needs;
      expect(needs).toMatchObject({ year: 2026, basis: 'same', sourcePcodes: ['AF1215'], publishedOn: '2026-02-19' });
      expect(needs.source).toMatch(/JIAF/);
      expect(needs.peopleInNeed).toBeGreaterThan(0);
      expect(needs.severity).toBeGreaterThanOrEqual(1);
      expect(needs.severity).toBeLessThanOrEqual(5);
      expect(needs.sectors.length).toBeGreaterThan(0);
      for (const s of needs.sectors) expect(['cccm', 'education', 'food_security', 'health', 'nutrition', 'protection', 'shelter', 'wash']).toContain(s.sector);
    });

    it('shares a split district by population and adds up a merged one', async () => {
      const [dawlat, chahi, kaldar] = await Promise.all(['AF2109', 'AF2116', 'AF2113'].map((p) => http(app).get(`/v1/districts/${p}`)));
      expect(dawlat.body.needs).toMatchObject({ basis: 'split', sourcePcodes: ['AF2109'] });
      expect(chahi.body.needs).toMatchObject({ basis: 'split', sourcePcodes: ['AF2109'] });
      expect(chahi.body.needs.severity).toBe(dawlat.body.needs.severity);
      // Kaldar (AF2113) holds old Kaldar and old Sharak-e-Hayratan (AF2116), which no 2026 district names.
      expect(kaldar.body.needs).toMatchObject({ basis: 'merged', sourcePcodes: ['AF2113', 'AF2116'] });
    });

    it('loses no one: the 457 districts add up to the source total', async () => {
      const r = await db.query<{ n: number; pin: string }>(`SELECT count(*)::int AS n, sum(pin)::text AS pin FROM district_needs WHERE year = 2026 AND sector = 'overall'`);
      expect(r.rows[0]!.n).toBe(457);
      expect(Number(r.rows[0]!.pin)).toBe(csvColumnSum('needs_jiaf_2026_districts.csv', 'pin'));
    });
  });

  describe('facilities mapped in OpenStreetMap', () => {
    it('counts them per district with the snapshot date and says they are not a full count', async () => {
      const res = await http(app).get('/v1/districts/AF0101');
      const f = res.body.facilities;
      expect(f.snapshotOn).toBe('2026-11-02');
      expect(f.source).toMatch(/OpenStreetMap/);
      expect(f.note).toMatch(/not a full count/);
      expect(f.health.hospital).toBeGreaterThan(0);
      expect(f.education.school).toBeGreaterThan(0);
    });

    it('counts each mapped site once: the districts add up to the site file less the points outside every district', async () => {
      const sites = readCsv(dataPath('processed', 'facilities_osm_points.csv'));
      const r = await db.query<{ n: number }>(`SELECT coalesce(sum(mapped), 0)::int AS n FROM district_facilities`);
      expect(r.rows[0]!.n).toBeLessThanOrEqual(sites.length);
      expect(r.rows[0]!.n).toBeGreaterThan(sites.length * 0.97);
      // A school mapped as several buildings is one site: no two sites of a category share a point.
      const keys = sites.map((s) => `${s.kind}/${s.category}/${s.lon}/${s.lat}`);
      expect(new Set(keys).size).toBe(keys.length);
    });

    it('gives zeros, not nothing, to a district with no mapped facility', async () => {
      const r = await db.query<{ pcode: string }>(`SELECT pcode FROM districts d WHERE NOT EXISTS (SELECT 1 FROM district_facilities f WHERE f.district_pcode = d.pcode) ORDER BY pcode LIMIT 1`);
      const res = await http(app).get(`/v1/districts/${r.rows[0]!.pcode}`);
      expect(res.body.facilities).toMatchObject({ health: { hospital: 0, clinic: 0, pharmacy: 0, other: 0 }, education: { school: 0, higher: 0 } });
    });
  });

  describe('organisations present (OCHA 3W)', () => {
    it('lists organisations reported in a district, latest first, with quarters and sectors', async () => {
      const res = await http(app).get('/v1/districts/AF1215');
      const p = res.body.presence;
      expect(p.source).toMatch(/3W/);
      expect(p.latestQuarter).toMatch(/^\d{4}Q[1-4]$/);
      expect(p.total).toBe(p.organisations.length);
      expect(p.total).toBeGreaterThan(0);
      const quarters = p.organisations.map((o: { lastQuarter: string }) => o.lastQuarter);
      expect([...quarters].sort().reverse()).toEqual(quarters);
      for (const o of p.organisations) {
        expect(o.org.slug).toEqual(expect.any(String));
        for (const s of o.sectors) expect(SECTORS).toContain(s);
        expect(o.firstQuarter <= o.lastQuarter).toBe(true);
      }
    });

    it('marks presence reported for a district that is now split', async () => {
      const res = await http(app).get('/v1/districts/AF2116');
      expect(res.body.presence.organisations.length).toBeGreaterThan(0);
      expect(res.body.presence.organisations.every((o: { shared: boolean }) => o.shared)).toBe(true);
    });

    it('shows an organisation where it reported presence', async () => {
      const r = await db.query<{ slug: string; n: number }>(
        `SELECT o.slug, count(DISTINCT p.district_pcode)::int AS n FROM org_presence p JOIN organisations o ON o.id = p.org_id
          WHERE o.merged_into_id IS NULL GROUP BY o.slug ORDER BY n DESC, o.slug LIMIT 1`,
      );
      const { slug, n } = r.rows[0]!;
      const res = await http(app).get(`/v1/organisations/${slug}`);
      expect(res.status).toBe(200);
      expect(res.body.presence.districts.length).toBeGreaterThanOrEqual(n);
      expect(res.body.presence.provinceCount).toBeGreaterThan(0);
      expect(res.body.presence.lastQuarter).toMatch(/^\d{4}Q[1-4]$/);
    });

    it("counts a merged duplicate's presence for the organisation it joined", async () => {
      const r = await db.query<{ slug: string; pcode: string }>(
        `SELECT t.slug, p.district_pcode AS pcode FROM org_presence p JOIN organisations o ON o.id = p.org_id JOIN organisations t ON t.id = o.merged_into_id
          ORDER BY t.slug, p.district_pcode LIMIT 1`,
      );
      if (!r.rows.length) return; // no merged organisation reported presence in this data
      const res = await http(app).get(`/v1/organisations/${r.rows[0]!.slug}`);
      expect(res.body.presence.districts.map((d: { pcode: string }) => d.pcode)).toContain(r.rows[0]!.pcode);
    });

    it('gives null presence to an organisation that reported none (a demo organisation)', async () => {
      const res = await http(app).get('/v1/organisations/kunar-valley-development-org');
      expect(res.status).toBe(200);
      expect(res.body.presence).toBeNull();
    });
  });

  describe('past emergencies from public records', () => {
    it('are real, closed, with incident figures and an empty ledger', async () => {
      const res = await http(app).get('/v1/emergencies/paktika-khost-earthquake-2022');
      expect(res.status).toBe(200);
      const e = res.body;
      expect(e).toMatchObject({ demo: false, status: 'closed', glide: 'EQ-2022-000232-AFG', usgsId: 'us7000hj3u', declaredBy: null, leadOrg: null, orgCount: 0 });
      expect(e.figures.killed).toBeGreaterThan(300);
      expect(e.districtCount).toBeGreaterThan(0);
      expect(e.totals.every((c: { delivered: number; promised: number }) => c.delivered === 0 && c.promised === 0)).toBe(true);
      expect(e.description).toMatch(/no delivery or promise records/);
    });

    it('keep Herat 2023 and the 2024 floods, now marked real', async () => {
      for (const slug of ['herat-earthquakes-2023', 'north-floods-2024', 'north-earthquake-2025', 'late-march-floods-2026']) {
        const res = await http(app).get(`/v1/emergencies/${slug}`);
        expect(res.status).toBe(200);
        expect(res.body.demo).toBe(false);
        expect(res.body.status).toBe('closed');
      }
    });

    it('the demo emergencies stay demo', async () => {
      const res = await http(app).get(`/v1/emergencies/${KUNAR}`);
      expect(res.body.demo).toBe(true);
    });
  });

  describe('UNOSAT satellite damage', () => {
    it('gives each analysis of the 2022 earthquake separately, with sensor, image date and districts', async () => {
      const res = await http(app).get('/v1/emergencies/paktika-khost-earthquake-2022');
      const damage = res.body.satelliteDamage as { analysis: string; sensor: string; imageOn: string; totals: Record<string, number>; districts: Record<string, number | string>[] }[];
      expect(damage.map((a) => a.analysis).sort()).toEqual([
        'JILIN_20220624_DamagedStructure_Gyan_Pakteka',
        'NS_20220624_DamagedStructures_Spera',
        'WV02_NewSat_20220627_DamagedStructures_Spera',
        'WV03_20220623_DamagedStructure_SperaDistrict',
        'WV03_20220623_DamagedStructure_TaniDistrict',
      ]);
      const all = damage.reduce((s, a) => s + Object.values(a.totals).reduce((x, v) => x + v, 0), 0);
      expect(all).toBe(209 + 83 + 148 + 173 + 226);
      for (const a of damage) {
        expect(a.imageOn >= '2022-06-22').toBe(true);
        const fromDistricts = a.districts.reduce((s, d) => s + Number(d.destroyed) + Number(d.severe) + Number(d.moderate) + Number(d.possible) + Number(d.damaged), 0);
        expect(fromDistricts).toBe(Object.values(a.totals).reduce((x, v) => x + v, 0));
      }
    });

    it('joins the 2024 Baghlan analyses to the 2024 floods and nothing to an unrelated emergency', async () => {
      const floods = await http(app).get('/v1/emergencies/north-floods-2024');
      expect(floods.body.satelliteDamage.map((a: { eventCode: string }) => a.eventCode)).toEqual(['FL20240512AFG', 'FL20240512AFG']);
      const herat = await http(app).get('/v1/emergencies/herat-earthquakes-2023');
      expect(herat.body.satelliteDamage).toEqual([]);
    });
  });

  describe('the application role', () => {
    it('can read the reference tables but not change them', async () => {
      await expect(db.query('SELECT 1 FROM district_needs LIMIT 1')).resolves.toBeDefined();
      for (const table of ['district_needs', 'org_presence', 'district_facilities', 'damage_assessments']) {
        await expect(db.query(`DELETE FROM ${table}`)).rejects.toMatchObject({ code: '42501' });
      }
    });
  });
});
