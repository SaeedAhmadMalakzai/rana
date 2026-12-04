// BFF proxy: the browser calls /bff/<path>, the server attaches the session from
// httpOnly cookies and forwards to the API at /v1/<path>. Tokens never reach the browser.
import { revalidateTag } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { unreachableProblem } from '@/lib/api/problem';
import { applyCookies, forbiddenOrigin, forwardedHeaders, isSameOrigin, problemJson } from '@/lib/bff';
import { isBlockedPath, scrubPayload } from '@/lib/bff-policy';
import { clearedCookies, refreshSession, sessionCookies, type CookieSpec } from '@/lib/auth/tokens';
import { ACCESS_COOKIE, API_URL, IS_PRODUCTION, PERSIST_COOKIE, REFRESH_COOKIE } from '@/lib/config';
import { PUBLIC_TAG } from '@/lib/api/server';

export const dynamic = 'force-dynamic';

// Upload/CSV limits in the contract are 8 MB and 2 MB; refuse anything far above early.
const MAX_BODY_BYTES = 9 * 1024 * 1024;
const PASS_RESPONSE_HEADERS = ['content-type', 'content-disposition', 'etag', 'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset', 'retry-after'];

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const { path } = await ctx.params;
  const joined = path.map(encodeURIComponent).join('/');
  // Session endpoints have their own handlers; never proxy them, whatever the case (SEC-17).
  if (isBlockedPath(path)) {
    return problemJson({ type: 'about:blank', title: 'Not found', status: 404, code: 'not_found' });
  }

  const target = `${API_URL}/${joined}${req.nextUrl.search}`;
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  let body: ArrayBuffer | undefined;
  if (hasBody) {
    const len = Number(req.headers.get('content-length') ?? '0');
    if (len > MAX_BODY_BYTES) {
      return problemJson({ type: 'about:blank', title: 'The file is too large', status: 413, code: 'payload_too_large' });
    }
    body = await req.arrayBuffer();
  }

  const baseHeaders: Record<string, string> = { accept: req.headers.get('accept') ?? 'application/json', ...forwardedHeaders(req) };
  const contentType = req.headers.get('content-type');
  if (contentType && hasBody) baseHeaders['content-type'] = contentType;
  const ifNoneMatch = req.headers.get('if-none-match');
  if (ifNoneMatch) baseHeaders['if-none-match'] = ifNoneMatch;

  const send = (token: string | undefined) =>
    fetch(target, {
      method: req.method,
      headers: token ? { ...baseHeaders, authorization: `Bearer ${token}` } : baseHeaders,
      body,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });

  const access = req.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;
  const persist = req.cookies.get(PERSIST_COOKIE)?.value === '1';
  let newCookies: CookieSpec[] = [];

  let upstream: Response;
  try {
    upstream = await send(access);
    if (upstream.status === 401 && refresh) {
      const refreshed = await refreshSession(refresh, forwardedHeaders(req));
      if (refreshed.ok) {
        newCookies = sessionCookies(refreshed.session, persist);
        upstream = await send(refreshed.session.accessToken);
      } else if (refreshed.status === 401 || refreshed.status === 403) {
        newCookies = clearedCookies();
      }
    }
  } catch {
    return problemJson(unreachableProblem());
  }

  const headers = new Headers({ 'cache-control': 'no-store' });
  for (const h of PASS_RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  let payload: ArrayBuffer | string | null = upstream.status === 204 || upstream.status === 304 ? null : await upstream.arrayBuffer();
  // Tokens never reach browser JavaScript, and dev codes and links only from a development build (SEC-17).
  if (payload && /json/i.test(upstream.headers.get('content-type') ?? '')) {
    try {
      payload = JSON.stringify(scrubPayload(JSON.parse(new TextDecoder().decode(payload)), !IS_PRODUCTION));
    } catch {
      // Not valid JSON: pass it on as sent.
    }
  }
  const res = new NextResponse(payload, { status: upstream.status, headers });

  if (hasBody && upstream.ok) {
    // A write changed public figures: let cached public pages refresh on next view.
    revalidateTag(PUBLIC_TAG, { expire: 0 });
  }
  return applyCookies(res, newCookies);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
