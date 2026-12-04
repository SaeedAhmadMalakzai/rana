// W08 · Workspace home (design/canvas/W08-WorkspaceHome.dc.html).
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ItemIcon } from '@/components/ItemIcon';
import { authedGet, authedGetOptional, getMeta, publicGet, publicGetOptional, referenceNow } from '@/lib/api/server';
import type { EmergencyOrg, EmergencySummary, GridResponse, Item, Me, Paged, PledgePublic, WorkspaceSummary } from '@/lib/api/types';
import { dayNumber, dueLabel, fmt, fmtDayMonth, fmtLongDate, greeting, joinWords } from '@/lib/format';
import { barWidths, cellFor, itemPhrase } from '@/lib/gap';
import { itemMap, linesPhrase, wherePhrase } from '@/lib/labels';
import { firstName, isCoordinator } from '@/lib/roles';
import styles from './home.module.css';
import { DELIVERED, M50, M75 } from '@/lib/palette';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Workspace' };

type Todo = { key: string; tone: string; title: string; detail: string; action: string; href: string };

const FEEDBACK_TAG: Record<string, { label: string; cls: string }> = {
  verified: { label: 'Verified', cls: 'fbVerified' },
  flagged: { label: 'Disputed', cls: 'fbFlagged' },
  rejected: { label: 'Rejected', cls: 'fbFlagged' },
  correction: { label: 'Correction', cls: 'fbFlagged' },
  question: { label: 'Question', cls: 'fbQuestion' },
};

export default async function WorkspaceHome({ searchParams }: { searchParams: Promise<{ emergency?: string }> }) {
  const sp = firstValues(await searchParams);
  const me = await authedGet<Me>('/me');
  if (isCoordinator(me)) redirect('/coordination/verification');
  const q = sp.emergency ? `?emergency=${encodeURIComponent(sp.emergency)}` : '';
  const [meta, summary, itemsRes, emergencyList] = await Promise.all([
    getMeta(),
    authedGet<WorkspaceSummary>(`/workspace/summary${q}`),
    publicGet<{ items: Item[] }>('/items'),
    publicGetOptional<{ items: EmergencySummary[] }>('/emergencies'),
  ]);
  const now = referenceNow(meta);
  const items = itemMap(itemsRes.items);
  const open = summary.emergencies.filter((e) => e.status !== 'closed');
  const current = open.find((e) => e.slug === sp.emergency) ?? open[0] ?? summary.emergencies[0] ?? null;
  const slug = current?.slug;

  const [pledges, grid, ...orgRows] = await Promise.all([
    authedGetOptional<Paged<PledgePublic>>(`/pledges?mine=true&status=open&limit=200${slug ? `&emergency=${encodeURIComponent(slug)}` : ''}`),
    slug ? publicGetOptional<GridResponse>(`/emergencies/${encodeURIComponent(slug)}/grid`) : null,
    ...open.slice(0, 4).map((e) => publicGetOptional<{ items: EmergencyOrg[] }>(`/emergencies/${encodeURIComponent(e.slug)}/organisations`)),
  ]);
  const ownRow = (i: number) => orgRows[i]?.items.find((o) => o.id === summary.org.id) ?? null;
  const currentRow = current ? ownRow(Math.max(0, open.findIndex((e) => e.slug === current.slug))) : null;
  const myPledges = pledges?.items ?? [];
  const promisedItems = myPledges.reduce((a, p) => a + p.remaining, 0);

  // Needs your attention.
  const todo: Todo[] = [];
  for (const f of summary.feedback ?? []) {
    if (f.kind === 'verified') continue;
    const title =
      f.kind === 'correction'
        ? `Correction proposed: ${f.reference}`
        : f.kind === 'question'
          ? `Question on ${f.reference}`
          : f.kind === 'rejected'
            ? `Rejected: ${f.reference}`
            : `Disputed: ${f.reference}`;
    todo.push({
      // One entry can get a correction and a question in the same minute: the kind keeps keys unique.
      key: `f-${f.distributionId}-${f.at}-${f.kind}`,
      tone: M75,
      title,
      detail: f.note ?? `From ${f.by}, ${fmtDayMonth(f.at)}.`,
      action: f.kind === 'correction' ? 'Review correction' : f.kind === 'question' ? 'Answer' : 'Open dispute',
      href: `/workspace/ledger/${f.distributionId}`,
    });
  }
  for (const p of summary.promisesDue ?? []) {
    const item = items.get(p.itemCode);
    const due = dueLabel(p.expectedBy, now);
    const delivered = p.quantity - p.remaining;
    todo.push({
      key: `p-${p.id}`,
      tone: M50,
      title: `Promise ${due.late ? due.text.toLowerCase() : `due ${due.text.toLowerCase()}`}: ${item ? itemPhrase(item, p.quantity) : p.itemCode}, ${wherePhrase(p)}`,
      detail: `${delivered > 0 ? `${fmt(delivered)} delivered so far.` : 'Nothing delivered yet.'} Report the other ${fmt(p.remaining)} or move the date.`,
      action: 'Report delivery',
      href: `/workspace/distributions/new?pledge=${p.id}&emergency=${encodeURIComponent(slug ?? '')}`,
    });
  }
  if (summary.drafts > 0) {
    todo.push({
      key: 'drafts',
      tone: '#6B727C',
      title: `${summary.drafts} ${summary.drafts === 1 ? 'entry is' : 'entries are'} waiting for approval`,
      detail: 'Your manager approves them before they become public and count in the gap.',
      action: 'See entries',
      href: '/workspace/ledger?status=pending_approval',
    });
  }
  for (const d of summary.recent.filter((r) => r.level === 1 && !r.hasSignedList && r.status !== 'withdrawn' && r.status !== 'rejected').slice(0, 2)) {
    todo.push({
      key: `e-${d.id}`,
      tone: DELIVERED,
      title: `Add the signed list for ${linesPhrase(d.lines, items)}, ${wherePhrase(d)}`,
      detail: 'With a scanned list this entry moves from level 1 to level 3.',
      action: 'Add evidence',
      href: `/workspace/ledger/${d.id}`,
    });
  }

  const gapRows = summary.gapsNearYou.slice(0, 5).map((g) => {
    const row = grid?.rows.find((r) => r.districtPcode === g.districtPcode);
    const cell = row ? cellFor(row.cells, g.itemCode) : undefined;
    return { g, row, cell, item: items.get(g.itemCode) };
  });
  const gapDistricts = [...new Set(gapRows.map((r) => r.g.districtName))];
  const gapProvinces = [...new Set(gapRows.map((r) => r.row?.provinceName).filter((x): x is string => !!x))];
  const dayFor = (s: string) => {
    const e = emergencyList?.items.find((x) => x.slug === s);
    return e ? (e.day ?? dayNumber(e.startedOn, now)) : null;
  };

  return (
    <>
      <div className={styles.head}>
        <div className={styles.headText}>
          <span className={styles.date}>{fmtLongDate(now)}</span>
          <h1 className={styles.h1}>
            {greeting(now)}, {firstName(me.user.name)}
          </h1>
        </div>
        <div className={styles.actions}>
          <Link href="/workspace/upload" className="btn">
            Upload a sheet
          </Link>
          <Link href={`/workspace/pledges${slug ? `?emergency=${slug}` : ''}`} className="btn">
            Promise items
          </Link>
          <Link href={`/workspace/distributions/new${slug ? `?emergency=${slug}` : ''}`} className="btn btn-primary">
            Report a distribution
          </Link>
        </div>
      </div>

      <section aria-label={current ? `This response: ${current.title}` : 'This response'} className={styles.stats}>
        <div>
          <span className={styles.statValue}>{fmt(currentRow?.familiesReached ?? 0)}</span>
          <span className={styles.statLabel}>Families reached this response</span>
        </div>
        <div>
          <span className={styles.statValue}>{fmt(currentRow?.distributions ?? 0)}</span>
          <span className={styles.statLabel}>Ledger entries we submitted</span>
        </div>
        <div>
          <span className={styles.statValue}>{fmt(myPledges.length)}</span>
          <span className={styles.statLabel}>
            Open promises ({fmt(promisedItems)} {promisedItems === 1 ? 'item' : 'items'})
          </span>
        </div>
        <div>
          <span className={`${styles.statValue} ${summary.flagged > 0 ? styles.statRed : ''}`}>{fmt(summary.flagged)}</span>
          <span className={styles.statLabel}>{summary.flagged === 1 ? 'Entry disputed' : 'Entries disputed'}</span>
        </div>
      </section>

      <section aria-labelledby="todo-h" className={styles.block}>
        <div className={styles.blockHead}>
          <h2 id="todo-h" className={styles.h2}>
            Needs your attention
          </h2>
          <span className={styles.count}>
            {todo.length} {todo.length === 1 ? 'item' : 'items'}
          </span>
        </div>
        {todo.length ? (
          <ol className={styles.todo}>
            {todo.slice(0, 6).map((t) => (
              <li key={t.key}>
                <span className={styles.dot} style={{ background: t.tone }} aria-hidden="true" />
                <span className={styles.todoText}>
                  <span className={styles.todoTitle}>{t.title}</span>
                  <span className={styles.todoDetail}>{t.detail}</span>
                </span>
                <Link href={t.href} className={`btn ${styles.todoAction}`}>
                  {t.action}
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.empty}>Nothing needs you right now. New questions from the cluster and promises falling due show up here.</p>
        )}
      </section>

      <section aria-labelledby="promises-h" className={styles.block}>
        <div className={styles.blockHead}>
          <h2 id="promises-h" className={styles.h2}>
            Our open promises
          </h2>
          <Link href="/workspace/ledger?view=promises" style={{ fontSize: 13 }}>
            All promises
          </Link>
        </div>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Open promises, scrolls sideways">
          <table className={styles.table}>
            <thead>
              <tr className={`thead ${styles.promiseGrid} ${styles.thead}`}>
                <th scope="col">Item</th>
                <th scope="col">Where</th>
                <th scope="col" className="num">
                  Promised
                </th>
                <th scope="col">Delivered so far</th>
                <th scope="col">Due</th>
              </tr>
            </thead>
            <tbody>
              {myPledges.length === 0 && (
                <tr className={`trow ${styles.promiseGrid}`}>
                  <td style={{ gridColumn: '1 / -1', color: 'var(--graphite)' }}>
                    No open promises. <Link href="/workspace/pledges">Promise items</Link> where a gap is not covered yet.
                  </td>
                </tr>
              )}
              {myPledges.slice(0, 8).map((p) => {
                const item = items.get(p.itemCode);
                const done = p.quantity - p.remaining;
                const pct = p.quantity ? Math.round((100 * done) / p.quantity) : 0;
                const due = dueLabel(p.expectedBy, now);
                return (
                  <tr key={p.id} className={`trow ${styles.promiseGrid}`}>
                    <th scope="row" className={styles.itemCell} style={{ fontWeight: 400 }}>
                      {item && <ItemIcon kind={item.icon} size={20} />}
                      {item?.name ?? p.itemCode}
                    </th>
                    <td className={styles.where}>{wherePhrase(p)}</td>
                    <td className={`num ${styles.qty}`}>{fmt(p.quantity)}</td>
                    <td>
                      <span className={styles.progress}>
                        <span className={styles.track} role="img" aria-label={`${fmt(done)} of ${fmt(p.quantity)} delivered`}>
                          <span style={{ width: `${pct}%` }} />
                        </span>
                        <span className={styles.pct}>{pct}%</span>
                      </span>
                    </td>
                    <td className={due.soon ? styles.late : styles.due}>{due.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.twoCol} aria-label="Gaps and responses">
        <div className={styles.col}>
          <h2 className={styles.h2}>Gaps where we already work</h2>
          {gapRows.length ? (
            <>
              <p className={styles.sub}>
                {joinWords(gapDistricts)}
                {gapProvinces.length ? `, ${gapProvinces.join(', ')}` : ''}. Missing after all promises.
              </p>
              <ul className={styles.gaps}>
                {gapRows.map(({ g, cell, item }) => {
                  const w = cell ? barWidths(cell) : null;
                  return (
                    <li key={`${g.districtPcode}-${g.itemCode}`}>
                      {item ? <ItemIcon kind={item.icon} size={20} /> : <span />}
                      <span>
                        <strong>{item?.name ?? g.itemCode}</strong> · {g.districtName}
                      </span>
                      <span className={styles.gapNum}>{fmt(g.missing)}</span>
                      <span
                        className={styles.gapBar}
                        role="img"
                        aria-label={cell ? `${fmt(cell.delivered)} delivered, ${fmt(cell.promised)} promised, ${fmt(cell.missing)} missing of ${fmt(cell.need)}` : `${fmt(g.missing)} missing`}
                      >
                        <span style={{ width: `${w?.delivered ?? 0}%` }} />
                        <span style={{ width: `${w?.promised ?? 0}%` }} />
                      </span>
                    </li>
                  );
                })}
              </ul>
              <Link href={`/workspace/pledges${slug ? `?emergency=${slug}` : ''}`} className={styles.link}>
                Promise to cover one of these
              </Link>
            </>
          ) : (
            <p className={styles.empty}>No gaps recorded in the districts where you report.</p>
          )}
        </div>
        <div className={styles.col}>
          <h2 className={styles.h2}>Our active responses</h2>
          <ul className={styles.responses}>
            {open.length === 0 && <li className={styles.respDetail}>No active responses.</li>}
            {open.slice(0, 4).map((e, i) => {
              const row = ownRow(i);
              const day = dayFor(e.slug);
              const itemsDone = (row?.delivered ?? []).filter((c) => c.delivered > 0).map((c) => items.get(c.itemCode)?.shortName.toLowerCase() ?? c.itemCode);
              const where = row?.districts?.length ? ` in ${joinWords(row.districts)}` : '';
              const detail = row
                ? `${itemsDone.length ? `We report ${joinWords(itemsDone)}${where}` : 'No deliveries reported yet'} · ${fmt(row.distributions)} ${row.distributions === 1 ? 'entry' : 'entries'}`
                : 'No entries yet';
              return (
                <li key={e.slug}>
                  <span className={styles.respHead}>
                    <Link href={`/emergencies/${e.slug}`} className={styles.respName}>
                      {e.title}
                    </Link>
                    {day !== null && <span className={styles.respDay}>Day {day}</span>}
                  </span>
                  <span className={styles.respDetail}>{detail}</span>
                </li>
              );
            })}
          </ul>
          <h3 className={styles.h3}>Feedback on our entries</h3>
          {summary.feedback?.length ? (
            <ul className={styles.feedback}>
              {summary.feedback.slice(0, 5).map((f) => {
                const tag = FEEDBACK_TAG[f.kind] ?? FEEDBACK_TAG.question!;
                return (
                  <li key={`${f.distributionId}-${f.at}-${f.kind}`}>
                    <span className={`${styles.fbTag} ${styles[tag.cls]}`}>{tag.label}</span>
                    <span className={styles.fbText}>
                      <Link href={`/workspace/ledger/${f.distributionId}`}>{f.reference}</Link>: {f.note ?? `by ${f.by}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.sub}>No feedback yet. Coordinators’ checks and questions appear here.</p>
          )}
        </div>
      </section>
    </>
  );
}
