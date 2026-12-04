import { describe, expect, it } from 'vitest';
import { measureDefs, type MapDistrict, type MeasureId } from '../choropleth';
import { LIST_SHOWN, mapAlt, mapImageUrl, mapKey, mapPreview, rankedRows } from '../country-map';
import { MAP_NONE } from '../palette';

const defs = measureDefs({ needsYear: 2026, displacementFirst: 2021, displacementLatest: 2025 });
const def = (id: MeasureId) => defs.find((d) => d.id === id)!;

const district = (pcode: string, name: string, v: MapDistrict['v'], u5?: MeasureId[]): MapDistrict => ({
  pcode,
  name,
  province: pcode.startsWith('AF15') ? 'Kunar' : 'Kabul',
  provincePcode: pcode.slice(0, 4),
  v,
  ...(u5 ? { u5 } : {}),
});

const districts = [
  district('AF1501', 'Asadabad', { need: 4000, roadAccess: 30 }),
  district('AF1502', 'Nurgal', { need: 9000, roadAccess: 80 }),
  district('AF0101', 'Kabul', { need: 20000, roadAccess: null }),
  district('AF0102', 'Paghman', { need: null, roadAccess: 10 }),
];
const provinces = { AF15: 'Kunar', AF01: 'Kabul' };

describe('ranked list lines', () => {
  it('measures counts against the largest and writes each value', () => {
    const rows = rankedRows(def('need'), districts.slice(0, 2), { AF1501: '#111' });
    expect(rows.map((r) => [r.name, r.width, r.colour, r.value])).toEqual([
      ['Asadabad', 44.4, '#111', '4,000'],
      ['Nurgal', 100, MAP_NONE, '9,000'],
    ]);
  });

  it('draws the share without access when lower is worse, and nothing for no figure', () => {
    const rows = rankedRows(def('roadAccess'), [districts[0]!, districts[2]!], {});
    expect(rows[0]!.width).toBe(70);
    expect(rows[1]!.width).toBe(0);
  });
});

describe('colour key and text alternative', () => {
  it('lists the grey "no figure" swatch only when a district in scope has none', () => {
    expect(mapKey(def('need'), districts.slice(0, 2), []).hasNone).toBe(false);
    expect(mapKey(def('need'), districts, []).hasNone).toBe(true);
  });

  it('names the place, the measure, the three highest and the chosen district', () => {
    const ranked = [districts[2]!, districts[1]!, districts[0]!];
    const alt = mapAlt(def('need'), ranked, "Afghanistan's 4 districts", 'Nurgal');
    expect(alt).toContain("Map of Afghanistan's 4 districts, coloured by");
    expect(alt).toContain('Highest: Kabul (20,000), Nurgal (9,000), Asadabad (4,000).');
    expect(alt).toContain('Nurgal is selected.');
  });
});

describe('preview for the page', () => {
  it('ranks the opening scope, keeps a key per measure and the chosen district', () => {
    const p = mapPreview([def('need'), def('roadAccess')], districts, provinces, { measure: 'need', province: 'AF15', district: 'AF1501' }, false);
    expect(p.rows.map((r) => r.name)).toEqual(['Nurgal', 'Asadabad']);
    expect(p.rankedCount).toBe(2);
    expect(Object.keys(p.keys).sort()).toEqual(['need', 'roadAccess']);
    expect(p.selected?.name).toBe('Asadabad');
    expect(p.alt).toContain('Kunar province');
    expect(p.districtCount).toBe(4);
  });

  it('sends only the top of the list unless every row is asked for', () => {
    const many = Array.from({ length: LIST_SHOWN + 5 }, (_, i) => district(`AF15${String(i + 10).padStart(2, '0')}`, `D${i}`, { need: i + 1 }));
    const state = { measure: 'need' as const, province: null, district: null };
    expect(mapPreview([def('need')], many, provinces, state, false).rows).toHaveLength(LIST_SHOWN);
    expect(mapPreview([def('need')], many, provinces, state, true).rows).toHaveLength(LIST_SHOWN + 5);
  });

  it('builds the image address from checked state only', () => {
    expect(mapImageUrl('risk', { measure: 'floodChildren', province: null, district: null })).toBe('/maps/country.svg?set=risk&measure=floodChildren');
    expect(mapImageUrl('risk', { measure: 'need', province: 'AF15', district: 'AF1501' })).toBe('/maps/country.svg?set=risk&measure=need&province=AF15&district=AF1501');
  });
});
