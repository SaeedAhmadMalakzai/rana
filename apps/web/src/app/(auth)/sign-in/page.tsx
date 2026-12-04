// W07 · Sign in or join. Server shell: provinces for the join form; signed-in users go on.
// With Google set up (2026-11-21) it also shows "Continue with Google", the notice a Google sign-in
// came back with, and the email Google confirmed when it found no account (from an httpOnly cookie).
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSession, publicGetOptional } from '@/lib/api/server';
import { googleEnabled } from '@/lib/auth/google-config';
import { decodeJoin, GOOGLE_NOTICES, isGoogleNoticeKey } from '@/lib/auth/google-oauth';
import { GOOGLE_JOIN_COOKIE } from '@/lib/config';
import { waitsForApproval } from '@/lib/roles';
import { safeNext } from '@/lib/safe-next';
import { JoinForm } from './JoinForm';
import { SignInFlow } from './SignInFlow';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = {
  title: 'Sign in or join',
  description: 'Organisations sign in to report distributions and promise items, or ask to join Rana.',
};

type Search = { next?: string; expired?: string; notice?: string; google?: string };

export default async function SignInPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const next = sp.next ? safeNext(sp.next) : null;
  const me = await getSession();
  if (me) {
    if (waitsForApproval(me)) redirect('/sign-in/pending');
    redirect(next ?? (me.user.role === 'coordinator' || me.user.role === 'admin' ? '/coordination/verification' : '/workspace'));
  }
  const provinces = (await publicGetOptional<{ items: { pcode: string; name: string }[] }>('/admin/provinces'))?.items ?? [];
  const sorted = [...provinces].sort((a, b) => a.name.localeCompare(b.name));
  const google = googleEnabled();
  const joining = google ? decodeJoin((await cookies()).get(GOOGLE_JOIN_COOKIE)?.value) : null;
  return (
    <SignInFlow
      next={next}
      expired={sp.expired === '1'}
      notice={sp.notice}
      googleEnabled={google}
      googleNotice={google && isGoogleNoticeKey(sp.google) ? GOOGLE_NOTICES[sp.google] : sp.google === 'off' ? GOOGLE_NOTICES.off : undefined}
      join={<JoinForm provinces={sorted} googleEnabled={google} google={joining ? { email: joining.email, name: joining.name } : null} />}
    />
  );
}
