import type { Queryable } from '../db/pool';
import { queryOne } from '../db/pool';

/** Photos within this distance of the district boundary still count as inside (contract: buffer 2 km). */
export const GPS_BUFFER_M = 2000;

/** true/false when the district has a boundary, null when it has none. */
export async function gpsInsideDistrict(db: Queryable, pcode: string, lon: number, lat: number): Promise<boolean | null> {
  const r = await queryOne<{ inside: boolean | null }>(
    db,
    `SELECT CASE WHEN d.geom IS NULL THEN NULL
                 ELSE ST_Covers(d.geom, pt.g) OR ST_DWithin(d.geom::geography, pt.g::geography, $4) END AS inside
       FROM districts d, (SELECT ST_SetSRID(ST_MakePoint($2, $3), 4326) AS g) pt
      WHERE d.pcode = $1`,
    [pcode, lon, lat, GPS_BUFFER_M],
  );
  return r ? r.inside : null;
}
