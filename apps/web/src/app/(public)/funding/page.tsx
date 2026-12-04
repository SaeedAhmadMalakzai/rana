// W05 · Funding (design/canvas/W05-Funding.dc.html). "Funded, not delivered" and the share of a grant
// turned into deliveries are hidden: v1.1 marks them "design adapts" (no grant↔delivery link yet).
// Accuracy pass (22 Nov 2026): an emergency with no deliveries or promises shows its estimated need,
// never a "cost to close"; with no unit costs set the price columns go, and the page says so once.
// Only counted FTS flows (incoming) are listed, and the note says how flows were matched.
import type { Metadata } from 'next';
import Link from 'next/link';
import { BarList } from '@/components/charts/BarList';
import { LineChart } from '@/components/charts/LineChart';
import { ItemIcon } from '@/components/ItemIcon';
import { AutoSubmitSelect } from '@/components/filters/AutoSubmitSelect';
import { OnThisPage } from '@/components/layout/OnThisPage';
import { Unavailable } from '@/components/states/Unavailable';
import { getMeta, publicGet, publicGetOptional, referenceNow } from '@/lib/api/server';
import type { EmergencySummary, FundingView, GridResponse, Item } from '@/lib/api/types';
import { dayNumber, fmt, fmtDate, fmtUsd, fmtUsdCents } from '@/lib/format';
import { countedFlows, cumulativeByDay, flowMatchNote, fundingBySector, topWithRest } from '@/lib/charts';
import { isUnrecorded, overallShares } from '@/lib/gap';
import { itemMap } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import { INK } from '@/lib/palette';
import ctx from '@/components/context/Context.module.css';
import styles from './funding.module.css';
import { firstValues } from '@/lib/search-params';

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Funding',
  description:
    'The need by item for each emergency, what it would cost where the clusters have set unit costs, and humanitarian funding to Afghanistan reported to OCHA FTS.',
  alternates: { canonical: '/funding' },
};

const DISTRICTS_SHOWN = 6;
/** Donors named in the chart; the rest are added up in one row. */
const DONORS_SHOWN = 8;
/** Largest grants listed beside the funded total. */
const GRANTS_SHOWN = 8;
const NOT_PRICED = 'No unit costs have been set by the clusters yet, so the need is not priced.';

export default async function FundingPage({ searchParams }: { searchParams: Promise<{ emergency?: string }> }) {
  const sp = firstValues(await searchParams);
  const loaded = await safeLoad(async () => {
    const [meta, items, list] = await Promise.all([
      getMeta(),
      publicGet<{ items: Item[] }>('/items'),
      publicGet<{ items: EmergencySummary[] }>('/emergencies'),
    ]);
    const open = list.items.filter((e) => e.status !== 'closed');
    const choices = open.length ? open : list.items;
    const chosen =
      choices.find((e) => e.slug === sp.emergency) ?? [...choices].sort((a, b) => b.figures.families - a.figures.families)[0] ?? null;
    if (!chosen) return { meta, items: items.items, choices, chosen, funding: null, grid: null };
    const s = encodeURIComponent(chosen.slug);
    const [funding, grid] = await Promise.all([
      publicGet<FundingView>(`/emergencies/${s}/funding`),
      publicGetOptional<GridResponse>(`/emergencies/${s}/grid`),
    ]);
    return { meta, items: items.items, choices, chosen, funding, grid };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { meta, items, choices, chosen, funding, grid } = loaded.data;
  const now = referenceNow(meta);
  const lookup = itemMap(items);

  if (!chosen || !funding) {
    return (
      <main id="main" className="page">
        <h1 className={styles.h1}>Funding</h1>
        <p className={styles.lead}>There is no emergency in the ledger yet.</p>
      </main>
    );
  }

  const rows = [...funding.byItem]
    .filter((r) => lookup.get(r.itemCode)?.inGrid !== false)
    .sort((a, b) => (b.missingValueUsd ?? -1) - (a.missingValueUsd ?? -1) || b.missing - a.missing);
  const total = rows.reduce((a, r) => a + (r.missingValueUsd ?? 0), 0);
  const unpriced = rows.filter((r) => r.missingValueUsd === null && r.missing > 0).map((r) => lookup.get(r.itemCode));
  const ready = rows.reduce((a, r) => a + (r.promisedValueUsd ?? 0), 0);
  const anyDraft = rows.some((r) => lookup.get(r.itemCode)?.status === 'draft' && r.unitCostUsdCents !== null);
  const anyUnset = rows.some((r) => r.unitCostUsdCents === null);
  // Nothing delivered or promised anywhere: the figures are the estimated need, not a gap (lib/gap).
  const unrecorded = isUnrecorded(chosen.totals);
  const closed = chosen.status === 'closed';
  const priced = rows.some((r) => r.unitCostUsdCents !== null);
  const needOf = new Map(chosen.totals.map((c) => [c.itemCode, c.need]));
  const columns = priced ? (unrecorded ? 4 : 5) : 2;
  const gridClass = `${styles.costGrid}${columns === 2 ? ` ${styles.cols2}` : columns === 4 ? ` ${styles.cols4}` : ''}`;
  const tableTitle = unrecorded ? 'Estimated need by item' : priced ? 'Cost to close each gap' : 'Missing by item';

  const districts = (grid?.rows ?? [])
    .map((r) => ({ r, o: overallShares(r.cells) }))
    .filter((x): x is { r: typeof x.r; o: NonNullable<typeof x.o> } => !!x.o)
    .sort((a, b) => b.o.missing - a.o.missing || b.r.families - a.r.families)
    .slice(0, DISTRICTS_SHOWN);
  const noneReported = districts.every(({ o }) => o.delivered === 0 && o.promised === 0);
  const showDistricts = !unrecorded && districts.length > 0;

  // Incoming flows only: internal and outgoing ones move money already counted in the total.
  const counted = countedFlows(funding.flows);
  const leftOut = funding.flows.length - counted.length;
  const grants = [...counted].sort((a, b) => b.amountUsd - a.amountUsd).slice(0, GRANTS_SHOWN);

  const received = cumulativeByDay(funding.flows);
  const sectors = fundingBySector(funding.flows);
  const donors = topWithRest(
    [...funding.donors].filter((d) => d.amountUsd > 0).sort((a, b) => b.amountUsd - a.amountUsd),
    DONORS_SHOWN,
    (d) => d.amountUsd,
    (sum, count) => ({ donor: `${count} other donors`, amountUsd: sum }),
  );

  const years = [...(funding.countryByYear ?? [])].sort((a, b) => a.year - b.year);
  const maxYear = Math.max(1, ...years.map((y) => y.fundedUsd));
  const flows = years.reduce((a, y) => a + y.flows, 0);
  const currentYear = Number(now.slice(0, 4));
  const day = chosen.day ?? dayNumber(chosen.startedOn, now);
  const sections = [
    { id: 'cost', label: unrecorded ? 'Estimated need' : priced ? 'Cost to close' : 'Missing' },
    ...(showDistricts ? [{ id: 'districts', label: 'Districts' }] : []),
    { id: 'funded', label: 'Funded' },
    ...(received.length ? [{ id: 'received', label: 'How the money arrived' }] : []),
    ...(years.length ? [{ id: 'country', label: 'Whole country' }] : []),
  ];

  return (
    <main id="main" className="page">
      <section className={styles.head}>
        <form action="/funding" method="get" className={styles.topRow}>
          <span className="eyebrow">
            FOR FUNDERS · {chosen.title.toUpperCase()}
            {chosen.status !== 'closed' ? ` · DAY ${day}` : ''}
          </span>
          <span className={styles.pick}>
            <span aria-hidden="true">Emergency</span>
            <AutoSubmitSelect
              name="emergency"
              label="Emergency"
              value={chosen.slug}
              options={choices.map((e) => ({ value: e.slug, label: e.title }))}
            />
            <noscript>
              <button type="submit" className="btn btn-sm">
                Show
              </button>
            </noscript>
          </span>
        </form>
        <h1 className={styles.h1}>
          {unrecorded
            ? 'The estimated need, and the humanitarian funding reported for this emergency.'
            : closed
              ? 'What was missing when it closed, and the funding reported for it.'
              : 'Where money would close a gap today, and who is already there to spend it.'}
        </h1>
        <p className={styles.lead}>
          {unrecorded ? (
            <>
              Rana has no deliveries or promises recorded for this emergency, so it cannot say how much of the need{' '}
              {closed ? 'was' : 'is'} met. {priced ? 'Value of the need = estimated quantity × the cluster’s unit cost.' : NOT_PRICED}
            </>
          ) : priced ? (
            <>
              Cost to close = missing quantity × the cluster&apos;s agreed unit cost. Promises already made are shown separately as
              ready to deliver, so nothing is counted twice.
            </>
          ) : (
            <>
              {NOT_PRICED} The table shows the quantity of each item missing{closed ? ' when it closed' : ''}.
            </>
          )}
        </p>
        <OnThisPage sections={sections} />
      </section>

      <section id="cost" className="section" aria-labelledby="cost-h">
        <div className="section-head">
          <h2 id="cost-h" className="h2">
            {tableTitle}
          </h2>
          <span className="caption">
            {!priced
              ? unrecorded
                ? 'worked out from the damage figures with the item catalogue’s need rules'
                : `need minus what was delivered and promised${closed ? ', when it closed' : ''}`
              : anyDraft || anyUnset
                ? 'unit costs come from the cluster leads; drafts are marked'
                : 'unit costs agreed by the cluster leads'}
          </span>
        </div>
        <div className="table-scroll" tabIndex={0} role="region" aria-label={priced ? `${tableTitle}, scrolls sideways` : tableTitle}>
          <table className={`${styles.table}${priced ? '' : ` ${styles.fewColumns}`}`}>
            <thead>
              <tr className={`thead ${gridClass}`}>
                <th scope="col">Item</th>
                <th scope="col" className="num">{unrecorded ? 'Estimated need' : 'Missing'}</th>
                {priced && (
                  <>
                    <th scope="col" className="num">Unit cost</th>
                    <th scope="col" className="num">{unrecorded ? 'Value of the need' : 'Cost to close'}</th>
                  </>
                )}
                {priced && !unrecorded && <th scope="col" className="num">Ready to deliver</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const item = lookup.get(r.itemCode);
                const draft = item?.status === 'draft';
                return (
                  <tr key={r.itemCode} className={`trow ${gridClass} ${styles.costRow}`}>
                    <th scope="row" className={styles.itemCell}>
                      <ItemIcon kind={item?.icon} size={22} />
                      <span className={styles.itemName}>{item?.name ?? r.itemCode}</span>
                    </th>
                    {unrecorded ? (
                      <td className={`num ${styles.needCell}`}>{fmt(needOf.get(r.itemCode) ?? r.missing)}</td>
                    ) : (
                      <td className={`num ${styles.missing}`}>{fmt(r.missing)}</td>
                    )}
                    {priced && (
                      <>
                        <td className={`num mono ${styles.unit}`}>
                          {r.unitCostUsdCents === null ? 'Not set yet' : `${unitCost(r.unitCostUsdCents)}${draft ? ' · draft' : ''}`}
                        </td>
                        <td className="num mono">
                          {r.missingValueUsd === null
                            ? item?.icon === 'cash'
                              ? 'Waiting for CVWG value'
                              : 'Waiting for cluster value'
                            : fmtUsd(r.missingValueUsd)}
                        </td>
                      </>
                    )}
                    {priced && !unrecorded && <td className="num">{r.promisedValueUsd ? fmtUsd(r.promisedValueUsd) : '—'}</td>}
                  </tr>
                );
              })}
            </tbody>
            {priced && (
              <tfoot>
                <tr className={`${gridClass} ${styles.totalRow}`}>
                  <th scope="row">{unrecorded ? 'Value of the whole need' : 'Total to close every gap'}</th>
                  <td />
                  <td />
                  <td className="num mono">
                    {fmtUsd(total)}
                    {unpriced.length ? ` + ${unpriced.map((i) => (i?.icon === 'cash' ? 'cash' : i?.shortName.toLowerCase() ?? 'other')).join(' + ')}` : ''}
                  </td>
                  {!unrecorded && <td className="num">{ready ? fmtUsd(ready) : '—'}</td>}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {priced && !unrecorded && ready === 0 && (
          <p className="caption">
            {closed ? (
              'Ready to deliver is empty because no promise is recorded for this emergency.'
            ) : (
              <>
                Ready to deliver is empty because no organisation has reported a promise for this emergency yet.{' '}
                <Link href="/sign-in#join">Register your organisation</Link> to report what you can deliver.
              </>
            )}
          </p>
        )}
      </section>

      <section className="split">
        {showDistricts && (
        <div id="districts" className="wide section">
          <div className="section-head">
            <h2 className="h2">{closed ? 'Districts money did not reach' : 'Districts money is not reaching'}</h2>
            <span className="caption">{closed ? 'share of need missing when it closed, all items' : 'share of need still missing, all items'}</span>
          </div>
          <ol className="ruled">
            {districts.map(({ r, o }) => (
              <li key={r.districtPcode} className={styles.districtRow}>
                <span>
                  <Link href={`/emergencies/${chosen.slug}/districts/${r.districtPcode}`} className={styles.inkLink}>
                    {r.districtName}, {r.provinceName}
                  </Link>
                  <span className={styles.who}>
                    {r.orgCount === 0 ? 'no organisation present' : `${r.orgCount} ${r.orgCount === 1 ? 'organisation' : 'organisations'}`}
                  </span>
                </span>
                <span
                  className={`${styles.bar} fade-rows`}
                  role="img"
                  aria-label={`${r.districtName}: ${Math.round(o.delivered * 100)}% delivered, ${Math.round(o.promised * 100)}% promised, ${Math.round(
                    o.missing * 100,
                  )}% missing on average across items`}
                >
                  <span className="grow-x" style={{ width: `${(o.delivered * 100).toFixed(1)}%`, background: 'var(--cobalt)' }} />
                  <span className="grow-x" style={{ width: `${(o.promised * 100).toFixed(1)}%`, background: 'var(--hatch)' }} />
                </span>
                <span className={styles.share}>{Math.round(o.missing * 100)}%</span>
              </li>
            ))}
          </ol>
          {noneReported && districts.length > 0 && (
            <p className="note">
              Nothing has been reported delivered or promised in these districts yet, so each shows its whole need as missing;
              the districts with the most families hit come first.
            </p>
          )}
        </div>
        )}
        <div id="funded" className={`${showDistricts ? 'narrow' : 'wide'} section`}>
          <h2 className="h2">Funded for this emergency</h2>
          {counted.length === 0 ? (
            <p className={`caption ${styles.emptyRuled}`}>Rana matched no OCHA FTS funding to this emergency.</p>
          ) : (
            <ul className={styles.grants}>
              {grants.map((g) => (
                  <li key={g.id}>
                    <span className={styles.grantWho}>
                      {g.donor} → {g.recipient}
                    </span>
                    <span className={styles.grantAmount}>{fmtUsd(g.amountUsd)}</span>
                    <span className={styles.grantFor}>
                      {g.sectors.length ? g.sectors.join(', ') : 'sectors not given'} · {fmtDate(g.date)}
                    </span>
                    <span className={styles.grantFor} style={{ textAlign: 'end' }}>
                      {g.status}
                    </span>
                  </li>
                ))}
            </ul>
          )}
          <p className="note">
            {counted.length > 0 && (
              <>
                Total funded: {fmtUsd(funding.fundedUsd)}
                {funding.requiredUsd !== null ? ` of ${fmtUsd(funding.requiredUsd)} needed` : ''}, in {fmt(counted.length)}{' '}
                {counted.length === 1 ? 'flow' : 'flows'}
                {counted.length > grants.length ? `; the ${grants.length} largest are listed` : ''}.{' '}
              </>
            )}
            {flowMatchNote(funding.flows)}
            {leftOut > 0
              ? ` ${fmt(leftOut)} further ${leftOut === 1 ? 'flow moves' : 'flows move'} money already counted (internal or outgoing in FTS), so ${
                  leftOut === 1 ? 'it is' : 'they are'
                } left out of the list and the total.`
              : ''}
          </p>
        </div>
      </section>

      {received.length > 0 && (
        <section id="received" className="section" aria-labelledby="received-h">
          <div className="section-head">
            <h2 id="received-h" className="h2">
              How the money arrived
            </h2>
            <span className="caption">reported to OCHA FTS · incoming flows for this emergency · USD</span>
          </div>
          <div className="split">
            <div className="wide section">
              {received.length === 1 ? (
                // One day with grants draws no line (review item 1): the figure as a sentence instead.
                <p className={styles.oneDay}>
                  All of it is dated {fmtDate(received[0]!.date)}: <strong>{fmtUsd(received[0]!.value)}</strong> in {fmt(received[0]!.grants)}{' '}
                  {received[0]!.grants === 1 ? 'grant' : 'grants'}, so there is no line over time to draw.
                </p>
              ) : (
              <>
              <LineChart
                title={`Funding received to date for ${chosen.title}, by day`}
                label="Received to date"
                colour={INK}
                format="usd"
                points={received.map((p) => ({
                  date: p.date,
                  value: p.value,
                  note: `+ ${fmtUsd(p.added)} in ${p.grants} ${p.grants === 1 ? 'grant' : 'grants'}`,
                }))}
              />
              <details className={ctx.tableDetails}>
                <summary>The figures as a table</summary>
                <div className="table-scroll" tabIndex={0} role="region" aria-label="Funding received by day, scrolls sideways">
                  <table className={ctx.figTable}>
                    <caption className="sr-only">Funding received for this emergency on each day with a grant, and the running total.</caption>
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col" className="num">
                          Grants
                        </th>
                        <th scope="col" className="num">
                          Received that day
                        </th>
                        <th scope="col" className="num">
                          Received to date
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {received.map((p) => (
                        <tr key={p.date}>
                          <th scope="row">{fmtDate(p.date)}</th>
                          <td className="num">{fmt(p.grants)}</td>
                          <td className="num">{fmtUsd(p.added)}</td>
                          <td className="num">{fmtUsd(p.value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              </>
              )}
              {sectors.length > 0 && (
                <>
                  <h3 className="h2-22">By sector</h3>
                  <BarList
                    label="Funding for this emergency by sector, largest first"
                    format="usd"
                    shareOf="funding for this emergency"
                    series={[{ id: 'usd', label: 'Received', colour: INK }]}
                    rows={sectors.map((x) => ({
                      key: x.sector,
                      label: x.sector,
                      sub: `${x.grants} ${x.grants === 1 ? 'grant' : 'grants'}`,
                      values: [x.amountUsd],
                    }))}
                    hint="A grant that names several sectors is counted once, under several sectors; it is never split."
                  />
                </>
              )}
            </div>
            <div className="narrow section">
              <h3 className="h2-22">By donor</h3>
              <BarList
                label="Funding for this emergency by donor, largest first"
                format="usd"
                shareOf="funding for this emergency"
                series={[{ id: 'usd', label: 'Given', colour: INK }]}
                rows={donors.map((x) => ({ key: x.donor, label: x.donor, values: [x.amountUsd] }))}
              />
            </div>
          </div>
        </section>
      )}

      {years.length > 0 && (
        <section id="country" className="section" aria-labelledby="country-h">
          <div className="section-head">
            <h2 id="country-h" className="h2">
              All humanitarian funding to Afghanistan
            </h2>
            <span className="caption">reported to OCHA FTS · incoming flows, all statuses · USD</span>
          </div>
          <div className={styles.fts}>
            <dl className={`${styles.ftsList} fade-rows`}>
              {years.map((y, i) => (
                <div key={y.year} className={styles.ftsRow} style={{ ['--i' as string]: i }}>
                  <dt className="mono">
                    {y.year}
                    {y.year === currentYear ? '*' : ''}
                  </dt>
                  <dd className={styles.ftsTrack} aria-hidden="true">
                    <span className="grow-x" style={{ width: `${((100 * y.fundedUsd) / maxYear).toFixed(1)}%`, ['--i' as string]: i }} />
                  </dd>
                  <dd className={styles.ftsAmount}>{fmtUsd(y.fundedUsd)}</dd>
                </div>
              ))}
            </dl>
            <p className={styles.ftsNote}>
              {fmt(flows)} flows from the FTS public API, {years[0]?.year} to {fmtDate(now)}
              {years.some((y) => y.year === currentYear) ? ` (${currentYear} is partial)` : ''}. FTS shows money by country,
              plan and organisation. It does not show which district or item the money reached, and Rana does not
              link grants to deliveries yet.
            </p>
          </div>
        </section>
      )}

      <section className={styles.cta}>
        <div className={styles.ctaText}>
          <h2 className="h2-22">{closed ? 'Organisations in the affected provinces' : 'Fund an organisation already on the ground'}</h2>
          <p>
            {closed ? (
              chosen.orgCount === 0 ? (
                <>
                  No organisation recorded deliveries for this emergency on Rana. Organisations that responded can register
                  and send the deliveries they made before it closed for approval. <Link href="/sign-in#join">Register your organisation</Link>
                </>
              ) : (
                <>
                  {fmt(chosen.orgCount)} {chosen.orgCount === 1 ? 'organisation' : 'organisations'} recorded deliveries for this
                  emergency. Their profiles show every delivery, promise and correction.
                </>
              )
            ) : chosen.orgCount === 0 ? (
              <>
                No organisation is reporting deliveries in this emergency yet. The organisations listed from the OCHA 3W can
                register and report what they deliver and promise; their profiles then show every delivery, promise and
                correction. <Link href="/sign-in#join">Register your organisation</Link>
              </>
            ) : (
              <>
                {fmt(chosen.orgCount)} {chosen.orgCount === 1 ? 'organisation is' : 'organisations are'} reporting deliveries in
                this emergency. Their profiles show every delivery, promise and correction.
              </>
            )}
          </p>
        </div>
        <div className={styles.ctaButtons}>
          <Link href={`/organisations?emergency=${encodeURIComponent(chosen.slug)}`} className="btn btn-42">
            See the organisations
          </Link>
          <a href={`/v1/exports/grid.csv?emergency=${encodeURIComponent(chosen.slug)}`} className="btn btn-primary btn-42" download>
            {unrecorded ? 'Download the need table' : 'Download the gap table'}
          </a>
        </div>
      </section>

      <footer className="page-footer">
        <span>Country funding totals: OCHA Financial Tracking Service.</span>
        {anyDraft && <span>Unit costs marked draft are working figures until the clusters agree them.</span>}
      </footer>
    </main>
  );
}

/** Unit costs are whole dollars in the design ("USD 190"); keep cents only when there are any. */
function unitCost(cents: number): string {
  return cents % 100 === 0 ? fmtUsd(cents / 100) : fmtUsdCents(cents);
}
