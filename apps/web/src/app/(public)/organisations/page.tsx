// W27 · Organisations (design/canvas/W27-Organisations.dc.html)
import type { Metadata } from 'next';
import Link from 'next/link';
import { Pips } from '@/components/Pips';
import { AutoSubmitSelect } from '@/components/filters/AutoSubmitSelect';
import { Unavailable } from '@/components/states/Unavailable';
import { getMeta, publicGet, publicGetOptional, referenceNow } from '@/lib/api/server';
import type { EmergencyOrg, EmergencySummary, Item, OrgListRow, OrgType, Paged } from '@/lib/api/types';
import { capitalise, fmt, fmtAgo, joinWords } from '@/lib/format';
import { itemPhrase } from '@/lib/gap';
import { ORG_TYPE_LABEL, itemMap } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import styles from './organisations.module.css';
import { firstValues } from '@/lib/search-params';

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Organisations',
  description:
    'Organisations reporting deliveries on Rana, with their proof level and families reached, and the organisations listed by OCHA as working in the area.',
  alternates: { canonical: '/organisations' },
};

const REPORTING_SHOWN = 6;
const LISTED_PAGE = 20;
const MAX_LIST_PAGES = 5;

type Search = { q?: string; view?: string; type?: string; emergency?: string; item?: string; sort?: string; all?: string; page?: string };

const LEVEL_PLURAL: Record<number, string> = { 1: 'Self-reported', 2: 'Photo + GPS', 3: 'Signed lists', 4: 'Third-party check' };

async function listAll(query: string): Promise<OrgListRow[]> {
  const out: OrgListRow[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_LIST_PAGES; i++) {
    const page: Paged<OrgListRow> = await publicGet<Paged<OrgListRow>>(
      `/organisations?${query}&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    out.push(...page.items);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return out;
}

export default async function OrganisationsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const loaded = await safeLoad(async () => {
    const [meta, items, emergencies, verified, listed] = await Promise.all([
      getMeta(),
      publicGet<{ items: Item[] }>('/items'),
      publicGet<{ items: EmergencySummary[] }>('/emergencies'),
      listAll('status=verified'),
      listAll('status=listed'),
    ]);
    // A named emergency may be closed (the funding page links here for every emergency); with none
    // named, the largest active one; "" (all of Afghanistan) or no active emergency: none.
    const active = emergencies.items.filter((e) => e.status !== 'closed');
    const chosen =
      emergencies.items.find((e) => e.slug === sp.emergency) ??
      (sp.emergency === '' ? null : [...active].sort((a, b) => b.figures.families - a.figures.families)[0]) ??
      null;
    const orgs = chosen
      ? await publicGetOptional<{ items: EmergencyOrg[] }>(`/emergencies/${encodeURIComponent(chosen.slug)}/organisations`)
      : null;
    return { meta, items: items.items, emergencies: emergencies.items, verified, listed, chosen, orgs: orgs?.items ?? [] };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { meta, items, emergencies, verified, listed, chosen, orgs } = loaded.data;
  const now = referenceNow(meta);
  const lookup = itemMap(items);
  const byId = new Map(verified.map((o) => [o.id, o]));

  const q = (sp.q ?? '').trim().toLowerCase().slice(0, 100);
  const type = sp.type && sp.type in ORG_TYPE_LABEL ? (sp.type as OrgType) : '';
  const item = sp.item && lookup.has(sp.item) ? sp.item : '';
  const sort = sp.sort === 'name' || sp.sort === 'last' ? sp.sort : 'reached';
  const view = sp.view === 'listed' ? 'listed' : 'reporting';
  const matchesQ = (o: { name: string; acronym: string | null }) =>
    !q || o.name.toLowerCase().includes(q) || (o.acronym ?? '').toLowerCase().includes(q);

  const reporting = orgs
    .filter((o) => matchesQ(o) && (!type || o.type === type))
    .filter((o) => !item || o.delivered.some((c) => c.itemCode === item && c.delivered > 0))
    .sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'last') return (b.lastEntryAt ?? '').localeCompare(a.lastEntryAt ?? '');
      return (b.familiesReached ?? 0) - (a.familiesReached ?? 0);
    });
  const showAll = sp.all === '1';
  const shownReporting = showAll ? reporting : reporting.slice(0, REPORTING_SHOWN);

  const area = new Set(chosen?.provinces ?? []);
  const inArea = listed.filter((o) => area.size === 0 || o.provinces.some((p) => area.has(p)));
  const listedRows = inArea.filter((o) => matchesQ(o) && (!type || o.type === type)).sort((a, b) => a.name.localeCompare(b.name));
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1);
  const pageRows = listedRows.slice((page - 1) * LISTED_PAGE, page * LISTED_PAGE);
  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    const merged = { q: sp.q, view: sp.view, type: sp.type, emergency: sp.emergency, item: sp.item, sort: sp.sort, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, v);
    const s = next.toString();
    return s ? `/organisations?${s}` : '/organisations';
  };
  // No emergency chosen: the whole OCHA 3W list (541 organisations on 22 Nov 2026; 20 more rows in the
  // database are duplicates merged into them, so they are not listed).
  const areaNames = chosen ? joinWords(chosen.provinces) : 'Afghanistan';

  return (
    <>
      <main id="main" className={`page ${styles.page}`}>
        <div className={styles.top}>
          <div className={styles.intro}>
            <span className="eyebrow">ORGANISATIONS</span>
            <h1 className={styles.h1}>Who is delivering, and how they prove it</h1>
            <p className={styles.lead}>
              Organisations on Rana report each distribution and promise. Each entry carries a proof level, from
              self-reported to checked by a third party. Organisations listed by OCHA as working in{' '}
              {chosen ? 'the area' : 'Afghanistan'}, but not reporting here, are shown below so you know who else to ask.
            </p>
          </div>
          <div className={styles.counts}>
            <span>
              <span className={styles.countValue}>{fmt(verified.length)}</span>
              <span className={styles.countLabel}>reporting on Rana</span>
            </span>
            <span>
              <span className={styles.countValue}>{fmt(inArea.length)}</span>
              <span className={styles.countLabel}>{chosen ? `in OCHA 3W for ${areaNames}` : 'listed from the OCHA 3W, all provinces'}</span>
            </span>
          </div>
        </div>

        <form role="search" aria-label="Filter organisations" action="/organisations" method="get" className={styles.filters}>
          <label className={styles.searchBox}>
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="5" fill="none" stroke="#6B727C" strokeWidth="1.5" />
              <path d="M11 11l3.5 3.5" stroke="#6B727C" strokeWidth="1.5" />
            </svg>
            <span className="sr-only">Search organisations</span>
            <input type="search" name="q" defaultValue={sp.q ?? ''} placeholder="Organisation name or acronym" maxLength={100} />
          </label>
          <Link href={href({ view: undefined, page: undefined })} className="pill pill-32" aria-current={view === 'reporting' ? 'true' : undefined}>
            On Rana · {fmt(verified.length)}
          </Link>
          <Link href={href({ view: 'listed', page: undefined })} className="pill pill-32" aria-current={view === 'listed' ? 'true' : undefined}>
            Listed in 3W · {fmt(inArea.length)}
          </Link>
          {view === 'listed' && <input type="hidden" name="view" value="listed" />}
          <AutoSubmitSelect
            name="type"
            label="Type"
            value={type}
            className={styles.s150}
            options={[{ value: '', label: 'Type: all' }, ...Object.entries(ORG_TYPE_LABEL).map(([v, l]) => ({ value: v, label: l }))]}
          />
          <AutoSubmitSelect
            name="emergency"
            label="Emergency"
            value={chosen?.slug ?? ''}
            className={styles.s250}
            options={[
              { value: '', label: 'Emergency: none, all of Afghanistan' },
              ...emergencies.map((e) => ({ value: e.slug, label: `Emergency: ${e.title}${e.status === 'closed' ? ' (closed)' : ''}` })),
            ]}
          />
          <AutoSubmitSelect
            name="item"
            label="Item"
            value={item}
            className={styles.s140}
            options={[{ value: '', label: 'Item: all' }, ...items.filter((i) => i.inGrid).map((i) => ({ value: i.code, label: i.name }))]}
          />
          <span className={styles.sortWrap}>
            <AutoSubmitSelect
              name="sort"
              label="Sort"
              value={sort === 'reached' ? '' : sort}
              className={styles.s210}
              options={[
                { value: '', label: 'Sort: families reached' },
                { value: 'name', label: 'Sort: name' },
                { value: 'last', label: 'Sort: last entry' },
              ]}
            />
          </span>
          <noscript>
            <button type="submit" className="btn btn-sm">
              Apply
            </button>
          </noscript>
        </form>

        {view === 'reporting' && (
          <section aria-labelledby="on-h" className={styles.block}>
            <div className={styles.blockHead}>
              <h2 id="on-h" className="h2-20">
                Reporting on Rana
              </h2>
              <span className="caption">
                {shownReporting.length} of {reporting.length} shown{chosen ? ` · ${chosen.title}` : ''}
              </span>
            </div>
            {verified.length === 0 ? (
              <p className={styles.empty}>
                No organisation is reporting on Rana yet. The {fmt(listed.length)} organisations listed from the OCHA 3W
                are under <Link href={href({ view: 'listed', page: undefined })}>Listed in 3W</Link>. Working in a disaster area?{' '}
                <Link href="/sign-in#join">Register your organisation</Link> to report deliveries and promises.
              </p>
            ) : reporting.length === 0 ? (
              <p className={styles.empty}>No organisation matches these filters. <Link href="/organisations">Clear the filters</Link>.</p>
            ) : (
              <div className={styles.scroll} tabIndex={0} role="region" aria-label="Organisations reporting, scrolls sideways">
                <table className={styles.table}>
                  <thead>
                    <tr className={`${styles.repGrid} ${styles.head}`}>
                      <th scope="col">Organisation</th>
                      <th scope="col">Type</th>
                      <th scope="col">Main items</th>
                      <th scope="col">Proof level (most entries)</th>
                      <th scope="col" className="num">Families reached</th>
                      <th scope="col" className="num">Still promised</th>
                      <th scope="col">Last entry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownReporting.map((o) => {
                      const main = o.delivered
                        .filter((c) => c.delivered > 0)
                        .sort((a, b) => b.delivered - a.delivered)
                        .slice(0, 2)
                        .map((c) => {
                          const it = lookup.get(c.itemCode);
                          return it ? itemPhrase(it, 2) : c.itemCode;
                        });
                      const districts = o.districts ?? [];
                      const provinces = byId.get(o.id)?.provinces ?? [];
                      const where =
                        districts.length === 0
                          ? ''
                          : districts.length <= 2
                            ? districts.join(', ')
                            : `${districts.length} districts${provinces.length ? ` in ${joinWords(provinces.filter((p) => area.has(p)))}` : ''}`;
                      return (
                        <tr key={o.id} className={`${styles.repGrid} ${styles.row}`}>
                          <th scope="row" className={styles.nameCell}>
                            <Link href={`/organisations/${o.slug}`} className={styles.name}>
                              {o.name}
                            </Link>
                            {where && <span className={styles.sub}>{where}</span>}
                          </th>
                          <td>{ORG_TYPE_LABEL[o.type]}</td>
                          <td className={styles.small}>{main.length ? capitalise(main.join(', ')) : '—'}</td>
                          <td className={styles.small}>
                            {o.typicalLevel ? (
                              <span className={styles.proof}>
                                <Pips level={o.typicalLevel} width={8} height={8} />
                                <span>{LEVEL_PLURAL[o.typicalLevel]}</span>
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className={`num ${styles.strong}`}>{o.familiesReached === undefined ? '—' : fmt(o.familiesReached)}</td>
                          <td className="num">{o.pledgedOpen ? fmt(o.pledgedOpen) : '—'}</td>
                          <td className={styles.graphite}>{o.lastEntryAt ? fmtAgo(o.lastEntryAt, now) : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!showAll && reporting.length > REPORTING_SHOWN && (
              <Link href={`${href({})}${href({}).includes('?') ? '&' : '?'}all=1#on-h`} className={styles.more}>
                Show all {reporting.length}
              </Link>
            )}
          </section>
        )}

        <section aria-labelledby="w3-h" className={styles.block}>
          <div className={styles.blockHead}>
            <h2 id="w3-h" className="h2-20">
              {chosen ? 'Also working in the area, not reporting here' : 'Working in Afghanistan, not reporting here'}
            </h2>
            <span className="caption">from the OCHA Afghanistan 3W</span>
          </div>
          <p className={styles.explain}>
            These organisations are listed by OCHA as present in {areaNames}. Rana has no deliveries from them, so
            their work does not appear in any figure here. If you work for one of them, <Link href="/sign-in#join">ask to join</Link>; we
            pre-fill your sectors and provinces.
          </p>
          {listedRows.length === 0 ? (
            <p className={styles.empty}>No listed organisation matches these filters.</p>
          ) : (
            <div className={styles.scroll} tabIndex={0} role="region" aria-label="Organisations listed in OCHA 3W, scrolls sideways">
              <table className={styles.table}>
                <thead>
                  <tr className={`${styles.listGrid} ${styles.head}`}>
                    <th scope="col">Organisation</th>
                    <th scope="col">Type</th>
                    <th scope="col">Sectors in 3W</th>
                    <th scope="col">Provinces in 3W</th>
                    <th scope="col">
                      <span className="sr-only">Status</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((o) => {
                    const here = o.provinces.filter((p) => area.has(p));
                    const provincesText =
                      here.length && here.length < o.provinces.length
                        ? `${o.provinces.length} provinces incl. ${joinWords(here)}`
                        : here.length === o.provinces.length && o.provinces.length <= 3
                          ? joinWords(o.provinces)
                          : `${o.provinces.length} provinces`;
                    return (
                      <tr key={o.id} className={`${styles.listGrid} ${styles.listRow}`}>
                        <th scope="row" className={styles.nameCell}>
                          <span className={styles.listName}>{o.name}</span>
                          {o.acronym && <span className={`mono ${styles.acronym}`}>{o.acronym}</span>}
                        </th>
                        <td>{ORG_TYPE_LABEL[o.type]}</td>
                        <td className={styles.small}>{o.sectors.length ? capitalise(o.sectors.join(', ')) : '—'}</td>
                        <td className={styles.small}>{provincesText}</td>
                        <td>
                          <span className={styles.listedTag}>Listed in OCHA 3W</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {listedRows.length > LISTED_PAGE && (
            <nav aria-label="Pages of listed organisations" className={styles.pager}>
              <span className={styles.graphite}>
                {(page - 1) * LISTED_PAGE + 1}–{Math.min(page * LISTED_PAGE, listedRows.length)} of {fmt(listedRows.length)}
              </span>
              <span className={styles.pagerButtons}>
                {page > 1 ? (
                  <Link href={`${href({ page: String(page - 1) })}#w3-h`} className="btn btn-sm">
                    Previous
                  </Link>
                ) : (
                  <span className="btn btn-sm" aria-disabled="true">
                    Previous
                  </span>
                )}
                {page * LISTED_PAGE < listedRows.length ? (
                  <Link href={`${href({ page: String(page + 1) })}#w3-h`} className="btn btn-sm">
                    Next
                  </Link>
                ) : (
                  <span className="btn btn-sm" aria-disabled="true">
                    Next
                  </span>
                )}
              </span>
            </nav>
          )}
        </section>
      </main>
    </>
  );
}
