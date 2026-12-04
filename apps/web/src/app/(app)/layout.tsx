// Signed-in shell: WorkspaceNav + page. The proxy refreshes the session; pages
// render per request and are never cached or indexed.
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ReauthDialog } from '@/components/auth/ReauthDialog';
import { WorkspaceNav, type NavCounts } from '@/components/workspace/WorkspaceNav';
import styles from '@/components/workspace/Workspace.module.css';
import { OfflineBar } from '@/components/states/OfflineBar';
import { Unavailable } from '@/components/states/Unavailable';
import { authedGet, authedGetOptional, publicGetOptional } from '@/lib/api/server';
import type { DeletionRequestAdminRow, EmergencySummary, Me, Notification, OrgClaim, Paged, PledgePublic, QueuePage } from '@/lib/api/types';
import { safeLoad } from '@/lib/load';
import { isApplicant, isCoordinator, isPlatformAdmin } from '@/lib/roles';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false } };

async function navCounts(me: Me): Promise<NavCounts> {
  const coord = isCoordinator(me);
  const [notes, emergencies, pledges, queue, registry, deletions] = await Promise.all([
    authedGetOptional<{ items: Notification[] }>('/notifications'),
    publicGetOptional<{ items: EmergencySummary[] }>('/emergencies?status=active'),
    coord ? null : authedGetOptional<Paged<PledgePublic>>('/pledges?mine=true&status=open&limit=200'),
    coord ? authedGetOptional<QueuePage>('/verification/queue?limit=1') : null,
    coord ? authedGetOptional<{ items: OrgClaim[] }>('/claims') : null,
    isPlatformAdmin(me) ? authedGetOptional<{ items: DeletionRequestAdminRow[] }>('/admin/deletion-requests') : null,
  ]);
  return {
    notifications: notes?.items.filter((n) => !n.read).length,
    emergencies: emergencies?.items.length,
    pledges: pledges?.items.length,
    verification: queue?.counts ? queue.counts.submitted + queue.counts.flagged : undefined,
    registry: registry?.items.length,
    deletions: deletions?.items.length,
  };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const loaded = await safeLoad(async () => {
    const me = await authedGet<Me>('/me');
    return { me, counts: await navCounts(me) };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { me, counts } = loaded.data;
  // An applicant has no organisation rights until a coordinator decides the claim (decision 1).
  if (isApplicant(me)) redirect('/sign-in/pending');
  // When the page data was fetched, for "Figures are from 14:20" in the offline bar.
  const loadedAt = new Date().toISOString();
  return (
    <>
    <OfflineBar loadedAt={loadedAt} />
    <ReauthDialog email={me.user.email} />
    <div className={styles.shell}>
      <div className={styles.navCol}>
        <WorkspaceNav me={me} counts={counts} />
      </div>
      <main id="main" className={styles.main} tabIndex={-1}>
        {me.org?.status === 'pending' && (
          <p role="status" className={styles.pendingBar}>
            <strong>{me.org.name} is waiting for approval.</strong> You can prepare drafts and promises; nothing is public until a coordinator approves
            the registration.
          </p>
        )}
        {children}
      </main>
    </div>
    </>
  );
}
