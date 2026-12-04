// Join step 2 (decision 2): checks the emailed code. The API then creates the applicant's account
// and claim and answers with a session, which goes into httpOnly cookies like a sign-in.
import { NextResponse, type NextRequest } from 'next/server';
import type { Session } from '@/lib/api/types';
import { sessionCookies } from '@/lib/auth/tokens';
import { postAuth } from '@/lib/auth/upstream';
import { applyCookies, forbiddenOrigin, isSameOrigin, problemJson } from '@/lib/bff';
import { joinVerifySchema, validationProblem } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const parsed = joinVerifySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return problemJson(validationProblem(parsed.error));
  const up = await postAuth<Session>(req, '/auth/join/verify', { joinId: parsed.data.joinId, code: parsed.data.code });
  if (!up.ok) return problemJson(up.problem);
  // Only the user and organisation go back to the browser; tokens stay in httpOnly cookies.
  const res = NextResponse.json({ user: up.data.user, org: up.data.org }, { headers: { 'cache-control': 'no-store' } });
  return applyCookies(res, sessionCookies(up.data, false));
}
