/**
 * Reads for the public context blocks (2026-11-21): people in need, OSM facilities,
 * 3W presence and UNOSAT damage. Tables are filled by seed:reference (reference-context.ts);
 * every block says where its figures come from and when.
 */
import { z } from 'zod';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { DistrictFacilities, DistrictNeeds, DistrictPresence, OrgPresence, SatelliteDamage } from '../contract/schemas';
import { orgRef, OrgCols } from '../ledger/views';

/** At most this many organisations are listed for one district (the total is always given). */
export const PRESENCE_LIST_LIMIT = 300;
/** A UNOSAT analysis belongs to an emergency when its event is this close to the start. */
export const DAMAGE_WINDOW_DAYS = { before: 3, after: 30 } as const;

const FACILITIES_NOTE =
  'Places mapped in OpenStreetMap by volunteers. Many facilities in Afghanistan are not mapped, so these are not a full count. ' +
  'Buildings of the same kind within 50 m of each other are counted as one place.';

type Sector = z.infer<typeof DistrictNeeds>['sectors'][number]['sector'];

export async function districtNeeds(db: Queryable, pcode: string): Promise<z.infer<typeof DistrictNeeds> | null> {
  const rows = await queryRows<{
    year: number;
    sector: string;
    pin: number | null;
    severity: number | null;
    basis: 'same' | 'split' | 'merged';
    source_pcodes: string[];
    source: string;
    published_on: string;
  }>(
    db,
    `SELECT year, sector, pin, severity, basis, source_pcodes, source, published_on::text AS published_on
       FROM district_needs
      WHERE district_pcode = $1 AND year = (SELECT max(year) FROM district_needs WHERE district_pcode = $1)
      ORDER BY sector`,
    [pcode],
  );
  const overall = rows.find((r) => r.sector === 'overall') ?? rows[0];
  if (!overall) return null;
  return {
    year: overall.year,
    peopleInNeed: rows.find((r) => r.sector === 'overall')?.pin ?? null,
    severity: rows.find((r) => r.sector === 'overall')?.severity ?? null,
    sectors: rows
      .filter((r) => r.sector !== 'overall')
      .map((r) => ({ sector: r.sector as Sector, peopleInNeed: r.pin, severity: r.severity }))
      .sort((a, b) => (b.peopleInNeed ?? -1) - (a.peopleInNeed ?? -1) || a.sector.localeCompare(b.sector)),
    basis: overall.basis,
    sourcePcodes: overall.source_pcodes,
    source: overall.source,
    publishedOn: overall.published_on,
  };
}

export async function districtFacilities(db: Queryable, pcode: string): Promise<z.infer<typeof DistrictFacilities> | null> {
  // The snapshot applies to the whole country: a district with nothing mapped gets zeros, not null.
  const snap = await queryOne<{ source: string; snapshot_on: string }>(
    db,
    `SELECT source, max(snapshot_on)::text AS snapshot_on FROM district_facilities GROUP BY source ORDER BY 2 DESC LIMIT 1`,
  );
  if (!snap) return null;
  const rows = await queryRows<{ kind: 'health' | 'education'; category: string; mapped: number }>(
    db,
    `SELECT kind, category, mapped FROM district_facilities WHERE district_pcode = $1`,
    [pcode],
  );
  const n = (kind: string, category: string): number => rows.find((r) => r.kind === kind && r.category === category)?.mapped ?? 0;
  return {
    health: { hospital: n('health', 'hospital'), clinic: n('health', 'clinic'), pharmacy: n('health', 'pharmacy'), other: n('health', 'other') },
    education: { school: n('education', 'school'), higher: n('education', 'higher') },
    source: snap.source,
    snapshotOn: snap.snapshot_on,
    note: FACILITIES_NOTE,
  };
}

/** The organisation a 3W row belongs to now (a merged duplicate counts for the one it joined). */
const PRESENCE_ORG = `
  JOIN organisations o0 ON o0.id = p.org_id
  JOIN organisations o ON o.id = COALESCE(o0.merged_into_id, o0.id)`;

async function latestQuarter(db: Queryable): Promise<{ quarter: string | null; source: string | null }> {
  const r = await queryOne<{ quarter: string | null; source: string | null }>(db, `SELECT max(last_quarter) AS quarter, min(source) AS source FROM org_presence`);
  return { quarter: r?.quarter ?? null, source: r?.source ?? null };
}

export async function districtPresence(db: Queryable, pcode: string): Promise<z.infer<typeof DistrictPresence> | null> {
  const latest = await latestQuarter(db);
  if (!latest.quarter || !latest.source) return null;
  const rows = await queryRows<OrgCols & { sectors: string[]; first_quarter: string; last_quarter: string; shared: boolean; total: number }>(
    db,
    `SELECT o.id AS o_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status,
            array_agg(DISTINCT p.sector ORDER BY p.sector) AS sectors, min(p.first_quarter) AS first_quarter, max(p.last_quarter) AS last_quarter,
            bool_and(p.shared) AS shared, count(*) OVER ()::int AS total
       FROM org_presence p ${PRESENCE_ORG}
      WHERE p.district_pcode = $1 AND o.status <> 'pending'
      GROUP BY o.id
      ORDER BY max(p.last_quarter) DESC, count(DISTINCT p.sector) DESC, o.name, o.id
      LIMIT $2`,
    [pcode, PRESENCE_LIST_LIMIT],
  );
  return {
    organisations: rows.map((r) => ({ org: orgRef(r), sectors: r.sectors, firstQuarter: r.first_quarter, lastQuarter: r.last_quarter, shared: r.shared })),
    total: rows[0]?.total ?? 0,
    latestQuarter: latest.quarter,
    source: latest.source,
  };
}

export async function orgPresence(db: Queryable, orgId: string): Promise<z.infer<typeof OrgPresence> | null> {
  const rows = await queryRows<{ pcode: string; name: string; province_name: string; sectors: string[]; first_quarter: string; last_quarter: string; shared: boolean; source: string }>(
    db,
    `SELECT d.pcode, d.name, pr.name AS province_name, array_agg(DISTINCT p.sector ORDER BY p.sector) AS sectors,
            min(p.first_quarter) AS first_quarter, max(p.last_quarter) AS last_quarter, bool_and(p.shared) AS shared, min(p.source) AS source
       FROM org_presence p
       JOIN organisations o0 ON o0.id = p.org_id
       JOIN districts d ON d.pcode = p.district_pcode
       JOIN provinces pr ON pr.pcode = d.province_pcode
      WHERE COALESCE(o0.merged_into_id, o0.id) = $1
      GROUP BY d.pcode, d.name, pr.name
      ORDER BY max(p.last_quarter) DESC, pr.name, d.name`,
    [orgId],
  );
  if (!rows.length) return null;
  const latest = await latestQuarter(db);
  return {
    districts: rows.map((r) => ({
      pcode: r.pcode,
      name: r.name,
      provinceName: r.province_name,
      sectors: r.sectors,
      firstQuarter: r.first_quarter,
      lastQuarter: r.last_quarter,
      shared: r.shared,
    })),
    provinceCount: new Set(rows.map((r) => r.province_name)).size,
    lastQuarter: rows.reduce<string | null>((m, r) => (m === null || r.last_quarter > m ? r.last_quarter : m), null),
    latestQuarter: latest.quarter,
    source: rows[0]!.source,
  };
}

export async function satelliteDamage(db: Queryable, emergencyId: string): Promise<z.infer<typeof SatelliteDamage>[]> {
  const rows = await queryRows<{
    analysis: string;
    area: string;
    sensor: string;
    image_on: string;
    event_code: string;
    pcode: string;
    name: string;
    destroyed: number;
    severe: number;
    moderate: number;
    possible: number;
    damaged: number;
    source: string;
    source_url: string | null;
  }>(
    db,
    `WITH matched AS (
       SELECT DISTINCT a.analysis
         FROM emergencies e
         JOIN emergency_districts ed ON ed.emergency_id = e.id
         JOIN damage_assessments a ON a.district_pcode = ed.district_pcode AND a.hazard = e.hazard
                                  AND a.event_on BETWEEN e.started_on - $2::int AND e.started_on + $3::int
        WHERE e.id = $1
     )
     SELECT a.analysis, a.area, a.sensor, a.image_on::text AS image_on, a.event_code, a.district_pcode AS pcode, d.name,
            a.destroyed, a.severe, a.moderate, a.possible, a.damaged, a.source, a.source_url
       FROM damage_assessments a JOIN matched m ON m.analysis = a.analysis JOIN districts d ON d.pcode = a.district_pcode
      ORDER BY a.image_on, a.analysis, (a.destroyed + a.severe + a.moderate + a.possible + a.damaged) DESC, d.name`,
    [emergencyId, DAMAGE_WINDOW_DAYS.before, DAMAGE_WINDOW_DAYS.after],
  );
  const byAnalysis = new Map<string, z.infer<typeof SatelliteDamage>>();
  for (const r of rows) {
    const counts = { destroyed: r.destroyed, severe: r.severe, moderate: r.moderate, possible: r.possible, damaged: r.damaged };
    let a = byAnalysis.get(r.analysis);
    if (!a) {
      a = {
        analysis: r.analysis,
        area: r.area,
        sensor: r.sensor,
        imageOn: r.image_on,
        eventCode: r.event_code,
        totals: { destroyed: 0, severe: 0, moderate: 0, possible: 0, damaged: 0 },
        districts: [],
        source: r.source,
        sourceUrl: r.source_url,
      };
      byAnalysis.set(r.analysis, a);
    }
    a.districts.push({ pcode: r.pcode, name: r.name, ...counts });
    for (const k of Object.keys(counts) as (keyof typeof counts)[]) a.totals[k] += counts[k];
  }
  return [...byAnalysis.values()];
}
