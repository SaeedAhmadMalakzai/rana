// Sign in with Google (2026-11-21): the OAuth 2.0 authorization-code flow with PKCE (S256), state
// and nonce, run by the BFF so no Google script runs on our pages and the CSP stays strict. Pure
// helpers, unit tested; the route handlers under /bff/auth/google read the settings
// (google-config.ts) and pass them in. Tokens and the client secret are never logged.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Me } from '../api/types';
import { waitsForApproval } from '../roles';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Registered with Google for each site address (dev and the public test site). */
export const CALLBACK_PATH = '/bff/auth/google/callback';
/** How long the person may stay at Google before the flow cookie lapses. */
export const FLOW_MAX_AGE_S = 10 * 60;
const TOKEN_TIMEOUT_MS = 10_000;

export interface GoogleSettings {
  clientId: string;
  clientSecret: string;
  /** `${NEXT_PUBLIC_SITE_URL}/bff/auth/google/callback` */
  redirectUri: string;
  authUrl: string;
  tokenUrl: string;
}

/** One sign-in attempt, kept in an httpOnly cookie between /start and /callback. */
export interface GoogleFlow {
  state: string;
  /** PKCE code verifier (RFC 7636): 43 characters. */
  verifier: string;
  nonce: string;
  /** Where to go after signing in (already checked by safeNext). */
  next: string | null;
  /** "Keep me signed in on this computer" was ticked. */
  keep: boolean;
}

/** What the join form needs after Google proved the mailbox; the token stays in an httpOnly cookie. */
export interface GoogleJoin {
  token: string;
  email: string;
  name: string | null;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const JOIN_TOKEN_RE = /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{20,100}$/;

export const urlToken = (): string => randomBytes(32).toString('base64url');

export function newFlow(opts: { next: string | null; keep: boolean }): GoogleFlow {
  return { state: urlToken(), verifier: urlToken(), nonce: urlToken(), next: opts.next, keep: opts.keep };
}

/** PKCE S256: base64url(SHA-256(verifier)). */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

export function authorizeUrl(flow: GoogleFlow, s: Pick<GoogleSettings, 'clientId' | 'redirectUri' | 'authUrl'>): string {
  const u = new URL(s.authUrl);
  u.search = new URLSearchParams({
    client_id: s.clientId,
    redirect_uri: s.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: pkceChallenge(flow.verifier),
    code_challenge_method: 'S256',
    // On a shared computer the person chooses the account instead of being signed in silently.
    prompt: 'select_account',
  }).toString();
  return u.toString();
}

const encode = (v: unknown): string => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');

function decode(value: string | undefined): Record<string, unknown> | null {
  if (!value || value.length > 2000 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const v: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const encodeFlow = (f: GoogleFlow): string => encode({ s: f.state, v: f.verifier, n: f.nonce, x: f.next, k: f.keep ? 1 : 0 });

export function decodeFlow(value: string | undefined): GoogleFlow | null {
  const v = decode(value);
  if (!v) return null;
  const { s, v: verifier, n, x, k } = v;
  if (typeof s !== 'string' || !TOKEN_RE.test(s) || typeof verifier !== 'string' || !TOKEN_RE.test(verifier) || typeof n !== 'string' || !TOKEN_RE.test(n)) return null;
  if (x !== null && (typeof x !== 'string' || !x.startsWith('/') || x.length > 2000)) return null;
  return { state: s, verifier, nonce: n, next: x, keep: k === 1 };
}

export const encodeJoin = (j: GoogleJoin): string => encode({ t: j.token, e: j.email, n: j.name });

export function decodeJoin(value: string | undefined): GoogleJoin | null {
  const v = decode(value);
  if (!v) return null;
  const { t, e, n } = v;
  if (typeof t !== 'string' || !JOIN_TOKEN_RE.test(t) || typeof e !== 'string' || e.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(e)) return null;
  return { token: t, email: e, name: typeof n === 'string' && n.length <= 120 ? n : null };
}

/** Constant-time comparison of the state Google sent back with the one in the cookie. */
export function sameState(a: string | null, b: string): boolean {
  if (!a) return false;
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export type TokenExchange = { ok: true; idToken: string } | { ok: false; reason: 'failed' | 'unavailable' };

/** Trades the authorization code for Google's ID token (back channel, client secret, PKCE verifier). */
export async function exchangeCode(s: GoogleSettings, code: string, verifier: string, fetchImpl: typeof fetch = fetch): Promise<TokenExchange> {
  let res: Response;
  try {
    res = await fetchImpl(s.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        client_id: s.clientId,
        client_secret: s.clientSecret,
        redirect_uri: s.redirectUri,
      }).toString(),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (!res.ok) return { ok: false, reason: res.status >= 500 ? 'unavailable' : 'failed' };
  const body = (await res.json().catch(() => null)) as { id_token?: unknown } | null;
  const idToken = body?.id_token;
  if (typeof idToken !== 'string' || idToken.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(idToken)) return { ok: false, reason: 'failed' };
  return { ok: true, idToken };
}

/** An authorization code as Google sends it back (printable, no spaces). */
export const isAuthCode = (v: string | null): v is string => v !== null && /^[\x21-\x7e]{1,2048}$/.test(v);

/** Where a signed-in person goes: the pending page while a coordinator decides, else `next` or their start page. */
export function afterSignInPath(s: Pick<Me, 'user' | 'org'>, next: string | null): string {
  if (waitsForApproval(s)) return '/sign-in/pending';
  if (next) return next;
  return s.user.role === 'coordinator' || s.user.role === 'admin' ? '/coordination/verification' : '/workspace';
}

/** Messages for /sign-in?google=<key>; the key is the only thing the address carries. */
export const GOOGLE_NOTICES = {
  cancelled: 'Signing in with Google was cancelled. Try again, or sign in with your password.',
  failed: 'Signing in with Google did not work. Try again, or sign in with your password.',
  expired: 'The Google sign-in took too long or was opened in another browser. Try again.',
  unverified: 'Google has not confirmed this email address. Confirm it with Google, or sign in with your password.',
  linked: 'This account is linked to a different Google account, or this Google account belongs to another Rana account. Use the right Google account, or sign in with your password.',
  inactive: 'This account is not active. Ask your organisation administrator.',
  busy: 'Too many attempts. Sign-in may be paused for a few minutes, or the daily limit for requests to join is reached. Try again later.',
  unavailable: 'Google or Rana could not be reached. Try again in a moment.',
  off: 'Signing in with Google is not available here. Sign in with your password.',
} as const;

export type GoogleNoticeKey = keyof typeof GOOGLE_NOTICES;

export function isGoogleNoticeKey(v: string | undefined): v is GoogleNoticeKey {
  return v !== undefined && Object.prototype.hasOwnProperty.call(GOOGLE_NOTICES, v);
}

/** The notice for a refusal by the API (POST /auth/google). */
export function noticeForProblem(p: { status: number; code?: string; errors?: { field: string }[] }): GoogleNoticeKey {
  if (p.status === 401) return p.errors?.some((e) => e.field === 'email') ? 'unverified' : 'failed';
  if (p.status === 403) return 'inactive';
  if (p.status === 409) return 'linked';
  if (p.status === 429) return 'busy';
  if (p.status === 404) return 'off';
  if (p.status === 0 || p.status >= 500) return 'unavailable';
  return 'failed';
}
