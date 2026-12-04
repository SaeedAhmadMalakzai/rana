/**
 * Village-level model estimates for an emergency (2026-11-21). Tables are filled by
 * seed:reference (seed/village-estimates.ts) from scripts/build_geo.py villages.
 * Public rules (ledger/views.ts): village points rounded to 2 decimals and only for confirmed
 * villages; estimates under 5 people are not published; no grid cells, outlines or damage
 * points are served, only per-village results.
 */
import { z } from 'zod';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { ApiError } from '../common/problem';
import { DataSource, VillageEstimates } from '../contract/schemas';
import { publicCoords, SMALL_COUNT } from '../ledger/views';
import { DAMAGE_WINDOW_DAYS } from './context.repo';

export const VILLAGE_METHOD =
  'Each place mapped in OpenStreetMap gets the part of its district that is closer to it than to any other mapped place. ' +
  'People: the WorldPop 2026 grid cells in that area, scaled so the places of a district add up to its OCHA COD-PS 2027 population. ' +
  'Buildings: OpenStreetMap building outlines whose centre falls in the area. OpenStreetMap maps only some villages, so one area ' +
  'often holds several real villages. This is a model estimate, not a count.';

export const VILLAGE_SOURCES: z.infer<typeof DataSource>[] = [
  {
    name: 'WorldPop population grid 2026, 100 m, constrained (R2025A)',
    year: 2026,
    licence: "Listed on HDX as 'Other' (WorldPop terms of use)",
    url: 'https://data.humdata.org/dataset/worldpop-population-counts-2015-2030-afg',
  },
  { name: 'OCHA COD-PS district population estimate 2027', year: 2027, licence: 'CC BY-IGO', url: 'https://data.humdata.org/dataset/cod-ps-afg' },
  {
    name: 'OpenStreetMap populated places and buildings (HOT export, 2 Nov 2026)',
    year: 2026,
    licence: 'ODbL (© OpenStreetMap contributors)',
    url: 'https://data.humdata.org/dataset/hotosm_afg_buildings',
  },
];

const UNOSAT_VILLAGE_SOURCE: Pick<z.infer<typeof DataSource>, 'name' | 'licence'> = {
  name: 'UNITAR-UNOSAT satellite damage assessment',
  licence: 'CC BY-SA: tables derived from it, like the damage column here, carry the same licence',
};

/** Order key: estimates under 5 sort as 0, so neither the order nor a cursor reveals them. */
const ORDER_KEY = `CASE WHEN v.people IS NULL THEN -1 WHEN v.people < ${SMALL_COUNT} THEN 0 ELSE v.people END`;

interface VillageRow {
  id: string;
  name: string;
  district_pcode: string;
  lon: number | null;
  lat: number | null;
  source: 'osm' | 'gazetteer' | 'field';
  confirmed: boolean;
  code: string | null;
  district_name: string;
  district_population: number | null;
  people: number | null;
  buildings: number;
  area_km2: number;
  order_key: number;
  structures: number | null;
  destroyed: number | null;
  analysis: string | null;
  image_on: string | null;
}

/** Districts of the emergency (or the one asked for) and the UNOSAT analyses matched to it. */
const SCOPE = `
  WITH ed AS (
    SELECT district_pcode FROM emergency_districts WHERE emergency_id = $1 AND ($2::text IS NULL OR district_pcode = $2)
  ), matched AS (
    SELECT DISTINCT a.analysis
      FROM emergencies e
      JOIN emergency_districts x ON x.emergency_id = e.id
      JOIN damage_assessments a ON a.district_pcode = x.district_pcode AND a.hazard = e.hazard
                               AND a.event_on BETWEEN e.started_on - $3::int AND e.started_on + $4::int
     WHERE e.id = $1
  ), visible AS (
    SELECT v.* FROM village_estimates v
      JOIN ed ON ed.district_pcode = v.district_pcode
      JOIN places p ON p.id = v.place_id AND p.removed_at IS NULL AND p.merged_into_id IS NULL AND p.confirmed
  )`;

export async function emergencyVillages(
  db: Queryable,
  emergencyId: string,
  q: { district?: string; limit: number; cursor?: string },
): Promise<z.infer<typeof VillageEstimates>> {
  const c = decodeCursor(q.cursor, 2);
  if (c && (typeof c[0] !== 'number' || !Number.isInteger(c[0]) || typeof c[1] !== 'string' || !/^[0-9a-f-]{36}$/i.test(c[1]))) {
    throw new ApiError('validation', { errors: [{ field: 'cursor', message: 'The cursor is not valid. Start again without it.' }] });
  }
  const scope = [emergencyId, q.district ?? null, DAMAGE_WINDOW_DAYS.before, DAMAGE_WINDOW_DAYS.after];
  const [rows, summary, analyses] = await Promise.all([
    queryRows<VillageRow>(
      db,
      `${SCOPE}
       SELECT p.id, p.name, p.district_pcode, p.lon, p.lat, p.source, p.confirmed, p.code, d.name AS district_name,
              d.population AS district_population, v.people, v.buildings, v.area_km2::float8 AS area_km2,
              (${ORDER_KEY})::int AS order_key, dm.structures, dm.destroyed, dm.analysis, dm.image_on
         FROM visible v
         JOIN places p ON p.id = v.place_id
         JOIN districts d ON d.pcode = v.district_pcode
         LEFT JOIN LATERAL (
           SELECT vd.structures, vd.destroyed, vd.analysis,
                  (SELECT min(a.image_on)::text FROM damage_assessments a WHERE a.analysis = vd.analysis) AS image_on
             FROM village_damage vd JOIN matched m ON m.analysis = vd.analysis
            WHERE vd.place_id = v.place_id
            ORDER BY vd.structures DESC, vd.analysis
            LIMIT 1) dm ON true
        WHERE ($5::int IS NULL OR ((${ORDER_KEY}) < $5::int OR ((${ORDER_KEY}) = $5::int AND p.id > $6::uuid)))
        ORDER BY order_key DESC, p.id
        LIMIT $7`,
      [...scope, c ? Number(c[0]) : null, c ? String(c[1]) : null, q.limit + 1],
    ),
    queryOne<{ villages: number; districts: number; people: string; buildings: string; emergency_districts: number; year: number | null }>(
      db,
      `${SCOPE}
       SELECT (SELECT count(*)::int FROM visible) AS villages, (SELECT count(DISTINCT district_pcode)::int FROM visible) AS districts,
              (SELECT coalesce(sum(people), 0)::text FROM visible) AS people, (SELECT coalesce(sum(buildings), 0)::text FROM visible) AS buildings,
              (SELECT count(*)::int FROM ed) AS emergency_districts, (SELECT max(population_year)::int FROM visible) AS year`,
      scope,
    ),
    queryRows<{ analysis: string; year: number; url: string | null }>(
      db,
      `${SCOPE}
       SELECT a.analysis, min(extract(year FROM a.event_on))::int AS year, min(a.source_url) AS url
         FROM damage_assessments a
        WHERE a.analysis IN (SELECT vd.analysis FROM village_damage vd JOIN matched m ON m.analysis = vd.analysis JOIN visible v ON v.place_id = vd.place_id)
        GROUP BY a.analysis ORDER BY a.analysis`,
      scope,
    ),
  ]);
  const hasMore = rows.length > q.limit;
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  const s = summary!;
  return {
    items: page.map((r) => {
      const shown = r.people !== null && r.people >= SMALL_COUNT;
      const pop = r.district_population ?? 0;
      return {
        place: publicCoords({ id: r.id, name: r.name, districtPcode: r.district_pcode, lon: r.lon, lat: r.lat, source: r.source, confirmed: r.confirmed, code: r.code }),
        districtPcode: r.district_pcode,
        districtName: r.district_name,
        people: shown ? r.people : null,
        peopleSuppressed: r.people !== null && r.people < SMALL_COUNT,
        shareOfDistrictPct: shown && pop > 0 ? Math.min(100, Math.floor((100 * r.people!) / pop)) : null,
        buildings: r.buildings,
        areaKm2: Math.round(r.area_km2 * 100) / 100,
        damage: r.structures !== null && r.analysis && r.image_on ? { structures: r.structures, destroyed: r.destroyed ?? 0, analysis: r.analysis, imageOn: r.image_on } : null,
      };
    }),
    nextCursor: hasMore && last ? encodeCursor([last.order_key, last.id]) : null,
    summary: {
      villages: s.villages,
      districts: s.districts,
      districtsWithoutPlaces: Math.max(0, s.emergency_districts - s.districts),
      people: Number(s.people),
      buildings: Number(s.buildings),
      populationYear: s.year ?? 2027,
      damageAnalyses: analyses.map((a) => a.analysis),
    },
    method: VILLAGE_METHOD,
    sources: analyses.length ? [...VILLAGE_SOURCES, { ...UNOSAT_VILLAGE_SOURCE, year: analyses[0]!.year, url: analyses[0]!.url }] : VILLAGE_SOURCES,
  };
}
