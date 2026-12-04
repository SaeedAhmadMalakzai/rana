import { describe, expect, it } from 'vitest';
import type { Cell, IncidentSummary, IncidentsStats } from '../api/types';
import {
  aidSentence,
  byNewest,
  classBreaks,
  classOf,
  hazardTotals,
  homesReported,
  legendLabels,
  monthsAnswer,
  ordinal,
  provinceValues,
  shareWords,
  sunriseDelay,
  topNeed,
  topProvinces,
  yearNote,
  yearRows,
  yearsSentence,
} from '../home';

const counts = (incidents: number, killed: number, homesDestroyed: number, homesDamaged = 0) => ({
  incidents,
  killed,
  injured: 0,
  families: 0,
  people: 0,
  homesDestroyed,
  homesDamaged,
});

const summary: IncidentSummary = {
  years: [
    { year: 2014, flood: 300, earthquake: 10, avalanche: 5, landslide: 4, other: 20, killed: 400 },
    { year: 2015, flood: 400, earthquake: 60, avalanche: 30, landslide: 9, other: 20, killed: 474 },
    { year: 2016, flood: 20, earthquake: 1, avalanche: 0, landslide: 0, other: 2, killed: 3 },
  ],
  incidents: 881,
  killed: 877,
  from: '2014-01-03',
  to: '2016-08-03',
};

const stats = {
  buckets: [
    { key: '2014', ...counts(339, 400, 1200, 3000) },
    // 2015: many records and not one home destroyed or damaged, the source column was empty
    { key: '2015', ...counts(519, 474, 0, 0) },
    // 2016: few records with no homes is a real zero
    { key: '2016', ...counts(23, 3, 0, 0) },
  ],
} as unknown as IncidentsStats;

describe('yearly rows', () => {
  it('adds avalanche and landslide into "other" and reads an empty homes column as not reported', () => {
    const rows = yearRows(summary, stats);
    expect(rows[0]).toEqual({ year: 2014, flood: 300, earthquake: 10, other: 29, killed: 400, homes: 1200 });
    expect(rows[1]?.homes).toBeNull();
    expect(rows[2]?.homes).toBe(0);
  });

  it('only calls homes unreported when a busy period has none destroyed and none damaged', () => {
    expect(homesReported(counts(519, 1, 0, 0))).toBe(false);
    expect(homesReported(counts(519, 1, 0, 4))).toBe(true);
    expect(homesReported(counts(49, 1, 0, 0))).toBe(true);
  });

  it('totals each hazard group', () => {
    expect(hazardTotals(yearRows(summary, stats))).toEqual({ flood: 720, earthquake: 71, other: 90 });
  });
});

describe('sentences', () => {
  it('says a share the way people say it, else as a percentage', () => {
    expect(shareWords(5224, 6948)).toBe('three of every four');
    expect(shareWords(50, 100)).toBe('half of all');
    expect(shareWords(62, 100)).toBe('62% of');
    expect(shareWords(1, 0)).toBe('0% of');
  });

  it('says earthquakes killed more only when the numbers show it', () => {
    const s = {
      totals: { ...counts(6948, 7501, 0), districts: 0, provinces: 0 },
      byHazard: [
        { hazard: 'flood', ...counts(5224, 2600, 0) },
        { hazard: 'earthquake', ...counts(855, 3996, 0) },
      ],
    } as unknown as IncidentsStats;
    expect(yearsSentence(s, 2012)).toBe(
      'Floods are three of every four recorded disasters. Earthquakes are rarer, yet they killed more people: 3,996 of the 7,501 deaths since 2012.',
    );
    const floodsWorst = { ...s, byHazard: [{ hazard: 'flood', ...counts(5224, 5000, 0) }, { hazard: 'earthquake', ...counts(855, 1000, 0) }] } as unknown as IncidentsStats;
    expect(yearsSentence(floodsWorst, 2012)).toContain('Floods also killed the most people: 5,000 of the 7,501 deaths since 2012.');
  });

  it('names the year’s emergencies, an empty homes column and a partial year', () => {
    const emergencies = [
      { title: 'Balkh and Samangan earthquake', startedOn: '2025-11-03' },
      { title: 'Kunar–Nangarhar earthquake', startedOn: '2025-08-31' },
    ];
    expect(yearNote({ year: 2025, flood: 1, earthquake: 1, other: 0, killed: 1, homes: 5 }, emergencies, '2026-08-03')).toBe(
      'Includes the Kunar–Nangarhar earthquake (31 Aug) and the Balkh and Samangan earthquake (3 Nov).',
    );
    expect(yearNote({ year: 2015, flood: 1, earthquake: 1, other: 0, killed: 1, homes: null }, emergencies, '2026-08-03')).toBe(
      'The source left the homes column empty for 2015, the year of the M7.5 Hindu Kush earthquake (26 Oct).',
    );
    expect(yearNote({ year: 2026, flood: 1, earthquake: 0, other: 0, killed: 1, homes: 5 }, [], '2026-08-03')).toBe('Records to 3 Aug 2026.');
    expect(yearNote({ year: 2013, flood: 1, earthquake: 0, other: 0, killed: 1, homes: 5 }, [], '2026-08-03')).toBe('');
  });

  it('finds the busiest season and month across all years', () => {
    const a = monthsAnswer(
      [
        { key: '2024-04', incidents: 246 },
        { key: '2024-05', incidents: 120 },
        { key: '2023-03', incidents: 90 },
        { key: '2023-08', incidents: 40 },
        { key: '2023-12', incidents: 4 },
      ],
      2012,
    );
    expect(a.totals[3]).toBe(246);
    expect(a.peak).toBe(3);
    expect(a.sentence).toBe('Spring. March to May hold 91% of the disasters recorded since 2012, and April alone has 246.');
    expect(monthsAnswer([], 2012).sentence).toBe('');
  });

  it('ranks provinces and districts', () => {
    const p = topProvinces(
      [
        { pcode: 'AF06', name: 'Nangarhar', ...counts(922, 0, 0) },
        { pcode: 'AF15', name: 'Kunar', ...counts(1059, 0, 0) },
        { pcode: null, name: null, ...counts(5000, 0, 0) },
        { pcode: 'AF30', name: 'Herat', ...counts(666, 0, 0) },
      ],
      2012,
    );
    expect(p.rows.map((r) => r.name)).toEqual(['Kunar', 'Nangarhar', 'Herat']);
    expect(p.sentence).toBe('Kunar has recorded the most disasters since 2012, 1,059, then Nangarhar with 922 and Herat with 666.');
    const n = topNeed(
      [
        { pcode: 'AF3001', name: 'Herat', provinceName: 'Herat', needs: { year: 2026, peopleInNeed: 619377, severity: 3 } },
        { pcode: 'AF0101', name: 'Kabul', provinceName: 'Kabul', needs: { year: 2026, peopleInNeed: 1045018, severity: 3 } },
        { pcode: 'AF0102', name: 'Paghman', provinceName: 'Kabul', needs: null },
      ],
      2026,
    );
    expect(n.sentence).toBe('Kabul district, with 1,045,018 people in need, then Herat district with 619,377. Humanitarian Needs Overview 2026.');
  });

  it('says no aid is recorded until an organisation records some', () => {
    const none: Pick<Cell, 'delivered' | 'promised'>[] = [{ delivered: 0, promised: 0 }];
    const some: Pick<Cell, 'delivered' | 'promised'>[] = [{ delivered: 3, promised: 0 }];
    expect(aidSentence([{ totals: none as Cell[] }]).sentence).toMatch(/^None yet\./);
    expect(aidSentence([{ totals: none as Cell[] }, { totals: some as Cell[] }])).toMatchObject({ recorded: 1 });
  });
});

describe('map values and scale', () => {
  it('adds people in need up by province and keeps provinces without records', () => {
    const v = provinceValues(
      [{ pcode: 'AF15', name: 'Kunar', ...counts(1059, 2000, 7000) }],
      [
        { provincePcode: 'AF15', provinceName: 'Kunar', needs: { year: 2026, peopleInNeed: 100, severity: 3 } },
        { provincePcode: 'AF15', provinceName: 'Kunar', needs: { year: 2026, peopleInNeed: 50, severity: 3 } },
        { provincePcode: 'AF01', provinceName: 'Kabul', needs: null },
      ],
    );
    expect(v).toEqual([
      { pcode: 'AF01', name: 'Kabul', incidents: 0, killed: 0, homes: 0, peopleInNeed: null },
      { pcode: 'AF15', name: 'Kunar', incidents: 1059, killed: 2000, homes: 7000, peopleInNeed: 150 },
    ]);
  });

  it('cuts five steps at rounded quintiles and labels them', () => {
    const b = classBreaks([12, 48, 95, 130, 260, 410, 655, 920, 1059, 0]);
    expect(b).toEqual([48, 130, 410, 920]);
    expect(classOf(0, b)).toBe(-1);
    expect(classOf(null, b)).toBe(-1);
    expect(classOf(47, b)).toBe(0);
    expect(classOf(2000, b)).toBe(4);
    expect(legendLabels([48, 130, 12_000, 1_045_018])).toEqual(['under 48', '48–130', '130–12k', '12k–1M', '1M or more']);
  });

  it('orders emergencies newest first and writes ordinals', () => {
    expect(byNewest([{ startedOn: '2024-05-09' }, { startedOn: '2026-03-26' }])[0]?.startedOn).toBe('2026-03-26');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 34].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '34th']);
  });
});

describe('map sunrise', () => {
  it('lights the east first and the west last, spread over the given time', () => {
    expect(sunriseDelay(600, 0, 600, 500)).toBe(0);
    expect(sunriseDelay(0, 0, 600, 500)).toBe(500);
    expect(sunriseDelay(300, 0, 600, 500)).toBe(250);
  });

  it('keeps a position outside the map inside the spread, and lights a flat map at once', () => {
    expect(sunriseDelay(-50, 0, 600, 500)).toBe(500);
    expect(sunriseDelay(900, 0, 600, 500)).toBe(0);
    expect(sunriseDelay(42, 42, 42, 500)).toBe(0);
  });
});
