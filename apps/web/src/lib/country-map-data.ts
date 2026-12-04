// The whole-country map's data, server side (22 Nov 2026, later). Pages no longer carry the 457
// district outlines and figures in their HTML: they render a small preview (legend, top of the
// ranked list, the chosen district) and the browser fetches the rest from cacheable routes:
//   /maps/country.json?set=…   outlines (projected SVG paths) and packed district figures
//   /maps/country.svg?set=…    the map as an image, for the first paint and without JavaScript
//   /tables/districts.json?set=…  the sortable table's rows
// Each set is worked out once per five minutes in this process and shared by every visitor.
import 'server-only';
import { publicGet, publicGetOptional } from '@/lib/api/server';
import type { ContextDistricts, EmergencySummary, GridResponse } from '@/lib/api/types';
import {
  ALL_MEASURES,
  classify,
  gapValues,
  mapDistricts,
  measureDefs,
  packDistricts,
  type GapValue,
  type MapDistrict,
  type MeasureDef,
  type MeasureId,
} from '@/lib/choropleth';
import { mapReuseMs, type CountryMapPayload, type CountryShape } from '@/lib/country-map';
import { displacementRow, riskRow, type DisplacementInput, type RiskInput } from '@/lib/district-rows';
import { isUnrecorded } from '@/lib/gap';
import { compactPath, projectFeatures, projectedBox, unionViewBox, type GeoCollection } from '@/lib/geo';
import type { SortRow } from '@/lib/table';

/** The pages with a whole-country map: /risk, /displacement and the "Whole country" view of /map. */
export type MapSet = 'risk' | 'displacement' | 'country';
export const MAP_SETS: readonly MapSet[] = ['risk', 'displacement', 'country'];
export const isMapSet = (v: unknown): v is MapSet => typeof v === 'string' && (MAP_SETS as readonly string[]).includes(v);

/** Measures each page offers, in menu order. "gap" is dropped when no emergency is active. */
export const MAP_SET_MEASURES: Record<MapSet, readonly MeasureId[]> = {
  risk: ['floodChildren', 'floodShare', 'floodedArea', 'shaking', 'roadAccess', 'hospitalAccess', 'need', 'needShare'],
  displacement: ['returnsLatest', 'arrivalsLatest', 'returnedLatest', 'returnsTotal', 'arrivalsTotal', 'returnedTotal', 'need'],
  country: ALL_MEASURES,
};

/** SVG width the outlines are projected to; the frame scales it to the column. */
export const MAP_WIDTH = 720;
/** Space around a province framed in the SVG, in SVG pixels. */
const PROVINCE_MARGIN = 16;
/** How long a worked-out set is reused by default (the API's public data changes at most this often). */
const TTL_MS = 300_000;


/** The gap of the active emergencies, by district (the "gap" measure of /map). */
export async function activeGap(): Promise<{ gap: Record<string, GapValue>; titles: string[] }> {
  const list = await publicGet<{ items: EmergencySummary[] }>('/emergencies');
  // An active emergency with nothing delivered or promised has no gap to show, only its need (lib/gap).
  const active = list.items.filter((e) => e.status !== 'closed' && !isUnrecorded(e.totals));
  const grids = await Promise.all(
    active.map(async (e) => ({ slug: e.slug, title: e.title, rows: (await publicGet<GridResponse>(`/emergencies/${encodeURIComponent(e.slug)}/grid`)).rows })),
  );
  return { gap: gapValues(grids), titles: grids.map((g) => g.title) };
}

export interface MapModel {
  defs: MeasureDef[];
  /** Measures offered, in menu order. */
  offered: MeasureId[];
  districts: MapDistrict[];
  provinces: Record<string, string>;
  gapIn?: Record<string, { slug: string; title: string }>;
}

/** District figures for the map, with the gap written in when the set offers it. */
export function mapModel(context: ContextDistricts, set: MapSet, gap?: Record<string, GapValue> | null): MapModel {
  const defs = measureDefs({
    needsYear: context.needsYear,
    displacementFirst: context.displacement?.firstYear ?? null,
    displacementLatest: context.displacement?.latestYear ?? null,
  });
  const hasGap = !!gap && Object.keys(gap).length > 0;
  const offered = MAP_SET_MEASURES[set].filter((m) => m !== 'gap' || hasGap);
  const districts = mapDistricts(context.items, offered);
  let gapIn: MapModel['gapIn'];
  if (hasGap && offered.includes('gap')) {
    gapIn = {};
    for (const d of districts) {
      const g = gap![d.pcode];
      d.v.gap = g ? g.pct : null;
      if (g) {
        d.gapIn = { slug: g.slug, title: g.title };
        gapIn[d.pcode] = d.gapIn;
      }
    }
  }
  const provinces: Record<string, string> = {};
  for (const d of context.items) provinces[d.provincePcode] = d.provinceName;
  return { defs, offered, districts, provinces, gapIn };
}

/** Outlines projected into the SVG, and a frame for each province. */
export function projectOutlines(geo: GeoCollection): Pick<CountryMapPayload, 'width' | 'height' | 'shapes' | 'provinceViews'> {
  const { project, height } = projectFeatures({ type: 'FeatureCollection', features: [] }, MAP_WIDTH, { fitTo: geo.features, padding: 8 });
  const shapes: CountryShape[] = [];
  const boxes = new Map<string, [number, number, number, number][]>();
  for (const f of geo.features) {
    const pcode = String(f.properties?.pcode ?? '');
    const d = compactPath(f.geometry, project);
    if (!pcode || !d) continue;
    shapes.push({ id: pcode, d });
    const prov = pcode.slice(0, 4);
    boxes.set(prov, [...(boxes.get(prov) ?? []), projectedBox(f.geometry, project)]);
  }
  const provinceViews: Record<string, string> = {};
  for (const [prov, list] of boxes) provinceViews[prov] = unionViewBox(list, PROVINCE_MARGIN) ?? '';
  return { width: MAP_WIDTH, height, shapes, provinceViews };
}

const memo = new Map<string, { at: number; value: Promise<unknown> }>();

/** Reuses a value worked out in the last `ttl` ms; a failed or empty answer is not kept. */
function remember<T>(key: string, make: () => Promise<T | null>, ttl = TTL_MS): Promise<T | null> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T | null>;
  const value = make().then(
    (v) => {
      if (v === null) memo.delete(key);
      return v;
    },
    (e: unknown) => {
      memo.delete(key);
      throw e;
    },
  );
  memo.set(key, { at: Date.now(), value });
  return value;
}

/** Outlines and figures for one set (the JSON route and the SVG route). */
export function countryMapPayload(set: MapSet): Promise<CountryMapPayload | null> {
  return remember(`map:${set}`, async () => {
    const [context, geo, gap] = await Promise.all([
      publicGetOptional<ContextDistricts>('/context/districts'),
      publicGetOptional<GeoCollection>('/geo/districts.geojson?detail=low'),
      set === 'country' ? activeGap().then((g) => g.gap) : Promise.resolve(null),
    ]);
    if (!context || !geo?.features?.length) return null;
    const m = mapModel(context, set, gap);
    return {
      ...projectOutlines(geo),
      measures: m.offered,
      packed: packDistricts(m.districts, m.offered),
      provinces: m.provinces,
      ...(m.gapIn ? { gapIn: m.gapIn } : {}),
    };
  }, mapReuseMs(set));
}

/** Colours of every district for one measure (the SVG route). */
export function fillsFor(payload: CountryMapPayload, measure: MeasureId, defs: MeasureDef[]): Record<string, string> {
  const def = defs.find((d) => d.id === measure);
  if (!def) return {};
  const districts: MapDistrict[] = payload.packed.map(([pcode, , provincePcode, , values, u5]) => {
    const v: MapDistrict['v'] = {};
    payload.measures.forEach((id, i) => {
      v[id] = values[i] ?? null;
    });
    const out: MapDistrict = { pcode, name: '', province: '', provincePcode, v };
    if (u5?.length) out.u5 = u5.map((i) => payload.measures[i]!).filter(Boolean);
    return out;
  });
  return classify(def, districts).fills;
}

/** The sortable table's rows for /risk or /displacement (the table JSON route). */
export function districtTableRows(set: 'risk' | 'displacement'): Promise<SortRow[] | null> {
  return remember(`table:${set}`, async () => {
    const context = await publicGetOptional<ContextDistricts>('/context/districts');
    if (!context) return null;
    return tableRowsFrom(context, set);
  });
}

export function riskInputs(context: ContextDistricts): RiskInput[] {
  return context.items.flatMap((d) => (d.risk ? [{ pcode: d.pcode, name: d.name, provinceName: d.provinceName, ...d.risk }] : []));
}

export function displacementInputs(context: ContextDistricts): DisplacementInput[] {
  return context.items.flatMap((d) => (d.displacement ? [{ pcode: d.pcode, name: d.name, provinceName: d.provinceName, ...d.displacement }] : []));
}

export function tableRowsFrom(context: ContextDistricts, set: 'risk' | 'displacement'): SortRow[] {
  return set === 'risk' ? riskInputs(context).map(riskRow) : displacementInputs(context).map(displacementRow);
}
