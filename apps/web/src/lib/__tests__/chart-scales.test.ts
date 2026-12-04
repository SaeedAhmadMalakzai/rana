import { describe, expect, it } from 'vitest';
import {
  cumulativeByDay,
  fundingBySector,
  incidentYears,
  linePoints,
  nearestIndex,
  sharePct,
  shortNumber,
  stepPath,
  topWithRest,
  valueFormat,
} from '../charts';

const flow = (date: string, amountUsd: number, sectors: string[] = [], boundary?: string) => ({ date, amountUsd, sectors, donor: 'D', boundary });

describe('chart figures', () => {
  it('formats counts, dollars and shares, and writes a dash for no figure', () => {
    expect(valueFormat('int')(12345)).toBe('12,345');
    expect(valueFormat('usd')(1_500_000)).toMatch(/1,500,000/);
    expect(valueFormat('pct')(63.4)).toBe('63%');
    expect(valueFormat('pct')(null)).toBe('—');
    expect(valueFormat('pct')(Number.NaN)).toBe('—');
  });

  it('shortens dollar and percentage axis labels', () => {
    expect(shortNumber(2_500_000_000, 'usd')).toBe('$2.5bn');
    expect(shortNumber(41_300_000, 'usd')).toBe('$41.3m');
    expect(shortNumber(900, 'usd')).toBe('$900');
    expect(shortNumber(25, 'pct')).toBe('25%');
  });

  it('never returns NaN for a share of nothing', () => {
    expect(sharePct(0, 0)).toBe(0);
    expect(sharePct(5, 0)).toBe(0);
    expect(sharePct(1, 3)).toBe(33);
    expect(sharePct(Number.NaN, 10)).toBe(0);
  });
});

describe('line chart scale', () => {
  const points = [
    { date: '2025-09-01', value: 100 },
    { date: '2025-09-11', value: 300 },
    { date: '2025-09-21', value: 400 },
  ];

  it('places points by date across and by value up', () => {
    expect(linePoints(points, 400)).toEqual([
      { x: 0, y: 25 },
      { x: 50, y: 75 },
      { x: 100, y: 100 },
    ]);
    expect(linePoints([{ date: '2025-09-01', value: 5 }], 10)).toEqual([{ x: 50, y: 50 }]);
    expect(linePoints([], 10)).toEqual([]);
  });

  it('draws steps: the total holds until the next point', () => {
    expect(stepPath([{ x: 0, y: 25 }, { x: 50, y: 75 }])).toBe('M0 75H50V25');
    expect(stepPath([])).toBe('');
  });

  it('finds the point nearest the pointer', () => {
    const pts = linePoints(points, 400);
    expect(nearestIndex(pts, 0)).toBe(0);
    expect(nearestIndex(pts, 30)).toBe(1);
    expect(nearestIndex(pts, 99)).toBe(2);
  });
});

describe('funding series', () => {
  const flows = [
    flow('2025-09-02T00:00:00Z', 500, ['Shelter']),
    flow('2025-09-01', 1000, ['Health']),
    flow('2025-09-02', 250, []),
    flow('2025-09-03', 400, ['Health', 'WASH']),
    flow('2025-09-04', 9999, ['Health'], 'internal'),
    flow('2025-09-05', 0, ['Health']),
  ];

  it('adds up incoming money by day, oldest first, leaving out internal flows and zero amounts', () => {
    expect(cumulativeByDay(flows)).toEqual([
      { date: '2025-09-01', value: 1000, added: 1000, grants: 1 },
      { date: '2025-09-02', value: 1750, added: 750, grants: 2 },
      { date: '2025-09-03', value: 2150, added: 400, grants: 1 },
    ]);
    expect(cumulativeByDay([])).toEqual([]);
  });

  it('puts each grant under one sector, so the rows add up to the total', () => {
    const rows = fundingBySector(flows);
    expect(rows).toEqual([
      { sector: 'Health', amountUsd: 1000, grants: 1 },
      { sector: 'Shelter', amountUsd: 500, grants: 1 },
      { sector: 'Several sectors', amountUsd: 400, grants: 1 },
      { sector: 'Sector not given', amountUsd: 250, grants: 1 },
    ]);
    expect(rows.reduce((a, r) => a + r.amountUsd, 0)).toBe(cumulativeByDay(flows).at(-1)!.value);
  });

  it('keeps the largest rows and adds up the rest in one row', () => {
    const rows = [5, 4, 3, 2, 1].map((n) => ({ name: `r${n}`, n }));
    const rest = (sum: number, count: number) => ({ name: `${count} others`, n: sum });
    expect(topWithRest(rows, 2, (r) => r.n, rest)).toEqual([rows[0], rows[1], { name: '3 others', n: 6 }]);
    // One row left over is shown as itself, not as "1 other".
    expect(topWithRest(rows, 4, (r) => r.n, rest)).toEqual(rows);
  });
});

describe('incidents per year', () => {
  it('fills every year from the first to the last, in three groups', () => {
    expect(
      incidentYears([
        { year: 2020, hazard: 'flood', count: 3 },
        { year: 2022, hazard: 'earthquake', count: 1 },
        { year: 2022, hazard: 'avalanche', count: 2 },
        { year: 2022, hazard: 'flood', count: 1 },
      ]),
    ).toEqual([
      { year: 2020, flood: 3, earthquake: 0, other: 0 },
      { year: 2021, flood: 0, earthquake: 0, other: 0 },
      { year: 2022, flood: 1, earthquake: 1, other: 2 },
    ]);
    expect(incidentYears([])).toEqual([]);
  });
});
