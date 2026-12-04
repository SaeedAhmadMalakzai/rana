// "Use a different email" on the join form after Google (2026-11-21): forget the Google-confirmed email
// so the form asks for an email and a password again. The join token simply lapses at the API.
import { NextResponse, type NextRequest } from 'next/server';
import { googleCookie } from '@/lib/auth/google-config';
import { applyCookies, forbiddenOrigin, isSameOrigin } from '@/lib/bff';
import { GOOGLE_JOIN_COOKIE } from '@/lib/config';

export const dynamic = 'force-dynamic';

export function POST(req: NextRequest): NextResponse {
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const res = new NextResponse(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  return applyCookies(res, [googleCookie(GOOGLE_JOIN_COOKIE, '', 0)]);
}
