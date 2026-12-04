// How fresh each external source is, in words (GET /sources). Pure functions; unit tested.
import type { SourceStatus, SourcesResponse } from './api/types';
import { fmtDate, fmtDateTime } from './format';

export function sourceById(sources: SourcesResponse | null, id: string): SourceStatus | null {
  return sources?.sources.find((s) => s.id === id) ?? null;
}

/** "Loaded automatically, checked about every hour" and the like. */
export function modeText(s: Pick<SourceStatus, 'mode' | 'checkEveryMinutes'>): string {
  if (s.mode === 'fixed') return 'Does not change';
  const every = s.checkEveryMinutes ?? 0;
  // "About": a check runs when the scheduler next calls after the time is up, so the gap is a little over the figure.
  const pace = every >= 1440 ? 'once a day' : every >= 120 ? `about every ${Math.round(every / 60)} hours` : every >= 60 ? 'about every hour' : `about every ${every} minutes`;
  return s.mode === 'automatic' ? `Loaded automatically, checked ${pace}` : `Publisher's date checked ${pace}; a new edition is loaded by hand`;
}

/** When the publisher was last asked, and what came of it. Times are Kabul time. */
export function checkedText(s: Pick<SourceStatus, 'mode' | 'status' | 'lastCheckedAt'>): string {
  // A fixed product is never asked again; the date of our copy is in the "held" text.
  if (s.mode === 'fixed') return '—';
  if (!s.lastCheckedAt || s.status === 'never') return 'Not checked yet';
  if (s.status === 'error') return `Publisher not reached on ${fmtDateTime(s.lastCheckedAt)}; the stored copy is unchanged`;
  return fmtDateTime(s.lastCheckedAt);
}

/** What our copy holds: the newest record's date where records carry dates, else the date the copy was taken. */
export function heldText(s: Pick<SourceStatus, 'dataThrough' | 'loadedOn' | 'newerPublished'>): string {
  if (s.dataThrough) return `Records to ${fmtDate(s.dataThrough)}`;
  if (!s.loadedOn) return 'Not dated';
  return `Copy of ${fmtDate(s.loadedOn)}${s.newerPublished ? '; the publisher has a newer edition' : ''}`;
}

/** One sentence for a page that draws on a source: "OCHA Afghanistan, records to 3 Aug 2026, checked 29 Nov 2026, 12:25". */
export function sourceLine(s: SourceStatus | null, fallback: string): string {
  if (!s) return fallback;
  const bits = [s.publisher, heldText(s).replace(/^Records to/, 'records to').replace(/^Copy of/, 'copy of')];
  if (s.mode !== 'fixed' && s.lastCheckedAt && s.status === 'ok') bits.push(`checked ${fmtDateTime(s.lastCheckedAt)}`);
  if (s.status === 'error') bits.push('publisher not reached at the last check');
  return bits.join(', ');
}
