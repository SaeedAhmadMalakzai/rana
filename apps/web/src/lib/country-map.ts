// The whole-country map's shared shapes and view helpers (22 Nov 2026, later). Pure: used by the
// server for the preview in the page and by the browser once the full data has arrived, so both
// draw the ranked list, the colour key and the text alternative the same way.
import { classify, rankDistricts, valueText, type LegendStep, type MapDistrict, type MeasureDef, type MeasureId, type PackedDistrict } from './choropleth';
import { barPct } from './charts';
import { fmt } from './format';
import { MAP_NONE } from './palette';

export interface CountryShape {
  id: string;
  d: string;
}

/** What the browser fetches from /maps/country.json: outlines and figures for one page's measures. */
export interface CountryMapPayload {
  width: number;
  height: number;
  shapes: CountryShape[];
  /** SVG viewBox framing each province, by province code. */
  provinceViews: Record<string, string>;
  /** Measures the packed values follow, in order. */
  measures: MeasureId[];
  packed: PackedDistrict[];
  provinces: Record<string, string>;
  gapIn?: Record<string, { slug: string; title: string }>;
}

/** One line of the ranked list under the map. */
export interface RankedRow {
  pcode: string;
  name: string;
  province: string;
  /** Bar length, 0–100. */
  width: number;
  colour: string;
  value: string;
}

export interface MapKey {
  steps: LegendStep[];
  /** Some districts in scope have no figure (the grey swatch is listed). */
  hasNone: boolean;
}

/** What the page draws before the browser has the full data (and without JavaScript). */
export interface CountryMapPreview {
  districtCount: number;
  provinces: Record<string, string>;
  /** Colour key per measure, for the province in view (or the whole country). */
  keys: Partial<Record<MeasureId, MapKey>>;
  /** Ranked list for the opening measure and province. */
  rows: RankedRow[];
  /** Districts in the opening scope. */
  rankedCount: number;
  selected: MapDistrict | null;
  alt: string;
}

/** Rows shown before "Show all". */
export const LIST_SHOWN = 10;

/** Ranked list lines: percentages against 100 (the share without access when low is worse), counts against the largest. */
export function rankedRows(def: MeasureDef, ranked: MapDistrict[], fills: Record<string, string>): RankedRow[] {
  const top = def.unit === 'pct' ? 100 : Math.max(0, ...ranked.map((d) => d.v[def.id] ?? 0));
  const width = (v: number | null | undefined) => (v === null || v === undefined ? 0 : def.lowIsDark ? 100 - barPct(v, 100) : barPct(v, top));
  return ranked.map((d) => ({
    pcode: d.pcode,
    name: d.name,
    province: d.province,
    width: width(d.v[def.id]),
    colour: fills[d.pcode] ?? MAP_NONE,
    value: valueText(def, d),
  }));
}

/** The colour key for one measure over the districts in scope. */
export function mapKey(def: MeasureDef, inScope: MapDistrict[], steps: LegendStep[]): MapKey {
  const withValue = inScope.filter((d) => d.v[def.id] !== null && d.v[def.id] !== undefined).length;
  return { steps, hasNone: withValue < inScope.length };
}

/** The map's text alternative: what it shows, the three darkest districts and the one chosen. */
export function mapAlt(def: MeasureDef, ranked: MapDistrict[], where: string, selectedName: string | null): string {
  const darkest = ranked
    .filter((d) => d.v[def.id] !== null && d.v[def.id] !== undefined)
    .slice(0, 3)
    .map((d) => `${d.name} (${valueText(def, d)})`);
  return `Map of ${where}, coloured by ${def.label.charAt(0).toLowerCase()}${def.label.slice(1)}.${
    darkest.length ? ` ${def.lowIsDark ? 'Lowest' : 'Highest'}: ${darkest.join(', ')}.` : ''
  }${selectedName ? ` ${selectedName} is selected.` : ''} The list after the map has the same figures.`;
}

export const placeName = (province: string | null, provinces: Record<string, string>, count: number): string =>
  province ? `${provinces[province]} province` : `Afghanistan's ${fmt(count)} districts`;

/** The preview for one opening state (server side, from the same district figures the browser gets). */
export function mapPreview(
  defs: MeasureDef[],
  districts: MapDistrict[],
  provinces: Record<string, string>,
  state: { measure: MeasureId; district: string | null; province: string | null },
  listAll: boolean,
): CountryMapPreview {
  const inScope = state.province ? districts.filter((d) => d.provincePcode === state.province) : districts;
  const keys: CountryMapPreview['keys'] = {};
  let rows: RankedRow[] = [];
  let ranked: MapDistrict[] = [];
  const def = defs.find((d) => d.id === state.measure)!;
  for (const m of defs) {
    const classed = classify(m, districts);
    keys[m.id] = mapKey(m, inScope, classed.legend);
    if (m.id === state.measure) {
      ranked = rankDistricts(m, inScope);
      rows = rankedRows(m, listAll ? ranked : ranked.slice(0, LIST_SHOWN), classed.fills);
    }
  }
  const selected = state.district ? (districts.find((d) => d.pcode === state.district) ?? null) : null;
  return {
    districtCount: districts.length,
    provinces,
    keys,
    rows,
    rankedCount: ranked.length,
    selected,
    alt: mapAlt(def, ranked, placeName(state.province, provinces, districts.length), selected?.name ?? null),
  };
}

/** The map image URL for one state (the SVG route draws the same colours). */
export function mapImageUrl(set: string, state: { measure: MeasureId; district: string | null; province: string | null }): string {
  const q = new URLSearchParams({ set, measure: state.measure });
  if (state.province) q.set('province', state.province);
  if (state.district) q.set('district', state.district);
  return `/maps/country.svg?${q.toString()}`;
}

/**
 * How long browsers and the server reuse a whole-country map set (review item 6, 22 Nov 2026). The
 * "country" set carries the gap of active emergencies, which changes with every delivery, so a
 * minute; risk and displacement come from yearly sources, so five minutes and a long stale window.
 */
export function mapCacheControl(set: string): string {
  return set === 'country' ? 'public, max-age=60, stale-while-revalidate=60' : 'public, max-age=300, stale-while-revalidate=3600';
}

/** Milliseconds the server keeps a worked-out set (matches mapCacheControl's max-age). */
export function mapReuseMs(set: string): number {
  return set === 'country' ? 60_000 : 300_000;
}
