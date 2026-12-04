import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { ContextDistricts, DisplacementDistricts, RiskDistricts } from '../src/contract/schemas';
import { createApp, http, testPool } from './helpers';

/**
 * Every district with its context figures in one answer (2026-11-22), and the lighter district
 * outlines for the whole-country map. The figures must be the same as the rankings', with the same
 * small-count rule.
 */
const SLOW = 30_000;

interface GeoFeature {
  properties: { pcode: string };
  geometry: { type: string; coordinates: unknown };
}

/** Number of positions in a GeoJSON geometry. */
function positions(c: unknown): number {
  if (Array.isArray(c) && typeof c[0] === 'number') return 1;
  return Array.isArray(c) ? c.reduce((n: number, x) => n + positions(x), 0) : 0;
}

describe('context figures for every district', () => {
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

  it(
    'lists all 457 districts once, with the same figures as the risk and displacement rankings',
    async () => {
      const res = await http(app).get('/v1/context/districts');
      expect(res.status).toBe(200);
      const body = ContextDistricts.parse(res.body);
      expect(body.items).toHaveLength(457);
      expect(new Set(body.items.map((d) => d.pcode)).size).toBe(457);
      expect(body.note).toMatch(/never added/);

      const risk = RiskDistricts.parse((await http(app).get('/v1/risk/districts?sort=flood_children&limit=30')).body);
      for (const r of risk.items) {
        const d = body.items.find((x) => x.pcode === r.pcode)!;
        expect(d.risk).toMatchObject({
          floodChildren: r.floodChildren,
          ruralAccessPct: r.ruralAccessPct,
          hospitalHourPct: r.hospitalHourPct,
          floodedKm2: r.floodedKm2,
          shakingMmi: r.shakingMmi,
          basis: r.basis,
        });
      }

      const moves = DisplacementDistricts.parse((await http(app).get('/v1/displacement/districts?limit=30')).body);
      expect(body.displacement).toMatchObject({ key: moves.dataset.key, firstYear: moves.firstYear, latestYear: moves.latestYear });
      for (const m of moves.items) {
        const d = body.items.find((x) => x.pcode === m.pcode)!;
        expect(d.displacement).toEqual({ basis: m.basis, idpArrivals: m.idpArrivals, idpReturns: m.idpReturns, returnsFromAbroad: m.returnsFromAbroad });
      }
      expect(body.items.filter((d) => d.displacement !== null)).toHaveLength(moves.districts);
    },
    SLOW,
  );

  it(
    'never publishes 1 to 4 people, and gives the newest people-in-need figure',
    async () => {
      const body = ContextDistricts.parse((await http(app).get('/v1/context/districts')).body);
      for (const d of body.items) {
        const figures = [
          d.risk?.floodChildren,
          d.displacement?.idpArrivals.latest,
          d.displacement?.idpArrivals.total,
          d.displacement?.idpReturns.latest,
          d.displacement?.returnsFromAbroad.latest,
        ];
        for (const f of figures) if (f && f.people !== null) expect(f.people === 0 || f.people >= 5).toBe(true);
      }
      const { rows } = await db.query<{ district_pcode: string; year: number; pin: number | null; severity: number | null }>(
        `SELECT DISTINCT ON (district_pcode) district_pcode, year, pin, severity FROM district_needs
          WHERE sector = 'overall' ORDER BY district_pcode, year DESC`,
      );
      expect(body.items.filter((d) => d.needs !== null)).toHaveLength(rows.length);
      for (const r of rows.slice(0, 20)) {
        expect(body.items.find((d) => d.pcode === r.district_pcode)!.needs).toEqual({ year: r.year, peopleInNeed: r.pin, severity: r.severity });
      }
      if (rows.length) expect(body.needsYear).toBe(Math.max(...rows.map((r) => r.year)));
    },
    SLOW,
  );

  it(
    'gives lighter district outlines on request and keeps the default answer as it was',
    async () => {
      const full = await http(app).get('/v1/geo/districts.geojson');
      const low = await http(app).get('/v1/geo/districts.geojson?detail=low');
      expect(full.status).toBe(200);
      expect(low.status).toBe(200);
      expect(low.headers['content-type']).toMatch(/application\/geo\+json/);
      const f = JSON.parse(full.text) as { features: GeoFeature[] };
      const l = JSON.parse(low.text) as { features: GeoFeature[] };
      expect(l.features.map((x) => x.properties.pcode)).toEqual(f.features.map((x) => x.properties.pcode));
      expect(l.features.every((x) => positions(x.geometry.coordinates) >= 4)).toBe(true);
      const count = (fc: { features: GeoFeature[] }) => fc.features.reduce((n, x) => n + positions(x.geometry.coordinates), 0);
      expect(count(l)).toBeLessThan(count(f) / 2);
      expect(low.text.length).toBeLessThan(full.text.length / 2);
      // The default answer keeps five decimals.
      expect(full.text).toMatch(/\d+\.\d{5}[,\]]/);
      expect(low.text).not.toMatch(/\d+\.\d{4,}[,\]]/);
      expect((await http(app).get('/v1/geo/districts.geojson?detail=high')).status).toBe(400);
    },
    SLOW,
  );
});
