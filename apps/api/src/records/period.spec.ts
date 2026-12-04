import { ApiError } from '../common/problem';
import { chooseBucket, daysInRange, periodRange } from './period';

describe('periodRange', () => {
  it('is open at both ends when nothing is asked', () => {
    expect(periodRange({})).toEqual({ from: null, to: null });
  });

  it('turns a year, a month or a day into an inclusive range', () => {
    expect(periodRange({ year: 2026 })).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(periodRange({ month: '2026-03' })).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(periodRange({ month: '2024-02' })).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(periodRange({ date: '2026-03-30' })).toEqual({ from: '2026-03-30', to: '2026-03-30' });
  });

  it('keeps a range open on the side that is not given', () => {
    expect(periodRange({ from: '2025-08-31' })).toEqual({ from: '2025-08-31', to: null });
    expect(periodRange({ to: '2025-08-31' })).toEqual({ from: null, to: '2025-08-31' });
  });

  it('lets the keys narrow each other', () => {
    expect(periodRange({ year: 2026, from: '2026-03-26', to: '2026-04-03' })).toEqual({ from: '2026-03-26', to: '2026-04-03' });
    expect(periodRange({ year: 2026, month: '2026-03', date: '2026-03-30' })).toEqual({ from: '2026-03-30', to: '2026-03-30' });
  });

  it('gives an empty range when the keys contradict each other', () => {
    const r = periodRange({ year: 2026, month: '2025-03' });
    expect(r.from! > r.to!).toBe(true);
  });

  it('rejects a day that is not on the calendar', () => {
    expect(() => periodRange({ date: '2026-02-30' })).toThrow(ApiError);
    expect(() => periodRange({ from: '2026-04-31' })).toThrow(ApiError);
  });
});

describe('chooseBucket', () => {
  const bounds = { from: '2012-01-03', to: '2026-08-03' };

  it('groups by day for up to two months, by month for up to three years, then by year', () => {
    expect(chooseBucket({ from: '2026-03-01', to: '2026-03-31' }, bounds)).toBe('day');
    expect(chooseBucket({ from: '2026-01-01', to: '2026-12-31' }, bounds)).toBe('month');
    expect(chooseBucket({ from: '2023-01-01', to: '2025-12-31' }, bounds)).toBe('month');
    expect(chooseBucket({ from: '2020-01-01', to: '2025-12-31' }, bounds)).toBe('year');
  });

  it('uses the first and last recorded day when the range is open', () => {
    expect(chooseBucket({ from: null, to: null }, bounds)).toBe('year');
    expect(chooseBucket({ from: '2026-07-01', to: null }, bounds)).toBe('day');
  });

  it('honours the bucket asked for, except day by day over more than a year', () => {
    expect(chooseBucket({ from: '2026-01-01', to: '2026-12-31' }, bounds, 'day')).toBe('day');
    expect(chooseBucket({ from: '2020-01-01', to: '2025-12-31' }, bounds, 'day')).toBe('month');
    expect(chooseBucket({ from: '2026-03-01', to: '2026-03-31' }, bounds, 'year')).toBe('year');
  });

  it('falls back to years when there is nothing to measure', () => {
    expect(chooseBucket({ from: null, to: null }, { from: null, to: null })).toBe('year');
    expect(chooseBucket({ from: '2026-05-01', to: '2026-01-01' }, bounds)).toBe('year');
  });

  it('counts both ends of a range', () => {
    expect(daysInRange('2026-03-30', '2026-03-30')).toBe(1);
    expect(daysInRange('2026-03-01', '2026-03-31')).toBe(31);
  });
});
