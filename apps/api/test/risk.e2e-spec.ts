import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { RiskDistrict, RiskDistricts, RiskOverview } from '../src/contract/schemas';
import { dataPath, numOrNull, readCsv } from '../src/seed/files';
import { createApp, http, testPool } from './helpers';

/**
 * Hazard and risk context (2026-11-21): HeiGIT counts moved to the 457 districts, CLIMADA points
 * counted per district, INFORM national only. Checked against data/processed/risk_*.csv.
 */
const SLOW = 30_000;

describe('risk', () => {
  let app: NestExpressApplication;
  let db: Pool;
  const heigit = readCsv(dataPath('processed', 'risk_districts_heigit.csv'));
  const climada = readCsv(dataPath('processed', 'risk_districts_climada.csv'));
  const inform = readCsv(dataPath('processed', 'risk_national.csv'));
  const heigitSum = (m: string) => heigit.filter((r) => r.measure === m).reduce((s, r) => s + numOrNull(r.value)!, 0);
  const pct = (a: number, b: number) => Math.round((1000 * a) / b) / 10;

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it(
    'gives the INFORM score for the country only, the country shares and the sources not used',
    async () => {
      const res = await http(app).get('/v1/risk');
      expect(res.status).toBe(200);
      const body = RiskOverview.parse(res.body);
      const v = (m: string) => Number(inform.find((r) => r.measure === m)!.value);
      expect(body.national).toMatchObject({ riskClass: v('risk_class'), globalRank: v('global_rank'), overallRisk: v('overall_risk'), vulnerability: v('vulnerability_risk') });
      // Moving the counts to the 457 districts keeps the country totals, so the shares are HeiGIT's.
      expect(body.countryShares.floodChildrenPct).toBe(pct(heigitSum('children_u15_flood_rp100'), heigitSum('children_u15')));
      expect(body.countryShares.ruralAccessPct).toBe(pct(heigitSum('rural_near_road'), heigitSum('rural_population')));
      expect(body.floodedKm2).toBeCloseTo(climada.reduce((s, r) => s + numOrNull(r.flood_km2)!, 0), 1);
      expect(body.districts.total).toBe(457);
      expect(body.districts.withFloods).toBe(climada.filter((r) => r.flood_cells !== '0').length);
      expect(body.notLoaded.map((n) => n.name).join(' | ')).toMatch(/GAR15.*Drought.*Nexus/);
      expect(body.datasets.map((d) => d.key)).toEqual(['heigit', 'climada-flood', 'climada-earthquake', 'inform']);
      expect(body.datasets.find((d) => d.key === 'heigit')!.licence).toMatch(/^CC BY-SA/);
      expect(body.datasets.find((d) => d.key === 'inform')!.geography).toBe('national');
    },
    SLOW,
  );

  it(
    'ranks all 457 districts, highest first, across pages that do not overlap',
    async () => {
      const seen: string[] = [];
      const keys: number[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res = await http(app).get(`/v1/risk/districts?sort=flood_children&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        expect(res.status).toBe(200);
        const body = RiskDistricts.parse(res.body);
        expect(body.districts).toBe(457);
        for (const i of body.items) {
          seen.push(i.pcode);
          keys.push(i.floodChildren.people ?? (i.floodChildren.suppressed ? 0 : -1));
          if (i.floodChildren.people !== null) expect(i.floodChildren.people === 0 || i.floodChildren.people >= 5).toBe(true);
        }
        cursor = body.nextCursor;
        pages += 1;
      } while (cursor && pages < 5);
      expect(seen).toHaveLength(457);
      expect(new Set(seen).size).toBe(457);
      expect([...keys].sort((a, b) => b - a)).toEqual(keys);
    },
    SLOW,
  );

  it(
    'puts the lowest rural road access first and sums only published counts',
    async () => {
      const res = await http(app).get('/v1/risk/districts?sort=rural_access&limit=50');
      const body = RiskDistricts.parse(res.body);
      const shares = body.items.map((i) => i.ruralAccessPct ?? Infinity);
      expect([...shares].sort((a, b) => a - b)).toEqual(shares);
      const all = await http(app).get('/v1/risk/districts?sort=flood_children&limit=200&province=AF09');
      const p = RiskDistricts.parse(all.body);
      expect(p.items.every((i) => i.pcode.startsWith('AF09'))).toBe(true);
      expect(p.totals.floodChildren).toBe(p.items.reduce((s, i) => s + (i.floodChildren.people ?? 0), 0));
    },
    SLOW,
  );

  it(
    "shows one district with HeiGIT's own codes and how they became this district",
    async () => {
      const { rows } = await db.query<{ district_pcode: string; source_pcodes: string[] }>(
        "SELECT district_pcode, source_pcodes FROM risk_district WHERE dataset = 'heigit' AND basis = 'split' AND measure = 'population' ORDER BY district_pcode LIMIT 1",
      );
      const split = rows[0]!;
      const res = await http(app).get(`/v1/risk/districts/${split.district_pcode}`);
      expect(res.status).toBe(200);
      const body = RiskDistrict.parse(res.body);
      expect(body.basis).toBe('split');
      expect(body.sourcePcodes).toEqual(split.source_pcodes);
      const c = climada.find((r) => r.pcode === split.district_pcode)!;
      expect(body.indicators.floodedKm2).toBe(numOrNull(c.flood_km2));
      expect(body.national?.riskClass).toBe(5);
      expect(body.note).toMatch(/never added/);
    },
    SLOW,
  );

  it('answers 404 for an unknown or malformed district code and 400 for a bad cursor', async () => {
    expect((await http(app).get('/v1/risk/districts/AF9999')).status).toBe(404);
    expect((await http(app).get('/v1/risk/districts/kabul')).status).toBe(404);
    expect((await http(app).get('/v1/risk/districts?cursor=bm90LWEtY3Vyc29y')).status).toBe(400);
    expect((await http(app).get('/v1/risk/districts?sort=everything')).status).toBe(400);
  });

  it('cannot be changed by the application role', async () => {
    for (const table of ['risk_datasets', 'risk_district', 'risk_national']) {
      await expect(db.query(`DELETE FROM ${table}`)).rejects.toMatchObject({ code: '42501' });
    }
  });
});
