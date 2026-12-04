import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { toCsv } from '../common/csv';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { ApiError } from '../common/problem';
import { isoOrThrow, isRealDate } from '../common/time';
import { AlertRow, EarthquakeRow, IncidentRow, IncidentsStats } from '../contract/schemas';
import { DbService } from '../db/db.service';
import { Bucket, chooseBucket, periodRange, PeriodQuery } from './period';

/**
 * Public records by date: OCHA incident records, USGS earthquakes and GDACS
 * alerts for a day, a month, a year or any range. Read-only.
 */

export const INCIDENTS_SOURCE = 'OCHA Afghanistan natural disaster incidents (HDX)';
const USGS_SOURCE = 'USGS earthquake catalogue';
const GDACS_SOURCE = 'GDACS';
/** The whole incident record is a few thousand rows; a dated CSV is capped well above it. */
const CSV_MAX_ROWS = 50_000;

export interface IncidentFilter extends PeriodQuery {
  district?: string;
  province?: string;
  hazard?: string;
  major?: boolean;
}

interface CountsRow {
  incidents: number;
  killed: number;
  injured: number;
  families: number;
  people: number;
  homes_destroyed: number;
  homes_damaged: number;
}

const COUNTS = `count(*)::int AS incidents, coalesce(sum(i.killed), 0)::int AS killed, coalesce(sum(i.injured), 0)::int AS injured,
  coalesce(sum(i.families_affected), 0)::int AS families, coalesce(sum(i.individuals_affected), 0)::int AS people,
  coalesce(sum(i.houses_destroyed), 0)::int AS homes_destroyed, coalesce(sum(i.houses_damaged), 0)::int AS homes_damaged`;

/** The incident filter as SQL over alias `i`, with parameters $1..$6. "major": 10+ killed, 100+ homes destroyed or 500+ families. */
const WHERE = `($1::text IS NULL OR i.district_pcode = $1)
  AND ($2::text IS NULL OR i.province_pcode = $2)
  AND ($3::text IS NULL OR i.hazard = $3)
  AND ($4::date IS NULL OR i.incident_date >= $4::date)
  AND ($5::date IS NULL OR i.incident_date <= $5::date)
  AND (NOT $6::boolean OR i.killed >= 10 OR i.houses_destroyed >= 100 OR i.families_affected >= 500)`;

const BUCKET_FORMAT: Record<Bucket, string> = { year: 'YYYY', month: 'YYYY-MM', day: 'YYYY-MM-DD' };

const counts = (r: CountsRow) => ({
  incidents: r.incidents,
  killed: r.killed,
  injured: r.injured,
  families: r.families,
  people: r.people,
  homesDestroyed: r.homes_destroyed,
  homesDamaged: r.homes_damaged,
});

const badCursor = (): ApiError => new ApiError('validation', { errors: [{ field: 'cursor', message: 'The cursor is not valid. Start again without it.' }] });

/** Kabul has no daylight saving: a local day is the UTC span shifted by 4 h 30 min. */
const KABUL_DAY_START = `($1::date::timestamp AT TIME ZONE 'Asia/Kabul')`;
const KABUL_DAY_END = `(($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kabul')`;

@Injectable()
export class RecordsService {
  constructor(private readonly db: DbService) {}

  private params(q: IncidentFilter): unknown[] {
    const range = periodRange(q);
    return [q.district ?? null, q.province ?? null, q.hazard ?? null, range.from, range.to, q.major ?? false];
  }

  async incidents(q: IncidentFilter & { limit: number; cursor?: string }): Promise<{ items: z.infer<typeof IncidentRow>[]; nextCursor: string | null }> {
    const c = decodeCursor(q.cursor, 2);
    if (c && (typeof c[0] !== 'string' || !isRealDate(c[0]) || typeof c[1] !== 'number' || !Number.isSafeInteger(c[1]))) throw badCursor();
    const rows = await this.db.rows<{
      id: number;
      incident_date: string;
      hazard: string;
      province_pcode: string | null;
      province_name: string | null;
      district_pcode: string | null;
      district_name: string | null;
      killed: number;
      injured: number;
      families_affected: number;
      individuals_affected: number;
      houses_destroyed: number;
      houses_damaged: number;
    }>(
      `SELECT i.id, i.incident_date, i.hazard, i.province_pcode, p.name AS province_name, i.district_pcode, d.name AS district_name,
              i.killed, i.injured, i.families_affected, i.individuals_affected, i.houses_destroyed, i.houses_damaged
         FROM incidents i
         LEFT JOIN provinces p ON p.pcode = i.province_pcode
         LEFT JOIN districts d ON d.pcode = i.district_pcode
        WHERE ${WHERE}
          AND ($7::date IS NULL OR (i.incident_date, i.id) < ($7::date, $8::bigint))
        ORDER BY i.incident_date DESC, i.id DESC
        LIMIT $9`,
      [...this.params(q), c ? c[0] : null, c ? c[1] : null, q.limit + 1],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: String(r.id),
        date: r.incident_date,
        hazard: r.hazard as z.infer<typeof IncidentRow>['hazard'],
        provincePcode: r.province_pcode,
        provinceName: r.province_name,
        districtPcode: r.district_pcode,
        districtName: r.district_name,
        killed: r.killed,
        injured: r.injured,
        families: r.families_affected,
        people: r.individuals_affected,
        homesDestroyed: r.houses_destroyed,
        homesDamaged: r.houses_damaged,
        source: INCIDENTS_SOURCE,
      })),
      nextCursor: hasMore && last ? encodeCursor([last.incident_date, last.id]) : null,
    };
  }

  /** Totals and counts per day, month or year for the selection. All reads share one snapshot so the parts add up. */
  async incidentsStats(q: IncidentFilter & { bucket?: Bucket }): Promise<z.infer<typeof IncidentsStats>> {
    const params = this.params(q);
    const range = { from: params[3] as string | null, to: params[4] as string | null };
    return this.db.snapshot(async (tx) => {
      const one = async <T extends object>(sql: string, p: unknown[] = params): Promise<T> => (await tx.query(sql, p)).rows[0] as T;
      const many = async <T extends object>(sql: string, p: unknown[] = params): Promise<T[]> => (await tx.query(sql, p)).rows as T[];

      const coverage = await one<{ first: string | null; last: string | null; n: number }>(
        'SELECT min(incident_date) AS first, max(incident_date) AS last, count(*)::int AS n FROM incidents',
        [],
      );
      const totals = await one<CountsRow & { first: string | null; last: string | null; districts: number; provinces: number }>(
        `SELECT ${COUNTS}, min(i.incident_date) AS first, max(i.incident_date) AS last,
                count(DISTINCT i.district_pcode)::int AS districts, count(DISTINCT i.province_pcode)::int AS provinces
           FROM incidents i WHERE ${WHERE}`,
      );
      const bucket = chooseBucket(range, { from: coverage.first, to: coverage.last }, q.bucket);
      const buckets = await many<CountsRow & { key: string }>(
        `SELECT to_char(i.incident_date, '${BUCKET_FORMAT[bucket]}') AS key, ${COUNTS} FROM incidents i WHERE ${WHERE} GROUP BY 1 ORDER BY 1`,
      );
      const byHazard = await many<CountsRow & { hazard: string }>(
        `SELECT i.hazard, ${COUNTS} FROM incidents i WHERE ${WHERE} GROUP BY i.hazard ORDER BY incidents DESC, i.hazard`,
      );
      const byProvince = await many<CountsRow & { pcode: string | null; name: string | null }>(
        `SELECT i.province_pcode AS pcode, p.name, ${COUNTS}
           FROM incidents i LEFT JOIN provinces p ON p.pcode = i.province_pcode
          WHERE ${WHERE} GROUP BY i.province_pcode, p.name ORDER BY incidents DESC, p.name NULLS LAST`,
      );
      return {
        range,
        recorded: { from: totals.first, to: totals.last },
        coverage: { from: coverage.first, to: coverage.last, incidents: coverage.n },
        totals: { ...counts(totals), districts: totals.districts, provinces: totals.provinces },
        bucket,
        buckets: buckets.map((b) => ({ key: b.key, ...counts(b) })),
        byHazard: byHazard.map((h) => ({ hazard: h.hazard as z.infer<typeof IncidentRow>['hazard'], ...counts(h) })),
        byProvince: byProvince.map((p) => ({ pcode: p.pcode, name: p.name, ...counts(p) })),
        source: INCIDENTS_SOURCE,
      };
    });
  }

  /** The selection as a CSV file (formula-safe), oldest first. */
  async incidentsCsv(q: IncidentFilter): Promise<string> {
    const columns = [
      'date', 'hazard', 'province_pcode', 'province_name', 'district_pcode', 'district_name', 'killed', 'injured', 'families_affected', 'individuals_affected',
      'houses_destroyed', 'houses_damaged', 'publisher_province_name', 'publisher_district_name', 'publisher_incident_type', 'source_file', 'source', 'licence',
    ];
    const rows = await this.db.rows<Record<string, unknown>>(
      `SELECT i.incident_date AS date, i.hazard, i.province_pcode, p.name AS province_name, i.district_pcode, d.name AS district_name,
              i.killed, i.injured, i.families_affected, i.individuals_affected, i.houses_destroyed, i.houses_damaged,
              i.province_name_raw AS publisher_province_name, i.district_name_raw AS publisher_district_name, i.hazard_raw AS publisher_incident_type, i.source_file
         FROM incidents i
         LEFT JOIN provinces p ON p.pcode = i.province_pcode
         LEFT JOIN districts d ON d.pcode = i.district_pcode
        WHERE ${WHERE}
        ORDER BY i.incident_date, i.id
        LIMIT ${CSV_MAX_ROWS}`,
      this.params(q),
    );
    return toCsv(columns, rows.map((r) => ({ ...r, source: 'OCHA Afghanistan (HDX)', licence: 'CC BY / CC BY-IGO' })));
  }

  async earthquakes(q: PeriodQuery & { minMagnitude: number; limit: number; cursor?: string }): Promise<{ items: z.infer<typeof EarthquakeRow>[]; nextCursor: string | null }> {
    const range = periodRange(q);
    const c = decodeCursor(q.cursor, 2);
    if (c && (typeof c[0] !== 'string' || Number.isNaN(Date.parse(c[0])) || typeof c[1] !== 'string' || c[1].length > 40)) throw badCursor();
    const rows = await this.db.rows<{
      event_id: string;
      time_utc: Date;
      local_date: string;
      magnitude: number;
      mag_type: string | null;
      place: string | null;
      lat: number;
      lon: number;
      depth_km: number | null;
      alert: string | null;
      felt_reports: number | null;
      url: string | null;
    }>(
      `SELECT event_id, time_utc, (time_utc AT TIME ZONE 'Asia/Kabul')::date AS local_date, magnitude, mag_type, place, lat, lon, depth_km, alert, felt_reports, url
         FROM earthquakes
        WHERE ($1::date IS NULL OR time_utc >= ${KABUL_DAY_START})
          AND ($2::date IS NULL OR time_utc < ${KABUL_DAY_END})
          AND magnitude >= $3
          AND ($4::timestamptz IS NULL OR (time_utc, event_id) < ($4::timestamptz, $5::text))
        ORDER BY time_utc DESC, event_id DESC
        LIMIT $6`,
      [range.from, range.to, q.minMagnitude, c ? c[0] : null, c ? c[1] : null, q.limit + 1],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: r.event_id,
        time: isoOrThrow(r.time_utc),
        localDate: r.local_date,
        magnitude: Number(r.magnitude),
        magType: r.mag_type,
        place: r.place,
        lat: r.lat,
        lon: r.lon,
        depthKm: r.depth_km,
        alert: r.alert,
        feltReports: r.felt_reports,
        url: r.url,
        source: USGS_SOURCE,
      })),
      nextCursor: hasMore && last ? encodeCursor([isoOrThrow(last.time_utc), last.event_id]) : null,
    };
  }

  /** GDACS alerts that started in the period. */
  async alerts(q: PeriodQuery & { limit: number; cursor?: string }): Promise<{ items: z.infer<typeof AlertRow>[]; nextCursor: string | null }> {
    const range = periodRange(q);
    const c = decodeCursor(q.cursor, 2);
    if (c && (typeof c[0] !== 'string' || Number.isNaN(Date.parse(c[0])) || typeof c[1] !== 'string' || c[1].length > 40)) throw badCursor();
    const rows = await this.db.rows<{
      id: string;
      event_type: string;
      name: string;
      glide: string | null;
      alert_level: string | null;
      from_date: Date;
      to_date: Date | null;
      lon: number;
      lat: number;
      severity: string | null;
      url: string | null;
    }>(
      `SELECT id, event_type, name, glide, alert_level, from_date, to_date, lon, lat, severity, url
         FROM gdacs_events
        WHERE ($1::date IS NULL OR from_date >= ${KABUL_DAY_START})
          AND ($2::date IS NULL OR from_date < ${KABUL_DAY_END})
          AND ($3::timestamptz IS NULL OR (from_date, id) < ($3::timestamptz, $4::text))
        ORDER BY from_date DESC, id DESC
        LIMIT $5`,
      [range.from, range.to, c ? c[0] : null, c ? c[1] : null, q.limit + 1],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: r.id,
        type: r.event_type,
        name: r.name,
        alertLevel: r.alert_level,
        from: isoOrThrow(r.from_date),
        to: r.to_date ? isoOrThrow(r.to_date) : null,
        glide: r.glide,
        severity: r.severity,
        lat: r.lat,
        lon: r.lon,
        url: r.url,
        source: GDACS_SOURCE,
      })),
      nextCursor: hasMore && last ? encodeCursor([isoOrThrow(last.from_date), last.id]) : null,
    };
  }
}
