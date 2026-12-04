import { scaleToDistricts, type VillageGrid } from './village-estimates';

describe('village estimates: grid people scaled to the district population', () => {
  const villages: VillageGrid[] = [
    { osmId: 'n1', district: 'AF1501', gridPeople: 600.4 },
    { osmId: 'n2', district: 'AF1501', gridPeople: 300.2 },
    { osmId: 'n3', district: 'AF1501', gridPeople: 99.4 },
    { osmId: 'n4', district: 'AF1502', gridPeople: 10 },
  ];
  const populations = new Map<string, number | null>([
    ['AF1501', 12_345],
    ['AF1502', 7],
  ]);

  it('makes the villages of each district add up exactly to its population', () => {
    const out = scaleToDistricts(villages, populations);
    expect((out.get('n1') ?? 0) + (out.get('n2') ?? 0) + (out.get('n3') ?? 0)).toBe(12_345);
    expect(out.get('n4')).toBe(7);
  });

  it('keeps the shares of the grid', () => {
    const out = scaleToDistricts(villages, populations);
    // 600.4 of 1000 grid people → about 60% of 12,345.
    expect(Math.abs((out.get('n1') ?? 0) - 12_345 * 0.6004)).toBeLessThan(1);
    expect(Math.abs((out.get('n3') ?? 0) - 12_345 * 0.0994)).toBeLessThan(1);
    for (const v of out.values()) expect(Number.isInteger(v)).toBe(true);
  });

  it('gives null when the grid has nobody in the district or the district has no population figure', () => {
    const out = scaleToDistricts(
      [
        { osmId: 'a', district: 'AF0101', gridPeople: 0 },
        { osmId: 'b', district: 'AF0101', gridPeople: 0 },
        { osmId: 'c', district: 'AF0102', gridPeople: 50 },
        { osmId: 'd', district: 'AF0103', gridPeople: 50 },
      ],
      new Map<string, number | null>([
        ['AF0101', 1000],
        ['AF0102', null],
      ]),
    );
    expect(out.get('a')).toBeNull();
    expect(out.get('b')).toBeNull();
    expect(out.get('c')).toBeNull();
    expect(out.get('d')).toBeNull();
  });

  it('gives a village with no grid people 0 when its neighbours have some', () => {
    const out = scaleToDistricts(
      [
        { osmId: 'x', district: 'AF0201', gridPeople: 0 },
        { osmId: 'y', district: 'AF0201', gridPeople: 42 },
      ],
      new Map([['AF0201', 900]]),
    );
    expect(out.get('x')).toBe(0);
    expect(out.get('y')).toBe(900);
  });

  it('treats a negative grid value as none', () => {
    const out = scaleToDistricts(
      [
        { osmId: 'p', district: 'AF0301', gridPeople: -5 },
        { osmId: 'q', district: 'AF0301', gridPeople: 5 },
      ],
      new Map([['AF0301', 100]]),
    );
    expect(out.get('p')).toBe(0);
    expect(out.get('q')).toBe(100);
  });
});
