// Displacement (design/NEW_SCREENS.md "Displacement", 2026-11-21): districts ranked by the newest
// IOM district round, IDMC's national series, IOM border crossing counts, and every source.
// IOM's and IDMC's own geography and method: never added to the need, delivered or promised figures.
// 22 Nov 2026: the whole-country map (jade displacement scale), a table that sorts and filters, and
// small charts for the yearly series.
import type { Metadata } from 'next';
import Link from 'next/link';
import { BarList } from '@/components/charts/BarList';
import { ColumnChart } from '@/components/charts/ColumnChart';
import { DatasetLine } from '@/components/context/Displacement';
import ctx from '@/components/context/Context.module.css';
import styles from '@/components/district/District.module.css';
import { CountryMapSection } from '@/components/maps/CountryMapSection';
import { Unavailable } from '@/components/states/Unavailable';
import { SortableTable } from '@/components/tables/SortableTable';
import { publicGet, publicGetOptional } from '@/lib/api/server';
import type { ContextDistricts, DisplacementDistricts, DisplacementOverview, DisplacementSort } from '@/lib/api/types';
import { DISPLACEMENT_LABEL, DISPLACEMENT_ORDER, periodLabel } from '@/lib/displacement';
import { DISPLACEMENT_TABLE, displacementColumns, displacementRow, provinceScopes, type DisplacementInput } from '@/lib/district-rows';
import { fmt } from '@/lib/format';
import { safeLoad } from '@/lib/load';
import { DISPLACEMENT_RAMP, GRAPHITE } from '@/lib/palette';
import { parseTableState, tableView } from '@/lib/table';
import { firstValues } from '@/lib/search-params';

export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Displacement',
  description:
    'People displaced inside Afghanistan and people coming back from abroad, by district and year: IOM DTM rounds, IDMC national figures and IOM border crossing counts, with sources and licences.',
  alternates: { canonical: '/displacement' },
};

/** Rows fetched from the ranking when the all-districts answer is unavailable (the API's page limit). */
const FALLBACK_ROWS = 200;
const API_SORTS: DisplacementSort[] = ['returns_from_abroad', 'idp_arrivals', 'idp_returns'];
/** IDMC hazards shown per year: the largest ones. */
const HAZARDS_PER_YEAR = 3;
/** Chart colours: displacement keeps the jade family; people leaving are drawn in graphite. */
const JADE_DARK = DISPLACEMENT_RAMP[4];
const JADE = DISPLACEMENT_RAMP[3];

type Search = Record<string, string | string[] | undefined>;

export default async function DisplacementPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const table = parseTableState(sp, DISPLACEMENT_TABLE);
  const loaded = await safeLoad(async () => {
    const [overview, context] = await Promise.all([
      publicGet<DisplacementOverview>('/displacement'),
      publicGetOptional<ContextDistricts>('/context/districts'),
    ]);
    // Totals and the round for the table; the whole ranking only while the all-districts answer is missing.
    const apiSort = API_SORTS.find((s) => s === table.sort) ?? 'returns_from_abroad';
    const ranking = await publicGet<DisplacementDistricts>(`/displacement/districts?sort=${apiSort}&limit=${context ? 1 : FALLBACK_ROWS}`);
    return { overview, context, ranking };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { overview, context, ranking } = loaded.data;
  const byKey = new Map(overview.datasets.map((d) => [d.key, d]));
  const latest = ranking.latestYear;
  const span = `${ranking.firstYear}–${ranking.latestYear}`;
  const inputs: DisplacementInput[] = context
    ? context.items.flatMap((d) => (d.displacement ? [{ pcode: d.pcode, name: d.name, provinceName: d.provinceName, ...d.displacement }] : []))
    : ranking.items;
  const rows = inputs.map(displacementRow);
  // The page carries only the rows in view; the browser fetches the rest when the reader sorts,
  // filters or asks for more (/tables/districts.json, cacheable). Without the all-districts answer
  // the fallback ranking is small enough to send whole.
  const tableNow = tableView(rows, table);
  const lightTable = context ? { rows: tableNow.rows, source: '/tables/districts.json?set=displacement', counts: { total: rows.length, matching: tableNow.matching } } : { rows };
  const query = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))).toString();
  const districtDatasets = overview.datasets.filter((d) => d.geography === 'district');
  const roundsTotal = (dataset: string, category: string) =>
    overview.districtRounds.find((r) => r.dataset === dataset && r.category === category && r.period === 'total')?.people;
  const roundCategories = DISPLACEMENT_ORDER.filter((c) => overview.districtRounds.some((r) => r.category === c));
  const idmc = overview.datasets.find((d) => d.key === 'idmc');
  const fmc = overview.datasets.find((d) => d.key === 'iom-fmc');
  const hazardsOf = (year: number) =>
    overview.idmcByHazard
      .filter((h) => h.year === year)
      .slice(0, HAZARDS_PER_YEAR)
      .map((h) => `${h.hazard.toLowerCase()} ${fmt(h.people)}`)
      .join(', ');
  const t = ranking.totals;

  return (
    <main id="main" className="page">
      <section className={styles.head}>
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/data">Open data</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Displacement</span>
        </nav>
        <div className={styles.titleBlock}>
          <h1 className={styles.h1}>Displacement</h1>
          <p className={styles.subtitle}>
            People displaced inside Afghanistan and people coming back from abroad · IOM DTM and IDMC
          </p>
        </div>
        <p className={ctx.modelNote}>
          <strong>Other organisations&apos; figures, on their own geography and method.</strong> {overview.note}
        </p>
      </section>

      <section className="section" id="country-map" aria-labelledby="map-h">
        <div className="section-head">
          <h2 id="map-h" className="h2">
            Every district on the map
          </h2>
          <span className="caption">Choose a measure; point at or choose a district for its figures</span>
        </div>
        <CountryMapSection context={context} set="displacement" defaultMeasure="returnsLatest" searchParams={sp} action="/displacement" />
      </section>

      <section className="section" id="districts" aria-labelledby="districts-h">
        <div className="section-head">
          <h2 id="districts-h" className="h2">
            Districts, newest IOM round
          </h2>
          <span className="caption">
            {byKey.get(ranking.dataset.key)?.name ?? ranking.dataset.name}, {ranking.dataset.periodLabel} · {fmt(ranking.districts)} districts · sort by any
            column
          </span>
        </div>
        <SortableTable
          id="districts"
          caption={`Districts with each IOM figure for ${latest} and for ${span}. IOM community estimates.`}
          regionLabel="Districts with displacement figures, scrolls sideways"
          nameLabel="District"
          columns={displacementColumns(latest, span)}
          {...lightTable}
          options={DISPLACEMENT_TABLE}
          initial={table}
          action="/displacement"
          query={query}
          searchLabel="Find a district or province"
          searchPlaceholder="e.g. Herat"
          scopes={provinceScopes(inputs)}
          noun={['district', 'districts']}
          footer={
            context
              ? {
                  head: `All ${fmt(ranking.districts)} districts`,
                  cells: [t.returnsFromAbroad.latest, t.returnsFromAbroad.total, t.idpArrivals.latest, t.idpArrivals.total, t.idpReturns.latest, t.idpReturns.total].map(fmt),
                }
              : undefined
          }
        />
        {!context && (
          <p className="note">
            The first {fmt(ranking.items.length)} of {fmt(ranking.districts)} districts.
          </p>
        )}
        <p className="note">
          Each district links to every IOM round for it. &ldquo;Under 5&rdquo;: 1 to 4 people, not shown. {ranking.dataset.method}
        </p>
      </section>

      <section className="section" aria-labelledby="rounds-h">
        <div className="section-head">
          <h2 id="rounds-h" className="h2">
            IOM rounds, all districts added up
          </h2>
          <span className="caption">Totals for the whole period each round asks about</span>
        </div>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="IOM rounds, scrolls sideways">
          <table className={ctx.figTable}>
            <caption className="sr-only">Each IOM district round added up over all districts, by kind of movement.</caption>
            <thead>
              <tr>
                <th scope="col">Round</th>
                {roundCategories.map((c) => (
                  <th key={c} scope="col" className="num">
                    {DISPLACEMENT_LABEL[c]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {districtDatasets.map((d) => (
                <tr key={d.key}>
                  <th scope="row">
                    {d.name}
                    <span className={ctx.damageSub}> {d.periodLabel} · {periodCovered(overview, d.key)}</span>
                  </th>
                  {roundCategories.map((c) => {
                    const v = roundsTotal(d.key, c);
                    return (
                      <td key={c} className={`num${v === undefined ? ` ${ctx.zero}` : ''}`}>
                        {v === undefined ? 'not asked' : fmt(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note">
          Rounds ask about overlapping years, so they are never added together. The Baseline Mobility Assessment counts everyone since 2012;
          the Climate Vulnerability Assessment counts from 2021.
        </p>
      </section>

      <section className="split" aria-label="National figures">
        <div className={`half section`}>
          <div className="section-head">
            <h2 className="h2-22">Displacement per year (IDMC)</h2>
          </div>
          <ColumnChart
            title="New displacements per year, oldest first"
            unit="people"
            series={[
              { id: 'conflict', label: 'New, conflict', colour: JADE_DARK },
              { id: 'disaster', label: 'New, disasters', colour: JADE },
            ]}
            columns={[...overview.idmc]
              .sort((a, b) => a.year - b.year)
              .map((y) => ({
                key: String(y.year),
                label: String(y.year),
                values: [y.newConflict, y.newDisaster],
                note: hazardsOf(y.year) ? `Disasters: ${hazardsOf(y.year)}` : undefined,
              }))}
          />
          <details className={ctx.tableDetails}>
            <summary>The figures as a table, with people displaced at year end</summary>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="IDMC figures per year, scrolls sideways">
              <table className={ctx.figTable}>
                <caption className="sr-only">IDMC national figures per year: new displacements by conflict and by disasters, and people displaced by conflict at the end of the year.</caption>
                <thead>
                  <tr>
                    <th scope="col">Year</th>
                    <th scope="col" className="num">
                      New, conflict
                    </th>
                    <th scope="col" className="num">
                      New, disasters
                    </th>
                    <th scope="col" className="num">
                      Displaced at year end, conflict
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {overview.idmc.map((y) => (
                    <tr key={y.year}>
                      <th scope="row">{y.year}</th>
                      <td className={`num${y.newConflict === null ? ` ${ctx.zero}` : ''}`}>{fmt(y.newConflict)}</td>
                      <td className={`num${y.newDisaster === null ? ` ${ctx.zero}` : ''}`}>
                        {fmt(y.newDisaster)}
                        {y.newDisaster !== null && hazardsOf(y.year) && <span className={ctx.damageSub}>{hazardsOf(y.year)}</span>}
                      </td>
                      <td className={`num${y.stockConflict === null ? ` ${ctx.zero}` : ''}`}>{fmt(y.stockConflict)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {idmc && <p className="note">{idmc.method}</p>}
        </div>

        <div className={`half section`}>
          <div className="section-head">
            <h2 className="h2-22">Border crossings (IOM)</h2>
          </div>
          <BarList
            label="People counted crossing the border each year"
            series={[
              { id: 'in', label: 'Into Afghanistan', colour: JADE },
              { id: 'out', label: 'Out of Afghanistan', colour: GRAPHITE },
            ]}
            rows={overview.borderCrossings.years.map((y) => ({
              key: String(y.year),
              label: String(y.year),
              sub: y.months < 12 ? `${y.months} months counted` : undefined,
              values: [y.inflow, y.outflow],
            }))}
          />
          <h3 className={ctx.roundTitle}>By crossing point, whole period</h3>
          <BarList
            label="People counted at each border crossing point over the whole period"
            series={[
              { id: 'in', label: 'Into Afghanistan', colour: JADE },
              { id: 'out', label: 'Out of Afghanistan', colour: GRAPHITE },
            ]}
            rows={[...overview.borderCrossings.points]
              .sort((a, b) => b.inflow - a.inflow)
              .map((p) => ({ key: p.point, label: p.point, values: [p.inflow, p.outflow] }))}
          />
          {fmc && <p className="note">{fmc.method}</p>}
        </div>
      </section>

      <section className="section" aria-labelledby="sources-h">
        <h2 id="sources-h" className="h2-22">
          Sources and licences
        </h2>
        <ul className={ctx.sources}>
          {overview.datasets.map((d) => (
            <li key={d.key} className="caption">
              <DatasetLine dataset={d} />
            </li>
          ))}
        </ul>
        {[...new Set(districtDatasets.map((d) => d.method))].map((m) => (
          <p key={m} className="note">
            {m}
          </p>
        ))}
      </section>
    </main>
  );
}

/** The years a round's figures cover, e.g. "2021–2025" or "2012–2022". */
function periodCovered(o: DisplacementOverview, dataset: string): string {
  const periods = [...new Set(o.districtRounds.filter((r) => r.dataset === dataset && r.period !== 'total').map((r) => r.period))];
  if (!periods.length) return 'totals since 2012';
  const years = periods.flatMap((p) => p.split('-').map(Number));
  return periodLabel(`${Math.min(...years)}-${Math.max(...years)}`);
}
