// Session token handling for the BFF. Tokens never reach browser JavaScript:
// they live in httpOnly cookies and are attached to API calls on the server.
import type { Session } from '../api/types';
import {
  ACCESS_COOKIE,
  API_TIMEOUT_MS,
  API_URL,
  COOKIE_SECURE,
  PERSIST_COOKIE,
  REFRESH_COOKIE,
  REFRESH_MAX_AGE_S,
} from '../config';

export interface CookieSpec {
  name: string;
  value: string;
  options: {
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'lax';
    path: string;
    maxAge?: number;
  };
}

/** Cookies that hold a session. `persist` = "Keep me signed in on this computer". */
export function sessionCookies(
  tokens: Pick<Session, 'accessToken' | 'refreshToken' | 'expiresIn'>,
  persist: boolean,
): CookieSpec[] {
  const base = { httpOnly: true, secure: COOKIE_SECURE, sameSite: 'lax' as const, path: '/' };
  const cookies: CookieSpec[] = [
    { name: ACCESS_COOKIE, value: tokens.accessToken, options: { ...base, maxAge: tokens.expiresIn } },
    {
      name: REFRESH_COOKIE,
      value: tokens.refreshToken,
      options: persist ? { ...base, maxAge: REFRESH_MAX_AGE_S } : { ...base },
    },
  ];
  cookies.push({
    name: PERSIST_COOKIE,
    value: persist ? '1' : '0',
    options: persist ? { ...base, maxAge: REFRESH_MAX_AGE_S } : { ...base },
  });
  return cookies;
}

/** Cookies that clear the session. */
export function clearedCookies(): CookieSpec[] {
  const base = { httpOnly: true, secure: COOKIE_SECURE, sameSite: 'lax' as const, path: '/', maxAge: 0 };
  return [ACCESS_COOKIE, REFRESH_COOKIE, PERSIST_COOKIE].map((name) => ({ name, value: '', options: base }));
}

/**
 * Seconds until a JWT expires, read from its payload without verifying it.
 * Only used to decide when to refresh; the API verifies every token.
 */
export function secondsUntilExpiry(jwt: string | undefined, nowMs = Date.now()): number {
  if (!jwt) return -1;
  const part = jwt.split('.')[1];
  if (!part) return -1;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    if (typeof json.exp !== 'number') return -1;
    return json.exp - Math.floor(nowMs / 1000);
  } catch {
    return -1;
  }
}

type RefreshResult = { ok: true; session: Session } | { ok: false; status: number };

interface RefreshEntry {
  promise: Promise<RefreshResult>;
  at: number;
}

// Refresh tokens rotate and reuse revokes the whole family, so concurrent refreshes
// with the same token (parallel requests after the access token expired) must share
// one API call. The map lives on globalThis so the proxy and route handlers share it.
const REFRESH_DEDUPE_MS = 15_000;
const globalStore = globalThis as unknown as { __rlRefresh?: Map<string, RefreshEntry> };
const inflight: Map<string, RefreshEntry> = (globalStore.__rlRefresh ??= new Map());

/** `forwarded`: the visitor's address and user agent (src/lib/bff.ts forwardedHeaders, decision 5). */
export function refreshSession(refreshToken: string, forwarded: Record<string, string> = {}): Promise<RefreshResult> {
  const now = Date.now();
  for (const [key, entry] of inflight) {
    if (now - entry.at > REFRESH_DEDUPE_MS) inflight.delete(key);
  }
  const existing = inflight.get(refreshToken);
  if (existing) return existing.promise;
  const promise = (async (): Promise<RefreshResult> => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: { ...forwarded, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ refreshToken }),
        cache: 'no-store',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
      if (!res.ok) return { ok: false, status: res.status };
      return { ok: true, session: (await res.json()) as Session };
    } catch {
      return { ok: false, status: 503 };
    }
  })();
  inflight.set(refreshToken, { promise, at: now });
  return promise;
}
