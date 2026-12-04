/**
 * Rules for reading OCHA natural-disaster incident files (HDX). Pure functions,
 * shared by the reference seed and the automatic refresh, and mirrored in
 * scripts/build_processed.py. Source files are untrusted data.
 */
import { parse } from 'csv-parse/sync';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number): string => String(n).padStart(2, '0');

// ---------------------------------------------------------------------------
// File names: which year a file covers and up to which month
// ---------------------------------------------------------------------------

/** Last day covered by a yearly OCHA file, from names like "...-from-january-to-august-2026.csv" or "...-to-31-dec-2016.csv". */
export function fileEndDate(sourceFile: string): string | null {
  const m = /-to-(?:\d{1,2}-)?([a-z]+)-(\d{4})\./.exec(sourceFile.toLowerCase());
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]!.slice(0, 3));
  if (month < 0) return null;
  return new Date(Date.UTC(Number(m[2]), month + 1, 0)).toISOString().slice(0, 10);
}

/** The year a file reports on: the first 20xx in its name ("afg-naturaldisasters2012-ocha-iom-201406may01.xlsx" is 2012). */
export function fileYear(sourceFile: string): number | null {
  const m = /20\d\d/.exec(sourceFile);
  return m ? Number(m[0]) : null;
}

/**
 * OCHA republishes the running year as a longer file ("January to May", then
 * "January to August"). The longer file replaces the shorter one: it repeats
 * the earlier rows and revises some of them. Loading both counts every
 * incident twice, so only the file that reaches furthest into each year is
 * kept. Files whose name states no end month count as covering the whole year.
 */
export function pickSnapshotFiles(sourceFiles: Iterable<string>): Set<string> {
  const best = new Map<number, { name: string; end: string }>();
  const kept = new Set<string>();
  for (const name of new Set(sourceFiles)) {
    const year = fileYear(name);
    if (year === null) {
      kept.add(name);
      continue;
    }
    const end = fileEndDate(name) ?? `${year}-12-31`;
    const cur = best.get(year);
    if (!cur || end > cur.end || (end === cur.end && name > cur.name)) best.set(year, { name, end });
  }
  for (const b of best.values()) kept.add(b.name);
  return kept;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const SLASHED = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

type Order = 'dmy' | 'mdy';

function validIso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/**
 * Reads one file's date column, in file order.
 *
 * The files write dates as D/M/Y, M/D/Y, ISO, two-digit years and Excel serial
 * numbers, and one file can switch order part-way (the January to August 2026
 * file is M/D/Y for its first 290 rows and D/M/Y after). A date such as
 * 03/04/2026 can be read both ways, so it takes the order of the nearest row
 * whose order is certain (one part above 12); a tie goes to the row before.
 * A file with no certain row is read as D/M/Y.
 */
export function resolveIncidentDates(rawDates: readonly (string | null | undefined)[]): (string | null)[] {
  const cleaned = rawDates.map((v) => (v ?? '').trim().replace(/ 00:00:00$/, ''));
  const parts = cleaned.map((v) => {
    const m = SLASHED.exec(v);
    if (!m) return null;
    const y = Number(m[3]);
    return { a: Number(m[1]), b: Number(m[2]), y: y < 100 ? y + 2000 : y };
  });
  const certain: (Order | null)[] = parts.map((p) => (!p ? null : p.a > 12 ? 'dmy' : p.b > 12 ? 'mdy' : null));

  // Nearest certain row before and after each position.
  const before: (number | null)[] = [];
  let last: number | null = null;
  for (let i = 0; i < certain.length; i++) {
    if (certain[i]) last = i;
    before.push(last);
  }
  const after: (number | null)[] = new Array<number | null>(certain.length).fill(null);
  last = null;
  for (let i = certain.length - 1; i >= 0; i--) {
    if (certain[i]) last = i;
    after[i] = last;
  }

  return cleaned.map((v, i) => {
    if (/^\d{5}(\.0+)?$/.test(v)) return new Date(EXCEL_EPOCH_MS + Math.trunc(Number(v)) * DAY_MS).toISOString().slice(0, 10);
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (iso) return validIso(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    const p = parts[i];
    if (!p) return null;
    let order = certain[i];
    if (!order) {
      const b = before[i];
      const a = after[i];
      const pick = b === null || b === undefined ? a : a === null || a === undefined ? b : i - b <= a - i ? b : a;
      order = pick === null || pick === undefined ? 'dmy' : certain[pick]!;
    }
    return order === 'dmy' ? validIso(p.y, p.b, p.a) : validIso(p.y, p.a, p.b);
  });
}

/**
 * Second check on a resolved date: one that falls after `limit` (the file's
 * last covered day, or today) and can be read the other way is swapped when
 * that lands on or before `limit`.
 */
export function fixSwappedDate(date: string, raw: string | undefined, limit: string): string {
  if (date <= limit) return date;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec((raw ?? '').trim());
  if (!m) return date;
  const [a, b, y] = [Number(m[1]), Number(m[2]), m[3]!];
  if (a < 1 || b < 1 || a > 12 || b > 12) return date;
  const asMonthDay = `${y}-${pad(a)}-${pad(b)}`;
  const asDayMonth = `${y}-${pad(b)}-${pad(a)}`;
  const other = date === asMonthDay ? asDayMonth : date === asDayMonth ? asMonthDay : null;
  return other && other <= limit ? other : date;
}

// ---------------------------------------------------------------------------
// Hazard type
// ---------------------------------------------------------------------------

const HAZARD_MAP: [RegExp, string][] = [
  [/earthquake/, 'earthquake'],
  [/flash|flood/, 'flood'],
  [/avalanche/, 'avalanche'],
  [/landslide|mudflow|mud/, 'landslide'],
  [/snow|cold|winter|frost/, 'extreme_cold'],
  [/storm|wind|hail|rain|lightning/, 'storm'],
  [/drought/, 'drought'],
  [/fire/, 'fire'],
  [/heat/, 'extreme_heat'],
  [/pest|locust/, 'pest'],
];

/** The publisher's free-text incident type as one of our hazard codes ("Flash Flood" is flood). */
export function hazardCode(raw: string | null | undefined): string {
  const text = (raw ?? '').toLowerCase();
  for (const [pattern, code] of HAZARD_MAP) if (pattern.test(text)) return code;
  return 'other';
}

// ---------------------------------------------------------------------------
// CSV files as published on HDX
// ---------------------------------------------------------------------------

/** Publisher column names (several spellings across years) mapped to ours. */
const COLUMNS: Record<string, string> = {
  region: 'region',
  prov_code: 'province_code_raw',
  prov_name: 'province_name',
  prov_na_eng: 'province_name',
  dist_code: 'district_code_raw',
  dist_name: 'district_name',
  dist_na_eng: 'district_name',
  inc_date: 'incident_date_raw',
  inc_type: 'hazard_type_raw',
  persons_killed: 'killed',
  dead: 'killed',
  persons_injured: 'injured',
  injured: 'injured',
  families_affected: 'families_affected',
  aff_fam: 'families_affected',
  individuals_affected: 'individuals_affected',
  aff_ind: 'individuals_affected',
  houses_damaged: 'houses_damaged',
  house_damage: 'houses_damaged',
  houses_destroyed: 'houses_destroyed',
  house_destroy: 'houses_destroyed',
};

const COUNT_COLUMNS = ['killed', 'injured', 'families_affected', 'individuals_affected', 'houses_damaged', 'houses_destroyed'] as const;
const HEADER_SEARCH_ROWS = 15;
const MAX_ROWS = 20_000;

/** One incident row in the shape of data/processed/disaster_incidents_2012_to_now.csv. */
export type IncidentSourceRow = Record<string, string>;

const normCol = (c: string): string => c.trim().toLowerCase().replace(/\s+/g, '_');

/** Whole number from "30,300", "12.0" or "-"; empty when the cell holds no number. */
function countText(v: string | undefined): string {
  const text = (v ?? '').trim().replace(/,/g, '');
  if (!text || text === '-' || text === '–') return '';
  const n = Number(text);
  return Number.isFinite(n) ? String(Math.round(n)) : '';
}

function pcode(v: string | undefined, digits: number): string {
  const n = Number((v ?? '').trim());
  return Number.isFinite(n) && (v ?? '').trim() !== '' ? `AF${String(Math.round(n)).padStart(digits, '0')}` : '';
}

/**
 * Parses one published CSV into incident rows. Returns [] when the file has no
 * INC_TYPE header in its first rows. Rows that repeat an earlier row exactly
 * are dropped, as the publisher's sheets carry copy-paste repeats.
 */
export function parseIncidentCsv(text: string, sourceFile: string): IncidentSourceRow[] {
  const table = parse(text, { columns: false, bom: true, skip_empty_lines: true, relax_column_count: true, trim: false, to: MAX_ROWS }) as string[][];
  const headerAt = table.slice(0, HEADER_SEARCH_ROWS).findIndex((r) => r.map(normCol).includes('inc_type'));
  if (headerAt < 0) return [];
  const header = table[headerAt]!.map(normCol);
  const index = new Map<string, number>();
  header.forEach((h, i) => {
    const ours = COLUMNS[h];
    if (ours && !index.has(ours)) index.set(ours, i);
  });
  const cell = (r: string[], col: string): string => {
    const i = index.get(col);
    return i === undefined ? '' : (r[i] ?? '');
  };

  const body = table.slice(headerAt + 1).filter((r) => {
    const type = cell(r, 'hazard_type_raw').trim();
    return type !== '' && !type.startsWith('#');
  });
  const dates = resolveIncidentDates(body.map((r) => cell(r, 'incident_date_raw')));

  const seen = new Set<string>();
  const out: IncidentSourceRow[] = [];
  body.forEach((r, i) => {
    const row: IncidentSourceRow = {
      region: cell(r, 'region'),
      province_code_raw: cell(r, 'province_code_raw'),
      province_name: cell(r, 'province_name'),
      district_code_raw: cell(r, 'district_code_raw'),
      district_name: cell(r, 'district_name'),
      incident_date_raw: cell(r, 'incident_date_raw'),
      hazard_type_raw: cell(r, 'hazard_type_raw'),
    };
    for (const c of COUNT_COLUMNS) row[c] = countText(cell(r, c));
    const key = JSON.stringify(Object.values(row));
    if (seen.has(key)) return;
    seen.add(key);
    row.source_file = sourceFile;
    row.incident_date = dates[i] ?? '';
    row.hazard = hazardCode(row.hazard_type_raw);
    row.province_pcode = pcode(row.province_code_raw, 2);
    row.district_pcode_pre_2026 = pcode(row.district_code_raw, 4);
    out.push(row);
  });
  return out;
}
