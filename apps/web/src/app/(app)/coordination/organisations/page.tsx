// W17 · Organisation registry (design/canvas/W17-Organisations.dc.html): requests to join,
// every organisation with its reporting quality, and suspend / reinstate.
import type { Metadata } from 'next';
import Link from 'next/link';
import { authedGet, authedGetOptional, getMeta, referenceNow } from '@/lib/api/server';
import type { Me, OrgClaim, OrgType, Paged, RegistryDuplicatePair, RegistryRow } from '@/lib/api/types';
import { claimChanges } from '@/lib/claims';
import { fmt, fmtAgo, fmtMonthYear } from '@/lib/format';
import { ORG_TYPE_LABEL } from '@/lib/labels';
import { DuplicatePair } from './DuplicatePair';
import { ClaimActions, InviteOrganisation, OrgRowMenu, RequestActions } from './RegistryActions';
import styles from './registry.module.css';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Organisation registry' };

type Search = { q?: string; type?: string; scope?: string; more?: string; pair?: string };

/** Seeded (not joined) organisations shown per step of "Show more". */
const SEEDED_STEP = 50;

const TYPES: OrgType[] = ['national_ngo', 'international_ngo', 'un_agency', 'red_cross_red_crescent', 'government', 'private_sector', 'coordination'];

/** The registry is a few hundred rows: read every page (up to MAX_PAGES × 200) so the count is real. */
const MAX_PAGES = 5;
async function registryPages(query: URLSearchParams): Promise<Paged<RegistryRow>> {
  const items: RegistryRow[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams(query);
    if (cursor) q.set('cursor', cursor);
    const res: Paged<RegistryRow> = await authedGet<Paged<RegistryRow>>(`/registry?${q.toString()}`);
    items.push(...res.items);
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  return { items, nextCursor: cursor };
}

function places(list: string[]): string {
  if (list.length === 0) return '';
  if (list.length > 2) return `${list.length} provinces`;
  return list.join(', ');
}

function qualityTone(n: number): string | undefined {
  return n >= 75 ? styles.qGood : n >= 50 ? styles.qMid : styles.qLow;
}

export default async function RegistryPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const q = (sp.q ?? '').trim().slice(0, 100);
  const type = TYPES.includes(sp.type as OrgType) ? (sp.type as OrgType) : '';
  const membersOnly = sp.scope === 'members';
  const query = new URLSearchParams({ limit: '200' });
  if (q) query.set('q', q);
  const [claims, pending, all, meta, me, duplicates] = await Promise.all([
    // Applications (decision 1); an API without claims falls back to the pending organisations.
    authedGetOptional<{ items: OrgClaim[] }>('/claims'),
    authedGet<Paged<RegistryRow>>('/registry?status=pending&limit=50'),
    registryPages(query),
    getMeta(),
    authedGet<Me>('/me'),
    authedGetOptional<{ items: RegistryDuplicatePair[] }>('/registry/duplicates'),
  ]);
  // W-24: suspected duplicate spellings, one pair at a time (?pair=N, 1-based, wraps around).
  const pairs = duplicates?.items ?? [];
  const pairIndex = pairs.length ? Math.min(pairs.length, Math.max(1, Number.parseInt(sp.pair ?? '1', 10) || 1)) : 0;
  const pairHref = (n: number) => {
    const next = new URLSearchParams();
    if (sp.q) next.set('q', sp.q);
    if (type) next.set('type', type);
    if (membersOnly) next.set('scope', 'members');
    if (sp.more) next.set('more', sp.more);
    next.set('pair', String(n));
    return `/coordination/organisations?${next.toString()}#dup-h`;
  };
  const now = referenceNow(meta);
  // W17: members first (they report), then organisations seeded from the 3W lists, a page at a time.
  const matching = all.items.filter((o) => (!type || o.type === type) && (!membersOnly || o.status !== 'listed') && o.status !== 'pending');
  const members = matching.filter((o) => o.status !== 'listed');
  const seededAll = matching.filter((o) => o.status === 'listed');
  const seededShown = Math.min(seededAll.length, SEEDED_STEP * Math.max(1, Number.parseInt(sp.more ?? '1', 10) || 1));
  const rows = [...members, ...seededAll.slice(0, seededShown)];
  const moreHref = (() => {
    const next = new URLSearchParams();
    if (sp.q) next.set('q', sp.q);
    if (type) next.set('type', type);
    if (membersOnly) next.set('scope', 'members');
    next.set('more', String(seededShown / SEEDED_STEP + 1));
    return `/coordination/organisations?${next.toString()}#all-h`;
  })();
  const total = all.items.length;

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <span className={styles.crumbs}>Coordination / Organisations</span>
          <h1 className={styles.h1}>Organisation registry</h1>
          <p className={styles.lead}>
            {fmt(total)}
            {all.nextCursor ? '+' : ''} organisations. The list was seeded from ten years of OCHA “who does what where” reports; each one claims its
            own record when it joins.
          </p>
        </div>
        <InviteOrganisation />
      </div>

      <section className={styles.section} aria-labelledby="pending-h">
        <div className={styles.sectionHead}>
          <h2 id="pending-h" className={styles.h2}>
            Waiting to join · {fmt(claims ? claims.items.length : pending.items.length)}
          </h2>
          <span className={styles.sectionNote}>Check the registration number before approving</span>
        </div>
        <div className={styles.requests}>
          {(claims ? claims.items.length : pending.items.length) === 0 && <p className={styles.emptyRow}>No organisation is waiting.</p>}
          {claims?.items.map((c) => (
            <article key={c.id} className={styles.request} aria-labelledby={`claim-${c.id}`}>
              <div className={styles.requestWho}>
                <span id={`claim-${c.id}`} className={styles.requestName}>
                  {c.proposed.name}
                </span>
                <span className={styles.requestMeta}>
                  {[
                    ORG_TYPE_LABEL[c.proposed.type],
                    places(c.proposed.provinces),
                    `requested by ${c.applicant.name}${c.applicant.jobTitle ? `, ${c.applicant.jobTitle}` : ''}`,
                    fmtAgo(c.createdAt, now),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <span className={styles.requestMeta}>
                  <bdi>{c.applicant.email}</bdi>
                  {c.applicant.phone ? (
                    <>
                      {' · '}
                      <bdi>{c.applicant.phone}</bdi>
                    </>
                  ) : null}
                </span>
              </div>
              <div className={styles.requestCheck}>
                <span className={c.proposed.registrationNo ? styles.regOk : styles.regMissing}>
                  {c.proposed.registrationNo ? (
                    <>
                      Registration no. <span className="mono">{c.proposed.registrationNo}</span>
                    </>
                  ) : (
                    'No registration number given'
                  )}
                </span>
                <span className={styles.requestMeta}>
                  {c.kind === 'existing' ? (
                    <>
                      Claims the listed record <Link href={`/organisations/${encodeURIComponent(c.registry.slug)}`}>{c.registry.name}</Link>
                    </>
                  ) : (
                    [c.proposed.networks.length ? `Networks: ${c.proposed.networks.join(', ')}` : null, c.proposed.clusters.length ? `Clusters: ${c.proposed.clusters.join(', ')}` : null]
                      .filter(Boolean)
                      .join(' · ') || 'New organisation, no 3W history'
                  )}
                </span>
              </div>
              <ClaimActions id={c.id} name={c.proposed.name} kind={c.kind} changes={c.kind === 'existing' ? claimChanges(c) : []} />
            </article>
          ))}
          {!claims && pending.items.map((o) => (
            <div key={o.id} className={styles.request}>
              <div className={styles.requestWho}>
                <span className={styles.requestName}>{o.name}</span>
                <span className={styles.requestMeta}>
                  {[ORG_TYPE_LABEL[o.type], places(o.provinces), o.contactName ? `requested by ${o.contactName}` : null, fmtAgo(o.appliedAt, now)]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {o.contactEmail && (
                  <span className={styles.requestMeta}>
                    <bdi>{o.contactEmail}</bdi>
                  </span>
                )}
              </div>
              <div className={styles.requestCheck}>
                <span className={o.registrationNo ? styles.regOk : styles.regMissing}>
                  {o.registrationNo ? (
                    <>
                      Registration no. <span className="mono">{o.registrationNo}</span>
                    </>
                  ) : (
                    'No registration number given'
                  )}
                </span>
                <span className={styles.requestMeta}>
                  {o.aliases.length
                    ? `Seen in 3W reports as “${o.aliases[0]}”`
                    : [o.networks.length ? `Networks: ${o.networks.join(', ')}` : null, o.clusters.length ? `Clusters: ${o.clusters.join(', ')}` : null]
                        .filter(Boolean)
                        .join(' · ') || 'No 3W history'}
                </span>
              </div>
              <RequestActions id={o.id} name={o.name} hasHistory={o.aliases.length > 0} />
            </div>
          ))}
        </div>
      </section>

      {pairs.length > 0 && (
        <section className={styles.section} aria-labelledby="dup-h">
          <div className={styles.sectionHead}>
            <h2 id="dup-h" className={styles.h2}>
              Same organisation, different spellings · {fmt(pairs.length)} {pairs.length === 1 ? 'pair' : 'pairs'}
            </h2>
            <span className={styles.sectionNote}>Names at least 70% alike, or the same acronym</span>
          </div>
          <p className={styles.dupText}>
            Old 3W reports spell names many ways. Merging joins their history under one record; the old spellings stay searchable.
          </p>
          <DuplicatePair
            key={pairIndex}
            pair={pairs[pairIndex - 1]!}
            index={pairIndex}
            total={pairs.length}
            canMerge={me.user.role === 'admin'}
            nextHref={pairHref((pairIndex % pairs.length) + 1)}
          />
        </section>
      )}

      <section className={styles.section} aria-labelledby="all-h">
        <div className={styles.sectionHead}>
          <h2 id="all-h" className={styles.h2}>
            All organisations
          </h2>
          <form method="get" action="/coordination/organisations" className={styles.filters} role="search">
            <label className={styles.search}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <circle cx="10.5" cy="10.5" r="6" />
                <path d="m15 15 5 5" />
              </svg>
              <span className="sr-only">Search organisations</span>
              <input type="search" name="q" defaultValue={q} placeholder="Search organisations" maxLength={100} />
            </label>
            <label>
              <span className="sr-only">Type</span>
              <select name="type" defaultValue={type} className="select input-36">
                <option value="">All types</option>
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {ORG_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="sr-only">Status</span>
              <select name="scope" defaultValue={membersOnly ? 'members' : ''} className="select input-36">
                <option value="">Members and seeded</option>
                <option value="members">Members only</option>
              </select>
            </label>
            <button type="submit" className="btn btn-sm">
              Show
            </button>
          </form>
        </div>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="All organisations, scrolls sideways">
          <table className={styles.table}>
            <caption className="sr-only">All organisations</caption>
            <thead>
              <tr className={`${styles.grid} ${styles.thead}`}>
                <th scope="col">Organisation</th>
                <th scope="col">Registration</th>
                <th scope="col">Type</th>
                <th scope="col">Sectors</th>
                <th scope="col">Provinces</th>
                <th scope="col">Member since</th>
                <th scope="col">Reporting quality</th>
                <td>
                  <span className="sr-only">Actions</span>
                </td>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr className={styles.emptyTr}>
                  <td colSpan={8}>No organisation matches.</td>
                </tr>
              )}
              {rows.map((o) => {
                const seeded = o.status === 'listed';
                const quality = o.reportingQualityPct;
                return (
                  <tr key={o.id} className={`${styles.grid} ${styles.row}`}>
                    <th scope="row" className={styles.nameCell}>
                      <Link href={`/organisations/${encodeURIComponent(o.slug)}`} className={styles.orgLink}>
                        {o.name}
                      </Link>
                      {o.status === 'suspended' && <span className={`tag tag-sm tag-alert ${styles.inlineTag}`}>Suspended</span>}
                    </th>
                    <td className={`mono ${styles.small}`}>{o.registrationNo ?? ''}</td>
                    <td className={styles.small}>{ORG_TYPE_LABEL[o.type]}</td>
                    <td className={styles.small}>{o.sectors.join(', ')}</td>
                    <td className={styles.small}>{places(o.provinces)}</td>
                    <td className={styles.small}>{seeded ? 'seeded' : o.joinedAt ? fmtMonthYear(o.joinedAt) : ''}</td>
                    <td>
                      {seeded || quality == null ? (
                        <span className={styles.qNone}>{seeded ? 'not joined' : 'no entries'}</span>
                      ) : (
                        <span className={styles.quality}>
                          <span className={styles.qTrack} aria-hidden="true">
                            <span className={quality >= 50 ? styles.qBar : `${styles.qBar} ${styles.qBarLow}`} style={{ width: `${quality}%` }} />
                          </span>
                          <span className={qualityTone(quality)}>{quality}%</span>
                        </span>
                      )}
                    </td>
                    <td>{!seeded && <OrgRowMenu id={o.id} name={o.name} status={o.status} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {seededShown < seededAll.length && (
          <p className={styles.footnote}>
            Showing {fmt(members.length)} members and {fmt(seededShown)} of {fmt(seededAll.length)}
            {all.nextCursor ? '+' : ''} seeded organisations. <Link href={moreHref}>Show {fmt(Math.min(SEEDED_STEP, seededAll.length - seededShown))} more</Link>
          </p>
        )}
        {seededShown >= seededAll.length && all.nextCursor && (
          <p className={styles.footnote}>Showing the first {fmt(all.items.length)}. Search to find others.</p>
        )}
        <p className={styles.footnote}>
          Reporting quality = share of entries verified at level 2 or above. Seeded = in old 3W reports, has not joined yet.
        </p>
      </section>
    </div>
  );
}
