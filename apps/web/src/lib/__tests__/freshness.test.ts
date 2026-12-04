import { describe, expect, it, vi } from 'vitest';
import type { SourceStatus } from '../api/types';
import { checkedText, heldText, modeText, sourceById, sourceLine } from '../freshness';

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ after: () => undefined }));

const base: SourceStatus = {
  id: 'usgs-earthquakes',
  title: 'Earthquake catalogue',
  publisher: 'USGS',
  what: 'Earthquakes',
  licence: 'Public domain',
  url: 'https://earthquake.usgs.gov/',
  mode: 'automatic',
  publisherUpdates: 'Within minutes',
  checkEveryMinutes: 60,
  // 07:54 UTC is 12:24 in Kabul.
  lastCheckedAt: '2026-11-29T07:54:23.783Z',
  lastChangedAt: '2026-11-29T07:54:23.783Z',
  status: 'ok',
  publisherUpdatedAt: null,
  loadedOn: null,
  newerPublished: null,
  records: 10370,
  dataFrom: '1902-10-06',
  dataThrough: '2026-11-29',
};
const watched: SourceStatus = { ...base, id: 'hdx:cod-ps-afg', mode: 'watched', checkEveryMinutes: 1440, records: null, dataFrom: null, dataThrough: null, loadedOn: '2026-11-19', newerPublished: false };

describe('how fresh a source is, in words', () => {
  it('finds a source by its id', () => {
    const all = { asOf: '2026-11-29T08:00:00.000Z', refresh: 'timer' as const, due: false, sources: [base, watched] };
    expect(sourceById(all, 'hdx:cod-ps-afg')).toBe(watched);
    expect(sourceById(all, 'nope')).toBeNull();
    expect(sourceById(null, 'usgs-earthquakes')).toBeNull();
  });

  it('says how a source is kept up to date', () => {
    expect(modeText(base)).toBe('Loaded automatically, checked about every hour');
    expect(modeText({ mode: 'automatic', checkEveryMinutes: 1440 })).toBe('Loaded automatically, checked once a day');
    expect(modeText(watched)).toBe("Publisher's date checked once a day; a new edition is loaded by hand");
    expect(modeText({ mode: 'fixed', checkEveryMinutes: null })).toBe('Does not change');
  });

  it('writes the last check in Kabul time', () => {
    expect(checkedText(base)).toBe('29 Nov 2026, 12:24');
    expect(checkedText({ ...base, lastCheckedAt: null, status: 'never' })).toBe('Not checked yet');
    expect(checkedText({ mode: 'fixed', status: 'never', lastCheckedAt: null })).toBe('—');
  });

  it('never presents a failed check as a fresh one', () => {
    expect(checkedText({ ...base, status: 'error' })).toBe('Publisher not reached on 29 Nov 2026, 12:24; the stored copy is unchanged');
    expect(sourceLine({ ...base, status: 'error' }, 'USGS')).toBe('USGS, records to 29 Nov 2026, publisher not reached at the last check');
  });

  it('says what our copy holds', () => {
    expect(heldText(base)).toBe('Records to 29 Nov 2026');
    expect(heldText(watched)).toBe('Copy of 19 Nov 2026');
    expect(heldText({ ...watched, newerPublished: true })).toBe('Copy of 19 Nov 2026; the publisher has a newer edition');
    expect(heldText({ dataThrough: null, loadedOn: null, newerPublished: null })).toBe('Not dated');
  });

  it('gives one line for a page, or the fallback when the dates are not available', () => {
    expect(sourceLine(base, 'USGS earthquake catalogue')).toBe('USGS, records to 29 Nov 2026, checked 29 Nov 2026, 12:24');
    expect(sourceLine(null, 'USGS earthquake catalogue')).toBe('USGS earthquake catalogue');
  });
});

describe('asking the API for a refresh on a visit', () => {
  it('asks only when the API is scheduler-driven, something is due, a secret is set and the gap has passed', async () => {
    const { shouldAsk } = await import('../refresh-poke');
    const now = 10 * 60_000;
    expect(shouldAsk({ due: true, refresh: 'cron' }, 'secret', now, 0)).toBe(true);
    expect(shouldAsk({ due: false, refresh: 'cron' }, 'secret', now, 0)).toBe(false);
    expect(shouldAsk({ due: true, refresh: 'timer' }, 'secret', now, 0)).toBe(false);
    expect(shouldAsk({ due: true, refresh: 'off' }, 'secret', now, 0)).toBe(false);
    expect(shouldAsk({ due: true, refresh: 'cron' }, '', now, 0)).toBe(false);
    expect(shouldAsk(null, 'secret', now, 0)).toBe(false);
    expect(shouldAsk({ due: true, refresh: 'cron' }, 'secret', now, now - 60_000)).toBe(false);
  });
});
