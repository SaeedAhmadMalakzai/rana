// The whole-country map, server side (22 Nov 2026; lighter since the later pass). The page carries
// only a preview: the map as an image, the colour keys, the top of the ranked list and the chosen
// district. The browser fetches the outlines and every district's figures from /maps/country.json
// when the map comes near the screen (lib/country-map-data.ts). Used by /risk, /displacement and
// the "Whole country" view of /map, each with its own measures.
import type { ContextDistricts } from '@/lib/api/types';
import { findPlaces, parseMapState, type GapValue, type MeasureId } from '@/lib/choropleth';
import { mapImageUrl, mapPreview } from '@/lib/country-map';
import { countryMapPayload, mapModel, type MapSet } from '@/lib/country-map-data';
import { CountryMap } from './CountryMap';

type Search = Record<string, string | string[] | undefined>;

interface CountryMapSectionProps {
  context: ContextDistricts | null;
  /** Which page's measures (lib/country-map-data MAP_SET_MEASURES). */
  set: MapSet;
  defaultMeasure: MeasureId;
  searchParams: Search;
  /** Page path. */
  action: string;
  /** Parameters the page needs kept (e.g. view=country on /map). */
  keep?: Record<string, string>;
  /** The gap measure, when offered. */
  gap?: Record<string, GapValue>;
  id?: string;
}

const MAP_KEYS = new Set(['measure', 'district', 'province', 'find', 'list']);

export async function CountryMapSection({ context, set, defaultMeasure, searchParams, action, keep = {}, gap, id = 'country-map' }: CountryMapSectionProps) {
  // The outlines are worked out once per five minutes and shared with the JSON and image routes;
  // the page only needs the frame's size from them.
  const payload = context ? await countryMapPayload(set).catch(() => null) : null;
  if (!context || !payload) {
    return <p className="note">The country map is not available right now. The district table below has the same figures.</p>;
  }

  const model = mapModel(context, set, gap);
  const { defs, offered, districts, provinces } = model;
  const measureList = offered.map((m) => defs.find((d) => d.id === m)!).filter(Boolean);

  const fallback = offered.includes(defaultMeasure) ? defaultMeasure : offered[0]!;
  const state = parseMapState(searchParams, offered, fallback);
  const findText = typeof searchParams.find === 'string' ? searchParams.find.slice(0, 60) : '';
  const hit = findText ? findPlaces(findText, districts, 1)[0] : undefined;
  if (hit?.kind === 'district') state.district = hit.code;
  if (hit?.kind === 'province') {
    state.province = hit.code;
    state.district = null;
  }
  if (state.province && !provinces[state.province]) state.province = null;
  if (state.district && !districts.some((d) => d.pcode === state.district)) state.district = null;
  const listAll = searchParams.list === 'all';

  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(searchParams)) if (typeof v === 'string' && !MAP_KEYS.has(k)) query.set(k, v);

  return (
    <CountryMap
      id={id}
      set={set}
      width={payload.width}
      height={payload.height}
      preview={mapPreview(measureList, districts, provinces, state, listAll)}
      imageUrl={mapImageUrl(set, state)}
      measures={measureList}
      defaultMeasure={fallback}
      initial={state}
      listAll={listAll}
      action={action}
      query={query.toString()}
      keep={keep}
    />
  );
}
