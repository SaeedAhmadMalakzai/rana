// W16 · Items and standards (design/canvas/W16-ItemCatalogue.dc.html): the shared catalogue,
// change proposals with a second coordinator's approval, and each item's version history.
import type { Metadata } from 'next';
import Link from 'next/link';
import { ItemIcon } from '@/components/ItemIcon';
import { authedGet, authedGetOptional, getSession } from '@/lib/api/server';
import type { Item, ItemHistory } from '@/lib/api/types';
import { fmtDate } from '@/lib/format';
import { changeLines, seasonText } from '@/lib/items';
import { ruleText } from '@/lib/labels';
import { NewItemForm, ProposalDecision, ProposeChangeForm } from './ItemForms';
import styles from './items.module.css';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Items and standards' };

type Search = { q?: string; sector?: string; item?: string };

/** Histories are fetched per item; the catalogue is small (about a dozen items). */
const HISTORY_LIMIT = 60;

function listHref(sp: Search, patch: Partial<Search>): string {
  const q = new URLSearchParams();
  const next = { ...sp, ...patch };
  if (next.q) q.set('q', next.q);
  if (next.sector) q.set('sector', next.sector);
  if (next.item) q.set('item', next.item);
  const s = q.toString();
  return s ? `/coordination/items?${s}` : '/coordination/items';
}

export default async function ItemsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const [itemsRes, me] = await Promise.all([authedGet<{ items: Item[] }>('/items'), getSession()]);
  const all = [...itemsRes.items].sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
  const histories = await Promise.all(
    // Signed in: proposals are only in the history a coordinator reads.
    all.slice(0, HISTORY_LIMIT).map((i) => authedGetOptional<ItemHistory>(`/items/${encodeURIComponent(i.code)}/history`)),
  );
  const historyOf = new Map(all.map((i, k) => [i.code, histories[k] ?? null]));
  const pendingOf = (code: string) => historyOf.get(code)?.proposals.find((p) => p.status === 'proposed') ?? null;

  const sectors = [...new Set(all.map((i) => i.sector))].sort();
  const q = (sp.q ?? '').trim().toLowerCase();
  const sector = sectors.includes(sp.sector ?? '') ? (sp.sector as string) : '';
  const rows = all.filter((i) => (!sector || i.sector === sector) && (!q || i.code.toLowerCase().includes(q) || i.name.toLowerCase().includes(q)));
  const isNew = sp.item === 'new';
  const selected = isNew ? null : (all.find((i) => i.code === sp.item) ?? all.find((i) => pendingOf(i.code)) ?? null);

  const lastChange = histories
    .flatMap((h) => h?.items ?? [])
    .sort((a, b) => b.at.localeCompare(a.at))[0];

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <span className={styles.crumbs}>Coordination / Standards</span>
          <h1 className={styles.h1}>Items and standards</h1>
          <p className={styles.lead}>
            One shared list of what can be delivered and how need is counted. Every organisation reports against these codes, so a tent from one is
            the same tent as a tent from another.
          </p>
        </div>
        <div className={styles.headTools}>
          <span className={styles.version}>
            Catalogue <strong>{all.length} items</strong>
            {lastChange ? ` · last change ${fmtDate(lastChange.at)}` : ''}
          </span>
          <a className="btn btn-sm" href="/v1/exports/items.csv" download>
            Export CSV
          </a>
          <Link className="btn btn-sm btn-primary" href={listHref(sp, { item: 'new' })}>
            Propose new item
          </Link>
        </div>
      </div>

      <div className={styles.filters}>
        <form method="get" action="/coordination/items" role="search" className={styles.searchForm}>
          {sector && <input type="hidden" name="sector" value={sector} />}
          <label className={styles.search}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6" />
              <path d="m15 15 5 5" />
            </svg>
            <span className="sr-only">Search items</span>
            <input type="search" name="q" defaultValue={sp.q ?? ''} placeholder="Search code or name" maxLength={60} />
          </label>
        </form>
        <nav aria-label="Sector" className="pill-group">
          <Link href={listHref(sp, { sector: '', item: sp.item })} className="pill" aria-current={!sector ? 'true' : undefined}>
            All {all.length}
          </Link>
          {sectors.map((s) => (
            <Link key={s} href={listHref(sp, { sector: s })} className="pill" aria-current={sector === s ? 'true' : undefined}>
              {s}
            </Link>
          ))}
        </nav>
      </div>

      <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Item catalogue, scrolls sideways">
        <table className={styles.table}>
          <caption className="sr-only">Item catalogue</caption>
          <thead>
            <tr className={`${styles.grid} ${styles.thead}`}>
              <td aria-hidden="true" />
              <th scope="col">Code</th>
              <th scope="col">Item</th>
              <th scope="col">Unit</th>
              <th scope="col">Season</th>
              <th scope="col">Need rule</th>
              <th scope="col">Standard</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr className={styles.emptyTr}>
                <td colSpan={8}>No item matches.</td>
              </tr>
            )}
            {rows.map((i) => {
              const pending = pendingOf(i.code);
              const isSel = selected?.code === i.code;
              const status = pending
                ? { label: 'Change proposed', cls: styles.stChange }
                : i.status === 'draft'
                  ? { label: 'Draft', cls: styles.stDraft }
                  : { label: 'Approved', cls: styles.stOk };
              return (
                <tr key={i.code} className={isSel ? `${styles.grid} ${styles.row} ${styles.rowSel}` : `${styles.grid} ${styles.row}`}>
                  <td aria-hidden="true">
                    <ItemIcon kind={i.icon} size={18} />
                  </td>
                  <td className={styles.code}>
                    <Link href={`${listHref(sp, { item: i.code })}#panel`} aria-current={isSel ? 'true' : undefined} className={styles.codeLink}>
                      {i.code}
                    </Link>
                  </td>
                  <th scope="row" className={styles.name}>
                    {i.name}
                    <span className={styles.sector}>{i.sector}</span>
                  </th>
                  <td className={styles.small}>{i.unit}</td>
                  <td className={styles.small}>{seasonText(i)}</td>
                  <td className={styles.small}>{ruleText(i)}</td>
                  <td className={styles.small}>{i.standard ?? '—'}</td>
                  <td>
                    <span className={`${styles.status} ${status.cls}`}>{status.label}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {isNew && (
        <section id="panel" aria-labelledby="new-h" className={styles.panel}>
          <div className={styles.panelMain}>
            <h2 id="new-h" className={styles.h2}>
              Propose a new item
            </h2>
            <p className={styles.small}>New items start as drafts. They are not used for need until approved.</p>
            <NewItemForm sectors={sectors} />
          </div>
        </section>
      )}

      {selected && (
        <ItemPanel item={selected} history={historyOf.get(selected.code) ?? null} meId={me?.user.id ?? ''} />
      )}
    </div>
  );
}

function ItemPanel({ item, history, meId }: { item: Item; history: ItemHistory | null; meId: string }) {
  const pending = history?.proposals.find((p) => p.status === 'proposed') ?? null;
  const version = history?.item.version ?? item.version ?? 1;
  return (
    <section id="panel" aria-labelledby="panel-h" className={styles.panel} tabIndex={-1}>
      <div className={styles.panelMain}>
        <div className={styles.panelHead}>
          <ItemIcon kind={item.icon} size={32} />
          <div className={styles.panelTitle}>
            <span className={styles.eyebrow}>
              {item.code} · {pending ? 'change proposed' : `version ${version}`}
            </span>
            <h2 id="panel-h" className={styles.h2}>
              {item.name}
            </h2>
          </div>
        </div>
        {pending ? (
          <div className={styles.proposal}>
            <h3 className={styles.blockTitle}>Proposed change</h3>
            <ul className={styles.changeList}>
              {changeLines(pending.changes, item).map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <p className={styles.reason}>
              <strong>Reason:</strong> {pending.reason}
            </p>
            <p className={styles.small}>
              Proposed by {pending.proposedBy.name}, {fmtDate(pending.createdAt)}. Deliveries already made still count.
            </p>
          </div>
        ) : (
          <ProposeChangeForm item={item} />
        )}
      </div>

      <div className={styles.panelSide}>
        {pending && (
          <div className={styles.block}>
            <h3 className={styles.blockTitle}>Approvals (1 needed)</h3>
            <div className={styles.approvalRow}>
              <span>{pending.proposedBy.name} (proposer)</span>
              <span className={styles.approved}>Proposed {fmtDate(pending.createdAt)}</span>
            </div>
            <div className={styles.approvalRow}>
              <span>A second coordinator</span>
              <span className={styles.waiting}>Waiting</span>
            </div>
            <ProposalDecision id={pending.id} nextVersion={version + 1} isProposer={pending.proposedBy.id === meId} />
          </div>
        )}
        <div className={styles.block}>
          <h3 className={styles.blockTitle}>Version history</h3>
          {!history || history.items.length === 0 ? (
            <p className={styles.small}>No changes since the item was added.</p>
          ) : (
            <ol className={styles.history}>
              {[...history.items]
                .sort((a, b) => b.version - a.version)
                .map((h) => (
                  <li key={h.version} className={styles.historyRow}>
                    <span className={styles.v}>v{h.version}</span>
                    <span className={styles.historyText}>
                      <span>{changeLines(h.changes).join('; ') || 'First version'}</span>
                      <span className={styles.who}>
                        {h.by}, {fmtDate(h.at)}
                        {h.reason ? ` · ${h.reason}` : ''}
                      </span>
                    </span>
                  </li>
                ))}
            </ol>
          )}
          {history && history.proposals.some((p) => p.status === 'rejected') && (
            <p className={styles.small}>
              Rejected proposals: {history.proposals.filter((p) => p.status === 'rejected').length}.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
