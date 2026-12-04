import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { EmergencyDetail } from '../src/contract/schemas';
import { dataPath, numOrNull, readCsv } from '../src/seed/files';
import { createApp, http, testPool } from './helpers';

/**
 * UNOSAT flood and mudflow areas (2026-11-21): one row per UNOSAT layer of event FL20240512AFG,
 * matched to the 2024 northern floods like the satellite damage. Checked against
 * data/processed/flood_extents_unosat.csv.
 */
const FLOODS_2024 = 'north-floods-2024';
const QUAKE_2023 = 'herat-earthquakes-2023';

/** The emergency detail runs every context query: more than Jest's 5 s default on a busy machine. */
const SLOW = 30_000;

interface GeoFeature {
  type: 'Feature';
  properties: { layer: string; kind: string; imageOn: string; areaKm2: number; licence: string };
  geometry: { type: 'MultiPolygon'; coordinates: number[][][][] };
}

describe('flood extents', () => {
  let app: NestExpressApplication;
  let db: Pool;
  const csv = readCsv(dataPath('processed', 'flood_extents_unosat.csv'));
  const drawn = csv.filter((r) => r.kind !== 'analysis_extent');

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('loads every UNOSAT layer with its own area and the CC BY-SA licence', async () => {
    const { rows } = await db.query<{ layer: string; area_km2: string; licence: string; valid: boolean }>(
      'SELECT layer, area_km2::text, licence, ST_IsValid(geom) AS valid FROM flood_extents ORDER BY layer',
    );
    expect(rows.map((r) => r.layer)).toEqual(csv.map((r) => r.layer).sort());
    for (const r of rows) {
      const source = csv.find((c) => c.layer === r.layer)!;
      expect(Number(r.area_km2)).toBeCloseTo(numOrNull(source.area_km2)!, 3);
      expect(r.licence).toMatch(/^CC BY-SA/);
      expect(r.valid).toBe(true);
    }
  });

  it(
    'lists the water and mudflow layers on the 2024 northern floods, with the area each image covered',
    async () => {
      const res = await http(app).get(`/v1/emergencies/${FLOODS_2024}`);
      expect(res.status).toBe(200);
      const floods = EmergencyDetail.parse(res.body).floodExtents!;
      expect(floods.map((f) => f.layer).sort()).toEqual(drawn.map((r) => r.layer).sort());
      const total = floods.reduce((s, f) => s + f.areaKm2, 0);
      const expected = drawn.reduce((s, r) => s + numOrNull(r.area_km2)!, 0);
      expect(total).toBeCloseTo(expected, 3);
      for (const f of floods) {
        expect(['flood', 'mudflow']).toContain(f.kind);
        expect(f.eventCode).toBe('FL20240512AFG');
        expect(f.licence).toMatch(/derived from these outlines carry the same licence/);
        expect(f.url).toMatch(/^https:\/\/data\.humdata\.org\//);
        expect(f.analysedKm2).not.toBeNull();
        expect(f.analysedKm2!).toBeGreaterThan(f.areaKm2);
        expect(f.districts.length).toBeGreaterThan(0);
      }
      const city = floods.find((f) => f.layer === 'PHR_20240514_FloodExtent_BanghlanCity')!;
      expect(city.districts.map((d) => d.pcode)).toEqual(['AF0905']);
    },
    SLOW,
  );

  it(
    'gives an unrelated emergency no flood areas and an empty map layer',
    async () => {
      const res = await http(app).get(`/v1/emergencies/${QUAKE_2023}`);
      expect(res.status).toBe(200);
      expect(res.body.floodExtents).toEqual([]);
      const geo = await http(app).get(`/v1/emergencies/${QUAKE_2023}/flood-extents.geojson`);
      expect(geo.status).toBe(200);
      expect(JSON.parse(geo.text)).toEqual({ type: 'FeatureCollection', features: [] });
    },
    SLOW,
  );

  it(
    'serves the simplified outlines as GeoJSON with 5 decimals at most and no points',
    async () => {
      const res = await http(app).get(`/v1/emergencies/${FLOODS_2024}/flood-extents.geojson`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/^application\/geo\+json/);
      const fc = JSON.parse(res.text) as { type: string; features: GeoFeature[] };
      expect(fc.type).toBe('FeatureCollection');
      expect(fc.features.map((f) => f.properties.layer).sort()).toEqual(drawn.map((r) => r.layer).sort());
      for (const f of fc.features) {
        expect(f.geometry.type).toBe('MultiPolygon');
        expect(f.properties.licence).toMatch(/^CC BY-SA/);
        for (const poly of f.geometry.coordinates)
          for (const ring of poly)
            for (const [lon, lat] of ring) {
              expect(Math.round(lon! * 1e5) / 1e5).toBe(lon);
              expect(Math.round(lat! * 1e5) / 1e5).toBe(lat);
            }
      }
      // Kept small enough to draw: about 170 KB for the four layers.
      expect(res.text.length).toBeLessThan(400_000);
    },
    SLOW,
  );

  it('answers 404 for an unknown emergency', async () => {
    expect((await http(app).get('/v1/emergencies/no-such-emergency/flood-extents.geojson')).status).toBe(404);
  });

  it('cannot be changed by the application role', async () => {
    await expect(db.query('DELETE FROM flood_extents')).rejects.toMatchObject({ code: '42501' });
  });
});
