// W12 · Our ledger (design/canvas/W12-Ledger.dc.html): every promise and distribution
// of the signed-in organisation, filters in the URL, the chosen entry in the side panel.
import type { Metadata } from 'next';
import Link from 'next/link';
import { EmptyState } from '@/components/states/EmptyState';
import { ItemIcon } from '@/components/ItemIcon';
import { AutoSubmitSelect } from '@/components/filters/AutoSubmitSelect';
import { History } from '@/components/workspace/History';
import { authedGet, authedGetOptional, getMeta, publicGet, referenceNow } from '@/lib/api/server';
import type { DistributionPrivate, EmergencySummary, Item, Me, Paged, PledgePublic } from '@/lib/api/types';
import { fmt, fmtDate, fmtDayMonth, kabulToday } from '@/lib/format';
import { itemPhrase } from '@/lib/gap';
import { itemMap, ledgerStatusTag, linesPhrase, pledgeRef, pledgeStatusTag, tagClass, wherePhrase, type TagTone } from '@/lib/labels';
import { PledgeActions } from './PledgeActions';
import styles from './ledger.module.css';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Our ledger' };

type Search = { emergency?: string; type?: string; view?: string; item?: string; since?: string; status?: string; q?: string; page?: string; entry?: string; created?: string };

type Row = {
  key: string;
  ref: string;
  date: string;
  icon: Item['icon'] | null;
  kind: 'Delivered' | 'Promised';
  what: string;
  where: string;
  hh: string;
  tag: { label: string; tone: TagTone };
  status: string;
  struck: boolean;
  items: string[];
  search: string;
  d?: DistributionPrivate;
  p?: PledgePublic;
};

const PAGE_SIZE = 10;
const STATUS_FILTERS = [
  ['all', 'All'],
  ['draft', 'Draft'],
  ['submitted', 'Submitted'],
  ['l12', 'Verified L1–L2'],
  ['l34', 'Verified L3–L4'],
  ['disputed', 'Disputed'],
  ['corrected', 'Corrected'],
  ['withdrawn', 'Withdrawn'],
] as const;

function matchesStatus(r: Row, s: string): boolean {
  const d = r.d;
  switch (s) {
    case 'draft':
      return d ? d.status === 'pending_approval' : r.p?.status === 'draft';
    case 'pending_approval':
      return d?.status === 'pending_approval';
    case 'submitted':
      return d?.status === 'submitted';
    case 'l12':
      return d?.status === 'verified' && d.level <= 2;
    case 'l34':
      return d?.status === 'verified' && d.level >= 3;
    case 'disputed':
      return d?.status === 'flagged';
    case 'corrected':
      return !!d && ((d.version ?? 1) > 1 || d.history.some((h) => h.action === 'edited' || h.action === 'correction_accepted'));
    case 'withdrawn':
      return d ? d.status === 'withdrawn' : r.p?.status === 'withdrawn';
    default:
      return true;
  }
}

export default async function LedgerPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const type = sp.type ?? (sp.view === 'promises' ? 'promises' : 'all');
  const [me, meta, list, itemsRes] = await Promise.all([
    authedGet<Me>('/me'),
    getMeta(),
    publicGet<{ items: EmergencySummary[] }>('/emergencies'),
    publicGet<{ items: Item[] }>('/items'),
  ]);
  const now = referenceNow(meta);
  const today = kabulToday(now);
  const emergencies = list.items;
  const emergency = emergencies.find((e) => e.slug === sp.emergency) ?? emergencies.find((e) => e.status !== 'closed') ?? emergencies[0] ?? null;
  const eq = emergency ? `&emergency=${encodeURIComponent(emergency.slug)}` : '';
  const [dists, pledges] = await Promise.all([
    type === 'promises' ? null : authedGetOptional<Paged<DistributionPrivate>>(`/distributions?mine=true&limit=200${eq}`),
    type === 'distributions' ? null : authedGetOptional<Paged<PledgePublic>>(`/pledges?mine=true&limit=200${eq}`),
  ]);
  const items = itemMap(itemsRes.items);

  const rows: Row[] = [
    ...(dists?.items ?? []).map((d): Row => {
      const first = items.get(d.lines[0]?.itemCode ?? '');
      return {
        key: `d-${d.id}`,
        ref: d.reference,
        date: d.deliveredOn,
        icon: first?.icon ?? null,
        kind: 'Delivered',
        what: linesPhrase(d.lines, items),
        where: wherePhrase(d),
        hh: fmt(d.householdsReached),
        tag: ledgerStatusTag(d),
        status: d.status,
        struck: d.status === 'withdrawn',
        items: d.lines.map((l) => l.itemCode),
        search: `${d.reference} ${d.place?.name ?? ''} ${d.districtName} ${d.lines.map((l) => items.get(l.itemCode)?.name ?? l.itemCode).join(' ')}`.toLowerCase(),
        d,
      };
    }),
    ...(pledges?.items ?? []).map((p): Row => {
      const item = items.get(p.itemCode);
      return {
        key: `p-${p.id}`,
        ref: pledgeRef(p.id, p.reference),
        date: p.createdAt.slice(0, 10),
        icon: item?.icon ?? null,
        kind: 'Promised',
        what: `${item ? itemPhrase(item, p.quantity) : `${fmt(p.quantity)} × ${p.itemCode}`}${p.expectedBy ? ` by ${fmtDayMonth(p.expectedBy)}` : ''}`,
        where: wherePhrase(p),
        hh: '—',
        tag: p.status === 'draft' ? { label: 'Draft', tone: 'grey' } : p.status === 'open' && !(p.expectedBy && p.expectedBy < today) ? { label: 'Open promise', tone: 'promise' } : pledgeStatusTag(p, today),
        status: p.status,
        struck: p.status === 'withdrawn',
        items: [p.itemCode],
        search: `${pledgeRef(p.id, p.reference)} ${p.place?.name ?? ''} ${p.districtName} ${item?.name ?? p.itemCode}`.toLowerCase(),
        p,
      };
    }),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.ref.localeCompare(a.ref));

  const sinceDays = sp.since === '7' ? 7 : sp.since === '30' ? 30 : null;
  const sinceDate = sinceDays ? new Date(Date.parse(today) - sinceDays * 86_400_000).toISOString().slice(0, 10) : emergency?.startedOn ?? null;
  const q = (sp.q ?? '').trim().toLowerCase().slice(0, 100);
  const base = rows.filter(
    (r) => (!sp.item || r.items.includes(sp.item)) && (!q || r.search.includes(q)) && (!sinceDate || r.date >= sinceDate),
  );
  const status = sp.status ?? 'all';
  const filtered = base.filter((r) => matchesStatus(r, status));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1));
  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const selected = rows.find((r) => r.key === sp.entry) ?? null;

  const keep = (patch: Partial<Search>) => {
    const out = new URLSearchParams();
    const merged: Search = { emergency: emergency?.slug, type: type === 'all' ? undefined : type, item: sp.item, since: sp.since, status: status === 'all' ? undefined : status, q: sp.q, entry: sp.entry, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) out.set(k, v);
    return `/workspace/ledger?${out.toString()}`;
  };
  const counts = Object.fromEntries(STATUS_FILTERS.map(([k]) => [k, base.filter((r) => matchesStatus(r, k)).length]));
  const capped = (dists?.nextCursor ?? null) !== null || (pledges?.nextCursor ?? null) !== null;

  return (
    <>
      <div className={styles.head}>
        <div className={styles.headText}>
          <h1 className={styles.h1}>Our ledger</h1>
          <p className={styles.lead}>
            Every promise and distribution {me.org?.name ?? 'your organisation'} has entered. Entries are never deleted; a correction adds a new version.
          </p>
        </div>
        <div className={styles.exports}>
          <a className="btn" href={`/bff/exports/distributions.csv?mine=true${eq}`} download>
            Export CSV
          </a>
          <a className="btn" href="/bff/exports/distributions.csv?mine=true" download>
            Export for donor report
          </a>
        </div>
      </div>

      {sp.created && (
        <p role="status" className="callout">
          {sp.created === '1' ? 'Your promise is saved.' : `${sp.created} promises are saved.`} They show on the public page as hatched blue until you report the
          delivery.
        </p>
      )}

      <form action="/workspace/ledger" method="get" className={styles.filters} role="search" aria-label="Filter the ledger">
        <label className={`${styles.filterField} ${styles.search}`}>
          Search
          <input type="search" name="q" defaultValue={sp.q} placeholder="Village, item or entry ID" className="input input-38" maxLength={100} />
        </label>
        <AutoSubmitSelect
          name="emergency"
          label="Emergency"
          value={emergency?.slug ?? ''}
          className={`${styles.filterField} ${styles.emergency}`}
          options={emergencies.map((e) => ({ value: e.slug, label: e.title }))}
        />
        <AutoSubmitSelect
          name="type"
          label="Type"
          value={type}
          className={styles.filterField}
          options={[
            { value: 'all', label: 'All' },
            { value: 'distributions', label: 'Distributions' },
            { value: 'promises', label: 'Promises' },
          ]}
        />
        <AutoSubmitSelect
          name="item"
          label="Item"
          value={sp.item ?? ''}
          className={styles.filterField}
          options={[{ value: '', label: 'All items' }, ...itemsRes.items.map((i) => ({ value: i.code, label: i.name }))]}
        />
        <AutoSubmitSelect
          name="since"
          label="Dates"
          value={sp.since ?? ''}
          className={styles.filterField}
          options={[
            { value: '', label: emergency ? `Since ${fmtDayMonth(emergency.startedOn)}` : 'All dates' },
            { value: '30', label: 'Last 30 days' },
            { value: '7', label: 'Last 7 days' },
          ]}
        />
        {status !== 'all' && <input type="hidden" name="status" value={status} />}
        <noscript>
          <button type="submit" className="btn btn-sm">
            Apply
          </button>
        </noscript>
      </form>

      <nav aria-label="Status" className={styles.statuses}>
        {STATUS_FILTERS.filter(([k]) => k !== 'withdrawn' || (counts.withdrawn ?? 0) > 0).map(([k, label]) => (
          <Link key={k} href={keep({ status: k === 'all' ? undefined : k, page: undefined })} className={styles.statusPill} aria-current={status === k ? 'true' : undefined}>
            {label} <span className={styles.statusN}>{counts[k] ?? 0}</span>
          </Link>
        ))}
      </nav>

      <div className={styles.body}>
        <div className={styles.listCol}>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Entries, scrolls sideways">
            <table className={styles.table}>
              <caption className="sr-only">Entries, newest first</caption>
              <thead>
                <tr className={`thead ${styles.grid}`}>
                  <th scope="col">Entry</th>
                  <th scope="col">Date</th>
                  <th scope="col">What</th>
                  <th scope="col">Where</th>
                  <th scope="col" className="num">
                    <abbr title="Households">HH</abbr>
                  </th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.key} className={`trow ${styles.grid} ${styles.row} ${selected?.key === r.key ? styles.rowSelected : ''}`}>
                    <td>
                      <Link href={keep({ entry: r.key, page: String(page) })} scroll={false} className={styles.idLink} aria-current={selected?.key === r.key ? 'true' : undefined}>
                        {r.ref}
                      </Link>
                    </td>
                    <td>{fmtDayMonth(r.date)}</td>
                    <td>
                      <span className={styles.what}>
                        {r.icon && <ItemIcon kind={r.icon} size={18} />}
                        <span className={r.struck ? styles.struck : undefined}>
                          <span className={`${styles.kind} ${r.kind === 'Promised' ? styles.kindPromise : ''}`}>{r.kind}</span> {r.what}
                        </span>
                      </span>
                    </td>
                    <td>{r.where}</td>
                    <td className="num">{r.hh}</td>
                    <td>
                      <span className={tagClass(r.tag.tone)}>{r.tag.label}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length === 0 &&
            (rows.length === 0 ? (
              <EmptyState icon="ledger" title="Your ledger is empty" action={{ href: '/workspace/distributions/new', label: 'Report a distribution' }}>
                Report your first distribution, or <Link href="/workspace/upload">upload a sheet</Link> of past ones. Each entry is checked
                against the need before it goes public.
              </EmptyState>
            ) : (
              <p className={styles.empty}>No entries match these filters.</p>
            ))}
          <div className={styles.pager}>
            <span>
              Showing {fmt(shown.length)} of {fmt(filtered.length)} {filtered.length === 1 ? 'entry' : 'entries'}
              {capped ? ' (latest 200 of each kind)' : ''}
            </span>
            <span className={styles.pagerButtons}>
              {page > 1 ? <Link href={keep({ page: String(page - 1) })}>Previous</Link> : <span aria-disabled="true">Previous</span>}
              {page < pages ? <Link href={keep({ page: String(page + 1) })}>Next</Link> : <span aria-disabled="true">Next</span>}
            </span>
          </div>
        </div>

        {selected && (
          <aside aria-label={`Entry ${selected.ref}`} className={styles.aside}>
            {selected.d ? <DistributionPanel d={selected.d} items={items} /> : selected.p ? <PledgePanel p={selected.p} items={items} today={today} /> : null}
          </aside>
        )}
      </div>
    </>
  );
}

function DistributionPanel({ d, items }: { d: DistributionPrivate; items: ReturnType<typeof itemMap> }) {
  const tag = ledgerStatusTag(d);
  const editable = d.status === 'submitted' || d.status === 'flagged' || d.status === 'pending_approval';
  const explain =
    d.status === 'flagged'
      ? (d.flagReason ?? 'A coordinator marked this entry disputed.') + ' Until this is settled the public page shows the entry as disputed.'
      : d.status === 'pending_approval'
        ? 'Waiting for your organisation’s manager to approve it. It is not public yet and does not count in the gap.'
        : d.status === 'withdrawn'
          ? `Withdrawn: ${d.withdrawnReason ?? 'no reason given'}. The public page keeps it struck through.`
          : d.status === 'rejected'
            ? `Rejected by a coordinator${d.flagReason ? `: ${d.flagReason}` : '.'}`
            : `${d.householdsReached ? `${fmt(d.householdsReached)} households, ` : ''}delivered ${fmtDate(d.deliveredOn)}.`;
  return (
    <>
      <div className={styles.asideTop}>
        <span className={styles.ref}>
          {d.reference}
          {d.version ? ` · version ${d.version}` : ''}
        </span>
        <h2 className={styles.h2}>
          {linesPhrase(d.lines, items)}, {wherePhrase(d)}
        </h2>
        <span className={`${tagClass(tag.tone)} ${styles.statusBig}`}>
          {d.status === 'flagged' ? `Disputed${d.proposedCorrection ? ': correction proposed' : ''}` : tag.label}
        </span>
      </div>
      <p className={styles.asideText}>{explain}</p>
      <div className={styles.asideActions}>
        <Link href={`/workspace/ledger/${d.id}${d.proposedCorrection ? '#correction' : editable ? '#edit' : ''}`} className="btn btn-primary btn-sm" style={{ height: 38 }}>
          {d.proposedCorrection ? 'Answer the correction' : editable ? 'Correct this entry' : 'Open entry'}
        </Link>
        {d.status !== 'withdrawn' && (
          <Link href={`/workspace/ledger/${d.id}#reply`} className="btn btn-sm" style={{ height: 38 }}>
            Reply to the cluster
          </Link>
        )}
        {d.status !== 'withdrawn' && d.status !== 'rejected' && (
          <Link href={`/workspace/ledger/${d.id}#withdraw`} className="btn btn-sm btn-danger" style={{ height: 38 }}>
            Withdraw
          </Link>
        )}
      </div>
      <div>
        <h3 className={styles.h3}>History</h3>
        <History
          variant="rail"
          entries={d.history}
          extra={(d.replies ?? []).map((r) => ({ at: r.at, by: `${r.by}, ${r.org}`, title: 'replied:', note: r.message }))}
        />
      </div>
    </>
  );
}

function PledgePanel({ p, items, today }: { p: PledgePublic; items: ReturnType<typeof itemMap>; today: string }) {
  const item = items.get(p.itemCode);
  const tag = p.status === 'draft' ? { label: 'Draft', tone: 'grey' as TagTone } : pledgeStatusTag(p, today);
  const delivered = p.quantity - p.remaining;
  return (
    <>
      <div className={styles.asideTop}>
        <span className={styles.ref}>{pledgeRef(p.id, p.reference)} · promise</span>
        <h2 className={styles.h2}>
          {item ? itemPhrase(item, p.quantity) : p.itemCode}, {wherePhrase(p)}
        </h2>
        <span className={`${tagClass(tag.tone)} ${styles.statusBig}`}>{tag.label}</span>
      </div>
      <p className={styles.asideText}>
        {fmt(delivered)} of {fmt(p.quantity)} delivered so far
        {p.expectedBy ? `; due ${fmtDate(p.expectedBy)}` : ''}. Promised on {fmtDate(p.createdAt.slice(0, 10))}.
        {p.status === 'draft' ? ' Drafts are only visible to your organisation.' : ''}
      </p>
      <PledgeActions id={p.id} status={p.status} expectedBy={p.expectedBy} today={today} />
    </>
  );
}
