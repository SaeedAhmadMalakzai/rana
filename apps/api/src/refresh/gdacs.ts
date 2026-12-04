/**
 * GDACS disaster alerts for Afghanistan (earthquake, flood, drought, cyclone,
 * volcano, wildfire). Each check re-reads the last 120 days: an alert's level,
 * end date and severity text change while the event is open.
 */
import { withTransaction } from '../db/pool';
import { insertRows } from '../seed/sql';
import { parseJson, SourceFetchError } from './fetch';
import { isRecord, num, RefreshContext, RefreshOutcome, text, upsertChanged } from './types';

const BASE = 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=EQ;FL;DR;TC;VO;WF&country=Afghanistan';
const LOOKBACK_DAYS = 120;
const FIRST_LOAD_FROM = '2000-01-01';
const MAX_PAGES = 30;
const MAX_BYTES = 10 * 1024 * 1024;
const DAY_MS = 86_400_000;

export const GDACS_COLUMNS = ['id', 'event_type', 'name', 'glide', 'alert_level', 'from_date', 'to_date', 'lon', 'lat', 'severity', 'url'] as const;

/** A GDACS time ("2026-03-25T00:00:00", no zone, UTC) as an ISO instant, or null. */
function gdacsTime(v: unknown): string | null {
  const s = text(v, 40);
  if (!s) return null;
  const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Rows for gdacs_events from GDACS features. Features without a type, id, start time or point are skipped. */
export function gdacsRows(features: readonly unknown[]): unknown[][] {
  const byId = new Map<string, unknown[]>();
  for (const f of features) {
    if (!isRecord(f)) continue;
    const p = isRecord(f.properties) ? f.properties : {};
    const g = isRecord(f.geometry) ? f.geometry : {};
    const coords = g.type === 'Point' && Array.isArray(g.coordinates) ? (g.coordinates as unknown[]) : [];
    const [lon, lat] = [num(coords[0]), num(coords[1])];
    const type = text(p.eventtype, 8);
    const eventId = typeof p.eventid === 'number' || typeof p.eventid === 'string' ? String(p.eventid) : null;
    const from = gdacsTime(p.fromdate);
    if (lon === null || lat === null || !type || !eventId || !from || Math.abs(lon) > 180 || Math.abs(lat) > 90) continue;
    const report = isRecord(p.url) ? text(p.url.report, 500) : null;
    const id = `${type}-${eventId}`.slice(0, 40);
    byId.set(id, [
      id, type, text(p.name, 300) ?? `${type} in Afghanistan`, text(p.glide, 40), text(p.alertlevel, 20), from, gdacsTime(p.todate), lon, lat,
      isRecord(p.severitydata) ? text(p.severitydata.severitytext, 300) : null,
      report && report.startsWith('https://www.gdacs.org/') ? report : null,
    ]);
  }
  return [...byId.values()];
}

export async function refreshGdacs(ctx: RefreshContext): Promise<RefreshOutcome> {
  const last = await ctx.pool.query<{ t: Date | null }>('SELECT max(from_date) AS t FROM gdacs_events');
  const newest = last.rows[0]?.t ?? null;
  const from = newest ? new Date(Math.min(newest.getTime(), ctx.now.getTime()) - LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, 10) : FIRST_LOAD_FROM;
  const to = ctx.now.toISOString().slice(0, 10);
  const features: unknown[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    let body: unknown;
    try {
      body = parseJson(await ctx.fetch(`${BASE}&fromDate=${from}&toDate=${to}&pageNumber=${page}`, { maxBytes: MAX_BYTES }), 'GDACS');
    } catch (err) {
      // GDACS answers a page past the last one with an empty body or 204; the first page must work.
      if (page > 1 && err instanceof SourceFetchError) break;
      throw err;
    }
    const batch = isRecord(body) && Array.isArray(body.features) ? body.features : [];
    if (!batch.length) break;
    features.push(...batch);
  }
  const rows = gdacsRows(features);
  const changed = await withTransaction(ctx.pool, (client) =>
    insertRows(client, 'gdacs_events', GDACS_COLUMNS, rows, upsertChanged('gdacs_events', GDACS_COLUMNS, 'id')),
  );
  return { changed, detail: { from, read: rows.length } };
}
