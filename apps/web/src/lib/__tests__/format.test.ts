import { describe, expect, it } from 'vitest';
import {
  capitalise,
  dayNumber,
  daysUntil,
  dueLabel,
  fmt,
  fmtAgo,
  fmtCompact,
  fmtDate,
  fmtDateTime,
  fmtDelta,
  fmtFeedTime,
  fmtTime,
  fmtUsd,
  fmtUsdCents,
  greeting,
  joinWords,
  kabulToday,
  monogram,
  numberWord,
} from '../format';

describe('numbers', () => {
  it('groups thousands and rounds', () => {
    expect(fmt(8573)).toBe('8,573');
    expect(fmt(1234.6)).toBe('1,235');
  });
  it('shows a dash for missing values', () => {
    expect(fmt(null)).toBe('—');
    expect(fmt(undefined)).toBe('—');
    expect(fmt(Number.NaN)).toBe('—');
  });
  it('compacts millions only', () => {
    expect(fmtCompact(2_557_999)).toBe('2.56 m');
    expect(fmtCompact(2_000_000)).toBe('2 m');
    expect(fmtCompact(60_011)).toBe('60,011');
  });
  it('formats money from whole dollars and from integer cents', () => {
    expect(fmtUsd(1_090_000)).toBe('USD 1,090,000');
    expect(fmtUsdCents(1250)).toBe('USD 12.50');
    expect(fmtUsdCents(5)).toBe('USD 0.05');
    expect(fmtUsdCents(null)).toBe('—');
  });
  it('signs changes with a true minus', () => {
    expect(fmtDelta(229)).toBe('+229');
    expect(fmtDelta(-431)).toBe('−431');
    expect(fmtDelta(0)).toBe('0');
  });
  it('writes small numbers as words', () => {
    expect(numberWord(12)).toBe('Twelve');
    expect(numberWord(445)).toBe('445');
  });
});

describe('dates in Kabul time (UTC+4:30)', () => {
  it('formats date-only values without shifting the day', () => {
    expect(fmtDate('2025-08-31')).toBe('31 Aug 2025');
  });
  it('moves late-evening UTC timestamps to the next Kabul day', () => {
    // 20:00 UTC on 31 Aug is 00:30 on 1 Sep in Kabul
    expect(fmtDate('2025-08-31T20:00:00Z')).toBe('1 Sep 2025');
    expect(fmtTime('2025-08-31T20:00:00Z')).toBe('00:30');
    expect(fmtDateTime('2025-09-12T09:50:00Z')).toBe('12 Sep 2025, 14:20');
  });
  it('counts days since the start in Kabul calendar days', () => {
    expect(dayNumber('2025-08-31', '2025-09-12T09:50:00Z')).toBe(12);
    expect(dayNumber('2025-09-12', '2025-09-01T00:00:00Z')).toBe(0);
  });
  it('labels feed times by day', () => {
    const now = '2025-09-12T09:50:00Z';
    expect(fmtFeedTime('2025-09-12T05:00:00Z', now)).toBe('09:30');
    expect(fmtFeedTime('2025-09-11T05:00:00Z', now)).toBe('Yesterday');
    // A public delivery carries only its Kabul day (decision 7).
    expect(fmtFeedTime('2025-09-11T19:30:00Z', now, true)).toBe('Today');
    expect(fmtFeedTime('2025-09-10T19:30:00Z', now, true)).toBe('Yesterday');
    expect(fmtFeedTime('2025-09-08T05:00:00Z', now)).toBe('8 Sep');
  });
  it('says how long ago', () => {
    const now = '2025-09-12T09:50:00Z';
    expect(fmtAgo('2025-09-12T09:49:30Z', now)).toBe('just now');
    expect(fmtAgo('2025-09-12T09:20:00Z', now)).toBe('30 min ago');
    expect(fmtAgo('2025-09-12T04:50:00Z', now)).toBe('5 h ago');
    expect(fmtAgo('2025-09-10T04:50:00Z', now)).toBe('2 days ago');
  });
  it('greets by Kabul hour', () => {
    expect(greeting('2025-09-12T03:00:00Z')).toBe('Good morning');
    expect(greeting('2025-09-12T09:00:00Z')).toBe('Good afternoon');
    expect(greeting('2025-09-12T15:00:00Z')).toBe('Good evening');
  });
  it('gives the Kabul date for today', () => {
    expect(kabulToday('2025-09-11T20:00:00Z')).toBe('2025-09-12');
  });
});

describe('promise due labels', () => {
  const now = '2025-09-12T06:00:00Z';
  it('handles missing, past, today, tomorrow and later dates', () => {
    expect(dueLabel(null, now)).toEqual({ text: 'No date', soon: false, late: false });
    expect(dueLabel('2025-09-09', now)).toEqual({ text: 'Late by 3 days', soon: true, late: true });
    expect(dueLabel('2025-09-11', now)).toEqual({ text: 'Late by 1 day', soon: true, late: true });
    expect(dueLabel('2025-09-12', now)).toEqual({ text: 'Today', soon: true, late: false });
    expect(dueLabel('2025-09-13', now)).toEqual({ text: 'Tomorrow', soon: true, late: false });
    expect(dueLabel('2025-09-18', now)).toEqual({ text: '18 Sep', soon: false, late: false });
    expect(daysUntil('2025-09-18', now)).toBe(6);
  });
});

describe('text', () => {
  it('joins words in prose', () => {
    expect(joinWords([])).toBe('');
    expect(joinWords(['tents'])).toBe('tents');
    expect(joinWords(['tents', 'cash', 'food'])).toBe('tents, cash and food');
  });
  it('capitalises the first letter only', () => {
    expect(capitalise('tents and cash')).toBe('Tents and cash');
    expect(capitalise('')).toBe('');
  });
  it('builds monograms', () => {
    expect(monogram('Hindu Kush Relief Committee')).toBe('HK');
    expect(monogram('Shelter Cluster · East')).toBe('SC');
    expect(monogram('Unicef', 'UNICEF')).toBe('UN');
  });
});
