import { NextResponse, type NextRequest } from 'next/server';
import type { LoginChallenge } from '@/lib/api/types';
import { postAuth } from '@/lib/auth/upstream';
import { forbiddenOrigin, isSameOrigin, problemJson } from '@/lib/bff';
import { resendSchema, validationProblem } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const parsed = resendSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return problemJson(validationProblem(parsed.error));
  const up = await postAuth<LoginChallenge>(req, '/auth/resend', parsed.data);
  if (!up.ok) return problemJson(up.problem);
  const out: LoginChallenge = { status: up.data.status, challengeId: up.data.challengeId, sentTo: up.data.sentTo };
  if (process.env.NODE_ENV !== 'production' && up.data.devCode) out.devCode = up.data.devCode;
  return NextResponse.json(out, { headers: { 'cache-control': 'no-store' } });
}
