import { describe, expect, it } from 'vitest';
import type { DisplacementRound } from '../api/types';
import { basisNote, comparePeriods, figureText, periodLabel, roundTable } from '../displacement';

describe('displacement tables', () => {
  it('orders periods by time, a span before its own year, total last', () => {
    expect(['total', '2022', '2019', '2012-2018', '2021'].sort(comparePeriods)).toEqual(['2012-2018', '2019', '2021', '2022', 'total']);
    expect(['2012', '2012-2018'].sort(comparePeriods)).toEqual(['2012-2018', '2012']);
    expect(periodLabel('2012-2018')).toBe('2012–2018');
    expect(periodLabel('total')).toBe('Total');
  });

  it('never prints a small figure, and marks a missing one', () => {
    expect(figureText({ people: null, suppressed: true })).toBe('under 5');
    expect(figureText({ people: null, suppressed: false })).toBe('—');
    expect(figureText(undefined)).toBe('—');
    expect(figureText({ people: 12345, suppressed: false })).toBe('12,345');
    expect(figureText({ people: 0, suppressed: false })).toBe('0');
  });

  it('builds one row per category present and one column per period', () => {
    const round: DisplacementRound = {
      dataset: 'iom-cva-r3',
      basis: 'same',
      sourcePcodes: ['AF0101'],
      figures: [
        { category: 'idp_arrivals', period: 'total', people: 30, suppressed: false },
        { category: 'idp_arrivals', period: '2025', people: 20, suppressed: false },
        { category: 'idp_arrivals', period: '2024', people: 10, suppressed: false },
        { category: 'returns_from_abroad', period: '2025', people: null, suppressed: true },
      ],
    };
    const t = roundTable(round);
    expect(t.periods).toEqual(['2024', '2025', 'total']);
    expect(t.rows.map((r) => r.category)).toEqual(['returns_from_abroad', 'idp_arrivals']);
    expect(t.rows[0]!.cells).toEqual([undefined, { category: 'returns_from_abroad', period: '2025', people: null, suppressed: true }, undefined]);
    expect(t.rows[1]!.cells.map((c) => c?.people)).toEqual([10, 20, 30]);
  });

  it('says how an IOM district became this one', () => {
    expect(basisNote({ basis: 'same', sourcePcodes: ['AF0101'] })).toBe("IOM's district AF0101.");
    expect(basisNote({ basis: 'split', sourcePcodes: ['AF2701'] })).toMatch(/share of IOM's district AF2701.*2027 population/);
    expect(basisNote({ basis: 'merged', sourcePcodes: ['AF2113', 'AF2116'] })).toMatch(/AF2113, AF2116 added up/);
  });
});
