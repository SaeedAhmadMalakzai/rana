/**
 * UNOSAT flood and mudflow areas for an emergency (2026-11-21). Table filled by seed:reference
 * (seed/flood-extents.ts) from scripts/build_geo.py floods. Matched like the satellite damage:
 * a flood emergency, an image from 3 days before to 30 days after its start, a district in common.
 * Areas only: no building or damage points. CC BY-SA, said on every answer.
 */
import { z } from 'zod';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { FloodExtent } from '../contract/schemas';
import { DAMAGE_WINDOW_DAYS } from './context.repo';

const MATCHED = `
  WITH ed AS (SELECT district_pcode FROM emergency_districts WHERE emergency_id = $1),
  m AS (
    SELECT f.* FROM flood_extents f JOIN emergencies e ON e.id = $1
     WHERE e.hazard = 'flood'
       AND f.image_on BETWEEN e.started_on - $2::int AND e.started_on + $3::int
       AND f.district_pcodes && ARRAY(SELECT district_pcode FROM ed)
  )`;

const params = (emergencyId: string) => [emergencyId, DAMAGE_WINDOW_DAYS.before, DAMAGE_WINDOW_DAYS.after];

/** Water and mudflow seen, one item per layer, with the area the same image covered. */
export async function floodExtents(db: Queryable, emergencyId: string): Promise<z.infer<typeof FloodExtent>[]> {
  const rows = await queryRows<{
    layer: string;
    kind: 'flood' | 'mudflow';
    place: string;
    sensor: string;
    image_on: string;
    area_km2: number;
    analysed_km2: number | null;
    districts: { pcode: string; name: string }[];
    event_code: string;
    source: string;
    licence: string;
    url: string | null;
  }>(
    db,
    `${MATCHED}
     SELECT m.layer, m.kind, m.place, m.sensor, m.image_on::text AS image_on, m.area_km2::float8 AS area_km2,
            (SELECT a.area_km2::float8 FROM m a WHERE a.kind = 'analysis_extent' AND a.place = m.place AND a.sensor = m.sensor AND a.image_on = m.image_on
              ORDER BY a.area_km2 DESC LIMIT 1) AS analysed_km2,
            (SELECT coalesce(json_agg(json_build_object('pcode', d.pcode, 'name', d.name) ORDER BY d.name), '[]'::json)
               FROM districts d WHERE d.pcode = ANY(m.district_pcodes)) AS districts,
            m.event_code, m.source, m.licence, m.url
       FROM m WHERE m.kind <> 'analysis_extent'
      ORDER BY m.image_on, m.kind, m.place, m.layer`,
    params(emergencyId),
  );
  return rows.map((r) => ({
    layer: r.layer,
    kind: r.kind,
    place: r.place,
    sensor: r.sensor,
    imageOn: r.image_on,
    areaKm2: r.area_km2,
    analysedKm2: r.analysed_km2,
    districts: r.districts,
    eventCode: r.event_code,
    source: r.source,
    licence: r.licence,
    url: r.url,
  }));
}

/** The simplified outlines as a GeoJSON FeatureCollection (5 decimals), for the emergency map. */
export async function floodExtentsGeo(db: Queryable, emergencyId: string): Promise<string> {
  const r = await queryOne<{ fc: unknown }>(
    db,
    `${MATCHED}
     SELECT json_build_object('type', 'FeatureCollection', 'features', COALESCE(json_agg(json_build_object(
              'type', 'Feature',
              'properties', json_build_object('layer', m.layer, 'kind', m.kind, 'place', m.place, 'sensor', m.sensor,
                                              'imageOn', m.image_on::text, 'areaKm2', m.area_km2::float8, 'licence', m.licence),
              'geometry', ST_AsGeoJSON(m.geom, 5)::json) ORDER BY m.image_on, m.layer), '[]'::json)) AS fc
       FROM m WHERE m.kind <> 'analysis_extent'`,
    params(emergencyId),
  );
  return JSON.stringify(r?.fc ?? { type: 'FeatureCollection', features: [] });
}
