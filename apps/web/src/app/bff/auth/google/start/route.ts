// Sign in with Google, step 1 (2026-11-21): a fresh state, PKCE verifier and nonce go into an httpOnly
// cookie and the browser goes to Google's account chooser. `next` (checked by safeNext) and `keep`
// ("Keep me signed in on this computer") come from the sign-in page and are used after the callback.
import { NextResponse, type NextRequest } from 'next/server';
import { googleCookie, googleSettings } from '@/lib/auth/google-config';
import { authorizeUrl, encodeFlow, FLOW_MAX_AGE_S, newFlow } from '@/lib/auth/google-oauth';
import { GOOGLE_FLOW_COOKIE, SITE_URL } from '@/lib/config';
import { safeNext } from '@/lib/safe-next';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest): NextResponse {
  const settings = googleSettings();
  if (!settings) return noStore(NextResponse.redirect(new URL('/sign-in?google=off', SITE_URL), 303));
  const sp = req.nextUrl.searchParams;
  const next = sp.get('next') ? safeNext(sp.get('next'), '') || null : null;
  const flow = newFlow({ next, keep: sp.get('keep') === '1' });
  const res = NextResponse.redirect(authorizeUrl(flow, settings), 303);
  const c = googleCookie(GOOGLE_FLOW_COOKIE, encodeFlow(flow), FLOW_MAX_AGE_S);
  res.cookies.set(c.name, c.value, c.options);
  return noStore(res);
}

function noStore(res: NextResponse): NextResponse {
  res.headers.set('cache-control', 'no-store');
  return res;
}
