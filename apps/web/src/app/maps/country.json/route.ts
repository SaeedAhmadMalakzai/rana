// Whole-country map data for the browser (22 Nov 2026, later): projected outlines and packed
// district figures for one page's measures (?set=risk|displacement|country). Public data only
// (the same figures the pages show; small counts already suppressed by the API); cacheable.
import { NextResponse, type NextRequest } from 'next/server';
import { mapCacheControl } from '@/lib/country-map';
import { countryMapPayload, isMapSet } from '@/lib/country-map-data';

export const dynamic = 'force-dynamic';


export async function GET(req: NextRequest): Promise<Response> {
  const set = req.nextUrl.searchParams.get('set');
  if (!isMapSet(set)) return NextResponse.json({ title: 'Unknown map' }, { status: 404 });
  try {
    const payload = await countryMapPayload(set);
    if (!payload) return NextResponse.json({ title: 'The map is not available right now' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json(payload, { headers: { 'Cache-Control': mapCacheControl(set) } });
  } catch {
    return NextResponse.json({ title: 'The map is not available right now' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
