// Village-level model estimates on the emergency page and the district-in-emergency page
// (design/NEW_SCREENS.md "Model estimates and risk", 2026-11-21). Server component. Always labelled
// as a model estimate, with the method and every source and licence under the table.
import Link from 'next/link';
import { SortableTable } from '@/components/tables/SortableTable';
import type { DataSource, VillageEstimates } from '@/lib/api/types';
import { VILLAGE_TABLE, districtScopes, villageColumns, villageRow } from '@/lib/district-rows';
import { fmt, fmtDate } from '@/lib/format';
import type { TableState } from '@/lib/table';
import styles from './Context.module.css';

function safeHttps(url: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function SourceList({ sources }: { sources: DataSource[] }) {
  return (
    <ul className={styles.sources}>
      {sources.map((s) => {
        const url = safeHttps(s.url);
        return (
          <li key={s.name}>
            {url ? (
              <a href={url} rel="noopener noreferrer" target="_blank">
                {s.name}
              </a>
            ) : (
              s.name
            )}
            , {s.year}. Licence: {s.licence}.
          </li>
        );
      })}
    </ul>
  );
}

function PeopleCell({ people, suppressed }: { people: number | null; suppressed: boolean }) {
  if (suppressed) return <td className={`num ${styles.zero}`}>under 5</td>;
  if (people === null) return <td className={`num ${styles.zero}`}>—</td>;
  return <td className="num">{fmt(people)}</td>;
}

interface VillageSectionProps {
  data: VillageEstimates;
  /** Emergency-wide view shows the district of each village; a district view does not. */
  showDistrict: boolean;
  /** Link that loads more rows, when the list is cut short. */
  moreHref?: string;
  /** Text after the list when even the longer list is cut short. */
  cutNote?: string;
  /** Sort, filter and "show more" in place (22 Nov 2026): the table state from the URL and the page it lives on. */
  sortable?: { initial: TableState; action: string; query: string };
}

export function VillageEstimatesSection({ data, showDistrict, moreHref, cutNote, sortable }: VillageSectionProps) {
  const { summary, items } = data;
  const damage = summary.damageAnalyses.length > 0;
  const where = showDistrict
    ? `${fmt(summary.villages)} mapped ${summary.villages === 1 ? 'place' : 'places'} in ${fmt(summary.districts)} ${summary.districts === 1 ? 'district' : 'districts'}`
    : `${fmt(summary.villages)} mapped ${summary.villages === 1 ? 'place' : 'places'}`;
  return (
    <section className="section" id="villages" aria-labelledby="villages-h">
      <div className="section-head">
        <h2 id="villages-h" className="h2">
          Villages: model estimate
        </h2>
        <span className="caption">
          {where} · people modelled for {summary.populationYear}, not counted
        </span>
      </div>
      <p className={styles.modelNote}>
        <strong>Modelled, not counted.</strong> Each row is a place mapped in OpenStreetMap and the part of its district that is
        closer to it than to any other mapped place. Many villages are not mapped, so one row often covers several real villages.
        These figures are not part of the need, delivered or promised figures above.
      </p>
      {sortable ? (
        <SortableTable
          id="villages"
          caption={`Villages with the estimated number of people, buildings mapped in OpenStreetMap${
            damage ? ' and structures UNOSAT saw damaged' : ''
          }. Model estimate, not a count.`}
          regionLabel="Villages, model estimate, scrolls sideways"
          nameLabel="Village (mapped place)"
          columns={villageColumns(damage)}
          rows={items.map((v) => villageRow(v, damage, showDistrict))}
          options={VILLAGE_TABLE}
          initial={sortable.initial}
          action={sortable.action}
          query={sortable.query}
          searchLabel="Find a village or district"
          scopes={showDistrict ? districtScopes(items) : undefined}
          scopeLabel="District"
          noun={['place', 'places']}
        />
      ) : (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Villages, model estimate, scrolls sideways">
          <table className={`${styles.villageTable} ${damage ? styles.villageTableDamage : ''}`}>
            <caption className="sr-only">
              Villages with the estimated number of people, buildings mapped in OpenStreetMap
              {damage ? ' and structures UNOSAT saw damaged' : ''}. Model estimate, not a count.
            </caption>
            <thead>
              <tr className={`${styles.villageGrid} ${styles.damageHead}`}>
                <th scope="col">Village (mapped place)</th>
                <th scope="col" className="num">
                  People, estimate
                </th>
                <th scope="col" className="num">
                  Share of district
                </th>
                <th scope="col" className="num">
                  Buildings mapped
                </th>
                <th scope="col" className="num">
                  Area, km²
                </th>
                {damage && (
                  <th scope="col" className="num">
                    Damaged structures (UNOSAT)
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {items.map((v) => (
                <tr key={v.place.id} className={`${styles.villageGrid} ${styles.damageRow}`}>
                  <th scope="row" className={styles.damageArea}>
                    {v.place.name}
                    {showDistrict && <span className={styles.damageSub}>{v.districtName}</span>}
                  </th>
                  <PeopleCell people={v.people} suppressed={v.peopleSuppressed} />
                  <td className={`num ${v.shareOfDistrictPct === null ? styles.zero : ''}`}>
                    {v.shareOfDistrictPct === null ? '—' : `${v.shareOfDistrictPct}%`}
                  </td>
                  <td className={`num ${v.buildings === 0 ? styles.zero : ''}`}>{fmt(v.buildings)}</td>
                  <td className="num">{v.areaKm2.toLocaleString('en-GB', { maximumFractionDigits: 1 })}</td>
                  {damage && (
                    <td className={`num ${v.damage ? '' : styles.zero}`}>
                      {v.damage ? (
                        <>
                          {fmt(v.damage.structures)}
                          <span className={styles.damageSub}>image {fmtDate(v.damage.imageOn)}</span>
                        </>
                      ) : (
                        '0'
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {moreHref ? (
        <Link href={moreHref} scroll={false} className={`btn btn-sm ${styles.moreBtn}`}>
          Show more villages ({fmt(items.length)} of {fmt(summary.villages)} shown)
        </Link>
      ) : cutNote ? (
        <p className="caption">{cutNote}</p>
      ) : null}
      {showDistrict && summary.districtsWithoutPlaces > 0 && (
        <p className="caption">
          {fmt(summary.districtsWithoutPlaces)} {summary.districtsWithoutPlaces === 1 ? 'district has' : 'districts have'} no place mapped in
          OpenStreetMap, so no village estimate.
        </p>
      )}
      <div className="note">
        <p>
          <strong>How it is made.</strong> {data.method} Estimates under 5 people are not shown.
          {damage
            ? ' Damaged structures: the UNOSAT analysis that counted the most in the area. Analyses of the same area on different days overlap, so they are never added up.'
            : ''}
        </p>
        <SourceList sources={data.sources} />
      </div>
    </section>
  );
}
