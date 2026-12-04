// Sign in with Google settings (2026-11-21). Server-only: GOOGLE_CLIENT_SECRET must never reach a
// browser bundle. Both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are needed; without them the
// "Continue with Google" buttons are not shown and /bff/auth/google/* answers "not available".
import 'server-only';
import { COOKIE_SECURE, IS_PRODUCTION, SITE_URL } from '../config';
import type { CookieSpec } from './tokens';
import { CALLBACK_PATH, GOOGLE_AUTH_URL, GOOGLE_TOKEN_URL, type GoogleSettings } from './google-oauth';

export function googleSettings(): GoogleSettings | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  // GOOGLE_AUTH_URL / GOOGLE_TOKEN_URL point at a stand-in for Google in local end-to-end tests;
  // a production build always talks to Google.
  const authUrl = (!IS_PRODUCTION && process.env.GOOGLE_AUTH_URL?.trim()) || GOOGLE_AUTH_URL;
  const tokenUrl = (!IS_PRODUCTION && process.env.GOOGLE_TOKEN_URL?.trim()) || GOOGLE_TOKEN_URL;
  return { clientId, clientSecret, redirectUri: `${SITE_URL}${CALLBACK_PATH}`, authUrl, tokenUrl };
}

export const googleEnabled = (): boolean => googleSettings() !== null;

/** An httpOnly cookie for the Google flow; `maxAge` 0 clears it. */
export function googleCookie(name: string, value: string, maxAge: number): CookieSpec {
  return { name, value, options: { httpOnly: true, secure: COOKIE_SECURE, sameSite: 'lax', path: '/', maxAge } };
}
