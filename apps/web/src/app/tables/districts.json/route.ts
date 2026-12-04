// The sortable district tables' rows for the browser (22 Nov 2026, later): /risk and /displacement
// render only the rows in view; the full table comes from here when a reader sorts, filters or
// asks for more (?set=risk|displacement). Rows are the same pre-formatted text the server renders.
import { NextResponse, type NextRequest } from 'next/server';
import { districtTableRows } from '@/lib/country-map-data';

export const dynamic = 'force-dynamic';

const CACHE = 'public, max-age=300, stale-while-revalidate=3600';

export async function GET(req: NextRequest): Promise<Response> {
  const set = req.nextUrl.searchParams.get('set');
  if (set !== 'risk' && set !== 'displacement') return NextResponse.json({ title: 'Unknown table' }, { status: 404 });
  try {
    const rows = await districtTableRows(set);
    if (!rows) return NextResponse.json({ title: 'The table is not available right now' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json({ rows }, { headers: { 'Cache-Control': CACHE } });
  } catch {
    return NextResponse.json({ title: 'The table is not available right now' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
