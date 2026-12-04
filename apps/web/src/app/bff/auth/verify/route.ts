import { NextResponse, type NextRequest } from 'next/server';
import type { Session } from '@/lib/api/types';
import { sessionCookies } from '@/lib/auth/tokens';
import { postAuth } from '@/lib/auth/upstream';
import { applyCookies, forbiddenOrigin, isSameOrigin, problemJson } from '@/lib/bff';
import { PERSIST_COOKIE, REFRESH_COOKIE } from '@/lib/config';
import { validationProblem, verifySchema } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const parsed = verifySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return problemJson(validationProblem(parsed.error));
  const up = await postAuth<Session>(req, '/auth/verify', {
    challengeId: parsed.data.challengeId,
    code: parsed.data.code,
  });
  if (!up.ok) return problemJson(up.problem);
  // Signing in again from a signed-in page (SEC-28 step-up): keep the earlier "keep me signed in"
  // choice and end the session this one replaces, so the account's session list does not grow.
  const previous = req.cookies.get(REFRESH_COOKIE)?.value;
  const persist = parsed.data.keep || (previous !== undefined && req.cookies.get(PERSIST_COOKIE)?.value === '1');
  if (previous) await postAuth<null>(req, '/auth/logout', { refreshToken: previous });
  // Only the user and organisation go back to the browser; tokens stay in httpOnly cookies.
  const res = NextResponse.json({ user: up.data.user, org: up.data.org }, { headers: { 'cache-control': 'no-store' } });
  return applyCookies(res, sessionCookies(up.data, persist));
}
