// Asks the API to re-read its sources when one is past its check time. The API's own timer or
// scheduler is the main trigger; this is the fallback for hosts whose scheduler runs only once a
// day, so that a visit is enough to bring the earthquake catalogue up to date.
import 'server-only';
import { after } from 'next/server';
import { API_URL, CRON_SECRET } from './config';
import type { SourcesResponse } from './api/types';

/** At most one request from this server instance in this time; the API also lets only one run at a time. */
const MIN_GAP_MS = 5 * 60_000;
/** A full refresh may take a few minutes; the API stops itself before this. */
const WAIT_MS = 280_000;

let lastAskedAt = 0;

/** True when this instance should ask now. Exported for the unit test. */
export function shouldAsk(sources: Pick<SourcesResponse, 'due' | 'refresh'> | null, secret: string, nowMs: number, lastMs: number): boolean {
  if (!sources || !secret) return false;
  // "timer": the API refreshes itself. "off": refreshing is switched off on purpose.
  if (sources.refresh !== 'cron' || !sources.due) return false;
  return nowMs - lastMs >= MIN_GAP_MS;
}

/** Call while rendering a public page. The request is sent after the response, never before it. */
export function askForRefreshIfDue(sources: SourcesResponse | null): void {
  const now = Date.now();
  if (!shouldAsk(sources, CRON_SECRET, now, lastAskedAt)) return;
  lastAskedAt = now;
  after(async () => {
    try {
      await fetch(`${API_URL}/internal/refresh`, {
        headers: { authorization: `Bearer ${CRON_SECRET}`, accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(WAIT_MS),
      });
    } catch {
      // The API was unreachable or slow. The next visit after the gap, or the scheduler, asks again.
    }
  });
}
