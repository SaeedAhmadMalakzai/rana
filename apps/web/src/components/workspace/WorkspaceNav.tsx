// WorkspaceNav (design/canvas/WorkspaceNav.dc.html): side menu for every signed-in page.
import Link from 'next/link';
import type { Me } from '@/lib/api/types';
import { ORG_TYPE_LABEL } from '@/lib/labels';
import { ROLE_LABEL, initials, isCoordinator, isPlatformAdmin } from '@/lib/roles';
import { Mark } from '../Mark';
import { Wordmark } from '../Wordmark';
import { monogram } from '@/lib/format';
import { NavLink } from './NavLink';
import { NavToggle } from './NavToggle';
import { OrgMenu } from './OrgMenu';
import styles from './Workspace.module.css';

export type NavCounts = {
  notifications?: number;
  emergencies?: number;
  pledges?: number;
  verification?: number;
  registry?: number;
  deletions?: number;
};

type Entry = { href: string; label: string; count?: number; match?: string; alert?: boolean };

export function WorkspaceNav({ me, counts }: { me: Me; counts: NavCounts }) {
  const coord = isCoordinator(me);
  const orgSlug = me.org?.slug;
  const main: Entry[] = [
    ...(coord ? [] : [{ href: '/workspace', label: 'Home', match: '/workspace$' }]),
    { href: '/notifications', label: 'Notifications', count: counts.notifications },
    { href: '/emergencies', label: 'Emergencies', count: counts.emergencies, match: '/emergencies' },
    ...(coord
      ? []
      : [
          { href: '/workspace/pledges', label: 'Pledges', count: counts.pledges },
          { href: '/workspace/distributions/new', label: 'Report a distribution' },
          { href: '/workspace/upload', label: 'Bulk upload' },
          { href: '/workspace/ledger', label: 'Our ledger' },
        ]),
    ...(orgSlug ? [{ href: `/organisations/${orgSlug}`, label: 'Organisation profile' }] : []),
  ];
  const coordination: Entry[] = [
    { href: '/coordination/emergencies/new', label: 'Declare an emergency' },
    { href: '/coordination/assessments', label: 'Needs assessments' },
    { href: '/coordination/verification', label: 'Verification queue', count: counts.verification, alert: true },
    { href: '/coordination/items', label: 'Items and standards' },
    { href: '/coordination/organisations', label: 'Organisation registry', count: counts.registry, alert: true },
    // Platform administrators only (WEB-14; no board).
    ...(isPlatformAdmin(me) ? [{ href: '/coordination/deletion-requests', label: 'Account deletions', count: counts.deletions, alert: true }] : []),
  ];
  const orgName = me.org?.name ?? 'No organisation';
  const orgRole = coord ? 'Coordination' : `${me.org ? ORG_TYPE_LABEL[me.org.type] : 'Account'} · ${ROLE_LABEL[me.user.role]}`;
  const userRole = me.user.jobTitle || ROLE_LABEL[me.user.role];

  return (
    <nav aria-label="Workspace" className={styles.nav}>
      <div className={styles.navTop}>
        <Link href={coord ? '/coordination/verification' : '/workspace'} className={styles.brand}>
          <Mark size={22} />
          <Wordmark compact />
        </Link>
        <NavToggle />
      </div>
      <div id="workspace-menu" className={styles.navBody}>
        <OrgMenu orgMono={me.org ? monogram(me.org.name, me.org.acronym) : '–'} orgName={orgName} orgRole={orgRole} />
        <ul className={styles.navList}>
          {main.map((l) => (
            <li key={l.href}>
              <NavLink href={l.href} match={l.match} className={styles.navLink}>
                <span>{l.label}</span>
                {l.count ? <span className={styles.navCount}>{l.count}</span> : null}
              </NavLink>
            </li>
          ))}
        </ul>
        {coord && (
          <div className={styles.navGroup}>
            <span className={styles.navGroupTitle} id="nav-coord">
              COORDINATION
            </span>
            <ul className={styles.navList} aria-labelledby="nav-coord">
              {coordination.map((l) => (
                <li key={l.href}>
                  <NavLink href={l.href} className={styles.navLink}>
                    <span>{l.label}</span>
                    {l.count ? <span className={styles.navCountAlert}>{l.count}</span> : null}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className={styles.navFoot}>
          <Link href="/" className={styles.publicLink}>
            View public site ↗
          </Link>
          <NavLink href="/account" className={styles.userBlock}>
            <span className={styles.userMono} aria-hidden="true">
              {initials(me.user.name)}
            </span>
            <span className={styles.userText}>
              <span className={styles.userName}>{me.user.name}</span>
              <span className={styles.userRole}>{userRole}</span>
              <span className="sr-only">, account settings</span>
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7ZM19 12h2M3 12h2M12 3v2M12 19v2M17 7l1.4-1.4M5.6 18.4 7 17M17 17l1.4 1.4M5.6 5.6 7 7" />
            </svg>
          </NavLink>
        </div>
      </div>
    </nav>
  );
}
