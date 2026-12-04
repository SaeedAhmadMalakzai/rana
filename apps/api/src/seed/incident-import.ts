/**
 * Writes OCHA incident rows to the incidents table. Used by the reference seed
 * (rows from data/processed) and by the automatic refresh (rows parsed from the
 * files on HDX). One snapshot file per year is kept; rows from a file that a
 * longer one replaced are removed, so no incident is counted twice.
 */
import type { PoolClient } from 'pg';
import { sha256Hex } from '../common/ids';
import { kabulToday } from '../common/time';
import { int, textOrNull } from './files';
import { fileEndDate, fileYear, fixSwappedDate, IncidentSourceRow, pickSnapshotFiles } from './incident-files';
import { canonicalProvinceKey, DistrictMatcher, normName } from './names';
import { insertRows } from './sql';

const HAZARDS = new Set(['earthquake', 'flood', 'avalanche', 'landslide', 'extreme_cold', 'storm', 'drought', 'fire', 'extreme_heat', 'pest', 'other']);

const COLUMNS = [
  'row_hash', 'incident_date', 'year', 'hazard', 'hazard_raw', 'province_name_raw', 'district_name_raw', 'province_pcode', 'district_pcode', 'match_method',
  'killed', 'injured', 'families_affected', 'individuals_affected', 'houses_damaged', 'houses_destroyed', 'source_file',
] as const;

/** Columns that come from how a source row is read (date order, district match), not from the row's identity. */
const REREAD = ['district_pcode', 'match_method', 'province_pcode', 'incident_date', 'year', 'hazard'] as const;

export interface IncidentImportResult {
  /** Source rows read into the table's shape. */
  total: number;
  /** Rows added, or stored rows whose reading changed. */
  rows: number;
  /** Rows removed because their file was replaced by a longer one, or the publisher dropped them. */
  removed: number;
  /** Rows whose district name matched no 2026 district. */
  unmatched: number;
  /** Dates that fell after the file's range and were read the other way round. */
  swapped: number;
  /** Rows left out because a longer file for the same year replaces theirs. */
  superseded: number;
  /** Files whose rows are now in the table. */
  files: string[];
}

export interface IncidentImportOptions {
  /**
   * true: `rows` is everything we hold (the seed); any stored row not in it is removed.
   * false: `rows` covers only the years of its own files (the refresh); other years are left alone.
   */
  replaceAll: boolean;
}

/** The identity of a source row. The raw date text is used so a corrected reading of the date updates the same row. */
export function incidentRowHash(r: IncidentSourceRow, counts: readonly number[]): string {
  return sha256Hex([(r.incident_date_raw ?? '').trim(), r.province_name, r.district_name, r.hazard_type_raw, ...counts, r.source_file].join('|'));
}

export async function importIncidents(client: PoolClient, input: readonly IncidentSourceRow[], opts: IncidentImportOptions): Promise<IncidentImportResult> {
  const stored = await client.query<{ source_file: string }>('SELECT DISTINCT source_file FROM incidents WHERE source_file IS NOT NULL');
  const incoming = new Set(input.map((r) => r.source_file ?? '').filter(Boolean));
  const known = opts.replaceAll ? incoming : new Set([...incoming, ...stored.rows.map((r) => r.source_file)]);
  const keep = pickSnapshotFiles(known);
  const rows = input.filter((r) => keep.has(r.source_file ?? ''));

  const provinces = await client.query<{ pcode: string; name: string }>('SELECT pcode, name FROM provinces');
  const provinceByKey = new Map(provinces.rows.map((p) => [normName(p.name), p.pcode]));
  const ds = await client.query<{ pcode: string; province_pcode: string; name: string; name_pre_2026: string | null; pcode_pre_2026: string | null }>(
    'SELECT pcode, province_pcode, name, name_pre_2026, pcode_pre_2026 FROM districts ORDER BY pcode',
  );
  const matcher = new DistrictMatcher(
    ds.rows.map((d) => ({ pcode: d.pcode, provincePcode: d.province_pcode, name: d.name, namePre2026: d.name_pre_2026, pcodePre2026: d.pcode_pre_2026 })),
  );
  const byOldCode = new Map<string, string[]>();
  for (const d of ds.rows) if (d.pcode_pre_2026) byOldCode.set(d.pcode_pre_2026, [...(byOldCode.get(d.pcode_pre_2026) ?? []), d.pcode]);

  const values: unknown[][] = [];
  const hashes = new Set<string>();
  let unmatched = 0;
  let swapped = 0;
  const today = kabulToday();
  for (const r of rows) {
    const sourceDate = textOrNull(r.incident_date);
    if (!sourceDate || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) continue;
    const fileEnd = fileEndDate(r.source_file ?? '');
    const date = fixSwappedDate(sourceDate, r.incident_date_raw, fileEnd && fileEnd < today ? fileEnd : today);
    if (date !== sourceDate) swapped++;
    let province = provinceByKey.get(canonicalProvinceKey(r.province_name ?? '')) ?? (/^AF\d{2}$/.test(r.province_pcode ?? '') ? r.province_pcode! : null);
    let district: string | null = null;
    let method: string | null = null;
    if (province) {
      const m = matcher.match(province, r.district_name ?? '') ?? matcher.matchAnywhere(r.district_name ?? '');
      if (m) {
        district = m.pcode;
        method = m.method;
      } else {
        const viaOld = byOldCode.get(r.district_pcode_pre_2026 ?? '');
        if (viaOld?.length === 1 && viaOld[0]!.startsWith(province)) {
          district = viaOld[0]!;
          method = 'alias';
        }
      }
    }
    if (!district) unmatched++;
    // The district decides the province (the source sometimes files a district under a neighbour).
    if (district) province = district.slice(0, 4);
    const hazard = HAZARDS.has(r.hazard ?? '') ? r.hazard! : 'other';
    const counts = [int(r.killed), int(r.injured), int(r.families_affected), int(r.individuals_affected), int(r.houses_damaged), int(r.houses_destroyed)];
    let hash = incidentRowHash(r, counts);
    // Rows that differ only in columns we do not store are distinct reports; keep each once per occurrence.
    let n = 1;
    while (hashes.has(hash)) hash = sha256Hex(`${hash}|${n++}`);
    hashes.add(hash);
    values.push([
      hash, date, Number(date.slice(0, 4)), hazard, textOrNull(r.hazard_type_raw), textOrNull(r.province_name), textOrNull(r.district_name),
      province, district, method, ...counts, textOrNull(r.source_file),
    ]);
  }

  // A stored row is rewritten only when its reading changed, so the count is the number of real changes.
  const written = await insertRows(
    client,
    'incidents',
    COLUMNS,
    values,
    `ON CONFLICT (row_hash) DO UPDATE SET ${REREAD.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}
      WHERE (${REREAD.map((c) => `incidents.${c}`).join(', ')}) IS DISTINCT FROM (${REREAD.map((c) => `EXCLUDED.${c}`).join(', ')})`,
  );

  // Rows to remove: everything not in this import (seed), or only what belongs to the years these files report on (refresh).
  const years = new Set([...incoming].map(fileYear).filter((y): y is number => y !== null));
  const scope = opts.replaceAll ? null : stored.rows.map((r) => r.source_file).filter((f) => incoming.has(f) || years.has(fileYear(f) ?? -1));
  const removed = await client.query(
    `DELETE FROM incidents WHERE ($1::text[] IS NULL OR source_file = ANY($1)) AND row_hash <> ALL($2::text[])`,
    [scope, [...hashes]],
  );

  return {
    total: values.length,
    rows: written,
    removed: removed.rowCount ?? 0,
    unmatched,
    swapped,
    superseded: input.length - rows.length,
    files: [...new Set(rows.map((r) => r.source_file ?? ''))].sort(),
  };
}
