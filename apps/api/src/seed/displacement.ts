/**
 * Displacement figures (seed:reference, allowed in production). Read from data/processed/ only
 * (built by `python3 -I scripts/build_displacement.py`):
 * - displacement_districts_iom.csv: IOM DTM district figures on IOM's 401-district list, moved
 *   here to the 457 districts through the crosswalk (split: shared by 2027 population; merged:
 *   added up), with basis and source codes on every row
 * - displacement_national.csv: IDMC's national series and IOM flow monitoring per crossing
 *
 * IOM's and IDMC's own geography and method: context only, never added to the need, delivered
 * or promised figures. Each load replaces the three tables inside the seed transaction.
 */
import type { PoolClient } from 'pg';
import { buildCrosswalk, countsToNewDistricts, type OldCountsRow } from './crosswalk';
import { dataPath, intOrNull, readCsv } from './files';
import type { Log } from './reference';
import { insertRows } from './sql';

export interface DisplacementDataset {
  key: string;
  name: string;
  publisher: string;
  geography: 'district' | 'national' | 'border_crossing';
  collectedFrom: string;
  collectedTo: string;
  periodLabel: string;
  method: string;
  licence: string;
  url: string;
}

const IOM = 'International Organization for Migration (IOM), Displacement Tracking Matrix';
const IOM_CC_BY = 'CC BY 4.0';
const BMA_URL = 'https://data.humdata.org/dataset/afghanistan-displacement-data-baseline-assessment-iom-dtm';
const CVA_URL = 'https://data.humdata.org/dataset/afghanistan-displacement-data-climate-vulnerability-assessment-iom-dtm';
const BMA_METHOD =
  'IOM field teams ask community key informants in each settlement how many people arrived, fled, returned or moved abroad since 2012. ' +
  'These are community estimates, not a registration, and the totals run from 2012 to the round.';
const CVA_METHOD =
  'IOM asks community key informants in each district how many displaced people arrived, how many displaced people returned home ' +
  'and how many people came back from abroad, year by year since 2021. Community estimates, not a registration. Each round asks about ' +
  'the same years again, so rounds must not be added together.';

/** In the order the pages list them: newest district data first. */
export const DISPLACEMENT_DATASETS: readonly DisplacementDataset[] = [
  {
    key: 'iom-cva-r3',
    name: 'Climate Vulnerability Assessment, round 3',
    publisher: IOM,
    geography: 'district',
    collectedFrom: '2025-11-24',
    collectedTo: '2026-01-31',
    periodLabel: 'November 2025 to January 2026',
    method: CVA_METHOD,
    licence: IOM_CC_BY,
    url: CVA_URL,
  },
  {
    key: 'iom-cva-r2',
    name: 'Climate Vulnerability Assessment, round 2',
    publisher: IOM,
    geography: 'district',
    collectedFrom: '2025-05-31',
    collectedTo: '2025-05-31',
    periodLabel: 'May 2025',
    method: CVA_METHOD,
    licence: IOM_CC_BY,
    url: CVA_URL,
  },
  {
    key: 'iom-cva-r1',
    name: 'Climate Vulnerability Assessment, round 1',
    publisher: IOM,
    geography: 'district',
    collectedFrom: '2025-01-31',
    collectedTo: '2025-01-31',
    periodLabel: 'January 2025',
    method: CVA_METHOD,
    licence: IOM_CC_BY,
    url: CVA_URL,
  },
  {
    key: 'iom-bma-r16',
    name: 'Baseline Mobility Assessment, round 16 (settlements added up per district)',
    publisher: IOM,
    geography: 'district',
    collectedFrom: '2022-09-01',
    collectedTo: '2022-12-31',
    periodLabel: 'September to December 2022',
    method: BMA_METHOD,
    licence: IOM_CC_BY,
    url: BMA_URL,
  },
  {
    key: 'iom-bma-r15',
    name: 'Baseline Mobility Assessment, round 15 (district tables)',
    publisher: IOM,
    geography: 'district',
    collectedFrom: '2022-04-01',
    collectedTo: '2022-04-30',
    periodLabel: 'April 2022',
    method: BMA_METHOD,
    licence: IOM_CC_BY,
    url: BMA_URL,
  },
  {
    key: 'idmc',
    name: 'Internal displacements, conflict and disasters',
    publisher: 'Internal Displacement Monitoring Centre (IDMC)',
    geography: 'national',
    collectedFrom: '2008-01-01',
    collectedTo: '2025-12-31',
    periodLabel: '2008 to 2025',
    method:
      'National estimates. New displacements count movements in the year, so a person displaced twice counts twice. People displaced at ' +
      'the end of the year is for conflict and violence only. Disaster displacements are the sum of the disaster events IDMC lists for the year.',
    licence: 'CC BY-IGO',
    url: 'https://data.humdata.org/dataset/idmc-idp-data-afg',
  },
  {
    key: 'iom-fmc',
    name: 'Flow Monitoring, border crossing counts',
    publisher: IOM,
    geography: 'border_crossing',
    collectedFrom: '2024-01-10',
    collectedTo: '2026-11-07',
    periodLabel: '10 January 2024 to 7 November 2026',
    method:
      'IOM counts everyone crossing at 11 border crossing points each day, in and out: returnees, traders, travellers and others. A person who ' +
      'crosses twice counts twice. Shown as monthly sums of the daily counts.',
    licence: "Listed on HDX as 'Other' (IOM DTM terms of use)",
    url: 'https://data.humdata.org/dataset/afghanistan-flow-monitoring-counting-data-iom-dtm',
  },
];

export async function loadDisplacement(client: PoolClient, log: Log): Promise<void> {
  const districtSource = readCsv(dataPath('processed', 'displacement_districts_iom.csv'));
  const nationalSource = readCsv(dataPath('processed', 'displacement_national.csv'));
  const known = new Set(DISPLACEMENT_DATASETS.map((d) => d.key));

  await client.query('DELETE FROM displacement_datasets');
  await insertRows(
    client,
    'displacement_datasets',
    ['key', 'name', 'publisher', 'geography', 'collected_from', 'collected_to', 'period_label', 'method', 'licence', 'url', 'sort'],
    DISPLACEMENT_DATASETS.map((d, i) => [d.key, d.name, d.publisher, d.geography, d.collectedFrom, d.collectedTo, d.periodLabel, d.method, d.licence, d.url, i + 1]),
  );

  const crosswalk = buildCrosswalk(
    (await client.query<{ pcode: string; pcode_pre_2026: string | null; population: number | null }>('SELECT pcode, pcode_pre_2026, population FROM districts')).rows.map(
      (d) => ({ pcode: d.pcode, pcodePre2026: d.pcode_pre_2026, population: d.population ?? 0 }),
    ),
  );

  // dataset → old district → "category|period" → people
  const byDataset = new Map<string, Map<string, Record<string, number | null>>>();
  for (const r of districtSource) {
    const dataset = (r.dataset ?? '').trim();
    if (!known.has(dataset)) throw new Error(`displacement: unknown dataset ${dataset}`);
    const old = (r.pcode_pre2026 ?? '').trim();
    const byOld = byDataset.get(dataset) ?? new Map<string, Record<string, number | null>>();
    const counts = byOld.get(old) ?? {};
    counts[`${(r.category ?? '').trim()}|${(r.period ?? '').trim()}`] = intOrNull(r.people);
    byOld.set(old, counts);
    byDataset.set(dataset, byOld);
  }

  const districtRows: unknown[][] = [];
  const notes: string[] = [];
  for (const [dataset, byOld] of byDataset) {
    const rows: OldCountsRow[] = [...byOld].map(([pcodePre2026, counts]) => ({ pcodePre2026, counts }));
    const { rows: moved, unmapped } = countsToNewDistricts(rows, crosswalk);
    const sourceTotal = rows.reduce((s, r) => s + Object.values(r.counts).reduce<number>((a, v) => a + (v ?? 0), 0), 0);
    const loadedTotal = moved.reduce((s, r) => s + r.value, 0);
    for (const r of moved) {
      const [category, period] = r.key.split('|');
      districtRows.push([dataset, r.pcode, category, period, r.value, r.basis, r.sourcePcodes]);
    }
    const districts = new Set(moved.map((r) => r.pcode)).size;
    notes.push(`${dataset} ${byOld.size} → ${districts} districts, ${loadedTotal === sourceTotal ? 'totals equal' : `total ${loadedTotal} of ${sourceTotal}`}${unmapped.length ? `, not mapped: ${unmapped.join(' ')}` : ''}`);
  }
  await insertRows(client, 'displacement_district', ['dataset', 'district_pcode', 'category', 'period', 'people', 'basis', 'source_pcodes'], districtRows);

  const nationalRows = nationalSource.map((r) => {
    const dataset = (r.dataset ?? '').trim();
    if (!known.has(dataset)) throw new Error(`displacement: unknown dataset ${dataset}`);
    return [dataset, (r.period ?? '').trim(), (r.category ?? '').trim(), (r.detail ?? '').trim(), intOrNull(r.people) ?? 0];
  });
  await insertRows(client, 'displacement_national', ['dataset', 'period', 'category', 'detail', 'people'], nationalRows);

  log(`displacement: ${districtSource.length} IOM district source rows → ${districtRows.length} rows (${notes.join('; ')}); national ${nationalRows.length} rows`);
}
