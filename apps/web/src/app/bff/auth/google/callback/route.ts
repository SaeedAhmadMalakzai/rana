// Sign in with Google, step 2 (2026-11-21): Google sends the browser back here with `code` and `state`.
// The state must match the flow cookie; the code is traded for an ID token on the back channel (client
// secret and PKCE verifier), and the API checks the token (signature, audience, nonce, confirmed email).
// An existing account is signed in with the same httpOnly cookies as the password-and-code sign-in; an
// email without an account gets a one-time join token in an httpOnly cookie, never in the address.
// Failures go back to /sign-in with a fixed notice key only.
import { NextResponse, type NextRequest } from 'next/server';
import type { GoogleSignInResult } from '@/lib/api/types';
import { googleCookie, googleSettings } from '@/lib/auth/google-config';
import {
  afterSignInPath,
  decodeFlow,
  encodeJoin,
  exchangeCode,
  isAuthCode,
  noticeForProblem,
  sameState,
  type GoogleNoticeKey,
} from '@/lib/auth/google-oauth';
import { sessionCookies } from '@/lib/auth/tokens';
import { postAuth } from '@/lib/auth/upstream';
import { applyCookies } from '@/lib/bff';
import { GOOGLE_FLOW_COOKIE, GOOGLE_JOIN_COOKIE, PERSIST_COOKIE, REFRESH_COOKIE, SITE_URL } from '@/lib/config';

export const dynamic = 'force-dynamic';

/** The join token lives at most as long as the API keeps it (30 minutes). */
const JOIN_COOKIE_MAX_S = 30 * 60;

function go(path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, SITE_URL), 303);
  res.headers.set('cache-control', 'no-store');
  // Each attempt is used once, whatever happens next.
  const c = googleCookie(GOOGLE_FLOW_COOKIE, '', 0);
  res.cookies.set(c.name, c.value, c.options);
  return res;
}

const notice = (key: GoogleNoticeKey): NextResponse => go(`/sign-in?google=${key}`);

export async function GET(req: NextRequest): Promise<NextResponse> {
  const settings = googleSettings();
  if (!settings) return notice('off');
  const sp = req.nextUrl.searchParams;
  const flow = decodeFlow(req.cookies.get(GOOGLE_FLOW_COOKIE)?.value);
  // No flow cookie (it lapsed, or the link was opened in another browser) or another attempt's state.
  if (!flow || !sameState(sp.get('state'), flow.state)) return notice('expired');
  const error = sp.get('error');
  if (error) return notice(error === 'access_denied' ? 'cancelled' : 'failed');
  const code = sp.get('code');
  if (!isAuthCode(code)) return notice('failed');

  const exchanged = await exchangeCode(settings, code, flow.verifier);
  if (!exchanged.ok) return notice(exchanged.reason);

  const up = await postAuth<GoogleSignInResult>(req, '/auth/google', { idToken: exchanged.idToken, nonce: flow.nonce, client: 'web' });
  if (!up.ok) return notice(noticeForProblem(up.problem));

  if (up.data.status === 'join_required') {
    const res = go('/sign-in?google=join#join');
    const j = googleCookie(
      GOOGLE_JOIN_COOKIE,
      encodeJoin({ token: up.data.joinToken, email: up.data.email, name: up.data.name }),
      Math.min(JOIN_COOKIE_MAX_S, Math.max(60, up.data.expiresIn)),
    );
    res.cookies.set(j.name, j.value, j.options);
    return res;
  }

  const session = up.data.session;
  // Same as the password sign-in: keep an earlier "keep me signed in" and end the session this replaces.
  const previous = req.cookies.get(REFRESH_COOKIE)?.value;
  const persist = flow.keep || (previous !== undefined && req.cookies.get(PERSIST_COOKIE)?.value === '1');
  if (previous) await postAuth<null>(req, '/auth/logout', { refreshToken: previous });
  const res = go(afterSignInPath(session, flow.next));
  // A half-finished Google join from earlier is no longer needed.
  if (req.cookies.has(GOOGLE_JOIN_COOKIE)) {
    const j = googleCookie(GOOGLE_JOIN_COOKIE, '', 0);
    res.cookies.set(j.name, j.value, j.options);
  }
  return applyCookies(res, sessionCookies(session, persist));
}
