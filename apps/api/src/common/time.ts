/**
 * Dates. Business dates (deliveries, pledges, emergencies) are plain
 * 'YYYY-MM-DD' strings in Afghanistan time (UTC+4:30, no daylight saving).
 * Instants are ISO 8601 UTC strings.
 */
const KABUL = 'Asia/Kabul';

/** Today's date in Kabul, 'YYYY-MM-DD'. */
export function kabulToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: KABUL, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Start of today in Kabul as a UTC instant. */
export function kabulDayStart(now: Date = new Date()): Date {
  return new Date(`${kabulToday(now)}T00:00:00+04:30`);
}

/** Whole days from `a` to `b` (both 'YYYY-MM-DD'). */
export function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** pg returns timestamptz as Date; json_agg returns strings. Both become ISO UTC. */
export function iso(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const isoOrThrow = (v: Date | string): string => iso(v) ?? new Date(0).toISOString();

/** A real calendar date (rejects 2025-02-30). */
export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2024-09-30' → '30 Sep 2024' (for messages; clients format dates themselves). */
export function formatDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTH_NAMES[m - 1] ?? ''} ${y}`;
}
