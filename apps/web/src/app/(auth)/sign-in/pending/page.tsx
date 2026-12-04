// W20 #pending · Organisation waiting for approval (after the join code step, or when an applicant
// or a pending organisation's admin signs in).
import type { Metadata } from 'next';
import Link from 'next/link';
import { getSession } from '@/lib/api/server';
import { fmtDayTime } from '@/lib/format';
import styles from '../../auth.module.css';
import { SignOutButton } from './SignOutButton';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Waiting for approval' };

export default async function PendingPage({ searchParams }: { searchParams: Promise<{ at?: string }> }) {
  const sp = firstValues(await searchParams);
  const me = await getSession();
  // The name comes only from the session, never from the address, so a link cannot put its own
  // words on this page (SEC-23).
  const claim = me?.claim ?? null;
  const orgName = me?.org?.name ?? claim?.orgName ?? 'Your organisation';
  const at = claim?.createdAt ?? (sp.at && !Number.isNaN(Date.parse(sp.at)) ? sp.at : null);
  const approved = me?.org?.status === 'verified';
  // An applicant has no organisation rights until a coordinator decides (decision 1), so no drafts.
  const applicant = me?.user.role === 'applicant';
  const title = approved
    ? `${orgName} is approved`
    : claim?.kind === 'existing'
      ? `Your request for ${orgName} is waiting for approval`
      : `${orgName} is waiting for approval`;
  return (
    <main id="main" className={styles.panel}>
      <div className={styles.intro}>
        <span className="eyebrow">REQUEST RECEIVED</span>
        <h1 className={styles.h1Panel}>{title}</h1>
        <p className={styles.lead}>
          A cluster coordinator checks your registration with the Ministry of Economy register within two working days. We email you when it is done.
        </p>
      </div>
      <ol className={styles.steps}>
        <li>
          <span className={styles.stepNDone}>01</span>
          <span className={styles.stepText}>Request sent{at ? `, ${fmtDayTime(at)}` : ''}</span>
          <span className="tag tag-blue">Done</span>
        </li>
        <li>
          <span className={approved ? styles.stepNDone : styles.stepN}>02</span>
          <span className={styles.stepText}>Registration check by a cluster coordinator</span>
          <span className={approved ? 'tag tag-blue' : 'tag tag-grey'}>{approved ? 'Done' : 'Waiting'}</span>
        </li>
        <li>
          <span className={styles.stepN}>03</span>
          <span className={styles.stepText}>Add your staff and start reporting</span>
        </li>
      </ol>
      <p style={{ fontSize: 14, lineHeight: 1.55, color: 'var(--text-2)' }}>
        {applicant
          ? 'Until then your account shows this page only. Nothing is public until approval.'
          : 'Until then you can prepare drafts and promises. Nothing is public until approval.'}
      </p>
      <div className={styles.actions} style={{ gap: 10 }}>
        {!applicant && (
          <Link href={me ? '/workspace/distributions/new' : '/sign-in?next=/workspace/distributions/new'} className="btn btn-primary btn-lg">
            Start a draft
          </Link>
        )}
        <Link href="/emergencies" className="btn btn-lg">
          See the gaps
        </Link>
        {applicant && <SignOutButton />}
      </div>
    </main>
  );
}
