/**
 * USGS earthquake catalogue: magnitude 3 and above inside the box around
 * Afghanistan. Each check re-reads the last 30 days, because USGS revises
 * magnitudes and adds felt reports after an event.
 */
import { withTransaction } from '../db/pool';
import { insertRows } from '../seed/sql';
import { parseJson } from './fetch';
import { isRecord, num, RefreshContext, RefreshOutcome, text, upsertChanged } from './types';

const BASE = 'https://earthquake.usgs.gov/fdsnws/event/1/query';
const BOX = 'minlatitude=29.3&maxlatitude=38.5&minlongitude=60.4&maxlongitude=74.9';
const MIN_MAGNITUDE = 3;
const LOOKBACK_DAYS = 30;
const FIRST_LOAD_FROM = '2000-01-01';
const MAX_BYTES = 30 * 1024 * 1024;
const DAY_MS = 86_400_000;

export const EARTHQUAKE_COLUMNS = ['event_id', 'time_utc', 'magnitude', 'mag_type', 'place', 'lat', 'lon', 'depth_km', 'alert', 'felt_reports', 'mmi', 'url'] as const;

/** Rows for the earthquakes table from a USGS GeoJSON reply. Features without an id, time, magnitude or position are skipped. */
export function usgsRows(body: unknown): unknown[][] {
  const features = isRecord(body) && Array.isArray(body.features) ? body.features : [];
  const byId = new Map<string, unknown[]>();
  for (const f of features) {
    if (!isRecord(f) || !isRecord(f.properties) || !isRecord(f.geometry)) continue;
    const p = f.properties;
    const coords = Array.isArray(f.geometry.coordinates) ? (f.geometry.coordinates as unknown[]) : [];
    const id = text(f.id, 40);
    const [lon, lat, depth] = [num(coords[0]), num(coords[1]), num(coords[2])];
    const [time, mag] = [num(p.time), num(p.mag)];
    if (!id || time === null || mag === null || lon === null || lat === null || Math.abs(lon) > 180 || Math.abs(lat) > 90) continue;
    const url = text(p.url, 300);
    byId.set(id, [
      id, new Date(time).toISOString(), Math.round(mag * 10) / 10, text(p.magType, 20), text(p.place, 300), lat, lon, depth,
      text(p.alert, 20), num(p.felt) === null ? null : Math.round(num(p.felt)!), num(p.mmi),
      url && url.startsWith('https://earthquake.usgs.gov/') ? url : null,
    ]);
  }
  return [...byId.values()];
}

export async function refreshUsgs(ctx: RefreshContext): Promise<RefreshOutcome> {
  const last = await ctx.pool.query<{ t: Date | null }>('SELECT max(time_utc) AS t FROM earthquakes');
  const newest = last.rows[0]?.t ?? null;
  const from = newest ? new Date(newest.getTime() - LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, 10) : FIRST_LOAD_FROM;
  const url = `${BASE}?format=geojson&orderby=time-asc&${BOX}&minmagnitude=${MIN_MAGNITUDE}&starttime=${from}`;
  const rows = usgsRows(parseJson(await ctx.fetch(url, { maxBytes: MAX_BYTES }), 'USGS'));
  const changed = await withTransaction(ctx.pool, (client) =>
    insertRows(client, 'earthquakes', EARTHQUAKE_COLUMNS, rows, upsertChanged('earthquakes', EARTHQUAKE_COLUMNS, 'event_id')),
  );
  return { changed, detail: { from, read: rows.length } };
}
