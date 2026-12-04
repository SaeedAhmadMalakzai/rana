// Helpers for the BFF route handlers under /bff.
import { NextResponse, type NextRequest } from 'next/server';
import type { Problem } from './api/types';
import type { CookieSpec } from './auth/tokens';
import { allowedOrigins, visitorHeaders } from './bff-policy';
import { BFF_CLIENT_HEADER, BFF_SECRET, BFF_SECRET_HEADER, IS_PRODUCTION, SITE_URL, TRUST_PROXY } from './config';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for state-changing requests: cookies are SameSite=Lax and every mutating request must
 * come from this site's own origin (SEC-18): the configured site address, the request's own origin
 * in development, and X-Forwarded-Host only behind a trusted proxy. Production accepts https only.
 */
export function isSameOrigin(req: NextRequest): boolean {
  if (SAFE_METHODS.has(req.method)) return true;
  const origin = req.headers.get('origin');
  if (origin) {
    const allowed = allowedOrigins({
      siteUrl: SITE_URL,
      requestOrigin: req.nextUrl.origin,
      isProduction: IS_PRODUCTION,
      trustedForwardedHost: TRUST_PROXY ? req.headers.get('x-forwarded-host') : null,
    });
    return allowed.has(origin);
  }
  // Browsers always send Origin on cross-site POSTs; fall back to Fetch Metadata.
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

export function problemJson(problem: Problem): NextResponse {
  return NextResponse.json(problem, {
    status: problem.status,
    headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
  });
}

export function forbiddenOrigin(): NextResponse {
  return problemJson({
    type: 'https://relief-ledger.example/problems/forbidden',
    title: 'This request did not come from Rana',
    status: 403,
    code: 'forbidden',
  });
}

export function applyCookies(res: NextResponse, specs: CookieSpec[]): NextResponse {
  for (const c of specs) res.cookies.set(c.name, c.value, c.options);
  return res;
}

/**
 * Headers forwarded to the API so it can rate-limit each visitor (decision 5): the visitor's address
 * (never the X-Forwarded-For the visitor sent, see bff-policy clientAddress) with the shared secret that tells
 * the API this came from the BFF. Without the secret the API ignores the address.
 */
export function forwardedHeaders(req: NextRequest): Record<string, string> {
  const out = visitorHeaders(req.headers.get('x-forwarded-for'), {
    trustProxy: TRUST_PROXY,
    isProduction: IS_PRODUCTION,
    secret: BFF_SECRET,
    secretHeader: BFF_SECRET_HEADER,
    clientHeader: BFF_CLIENT_HEADER,
  });
  const ua = req.headers.get('user-agent');
  if (ua) out['user-agent'] = ua.slice(0, 300);
  return out;
}

