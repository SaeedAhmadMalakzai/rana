// Choosing records by year, month, day or a range of days (the "By date" page, 29 Nov 2026).
// Pure functions; unit tested. Dates are plain calendar dates (YYYY-MM-DD), never instants.
import type { DateBucket, IncidentCounts } from './api/types';

export type Period =
  | { kind: 'all' }
  | { kind: 'year'; year: number }
  | { kind: 'month'; month: string }
  | { kind: 'day'; date: string }
  | { kind: 'range'; from: string; to: string };

export interface PeriodSearch {
  year?: string;
  month?: string;
  date?: string;
  from?: string;
  to?: string;
}

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = MONTHS_LONG.map((m) => m.slice(0, 3));
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MS = 86_400_000;

/** Dates and months the pages accept (the earthquake catalogue starts in 1902). */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2100;
/** The API's `year` filter starts here (apps/api contract `period.year`); an earlier year is asked for as a range. */
const MIN_YEAR_FILTER = 1990;

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** A real calendar date written YYYY-MM-DD, inside the accepted years. */
export function isIsoDate(value: string | undefined): value is string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < MIN_YEAR || y > MAX_YEAR) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function isMonth(value: string | undefined): value is string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value ?? '');
  return !!m && Number(m[1]) >= MIN_YEAR && Number(m[1]) <= MAX_YEAR;
}

function yearOf(value: string | undefined): number | null {
  if (!/^\d{4}$/.test(value ?? '')) return null;
  const y = Number(value);
  return y >= MIN_YEAR_FILTER && y <= MAX_YEAR ? y : null;
}

/**
 * The period a page address asks for. One day wins over a range, a range over a month, a month over
 * a year. The year and month menus are sent together, so a month from another year moves to the
 * chosen year ("2025" with "2026-03" is March 2025) and "all years" clears the month.
 * `invalid` is true when a value was given that could not be read; the page then says so.
 */
export function parsePeriod(sp: PeriodSearch): { period: Period; invalid: boolean } {
  const given = (v: string | undefined): v is string => typeof v === 'string' && v !== '';
  if (given(sp.date)) return isIsoDate(sp.date) ? { period: { kind: 'day', date: sp.date }, invalid: false } : { period: { kind: 'all' }, invalid: true };
  if (given(sp.from) || given(sp.to)) {
    const from = given(sp.from) ? sp.from : sp.to;
    const to = given(sp.to) ? sp.to : sp.from;
    if (!isIsoDate(from) || !isIsoDate(to)) return { period: { kind: 'all' }, invalid: true };
    // A range typed backwards is read the way it was meant.
    const [a, b] = from <= to ? [from, to] : [to, from];
    return { period: a === b ? { kind: 'day', date: a } : { kind: 'range', from: a, to: b }, invalid: false };
  }
  const year = yearOf(sp.year);
  if (given(sp.year) && year === null) return { period: { kind: 'all' }, invalid: true };
  if (given(sp.month)) {
    if (!isMonth(sp.month)) return { period: year === null ? { kind: 'all' } : { kind: 'year', year }, invalid: true };
    // `year=` sent empty is the "All years" choice of the year menu.
    if (sp.year === '') return { period: { kind: 'all' }, invalid: false };
    return { period: { kind: 'month', month: year === null ? sp.month : `${year}-${sp.month.slice(5)}` }, invalid: false };
  }
  return { period: year === null ? { kind: 'all' } : { kind: 'year', year }, invalid: false };
}

/** The period as query-string pairs, for the API and for links. */
export function periodParams(p: Period): [string, string][] {
  switch (p.kind) {
    case 'year':
      return [['year', String(p.year)]];
    case 'month':
      return [['month', p.month]];
    case 'day':
      return [['date', p.date]];
    case 'range':
      return [
        ['from', p.from],
        ['to', p.to],
      ];
    default:
      return [];
  }
}

function parts(iso: string): Date {
  return new Date(`${iso.length === 7 ? `${iso}-01` : iso}T00:00:00Z`);
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);

/** First and last day of a period; null for the whole record. */
export function periodBounds(p: Period): { from: string; to: string } | null {
  switch (p.kind) {
    case 'year':
      return { from: `${p.year}-01-01`, to: `${p.year}-12-31` };
    case 'month': {
      const d = parts(p.month);
      return { from: `${p.month}-01`, to: iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))) };
    }
    case 'day':
      return { from: p.date, to: p.date };
    case 'range':
      return { from: p.from, to: p.to };
    default:
      return null;
  }
}

/** "12 September 2025" */
export function longDate(isoDate: string): string {
  const d = parts(isoDate);
  return `${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The period in words: "2026", "March 2026", "Wednesday 25 March 2026", "1 March 2026 to 15 March 2026". */
export function periodTitle(p: Period): string {
  switch (p.kind) {
    case 'year':
      return String(p.year);
    case 'month': {
      const d = parts(p.month);
      return `${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    }
    case 'day':
      return `${WEEKDAYS[parts(p.date).getUTCDay()]} ${longDate(p.date)}`;
    case 'range':
      return `${longDate(p.from)} to ${longDate(p.to)}`;
    default:
      return 'All years';
  }
}

/** The year, month or day before (-1) or after (+1); null where stepping has no meaning. */
export function stepPeriod(p: Period, by: -1 | 1): Period | null {
  switch (p.kind) {
    case 'year': {
      const year = p.year + by;
      return year < MIN_YEAR_FILTER || year > MAX_YEAR ? null : { kind: 'year', year };
    }
    case 'month': {
      const d = parts(p.month);
      const n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + by, 1));
      const y = n.getUTCFullYear();
      return y < MIN_YEAR || y > MAX_YEAR ? null : { kind: 'month', month: `${y}-${pad2(n.getUTCMonth() + 1)}` };
    }
    case 'day': {
      const date = iso(new Date(parts(p.date).getTime() + by * DAY_MS));
      return isIsoDate(date) ? { kind: 'day', date } : null;
    }
    default:
      return null;
  }
}

/** One level up: a day's month, a month's year, a year's whole record. */
export function parentPeriod(p: Period): Period | null {
  switch (p.kind) {
    case 'day':
      return { kind: 'month', month: p.date.slice(0, 7) };
    case 'month': {
      const year = Number(p.month.slice(0, 4));
      // A year before the API's year filter has no page of its own.
      return year >= MIN_YEAR_FILTER ? { kind: 'year', year } : { kind: 'all' };
    }
    case 'year':
    case 'range':
      return { kind: 'all' };
    default:
      return null;
  }
}

/** The period a count belongs to, from its key: "2026", "2026-03" or "2026-03-25". */
export function bucketPeriod(key: string): Period {
  if (key.length === 4) return { kind: 'year', year: Number(key) };
  if (key.length === 7) return { kind: 'month', month: key };
  return { kind: 'day', date: key };
}

/** Labels for one count: under a chart column, and written out in a table or a tip. */
export function bucketLabel(key: string): { short: string; long: string } {
  if (key.length === 4) return { short: `'${key.slice(2)}`, long: key };
  const d = parts(key);
  if (key.length === 7) return { short: MONTHS_SHORT[d.getUTCMonth()]!, long: `${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
  return { short: String(d.getUTCDate()), long: `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
}

const EMPTY: IncidentCounts = { incidents: 0, killed: 0, injured: 0, families: 0, people: 0, homesDestroyed: 0, homesDamaged: 0 };
/** More columns than this are not drawn; the API never sends more (62 days, 36 months). */
const MAX_BUCKETS = 400;

function keyOf(d: Date, bucket: DateBucket): string {
  const y = d.getUTCFullYear();
  if (bucket === 'year') return String(y);
  if (bucket === 'month') return `${y}-${pad2(d.getUTCMonth() + 1)}`;
  return iso(d);
}

/**
 * Every year, month or day from `from` to `to`, with zero where nothing was recorded. The API sends
 * only the periods that have incidents; a chart needs the quiet ones too. `from` and `to` must lie
 * inside what the record covers, so a month the publisher has not reported yet is never drawn as zero.
 */
export function fillBuckets<T extends IncidentCounts & { key: string }>(
  buckets: readonly T[],
  bucket: DateBucket,
  from: string,
  to: string,
): (IncidentCounts & { key: string })[] {
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) return [...buckets];
  const have = new Map(buckets.map((b) => [b.key, b]));
  const out: (IncidentCounts & { key: string })[] = [];
  const end = keyOf(parts(to), bucket);
  let d = parts(from);
  if (bucket !== 'day') d = new Date(Date.UTC(d.getUTCFullYear(), bucket === 'year' ? 0 : d.getUTCMonth(), 1));
  for (let i = 0; i < MAX_BUCKETS; i++) {
    const key = keyOf(d, bucket);
    out.push(have.get(key) ?? { key, ...EMPTY });
    if (key >= end) break;
    d =
      bucket === 'year'
        ? new Date(Date.UTC(d.getUTCFullYear() + 1, 0, 1))
        : bucket === 'month'
          ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
          : new Date(d.getTime() + DAY_MS);
  }
  return out;
}

/** The part of a period the record covers: null when they do not meet. */
export function coveredSpan(
  bounds: { from: string; to: string } | null,
  coverage: { from: string | null; to: string | null },
): { from: string; to: string } | null {
  if (!coverage.from || !coverage.to) return null;
  const from = bounds && bounds.from > coverage.from ? bounds.from : coverage.from;
  const to = bounds && bounds.to < coverage.to ? bounds.to : coverage.to;
  return from <= to ? { from, to } : null;
}

export const MONTH_NAMES: readonly string[] = MONTHS_LONG;
