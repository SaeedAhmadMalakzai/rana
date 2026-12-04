// The application clock (decision 10). With demo data the API names the demo day in
// `GET /meta` as `asOf`; day N, overdue, due soon, expiry and "today" are all counted from it.
// With real data it is the real time. Wall-clock events (when a page loaded, when a draft was
// saved, invitation and session times) stay real.

export interface ClockMeta {
  demoData: boolean;
  dataAsOf?: string | null;
  /** The application's today in Kabul (YYYY-MM-DD); pinned to the demo date when `demoClock`. */
  asOf?: string | null;
  /** True when `asOf` is a pinned demo date rather than the real date. */
  demoClock?: boolean;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** Noon in Kabul (UTC+04:30), so a date-only demo day is that same day in Kabul and in UTC. */
const KABUL_NOON_UTC = 'T07:30:00.000Z';

function instant(value: string | null | undefined): string | null {
  if (!value) return null;
  const iso = DATE_ONLY.test(value) ? `${value}${KABUL_NOON_UTC}` : value;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * "Now" for relative logic, as an ISO timestamp.
 * - API with the clock (`asOf` present): the pinned demo day when `demoClock`, otherwise the real time.
 * - Older API (no `asOf`): the data's as-of time while showing demo data, otherwise the real time.
 * - No answer from `/meta`: the real time.
 */
export function clockNow(meta: ClockMeta | null, realNow: Date = new Date()): string {
  if (meta?.asOf !== undefined && meta.asOf !== null) {
    return (meta.demoClock && instant(meta.asOf)) || realNow.toISOString();
  }
  if (meta?.demoData) {
    const demo = instant(meta.dataAsOf);
    if (demo) return demo;
  }
  return realNow.toISOString();
}
