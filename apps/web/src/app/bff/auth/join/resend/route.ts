// Join step 1 again (2026-11-21): a new 6-digit code for the same application; the earlier code stops
// working. The API answers the same way whether or not the email already has an account.
import { NextResponse, type NextRequest } from 'next/server';
import type { JoinStarted } from '@/lib/api/types';
import { postAuth } from '@/lib/auth/upstream';
import { forbiddenOrigin, isSameOrigin, problemJson } from '@/lib/bff';
import { joinResendSchema, validationProblem } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const parsed = joinResendSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return problemJson(validationProblem(parsed.error));
  const up = await postAuth<JoinStarted>(req, '/auth/join/resend', { joinId: parsed.data.joinId });
  if (!up.ok) return problemJson(up.problem);
  const out: JoinStarted = { status: up.data.status, joinId: up.data.joinId, sentTo: up.data.sentTo };
  // The API only returns devCode outside production; never pass it on from a production build.
  if (process.env.NODE_ENV !== 'production' && up.data.devCode) out.devCode = up.data.devCode;
  return NextResponse.json(out, { headers: { 'cache-control': 'no-store' } });
}
