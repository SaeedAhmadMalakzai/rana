import { describe, expect, it } from 'vitest';
import type { ContextDistrict } from '../api/types';
import {
  classBreaks,
  classLabel,
  classify,
  findPlaces,
  gapValues,
  mapDistricts,
  mapQuery,
  measureDefs,
  niceRound,
  packDistricts,
  parseMapState,
  rampIndex,
  rankDistricts,
  unpackDistricts,
  valueText,
  type MapDistrict,
  type MeasureId,
} from '../choropleth';
import { DISPLACEMENT_RAMP, GAP_RAMP, RISK_RAMP } from '../palette';

const defs = measureDefs({ needsYear: 2026, displacementFirst: 2021, displacementLatest: 2025 });
const def = (id: MeasureId) => defs.find((d) => d.id === id)!;
const fig = (people: number | null, suppressed = false) => ({ people, suppressed });

function ctx(pcode: string, name: string, over: Partial<ContextDistrict> = {}): ContextDistrict {
  return {
    pcode,
    name,
    provincePcode: pcode.slice(0, 4),
    provinceName: pcode.startsWith('AF01') ? 'Kabul' : 'Kunar',
    population: 10_000,
    needs: { year: 2026, peopleInNeed: 4_000, severity: 3 },
    risk: { floodChildren: { ...fig(120), sharePct: 4.2 }, ruralAccessPct: 30, hospitalHourPct: 0, floodedKm2: 0, shakingMmi: 7.3, basis: 'same' },
    displacement: {
      basis: 'same',
      idpArrivals: { latest: fig(3), total: fig(400) },
      idpReturns: { latest: fig(0), total: fig(50) },
      returnsFromAbroad: { latest: fig(null, true), total: fig(900) },
    },
    ...over,
  };
}

const d = (pcode: string, v: MapDistrict['v'], extra: Partial<MapDistrict> = {}): MapDistrict => ({
  pcode,
  name: pcode,
  province: 'P',
  provincePcode: pcode.slice(0, 4),
  v,
  ...extra,
});

describe('measures', () => {
  it('names the years in the labels and gives each family its own colour scale', () => {
    expect(def('need').label).toBe('People in need 2026');
    expect(def('returnsLatest').label).toBe('Came back from abroad, 2025');
    expect(def('returnsTotal').label).toBe('Came back from abroad, 2021–2025');
    expect(def('floodChildren').ramp).toBe(RISK_RAMP);
    expect(def('arrivalsLatest').ramp).toBe(DISPLACEMENT_RAMP);
    expect(def('gap').ramp).toBe(GAP_RAMP);
  });
});

describe('mapDistricts', () => {
  it('keeps only the measures asked for and never sends a figure of 1 to 4 people', () => {
    const [m] = mapDistricts([ctx('AF0101', 'Kabul')], ['need', 'needShare', 'floodChildren', 'returnsLatest', 'returnsTotal']);
    expect(m!.v).toEqual({ need: 4_000, needShare: 40, floodChildren: 120, returnsLatest: null, returnsTotal: 900 });
    expect(m!.u5).toEqual(['returnsLatest']);
    expect(m!.v.shaking).toBeUndefined();
  });

  it('gives null for districts without figures', () => {
    const [m] = mapDistricts([ctx('AF0101', 'Kabul', { needs: null, risk: null, displacement: null })], ['need', 'shaking', 'arrivalsLatest']);
    expect(m!.v).toEqual({ need: null, shaking: null, arrivalsLatest: null });
  });
});

describe('packing for the browser', () => {
  it('sends one value per measure in order and gets the same districts back', () => {
    const measures: MeasureId[] = ['need', 'needShare', 'returnsLatest', 'shaking'];
    const src = mapDistricts([ctx('AF0101', 'Kabul'), ctx('AF1301', 'Asadabad', { risk: null, population: null })], measures);
    const packed = packDistricts(src, measures);
    expect(packed[0]).toEqual(['AF0101', 'Kabul', 'AF01', 10_000, [4_000, 40, null, 7.3], [2]]);
    expect(packed[1]).toEqual(['AF1301', 'Asadabad', 'AF13', null, [4_000, null, null, null], [2]]);
    const back = unpackDistricts(packed, measures, { AF01: 'Kabul', AF13: 'Kunar' }, { AF1301: { slug: 's', title: 'T' } });
    expect(back[0]).toEqual({ ...src[0], province: 'Kabul' });
    expect(back[1]).toMatchObject({ province: 'Kunar', gapIn: { slug: 's', title: 'T' }, u5: ['returnsLatest'] });
  });

  it('keeps two decimals at most', () => {
    const [row] = packDistricts([d('AF0101', { needShare: 43.23456 })], ['needShare']);
    expect(row![4]).toEqual([43.23]);
    expect(row).toHaveLength(5);
  });
});

describe('gapValues', () => {
  const cell = (itemCode: string, need: number, delivered: number, promised: number) => ({ itemCode, need, delivered, promised, missing: need - delivered - promised });

  it('takes the larger gap where two emergencies share a district, and skips districts without need', () => {
    const out = gapValues([
      { slug: 'a', title: 'A', rows: [{ districtPcode: 'AF1301', cells: [cell('tent', 100, 90, 0)] }, { districtPcode: 'AF1302', cells: [cell('tent', 0, 0, 0)] }] },
      { slug: 'b', title: 'B', rows: [{ districtPcode: 'AF1301', cells: [cell('tent', 100, 20, 30), cell('food', 10, 10, 0)] }] },
    ] as never);
    expect(out).toEqual({ AF1301: { pct: 25, slug: 'b', title: 'B' } });
    // 10 % missing stays in the covered class, as on the emergency maps.
    const covered = gapValues([{ slug: 'a', title: 'A', rows: [{ districtPcode: 'AF1301', cells: [cell('tent', 100, 90, 0)] }] }] as never);
    expect(covered.AF1301!.pct).toBe(10);
    expect(classify(def('gap'), [d('AF1301', { gap: covered.AF1301!.pct })]).fills.AF1301).toBe(GAP_RAMP[0]);
  });
});

describe('classes', () => {
  it('rounds limits to two significant digits', () => {
    expect(niceRound(2981)).toBe(3000);
    expect(niceRound(405)).toBe(410);
    expect(niceRound(75)).toBe(75);
    expect(niceRound(0.163)).toBeCloseTo(0.16);
    expect(niceRound(0)).toBe(0);
  });

  it('takes quantiles of the values above zero, without repeated limits', () => {
    expect(classBreaks({ breaks: 'quantile' }, [0, 0, null, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100])).toEqual([20, 40, 60, 80]);
    expect(classBreaks({ breaks: 'quantile' }, [5, 5, 5, 5, 100])).toEqual([]);
    expect(classBreaks({ breaks: 'quantile' }, [1, 5, 5, 5, 100])).toEqual([5]);
    expect(classBreaks({ breaks: 'quantile' }, [0, null])).toEqual([]);
    expect(classBreaks({ breaks: [6, 7, 8, 9] }, [1])).toEqual([6, 7, 8, 9]);
  });

  it('spreads fewer classes over the whole ramp and turns it round when low is worse', () => {
    expect([0, 1, 2, 3, 4].map((c) => rampIndex(c, 5))).toEqual([0, 1, 2, 3, 4]);
    expect([0, 1].map((c) => rampIndex(c, 2))).toEqual([0, 4]);
    expect([0, 1, 2, 3, 4].map((c) => rampIndex(c, 5, true))).toEqual([4, 3, 2, 1, 0]);
  });

  it('colours districts with a value and leaves the others out; a suppressed figure counts in the lowest class', () => {
    const ds = [d('AF0101', { shaking: 5.5 }), d('AF0102', { shaking: 8.2 }), d('AF0103', { shaking: null }), d('AF0104', { shaking: 9.4 })];
    const c = classify(def('shaking'), ds);
    expect(c.fills).toEqual({ AF0101: RISK_RAMP[0], AF0102: RISK_RAMP[3], AF0104: RISK_RAMP[4] });
    expect(c.legend.map((l) => l.label)).toEqual(['under 6', '6–7', '7–8', '8–9', '9 or more']);
    const more = [100, 200, 300, 400, 500].map((n, i) => d(`AF020${i}`, { returnsLatest: n }));
    const u = classify(def('returnsLatest'), [d('AF0101', { returnsLatest: null }, { u5: ['returnsLatest'] }), ...more]);
    expect(u.breaks).toEqual([100, 200, 300, 400]);
    expect(u.fills.AF0101).toBe(DISPLACEMENT_RAMP[0]);
    expect(u.fills.AF0204).toBe(DISPLACEMENT_RAMP[4]);
  });

  it('puts the lowest road access in the darkest colour; the legend still runs from light to dark', () => {
    const c = classify(def('roadAccess'), [d('AF0101', { roadAccess: 2 }), d('AF0102', { roadAccess: 95 })]);
    expect(c.fills).toEqual({ AF0101: RISK_RAMP[4], AF0102: RISK_RAMP[0] });
    expect(c.legend[0]).toEqual({ colour: RISK_RAMP[0], label: '75% or more' });
    expect(c.legend[4]).toEqual({ colour: RISK_RAMP[4], label: 'under 10%' });
  });

  it('classes the gap like the emergency maps: a share on a limit stays in the lower class', () => {
    const c = classify(def('gap'), [d('AF0101', { gap: 10 }), d('AF0102', { gap: 10.5 }), d('AF0103', { gap: 80 })]);
    expect(c.fills).toEqual({ AF0101: GAP_RAMP[0], AF0102: GAP_RAMP[1], AF0103: GAP_RAMP[4] });
    expect(c.legend[0]!.label).toBe('10% or less (covered)');
  });

  it('labels ranges in the measure unit', () => {
    expect(classLabel({ unit: 'people' }, [75, 410, 950, 3000], 0)).toBe('under 75');
    expect(classLabel({ unit: 'people' }, [75, 410, 950, 3000], 2)).toBe('410–950');
    expect(classLabel({ unit: 'people' }, [75, 410, 950, 3000], 4)).toBe('3,000 or more');
    expect(classLabel({ unit: 'pct' }, [1, 5, 10, 25], 1)).toBe('1–5%');
    expect(classLabel({ unit: 'km2' }, [0.16, 0.72], 1)).toBe('0.16–0.72 km²');
  });
});

describe('values and ranking', () => {
  it('words a value for the tooltip', () => {
    expect(valueText(def('need'), d('AF0101', { need: 12345 }))).toBe('12,345');
    expect(valueText(def('returnsLatest'), d('AF0101', { returnsLatest: null }, { u5: ['returnsLatest'] }))).toBe('under 5');
    expect(valueText(def('floodShare'), d('AF0101', { floodShare: 4.25 }))).toBe('4.3%');
    expect(valueText(def('floodShare'), d('AF0101', { floodShare: 3 }))).toBe('3.0%');
    expect(valueText(def('gap'), d('AF0101', { gap: 42.6 }))).toBe('43%');
    expect(valueText(def('floodedArea'), d('AF0101', { floodedArea: 0 }))).toBe('none seen');
    expect(valueText(def('shaking'), d('AF0101', { shaking: 7 }))).toBe('MMI 7.0');
    expect(valueText(def('gap'), d('AF0101', { gap: null }))).toBe('no active emergency');
    expect(valueText(def('need'), d('AF0101', {}))).toBe('no figure');
  });

  it('ranks the worst first, lowest first when low is worse, no value last', () => {
    const ds = [d('AF0101', { roadAccess: 50 }), d('AF0102', { roadAccess: null }), d('AF0103', { roadAccess: 5 })];
    expect(rankDistricts(def('roadAccess'), ds).map((x) => x.pcode)).toEqual(['AF0103', 'AF0101', 'AF0102']);
    expect(rankDistricts(def('need'), [d('AF0101', { need: 5 }), d('AF0102', { need: 50 })]).map((x) => x.pcode)).toEqual(['AF0102', 'AF0101']);
  });
});

describe('map state in the URL', () => {
  const allowed: MeasureId[] = ['floodChildren', 'shaking', 'need'];

  it('reads a known measure, a district and a province; anything else falls back', () => {
    expect(parseMapState({ measure: 'shaking', district: 'af0101', province: 'AF01' }, allowed, 'floodChildren')).toEqual({
      measure: 'shaking',
      district: 'AF0101',
      province: 'AF01',
    });
    expect(parseMapState({ measure: 'returnsLatest', district: 'Kabul', province: 'x' }, allowed, 'floodChildren')).toEqual({
      measure: 'floodChildren',
      district: null,
      province: null,
    });
    expect(parseMapState({ measure: ['need', 'shaking'] }, allowed, 'floodChildren').measure).toBe('need');
  });

  it('writes the state and keeps the other parameters, leaving the default measure out', () => {
    expect(mapQuery('sort=shaking&q=kab', { measure: 'need', district: 'AF0101', province: null }, 'floodChildren')).toBe(
      '?sort=shaking&q=kab&measure=need&district=AF0101',
    );
    expect(mapQuery('measure=need&district=AF0101', { measure: 'floodChildren', district: null, province: null }, 'floodChildren')).toBe('');
  });
});

describe('findPlaces', () => {
  const ds = [
    { pcode: 'AF0101', name: 'Kabul', province: 'Kabul', provincePcode: 'AF01' },
    { pcode: 'AF0102', name: 'Paghman', province: 'Kabul', provincePcode: 'AF01' },
    { pcode: 'AF1514', name: 'Nurgal', province: 'Kunar', provincePcode: 'AF15' },
    { pcode: 'AF1501', name: 'Asadabad', province: 'Kunar', provincePcode: 'AF15' },
  ];

  it('finds provinces before districts of the same name, starts before contains', () => {
    expect(findPlaces('kab', ds).map((h) => `${h.kind}:${h.code}`)).toEqual(['province:AF01', 'district:AF0101']);
    expect(findPlaces('ku', ds)[0]).toEqual({ kind: 'province', code: 'AF15', name: 'Kunar', context: 'province, 2 districts' });
    expect(findPlaces('gal', ds).map((h) => h.code)).toEqual(['AF1514']);
  });

  it('needs two letters and ignores case and accents', () => {
    expect(findPlaces('k', ds)).toEqual([]);
    expect(findPlaces('NÚRGAL', ds).map((h) => h.code)).toEqual(['AF1514']);
  });
});
