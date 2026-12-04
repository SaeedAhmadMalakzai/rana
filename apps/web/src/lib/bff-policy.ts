// Rules of the BFF proxy, kept pure so they can be unit tested (security audit SEC-17, SEC-18, decision 5).

/**
 * Session endpoints have their own handlers under /bff/auth; the generic proxy never forwards them.
 * `auth/join` (step 1, a code is mailed) goes through the proxy; every step after it (verify,
 * resend, google) has its own handler and is blocked here, as is `auth/google` (its ID token comes
 * only from the BFF's Google callback). Compared without regard to case, because the API's router
 * ignores case (SEC-17).
 */
const BLOCKED_PATH = /^auth\/(login|verify|resend|refresh|logout|google|join\/.+)(\/|$)/i;

export function isBlockedPath(segments: readonly string[]): boolean {
  // Empty segments ("auth//login") are dropped the way the API's router would.
  const path = segments.filter((s) => s !== '').join('/');
  return BLOCKED_PATH.test(path.toLowerCase());
}

/** One path segment the public /v1 mirror passes on. */
const MIRROR_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * What the public, read-only /v1 mirror passes on to the API. "internal" is the API's own housekeeping
 * (the source refresh) and is never mirrored, in any letter case, because the API's router ignores case.
 */
export function isMirrorPath(segments: readonly string[]): boolean {
  if (segments[0]?.toLowerCase() === 'internal') return false;
  return segments.every((s) => MIRROR_SEGMENT.test(s) && s !== '..' && s !== '.');
}

/** Fields that must never reach browser JavaScript through the proxy. */
const TOKEN_KEYS = new Set(['accesstoken', 'refreshtoken']);
/** Development helpers (sign-in codes, invitation links) that only a development build may pass on. */
const DEV_KEYS = new Set(['devcode', 'devlink']);
const MAX_DEPTH = 20;

/** A copy of a JSON answer without tokens, and without dev codes and links unless `keepDev`. */
export function scrubPayload(value: unknown, keepDev: boolean, depth = 0): unknown {
  if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => scrubPayload(v, keepDev, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const key = k.toLowerCase();
    if (TOKEN_KEYS.has(key)) continue;
    if (!keepDev && DEV_KEYS.has(key)) continue;
    out[k] = scrubPayload(v, keepDev, depth + 1);
  }
  return out;
}

export interface OriginPolicy {
  /** The configured public address of the site (NEXT_PUBLIC_SITE_URL). */
  siteUrl: string;
  /** The origin of this request as the server sees it (used only outside production). */
  requestOrigin: string;
  isProduction: boolean;
  /** X-Forwarded-Host, read only when a trusted proxy sets it (WEB_TRUST_PROXY=true). */
  trustedForwardedHost: string | null;
}

/** The origins a state-changing request may come from (SEC-18). */
export function allowedOrigins(p: OriginPolicy): Set<string> {
  const allowed = new Set<string>();
  const add = (url: string) => {
    try {
      const o = new URL(url).origin;
      if (!p.isProduction || o.startsWith('https://')) allowed.add(o);
    } catch {
      // not a URL: ignore
    }
  };
  add(p.siteUrl);
  if (!p.isProduction) add(p.requestOrigin);
  if (p.trustedForwardedHost && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(p.trustedForwardedHost)) {
    add(`https://${p.trustedForwardedHost}`);
    if (!p.isProduction) add(`http://${p.trustedForwardedHost}`);
  }
  return allowed;
}

/**
 * The visitor's address for the API's rate limits (decision 5). Behind a trusted proxy it is the last
 * address that proxy added to X-Forwarded-For; without one, only development passes on what Next.js
 * recorded (a visitor could have written it). Returns null when there is nothing trustworthy.
 */
export function clientAddress(xForwardedFor: string | null, opts: { trustProxy: boolean; isProduction: boolean }): string | null {
  if (!xForwardedFor) return null;
  if (!opts.trustProxy && opts.isProduction) return null;
  const parts = xForwardedFor
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const last = parts[parts.length - 1];
  if (!last || last.length > 64 || !/^[0-9a-f:.]+$/i.test(last)) return null;
  return last;
}

/**
 * Headers that name a visitor to the API: the address, twice, and the shared secret that makes the
 * API believe it. X-Forwarded-For is what the API read first; a host between this server and the
 * API (Vercel) replaces it, so the address also travels in a header of our own. Empty when there is
 * no secret or no trustworthy address: the API then counts the request against this server.
 */
export function visitorHeaders(
  xForwardedFor: string | null,
  opts: { trustProxy: boolean; isProduction: boolean; secret: string; secretHeader: string; clientHeader: string },
): Record<string, string> {
  const ip = clientAddress(xForwardedFor, opts);
  if (!ip || !opts.secret) return {};
  return { 'x-forwarded-for': ip, [opts.clientHeader]: ip, [opts.secretHeader]: opts.secret };
}
