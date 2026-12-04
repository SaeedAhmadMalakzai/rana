/**
 * Context for a district, organisation or emergency, from public sources (seed:reference,
 * allowed in production). Read from data/processed/ only (built by
 * scripts/build_processed.py needs | presence | facilities | unosat):
 * - people in need and severity per district (Humanitarian Needs 2026, JIAF)
 * - organisations that reported operational presence per district and sector (OCHA 3W, 2024 on)
 * - health facilities and schools mapped in OpenStreetMap, counted per district
 * - UNOSAT building-damage counts per satellite analysis and district
 *
 * Each table belongs to the seed alone (the API role can only read it), so each load
 * replaces the table's rows inside the seed transaction: running it twice gives the same rows.
 */
import type { PoolClient } from 'pg';
import { buildCrosswalk, type Crosswalk, needsToNewDistricts, type OldNeedsRow, type OldPresenceRow, presenceToNewDistricts } from './crosswalk';
import { dataPath, intOrNull, numOrNull, readCsv } from './files';
import { orgIdFrom3w, type Log } from './reference';
import { insertRows } from './sql';

export const NEEDS_YEAR = 2026;
export const NEEDS_PUBLISHED_ON = '2026-02-19';
export const NEEDS_SOURCE = 'Afghanistan Humanitarian Needs 2026, JIAF workbook (OCHA, HDX)';
export const NEEDS_SECTORS = ['cccm', 'education', 'shelter', 'food_security', 'health', 'nutrition', 'protection', 'wash'] as const;

export const PRESENCE_SOURCE = 'OCHA Afghanistan 3W operational presence (HDX)';
/** 3W cluster codes to the sector names organisations already use (SLSC_OP is the 2026 name of the shelter cluster). */
export const PRESENCE_SECTORS: Readonly<Record<string, string>> = {
  EDUCATION_OP: 'Education',
  EiE_OP: 'Education',
  EIE_OP: 'Education',
  ESNFI_OP: 'Shelter and NFI',
  SLSC_OP: 'Shelter and NFI',
  FSAC_OP: 'Food security',
  HEALTH_OP: 'Health',
  NUTRITION_OP: 'Nutrition',
  PROTECTION_OP: 'Protection',
  WASH_OP: 'WASH',
};

export const FACILITIES_SOURCE = 'OpenStreetMap contributors (ODbL), HOT export';
export const FACILITIES_SNAPSHOT = '2026-11-02';

export const DAMAGE_SOURCE = 'UNITAR-UNOSAT satellite damage assessment';
/** UNOSAT event codes read by the builder, with their hazard and the public dataset page. */
export const DAMAGE_EVENTS: Readonly<Record<string, { hazard: 'earthquake' | 'flood'; url: string }>> = {
  EQ20220622AFG: { hazard: 'earthquake', url: 'https://data.humdata.org/dataset/mw-6-2-khost-province-earthquake-afghanistan-21-june-2022-unosat-live-web-map' },
  FL20240512AFG: { hazard: 'flood', url: 'https://data.humdata.org/dataset/water-extent-in-baghlan-e-jadid-district-baghlan-province-afghanistan-as-of-14-may-2024' },
  EQ20250901AFG: { hazard: 'earthquake', url: 'https://data.humdata.org/dataset/damage-assessment-in-jalalabad-city-nangarhar-province-as-of-2-september-2025' },
};
const DAMAGE_CLASSES = ['destroyed', 'severe', 'moderate', 'possible', 'damaged'] as const;

/** A point within ~1 km of a district counts for the nearest one (points on a border or river line). */
const NEAREST_DISTRICT = `
  JOIN LATERAL (
    SELECT pcode FROM districts d
     WHERE ST_DWithin(d.geom, ST_SetSRID(ST_MakePoint(s.lon, s.lat), 4326), 0.01)
     ORDER BY ST_Distance(d.geom, ST_SetSRID(ST_MakePoint(s.lon, s.lat), 4326))
     LIMIT 1) d ON true`;

async function loadCrosswalk(client: PoolClient): Promise<Crosswalk> {
  const r = await client.query<{ pcode: string; pcode_pre_2026: string | null; population: number | null }>(
    'SELECT pcode, pcode_pre_2026, population FROM districts',
  );
  return buildCrosswalk(r.rows.map((d) => ({ pcode: d.pcode, pcodePre2026: d.pcode_pre_2026, population: d.population ?? 0 })));
}

/** Old district codes that reached no 2026 district, for the log. */
const aliasNote = (codes: readonly string[]): string => (codes.length ? `; not mapped: ${codes.join(', ')}` : '');

// ---------------------------------------------------------------------------
// People in need and severity (JIAF 2026)
// ---------------------------------------------------------------------------

/** One CSV row of needs_jiaf_2026_districts.csv as crosswalk input. Exported for tests. */
export function needsRowFromCsv(r: Record<string, string>): OldNeedsRow {
  const pin: Record<string, number | null> = { overall: intOrNull(r.pin) };
  const severity: Record<string, number | null> = { overall: intOrNull(r.severity) };
  for (const s of NEEDS_SECTORS) {
    pin[s] = intOrNull(r[`pin_${s}`]);
    const sev = intOrNull(r[`severity_${s}`]);
    severity[s] = sev !== null && sev >= 1 && sev <= 5 ? sev : null;
  }
  if (severity.overall !== null && (severity.overall < 1 || severity.overall > 5)) severity.overall = null;
  return { pcodePre2026: (r.district_pcode_pre_2026 ?? '').trim(), pin, severity };
}

export async function loadNeeds(client: PoolClient, log: Log): Promise<void> {
  const source = readCsv(dataPath('processed', 'needs_jiaf_2026_districts.csv'));
  const crosswalk = await loadCrosswalk(client);
  const { rows, unmapped } = needsToNewDistricts(source.map(needsRowFromCsv), crosswalk);
  await client.query('DELETE FROM district_needs WHERE year = $1', [NEEDS_YEAR]);
  await insertRows(
    client,
    'district_needs',
    ['district_pcode', 'year', 'sector', 'pin', 'severity', 'basis', 'source_pcodes', 'source', 'published_on'],
    rows.filter((r) => r.pin !== null || r.severity !== null).map((r) => [r.pcode, NEEDS_YEAR, r.sector, r.pin, r.severity, r.basis, r.sourcePcodes, NEEDS_SOURCE, NEEDS_PUBLISHED_ON]),
  );
  const t = await client.query<{ districts: number; pin: string }>(
    `SELECT count(*)::int AS districts, coalesce(sum(pin), 0)::text AS pin FROM district_needs WHERE year = $1 AND sector = 'overall'`,
    [NEEDS_YEAR],
  );
  const sourcePin = source.reduce((s, r) => s + (intOrNull(r.pin) ?? 0), 0);
  log(`needs ${NEEDS_YEAR}: ${source.length} source districts → ${t.rows[0]!.districts} districts, people in need ${t.rows[0]!.pin} (source ${sourcePin})${aliasNote(unmapped)}`);
}

// ---------------------------------------------------------------------------
// Organisations present per district (OCHA 3W, 2024 onwards)
// ---------------------------------------------------------------------------

export async function loadPresence(client: PoolClient, log: Log): Promise<void> {
  const source = readCsv(dataPath('processed', 'presence_3w_2024_to_now.csv'));
  const crosswalk = await loadCrosswalk(client);
  const known = new Set((await client.query<{ id: string }>(`SELECT id FROM organisations WHERE source = '3w'`)).rows.map((r) => r.id));
  let noOrg = 0;
  let noSector = 0;
  const old: OldPresenceRow[] = [];
  for (const r of source) {
    const orgId = orgIdFrom3w(r.organisation_name ?? '', r.acronym ?? '');
    const sector = PRESENCE_SECTORS[(r.sector_code ?? '').trim()];
    if (!known.has(orgId)) {
      noOrg++;
      continue;
    }
    if (!sector) {
      noSector++;
      continue;
    }
    old.push({
      orgId,
      pcodePre2026: (r.district_code_in_source ?? '').trim(),
      sector,
      firstQuarter: (r.first_quarter ?? '').trim(),
      lastQuarter: (r.last_quarter ?? '').trim(),
      quarters: Math.max(1, intOrNull(r.quarters) ?? 1),
    });
  }
  const { rows, unmapped } = presenceToNewDistricts(old, crosswalk);
  await client.query('DELETE FROM org_presence');
  await insertRows(
    client,
    'org_presence',
    ['org_id', 'district_pcode', 'sector', 'first_quarter', 'last_quarter', 'quarters', 'source_pcodes', 'shared', 'source'],
    rows.map((r) => [r.orgId, r.pcode, r.sector, r.firstQuarter, r.lastQuarter, r.quarters, r.sourcePcodes, r.shared, PRESENCE_SOURCE]),
  );
  const orgs = new Set(rows.map((r) => r.orgId)).size;
  const districts = new Set(rows.map((r) => r.pcode)).size;
  log(
    `3W presence: ${source.length} source rows → ${rows.length} rows, ${orgs} organisations in ${districts} districts` +
      `${noOrg ? `; ${noOrg} rows name no loaded organisation` : ''}${noSector ? `; ${noSector} rows with an unknown sector` : ''}${aliasNote(unmapped)}`,
  );
}

// ---------------------------------------------------------------------------
// Health facilities and schools mapped in OpenStreetMap
// ---------------------------------------------------------------------------

export async function loadFacilities(client: PoolClient, log: Log): Promise<void> {
  const source = readCsv(dataPath('processed', 'facilities_osm_points.csv'));
  const staged = source
    .map((r) => [r.kind, r.category, numOrNull(r.lon), numOrNull(r.lat)])
    .filter((r) => r[2] !== null && r[3] !== null);
  await client.query('CREATE TEMP TABLE facility_stage (kind text, category text, lon double precision, lat double precision) ON COMMIT DROP');
  await insertRows(client, 'facility_stage', ['kind', 'category', 'lon', 'lat'], staged);
  await client.query('DELETE FROM district_facilities');
  const res = await client.query<{ district_pcode: string; mapped: number }>(
    `INSERT INTO district_facilities (district_pcode, kind, category, mapped, source, snapshot_on)
     SELECT d.pcode, s.kind, s.category, count(*)::int, $1, $2::date FROM facility_stage s ${NEAREST_DISTRICT}
      GROUP BY d.pcode, s.kind, s.category
     RETURNING district_pcode, mapped`,
    [FACILITIES_SOURCE, FACILITIES_SNAPSHOT],
  );
  const placed = res.rows.reduce((s, r) => s + r.mapped, 0);
  const districts = new Set(res.rows.map((r) => r.district_pcode)).size;
  await client.query('DROP TABLE facility_stage');
  log(`OSM facilities: ${placed} of ${staged.length} mapped points counted in ${districts} districts (outside every district: ${staged.length - placed})`);
}

// ---------------------------------------------------------------------------
// UNOSAT damage assessments
// ---------------------------------------------------------------------------

/** Event date from a UNOSAT event code: EQ20220622AFG → 2022-06-22. Exported for tests. */
export function unosatEventDate(code: string): string | null {
  const m = /^[A-Z]{2}(\d{4})(\d{2})(\d{2})[A-Z]{3}$/.exec(code);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export async function loadDamageAssessments(client: PoolClient, log: Log): Promise<void> {
  const source = readCsv(dataPath('processed', 'unosat_damage_points.csv'));
  const staged: unknown[][] = [];
  let skipped = 0;
  for (const r of source) {
    const event = (r.event_code ?? '').trim();
    const meta = DAMAGE_EVENTS[event];
    const cls = (r.damage_class ?? '').trim();
    const lon = numOrNull(r.lon);
    const lat = numOrNull(r.lat);
    const eventOn = unosatEventDate(event);
    if (!meta || !eventOn || !(DAMAGE_CLASSES as readonly string[]).includes(cls) || lon === null || lat === null) {
      skipped++;
      continue;
    }
    staged.push([event, meta.hazard, eventOn, r.analysis, r.area, r.sensor, r.image_date, cls, lon, lat, meta.url]);
  }
  await client.query(
    `CREATE TEMP TABLE damage_stage (event_code text, hazard text, event_on date, analysis text, area text, sensor text, image_on date,
                                      cls text, lon double precision, lat double precision, url text) ON COMMIT DROP`,
  );
  await insertRows(client, 'damage_stage', ['event_code', 'hazard', 'event_on', 'analysis', 'area', 'sensor', 'image_on', 'cls', 'lon', 'lat', 'url'], staged);
  await client.query('DELETE FROM damage_assessments');
  const res = await client.query<{ n: number }>(
    `INSERT INTO damage_assessments (analysis, district_pcode, event_code, hazard, event_on, area, sensor, image_on,
                                     destroyed, severe, moderate, possible, damaged, source, source_url)
     SELECT s.analysis, d.pcode, min(s.event_code), min(s.hazard), min(s.event_on), min(s.area), min(s.sensor), min(s.image_on),
            count(*) FILTER (WHERE s.cls = 'destroyed')::int, count(*) FILTER (WHERE s.cls = 'severe')::int,
            count(*) FILTER (WHERE s.cls = 'moderate')::int, count(*) FILTER (WHERE s.cls = 'possible')::int,
            count(*) FILTER (WHERE s.cls = 'damaged')::int, $1, min(s.url)
       FROM damage_stage s ${NEAREST_DISTRICT}
      GROUP BY s.analysis, d.pcode
     RETURNING (destroyed + severe + moderate + possible + damaged) AS n`,
    [DAMAGE_SOURCE],
  );
  const placed = res.rows.reduce((s, r) => s + r.n, 0);
  await client.query('DROP TABLE damage_stage');
  const analyses = new Set(staged.map((r) => r[3])).size;
  log(`UNOSAT damage: ${analyses} analyses, ${placed} of ${staged.length} structures in ${res.rowCount} analysis-district rows${skipped ? `; ${skipped} rows skipped` : ''}`);
}
