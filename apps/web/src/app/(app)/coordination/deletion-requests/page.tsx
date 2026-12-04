// Account deletions (WEB-14; no board, W17's request list). Platform administrators complete the
// requests people send from /account/delete or the phone apps (POST /me/deletion-request). The API
// anonymises the account; ledger records stay with the organisation. `?r=` comes from the
// account_deletion_requested notification and marks that request.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { authedGet } from '@/lib/api/server';
import type { DeletionRequestAdminRow, Me, Role } from '@/lib/api/types';
import { fmt, fmtDayTime } from '@/lib/format';
import { ROLE_LABEL, isPlatformAdmin } from '@/lib/roles';
import styles from '../organisations/registry.module.css';
import { CompleteDeletion } from './CompleteDeletion';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Account deletions' };

export default async function DeletionRequestsPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const me = await authedGet<Me>('/me');
  if (!isPlatformAdmin(me)) notFound();
  const [{ r }, list] = await Promise.all([searchParams.then(firstValues), authedGet<{ items: DeletionRequestAdminRow[] }>('/admin/deletion-requests')]);
  const items = list.items;

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <span className={styles.crumbs}>Coordination / Account deletions</span>
          <h1 className={styles.h1}>Account deletions</h1>
          <p className={styles.lead}>
            People ask from <Link href="/account/delete">Delete your account</Link> or the phone apps. Completing a request replaces the name with
            “Former member”, removes the sign-in address, phone and job title, and ends every session. Ledger records stay with the organisation.
          </p>
        </div>
      </div>

      <section className={styles.section} aria-labelledby="deletions-h">
        <div className={styles.sectionHead}>
          <h2 id="deletions-h" className={styles.h2}>
            Waiting · {fmt(items.length)}
          </h2>
          <span className={styles.sectionNote}>Oldest first. Another administrator completes your own request.</span>
        </div>
        <div className={styles.requests}>
          {items.length === 0 && <p className={styles.emptyRow}>No account is waiting to be deleted.</p>}
          {items.map((d) => (
            <article key={d.id} id={`request-${d.id}`} className={styles.request} aria-labelledby={`deletion-${d.id}`} aria-current={d.id === r ? 'true' : undefined}>
              <div className={styles.requestWho}>
                <span id={`deletion-${d.id}`} className={styles.requestName}>
                  <bdi>{d.user.name}</bdi>
                </span>
                <span className={styles.requestMeta}>
                  <bdi>{d.user.email}</bdi>
                </span>
                <span className={styles.requestMeta}>
                  {[ROLE_LABEL[d.user.role as Role] ?? d.user.role, d.user.orgName].filter(Boolean).join(' · ')}
                </span>
              </div>
              <div className={styles.requestCheck}>
                <span className={styles.requestMeta}>Asked {fmtDayTime(d.createdAt)}</span>
                <span className={styles.requestMeta}>{d.reason ? <>Reason: <bdi>{d.reason}</bdi></> : 'No reason given.'}</span>
              </div>
              <CompleteDeletion id={d.id} name={d.user.name} own={d.user.id === me.user.id} />
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
