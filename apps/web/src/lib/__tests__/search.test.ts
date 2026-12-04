import { describe, expect, it } from 'vitest';
import type { SearchResponse } from '../api/types';
import { cleanQuery, districtHref, emergencyGap, gapLine, highlight, resultsHref, searchType, suggestions } from '../search';
import { CASH, FOOD, TENT, cell } from './fixtures';

const items = new Map([TENT, CASH, FOOD].map((i) => [i.code, i]));

describe('query handling', () => {
  it('trims, collapses spaces and caps length', () => {
    expect(cleanQuery('  mazar   dara ')).toBe('mazar dara');
    expect(cleanQuery(['noor', 'x'])).toBe('noor');
    expect(cleanQuery(undefined)).toBe('');
    expect(cleanQuery('a'.repeat(150))).toHaveLength(100);
  });
  it('accepts only known result types', () => {
    expect(searchType('places')).toBe('places');
    expect(searchType('drop table')).toBe('all');
    expect(searchType(undefined)).toBe('all');
  });
  it('builds result links', () => {
    expect(resultsHref('mazar dara')).toBe('/search?q=mazar+dara');
    expect(resultsHref('noor', 'places')).toBe('/search?q=noor&type=places');
  });
});

describe('highlight', () => {
  it('marks the first case-insensitive match', () => {
    expect(highlight('Mazar Dara', 'maz')).toEqual([
      { text: 'Maz', match: true },
      { text: 'ar Dara', match: false },
    ]);
    expect(highlight('Guzargah-e-Noor', 'noor')).toEqual([
      { text: 'Guzargah-e-', match: false },
      { text: 'Noor', match: true },
    ]);
  });
  it('returns the text unmarked when nothing matches', () => {
    expect(highlight('Noorgal', 'xyz')).toEqual([{ text: 'Noorgal', match: false }]);
    expect(highlight('Noorgal', '  ')).toEqual([{ text: 'Noorgal', match: false }]);
  });
});

describe('gap lines', () => {
  it('words the top gap of a place', () => {
    expect(gapLine({ itemCode: TENT.code, missing: 300 }, items)).toBe('300 family tents missing');
    expect(gapLine({ itemCode: CASH.code, missing: 120 }, items)).toBe('120 families without cash');
    expect(gapLine({ itemCode: 'UNKNOWN', missing: 5 }, items)).toBe('5 missing');
    expect(gapLine({ itemCode: TENT.code, missing: 0 }, items)).toBeNull();
    expect(gapLine(null, items)).toBeNull();
  });
  it('leads an emergency with families without a tent', () => {
    expect(emergencyGap([cell(TENT.code, 6340, 2168, 339), cell(CASH.code, 8573, 0, 0)], items)).toEqual({
      strong: '3,833 families',
      rest: 'without a tent',
    });
  });
  it('falls back to the largest share missing', () => {
    expect(emergencyGap([cell(TENT.code, 100, 100, 0), cell(FOOD.code, 100, 40, 0)], items)).toEqual({
      strong: '60 food baskets (1 month)',
      rest: 'missing',
    });
    expect(emergencyGap([cell(FOOD.code, 100, 90, 0), cell(CASH.code, 100, 10, 0)], items)).toEqual({
      strong: '90 families',
      rest: 'without cash',
    });
    expect(emergencyGap([cell(FOOD.code, 100, 100, 0)], items)).toBeNull();
  });
});

describe('header suggestions', () => {
  const res: SearchResponse = {
    emergencies: [],
    districts: [{ pcode: 'AF1514', name: 'Noorgal', provinceName: 'Kunar', emergencySlug: 'kunar-nangarhar-earthquake-2025' }],
    places: [
      { id: 'p1', name: 'Noorgal centre', districtPcode: 'AF1514', districtName: 'Noorgal', lon: null, lat: null, source: 'field', confirmed: true, emergencySlug: 'kunar-nangarhar-earthquake-2025' },
    ],
    organisations: [{ id: 'o1', slug: 'noor-org', name: 'Noor Organisation', acronym: 'NO', type: 'national_ngo', status: 'listed' }],
  };
  it('lists villages, then districts, then organisations, with links into the emergency', () => {
    const s = suggestions(res);
    expect(s.map((x) => x.context)).toEqual(['Village · Noorgal', 'District · Kunar', 'Organisation']);
    expect(s[0]!.href).toBe('/emergencies/kunar-nangarhar-earthquake-2025/districts/AF1514');
    expect(s[2]!.label).toBe('Noor Organisation (NO)');
  });
  it('respects the limit', () => {
    expect(suggestions(res, 1)).toHaveLength(1);
  });
  it('links districts without an emergency to the district page', () => {
    expect(districtHref('AF0914', null)).toBe('/districts/AF0914');
  });
});
