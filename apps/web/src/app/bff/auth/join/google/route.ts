// Join after Google confirmed the email (2026-11-21): the join form without email and password; the
// one-time join token comes from the httpOnly cookie the Google callback set. The API creates the
// applicant (no emailed code: Google confirmed the mailbox) and answers with a session, which goes
// into httpOnly cookies like a sign-in.
import { NextResponse, type NextRequest } from 'next/server';
import type { Session } from '@/lib/api/types';
import { googleCookie } from '@/lib/auth/google-config';
import { decodeJoin } from '@/lib/auth/google-oauth';
import { sessionCookies } from '@/lib/auth/tokens';
import { postAuth } from '@/lib/auth/upstream';
import { applyCookies, forbiddenOrigin, isSameOrigin, problemJson } from '@/lib/bff';
import { GOOGLE_JOIN_COOKIE } from '@/lib/config';
import { googleJoinSchema, validationProblem } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

const cleared = () => googleCookie(GOOGLE_JOIN_COOKIE, '', 0);

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const join = decodeJoin(req.cookies.get(GOOGLE_JOIN_COOKIE)?.value);
  if (!join) {
    return problemJson({
      type: 'https://relief-ledger.example/problems/code_invalid',
      title: 'The Google sign-in has expired',
      status: 401,
      code: 'code_invalid',
      detail: 'Continue with Google again, or fill in the form with a password.',
      errors: [{ field: 'joinToken', message: 'Expired or already used.' }],
    });
  }
  const parsed = googleJoinSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return problemJson(validationProblem(parsed.error));
  // The consent tick is checked by the schema; the API's contract has no field for it.
  const fields = Object.fromEntries(Object.entries(parsed.data).filter(([k]) => k !== 'consent'));
  const up = await postAuth<Session>(req, '/auth/join/google', { ...fields, joinToken: join.token });
  if (!up.ok) {
    const res = problemJson(up.problem);
    // An expired or used token cannot be used again; anything else (a field to fix, a conflict) keeps it.
    return up.problem.status === 401 ? applyCookies(res, [cleared()]) : res;
  }
  // Only the user and organisation go back to the browser; tokens stay in httpOnly cookies.
  const res = NextResponse.json({ user: up.data.user, org: up.data.org }, { headers: { 'cache-control': 'no-store' } });
  return applyCookies(res, [...sessionCookies(up.data, false), cleared()]);
}
