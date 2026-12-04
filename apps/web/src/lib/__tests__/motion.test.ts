import { describe, expect, it } from 'vitest';
import { LOAD_COUNT_WINDOW_MS, countFrame, countsOnScreen, easeOut } from '../motion';

describe('counting figures', () => {
  it('eases out and stays within 0 and 1', () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
    expect(easeOut(2)).toBe(1);
    expect(easeOut(-1)).toBe(0);
  });

  it('ends on the exact final text in each format', () => {
    expect(countFrame(12345, 1, 'int')).toBe('12,345');
    expect(countFrame(2_557_999, 1, 'compact')).toBe('2.56 m');
    expect(countFrame(7.4, 1, 'pct1')).toBe('7.4%');
    expect(countFrame(12345, 0, 'int')).toBe('0');
    expect(countFrame(7.4, 0, 'pct1')).toBe('0.0%');
    expect(countFrame(63, 1, 'pct')).toBe('63%');
    expect(countFrame(63, 0, 'pct')).toBe('0%');
  });

  it('counts a figure already on screen only soon after load or after a link inside the site', () => {
    expect(countsOnScreen(300, false)).toBe(true);
    expect(countsOnScreen(LOAD_COUNT_WINDOW_MS, false)).toBe(true);
    expect(countsOnScreen(LOAD_COUNT_WINDOW_MS + 1, false)).toBe(false);
    expect(countsOnScreen(60_000, true)).toBe(true);
  });
});
