// Server and build configuration from the environment. No secrets live here.

export const API_URL = (process.env.RL_API_URL ?? 'http://localhost:4600/v1').replace(/\/$/, '');

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3600').replace(/\/$/, '');

export const IS_PRODUCTION = process.env.NODE_ENV === 'production';

/**
 * Session cookies are Secure unless explicitly disabled for plain-http LAN testing in development.
 * A production server refuses to start with COOKIE_SECURE=false (src/instrumentation.ts, SEC-18).
 */
export const COOKIE_SECURE = process.env.COOKIE_SECURE !== 'false';

/**
 * `__Host-` cookies are bound to this exact host, over https, for the whole path (SEC-18). Browsers
 * refuse the prefix without Secure, so plain-http LAN testing keeps the bare names.
 */
const COOKIE_PREFIX = COOKIE_SECURE ? '__Host-' : '';
export const ACCESS_COOKIE = `${COOKIE_PREFIX}rl_at`;
export const REFRESH_COOKIE = `${COOKIE_PREFIX}rl_rt`;
/** Marks a "keep me signed in" session so a rotated refresh cookie keeps its 30-day life. */
export const PERSIST_COOKIE = `${COOKIE_PREFIX}rl_keep`;
/** Sign in with Google: one attempt (state, PKCE verifier, nonce) between /bff/auth/google/start and the callback. */
export const GOOGLE_FLOW_COOKIE = `${COOKIE_PREFIX}rl_google`;
/** Sign in with Google: the one-time join token for someone without an account, until the join form is sent. */
export const GOOGLE_JOIN_COOKIE = `${COOKIE_PREFIX}rl_gjoin`;

/**
 * Set to true only when a reverse proxy in front of the web server sets X-Forwarded-For and
 * X-Forwarded-Host itself (SEC-18, decision 5). Otherwise both headers could come from the visitor.
 */
export const TRUST_PROXY = process.env.WEB_TRUST_PROXY === 'true';

export const REFRESH_MAX_AGE_S = 30 * 24 * 60 * 60;

/** Public pages are regenerated at most once a minute (the API also says max-age=60). */
export const PUBLIC_REVALIDATE_S = 60;

/** Timeout for every server-side call to the API. */
export const API_TIMEOUT_MS = 10_000;

/**
 * Shared secret the BFF sends with the visitor's address so the API trusts that address (decision 5).
 * Server-only (no NEXT_PUBLIC_ prefix); the same value and name as TRUSTED_PROXY_SECRET in the API's
 * environment, sent in the header the API reads (apps/api common/http.ts PROXY_SECRET_HEADER).
 */
export const BFF_SECRET = process.env.TRUSTED_PROXY_SECRET ?? '';
export const BFF_SECRET_HEADER = 'x-rl-proxy-secret';
/** The visitor's address for the API, in a header a host between this site and the API does not rewrite (apps/api common/http.ts PROXY_CLIENT_HEADER). */
export const BFF_CLIENT_HEADER = 'x-rl-client-ip';

/**
 * Shared secret for the API's source refresh (GET /v1/internal/refresh). Server-only; the same value
 * as CRON_SECRET in the API's environment. Empty: this site never asks for a refresh, and the API's
 * own timer or scheduler does the work alone.
 */
export const CRON_SECRET = process.env.CRON_SECRET ?? '';
