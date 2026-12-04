import { env } from '../config/env';
import { addDays, kabulToday } from './time';

/**
 * The application clock (decision 10). Business dates ("today", day N, overdue,
 * due soon, pledge expiry, seasons) come from here. In demo mode the date is pinned
 * to DEMO_AS_OF so the demo emergency always reads as it did on that day; in
 * production it is today's date in Kabul.
 *
 * Instants that protect accounts (code and token expiry, sessions, rate limits) and
 * the time a record reached the server always use the real clock.
 */
export function appToday(now: Date = new Date()): string {
  return env().DEMO_AS_OF ?? kabulToday(now);
}

/** Start of the application's "today" in Kabul as a UTC instant. */
export function appDayStart(): Date {
  return new Date(`${appToday()}T00:00:00+04:30`);
}

export function isDemoClock(): boolean {
  return env().DEMO_AS_OF !== undefined;
}

/** Days after `expectedBy` an open pledge stays counted as promised (decision 10). */
export const PLEDGE_GRACE_DAYS = 14;

/**
 * Open pledges whose expected date is before this day are expired. A pledge without
 * an expected date never expires.
 */
export function pledgeExpiryCutoff(today: string = appToday()): string {
  return addDays(today, -PLEDGE_GRACE_DAYS);
}
