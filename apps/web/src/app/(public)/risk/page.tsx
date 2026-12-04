// Risk (design/NEW_SCREENS.md "Risk", 2026-11-21): districts ranked by one hazard or access
// measure (HeiGIT, CLIMADA), INFORM for the country, and the sources used and not used.
// Kept apart from events and from the need, delivered and promised figures. 22 Nov 2026: the
// whole-country map (magenta risk scale, never the gap colours) and a table that sorts and filters.
import type { Metadata } from 'next';
import Link from 'next/link';
import { InformLine } from '@/components/context/Risk';
import { DatasetLine } from '@/components/context/Displacement';
import ctx from '@/components/context/Context.module.css';
import styles from '@/components/district/District.module.css';
import { CountryMapSection } from '@/components/maps/CountryMapSection';
import { Unavailable } from '@/components/states/Unavailable';
import { SortableTable } from '@/components/tables/SortableTable';
import { publicGet, publicGetOptional } from '@/lib/api/server';
import type { ContextDistricts, RiskDistricts, RiskOverview } from '@/lib/api/types';
import { RISK_COLUMNS, RISK_TABLE, provinceScopes, riskRow, type RiskInput } from '@/lib/district-rows';
import { fmt } from '@/lib/format';
import { safeLoad } from '@/lib/load';
import { RISK_SORTS, pctText } from '@/lib/risk';
import { parseTableState, tableView } from '@/lib/table';
import { firstValues } from '@/lib/search-params';

export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Risk',
  description:
    'Where floods and earthquakes have struck in Afghanistan and how far people are from roads and hospitals, district by district: HeiGIT and CLIMADA figures, the INFORM national score, with sources and licences.',
  alternates: { canonical: '/risk' },
};

/** Rows fetched from the ranking when the all-districts answer is unavailable (the API's page limit). */
const FALLBACK_ROWS = 200;

type Search = Record<string, string | string[] | undefined>;

export default async function RiskPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const table = parseTableState(sp, RISK_TABLE);
  const loaded = await safeLoad(async () => {
    const [overview, context] = await Promise.all([publicGet<RiskOverview>('/risk'), publicGetOptional<ContextDistricts>('/context/districts')]);
    // Totals for the table foot; the whole ranking only while the all-districts answer is missing.
    const apiSort = RISK_SORTS.find((s) => s.id === table.sort)?.id ?? 'flood_children';
    const ranking = await publicGet<RiskDistricts>(`/risk/districts?sort=${apiSort}&limit=${context ? 1 : FALLBACK_ROWS}`);
    return { overview, context, ranking };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { overview, context, ranking } = loaded.data;
  const inputs: RiskInput[] = context
    ? context.items.flatMap((d) => (d.risk ? [{ pcode: d.pcode, name: d.name, provinceName: d.provinceName, ...d.risk }] : []))
    : ranking.items;
  const rows = inputs.map(riskRow);
  // The page carries only the rows in view; the browser fetches the rest when the reader sorts,
  // filters or asks for more (/tables/districts.json, cacheable). Without the all-districts answer
  // the fallback ranking is small enough to send whole.
  const tableNow = tableView(rows, table);
  const lightTable = context ? { rows: tableNow.rows, source: '/tables/districts.json?set=risk', counts: { total: rows.length, matching: tableNow.matching } } : { rows };
  const query = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))).toString();
  const c = overview.countryShares;

  return (
    <main id="main" className="page">
      <section className={styles.head}>
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/data">Open data</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Risk</span>
        </nav>
        <div className={styles.titleBlock}>
          <h1 className={styles.h1}>Risk</h1>
          <p className={styles.subtitle}>Floods, earthquakes and distance to help, district by district · HeiGIT, CLIMADA and INFORM</p>
        </div>
        <p className={ctx.modelNote}>
          <strong>Context, not part of the gap.</strong> {overview.note}
        </p>
      </section>

      <section className="section" id="country-map" aria-labelledby="map-h">
        <div className="section-head">
          <h2 id="map-h" className="h2">
            Every district on the map
          </h2>
          <span className="caption">Choose a measure; point at or choose a district for its figures</span>
        </div>
        <CountryMapSection context={context} set="risk" defaultMeasure="floodChildren" searchParams={sp} action="/risk" />
      </section>

      <section className="section" aria-labelledby="country-h">
        <div className="section-head">
          <h2 id="country-h" className="h2">
            The whole country
          </h2>
          <span className="caption">National figures only: never spread over districts</span>
        </div>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Country figures, scrolls sideways">
          <table className={ctx.figTable}>
            <caption className="sr-only">Hazard and access figures for Afghanistan as a whole, with their sources.</caption>
            <thead>
              <tr>
                <th scope="col">Measure</th>
                <th scope="col" className="num">
                  Afghanistan
                </th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {overview.national && (
                <tr>
                  <th scope="row">INFORM Risk, 0 to 10</th>
                  <td className="num">{overview.national.overallRisk.toFixed(1)}</td>
                  <td>INFORM, {overview.national.referenceFrom.slice(0, 4)}</td>
                </tr>
              )}
              <tr>
                <th scope="row">Children under 15 where a 1-in-100-year flood is 30 cm deep or more</th>
                <td className="num">{pctText(c.floodChildrenPct)}</td>
                <td>HeiGIT</td>
              </tr>
              <tr>
                <th scope="row">Rural people within 2 km of an all-season road</th>
                <td className="num">{pctText(c.ruralAccessPct)}</td>
                <td>HeiGIT</td>
              </tr>
              <tr>
                <th scope="row">People within one hour of a hospital</th>
                <td className="num">{pctText(c.hospitalHourPct)}</td>
                <td>HeiGIT</td>
              </tr>
              <tr>
                <th scope="row">Area seen flooded at least once, 2000–2018, km²</th>
                <td className="num">{fmt(Math.round(overview.floodedKm2))}</td>
                <td>
                  CLIMADA, in {fmt(overview.districts.withFloods)} of {fmt(overview.districts.total)} districts
                </td>
              </tr>
              <tr>
                <th scope="row">Districts where past earthquakes reached MMI 8 or more</th>
                <td className="num">{fmt(overview.districts.shakingAtLeast8)}</td>
                <td>CLIMADA, 1905–2017</td>
              </tr>
            </tbody>
          </table>
        </div>
        {overview.national && (
          <p className="note">
            <InformLine national={overview.national} />
          </p>
        )}
      </section>

      <section className="section" id="districts" aria-labelledby="districts-h">
        <div className="section-head">
          <h2 id="districts-h" className="h2">
            Districts
          </h2>
          <span className="caption">{fmt(ranking.districts)} districts · sort by any column, filter by name or province</span>
        </div>
        <SortableTable
          id="districts"
          caption="Districts with every hazard and access measure. HeiGIT and CLIMADA figures; not part of the gap figures."
          regionLabel="Districts with hazard and access measures, scrolls sideways"
          nameLabel="District"
          columns={RISK_COLUMNS}
          {...lightTable}
          options={RISK_TABLE}
          initial={table}
          action="/risk"
          query={query}
          searchLabel="Find a district or province"
          searchPlaceholder="e.g. Khost"
          scopes={provinceScopes(inputs)}
          noun={['district', 'districts']}
          footer={
            context
              ? {
                  head: `All ${fmt(ranking.districts)} districts`,
                  cells: [fmt(ranking.totals.floodChildren), pctText(ranking.totals.floodSharePct), fmt(Math.round(ranking.totals.floodedKm2)), '', '', ''],
                }
              : undefined
          }
        />
        {!context && (
          <p className="note">
            The first {fmt(ranking.items.length)} of {fmt(ranking.districts)} districts, ranked by {RISK_SORTS.find((x) => x.id === ranking.sort)?.label.toLowerCase()}.
          </p>
        )}
        <p className="note">
          Each district links to its measures, sources and method. &ldquo;Under 5&rdquo;: 1 to 4 children, not shown, and left out of the
          total. &ldquo;None seen&rdquo;: no flooded point in CLIMADA&apos;s list, which misses small and short floods.
        </p>
      </section>

      <section className="section" aria-labelledby="sources-h">
        <div className="section-head">
          <h2 id="sources-h" className="h2">
            Sources and method
          </h2>
        </div>
        <div className="note">
          {overview.datasets.map((d) => (
            <p key={d.key}>
              <strong>
                <DatasetLine dataset={d} />
              </strong>{' '}
              {d.method}
            </p>
          ))}
          <h3 className={ctx.roundTitle}>Looked at and not shown</h3>
          <ul className={ctx.sources}>
            {overview.notLoaded.map((n) => (
              <li key={n.name}>
                {n.name}: {n.reason}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </main>
  );
}
