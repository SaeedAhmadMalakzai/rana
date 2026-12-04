// Server-side calls to the API. Public reads are cached for a minute; private reads
// carry the session from httpOnly cookies and are never cached.
import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { clockNow } from '../clock';
import { visitorHeaders } from '../bff-policy';
import { ACCESS_COOKIE, API_TIMEOUT_MS, API_URL, BFF_CLIENT_HEADER, BFF_SECRET, BFF_SECRET_HEADER, IS_PRODUCTION, PUBLIC_REVALIDATE_S, TRUST_PROXY } from '../config';
import { ApiError, readProblem, unreachableProblem } from './problem';
import type { Me, Meta, SourcesResponse } from './types';

export const PUBLIC_TAG = 'public-data';

async function request(path: string, init: RequestInit & { next?: { revalidate?: number; tags?: string[] } }): Promise<Response> {
  try {
    return await fetch(`${API_URL}${path}`, { ...init, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  } catch {
    throw new ApiError(unreachableProblem());
  }
}

/**
 * Headers of a page read. The shared secret, with no visitor named, tells the API this is the web
 * server reading for a page it keeps for a minute; the API counts those in one budget of their own
 * instead of against this server's address (apps/api common/http.ts isWebServerRead).
 */
function pageReadHeaders(): Record<string, string> {
  return BFF_SECRET ? { accept: 'application/json', [BFF_SECRET_HEADER]: BFF_SECRET } : { accept: 'application/json' };
}

/** Public GET, cached for PUBLIC_REVALIDATE_S and tagged so writes can refresh it. */
export async function publicGet<T>(path: string): Promise<T> {
  const res = await request(path, {
    headers: pageReadHeaders(),
    next: { revalidate: PUBLIC_REVALIDATE_S, tags: [PUBLIC_TAG] },
  });
  if (!res.ok) throw new ApiError(await readProblem(res));
  return (await res.json()) as T;
}

/** Public GET that turns a 404 into the not-found page. */
export async function publicGetOr404<T>(path: string): Promise<T> {
  try {
    return await publicGet<T>(path);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
}

/** Like publicGet but returns null on any failure (for optional page parts). */
export async function publicGetOptional<T>(path: string): Promise<T | null> {
  try {
    return await publicGet<T>(path);
  } catch {
    return null;
  }
}

/**
 * Public GET for an address the visitor chose: a date range, a search text. There is no end to
 * such addresses, so these reads are counted against the visitor at the API, as the BFF's are, and
 * are not kept in this server's cache. Counted with the page reads above, one visitor asking for
 * ever new ranges would use up the budget every other visitor's pages share.
 */
export async function visitorGet<T>(path: string): Promise<T> {
  const named = visitorHeaders((await headers()).get('x-forwarded-for'), {
    trustProxy: TRUST_PROXY,
    isProduction: IS_PRODUCTION,
    secret: BFF_SECRET,
    secretHeader: BFF_SECRET_HEADER,
    clientHeader: BFF_CLIENT_HEADER,
  });
  const res = await request(path, { headers: { accept: 'application/json', ...named }, cache: 'no-store' });
  if (!res.ok) throw new ApiError(await readProblem(res));
  return (await res.json()) as T;
}

/** Like visitorGet but returns null on any failure (for optional page parts). */
export async function visitorGetOptional<T>(path: string): Promise<T | null> {
  try {
    return await visitorGet<T>(path);
  } catch {
    return null;
  }
}

export const getMeta = cache(async (): Promise<Meta | null> => publicGetOptional<Meta>('/meta'));

/** Every external source with the date of its newest record and of the last check; null when the API cannot be reached. */
export const getSources = cache(async (): Promise<SourcesResponse | null> => publicGetOptional<SourcesResponse>('/sources'));

/** "Now" for day counts and relative times: the demo day while showing demo data (decision 10). */
export function referenceNow(meta: Meta | null): string {
  return clockNow(meta);
}

async function currentPath(): Promise<string> {
  const h = await headers();
  return h.get('x-rl-path') ?? '/workspace';
}

/** Authenticated GET from a server component. Sends the user to sign in when the session is gone. */
export async function authedGet<T>(path: string): Promise<T> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) redirect(`/sign-in?next=${encodeURIComponent(await currentPath())}`);
  const res = await request(path, {
    headers: { accept: 'application/json', authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (res.status === 401) redirect(`/sign-in?next=${encodeURIComponent(await currentPath())}`);
  if (!res.ok) throw new ApiError(await readProblem(res));
  return (await res.json()) as T;
}

/** Authenticated GET returning null instead of throwing (403/404/unavailable parts). */
export async function authedGetOptional<T>(path: string): Promise<T | null> {
  try {
    return await authedGet<T>(path);
  } catch (e) {
    if (e instanceof ApiError) return null;
    throw e; // redirects and notFound propagate
  }
}

/** The signed-in user, or null. Cached for the request. */
export const getSession = cache(async (): Promise<Me | null> => {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return null;
  try {
    const res = await request('/me', {
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as Me;
  } catch {
    return null;
  }
});
