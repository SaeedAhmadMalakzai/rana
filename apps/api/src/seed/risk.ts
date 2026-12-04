/**
 * Hazard and risk context (seed:reference, allowed in production). Read from data/processed/ only:
 * - risk_districts_heigit.csv (scripts/build_risk.py): HeiGIT counts of people on its 401
 *   districts, moved here to the 457 districts through the crosswalk (split: shared by 2027
 *   population; merged: added up). Shares are worked out from the moved counts when read.
 * - risk_districts_climada.csv (scripts/build_geo.py risk): CLIMADA points counted inside each
 *   district's outline, so no crosswalk is needed (basis 'points').
 * - risk_national.csv (scripts/build_risk.py): INFORM Risk, national only.
 *
 * Risk is context only: never added to events, needs or the ledger. Each load replaces the three
 * tables inside the seed transaction.
 */
import type { PoolClient } from 'pg';
import { buildCrosswalk, countsToNewDistricts, type OldCountsRow } from './crosswalk';
import { dataPath, numOrNull, readCsv } from './files';
import type { Log } from './reference';
import { insertRows } from './sql';

export interface RiskDatasetSeed {
  key: string;
  name: string;
  publisher: string;
  geography: 'district' | 'national';
  periodLabel: string;
  method: string;
  licence: string;
  url: string | null;
}

export const HEIGIT_MEASURES = [
  'population',
  'children_u15',
  'children_u15_flood_rp100',
  'rural_population',
  'rural_near_road',
  'population_hospital_1h',
] as const;

export const RISK_DATASETS: RiskDatasetSeed[] = [
  {
    key: 'heigit',
    name: 'Risk assessment indicators',
    publisher: 'HeiGIT (Heidelberg Institute for Geoinformation Technology)',
    geography: 'district',
    periodLabel: '2026',
    method:
      "HeiGIT's own population layer and OpenStreetMap roads and hospitals, on the 401-district list. Flood: people living where a " +
      '1-in-100-year flood would be at least 30 cm deep. Rural access: rural people within 2 km of an all-season road (the Rural Access ' +
      'Index). Hospitals: people within one hour of a hospital by road; where that count is above HeiGIT\'s own population (10 of its ' +
      'districts, by up to 6.5%), the share shows as 100%. Counts were moved to the 457 districts like other counts and the shares ' +
      'worked out again from them.',
    licence: 'CC BY-SA: tables derived from these figures carry the same licence',
    url: 'https://data.humdata.org/dataset/afghanistan---risk-assessment-indicators',
  },
  {
    key: 'climada-flood',
    name: 'Flood: hazard data for disaster risk assessment',
    publisher: 'ETH Zürich, Weather and Climate Risks (CLIMADA)',
    geography: 'district',
    periodLabel: 'Floods seen from 2000 to 2018',
    method:
      'CLIMADA lists every point of a 250 m grid that satellites saw flooded in the Global Flood Database, 2000 to 2018. We count the ' +
      'distinct points inside each district (a point listed several times counts once) and give the area they cover, about 0.05 km² each. ' +
      'Small and short floods that satellites did not see are missing.',
    licence: 'CC BY',
    url: 'https://data.humdata.org/dataset/climada-flood-dataset',
  },
  {
    key: 'climada-earthquake',
    name: 'Earthquakes: hazard data for disaster risk assessment',
    publisher: 'ETH Zürich, Weather and Climate Risks (CLIMADA)',
    geography: 'district',
    periodLabel: 'Earthquakes from 1905 to 2017',
    method:
      'CLIMADA models the shaking of past earthquakes on a grid of about 4.6 km (Modified Mercalli Intensity, MMI). We give the highest ' +
      'value of the grid points inside each district: how strongly the ground has been shaken there, not a forecast.',
    licence: 'CC BY',
    url: 'https://data.humdata.org/dataset/climada-earthquake-dataset',
  },
  {
    key: 'inform',
    name: 'INFORM Risk (via HDX HAPI)',
    publisher: 'European Commission Joint Research Centre and partners (INFORM), published by HDX HAPI',
    geography: 'national',
    periodLabel: '2025',
    method:
      'A national index from 0 to 10 built from hazard and exposure, vulnerability and lack of coping capacity, with a class from 1 (very ' +
      'low) to 5 (very high) and a rank among the countries it covers. National only: it is never spread over provinces or districts.',
    licence: 'CC BY',
    url: 'https://data.humdata.org/dataset/hdx-hapi-national-risk',
  },
];

const CLIMADA_MEASURES: Record<string, { dataset: string; column: string }> = {
  flood_cells: { dataset: 'climada-flood', column: 'flood_cells' },
  flood_km2: { dataset: 'climada-flood', column: 'flood_km2' },
  quake_points: { dataset: 'climada-earthquake', column: 'quake_points' },
  quake_mmi_max: { dataset: 'climada-earthquake', column: 'quake_mmi_max' },
};
const PCODE = /^AF\d{4}$/;

export async function loadRisk(client: PoolClient, log: Log): Promise<void> {
  const heigit = readCsv(dataPath('processed', 'risk_districts_heigit.csv'));
  const climada = readCsv(dataPath('processed', 'risk_districts_climada.csv'));
  const national = readCsv(dataPath('processed', 'risk_national.csv'));

  await client.query('DELETE FROM risk_datasets');
  await insertRows(
    client,
    'risk_datasets',
    ['key', 'name', 'publisher', 'geography', 'period_label', 'method', 'licence', 'url', 'sort'],
    RISK_DATASETS.map((d, i) => [d.key, d.name, d.publisher, d.geography, d.periodLabel, d.method, d.licence, d.url, i + 1]),
  );

  // HeiGIT: old district → measure → people, moved like other counts.
  const byOld = new Map<string, Record<string, number | null>>();
  const measures = new Set<string>(HEIGIT_MEASURES);
  for (const r of heigit) {
    const measure = (r.measure ?? '').trim();
    if (!measures.has(measure)) throw new Error(`risk: unknown HeiGIT measure ${measure}`);
    const old = (r.pcode_pre2026 ?? '').trim();
    const counts = byOld.get(old) ?? {};
    counts[measure] = numOrNull(r.value);
    byOld.set(old, counts);
  }
  const crosswalk = buildCrosswalk(
    (await client.query<{ pcode: string; pcode_pre_2026: string | null; population: number | null }>('SELECT pcode, pcode_pre_2026, population FROM districts')).rows.map(
      (d) => ({ pcode: d.pcode, pcodePre2026: d.pcode_pre_2026, population: d.population ?? 0 }),
    ),
  );
  const oldRows: OldCountsRow[] = [...byOld].map(([pcodePre2026, counts]) => ({ pcodePre2026, counts }));
  const { rows: moved, unmapped } = countsToNewDistricts(oldRows, crosswalk);
  const rows: unknown[][] = moved.map((r) => ['heigit', r.pcode, r.key, r.value, r.basis, r.sourcePcodes]);
  const sums = (list: { key: string; value: number }[]) =>
    HEIGIT_MEASURES.map((m) => list.filter((x) => x.key === m).reduce((s, x) => s + x.value, 0));
  const sourceSums = sums(heigit.map((r) => ({ key: (r.measure ?? '').trim(), value: numOrNull(r.value) ?? 0 })));
  const movedSums = sums(moved);

  // CLIMADA: already on the 457 districts.
  for (const r of climada) {
    const pcode = (r.pcode ?? '').trim();
    if (!PCODE.test(pcode)) throw new Error(`risk: bad district code ${pcode}`);
    for (const [measure, { dataset, column }] of Object.entries(CLIMADA_MEASURES)) {
      const value = numOrNull(r[column]);
      if (value === null) continue;
      if (dataset === 'climada-earthquake' && numOrNull(r.quake_points) === 0) continue;
      rows.push([dataset, pcode, measure, value, 'points', [pcode]]);
    }
  }
  await insertRows(client, 'risk_district', ['dataset', 'district_pcode', 'measure', 'value', 'basis', 'source_pcodes'], rows);

  const nationalRows = national.map((r) => {
    const dataset = (r.dataset ?? '').trim();
    if (dataset !== 'inform') throw new Error(`risk: unknown national dataset ${dataset}`);
    return [dataset, (r.measure ?? '').trim(), numOrNull(r.value) ?? 0, (r.reference_from ?? '').trim(), (r.reference_to ?? '').trim()];
  });
  await insertRows(client, 'risk_national', ['dataset', 'measure', 'value', 'reference_from', 'reference_to'], nationalRows);

  const equal = sourceSums.every((v, i) => v === movedSums[i]);
  log(
    `risk: HeiGIT ${byOld.size} → ${new Set(moved.map((r) => r.pcode)).size} districts (${equal ? 'totals equal' : `totals ${movedSums.join('/')} of ${sourceSums.join('/')}`}` +
      `${unmapped.length ? `, not mapped: ${unmapped.join(' ')}` : ''}); CLIMADA ${climada.length} districts; ${rows.length} district rows; national ${nationalRows.length} rows`,
  );
}
