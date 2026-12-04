/**
 * UNOSAT flood and mudflow areas (seed:reference, allowed in production). Read from
 * data/processed/flood_extents_unosat.csv only (built by `python3 -I scripts/build_geo.py floods`):
 * one row per UNOSAT layer with its simplified outline as GeoJSON. Replaces the table's rows
 * inside the seed transaction.
 */
import type { PoolClient } from 'pg';
import { dataPath, numOrNull, readCsv } from './files';
import type { Log } from './reference';

export const FLOOD_SOURCE = 'UNITAR-UNOSAT, water and mudflow extent, Baghlan province (Pleiades and Sentinel-2 images)';
export const FLOOD_LICENCE = 'CC BY-SA: maps and tables derived from these outlines carry the same licence';
export const FLOOD_URL = 'https://data.humdata.org/dataset/water-extent-in-baghlan-e-jadid-district-baghlan-province-afghanistan-as-of-14-may-2024';
const KINDS = new Set(['flood', 'mudflow', 'analysis_extent']);
const PCODE = /^AF\d{4}$/;

export async function loadFloodExtents(client: PoolClient, log: Log): Promise<void> {
  const source = readCsv(dataPath('processed', 'flood_extents_unosat.csv'));
  await client.query('DELETE FROM flood_extents');
  for (const r of source) {
    const kind = (r.kind ?? '').trim();
    if (!KINDS.has(kind)) throw new Error(`flood extents: unknown kind ${kind}`);
    const districts = (r.districts ?? '').split(' ').filter((p) => PCODE.test(p));
    // One row at a time: each outline is a large GeoJSON text, kept well under the parameter limits.
    await client.query(
      `INSERT INTO flood_extents (layer, event_code, kind, place, sensor, image_on, area_km2, district_pcodes, geom, source, licence, url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($9), 4326)), $10, $11, $12)`,
      [
        (r.layer ?? '').trim(),
        (r.event_code ?? '').trim(),
        kind,
        (r.place ?? '').trim(),
        (r.sensor ?? '').trim(),
        (r.image_on ?? '').trim(),
        numOrNull(r.area_km2) ?? 0,
        districts,
        r.geojson ?? '',
        FLOOD_SOURCE,
        FLOOD_LICENCE,
        FLOOD_URL,
      ],
    );
  }
  const t = await client.query<{ n: number; drawn: number; km2: string; points: number }>(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE kind <> 'analysis_extent')::int AS drawn,
            coalesce(sum(area_km2) FILTER (WHERE kind <> 'analysis_extent'), 0)::text AS km2, coalesce(sum(ST_NPoints(geom)), 0)::int AS points
       FROM flood_extents`,
  );
  const s = t.rows[0]!;
  log(`UNOSAT flood extents: ${source.length} layers → ${s.n} rows (${s.drawn} water or mudflow, ${s.km2} km² seen; ${s.points} outline points)`);
}
