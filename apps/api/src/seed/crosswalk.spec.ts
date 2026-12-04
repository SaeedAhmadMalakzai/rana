import { buildCrosswalk, countsToNewDistricts, needsToNewDistricts, presenceToNewDistricts, splitInteger } from './crosswalk';

// A small slice of the real 2026 boundaries: Dawlat Abad (AF2109) split into itself and Chahi
// (whose new code AF2116 was Hayratan's old code); Kaldar kept AF2113; Gizab and Chinarto
// swapped codes; Khulm is AF2008 in Samangan.
const DISTRICTS = [
  { pcode: 'AF2109', pcodePre2026: 'AF2109', population: 150 },
  { pcode: 'AF2116', pcodePre2026: 'AF2109', population: 50 },
  { pcode: 'AF2113', pcodePre2026: 'AF2113', population: 56152 },
  { pcode: 'AF2506', pcodePre2026: 'AF2507', population: 10 },
  { pcode: 'AF2507', pcodePre2026: 'AF2506', population: 10 },
  { pcode: 'AF2008', pcodePre2026: 'AF2008', population: 90 },
  { pcode: 'AF0101', pcodePre2026: null, population: 5 },
];

describe('district crosswalk (pre-2026 codes to the 2026 districts)', () => {
  const cw = buildCrosswalk(DISTRICTS);

  it('goes by the old code, so swapped codes land on the right district', () => {
    expect(cw.get('AF2506')?.map((p) => p.pcode)).toEqual(['AF2507']);
    expect(cw.get('AF2507')?.map((p) => p.pcode)).toEqual(['AF2506']);
  });

  it('reads old Hayratan (AF2116) as Kaldar and the 3W Khulm code AF2110 as AF2008', () => {
    expect(cw.get('AF2116')?.map((p) => p.pcode)).toEqual(['AF2113']);
    expect(cw.get('AF2110')?.map((p) => p.pcode)).toEqual(['AF2008']);
  });

  it('lists every part of a split district with its population', () => {
    expect(cw.get('AF2109')).toEqual([
      { pcode: 'AF2109', weight: 150 },
      { pcode: 'AF2116', weight: 50 },
    ]);
    expect(cw.get('AF9999')).toBeUndefined();
  });

  it('never lets an alias hide a real old code', () => {
    const own = buildCrosswalk([...DISTRICTS, { pcode: 'AF2120', pcodePre2026: 'AF2110', population: 1 }]);
    expect(own.get('AF2110')?.map((p) => p.pcode)).toEqual(['AF2120']);
  });
});

describe('splitInteger', () => {
  it('keeps the total exactly', () => {
    expect(splitInteger(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(splitInteger(1001, [150, 50])).toEqual([751, 250]);
    expect(splitInteger(7, [0, 0])).toEqual([4, 3]);
    expect(splitInteger(0, [3, 4])).toEqual([0, 0]);
    expect(splitInteger(5, [])).toEqual([]);
  });
});

describe('needs to the 2026 districts', () => {
  const cw = buildCrosswalk(DISTRICTS);
  const row = (code: string, pin: number | null, severity: number | null, health: number | null = null) => ({
    pcodePre2026: code,
    pin: { overall: pin, health },
    severity: { overall: severity, health: severity },
  });

  it('shares a split district by population and keeps its severity on each part', () => {
    const { rows } = needsToNewDistricts([row('AF2109', 1000, 4, 200)], cw);
    const overall = rows.filter((r) => r.sector === 'overall');
    expect(overall).toEqual([
      { pcode: 'AF2109', sector: 'overall', pin: 750, severity: 4, basis: 'split', sourcePcodes: ['AF2109'] },
      { pcode: 'AF2116', sector: 'overall', pin: 250, severity: 4, basis: 'split', sourcePcodes: ['AF2109'] },
    ]);
    expect(rows.filter((r) => r.sector === 'health').map((r) => r.pin)).toEqual([150, 50]);
  });

  it('adds up old districts that became one and takes the higher severity', () => {
    const { rows } = needsToNewDistricts([row('AF2113', 30000, 3), row('AF2116', 19000, 4)], cw);
    expect(rows.find((r) => r.sector === 'overall')).toEqual({
      pcode: 'AF2113', sector: 'overall', pin: 49000, severity: 4, basis: 'merged', sourcePcodes: ['AF2113', 'AF2116'],
    });
  });

  it('keeps a missing figure missing and reports codes it cannot place', () => {
    const { rows, unmapped } = needsToNewDistricts([row('AF2008', null, 3), row('AF9999', 10, 2)], cw);
    expect(rows.find((r) => r.sector === 'overall')).toMatchObject({ pcode: 'AF2008', pin: null, severity: 3, basis: 'same' });
    expect(unmapped).toEqual(['AF9999']);
  });

  it('adds nothing and loses nothing across the country', () => {
    const input = [row('AF2109', 1001, 3), row('AF2113', 7, 2), row('AF2116', 5, 3), row('AF2506', 11, 2), row('AF2507', 13, 4), row('AF2110', 17, 3)];
    const { rows } = needsToNewDistricts(input, cw);
    const total = rows.filter((r) => r.sector === 'overall').reduce((s, r) => s + (r.pin ?? 0), 0);
    expect(total).toBe(1001 + 7 + 5 + 11 + 13 + 17);
  });
});

describe('3W presence to the 2026 districts', () => {
  const cw = buildCrosswalk(DISTRICTS);
  const base = { orgId: 'o1', sector: 'Health', firstQuarter: '2024Q1', lastQuarter: '2025Q2', quarters: 6 };

  it('puts presence in a split district on every part and marks it shared', () => {
    const { rows } = presenceToNewDistricts([{ ...base, pcodePre2026: 'AF2109' }], cw);
    expect(rows.map((r) => [r.pcode, r.shared])).toEqual([
      ['AF2109', true],
      ['AF2116', true],
    ]);
  });

  it('combines two reported districts that are one district now', () => {
    const { rows } = presenceToNewDistricts(
      [
        { ...base, pcodePre2026: 'AF2113' },
        { ...base, pcodePre2026: 'AF2116', firstQuarter: '2023Q4', lastQuarter: '2026Q2', quarters: 3 },
      ],
      cw,
    );
    expect(rows).toEqual([
      { orgId: 'o1', pcode: 'AF2113', sector: 'Health', firstQuarter: '2023Q4', lastQuarter: '2026Q2', quarters: 6, sourcePcodes: ['AF2113', 'AF2116'], shared: false },
    ]);
  });

  it('refuses a malformed quarter and reports unknown codes', () => {
    expect(() => presenceToNewDistricts([{ ...base, pcodePre2026: 'AF2113', lastQuarter: '2025-06' }], cw)).toThrow(/bad quarter/);
    expect(presenceToNewDistricts([{ ...base, pcodePre2026: 'AF0000' }], cw).unmapped).toEqual(['AF0000']);
  });

  describe('counts of people (displacement)', () => {
    it('shares a split district by population and keeps the total exact', () => {
      const { rows, unmapped } = countsToNewDistricts([{ pcodePre2026: 'AF2109', counts: { 'idp_arrivals|2024': 1001, 'idp_returns|2024': null } }], cw);
      expect(unmapped).toEqual([]);
      expect(rows).toEqual([
        { pcode: 'AF2109', key: 'idp_arrivals|2024', value: 751, basis: 'split', sourcePcodes: ['AF2109'] },
        { pcode: 'AF2116', key: 'idp_arrivals|2024', value: 250, basis: 'split', sourcePcodes: ['AF2109'] },
      ]);
    });

    it('adds old districts that fell into one, and reports codes it cannot place', () => {
      const { rows, unmapped } = countsToNewDistricts(
        [
          { pcodePre2026: 'AF2113', counts: { 'out_migrants|total': 10 } },
          { pcodePre2026: 'AF2116', counts: { 'out_migrants|total': 7 } },
          { pcodePre2026: 'AF9999', counts: { 'out_migrants|total': 3 } },
        ],
        cw,
      );
      expect(rows).toEqual([{ pcode: 'AF2113', key: 'out_migrants|total', value: 17, basis: 'merged', sourcePcodes: ['AF2113', 'AF2116'] }]);
      expect(unmapped).toEqual(['AF9999']);
    });

    it('keeps a reported zero', () => {
      const { rows } = countsToNewDistricts([{ pcodePre2026: 'AF2008', counts: { 'idp_departures|total': 0 } }], cw);
      expect(rows).toEqual([{ pcode: 'AF2008', key: 'idp_departures|total', value: 0, basis: 'same', sourcePcodes: ['AF2008'] }]);
    });
  });
});
