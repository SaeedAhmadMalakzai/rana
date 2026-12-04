// Rows for the sortable district tables on /risk and /displacement (22 Nov 2026), from the
// all-districts answer (GET /context/districts) or, while that is unavailable, from a ranking page.
// Pure functions, unit tested.
import type { DisplacementBasis, DisplacementFigure, DisplacementPair, RiskIndicators, VillageEstimate } from './api/types';
import { figureText } from './displacement';
import { fmt, fmtDate } from './format';
import { floodedText, mmiText, pctText } from './risk';
import { muted, type SortColumn, type SortRow, type TableOptions } from './table';

/** Sort key of a published count: 1 to 4 people sort as 1, below every 5. */
export const figureSort = (f: DisplacementFigure): number | null => (f.suppressed ? 1 : f.people);

const figureCell = (f: DisplacementFigure) => muted(figureText(f), f.people === null);

export interface DistrictBase {
  pcode: string;
  name: string;
  provinceName: string;
}

// ---------------------------------------------------------------------------------------------
// Risk
// ---------------------------------------------------------------------------------------------

export const RISK_TABLE: TableOptions = {
  sorts: { name: 'asc', flood_children: 'desc', flood_share: 'desc', flooded_area: 'desc', shaking: 'desc', rural_access: 'asc', hospital_access: 'asc' },
  defaultSort: 'flood_children',
  pageSize: 50,
  scopeParam: 'in',
};

export const RISK_COLUMNS: SortColumn[] = [
  { id: 'flood_children', label: 'Children', num: true, group: 'Children in 1-in-100-year flood areas' },
  { id: 'flood_share', label: 'Share', num: true, group: 'Children in 1-in-100-year flood areas' },
  { id: 'flooded_area', label: 'Area flooded 2000–2018, km²', num: true },
  { id: 'shaking', label: 'Strongest past shaking, MMI', num: true },
  { id: 'rural_access', label: 'Rural people near a road', num: true },
  { id: 'hospital_access', label: 'People within 1 hour of a hospital', num: true },
];

export type RiskInput = DistrictBase & RiskIndicators & { basis: DisplacementBasis | null };

export function riskRow(d: RiskInput): SortRow {
  const basis = d.basis === 'split' ? ' · HeiGIT: share of a split district' : d.basis === 'merged' ? ' · HeiGIT: districts added up' : '';
  return {
    key: d.pcode,
    search: `${d.name} ${d.provinceName}`,
    scope: d.pcode.slice(0, 4),
    head: { text: d.name, href: `/risk/${d.pcode}`, sub: `${d.provinceName}${basis}` },
    sort: {
      name: d.name,
      flood_children: figureSort(d.floodChildren),
      flood_share: d.floodChildren.sharePct,
      flooded_area: d.floodedKm2,
      shaking: d.shakingMmi,
      rural_access: d.ruralAccessPct,
      hospital_access: d.hospitalHourPct,
    },
    cells: [
      figureCell(d.floodChildren),
      muted(pctText(d.floodChildren.sharePct), d.floodChildren.sharePct === null),
      muted(floodedText(d.floodedKm2), !d.floodedKm2),
      muted(mmiText(d.shakingMmi), d.shakingMmi === null),
      muted(pctText(d.ruralAccessPct), d.ruralAccessPct === null),
      muted(pctText(d.hospitalHourPct), d.hospitalHourPct === null),
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Displacement
// ---------------------------------------------------------------------------------------------

export const DISPLACEMENT_TABLE: TableOptions = {
  sorts: {
    name: 'asc',
    returns_from_abroad: 'desc',
    returns_from_abroad_total: 'desc',
    idp_arrivals: 'desc',
    idp_arrivals_total: 'desc',
    idp_returns: 'desc',
    idp_returns_total: 'desc',
  },
  defaultSort: 'returns_from_abroad',
  pageSize: 50,
  scopeParam: 'in',
};

export function displacementColumns(latest: number, span: string): SortColumn[] {
  const pair = (id: string, group: string): SortColumn[] => [
    { id, label: String(latest), num: true, group },
    { id: `${id}_total`, label: span, num: true, group },
  ];
  return [
    ...pair('returns_from_abroad', 'Came back from abroad'),
    ...pair('idp_arrivals', 'Displaced people who arrived'),
    ...pair('idp_returns', 'Displaced people who returned home'),
  ];
}

export type DisplacementInput = DistrictBase & {
  basis: DisplacementBasis;
  idpArrivals: DisplacementPair;
  idpReturns: DisplacementPair;
  returnsFromAbroad: DisplacementPair;
};

export function displacementRow(d: DisplacementInput): SortRow {
  const basis = d.basis === 'split' ? ' · share of a split IOM district' : d.basis === 'merged' ? ' · IOM districts added up' : '';
  return {
    key: d.pcode,
    search: `${d.name} ${d.provinceName}`,
    scope: d.pcode.slice(0, 4),
    head: { text: d.name, href: `/displacement/${d.pcode}`, sub: `${d.provinceName}${basis}` },
    sort: {
      name: d.name,
      returns_from_abroad: figureSort(d.returnsFromAbroad.latest),
      returns_from_abroad_total: figureSort(d.returnsFromAbroad.total),
      idp_arrivals: figureSort(d.idpArrivals.latest),
      idp_arrivals_total: figureSort(d.idpArrivals.total),
      idp_returns: figureSort(d.idpReturns.latest),
      idp_returns_total: figureSort(d.idpReturns.total),
    },
    cells: [
      figureCell(d.returnsFromAbroad.latest),
      figureCell(d.returnsFromAbroad.total),
      figureCell(d.idpArrivals.latest),
      figureCell(d.idpArrivals.total),
      figureCell(d.idpReturns.latest),
      figureCell(d.idpReturns.total),
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Villages (model estimate) on the emergency page
// ---------------------------------------------------------------------------------------------

export const VILLAGE_TABLE: TableOptions = {
  sorts: { name: 'asc', people: 'desc', share: 'desc', buildings: 'desc', area: 'desc', damage: 'desc' },
  defaultSort: 'people',
  pageSize: 25,
  scopeParam: 'district',
  prefix: 'v',
};

export function villageColumns(withDamage: boolean): SortColumn[] {
  const cols: SortColumn[] = [
    { id: 'people', label: 'People, estimate', num: true },
    { id: 'share', label: 'Share of district', num: true },
    { id: 'buildings', label: 'Buildings mapped', num: true },
    { id: 'area', label: 'Area, km²', num: true },
  ];
  if (withDamage) cols.push({ id: 'damage', label: 'Damaged structures (UNOSAT)', num: true });
  return cols;
}

export function villageRow(v: VillageEstimate, withDamage: boolean, showDistrict: boolean): SortRow {
  const people = v.peopleSuppressed ? muted('under 5', true) : v.people === null ? muted('—', true) : fmt(v.people);
  const cells = [
    people,
    v.shareOfDistrictPct === null ? muted('—', true) : `${v.shareOfDistrictPct}%`,
    muted(fmt(v.buildings), v.buildings === 0),
    v.areaKm2.toLocaleString('en-GB', { maximumFractionDigits: 1 }),
  ];
  const row: SortRow = {
    key: v.place.id,
    search: `${v.place.name} ${v.districtName}`,
    scope: v.districtPcode,
    head: { text: v.place.name, sub: showDistrict ? v.districtName : undefined },
    sort: {
      name: v.place.name,
      people: v.peopleSuppressed ? 1 : v.people,
      share: v.shareOfDistrictPct,
      buildings: v.buildings,
      area: v.areaKm2,
      damage: v.damage?.structures ?? 0,
    },
    cells,
  };
  if (withDamage) {
    cells.push(muted(v.damage ? fmt(v.damage.structures) : '0', !v.damage));
    if (v.damage) row.notes = { [cells.length - 1]: `image ${fmtDate(v.damage.imageOn)}` };
  }
  return row;
}

/** District choices for the village filter, by name. */
export function districtScopes(items: { districtPcode: string; districtName: string }[]): { value: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const v of items) seen.set(v.districtPcode, v.districtName);
  return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

/** Province choices for the filter, by name. */
export function provinceScopes(items: { pcode: string; provinceName: string }[]): { value: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const d of items) seen.set(d.pcode.slice(0, 4), d.provinceName);
  return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}
