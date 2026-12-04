/**
 * Reference data from data/ (read-only): boundaries, baseline population,
 * item catalogue, OCHA 3W organisations, incident history, FTS funding,
 * the USGS catalogue and OpenStreetMap populated places.
 * Every loader is an upsert, so running the seed twice changes nothing.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { unzipSync } from 'fflate';
import { seedId, sha256Hex, slugify } from '../common/ids';
import { dataPath, int, intOrNull, signedInt, numOrNull, readCsv, readZipMembers, textOrNull } from './files';
import { canonicalProvinceKey, normName } from './names';
import { GDACS_COLUMNS, gdacsRows } from '../refresh/gdacs';
import { importIncidents } from './incident-import';
import { insertRows, updateAllExcept } from './sql';
import { GRID_ITEM_SETTINGS, OTHER_ITEM_SETTINGS } from './targets';

export type Log = (msg: string) => void;

const BOUNDARY_ZIP = (): string => dataPath('01_admin_boundaries', 'cod-ab-afg', 'afg_admin_boundaries.geojson.zip');
const SIMPLIFY_TOLERANCE_DEG = 0.003;

async function metaGet(client: PoolClient, key: string): Promise<unknown> {
  const r = await client.query<{ value: unknown }>('SELECT value FROM app_meta WHERE key = $1', [key]);
  return r.rows[0]?.value ?? null;
}

export async function metaSet(client: PoolClient, key: string, value: unknown): Promise<void> {
  await client.query(
    `INSERT INTO app_meta (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)],
  );
}

// ---------------------------------------------------------------------------
// Provinces and districts
// ---------------------------------------------------------------------------

export async function loadAdmin(client: PoolClient, log: Log): Promise<void> {
  const provinces = readCsv(dataPath('processed', 'admin_provinces.csv'));
  const pCols = ['pcode', 'name', 'name_local', 'region_code', 'region_name', 'area_sqkm'];
  await insertRows(
    client,
    'provinces',
    pCols,
    provinces.map((r) => [r.province_pcode, r.province_name_en, textOrNull(r.province_name_local), textOrNull(r.region_code), textOrNull(r.region_name_en), numOrNull(r.area_sqkm)]),
    `ON CONFLICT (pcode) DO UPDATE SET ${updateAllExcept(pCols, ['pcode'])}`,
  );

  const districts = readCsv(dataPath('processed', 'admin_districts.csv'));
  const pop = new Map(readCsv(dataPath('processed', 'population_districts_2027.csv')).map((r) => [r.district_pcode, r]));
  const hh = new Map(readCsv(dataPath('processed', 'population_districts_2026_households.csv')).map((r) => [r.district_pcode_pre_2026, r]));

  // New districts that share one pre-2026 district split its household figures by 2027 population.
  const sharing = new Map<string, string[]>();
  for (const d of districts) {
    const old = d.district_pcode_pre_2026;
    if (!old) continue;
    sharing.set(old, [...(sharing.get(old) ?? []), d.district_pcode!]);
  }
  const popOf = (pcode: string): number => int(pop.get(pcode)?.population_2027);
  const oldPopOf = (old: string): number => int(hh.get(old)?.population_2026);
  /**
   * DB-5: a re-drawn district gets its old district's household size applied to its own
   * 2027 population, not the old district's whole count. Without both populations the
   * old split by population is used.
   */
  const scaled = (old: string, pcode: string, value: number | null): number | null => {
    if (value === null) return null;
    const from = oldPopOf(old);
    const to = popOf(pcode);
    if (from > 0 && to > 0) return Math.round((value * to) / from);
    return apportion(old, pcode, value);
  };
  const apportion = (old: string, pcode: string, value: number | null): number | null => {
    if (value === null) return null;
    const group = sharing.get(old) ?? [pcode];
    if (group.length === 1) return value;
    const total = group.reduce((s, p) => s + popOf(p), 0);
    if (!total) return Math.floor(value / group.length);
    // Largest-remainder split so the parts add up to the old district's figure.
    const shares = group.map((p) => ({ p, exact: (value * popOf(p)) / total }));
    const floors = shares.map((s) => ({ ...s, base: Math.floor(s.exact), rem: s.exact - Math.floor(s.exact) }));
    let left = value - floors.reduce((s, f) => s + f.base, 0);
    floors.sort((a, b) => b.rem - a.rem || a.p.localeCompare(b.p));
    for (const f of floors) {
      if (left <= 0) break;
      f.base += 1;
      left -= 1;
    }
    return floors.find((f) => f.p === pcode)!.base;
  };

  const dCols = [
    'pcode', 'province_pcode', 'name', 'name_local', 'adm_type', 'area_sqkm', 'pcode_pre_2026', 'name_pre_2026',
    'centre_lon', 'centre_lat', 'centre_name', 'centre_source',
    'population', 'population_year', 'rural', 'urban', 'women_18_59', 'men_18_59', 'women_60plus', 'men_60plus', 'children_0_17',
    'households', 'households_basis', 'female_headed_households', 'people_with_disabilities', 'children_under5', 'elderly_65plus',
  ];
  const dRows = districts.map((d) => {
    const pcode = d.district_pcode!;
    const p = pop.get(pcode);
    const old = d.district_pcode_pre_2026 ?? '';
    const h = old ? hh.get(old) : undefined;
    const shared = (sharing.get(old)?.length ?? 0) > 1;
    const lon = numOrNull(d.centre_lon);
    const lat = numOrNull(d.centre_lat);
    return [
      pcode, d.province_pcode, d.district_name_en, textOrNull(d.district_name_local), textOrNull(d.adm_type), numOrNull(d.area_sqkm),
      textOrNull(old), textOrNull(d.district_name_pre_2026),
      lon, lat, textOrNull(d.district_centre_name), lon !== null && lat !== null ? 'cod-ab' : null,
      p ? int(p.population_2027) : null, p ? 2027 : null, p ? intOrNull(p.rural_2027) : null, p ? intOrNull(p.urban_2027) : null,
      p ? intOrNull(p.women_18_59) : null, p ? intOrNull(p.men_18_59) : null, p ? intOrNull(p.women_60plus) : null, p ? intOrNull(p.men_60plus) : null,
      p ? intOrNull(p.children_0_17_2027) : null,
      h ? scaled(old, pcode, intOrNull(h.households_2026)) : null,
      h ? (oldPopOf(old) > 0 && popOf(pcode) > 0 ? 'old_district_household_size' : shared ? 'apportioned_from_old_district' : 'old_district') : null,
      h ? scaled(old, pcode, intOrNull(h.female_headed_households_2026)) : null,
      h ? scaled(old, pcode, intOrNull(h.people_with_disabilities_2026)) : null,
      h ? scaled(old, pcode, intOrNull(h.children_under5_2026)) : null,
      h ? scaled(old, pcode, intOrNull(h.elderly_65plus_2026)) : null,
    ];
  });
  await insertRows(client, 'districts', dCols, dRows, `ON CONFLICT (pcode) DO UPDATE SET ${updateAllExcept(dCols, ['pcode'])}`);
  log(`provinces ${provinces.length}, districts ${districts.length}`);
  // DB-5: an old district no new district points at; say so on every run. AF2116 Sharak-e-Hayratan is
  // inside 2026 Kaldar (AF2113), whose 2027 population includes it, so its households are counted
  // there through Kaldar's household size (docs/DATA_VERIFICATION.md).
  const unused = [...hh.keys()].filter((code) => code && !sharing.has(code)).sort();
  const known: Record<string, string> = { AF2116: 'AF2116 (inside Kaldar AF2113, counted through its 2027 population)' };
  if (unused.length) log(`households file: old districts no 2026 district names as its old district: ${unused.map((c) => known[c] ?? c).join(', ')}`);

  // Geometry: only reloaded when the boundary file changes (it is ~60 MB of GeoJSON).
  const zipHash = sha256Hex(readFileSync(BOUNDARY_ZIP()));
  const missing = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM districts WHERE geom IS NULL');
  if ((await metaGet(client, 'seed:boundaries_sha256')) === zipHash && missing.rows[0]!.n === 0) {
    log('boundaries unchanged, geometry kept');
  } else {
    const files = readZipMembers(BOUNDARY_ZIP(), ['afg_admin1.geojson', 'afg_admin2.geojson']);
    const setGeom = async (table: 'provinces' | 'districts', key: string, featuresJson: string): Promise<number> => {
      const fc = JSON.parse(featuresJson) as { features: { properties: Record<string, unknown>; geometry: unknown }[] };
      let n = 0;
      for (const f of fc.features) {
        const pcode = f.properties[key];
        if (typeof pcode !== 'string' || !f.geometry) continue;
        const r = await client.query(
          `UPDATE ${table}
              SET geom = ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)), 3))
            WHERE pcode = $1`,
          [pcode, JSON.stringify(f.geometry)],
        );
        n += r.rowCount ?? 0;
      }
      await client.query(
        `UPDATE ${table}
            SET geom_simple = ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SimplifyPreserveTopology(geom, $1)), 3))
          WHERE geom IS NOT NULL`,
        [SIMPLIFY_TOLERANCE_DEG],
      );
      return n;
    };
    const np = await setGeom('provinces', 'adm1_pcode', files['afg_admin1.geojson']!);
    const nd = await setGeom('districts', 'adm2_pcode', files['afg_admin2.geojson']!);
    await metaSet(client, 'seed:boundaries_sha256', zipHash);
    log(`geometry loaded: ${np} provinces, ${nd} districts (simplified at ${SIMPLIFY_TOLERANCE_DEG}°)`);
  }
  await client.query(
    `UPDATE districts
        SET centre_lon = ST_X(ST_PointOnSurface(geom)), centre_lat = ST_Y(ST_PointOnSurface(geom)), centre_source = 'computed'
      WHERE centre_lon IS NULL AND geom IS NOT NULL`,
  );
}

// ---------------------------------------------------------------------------
// Item catalogue
// ---------------------------------------------------------------------------

export async function loadItems(client: PoolClient, log: Log): Promise<void> {
  const rows = readCsv(dataPath('09_standards_and_items', 'item_catalogue_draft.csv'));
  const cols = [
    'code', 'name', 'short_name', 'icon', 'sector', 'unit', 'need_rule', 'need_factor', 'standard', 'unit_cost_usd_cents',
    'in_grid', 'sort_order', 'status', 'name_ps', 'name_fa', 'covers', 'duration',
  ];
  // Unit costs are not in any public source: they stay empty until the cluster leads set them
  // (docs/DATA_COVERAGE.md). The demo seed fills in illustrative ones for the tests.
  const values = rows.map((r) => {
    const code = r.item_code!;
    const grid = GRID_ITEM_SETTINGS[code];
    const other = OTHER_ITEM_SETTINGS[code];
    if (!grid && !other) throw new Error(`Item ${code} has no seed settings`);
    const standard = grid?.standard ?? ([textOrNull(r.default_need_rule), textOrNull(r.standard_basis)].filter(Boolean).join('; ') || null);
    return [
      code, grid?.name ?? r.name_en, grid?.shortName ?? other!.shortName, grid?.icon ?? other!.icon, r.sector, grid?.unit ?? r.unit,
      grid?.needRule ?? other!.needRule, grid?.needFactor ?? other!.needFactor, standard?.slice(0, 300) ?? null, null,
      Boolean(grid), grid?.sortOrder ?? other!.sortOrder, grid ? 'approved' : other!.status,
      textOrNull(r.name_ps), textOrNull(r.name_fa), textOrNull(r.covers), textOrNull(r.duration),
    ];
  });
  // Upsert without touching items a coordinator has changed since (version > 1).
  await insertRows(client, 'items', cols, values, `ON CONFLICT (code) DO UPDATE SET ${updateAllExcept(cols, ['code'])} WHERE items.version = 1`);
  await client.query(
    `INSERT INTO item_history (item_code, version, by_label, changes, reason, at)
     SELECT code, 1, 'Seed (catalogue draft)', '[]'::jsonb, 'Initial catalogue', created_at FROM items
     ON CONFLICT (item_code, version) DO NOTHING`,
  );
  log(`items ${values.length}`);
}

// ---------------------------------------------------------------------------
// Organisations from OCHA 3W (status listed)
// ---------------------------------------------------------------------------

const SECTOR_NAMES: Record<string, string> = {
  FSAC_OP: 'Food security',
  'Operational Presence: Food Security and Agriculture': 'Food security',
  HEALTH_OP: 'Health',
  'Operational Presence: Health': 'Health',
  PROTECTION_OP: 'Protection',
  NUTRITION_OP: 'Nutrition',
  'Operational Presence: Nutrition': 'Nutrition',
  ESNFI_OP: 'Shelter and NFI',
  'Operational Presence: Emergency Shelter and Non-Food Items': 'Shelter and NFI',
  WASH_OP: 'WASH',
  'Operatioanl Presence: Water Sanitation and Hygiene': 'WASH',
  EDUCATION_OP: 'Education',
  EiE_OP: 'Education',
  EIE_OP: 'Education',
  // SLSC_OP replaced ESNFI_OP in the 2026 Q2 3W; the file names it 'Emergency Shelter & Non-Food Items'.
  SLSC_OP: 'Shelter and NFI',
};

export function orgTypeFrom3w(raw: string): string {
  const parts = raw.split(';').map((s) => s.trim().toLowerCase());
  if (parts.includes('united nations')) return 'un_agency';
  if (parts.some((p) => p.startsWith('red cross'))) return 'red_cross_red_crescent';
  if (parts.includes('international ngo') || parts.includes('international organization')) return 'international_ngo';
  if (parts.some((p) => p.startsWith('donor'))) return 'government';
  if (parts.includes('private')) return 'private_sector';
  return 'national_ngo';
}

/** DB-14: a 3W organisation's id comes from its name and acronym as written in organisations_seed_from_3w.csv. */
export function orgIdFrom3w(rawName: string, rawAcronym: string | null | undefined): string {
  const acronym = textOrNull(rawAcronym ?? undefined);
  return seedId('org-3w', `${rawName.trim().toLowerCase()}|${(acronym ?? '').toLowerCase()}`);
}

export async function loadProvinceNames(client: PoolClient): Promise<Map<string, { pcode: string; name: string }>> {
  const r = await client.query<{ pcode: string; name: string }>('SELECT pcode, name FROM provinces');
  return new Map(r.rows.map((p) => [normName(p.name), p]));
}

export async function loadOrganisations3w(client: PoolClient, log: Log): Promise<void> {
  const rows = readCsv(dataPath('processed', 'organisations_seed_from_3w.csv'));
  const provinceByKey = await loadProvinceNames(client);
  const seen = new Set<string>();
  const values: unknown[][] = [];
  let skipped = 0;
  const kept: { id: string; name: string; acronym: string | null; lastYear: number | null }[] = [];
  for (const r of rows) {
    const rawName = (r.organisation_name ?? '').trim();
    // The source keeps one header-like row (ORG_TYPE / PROVINCE); it is not an organisation.
    if (!rawName || r.organisation_type === 'ORG_TYPE' || rawName.startsWith('#')) {
      skipped++;
      continue;
    }
    // DB-14: the id stays derived from the name as in the file (re-runs update the same row); the stored name is cleaned.
    const name = cleanOrgName(rawName);
    const rawAcronym = textOrNull(r.acronym);
    const acronym = rawAcronym ? cleanOrgName(rawAcronym) : null;
    const id = orgIdFrom3w(rawName, rawAcronym);
    kept.push({ id, name, acronym, lastYear: intOrNull(r.last_year) });
    let slug = slugify(acronym && acronym.length <= 12 ? `${acronym} ${name}` : name, 100) || 'organisation';
    let k = 2;
    while (seen.has(slug)) slug = `${slugify(name, 90)}-${k++}`;
    seen.add(slug);
    const sectors = [...new Set((r.sectors ?? '').split(';').map((s) => SECTOR_NAMES[s.trim()] ?? null).filter((s): s is string => !!s))].sort();
    const provinces = [
      ...new Set(
        (r.provinces ?? '')
          .split(';')
          .map((s) => provinceByKey.get(canonicalProvinceKey(s))?.name ?? null)
          .filter((s): s is string => !!s),
      ),
    ].sort();
    values.push([
      id,
      slug, name.slice(0, 200), acronym?.slice(0, 40) ?? null, orgTypeFrom3w(r.organisation_type ?? ''), 'listed',
      provinces, sectors, intOrNull(r.first_year), intOrNull(r.last_year), '3w',
      `OCHA Afghanistan 3W (HDX), ${r.first_year}–${r.last_year}${r.organisation_type ? `; type in source: ${r.organisation_type}` : ''}`,
    ]);
  }
  const cols = ['id', 'slug', 'name', 'acronym', 'type', 'status', 'provinces', 'sectors', 'first_year', 'last_year', 'source', 'source_note'];
  // Keep a status a coordinator has changed (an organisation from 3W may have joined since).
  await insertRows(
    client,
    'organisations',
    cols,
    values,
    `ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, acronym = EXCLUDED.acronym, type = EXCLUDED.type, provinces = EXCLUDED.provinces,
       sectors = EXCLUDED.sectors, first_year = EXCLUDED.first_year, last_year = EXCLUDED.last_year, source_note = EXCLUDED.source_note`,
  );
  // DB-14: rows sharing an acronym whose names are nearly the same are one organisation:
  // the others are merged into the most recently active one (names kept as aliases).
  // Only rows nobody uses are merged, the same rule as a coordinator's merge.
  let merged = 0;
  for (const group of duplicateGroups(kept)) {
    const [target, ...others] = group;
    for (const o of others) {
      const r = await client.query(
        `UPDATE organisations o SET merged_into_id = $2
          WHERE o.id = $1 AND o.merged_into_id IS NULL AND o.source = '3w'
            AND NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = o.id) AND NOT EXISTS (SELECT 1 FROM distributions d WHERE d.org_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM pledges p WHERE p.org_id = o.id) AND NOT EXISTS (SELECT 1 FROM assessments a WHERE a.org_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM uploads x WHERE x.org_id = o.id) AND NOT EXISTS (SELECT 1 FROM emergencies e WHERE e.lead_org_id = o.id)`,
        [o.id, target!.id],
      );
      if (!r.rowCount) continue;
      merged += 1;
      await client.query(
        `UPDATE organisations SET aliases = (SELECT array_agg(DISTINCT a ORDER BY a) FROM unnest(aliases || $2::text[]) a WHERE a <> name) WHERE id = $1`,
        [target!.id, [o.name]],
      );
    }
  }
  log(`3W organisations ${values.length} (skipped ${skipped} non-organisation row; ${merged} near-duplicates merged)`);
}

/**
 * DB-14: one form for every name: Unicode NFKC, no-break and zero-width spaces as plain
 * spaces, single spaces. The file's broken characters (U+FFFD) are repaired where the
 * meaning is clear ("Women\uFFFDs" is a possessive) and otherwise read as a space.
 */
export function cleanOrgName(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/(\p{L})\uFFFD(s)\b/gu, "$1'$2")
    .replace(/[\uFFFD\u00A0\u2007\u202F\u200B-\u200D\u2060\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** pg_trgm-style similarity of two names (shared trigrams over all trigrams). */
export function nameSimilarity(a: string, b: string): number {
  const grams = (s: string): Set<string> => {
    const out = new Set<string>();
    for (const w of s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
      const padded = `  ${w} `;
      for (let i = 0; i + 3 <= padded.length; i += 1) out.add(padded.slice(i, i + 3));
    }
    return out;
  };
  const x = grams(a);
  const y = grams(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const g of x) if (y.has(g)) shared += 1;
  return shared / (x.size + y.size - shared);
}

/** Groups of rows with the same acronym and names at least 0.7 similar; the most recently active first. */
export function duplicateGroups<T extends { id: string; name: string; acronym: string | null; lastYear: number | null }>(rows: T[], threshold = 0.7): T[][] {
  const byAcronym = new Map<string, T[]>();
  for (const r of rows) {
    if (!r.acronym || r.acronym.length < 2) continue;
    const k = r.acronym.toUpperCase();
    byAcronym.set(k, [...(byAcronym.get(k) ?? []), r]);
  }
  const groups: T[][] = [];
  for (const list of byAcronym.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((p, q) => (q.lastYear ?? 0) - (p.lastYear ?? 0) || p.name.localeCompare(q.name) || p.id.localeCompare(q.id));
    const used = new Set<string>();
    for (const head of sorted) {
      if (used.has(head.id)) continue;
      const group = [head, ...sorted.filter((o) => o.id !== head.id && !used.has(o.id) && nameSimilarity(head.name, o.name) >= threshold)];
      if (group.length > 1) {
        group.forEach((g) => used.add(g.id));
        groups.push(group);
      }
    }
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Incident history (OCHA), matched to 2026 districts by name
// ---------------------------------------------------------------------------

export async function loadIncidents(client: PoolClient, log: Log): Promise<void> {
  const rows = readCsv(dataPath('processed', 'disaster_incidents_2012_to_now.csv'));
  const r = await importIncidents(client, rows, { replaceAll: true });
  log(
    `incidents ${r.total} from ${r.files.length} files (${r.rows} new or re-read, ${r.unmatched} without a district match, ` +
      `${r.swapped} out-of-range dates read as day/month, ${r.superseded} rows left out from files a longer one replaced, ${r.removed} stale rows removed)`,
  );
}

// ---------------------------------------------------------------------------
// FTS funding flows and the USGS catalogue
// ---------------------------------------------------------------------------

export async function loadFunding(client: PoolClient, log: Log): Promise<void> {
  const rows = readCsv(dataPath('processed', 'funding_flows_fts_2021_to_now.csv'));
  const byId = new Map<string, unknown[]>();
  for (const r of rows) {
    const id = textOrNull(r.flow_id);
    if (!id) continue;
    const date = textOrNull(r.date);
    byId.set(id, [
      id, intOrNull(r.version), date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null, r.status || 'unknown', textOrNull(r.flow_type), textOrNull(r.boundary),
      signedInt(r.amount_usd), numOrNull(r.original_amount), textOrNull(r.original_currency), r.donor || 'Unknown', textOrNull(r.donor_type),
      r.recipient || 'Unknown', textOrNull(r.recipient_type),
      (r.sectors ?? '').split(';').map((s) => s.trim()).filter(Boolean),
      textOrNull(r.plan), textOrNull(r.emergency), textOrNull(r.description)?.slice(0, 2000) ?? null, textOrNull(r.source_file),
    ]);
  }
  const cols = [
    'id', 'version', 'date', 'status', 'flow_type', 'boundary', 'amount_usd', 'original_amount', 'original_currency', 'donor', 'donor_type',
    'recipient', 'recipient_type', 'sectors', 'plan', 'fts_emergency', 'description', 'source_file',
  ];
  await insertRows(client, 'funding_flows', cols, [...byId.values()], `ON CONFLICT (id) DO UPDATE SET ${updateAllExcept(cols, ['id'])}`);
  log(`funding flows ${byId.size}`);
}

export async function loadEarthquakes(client: PoolClient, log: Log): Promise<void> {
  const rows = readCsv(dataPath('processed', 'earthquakes_usgs_m3plus.csv'));
  const values = rows
    .filter((r) => r.event_id && r.time_utc && numOrNull(r.lat) !== null && numOrNull(r.lon) !== null && numOrNull(r.magnitude) !== null)
    .map((r) => [
      r.event_id, r.time_utc, numOrNull(r.magnitude), textOrNull(r.mag_type), textOrNull(r.place), numOrNull(r.lat), numOrNull(r.lon),
      numOrNull(r.depth_km), textOrNull(r.alert), intOrNull(r.felt_reports), numOrNull(r.mmi), textOrNull(r.url),
    ]);
  const cols = ['event_id', 'time_utc', 'magnitude', 'mag_type', 'place', 'lat', 'lon', 'depth_km', 'alert', 'felt_reports', 'mmi', 'url'];
  await insertRows(client, 'earthquakes', cols, values, `ON CONFLICT (event_id) DO UPDATE SET ${updateAllExcept(cols, ['event_id'])}`);
  log(`earthquakes ${values.length}`);
}

/** GDACS alerts for Afghanistan since 2000, from the stored download. The refresh (src/refresh/gdacs.ts) keeps them current. */
export async function loadGdacs(client: PoolClient, log: Log): Promise<void> {
  const file = dataPath('06_hazards', 'historical_events', 'gdacs', 'gdacs_afg_events_2000_to_now.geojson');
  const fc = JSON.parse(readFileSync(file, 'utf8')) as { features?: unknown[] };
  const rows = gdacsRows(fc.features ?? []);
  await insertRows(client, 'gdacs_events', GDACS_COLUMNS, rows, `ON CONFLICT (id) DO UPDATE SET ${updateAllExcept(GDACS_COLUMNS, ['id'])}`);
  log(`gdacs alerts ${rows.length}`);
}

// ---------------------------------------------------------------------------
// OpenStreetMap populated places (HOT export, GeoPackage inside a zip)
// ---------------------------------------------------------------------------

/** Reads a point from a GeoPackage geometry blob (GP header + WKB); falls back to the envelope centre. */
export function gpkgPoint(blob: Uint8Array): { lon: number; lat: number } | null {
  if (blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) return null;
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const flags = blob[3]!;
  const headerLE = (flags & 1) === 1;
  const envKind = (flags >> 1) & 7;
  const envSize = [0, 32, 48, 48, 64][envKind] ?? 0;
  const wkb = 8 + envSize;
  if (blob.length >= wkb + 21) {
    const le = blob[wkb] === 1;
    const type = view.getUint32(wkb + 1, le) % 1000;
    if (type === 1) {
      const lon = view.getFloat64(wkb + 5, le);
      const lat = view.getFloat64(wkb + 13, le);
      if (Number.isFinite(lon) && Number.isFinite(lat)) return { lon, lat };
    }
  }
  if (envSize >= 32) {
    const minx = view.getFloat64(8, headerLE);
    const maxx = view.getFloat64(16, headerLE);
    const miny = view.getFloat64(24, headerLE);
    const maxy = view.getFloat64(32, headerLE);
    return { lon: (minx + maxx) / 2, lat: (miny + maxy) / 2 };
  }
  return null;
}

const LATIN = /^[\p{Script=Latin}\p{N}\s'’.,()\-#/]+$/u;

export async function loadOsmPlaces(client: PoolClient, log: Log): Promise<void> {
  const zip = dataPath('03_settlements', 'hotosm_afg_populated_places', 'hotosm_afg_populated_places_osm_gpkg.zip');
  // The suffix is the loader version: bump it when the name rules change so a re-seed rewrites the names.
  const zipHash = `${sha256Hex(readFileSync(zip))}:names-v3`;
  const have = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM places WHERE source = 'osm'`);
  if ((await metaGet(client, 'seed:osm_places_sha256')) === zipHash && have.rows[0]!.n > 0) {
    log(`OSM places unchanged (${have.rows[0]!.n})`);
    return;
  }
  // The GeoPackage is a SQLite file; node:sqlite needs a path, so it goes to a private temp dir outside the repo.
  const dir = mkdtempSync(path.join(tmpdir(), 'relief-ledger-osm-'));
  try {
    const files = unzipSync(readFileSync(zip), { filter: (f) => f.name === 'populated_places.gpkg' });
    const gpkg = files['populated_places.gpkg'];
    if (!gpkg) throw new Error('populated_places.gpkg missing from the OSM archive');
    const file = path.join(dir, 'populated_places.gpkg');
    writeFileSync(file, gpkg, { mode: 0o600 });
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    type Row = { id: string; name: string; name_en: string | null; name_ps: string | null; name_fa: string | null; name_latin: string | null; place: string; geom: Uint8Array };
    const rows = db
      .prepare(
        `SELECT id, name, name_en, name_ps, name_fa, name_latin, place, geom FROM populated_places
          WHERE name IS NOT NULL AND trim(name) <> '' AND place IS NOT NULL AND geom IS NOT NULL`,
      )
      .all() as unknown as Row[];
    db.close();
    const staged: unknown[][] = [];
    for (const r of rows) {
      const pt = gpkgPoint(r.geom);
      if (!pt || typeof r.id !== 'string') continue;
      const raw = String(r.name).trim();
      // OSM keeps alternative spellings in one value separated by ";"; the first spelling is shown.
      const parts = (v: string | null): string[] => (v ? String(v).split(';').map((p) => p.trim()).filter((p) => p.length > 0) : []);
      const latin = [...parts(r.name_en), ...parts(r.name_latin)][0] ?? parts(raw).find((p) => LATIN.test(p));
      // Some name:ps values hold Latin spellings; the local name is the first one in Arabic script.
      const local = [...parts(r.name_ps), ...parts(r.name_fa), ...parts(raw)].find((p) => !LATIN.test(p)) ?? null;
      const name = latin ?? local ?? raw;
      staged.push([seedId('place-osm', r.id), r.id, name.slice(0, 120), local && local !== name ? local.slice(0, 120) : null, String(r.place).slice(0, 40), pt.lon, pt.lat]);
    }
    await client.query(
      'CREATE TEMP TABLE osm_stage (id uuid, osm_id text, name text, name_local text, place text, lon double precision, lat double precision) ON COMMIT DROP',
    );
    await insertRows(client, 'osm_stage', ['id', 'osm_id', 'name', 'name_local', 'place', 'lon', 'lat'], staged);
    const res = await client.query(
      `INSERT INTO places (id, district_pcode, name, name_local, lon, lat, source, confirmed, osm_id, osm_place_type)
       SELECT s.id, d.pcode, s.name, s.name_local, s.lon, s.lat, 'osm', true, s.osm_id, s.place
         FROM osm_stage s
         JOIN LATERAL (
           -- Inside a district, or within ~1 km of one (points on the border or the river line).
           SELECT pcode FROM districts d
            WHERE ST_DWithin(d.geom, ST_SetSRID(ST_MakePoint(s.lon, s.lat), 4326), 0.01)
            ORDER BY ST_Distance(d.geom, ST_SetSRID(ST_MakePoint(s.lon, s.lat), 4326))
            LIMIT 1) d ON true
       ON CONFLICT (osm_id) DO UPDATE SET name = EXCLUDED.name, name_local = EXCLUDED.name_local, lon = EXCLUDED.lon, lat = EXCLUDED.lat,
              district_pcode = EXCLUDED.district_pcode, osm_place_type = EXCLUDED.osm_place_type`,
    );
    await metaSet(client, 'seed:osm_places_sha256', zipHash);
    log(`OSM places ${res.rowCount} of ${staged.length} named (outside every district: ${staged.length - (res.rowCount ?? 0)})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
