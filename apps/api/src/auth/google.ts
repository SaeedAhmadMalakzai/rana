import { Injectable } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../config/env';

/**
 * Sign in with Google (2026-11-21). The web server runs the OAuth authorization-code flow with
 * PKCE and sends the ID token it received from Google's token endpoint here; the API checks it
 * against Google's published keys before trusting the email in it.
 */

/** Both spellings Google uses for `iss` (https://developers.google.com/identity/openid-connect/openid-connect#validatinganidtoken). */
export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
/** Clock difference allowed between Google and this server when checking `exp` and `iat`. */
export const GOOGLE_CLOCK_TOLERANCE_S = 60;

export interface GoogleIdentity {
  /** Google's stable account id (`sub`). */
  sub: string;
  /** Lower-cased; Google has confirmed the person controls it (`email_verified`). */
  email: string;
  /** Display name, one line, or null when Google sent none. */
  name: string | null;
}

/** Why a token was refused: `unavailable` means Google's keys could not be fetched (try again). */
export type GoogleCheckFailure = 'invalid' | 'nonce' | 'unverified_email' | 'unavailable';
export type GoogleCheck = { ok: true; identity: GoogleIdentity } | { ok: false; reason: GoogleCheckFailure };

const EMAIL_RE = /^[^@\s]+@[^@\s]+$/;
const SUB_RE = /^[\x21-\x7e]{1,255}$/;

function sameText(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function oneLineName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return s || null;
}

/** jose errors carry an ERR_J… code; anything else (a failed fetch) means the keys were not reachable. */
function failureOf(err: unknown): GoogleCheckFailure {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') return 'unavailable';
  return code === 'ERR_JWKS_TIMEOUT' || code === 'ERR_JWKS_INVALID' ? 'unavailable' : 'invalid';
}

/**
 * Checks a Google ID token: RS256 signature by one of `keys`, `iss` (accounts.google.com), `aud`
 * (one of our client ids; with several audiences `azp` must be ours too), `exp` and `iat` (60 s
 * tolerance), the `nonce` the web server sent with the authorization request, and
 * `email_verified`. Never throws.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  opts: { keys: JWTVerifyGetKey; audience: string[]; nonce: string; currentDate?: Date },
): Promise<GoogleCheck> {
  if (opts.audience.length === 0) return { ok: false, reason: 'invalid' };
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(idToken, opts.keys, {
      issuer: GOOGLE_ISSUERS,
      audience: opts.audience,
      algorithms: ['RS256'],
      clockTolerance: GOOGLE_CLOCK_TOLERANCE_S,
      // Google's ID tokens live one hour; this also refuses an `iat` in the future.
      maxTokenAge: '1h',
      requiredClaims: ['sub', 'exp', 'iat'],
      currentDate: opts.currentDate,
    }));
  } catch (err) {
    return { ok: false, reason: failureOf(err) };
  }
  if (Array.isArray(payload.aud) && payload.aud.length > 1 && !(typeof payload.azp === 'string' && opts.audience.includes(payload.azp))) {
    return { ok: false, reason: 'invalid' };
  }
  if (typeof payload.nonce !== 'string' || !sameText(payload.nonce, opts.nonce)) return { ok: false, reason: 'nonce' };
  const sub = payload.sub;
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (typeof sub !== 'string' || !SUB_RE.test(sub) || email.length > 254 || !EMAIL_RE.test(email)) return { ok: false, reason: 'invalid' };
  // Google sends a boolean; very old tokens carried the string "true".
  if (payload.email_verified !== true && payload.email_verified !== 'true') return { ok: false, reason: 'unverified_email' };
  return { ok: true, identity: { sub, email, name: oneLineName(payload.name) } };
}

/** The client ids an ID token may be issued to (GOOGLE_CLIENT_ID, comma-separated for more than one). */
export function googleAudience(): string[] {
  return (env().GOOGLE_CLIENT_ID ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

@Injectable()
export class GoogleIdTokens {
  private keys: JWTVerifyGetKey | null = null;

  /** Google sign-in is offered only when GOOGLE_CLIENT_ID is set. */
  enabled(): boolean {
    return googleAudience().length > 0;
  }

  /** Tests: check tokens against a local key set instead of Google's. */
  useKeys(keys: JWTVerifyGetKey): void {
    this.keys = keys;
  }

  verify(idToken: string, nonce: string): Promise<GoogleCheck> {
    // Google's keys, cached by jose and fetched again when a token names a key it does not have.
    this.keys ??= createRemoteJWKSet(new URL(env().GOOGLE_JWKS_URL ?? GOOGLE_JWKS_URL), {
      timeoutDuration: 5_000,
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    });
    return verifyGoogleIdToken(idToken, { keys: this.keys, audience: googleAudience(), nonce });
  }
}
