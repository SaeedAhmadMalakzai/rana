// W19 · Notifications (design/canvas/W19-Notifications.dc.html): what changed for the
// signed-in user, grouped by Kabul day, with email preferences beside the list.
import type { Metadata } from 'next';
import Link from 'next/link';
import { authedGet, authedGetOptional, getMeta, referenceNow } from '@/lib/api/server';
import type { Me, Notification, NotificationSettings } from '@/lib/api/types';
import { groupByDay, kindView, needsAnswer, rowTime, safeLink } from '@/lib/notifications';
import { EmailSettings, MarkAllRead, ReadLink } from './NotificationActions';
import styles from './notifications.module.css';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Notifications' };

type Search = { filter?: string; older?: string };

/** Rows shown before "Show older". The API returns the newest 100. */
const FIRST_PAGE = 20;

const FILTERS = [
  ['all', 'All'],
  ['unread', 'Unread'],
  ['answer', 'Needs your answer'],
] as const;

function filterHref(filter: string): string {
  return filter === 'all' ? '/notifications' : `/notifications?filter=${filter}`;
}

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const filter = sp.filter === 'unread' || sp.filter === 'answer' ? sp.filter : 'all';
  const [me, list, settings, meta] = await Promise.all([
    authedGet<Me>('/me'),
    authedGet<{ items: Notification[] }>('/notifications'),
    authedGetOptional<NotificationSettings>('/me/notification-settings'),
    getMeta(),
  ]);
  const now = referenceNow(meta);
  const all = list.items;
  const unread = all.filter((n) => !n.read).length;
  const answer = all.filter(needsAnswer).length;
  const counts: Record<string, number | null> = { all: null, unread, answer };
  const filtered = all.filter((n) => (filter === 'unread' ? !n.read : filter === 'answer' ? needsAnswer(n) : true));
  const showOlder = sp.older === '1';
  const visible = showOlder ? filtered : filtered.slice(0, FIRST_PAGE);
  const groups = groupByDay(visible, now);
  const olderHref = `${filterHref(filter)}${filter === 'all' ? '?' : '&'}older=1`;

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <span className={styles.eyebrow}>{(me.org?.name ?? 'Coordination').toUpperCase()}</span>
          <h1 className={styles.h1}>Notifications</h1>
        </div>
        <div className={styles.headActions}>
          <nav aria-label="Show" className={styles.filters}>
            {FILTERS.map(([key, label]) => {
              const n = counts[key];
              return (
                <Link key={key} href={filterHref(key)} className="pill pill-32" aria-current={filter === key ? 'true' : undefined}>
                  {n == null ? label : `${label} · ${n}`}
                </Link>
              );
            })}
          </nav>
          <MarkAllRead disabled={unread === 0} />
        </div>
      </div>

      <div className={styles.columns}>
        <div className={styles.list}>
          {groups.length === 0 ? (
            <section className={styles.empty} aria-labelledby="empty-h">
              <h2 id="empty-h" className={styles.emptyTitle}>
                {filter === 'all' ? 'Nothing new' : filter === 'unread' ? 'Nothing unread' : 'Nothing needs your answer'}
              </h2>
              <p className={styles.emptyText}>Corrections, late promises and changes to gaps where you work will show here.</p>
            </section>
          ) : (
            groups.map((g) => (
              <section key={g.key} aria-labelledby={`${g.key}-h`}>
                <h2 id={`${g.key}-h`} className={styles.groupTitle}>
                  {g.title}
                </h2>
                <ul className={styles.rows}>
                  {g.items.map((n) => {
                    const view = kindView(n);
                    const href = safeLink(n.link);
                    return (
                      <li key={n.id} className={n.read ? styles.row : `${styles.row} ${styles.unread}`}>
                        <span className={styles.dotCell}>
                          {!n.read && <span className={styles.dot} aria-hidden="true" />}
                        </span>
                        <span className={`${styles.stripe} ${styles[view.stripe]}`} aria-hidden="true" />
                        <div className={styles.body}>
                          <span className={styles.meta}>
                            {!n.read && <span className="sr-only">Unread. </span>}
                            <span className={styles.kind}>{view.label}</span> · {rowTime(n, g.key)}
                          </span>
                          {href ? (
                            <ReadLink id={n.id} href={href} unread={!n.read} className={styles.title}>
                              {n.title}
                            </ReadLink>
                          ) : (
                            <span className={styles.titlePlain}>{n.title}</span>
                          )}
                          {n.body && <span className={styles.text}>{n.body}</span>}
                        </div>
                        <div className={styles.action}>
                          {href && view.action && (
                            <ReadLink id={n.id} href={href} unread={!n.read} className="btn btn-sm">
                              {view.action}
                              <span className="sr-only">: {n.title}</span>
                            </ReadLink>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
          {!showOlder && filtered.length > FIRST_PAGE && (
            <Link href={olderHref} className={styles.older}>
              Show older
            </Link>
          )}
        </div>

        <aside aria-labelledby="pref-h" className={styles.aside}>
          <EmailSettings email={me.user.email} initial={settings} />
        </aside>
      </div>
    </div>
  );
}
