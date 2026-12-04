import { NextResponse, type NextRequest } from 'next/server';
import { clearedCookies } from '@/lib/auth/tokens';
import { postAuth } from '@/lib/auth/upstream';
import { applyCookies, forbiddenOrigin, isSameOrigin } from '@/lib/bff';
import { REFRESH_COOKIE } from '@/lib/config';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const refreshToken = req.cookies.get(REFRESH_COOKIE)?.value;
  if (refreshToken) {
    // Revoke on the server; clear the cookies whatever the outcome.
    await postAuth<null>(req, '/auth/logout', { refreshToken });
  }
  return applyCookies(new NextResponse(null, { status: 204 }), clearedCookies());
}
