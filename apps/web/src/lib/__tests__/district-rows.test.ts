import { describe, expect, it } from 'vitest';
import type { VillageEstimate } from '../api/types';
import {
  DISPLACEMENT_TABLE,
  RISK_COLUMNS,
  RISK_TABLE,
  VILLAGE_TABLE,
  displacementColumns,
  displacementRow,
  districtScopes,
  figureSort,
  provinceScopes,
  riskRow,
  villageColumns,
  villageRow,
} from '../district-rows';
import { parseTableState, tableView } from '../table';

const fig = (people: number | null, suppressed = false) => ({ people, suppressed });

const risk = (pcode: string, name: string, children: number | null, over: Partial<Parameters<typeof riskRow>[0]> = {}) =>
  riskRow({
    pcode,
    name,
    provinceName: pcode.startsWith('AF13') ? 'Kunar' : 'Kabul',
    basis: 'same',
    floodChildren: { ...fig(children), sharePct: children === null ? null : 2.5 },
    ruralAccessPct: 40,
    hospitalHourPct: null,
    floodedKm2: 0,
    shakingMmi: 7.25,
    ...over,
  });

describe('risk rows', () => {
  it('formats every column, mutes the cells without a figure and links the district', () => {
    const r = risk('AF1301', 'Asadabad', 1200, { basis: 'split' });
    expect(r.cells).toHaveLength(RISK_COLUMNS.length);
    expect(r.cells).toEqual(['1,200', '2.5%', '~none seen', '7.3', '40.0%', '~—']);
    expect(r.head).toEqual({ text: 'Asadabad', href: '/risk/AF1301', sub: 'Kunar · HeiGIT: share of a split district' });
    expect(r.scope).toBe('AF13');
  });

  it('sorts a figure of 1 to 4 children below 5 and keeps rows without figures last', () => {
    const rows = [risk('AF0101', 'Kabul', 5), risk('AF0102', 'Paghman', null, { floodChildren: { ...fig(null, true), sharePct: 0.1 } }), risk('AF1301', 'Asadabad', null)];
    expect(figureSort(fig(null, true))).toBe(1);
    const asc = tableView(rows, { ...parseTableState({}, RISK_TABLE), dir: 'asc' }).rows.map((r) => r.key);
    expect(asc).toEqual(['AF0102', 'AF0101', 'AF1301']);
    // Muted like a missing figure, as before (1 to 4 is never published).
    expect(rows[1]!.cells[0]).toBe('~under 5');
  });

  it('reads old ranking links (?sort=rural_access) and filters by province', () => {
    const s = parseTableState({ sort: 'rural_access', in: 'af13' }, RISK_TABLE);
    expect(s).toMatchObject({ sort: 'rural_access', dir: 'asc', scope: 'AF13' });
    const view = tableView([risk('AF0101', 'Kabul', 5), risk('AF1301', 'Asadabad', 9)], s);
    expect(view.rows.map((r) => r.key)).toEqual(['AF1301']);
  });
});

describe('displacement rows', () => {
  it('pairs the newest year with the whole period for each movement', () => {
    const cols = displacementColumns(2025, '2021–2025');
    expect(cols.map((c) => c.id)).toEqual(Object.keys(DISPLACEMENT_TABLE.sorts).filter((k) => k !== 'name'));
    expect(cols[1]).toMatchObject({ label: '2021–2025', group: 'Came back from abroad' });
    const r = displacementRow({
      pcode: 'AF0101',
      name: 'Kabul',
      provinceName: 'Kabul',
      basis: 'merged',
      returnsFromAbroad: { latest: fig(61283), total: fig(145129) },
      idpArrivals: { latest: fig(null, true), total: fig(400) },
      idpReturns: { latest: fig(null), total: fig(0) },
    });
    expect(r.cells).toEqual(['61,283', '145,129', '~under 5', '400', '~—', '0']);
    expect(r.sort.idp_arrivals).toBe(1);
    expect(r.head.sub).toBe('Kabul · IOM districts added up');
  });

  it('lists each province once, by name', () => {
    expect(provinceScopes([{ pcode: 'AF1301', provinceName: 'Kunar' }, { pcode: 'AF0101', provinceName: 'Kabul' }, { pcode: 'AF1302', provinceName: 'Kunar' }])).toEqual([
      { value: 'AF01', label: 'Kabul' },
      { value: 'AF13', label: 'Kunar' },
    ]);
  });
});

describe('village rows', () => {
  const v = (id: string, people: number | null, damage: VillageEstimate['damage'] = null): VillageEstimate => ({
    place: { id, name: `Place ${id}`, lon: 70.12, lat: 34.56 } as VillageEstimate['place'],
    districtPcode: 'AF1301',
    districtName: 'Asadabad',
    people,
    peopleSuppressed: people === null,
    shareOfDistrictPct: people === null ? null : 4.5,
    buildings: 0,
    areaKm2: 2.345,
    damage,
  });

  it('keeps the damage column only when an analysis matched, with the image date under the count', () => {
    expect(villageColumns(false).map((c) => c.id)).toEqual(['people', 'share', 'buildings', 'area']);
    const r = villageRow(v('1', 320, { structures: 14, destroyed: 3, analysis: 'x', imageOn: '2025-09-03' }), true, true);
    expect(r.cells).toEqual(['320', '4.5%', '~0', '2.3', '14']);
    expect(r.notes?.[4]).toMatch(/^image /);
    expect(r.head).toEqual({ text: 'Place 1', sub: 'Asadabad' });
    expect(villageRow(v('2', null), false, false).cells[0]).toBe('~under 5');
  });

  it('filters by district with the v-prefixed parameters', () => {
    const s = parseTableState({ vdistrict: 'AF1301', vq: 'place 1' }, VILLAGE_TABLE);
    expect(s).toMatchObject({ scope: 'AF1301', q: 'place 1', sort: 'people', show: 25 });
    expect(districtScopes([v('1', 5), v('2', 9)])).toEqual([{ value: 'AF1301', label: 'Asadabad' }]);
  });
});
