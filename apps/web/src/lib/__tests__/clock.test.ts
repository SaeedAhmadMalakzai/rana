import { describe, expect, it } from 'vitest';
import { clockNow } from '../clock';
import { kabulToday } from '../format';

const REAL = new Date('2026-11-20T09:00:00.000Z');

describe('clockNow (decision 10)', () => {
  it('uses the pinned demo day from meta.asOf', () => {
    const now = clockNow({ demoData: true, dataAsOf: '2026-11-19T19:24:58.426Z', asOf: '2025-09-12', demoClock: true }, REAL);
    expect(kabulToday(now)).toBe('2025-09-12');
    expect(now.slice(0, 10)).toBe('2025-09-12');
  });

  it('uses the real time when the API clock is not pinned, even with demo data', () => {
    expect(clockNow({ demoData: true, dataAsOf: '2025-09-12T08:00:00.000Z', asOf: '2026-11-20', demoClock: false }, REAL)).toBe(REAL.toISOString());
    expect(clockNow({ demoData: false, asOf: '2026-11-20', demoClock: false }, REAL)).toBe(REAL.toISOString());
  });

  it('falls back to the data as-of time from an API without asOf', () => {
    expect(clockNow({ demoData: true, dataAsOf: '2025-09-12T08:00:00.000Z' }, REAL)).toBe('2025-09-12T08:00:00.000Z');
    expect(clockNow({ demoData: false, dataAsOf: '2025-09-12T08:00:00.000Z' }, REAL)).toBe(REAL.toISOString());
  });

  it('uses the real time for a broken value or no meta', () => {
    expect(clockNow({ demoData: true, asOf: 'soon', demoClock: true }, REAL)).toBe(REAL.toISOString());
    expect(clockNow(null, REAL)).toBe(REAL.toISOString());
  });
});
