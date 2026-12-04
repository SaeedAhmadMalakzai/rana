import { describe, expect, it } from 'vitest';
import {
  bucketLabel,
  bucketPeriod,
  coveredSpan,
  fillBuckets,
  isIsoDate,
  parentPeriod,
  parsePeriod,
  periodBounds,
  periodParams,
  periodTitle,
  stepPeriod,
} from '../period';

const counts = (key: string, incidents: number) => ({ key, incidents, killed: 0, injured: 0, families: 0, people: 0, homesDestroyed: 0, homesDamaged: 0 });

describe('reading the period from a page address', () => {
  it('shows the whole record when nothing is asked', () => {
    expect(parsePeriod({})).toEqual({ period: { kind: 'all' }, invalid: false });
  });

  it('reads a year, a month and one day', () => {
    expect(parsePeriod({ year: '2026' }).period).toEqual({ kind: 'year', year: 2026 });
    expect(parsePeriod({ month: '2026-03' }).period).toEqual({ kind: 'month', month: '2026-03' });
    expect(parsePeriod({ date: '2025-08-31' }).period).toEqual({ kind: 'day', date: '2025-08-31' });
  });

  it('moves the month to the chosen year when the two menus are sent together', () => {
    expect(parsePeriod({ year: '2025', month: '2026-03' }).period).toEqual({ kind: 'month', month: '2025-03' });
  });

  it('clears the month when "All years" is chosen, and keeps the year when "All months" is', () => {
    expect(parsePeriod({ year: '', month: '2026-03' }).period).toEqual({ kind: 'all' });
    expect(parsePeriod({ year: '2026', month: '' }).period).toEqual({ kind: 'year', year: 2026 });
  });

  it('lets one day win over a range, and a range over a month or year', () => {
    expect(parsePeriod({ date: '2026-03-31', from: '2026-01-01', to: '2026-02-01', year: '2020' }).period).toEqual({ kind: 'day', date: '2026-03-31' });
    expect(parsePeriod({ from: '2026-01-01', to: '2026-02-01', month: '2020-05' }).period).toEqual({ kind: 'range', from: '2026-01-01', to: '2026-02-01' });
  });

  it('reads a range typed backwards the way it was meant, and one end alone as that day', () => {
    expect(parsePeriod({ from: '2026-02-01', to: '2026-01-01' }).period).toEqual({ kind: 'range', from: '2026-01-01', to: '2026-02-01' });
    expect(parsePeriod({ from: '2026-02-01' }).period).toEqual({ kind: 'day', date: '2026-02-01' });
    expect(parsePeriod({ from: '2026-02-01', to: '2026-02-01' }).period).toEqual({ kind: 'day', date: '2026-02-01' });
  });

  it('says so when a value cannot be read, and falls back to the whole record', () => {
    expect(parsePeriod({ date: '31/08/2025' })).toEqual({ period: { kind: 'all' }, invalid: true });
    expect(parsePeriod({ date: '2025-02-30' }).invalid).toBe(true);
    expect(parsePeriod({ year: 'abcd' }).invalid).toBe(true);
    expect(parsePeriod({ year: '1800' }).invalid).toBe(true);
    expect(parsePeriod({ from: '2026-01-01', to: 'soon' }).invalid).toBe(true);
    expect(parsePeriod({ year: '2026', month: '2026-13' })).toEqual({ period: { kind: 'year', year: 2026 }, invalid: true });
  });

  it('accepts only real calendar dates', () => {
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2025-02-29')).toBe(false);
    expect(isIsoDate('2025-13-01')).toBe(false);
    expect(isIsoDate('1899-12-31')).toBe(false);
    expect(isIsoDate(undefined)).toBe(false);
  });
});

describe('a period as dates, words and links', () => {
  it('gives the first and last day', () => {
    expect(periodBounds({ kind: 'all' })).toBeNull();
    expect(periodBounds({ kind: 'year', year: 2026 })).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(periodBounds({ kind: 'month', month: '2024-02' })).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(periodBounds({ kind: 'day', date: '2026-03-31' })).toEqual({ from: '2026-03-31', to: '2026-03-31' });
  });

  it('writes the period in words', () => {
    expect(periodTitle({ kind: 'year', year: 2026 })).toBe('2026');
    expect(periodTitle({ kind: 'month', month: '2026-03' })).toBe('March 2026');
    expect(periodTitle({ kind: 'day', date: '2025-08-31' })).toBe('Sunday 31 August 2025');
    expect(periodTitle({ kind: 'range', from: '2025-08-25', to: '2025-09-10' })).toBe('25 August 2025 to 10 September 2025');
  });

  it('builds the query pairs the API takes', () => {
    expect(periodParams({ kind: 'all' })).toEqual([]);
    expect(periodParams({ kind: 'year', year: 2026 })).toEqual([['year', '2026']]);
    expect(periodParams({ kind: 'range', from: '2026-01-01', to: '2026-01-31' })).toEqual([
      ['from', '2026-01-01'],
      ['to', '2026-01-31'],
    ]);
  });

  it('steps to the year, month or day before and after, across year ends', () => {
    expect(stepPeriod({ kind: 'year', year: 2026 }, -1)).toEqual({ kind: 'year', year: 2025 });
    expect(stepPeriod({ kind: 'month', month: '2026-01' }, -1)).toEqual({ kind: 'month', month: '2025-12' });
    expect(stepPeriod({ kind: 'month', month: '2025-12' }, 1)).toEqual({ kind: 'month', month: '2026-01' });
    expect(stepPeriod({ kind: 'day', date: '2024-02-28' }, 1)).toEqual({ kind: 'day', date: '2024-02-29' });
    expect(stepPeriod({ kind: 'day', date: '2026-01-01' }, -1)).toEqual({ kind: 'day', date: '2025-12-31' });
    expect(stepPeriod({ kind: 'all' }, 1)).toBeNull();
    expect(stepPeriod({ kind: 'range', from: '2026-01-01', to: '2026-01-31' }, 1)).toBeNull();
  });

  it('goes one level up from a day to its month, its year and the whole record', () => {
    expect(parentPeriod({ kind: 'day', date: '2026-03-31' })).toEqual({ kind: 'month', month: '2026-03' });
    expect(parentPeriod({ kind: 'month', month: '2026-03' })).toEqual({ kind: 'year', year: 2026 });
    expect(parentPeriod({ kind: 'year', year: 2026 })).toEqual({ kind: 'all' });
    expect(parentPeriod({ kind: 'all' })).toBeNull();
    // A month before the API's year filter has no year page above it.
    expect(parentPeriod({ kind: 'month', month: '1956-06' })).toEqual({ kind: 'all' });
  });

  it('reads a count key as the period it stands for, with its labels', () => {
    expect(bucketPeriod('2026')).toEqual({ kind: 'year', year: 2026 });
    expect(bucketPeriod('2026-03')).toEqual({ kind: 'month', month: '2026-03' });
    expect(bucketPeriod('2026-03-31')).toEqual({ kind: 'day', date: '2026-03-31' });
    expect(bucketLabel('2026')).toEqual({ short: "'26", long: '2026' });
    expect(bucketLabel('2026-03')).toEqual({ short: 'Mar', long: 'March 2026' });
    expect(bucketLabel('2026-03-31')).toEqual({ short: '31', long: '31 Mar 2026' });
  });
});

describe('counts per year, month or day', () => {
  it('adds the quiet months the API leaves out', () => {
    const filled = fillBuckets([counts('2026-01', 48), counts('2026-03', 267)], 'month', '2026-01-01', '2026-04-15');
    expect(filled.map((b) => [b.key, b.incidents])).toEqual([
      ['2026-01', 48],
      ['2026-02', 0],
      ['2026-03', 267],
      ['2026-04', 0],
    ]);
  });

  it('fills days across a month end and years across the record', () => {
    expect(fillBuckets([counts('2026-03-01', 2)], 'day', '2026-02-27', '2026-03-02').map((b) => b.key)).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(fillBuckets([counts('2014', 5)], 'year', '2012-01-03', '2015-08-03').map((b) => b.key)).toEqual(['2012', '2013', '2014', '2015']);
  });

  it('returns the counts untouched when the dates make no span', () => {
    const given = [counts('2026-01', 1)];
    expect(fillBuckets(given, 'month', '2026-05-01', '2026-01-01')).toEqual(given);
    expect(fillBuckets(given, 'month', 'x', '2026-01-01')).toEqual(given);
  });

  it('keeps a chart inside what the record covers', () => {
    const coverage = { from: '2012-01-03', to: '2026-08-03' };
    expect(coveredSpan(null, coverage)).toEqual({ from: '2012-01-03', to: '2026-08-03' });
    expect(coveredSpan({ from: '2026-01-01', to: '2026-12-31' }, coverage)).toEqual({ from: '2026-01-01', to: '2026-08-03' });
    expect(coveredSpan({ from: '2026-11-01', to: '2026-11-30' }, coverage)).toBeNull();
    expect(coveredSpan({ from: '2000-01-01', to: '2000-12-31' }, coverage)).toBeNull();
    expect(coveredSpan(null, { from: null, to: null })).toBeNull();
  });
});
