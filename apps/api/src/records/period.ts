/** Turning the date keys of a query (year, month, date, from, to) into one inclusive range. */
import { isRealDate } from '../common/time';
import { invalidField } from '../common/problem';

export interface PeriodQuery {
  year?: number;
  month?: string;
  date?: string;
  from?: string;
  to?: string;
}

export interface DateRange {
  /** First day, inclusive, or null for "from the start". */
  from: string | null;
  /** Last day, inclusive, or null for "to the end". */
  to: string | null;
}

export type Bucket = 'year' | 'month' | 'day';

const DAY_MS = 86_400_000;
/** By day up to about two months; by month up to three years; then by year. */
const DAY_BUCKET_MAX_DAYS = 62;
const MONTH_BUCKET_MAX_DAYS = 3 * 366;
/** A day-by-day answer is never longer than a year. */
const DAY_BUCKET_HARD_MAX_DAYS = 366;

const lastDayOfMonth = (year: number, month: number): string => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
const later = (a: string | null, b: string): string => (a === null || b > a ? b : a);
const earlier = (a: string | null, b: string): string => (a === null || b < a ? b : a);

/**
 * The range every given key allows. The keys narrow each other, so
 * year=2026 with month=2025-03 is an empty range (from after to) and matches nothing.
 * Throws a validation problem for a day that is not on the calendar (2026-02-30).
 */
export function periodRange(q: PeriodQuery): DateRange {
  let from: string | null = null;
  let to: string | null = null;
  for (const key of ['date', 'from', 'to'] as const) {
    const v = q[key];
    if (v !== undefined && !isRealDate(v)) throw invalidField(key, 'This is not a real date. Use YYYY-MM-DD.');
  }
  if (q.year !== undefined) {
    from = later(from, `${q.year}-01-01`);
    to = earlier(to, `${q.year}-12-31`);
  }
  if (q.month !== undefined) {
    const [y, m] = q.month.split('-').map(Number) as [number, number];
    from = later(from, `${q.month}-01`);
    to = earlier(to, lastDayOfMonth(y, m));
  }
  if (q.date !== undefined) {
    from = later(from, q.date);
    to = earlier(to, q.date);
  }
  if (q.from !== undefined) from = later(from, q.from);
  if (q.to !== undefined) to = earlier(to, q.to);
  return { from, to };
}

export function daysInRange(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/**
 * How to group counts over `range`. `asked` is honoured unless it would give
 * more than a year of days. `bounds` is the first and last day that actually
 * hold records, used when the range is open at one end.
 */
export function chooseBucket(range: DateRange, bounds: DateRange, asked?: Bucket): Bucket {
  const from = range.from ?? bounds.from;
  const to = range.to ?? bounds.to;
  const days = from && to && from <= to ? daysInRange(from, to) : 0;
  if (asked) return asked === 'day' && days > DAY_BUCKET_HARD_MAX_DAYS ? 'month' : asked;
  if (!days) return 'year';
  return days <= DAY_BUCKET_MAX_DAYS ? 'day' : days <= MONTH_BUCKET_MAX_DAYS ? 'month' : 'year';
}
