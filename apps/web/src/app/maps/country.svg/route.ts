// The whole-country map as an image (22 Nov 2026, later): what pages show before the browser has
// the full map data, and the map without JavaScript. Same outlines and colours as the interactive
// map (lib/choropleth classify). ?set=&measure=&province=&district=, all validated; nothing from
// the request is written into the SVG except checked codes. Cacheable.
import type { NextRequest } from 'next/server';
import { measureDefs, parseMapState } from '@/lib/choropleth';
import { mapCacheControl } from '@/lib/country-map';
import { countryMapPayload, fillsFor, isMapSet } from '@/lib/country-map-data';
import { INK, MAP_NONE, PAPER } from '@/lib/palette';

export const dynamic = 'force-dynamic';

/** Districts outside the province in view are drawn faint, as on the interactive map. */
const DIM = 0.32;

function notAvailable(status: number): Response {
  return new Response('Map not available', { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export async function GET(req: NextRequest): Promise<Response> {
  const sp = req.nextUrl.searchParams;
  const set = sp.get('set');
  if (!isMapSet(set)) return notAvailable(404);
  let payload;
  try {
    payload = await countryMapPayload(set);
  } catch {
    return notAvailable(503);
  }
  if (!payload) return notAvailable(503);
  const state = parseMapState(
    { measure: sp.get('measure') ?? undefined, district: sp.get('district') ?? undefined, province: sp.get('province') ?? undefined },
    payload.measures,
    payload.measures[0]!,
  );
  // Years only change the labels, not the colours.
  const defs = measureDefs({ needsYear: null, displacementFirst: null, displacementLatest: null });
  const fills = fillsFor(payload, state.measure, defs);
  const province = state.province && payload.provinceViews[state.province] ? state.province : null;
  const viewBox = (province && payload.provinceViews[province]) || `0 0 ${payload.width} ${payload.height}`;
  const paths = payload.shapes
    .map((s) => {
      const faint = province && !s.id.startsWith(province) ? ` opacity="${DIM}"` : '';
      return `<path d="${s.d}" fill="${fills[s.id] ?? MAP_NONE}"${faint} vector-effect="non-scaling-stroke"/>`;
    })
    .join('');
  const chosen = state.district ? payload.shapes.find((s) => s.id === state.district) : undefined;
  const outline = chosen
    ? `<path d="${chosen.d}" fill="none" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${payload.width}" height="${payload.height}"><g stroke="${PAPER}" stroke-width="0.6" stroke-linejoin="round">${paths}</g>${outline}</svg>`;
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': mapCacheControl(set) } });
}
