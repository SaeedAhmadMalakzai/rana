/**
 * Village-level model estimates (seed:reference, allowed in production). Read from
 * data/processed/ only (built by `python3 -I scripts/build_geo.py villages`):
 * - village_estimates.csv: per OpenStreetMap place, the WorldPop 2026 people and the OSM
 *   buildings in the part of its district closer to it than to any other mapped place
 * - village_damage_unosat.csv: UNOSAT damaged structures in that area, per analysis
 *
 * The grid people are scaled here so each district adds up exactly to its COD-PS 2027
 * population (largest remainder). It is a model estimate, never a count: OpenStreetMap maps
 * only some villages, so one "village" area often holds several real villages.
 */
import type { PoolClient } from 'pg';
import { splitInteger } from './crosswalk';
import { dataPath, intOrNull, numOrNull, readCsv } from './files';
import type { Log } from './reference';
import { insertRows } from './sql';

export const VILLAGE_POPULATION_YEAR = 2027;
export const VILLAGE_SOURCE =
  "WorldPop 2026 100 m constrained grid (listed on HDX as 'Other'), scaled to OCHA COD-PS 2027; OpenStreetMap places and buildings (ODbL), HOT export 2 Nov 2026";

export interface VillageGrid {
  osmId: string;
  district: string;
  /** WorldPop people in the village area, before scaling. */
  gridPeople: number;
}

/**
 * Shares each district's population between its villages in proportion to the grid people in
 * their areas, so the villages of a district add up to it exactly. A district with no grid
 * people, or no population figure, gives its villages null: there is nothing to share out.
 */
export function scaleToDistricts(villages: readonly VillageGrid[], populations: ReadonlyMap<string, number | null>): Map<string, number | null> {
  const byDistrict = new Map<string, VillageGrid[]>();
  for (const v of villages) byDistrict.set(v.district, [...(byDistrict.get(v.district) ?? []), v]);
  const out = new Map<string, number | null>();
  for (const [district, list] of byDistrict) {
    const population = populations.get(district) ?? null;
    const weights = list.map((v) => Math.max(0, v.gridPeople));
    const total = weights.reduce((s, w) => s + w, 0);
    if (population === null || population <= 0 || total <= 0) {
      for (const v of list) out.set(v.osmId, null);
      continue;
    }
    const parts = splitInteger(population, weights);
    list.forEach((v, i) => out.set(v.osmId, parts[i]!));
  }
  return out;
}

export async function loadVillageEstimates(client: PoolClient, log: Log): Promise<void> {
  const source = readCsv(dataPath('processed', 'village_estimates.csv'));
  const damage = readCsv(dataPath('processed', 'village_damage_unosat.csv'));
  const places = new Map(
    (
      await client.query<{ id: string; osm_id: string; district_pcode: string }>(
        `SELECT id, osm_id, district_pcode FROM places WHERE source = 'osm' AND osm_id IS NOT NULL`,
      )
    ).rows.map((r) => [r.osm_id, r]),
  );
  const populations = new Map(
    (await client.query<{ pcode: string; population: number | null }>('SELECT pcode, population FROM districts')).rows.map((r) => [r.pcode, r.population]),
  );

  const grid: VillageGrid[] = [];
  const rows: { placeId: string; district: string; gridPeople: number; buildings: number; areaKm2: number; osmId: string }[] = [];
  let noPlace = 0;
  let moved = 0;
  for (const r of source) {
    const osmId = (r.osm_id ?? '').trim();
    const place = places.get(osmId);
    if (!place) {
      noPlace++;
      continue;
    }
    // The builder read the places from a database seeded the same way; a place that now sits in
    // another district would be scaled against the wrong total, so it is left out.
    if (place.district_pcode !== (r.district_pcode ?? '').trim()) {
      moved++;
      continue;
    }
    const gridPeople = Math.max(0, numOrNull(r.grid_people) ?? 0);
    grid.push({ osmId, district: place.district_pcode, gridPeople });
    rows.push({ placeId: place.id, district: place.district_pcode, gridPeople, buildings: intOrNull(r.buildings) ?? 0, areaKm2: numOrNull(r.area_km2) ?? 0, osmId });
  }
  const people = scaleToDistricts(grid, populations);

  await client.query('DELETE FROM village_damage');
  await client.query('DELETE FROM village_estimates');
  await insertRows(
    client,
    'village_estimates',
    ['place_id', 'district_pcode', 'people', 'grid_people', 'buildings', 'area_km2', 'population_year', 'source'],
    rows.map((r) => [r.placeId, r.district, people.get(r.osmId) ?? null, r.gridPeople, r.buildings, r.areaKm2, VILLAGE_POPULATION_YEAR, VILLAGE_SOURCE]),
  );

  let damageSkipped = 0;
  const damageRows: unknown[][] = [];
  for (const r of damage) {
    const place = places.get((r.osm_id ?? '').trim());
    const structures = intOrNull(r.structures) ?? 0;
    if (!place || structures <= 0) {
      damageSkipped++;
      continue;
    }
    damageRows.push([place.id, (r.analysis ?? '').trim(), (r.event_code ?? '').trim(), intOrNull(r.destroyed) ?? 0, structures]);
  }
  await insertRows(client, 'village_damage', ['place_id', 'analysis', 'event_code', 'destroyed', 'structures'], damageRows);

  const t = await client.query<{ villages: number; districts: number; people: string; buildings: string }>(
    `SELECT count(*)::int AS villages, count(DISTINCT district_pcode)::int AS districts,
            coalesce(sum(people), 0)::text AS people, coalesce(sum(buildings), 0)::text AS buildings FROM village_estimates`,
  );
  const s = t.rows[0]!;
  const structures = damageRows.reduce((n, r) => n + (r[4] as number), 0);
  log(
    `village estimates: ${source.length} source rows → ${s.villages} villages in ${s.districts} districts, people ${s.people}, buildings ${s.buildings}` +
      `${noPlace ? `; ${noPlace} rows name no OSM place` : ''}${moved ? `; ${moved} places in another district now` : ''}` +
      `; UNOSAT ${damageRows.length} village-analysis rows (${structures} structures)${damageSkipped ? `, ${damageSkipped} skipped` : ''}`,
  );
}
