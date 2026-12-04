// Whole-country map (22 Nov 2026): which measures can colour the 457 districts, how values fall into
// five classes, the legend and value wording, and the map state kept in the URL. Pure functions,
// shared by the server render (first paint without JavaScript) and the browser.
import type { ContextDistrict, GridRow } from './api/types';
import { needShare } from './context';
import { fmt } from './format';
import { overallShares } from './gap';
import { DISPLACEMENT_RAMP, GAP_RAMP, NEED_RAMP, RISK_RAMP, type Ramp } from './palette';

export type MeasureGroup = 'gap' | 'need' | 'risk' | 'displacement';

export type MeasureId =
  | 'gap'
  | 'need'
  | 'needShare'
  | 'floodChildren'
  | 'floodShare'
  | 'floodedArea'
  | 'shaking'
  | 'roadAccess'
  | 'hospitalAccess'
  | 'returnsLatest'
  | 'arrivalsLatest'
  | 'returnedLatest'
  | 'returnsTotal'
  | 'arrivalsTotal'
  | 'returnedTotal';

type Unit = 'people' | 'pct' | 'km2' | 'mmi';

export interface MeasureDef {
  id: MeasureId;
  group: MeasureGroup;
  /** Menu label. */
  label: string;
  /** Legend heading and the phrase after a value in the tooltip ("1,200 children in flood areas"). */
  legend: string;
  unit: Unit;
  ramp: Ramp;
  /** Fixed class limits (ascending), or quantiles of the values above zero. */
  breaks: readonly number[] | 'quantile';
  /** Lower is worse (access to roads and hospitals): the darkest colour goes to the lowest class. */
  lowIsDark?: boolean;
  /** Where the figures come from, one line under the legend. */
  source: string;
  /** Legend labels when the classes are not plain ranges (the gap scale). */
  labels?: readonly string[];
}

/** The gap scale's classes, as on the emergency maps: 10 % missing or less counts as covered. */
const GAP_LABELS = ['10% or less (covered)', '10–25%', '25–50%', '50–75%', 'over 75%'] as const;

export const GROUP_LABEL: Record<MeasureGroup, string> = {
  gap: 'Aid gap now',
  need: 'People in need',
  risk: 'Hazard and access',
  displacement: 'Displacement (IOM)',
};

/** Years the measures refer to; filled from the API answer (needs year, IOM round). */
export interface MeasureYears {
  needsYear: number | null;
  displacementFirst: number | null;
  displacementLatest: number | null;
}

const HEIGIT = 'HeiGIT (CC BY-SA)';

/** Every measure, in menu order. Labels that carry a year are completed by `measureDefs`. */
export function measureDefs(y: MeasureYears): MeasureDef[] {
  const needYear = y.needsYear ?? 2026;
  const latest = y.displacementLatest ?? '';
  const span = y.displacementFirst && y.displacementLatest ? `${y.displacementFirst}–${y.displacementLatest}` : 'all years';
  const iom = 'IOM DTM, Climate Vulnerability Assessment round 3 (CC BY)';
  return [
    {
      id: 'gap',
      group: 'gap',
      label: 'Share of need still missing, active emergencies',
      legend: 'of the need still missing (mean of the item shares)',
      unit: 'pct',
      ramp: GAP_RAMP,
      breaks: [10, 25, 50, 75],
      labels: GAP_LABELS,
      source: 'Rana: need − delivered − promised, per active emergency',
    },
    {
      id: 'need',
      group: 'need',
      label: `People in need ${needYear}`,
      legend: `people in need, ${needYear}`,
      unit: 'people',
      ramp: NEED_RAMP,
      breaks: 'quantile',
      source: `Humanitarian Needs Overview ${needYear}, JIAF (OCHA, HDX)`,
    },
    {
      id: 'needShare',
      group: 'need',
      label: `People in need ${needYear}, share of the population`,
      legend: `of the population in need, ${needYear}`,
      unit: 'pct',
      ramp: NEED_RAMP,
      breaks: [20, 35, 50, 65],
      source: `Humanitarian Needs Overview ${needYear} (JIAF) over the COD-PS 2027 population`,
    },
    {
      id: 'floodChildren',
      group: 'risk',
      label: 'Children in 1-in-100-year flood areas',
      legend: 'children under 15 where a 1-in-100-year flood is 30 cm deep or more',
      unit: 'people',
      ramp: RISK_RAMP,
      breaks: 'quantile',
      source: HEIGIT,
    },
    {
      id: 'floodShare',
      group: 'risk',
      label: 'Share of children in flood areas',
      legend: 'of children under 15 in 1-in-100-year flood areas',
      unit: 'pct',
      ramp: RISK_RAMP,
      breaks: [1, 5, 10, 25],
      source: HEIGIT,
    },
    {
      id: 'floodedArea',
      group: 'risk',
      label: 'Area flooded 2000–2018',
      legend: 'seen flooded at least once, 2000–2018',
      unit: 'km2',
      ramp: RISK_RAMP,
      breaks: 'quantile',
      source: 'CLIMADA, ETH Zürich (CC BY)',
    },
    {
      id: 'shaking',
      group: 'risk',
      label: 'Strongest past earthquake shaking',
      legend: 'strongest modelled shaking 1905–2017 (MMI)',
      unit: 'mmi',
      ramp: RISK_RAMP,
      breaks: [6, 7, 8, 9],
      source: 'CLIMADA, ETH Zürich (CC BY)',
    },
    {
      id: 'roadAccess',
      group: 'risk',
      label: 'Rural people near an all-season road',
      legend: 'of rural people within 2 km of an all-season road (darker: fewer)',
      unit: 'pct',
      ramp: RISK_RAMP,
      breaks: [10, 25, 50, 75],
      lowIsDark: true,
      source: HEIGIT,
    },
    {
      id: 'hospitalAccess',
      group: 'risk',
      label: 'People within 1 hour of a hospital',
      legend: 'of people within one hour of a hospital (darker: fewer)',
      unit: 'pct',
      ramp: RISK_RAMP,
      breaks: [10, 25, 50, 75],
      lowIsDark: true,
      source: HEIGIT,
    },
    {
      id: 'returnsLatest',
      group: 'displacement',
      label: `Came back from abroad, ${latest}`,
      legend: `people who came back from abroad, ${latest}`,
      unit: 'people',
      ramp: DISPLACEMENT_RAMP,
      breaks: 'quantile',
      source: iom,
    },
    {
      id: 'arrivalsLatest',
      group: 'displacement',
      label: `Displaced people who arrived, ${latest}`,
      legend: `displaced people who arrived, ${latest}`,
      unit: 'people',
      ramp: DISPLACEMENT_RAMP,
      breaks: 'quantile',
      source: iom,
    },
    {
      id: 'returnedLatest',
      group: 'displacement',
      label: `Displaced people who returned home, ${latest}`,
      legend: `displaced people who returned home, ${latest}`,
      unit: 'people',
      ramp: DISPLACEMENT_RAMP,
      breaks: 'quantile',
      source: iom,
    },
    {
      id: 'returnsTotal',
      group: 'displacement',
      label: `Came back from abroad, ${span}`,
      legend: `people who came back from abroad, ${span}`,
      unit: 'people',
      ramp: DISPLACEMENT_RAMP,
      breaks: 'quantile',
      source: iom,
    },
    {
      id: 'arrivalsTotal',
      group: 'displacement',
      label: `Displaced people who arrived, ${span}`,
      legend: `displaced people who arrived, ${span}`,
      unit: 'people',
      ramp: DISPLACEMENT_RAMP,
      breaks: 'quantile',
      source: iom,
    },
    {
      id: 'returnedTotal',
      group: 'displacement',
      label: `Displaced people who returned home, ${span}`,
      legend: `displaced people who returned home, ${span}`,
      unit: 'people',
      ramp: DISPLACEMENT_RAMP,
      breaks: 'quantile',
      source: iom,
    },
  ];
}

export const ALL_MEASURES: MeasureId[] = measureDefs({ needsYear: null, displacementFirst: null, displacementLatest: null }).map((m) => m.id);

export function isMeasureId(v: unknown): v is MeasureId {
  return typeof v === 'string' && (ALL_MEASURES as string[]).includes(v);
}

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

/**
 * One district as the map needs it: names and one value per measure. `u5` lists the measures whose
 * figure is 1 to 4 people (not published): no number is sent for them.
 */
export interface MapDistrict {
  pcode: string;
  name: string;
  province: string;
  provincePcode: string;
  v: Partial<Record<MeasureId, number | null>>;
  u5?: MeasureId[];
  /** Active emergency the gap value comes from (slug and title), for the panel link. */
  gapIn?: { slug: string; title: string };
  /** COD-PS 2027 population, for the panel. */
  population?: number | null;
}

/** The district figures from GET /context/districts as map values, keeping only `measures`. */
export function mapDistricts(items: ContextDistrict[], measures: readonly MeasureId[]): MapDistrict[] {
  const want = new Set(measures);
  return items.map((d) => {
    const v: MapDistrict['v'] = {};
    const u5: MeasureId[] = [];
    const put = (id: MeasureId, value: number | null | undefined) => {
      if (want.has(id)) v[id] = value ?? null;
    };
    const fig = (id: MeasureId, f: { people: number | null; suppressed: boolean } | undefined) => {
      if (!want.has(id)) return;
      v[id] = f?.people ?? null;
      if (f?.suppressed) u5.push(id);
    };
    put('need', d.needs?.peopleInNeed);
    put('needShare', needShare(d.needs?.peopleInNeed, d.population));
    fig('floodChildren', d.risk?.floodChildren);
    put('floodShare', d.risk?.floodChildren.sharePct);
    put('floodedArea', d.risk?.floodedKm2);
    put('shaking', d.risk?.shakingMmi);
    put('roadAccess', d.risk?.ruralAccessPct);
    put('hospitalAccess', d.risk?.hospitalHourPct);
    fig('returnsLatest', d.displacement?.returnsFromAbroad.latest);
    fig('arrivalsLatest', d.displacement?.idpArrivals.latest);
    fig('returnedLatest', d.displacement?.idpReturns.latest);
    fig('returnsTotal', d.displacement?.returnsFromAbroad.total);
    fig('arrivalsTotal', d.displacement?.idpArrivals.total);
    fig('returnedTotal', d.displacement?.idpReturns.total);
    const out: MapDistrict = { pcode: d.pcode, name: d.name, province: d.provinceName, provincePcode: d.provincePcode, population: d.population, v };
    if (u5.length) out.u5 = u5;
    return out;
  });
}

/**
 * A district as sent to the browser, to keep the page light: code, name, province code, population,
 * one value per measure (in the order of `measures`, two decimals at most) and the positions of
 * the figures that are 1 to 4 people.
 */
export type PackedDistrict = [string, string, string, number | null, (number | null)[], number[]?];

const round2 = (n: number) => Math.round(n * 100) / 100;

export function packDistricts(districts: MapDistrict[], measures: readonly MeasureId[]): PackedDistrict[] {
  return districts.map((d) => {
    const values = measures.map((m) => {
      const v = d.v[m];
      return v === null || v === undefined ? null : round2(v);
    });
    const u5 = measures.flatMap((m, i) => (d.u5?.includes(m) ? [i] : []));
    const row: PackedDistrict = [d.pcode, d.name, d.provincePcode, d.population ?? null, values];
    if (u5.length) row.push(u5);
    return row;
  });
}

export function unpackDistricts(
  packed: PackedDistrict[],
  measures: readonly MeasureId[],
  provinces: Record<string, string>,
  gapIn: Record<string, { slug: string; title: string }> = {},
): MapDistrict[] {
  return packed.map(([pcode, name, provincePcode, population, values, u5]) => {
    const v: MapDistrict['v'] = {};
    measures.forEach((m, i) => {
      v[m] = values[i] ?? null;
    });
    const out: MapDistrict = { pcode, name, province: provinces[provincePcode] ?? provincePcode, provincePcode, population, v };
    if (u5?.length) out.u5 = u5.map((i) => measures[i]!).filter(Boolean);
    if (gapIn[pcode]) out.gapIn = gapIn[pcode];
    return out;
  });
}

export interface GapValue {
  /** Share of the need still missing, 0–100 (mean of the item shares, as on the gap map). */
  pct: number;
  slug: string;
  title: string;
}

/**
 * The gap measure from the active emergencies' grids: each affected district's share still missing.
 * A district in two emergencies shows the larger gap, and links to that emergency.
 */
export function gapValues(emergencies: { slug: string; title: string; rows: Pick<GridRow, 'districtPcode' | 'cells'>[] }[]): Record<string, GapValue> {
  const out: Record<string, GapValue> = {};
  for (const e of emergencies) {
    for (const r of e.rows) {
      const o = overallShares(r.cells);
      if (!o) continue;
      const pct = Math.round(o.missing * 10_000) / 100;
      const had = out[r.districtPcode];
      if (!had || pct > had.pct) out[r.districtPcode] = { pct, slug: e.slug, title: e.title };
    }
  }
  return out;
}

/** A value for classing: a figure of 1 to 4 people counts as 1 (the lowest published class says so already). */
export function classValue(d: MapDistrict, id: MeasureId): number | null {
  if (d.u5?.includes(id)) return 1;
  const v = d.v[id];
  return v === undefined ? null : v;
}

// ---------------------------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------------------------

/** Rounds to two significant digits: 2981 → 3000, 405 → 410, 0.163 → 0.16. */
export function niceRound(n: number): number {
  if (n === 0 || !Number.isFinite(n)) return n;
  const p = 10 ** (Math.floor(Math.log10(Math.abs(n))) - 1);
  return Math.round(n / p) * p;
}

/** Quantile of sorted values (nearest rank). */
function quantile(sorted: number[], f: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(f * (sorted.length - 1))))]!;
}

/** Class limits for a measure: fixed, or the 20/40/60/80 % quantiles of values above zero, rounded and without repeats. */
export function classBreaks(def: Pick<MeasureDef, 'breaks'>, values: (number | null)[]): number[] {
  if (def.breaks !== 'quantile') return [...def.breaks];
  const positive = values.filter((v): v is number => v !== null && v > 0).sort((a, b) => a - b);
  if (positive.length === 0) return [];
  const out: number[] = [];
  for (const f of [0.2, 0.4, 0.6, 0.8]) {
    const b = niceRound(quantile(positive, f));
    // Above the smallest value, so the lowest class is never empty.
    if (b > positive[0]! && (out.length === 0 || b > out[out.length - 1]!)) out.push(b);
  }
  return out;
}

/** Class of a value: 0 below the first limit, i at or above limit i. */
export function classOf(value: number, breaks: readonly number[]): number {
  let c = 0;
  for (const b of breaks) if (value >= b) c += 1;
  return c;
}

/** Class for a measure: the gap counts a share on a limit in the lower class (scaleStep in gap.ts). */
function classFor(def: Pick<MeasureDef, 'id'>, value: number, breaks: readonly number[]): number {
  if (def.id !== 'gap') return classOf(value, breaks);
  let c = 0;
  for (const b of breaks) if (value > b) c += 1;
  return c;
}

/** Ramp step (0 lightest … 4 darkest) of each class; fewer than five classes spread over the ramp. */
export function rampIndex(cls: number, classes: number, lowIsDark = false): number {
  if (classes <= 1) return lowIsDark ? 4 : 2;
  const i = Math.round((cls * 4) / (classes - 1));
  return lowIsDark ? 4 - i : i;
}

export interface LegendStep {
  colour: string;
  label: string;
}

export interface Classed {
  breaks: number[];
  /** Fill per district code; districts without a value are left out. */
  fills: Record<string, string>;
  legend: LegendStep[];
}

/** Colours every district with a value and builds the legend, always lightest colour first (so highest value first when low is dark). */
export function classify(def: MeasureDef, districts: MapDistrict[]): Classed {
  const values = districts.map((d) => classValue(d, def.id));
  const breaks = classBreaks(def, values);
  const classes = breaks.length + 1;
  const fills: Record<string, string> = {};
  districts.forEach((d, i) => {
    const v = values[i];
    if (v === null || v === undefined) return;
    fills[d.pcode] = def.ramp[rampIndex(classFor(def, v, breaks), classes, def.lowIsDark)]!;
  });
  const legend: LegendStep[] = [];
  for (let c = 0; c < classes; c++) {
    legend.push({ colour: def.ramp[rampIndex(c, classes, def.lowIsDark)]!, label: def.labels?.[c] ?? classLabel(def, breaks, c) });
  }
  if (def.lowIsDark) legend.reverse();
  return { breaks, fills, legend };
}

/** A class limit in the measure's unit, without the unit word. */
function limitText(def: Pick<MeasureDef, 'unit'>, n: number): string {
  if (def.unit === 'people') return fmt(n);
  if (def.unit === 'mmi') return n.toLocaleString('en', { maximumFractionDigits: 1 });
  return n.toLocaleString('en', { maximumFractionDigits: n < 1 ? 2 : n < 10 ? 1 : 0 });
}

const UNIT_SUFFIX: Record<Unit, string> = { people: '', pct: '%', km2: ' km²', mmi: '' };

/** "under 75", "75–410", "3,000 or more"; percentages and km² carry their unit. */
export function classLabel(def: Pick<MeasureDef, 'unit'>, breaks: readonly number[], cls: number): string {
  const u = UNIT_SUFFIX[def.unit];
  if (breaks.length === 0) return 'all values';
  if (cls === 0) return `under ${limitText(def, breaks[0]!)}${u}`;
  if (cls >= breaks.length) return `${limitText(def, breaks[breaks.length - 1]!)}${u} or more`;
  return `${limitText(def, breaks[cls - 1]!)}–${limitText(def, breaks[cls]!)}${u}`;
}

/** A district's value as text: "1,250", "under 5", "12.5%", "0.9 km²", "MMI 7.3", "no figure". */
export function valueText(def: Pick<MeasureDef, 'id' | 'unit'>, d: MapDistrict): string {
  if (d.u5?.includes(def.id)) return 'under 5';
  const v = d.v[def.id];
  if (v === null || v === undefined) return def.id === 'gap' ? 'no active emergency' : 'no figure';
  switch (def.unit) {
    case 'people':
      return fmt(v);
    case 'pct': {
      // Whole per cent for the gap and need shares; one decimal, as in the tables, for the rest.
      const digits = def.id === 'gap' || def.id === 'needShare' ? 0 : 1;
      return `${v.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
    }
    case 'km2':
      return v === 0 ? 'none seen' : `${v.toLocaleString('en', { maximumFractionDigits: v < 10 ? 2 : 0 })} km²`;
    case 'mmi':
      return `MMI ${v.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
  }
}

/** Districts ranked for the list next to the map: the worst first (lowest first when low is dark), no value last. */
export function rankDistricts(def: Pick<MeasureDef, 'id' | 'lowIsDark'>, districts: MapDistrict[]): MapDistrict[] {
  const key = (d: MapDistrict) => classValue(d, def.id);
  return [...districts].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x === null && y === null) return a.name.localeCompare(b.name);
    if (x === null) return 1;
    if (y === null) return -1;
    if (x !== y) return def.lowIsDark ? x - y : y - x;
    return a.name.localeCompare(b.name);
  });
}

// ---------------------------------------------------------------------------------------------
// URL state: ?measure=&district=&province= (other parameters on the page are kept)
// ---------------------------------------------------------------------------------------------

const PCODE = /^AF\d{4}$/;
const PROVINCE = /^AF\d{2}$/;

export interface MapState {
  measure: MeasureId;
  district: string | null;
  province: string | null;
}

/** Reads the map state from search parameters, falling back to `fallback` for an unknown measure. */
export function parseMapState(
  sp: { measure?: string | string[]; district?: string | string[]; province?: string | string[] },
  allowed: readonly MeasureId[],
  fallback: MeasureId,
): MapState {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const m = one(sp.measure);
  const d = one(sp.district)?.toUpperCase();
  const p = one(sp.province)?.toUpperCase();
  return {
    measure: isMeasureId(m) && allowed.includes(m) ? m : fallback,
    district: d && PCODE.test(d) ? d : null,
    province: p && PROVINCE.test(p) ? p : null,
  };
}

/** The query string with the map state written in; other parameters stay, defaults are left out. */
export function mapQuery(current: string, state: MapState, defaultMeasure: MeasureId): string {
  const q = new URLSearchParams(current);
  const set = (k: string, v: string | null) => (v ? q.set(k, v) : q.delete(k));
  set('measure', state.measure === defaultMeasure ? null : state.measure);
  set('district', state.district);
  set('province', state.province);
  // A name typed in the no-JavaScript form has done its job once the map shows the place.
  q.delete('find');
  const s = q.toString();
  return s ? `?${s}` : '';
}

// ---------------------------------------------------------------------------------------------
// Finding a district or province by name (the search box; also the no-JavaScript form)
// ---------------------------------------------------------------------------------------------

/** Lower case without accents or punctuation, for matching names typed in Latin letters. */
export function foldName(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
    .trim();
}

export interface FindHit {
  kind: 'district' | 'province';
  code: string;
  name: string;
  /** Province name for a district; the number of districts for a province. */
  context: string;
}

/** Districts and provinces whose name starts with (then contains) the text; at most `limit`. */
export function findPlaces(text: string, districts: Pick<MapDistrict, 'pcode' | 'name' | 'province' | 'provincePcode'>[], limit = 8): FindHit[] {
  const q = foldName(text);
  if (q.length < 2) return [];
  const provinces = new Map<string, { name: string; n: number }>();
  for (const d of districts) {
    const p = provinces.get(d.provincePcode);
    provinces.set(d.provincePcode, { name: d.province, n: (p?.n ?? 0) + 1 });
  }
  const score = (name: string) => {
    const f = foldName(name);
    if (f === q) return 0;
    if (f.startsWith(q)) return 1;
    if (f.split(' ').some((w) => w.startsWith(q))) return 2;
    if (f.includes(q)) return 3;
    return -1;
  };
  const hits: (FindHit & { s: number })[] = [];
  for (const [code, p] of provinces) {
    const s = score(p.name);
    if (s >= 0) hits.push({ kind: 'province', code, name: p.name, context: `province, ${p.n} districts`, s });
  }
  for (const d of districts) {
    const s = score(d.name);
    if (s >= 0) hits.push({ kind: 'district', code: d.pcode, name: d.name, context: d.province, s });
  }
  return hits
    .sort((a, b) => a.s - b.s || (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'province' ? -1 : 1))
    .slice(0, limit)
    .map((h) => ({ kind: h.kind, code: h.code, name: h.name, context: h.context }));
}
