// W03 · District inside an emergency (design/canvas/W03-District.dc.html)
import type { Metadata } from 'next';
import Link from 'next/link';
import { CoverageBar } from '@/components/CoverageBar';
import { ItemIcon } from '@/components/ItemIcon';
import { VillageEstimatesSection } from '@/components/context/Villages';
import { OnThisPage, type PageSection } from '@/components/layout/OnThisPage';
import { VILLAGE_TABLE } from '@/lib/district-rows';
import { parseTableState } from '@/lib/table';
import { Baseline, PastDisasters, baselineRows } from '@/components/district/DistrictParts';
import styles from '@/components/district/District.module.css';
import { StaticMap } from '@/components/maps/StaticMap';
import { EmptyState } from '@/components/states/EmptyState';
import { NoReports } from '@/components/states/NoReports';
import { Unavailable } from '@/components/states/Unavailable';
import { publicGet, publicGetOptional, publicGetOr404 } from '@/lib/api/server';
import type { Cell, DistrictInEmergency, DistrictProfile, EmergencyDetail, GridResponse, Item, VillageEstimates } from '@/lib/api/types';
import { MAP_NONE, districtLead, mapModes } from '@/lib/emergency';
import { fmt, fmtDayMonth, joinWords, readableDates } from '@/lib/format';
import { barLabel, cellFor, cellStep, coverageWord, isUnrecorded, missingShare } from '@/lib/gap';
import type { GeoCollection } from '@/lib/geo';
import { itemMap, linesPhrase, ruleText } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import { regionLabel } from '@/lib/regions';
import { firstValues } from '@/lib/search-params';

export const revalidate = 60;

type Params = { slug: string; pcode: string };
type Search = Record<string, string | string[] | undefined>;

/** Village estimates listed for one district (the API's page limit). */
const VILLAGES_IN_DISTRICT = 200;

/** Road access per village, from the latest accepted assessment that gives one (W-27). */
const ROAD_ACCESS: Record<string, string> = {
  truck: 'road open to trucks',
  small_car: 'small cars only',
  on_foot: 'on foot only',
  cut_off: 'cut off',
};

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug, pcode } = await params;
  const [d, e] = await Promise.all([
    publicGetOptional<DistrictInEmergency>(`/emergencies/${encodeURIComponent(slug)}/districts/${encodeURIComponent(pcode)}`),
    publicGetOptional<EmergencyDetail>(`/emergencies/${encodeURIComponent(slug)}`),
  ]);
  if (!d) return { title: 'District' };
  return {
    title: `${d.district.name} district · ${d.emergency.title}`,
    description:
      e && isUnrecorded(e.totals)
        ? `Damage figures and the estimated need for each item in ${d.district.name}, ${d.district.provinceName}, after the ${d.emergency.title}.`
        : `Need, delivered, promised and missing for each item in ${d.district.name}, ${d.district.provinceName}.`,
    alternates: { canonical: `/emergencies/${d.emergency.slug}/districts/${d.district.pcode}` },
  };
}

async function load(slug: string, pcode: string) {
  const s = encodeURIComponent(slug);
  const p = encodeURIComponent(pcode);
  const district = await publicGetOr404<DistrictInEmergency>(`/emergencies/${s}/districts/${p}`);
  const [items, emergency, profile, geo, grid, villages] = await Promise.all([
    publicGet<{ items: Item[] }>('/items'),
    publicGetOptional<EmergencyDetail>(`/emergencies/${s}`),
    publicGetOptional<DistrictProfile>(`/districts/${p}`),
    publicGetOptional<GeoCollection>(`/geo/districts.geojson?emergency=${s}`),
    publicGetOptional<GridResponse>(`/emergencies/${s}/grid`),
    publicGetOptional<VillageEstimates>(`/emergencies/${s}/villages?district=${p}&limit=${VILLAGES_IN_DISTRICT}`),
  ]);
  return { district, items: items.items, emergency, profile, geo, grid, villages };
}

export default async function DistrictInEmergencyPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Search> }) {
  const { slug, pcode } = await params;
  const sp = firstValues(await searchParams);
  // Village estimates table state (?vsort=&vq=&vshow=), as on the emergency page.
  const villageTable = parseTableState(sp, VILLAGE_TABLE);
  const pageQuery = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))).toString();
  const loaded = await safeLoad(() => load(slug, pcode));
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { district: d, items, emergency, profile, geo, grid, villages: estimates } = loaded.data;
  const lookup = itemMap(items);
  const gridItems = items.filter((i) => i.inGrid);
  const f = d.figures;
  const region = regionLabel([d.district.pcode]);
  // Nothing recorded for the emergency: need only, said once in the lead (accuracy pass, 22 Nov 2026).
  // Without the emergency's totals, the district's own cells decide.
  const unrecorded = isUnrecorded(emergency?.totals ?? d.cells);
  const closed = emergency?.status === 'closed';
  const canPledge = !!emergency && emergency.status !== 'closed';
  // Where the damage figures come from: the emergency's record, never a claim of acceptance the API
  // does not give; villages only have figures from accepted assessments.
  const damageSource = emergency?.damageSource ? readableDates(emergency.damageSource) : 'the damage figures recorded for this emergency';
  const damageNote = `${damageSource}${d.places.length ? '; village figures from accepted assessments' : ''}`;

  const byIcon = (icon: Item['icon']) => gridItems.find((i) => i.icon === icon);
  const tent = byIcon('tent');
  const cash = byIcon('cash');
  const food = byIcon('food');
  const tentCell = tent ? cellFor(d.cells, tent.code) : undefined;
  const cashCell = cash ? cellFor(d.cells, cash.code) : undefined;
  const foodCell = food ? cellFor(d.cells, food.code) : undefined;
  const lead = districtLead({
    families: f.families,
    tent: tentCell,
    cash: cashCell,
    food: foodCell,
    closed,
    unrecorded,
    coverage: coverageWord,
  });

  // Items: largest share missing first; items with no need here go last.
  const rows = gridItems
    .map((item) => ({ item, cell: cellFor(d.cells, item.code) }))
    .sort((a, b) => {
      const an = a.cell && a.cell.need > 0 ? 1 : 0;
      const bn = b.cell && b.cell.need > 0 ? 1 : 0;
      if (an !== bn) return bn - an;
      return (b.cell ? missingShare(b.cell) : 0) - (a.cell ? missingShare(a.cell) : 0);
    });

  // Villages: families = need of a per-family item with factor 1; last delivery from the ledger.
  const familyItem = gridItems.find((i) => i.needRule === 'per_family' && i.needFactor === 1);
  const villages = [...d.places].sort((a, b) => familiesOf(b.cells) - familiesOf(a.cells));
  function familiesOf(cells: Cell[]): number {
    return familyItem ? (cellFor(cells, familyItem.code)?.need ?? 0) : 0;
  }
  function lastDelivery(placeId: string, on: string | null): string {
    if (!on) return 'none yet';
    const latest = d.distributions
      .filter((x) => x.place?.id === placeId && x.deliveredOn === on)
      .sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1))[0];
    return latest ? `${fmtDayMonth(on)} · ${linesPhrase(latest.lines, lookup)}` : fmtDayMonth(on);
  }

  // W22 empty state: need is counted but nobody has delivered or promised anything here, while the
  // emergency has entries elsewhere (with none at all, the lead says it once).
  const nothingYet = !unrecorded && d.cells.some((c) => c.need > 0) && isUnrecorded(d.cells);

  const modes = grid ? mapModes(grid.rows, grid.items, unrecorded) : [];
  const sections: PageSection[] = [
    { id: 'before', label: 'Before and damage' },
    { id: 'items', label: unrecorded ? 'Estimated need' : 'Need, delivered, promised, missing' },
    { id: 'places', label: 'Villages assessed' },
    { id: 'working', label: 'Working here' },
    ...(estimates && estimates.summary.villages > 0 ? [{ id: 'villages', label: 'Villages, model estimate' }] : []),
    ...(profile && (profile.incidentHistory.length || profile.incidents?.length) ? [{ id: 'past', label: 'Past disasters' }] : []),
  ];
  const affected = grid?.rows.map((r) => r.districtPcode) ?? [d.district.pcode];

  return (
    <main id="main" className={`page ${styles.inEmergency}`}>
      <section className={styles.head}>
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/emergencies">Emergencies</Link>
          <span aria-hidden="true">/</span>
          <Link href={`/emergencies/${d.emergency.slug}`}>{d.emergency.title}</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{d.district.name}</span>
        </nav>
        <div className={styles.titleRow}>
          <div className={styles.titleBlock}>
            <h1 className={styles.h1}>{d.district.name} district</h1>
            <p className={styles.subtitle}>
              {d.district.provinceName} province{region ? ` · ${region}` : ''} ·{' '}
              <span className="mono">{d.district.pcode}</span>
            </p>
            <p className="caption">
              About this district: <Link href={`/districts/${d.district.pcode}`}>profile</Link> ·{' '}
              <Link href={`/displacement/${d.district.pcode}`}>displacement</Link> · <Link href={`/risk/${d.district.pcode}`}>hazard and risk</Link>
            </p>
          </div>
          <div className={styles.actions}>
            <a href={`/v1/exports/grid.csv?emergency=${encodeURIComponent(d.emergency.slug)}`} className="btn" download>
              District data (CSV)
            </a>
            {canPledge && (
              <Link
                href={`/workspace/pledges?emergency=${encodeURIComponent(d.emergency.slug)}&district=${d.district.pcode}`}
                className="btn btn-primary"
                prefetch={false}
              >
                Pledge here
              </Link>
            )}
          </div>
        </div>
        <p className={styles.lead}>
          {lead.before}
          {lead.strong && <strong className={styles.leadStrong}>{lead.strong}</strong>}
          {lead.after}
        </p>
      </section>

      <OnThisPage sections={sections} />

      <section className={styles.pair} id="before">
        <Baseline
          title={`Before the ${emergency ? emergency.hazard.replace('_', ' ') : 'emergency'}`}
          rows={baselineRows({
            population: d.district.population,
            households: d.district.households,
            femaleHeadedHouseholds: profile?.femaleHeadedHouseholds ?? null,
            baseline: profile?.baseline,
            baselineSources: profile?.baselineSources,
          })}
        />
        <div className={styles.col}>
          <div className={styles.colHead}>
            <h2 className="h2-22">Damage</h2>
            <span className={styles.colNote}>{damageNote}</span>
          </div>
          <div className={styles.damage}>
            {[
              [f.killed, 'People killed'],
              [f.injured, 'People injured'],
              ...(f.people > 0 || f.families === 0 ? [[f.people, 'People affected']] : []),
              [f.families, 'Families affected'],
              [f.homesDestroyed, 'Homes destroyed'],
              [f.homesDamaged, 'Homes damaged'],
            ].map(([v, l]) => (
              <div key={l}>
                <span className={styles.damageValue}>{fmt(v as number)}</span>
                <span className={styles.damageLabel}>{l}</span>
              </div>
            ))}
          </div>
          {geo && (
            <div className={styles.locator}>
              <StaticMap
                geo={geo}
                fills={modes[0]?.fills ?? {}}
                noneFill={MAP_NONE}
                width={520}
                fitIds={affected}
                highlightId={d.district.pcode}
                epicentre={emergency?.epicentre ?? null}
                alt={`Locator map: ${d.district.name} outlined among the districts affected by the ${d.emergency.title}${
                  emergency?.epicentre ? ', with the epicentre marked' : ''
                }.`}
              />
            </div>
          )}
        </div>
      </section>

      {nothingYet && (
        <EmptyState
          icon="tray"
          title={closed ? `No deliveries were recorded in ${d.district.name}` : `Nothing delivered in ${d.district.name} yet`}
          action={
            canPledge
              ? { href: `/workspace/pledges?emergency=${encodeURIComponent(d.emergency.slug)}&district=${d.district.pcode}`, label: 'Promise items here' }
              : undefined
          }
        >
          {closed
            ? `${fmt(d.figures.families)} ${d.figures.families === 1 ? 'family was' : 'families were'} counted. No organisation reported a delivery or a promise here before it closed.`
            : `${fmt(d.figures.families)} ${d.figures.families === 1 ? 'family is' : 'families are'} counted. No organisation has reported a delivery or a promise here. Every item is fully missing.`}
        </EmptyState>
      )}

      <section className={styles.itemsSection} id="items" aria-labelledby="ndpm">
        <div className="section-head">
          <h2 id="ndpm" className="h2">
            {unrecorded ? 'Estimated need' : 'Need, delivered, promised, missing'}
          </h2>
          {unrecorded ? (
            <span className="caption">need rules from the item catalogue × the damage figures</span>
          ) : (
          <div className="legend" aria-hidden="true">
            <span>
              <span className="sw sw-d" />
              Delivered
            </span>
            <span>
              <span className="sw sw-p" />
              Promised
            </span>
            <span>
              <span className="sw sw-m" />
              Missing
            </span>
          </div>
          )}
        </div>
        {unrecorded ? (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Estimated need in this district, scrolls sideways">
            <table className={styles.table}>
              <caption className="sr-only">Estimated need for each item in {d.district.name}. Rana has no deliveries or promises recorded for this emergency.</caption>
              <thead>
                <tr className={`thead ${styles.itemGrid} ${styles.needGrid}`}>
                  <th scope="col">Item</th>
                  <th scope="col" className="num">
                    Estimated need
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ item, cell }) => {
                  const none = !cell || cell.need <= 0;
                  return (
                    <tr key={item.code} className={`trow ${styles.itemGrid} ${styles.needGrid} ${styles.itemRow}`}>
                      <th scope="row" className={styles.itemCell}>
                        <ItemIcon kind={item.icon} size={22} />
                        <span>
                          <span className={styles.itemTitle}>{item.name}</span>
                          <span className={styles.itemRule}>{none ? noNeedText(item) : ruleText(item)}</span>
                        </span>
                      </th>
                      <td className="num">{none ? '—' : fmt(cell.need)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Items in this district, scrolls sideways">
          <table className={styles.table}>
            <thead>
              <tr className={`thead ${styles.itemGrid}`}>
                <th scope="col">Item</th>
                <th scope="col" className="num">Need</th>
                <th scope="col" className="num">Delivered</th>
                <th scope="col" className="num">Promised</th>
                <th scope="col" className="num">Missing</th>
                <th scope="col">Progress</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ item, cell }) => {
                const none = !cell || cell.need <= 0;
                return (
                  <tr key={item.code} className={`trow ${styles.itemGrid} ${styles.itemRow}`}>
                    <th scope="row" className={styles.itemCell}>
                      <ItemIcon kind={item.icon} size={22} />
                      <span>
                        <span className={styles.itemTitle}>{item.name}</span>
                        <span className={styles.itemRule}>{none ? noNeedText(item) : ruleText(item)}</span>
                      </span>
                    </th>
                    <td className="num">{none ? '—' : fmt(cell.need)}</td>
                    <td className={`num ${styles.del}`}>{none ? '—' : fmt(cell.delivered)}</td>
                    <td className={`num ${styles.pro}`}>{none ? '—' : fmt(cell.promised)}</td>
                    <td className={`num ${styles.gap}`}>{none ? '—' : fmt(cell.missing)}</td>
                    <td>
                      {none ? (
                        <CoverageBar cell={{ itemCode: item.code, need: 0, delivered: 0, promised: 0, missing: 0, deliveredPct: 0, missingPct: 0 }} height={12} label={`${item.name}: no need`} />
                      ) : (
                        <CoverageBar cell={cell} height={12} label={barLabel(item.name, cell)} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
      </section>

      <section className="split">
        <div className="wide section" id="places">
          <div className="section-head">
            <h2 className="h2">Villages</h2>
            <span className="caption">from field assessments · rounded to the village, no household data</span>
          </div>
          {villages.length === 0 ? (
            <p className="caption">No village-level figures yet. They appear once an assessment for a village is accepted.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Villages, scrolls sideways">
              <table className={styles.table}>
                <thead>
                  <tr className={`thead ${styles.villageGrid}`}>
                    <th scope="col">Village</th>
                    <th scope="col" className="num">Families</th>
                    <th scope="col" className="num">{`${tent ? `${tent.shortName}s` : 'Tents'} ${unrecorded ? 'needed' : 'missing'}`}</th>
                    <th scope="col" className="num">{`${food ? food.shortName : 'Food'} ${unrecorded ? 'needed' : 'missing'}`}</th>
                    <th scope="col">Last delivery</th>
                  </tr>
                </thead>
                <tbody>
                  {villages.map((v) => {
                    const t = tent ? cellFor(v.cells, tent.code) : undefined;
                    const fd = food ? cellFor(v.cells, food.code) : undefined;
                    return (
                      <tr key={v.id} className={`trow ${styles.villageGrid} ${styles.villageRow}`}>
                        <th scope="row" className={styles.villageName}>
                          {v.name}
                          {v.access && ROAD_ACCESS[v.access] ? (
                            <span className={styles.villageNote}>{ROAD_ACCESS[v.access]}</span>
                          ) : (
                            v.code && <span className={`mono ${styles.villageNote}`}>{v.code}</span>
                          )}
                          {!v.confirmed && <span className={styles.villageNote}>name from the field, not yet confirmed</span>}
                        </th>
                        <td className="num">{familyItem ? fmt(familiesOf(v.cells)) : '—'}</td>
                        <td className={`${styles.villageCell} ${unrecorded ? 's-none' : `s-${cellStep(t)}`}`}>
                          {t && t.need > 0 ? fmt(unrecorded ? t.need : t.missing) : '—'}
                        </td>
                        <td className={`${styles.villageCell} ${unrecorded ? 's-none' : `s-${cellStep(fd)}`}`}>
                          {fd && fd.need > 0 ? fmt(unrecorded ? fd.need : fd.missing) : '—'}
                        </td>
                        <td className={styles.last}>{lastDelivery(v.id, v.lastDeliveryOn)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="narrow section" id="working">
          <h2 className="h2">Working here</h2>
          {d.organisations.length === 0 ? (
            unrecorded ? (
              <p className="caption">None recorded.</p>
            ) : (
              <NoReports where={`in ${d.district.name}`} compact closed={closed} />
            )
          ) : (
            <ul className={styles.orgList}>
              {[...d.organisations]
                .sort((a, b) => b.delivered - a.delivered)
                .map((o) => (
                  <li key={o.id}>
                    <Link href={`/organisations/${o.slug}`} className={styles.orgName}>
                      {o.name}
                    </Link>
                    <span className={styles.orgWhat}>
                      {orgWhat(o, lookup)}
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </section>

      {estimates && estimates.summary.villages > 0 && (
        <VillageEstimatesSection
          data={estimates}
          showDistrict={false}
          sortable={{ initial: villageTable, action: `/emergencies/${d.emergency.slug}/districts/${d.district.pcode}`, query: pageQuery }}
          cutNote={
            estimates.nextCursor
              ? `Showing the ${fmt(estimates.items.length)} places with the most people of ${fmt(estimates.summary.villages)}.`
              : undefined
          }
        />
      )}

      {profile && <PastDisasters name={d.district.name} history={profile.incidentHistory} incidents={profile.incidents} />}

      <footer className="page-footer">
        <span>Baseline: OCHA COD-PS. Damage: {damageNote}. History: OCHA incident records.</span>
        <span>Village names: OpenStreetMap and field assessments.</span>
      </footer>
    </main>
  );
}

function noNeedText(item: Item): string {
  if (item.needRule === 'per_damaged_home') return 'no damaged homes recorded here';
  if (item.needRule === 'per_destroyed_home' || item.needRule === 'per_destroyed_home_person') return 'no destroyed homes recorded here';
  return 'no need recorded here';
}

function orgWhat(
  o: { delivered: number; pledgedOpen: number; items: string[] },
  lookup: Map<string, Item>,
): string {
  const names = o.items.map((code) => lookup.get(code)?.name.toLowerCase() ?? code);
  const parts = [
    names.length ? joinWords(names) : null,
    o.delivered ? `${fmt(o.delivered)} delivered` : null,
    o.pledgedOpen ? `${fmt(o.pledgedOpen)} more promised` : null,
  ].filter(Boolean);
  return parts.join(' · ') || 'Registered here, nothing reported yet';
}
