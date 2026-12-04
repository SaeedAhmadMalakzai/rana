// Public, read-only mirror of the API at /v1 on this site ("Base address /v1", W06).
// GET only; no cookies or tokens are forwarded, so it can never act as the signed-in user.
import { type NextRequest } from 'next/server';
import { API_TIMEOUT_MS, API_URL } from '@/lib/config';
import { unreachableProblem } from '@/lib/api/problem';
import { forwardedHeaders } from '@/lib/bff';
import { isMirrorPath } from '@/lib/bff-policy';

export const dynamic = 'force-dynamic';

const PASS_HEADERS = ['content-type', 'content-disposition', 'etag', 'cache-control', 'last-modified'];

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path } = await ctx.params;
  if (!isMirrorPath(path)) return new Response(null, { status: 404 });
  const target = `${API_URL}/${path.join('/')}${req.nextUrl.search}`;
  const headers: Record<string, string> = { accept: req.headers.get('accept') ?? '*/*' };
  const inm = req.headers.get('if-none-match');
  if (inm) headers['if-none-match'] = inm;
  // The visitor's own rate-limit bucket: only a checked address, with the BFF secret (decision 5).
  Object.assign(headers, forwardedHeaders(req));
  let upstream: Response;
  try {
    upstream = await fetch(target, { headers, cache: 'no-store', signal: AbortSignal.timeout(API_TIMEOUT_MS * 3) });
  } catch {
    return Response.json(unreachableProblem(), {
      status: 503,
      headers: { 'content-type': 'application/problem+json' },
    });
  }
  const out = new Headers();
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set('access-control-allow-origin', '*');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
