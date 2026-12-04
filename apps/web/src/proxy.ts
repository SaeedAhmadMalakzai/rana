// Runs before signed-in pages and the sign-in pages: keeps the session fresh, sends visitors without
// one to sign in, and gives every response its own script nonce (SEC-19, src/lib/csp.ts).
// Roles are checked again by each layout with GET /me; the API enforces them on every call.
import { NextResponse, type NextRequest } from 'next/server';
import { secondsUntilExpiry, refreshSession, sessionCookies, clearedCookies } from '@/lib/auth/tokens';
import { forwardedHeaders } from '@/lib/bff';
import { ACCESS_COOKIE, IS_PRODUCTION, PERSIST_COOKIE, REFRESH_COOKIE } from '@/lib/config';
import { newNonce, nonceCsp } from '@/lib/csp';

/** Refresh a little before the access token runs out so a page never starts with a dead token. */
const REFRESH_LEEWAY_S = 30;

const PROTECTED = [/^\/workspace(\/|$)/, /^\/coordination(\/|$)/, /^\/account(\/|$)/, /^\/notifications(\/|$)/];

/** Public although under /account: the App Store and Play link here for people who are signed out. */
const PUBLIC_UNDER_PROTECTED = [/^\/account\/delete\/?$/];

function isProtected(path: string): boolean {
  return PROTECTED.some((re) => re.test(path)) && !PUBLIC_UNDER_PROTECTED.some((re) => re.test(path));
}

function isPrefetch(req: NextRequest): boolean {
  return (
    req.headers.get('next-router-prefetch') === '1' ||
    req.headers.get('purpose') === 'prefetch' ||
    req.headers.get('sec-purpose')?.includes('prefetch') === true
  );
}

function withCookie(cookieHeader: string | null, name: string, value: string): string {
  const parts = (cookieHeader ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith(`${name}=`));
  parts.push(`${name}=${value}`);
  return parts.join('; ');
}

export async function proxy(req: NextRequest): Promise<NextResponse> {
  const path = req.nextUrl.pathname;
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-rl-path', `${path}${req.nextUrl.search}`);
  // Next.js reads the nonce from this request header and puts it on every script it renders.
  const policy = nonceCsp(newNonce(), !IS_PRODUCTION);
  requestHeaders.set('content-security-policy', policy);
  const pass = (): NextResponse => {
    const res = NextResponse.next({ request: { headers: requestHeaders } });
    res.headers.set('content-security-policy', policy);
    return res;
  };

  const access = req.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;
  const needsRefresh = !!refresh && (!access || secondsUntilExpiry(access) < REFRESH_LEEWAY_S);

  if (needsRefresh && refresh && !isPrefetch(req)) {
    const result = await refreshSession(refresh, forwardedHeaders(req));
    if (result.ok) {
      const persist = req.cookies.get(PERSIST_COOKIE)?.value === '1';
      requestHeaders.set('cookie', withCookie(req.headers.get('cookie'), ACCESS_COOKIE, result.session.accessToken));
      const res = pass();
      for (const c of sessionCookies(result.session, persist)) res.cookies.set(c.name, c.value, c.options);
      return res;
    }
    if (result.status === 401 || result.status === 403) {
      // The refresh token is dead (expired, revoked or reused): end the session cleanly.
      if (isProtected(path)) {
        const url = new URL('/sign-in', req.url);
        url.searchParams.set('next', `${path}${req.nextUrl.search}`);
        url.searchParams.set('expired', '1');
        const res = NextResponse.redirect(url);
        for (const c of clearedCookies()) res.cookies.set(c.name, c.value, c.options);
        return res;
      }
      const res = pass();
      for (const c of clearedCookies()) res.cookies.set(c.name, c.value, c.options);
      return res;
    }
    // API unreachable: carry on; the page shows its unavailable state.
  }

  if (isProtected(path) && !access && !refresh) {
    const url = new URL('/sign-in', req.url);
    url.searchParams.set('next', `${path}${req.nextUrl.search}`);
    return NextResponse.redirect(url);
  }

  return pass();
}

export const config = {
  matcher: ['/workspace/:path*', '/coordination/:path*', '/account/:path*', '/notifications/:path*', '/sign-in/:path*'],
};
