// W02 · Emergency (design/canvas/W02-Emergency.dc.html)
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { SatelliteDamageSection } from '@/components/context/ContextParts';
import { FloodAreasSection } from '@/components/context/FloodAreas';
import { VillageEstimatesSection } from '@/components/context/Villages';
import { CountUp } from '@/components/motion/CountUp';
import { OnThisPage, type PageSection } from '@/components/layout/OnThisPage';
import { ItemGapList } from './ItemGapList';
import { VILLAGE_TABLE } from '@/lib/district-rows';
import type { CountFormat } from '@/lib/motion';
import { parseTableState } from '@/lib/table';
import { CoverageGrid } from '@/components/CoverageGrid';
import { Pips } from '@/components/Pips';
import { ItemIcon } from '@/components/ItemIcon';
import { EmergencyMap } from '@/components/maps/EmergencyMap';
import { PageSkeleton } from '@/components/states/Skeletons';
import { Unavailable } from '@/components/states/Unavailable';
import { describeActivity } from '@/lib/activity';
import { NoReports } from '@/components/states/NoReports';
import { ApiError } from '@/lib/api/problem';
import { getMeta, publicGet, publicGetOptional, publicGetOr404, referenceNow } from '@/lib/api/server';
import type { Activity, AdminDistrict, EmergencyDetail, EmergencyOrg, GridResponse, Paged, VillageEstimates } from '@/lib/api/types';
import { epicentreText, eventSummary, responseEnd, furthestBehind, itemParam, mapLabelIds, mapModes, pickItem, pluralShort, MAP_NONE } from '@/lib/emergency';
import { capitalise, dayNumber, fmt, fmtAgo, fmtDate, fmtDateTime, fmtDayMonth, fmtDayTime, joinWords, readableDates } from '@/lib/format';
import { NEED_LEGEND, cellFor, emergencyLead, isUnrecorded, itemPhrase, missingShare, unitPlural, unrecordedLead } from '@/lib/gap';
import { FLOOD_COLOUR } from '@/lib/floods';
import { areaOverlay, projectFeatures, villageRings, type GeoCollection, type MapOverlay } from '@/lib/geo';
import { HAZARD_LABEL, ORG_TYPE_LABEL, emergencyStatusLabel, ruleText, tagClass } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import { regionLabel } from '@/lib/regions';
import styles from './emergency.module.css';
import { COVERED, M10, M25, M50, M75 } from '@/lib/palette';
import { firstValues } from '@/lib/search-params';

export const revalidate = 60;

/** Rows shown before "Show N more districts". */
const GRID_ROWS_SHOWN = 10;
/** Organisations shown before "See all". */
const ORGS_SHOWN = 6;
const MAP_WIDTH = 720;
/** Village rings on the map first, and after ?villages=all; the table always holds VILLAGES_MORE (the API's page limit). */
const VILLAGES_SHOWN = 25;
const VILLAGES_MORE = 200;
/** Village rings on the map: ink, so they never read as missing (orange) or delivered (cobalt). */
const VILLAGE_RING = '#0F1217';

type Params = { slug: string };
type Search = { districts?: string; orgs?: string; item?: string; villages?: string; gsort?: string } & Record<string, string | string[] | undefined>;

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const e = await publicGetOptional<EmergencyDetail>(`/emergencies/${encodeURIComponent(slug)}`);
  if (!e) return { title: 'Emergency' };
  const description = isUnrecorded(e.totals)
    ? `Damage figures and the estimated need, district by district, for the ${e.title}. Rana has no deliveries or promises recorded for it.`
    : e.status === 'closed'
      ? `What was delivered and promised, and what was missing when it closed, district by district, for the ${e.title}.`
      : `What has been delivered, promised and is still missing, district by district, for the ${e.title}.`;
  return {
    title: e.title,
    description,
    alternates: { canonical: `/emergencies/${e.slug}` },
  };
}

async function load(slug: string, villagesLimit: number) {
  const s = encodeURIComponent(slug);
  const emergency = await publicGetOr404<EmergencyDetail>(`/emergencies/${s}`);
  const [meta, grid, activity, orgs, geo, villages, floods] = await Promise.all([
    getMeta(),
    publicGet<GridResponse>(`/emergencies/${s}/grid`),
    publicGetOptional<Paged<Activity>>(`/emergencies/${s}/activity?limit=5`),
    publicGetOptional<{ items: EmergencyOrg[] }>(`/emergencies/${s}/organisations`),
    publicGetOptional<GeoCollection>(`/geo/districts.geojson?emergency=${s}`),
    publicGetOptional<VillageEstimates>(`/emergencies/${s}/villages?limit=${villagesLimit}`),
    emergency.floodExtents?.length ? publicGetOptional<GeoCollection>(`/emergencies/${s}/flood-extents.geojson`) : null,
  ]);
  const provinces = [...new Set(grid.rows.map((r) => r.districtPcode.slice(0, 4)))];
  const admin = await Promise.all(
    provinces.map((p) => publicGetOptional<{ items: AdminDistrict[] }>(`/admin/districts?province=${p}`)),
  );
  return { emergency, meta, grid, activity, orgs: orgs?.items ?? null, geo, admin, villages, floods };
}

export default async function EmergencyPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Search>;
}) {
  const { slug } = await params;
  const sp = firstValues(await searchParams);
  // Unknown slugs answer 404 before anything streams; then the body streams behind the
  // W22 grid skeleton (shown only if loading takes longer than 300 ms).
  await existsOr404(slug);
  return (
    <Suspense fallback={<PageSkeleton kind="grid" />}>
      <EmergencyBody slug={slug} sp={sp} />
    </Suspense>
  );
}

async function existsOr404(slug: string): Promise<void> {
  try {
    await publicGetOr404<EmergencyDetail>(`/emergencies/${encodeURIComponent(slug)}`);
  } catch (e) {
    // Not found is rethrown by publicGetOr404 as Next's not-found signal; other failures
    // are shown by the body (Unavailable with the request id).
    if (e instanceof ApiError) return;
    throw e;
  }
}

async function EmergencyBody({ slug, sp }: { slug: string; sp: Search }) {
  const moreVillages = sp.villages === 'all';
  const loaded = await safeLoad(() => load(slug, VILLAGES_MORE));
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { emergency: e, meta, grid, activity, orgs, geo, admin, villages, floods } = loaded.data;
  const now = referenceNow(meta);
  const day = dayNumber(e.startedOn, now);
  // Nothing recorded: the page shows the estimated need only, never a gap (accuracy pass, 22 Nov 2026).
  const unrecorded = isUnrecorded(e.totals);
  const closed = e.status === 'closed';
  const closedDay = responseEnd(e);
  const summary = eventSummary(e.description);
  const source = e.damageSource ? readableDates(e.damageSource) : null;
  // Village table state (?vsort=&vq=&vdistrict=&vshow=); the older ?villages=all opens every row.
  const villageTable = parseTableState(sp, VILLAGE_TABLE);
  if (moreVillages && villages) villageTable.show = Math.max(villageTable.show, villages.items.length);
  const pageQuery = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))).toString();
  const status = emergencyStatusLabel(e.status, day);
  if (closed && closedDay) status.label = `Closed ${fmtDate(closedDay)}`;
  const items = grid.items;
  const lookup = new Map(items.map((i) => [i.code, i]));

  // What is still missing: items ranked by the share of need still missing.
  const itemRows = items
    .map((item) => ({ item, cell: cellFor(grid.totals, item.code) }))
    .filter((r): r is { item: typeof r.item; cell: NonNullable<typeof r.cell> } => !!r.cell && r.cell.need > 0)
    .sort((a, b) => missingShare(b.cell) - missingShare(a.cell));

  const rowsByFamilies = [...grid.rows].sort((a, b) => b.families - a.families);
  const lead = unrecorded
    ? { prefix: '', ...unrecordedLead({ items: itemRows, closed }) }
    : emergencyLead({
        day,
        items: itemRows,
        furthestBehind: furthestBehind(rowsByFamilies, e.figures.families),
        closed,
      });

  // Grid: the largest districts first, or by one item's gap (?gsort=); the rest behind "Show N more districts".
  const showAllDistricts = sp.districts === 'all' || rowsByFamilies.length <= GRID_ROWS_SHOWN + 2;
  const gridSort = typeof sp.gsort === 'string' && items.some((i) => i.code === sp.gsort) ? sp.gsort : null;
  const totalsMissing = Object.fromEntries(grid.totals.map((c) => [c.itemCode, c.missing]));
  // Below 760 px the grid shows one item at a time (W23); the item is kept in the URL.
  const phoneItem = pickItem(items, sp.item);
  const gridQuery = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams();
    if (sp.districts === 'all') q.set('districts', 'all');
    if (sp.orgs === 'all') q.set('orgs', 'all');
    if (sp.villages === 'all') q.set('villages', 'all');
    if (sp.item) q.set('item', String(sp.item));
    if (gridSort) q.set('gsort', gridSort);
    for (const [k, v] of Object.entries(patch)) {
      if (v) q.set(k, v);
      else q.delete(k);
    }
    const qs = q.toString();
    return `/emergencies/${e.slug}${qs ? `?${qs}` : ''}#grid`;
  };
  const chipHref = (param: string) => gridQuery({ item: param });
  const sortHrefs: Record<string, string> = { '': gridQuery({ gsort: null }) };
  for (const it of items) sortHrefs[it.code] = gridQuery({ gsort: it.code });

  // Population of the affected districts (baseline), from the admin lists.
  const affected = new Set(grid.rows.map((r) => r.districtPcode));
  const population = admin
    .flatMap((a) => a?.items ?? [])
    .filter((d) => affected.has(d.pcode))
    .reduce((sum, d) => sum + (d.population ?? 0), 0);
  const entries = orgs?.reduce((sum, o) => sum + o.distributions, 0) ?? null;

  // Headline figures count up when they first scroll into view (never when already on screen).
  const figures: { value: number; format?: CountFormat; label: string; source: string }[] = [
    // Some source records count families only (OCHA, 2022 and earlier): a 0 there is "not counted", not "nobody".
    e.figures.people > 0 || e.figures.families === 0
      ? { value: e.figures.people, label: 'People affected', source: `${fmt(e.figures.families)} families` }
      : { value: e.figures.families, label: 'Families affected', source: 'people not counted in the source records' },
    { value: e.figures.homesDestroyed, label: 'Homes destroyed', source: `${fmt(e.figures.homesDamaged)} more damaged` },
    { value: e.figures.killed, label: 'People killed', source: `${fmt(e.figures.injured)} injured` },
    { value: e.districtCount, label: 'Districts affected', source: `in ${joinWords(e.provinces)}` },
    ...(population > 0
      ? [{ value: population, format: 'compact' as const, label: 'People living in those districts', source: 'baseline population estimate' }]
      : []),
    // With nothing recorded the callout below says so once; a 0 here would only repeat it.
    ...(unrecorded
      ? []
      : [
          {
            value: e.orgCount,
            label: 'Organisations reporting',
            source: entries === null ? '' : `${fmt(entries)} ledger ${entries === 1 ? 'entry' : 'entries'}`,
          },
        ]),
  ];

  // Map: server-projected first, MapLibre after it scrolls into view.
  const projection = geo ? projectFeatures(geo, MAP_WIDTH, { fitTo: geo.features.filter((f) => affected.has(String(f.properties?.pcode ?? ''))) }) : null;
  const epiPoint = projection && e.epicentre ? projection.project(e.epicentre.lon, e.epicentre.lat) : null;
  // The district whose outline holds the USGS point ("in …"), else the nearest centre ("near …").
  const epicentre = epicentreText(e.epicentre, geo, grid.rows);
  const modes = mapModes(grid.rows, items, unrecorded);
  const darkest = Object.entries(modes[0]?.shares ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([p]) => grid.rows.find((r) => r.districtPcode === p)?.districtName)
    .filter((n): n is string => !!n);
  // UNOSAT flood and mudflow areas in water cyan, then the villages listed in the table below as ink
  // rings sized by the estimated people (model estimate).
  const overlays: MapOverlay[] = [];
  if (projection && floods && floods.features.length > 0) {
    const n = e.floodExtents?.length ?? floods.features.length;
    overlays.push(
      areaOverlay(floods, projection.project, `/bff/emergencies/${encodeURIComponent(e.slug)}/flood-extents.geojson`, {
        id: 'floods',
        label: 'Flood and mudflow areas',
        colour: FLOOD_COLOUR,
        description: `Cyan areas: water and mudflow that UNOSAT mapped on satellite images (${fmt(n)} ${n === 1 ? 'layer' : 'layers'}, listed in the table "Flood and mudflow areas").`,
      }),
    );
  }
  if (projection && villages && villages.items.length > 0) {
    const ringed = villages.items.slice(0, moreVillages ? VILLAGES_MORE : VILLAGES_SHOWN);
    const n = ringed.length;
    overlays.push(
      villageRings(
        ringed.map((v) => ({ lon: v.place.lon, lat: v.place.lat, people: v.people })),
        projection.project,
        {
          id: 'villages',
          label: 'Villages, model estimate',
          colour: VILLAGE_RING,
          description: `Rings: the ${fmt(n)} ${n === 1 ? 'village' : 'villages'} with the most people in the table "Villages: model estimate", sized by the estimated number of people.`,
        },
      ),
    );
  }
  const mapAlt = unrecorded
    ? `Map of the districts affected by the ${e.title}, shaded by the families affected (darker: more).${
        darkest.length ? ` ${joinWords(darkest)} ${darkest.length === 1 ? 'is' : 'are'} darkest.` : ''
      } The table "Need by district" has the same figures.`
    : `Map of the districts affected by the ${e.title}, coloured by the share of need ${closed ? 'missing when it closed' : 'still missing'}.${
        darkest.length ? ` ${joinWords(darkest)} ${darkest.length === 1 ? 'is' : 'are'} darkest.` : ''
      } The table "Gaps by district" has the same figures.`;

  const orgRows = orgs
    ? [...orgs].sort(
        (a, b) => (b.familiesReached ?? 0) - (a.familiesReached ?? 0) || b.distributions - a.distributions || b.pledgedOpen - a.pledgedOpen,
      )
    : [];
  const showAllOrgs = sp.orgs === 'all';
  const feed = (activity?.items ?? []).map((a) => describeActivity(a, lookup));
  const subtitle = [
    e.magnitude ? `Magnitude ${e.magnitude.toFixed(1)}` : HAZARD_LABEL[e.hazard],
    closedDay ? `${fmtDate(e.startedOn)} to ${fmtDate(closedDay)}` : closed ? fmtDate(e.startedOn) : `since ${fmtDate(e.startedOn)}`,
    epicentre ? `epicentre ${epicentre}` : null,
  ].filter(Boolean);
  const region = regionLabel(grid.rows.map((r) => r.districtPcode));
  // With nothing recorded, the organisations and latest-entries sections would only repeat the callout.
  const sections: PageSection[] = [
    { id: 'missing', label: unrecorded ? 'Estimated need' : closed ? 'What was missing' : 'What is still missing' },
    { id: 'grid', label: unrecorded ? 'Need by district' : 'Gaps by district' },
    { id: 'map', label: 'Map' },
    ...(unrecorded ? [] : [{ id: 'organisations', label: 'Who is working here' }]),
    ...(e.satelliteDamage?.length ? [{ id: 'satellite', label: 'Satellite damage' }] : []),
    ...(e.floodExtents?.length ? [{ id: 'flood-areas', label: 'Flood areas' }] : []),
    ...(villages && villages.summary.villages > 0 ? [{ id: 'villages', label: 'Villages' }] : []),
    ...(unrecorded ? [] : [{ id: 'ledger', label: 'Latest entries' }]),
  ];

  return (
    <main id="main" className="page">
      <section className={styles.head}>
        <div className="crumbs">
          <Link href="/emergencies">Emergencies</Link>
          <span aria-hidden="true">/</span>
          <span>{region ?? joinWords(e.provinces)}</span>
          <span className={`${styles.status} ${styles[status.tone]}`}>
            <span className={styles.dot} aria-hidden="true" />
            {status.label}
          </span>
        </div>
        <div className={styles.titleRow}>
          <div className={styles.titleBlock}>
            <h1 className={styles.h1}>{e.title}</h1>
            <p className={styles.subtitle}>
              {subtitle.join(' · ')}
              {e.glide && (
                <>
                  {' · '}
                  <span className="mono">{e.glide}</span>
                </>
              )}
              {' · '}updated {fmtDateTime(e.updatedAt)}
            </p>
          </div>
          <div className={styles.actions}>
            <a href={`/v1/exports/grid.csv?emergency=${encodeURIComponent(e.slug)}`} className="btn" download>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
              </svg>
              Download CSV
            </a>
            {e.status !== 'closed' && (
              <Link href={`/workspace/pledges?emergency=${encodeURIComponent(e.slug)}`} className="btn btn-primary" prefetch={false}>
                {unrecorded ? 'Pledge items' : 'Pledge to fill a gap'}
              </Link>
            )}
          </div>
        </div>
        {(lead.strong || lead.rest) && (
          <p className={styles.lead}>
            {lead.strong ? (
              <>
                {capitaliseFirst(lead.prefix)}
                <strong className={unrecorded ? styles.leadNeed : styles.leadStrong}>{lead.strong}</strong>.{' '}
              </>
            ) : null}
            {lead.rest}
          </p>
        )}
        {summary && <p className={styles.summary}>{summary}</p>}
      </section>

      <section aria-label="Key figures" className="figures">
        {figures.map((f) => (
          <div key={f.label}>
            <CountUp value={f.value} format={f.format} className="fig-value" />
            <span className="fig-label">{f.label}</span>
            {f.source && <span className="fig-source">{f.source}</span>}
          </div>
        ))}
      </section>

      {source && (
        <p className="caption">
          Damage figures: {source}. Totals announced by the authorities or in situation reports can differ.
        </p>
      )}

      {unrecorded && <NoReports where="for this emergency" closed={closed} source={source} />}

      <OnThisPage sections={sections} />

      <section className={styles.missingSection} id="missing" aria-labelledby="missing-h">
        <div className="section-head">
          <h2 id="missing-h" className="h2">
            {unrecorded ? 'Estimated need' : closed ? 'What was missing when it closed' : 'What is still missing'}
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
        <ItemGapList
          unrecorded={unrecorded}
          closed={closed}
          rows={itemRows.map(({ item, cell }) => ({
            code: item.code,
            name: item.name,
            icon: item.icon,
            rule: ruleText(item),
            unit: unitPlural(item.unit, cell.need),
            cell,
          }))}
        />
      </section>

      <section className="split">
        <div className={`wide section ${styles.gridSection}`} id="grid">
          <div className="section-head">
            <h2 className="h2">{unrecorded ? 'Need by district' : 'Gaps by district'}</h2>
            <span className="caption">
              {unrecorded
                ? 'Each cell: the estimated need · darker grey = more of that item needed than in the other districts'
                : closed
                  ? 'Each cell: how many were missing when it closed · darker orange = bigger share missing'
                  : 'Each cell: how many are still missing · darker orange = bigger share missing'}
            </span>
          </div>
          <CoverageGrid
            closed={closed}
            slug={e.slug}
            items={items}
            phoneItem={phoneItem?.code}
            chips={items.map((it) => ({
              code: it.code,
              label: pluralShort(it),
              param: itemParam(items, it),
              href: chipHref(itemParam(items, it)),
            }))}
            rows={rowsByFamilies}
            limit={showAllDistricts ? null : GRID_ROWS_SHOWN}
            initialSort={gridSort}
            sortHrefs={sortHrefs}
            unrecorded={unrecorded}
            more={showAllDistricts ? undefined : { href: gridQuery({ districts: 'all', gsort: null }), className: `btn btn-sm ${styles.more}` }}
            totals={{
              label: grid.rows.length === 1 ? 'The 1 district' : `All ${grid.rows.length} districts`,
              families: grid.rows.reduce((a, r) => a + r.families, 0),
              missing: totalsMissing,
            }}
          />
        </div>

        <div className={`narrow section ${styles.mapSection}`}>
          <div className={styles.mapHead} id="map">
            <h2 className="h2">Map</h2>
            <Link href={`/map?emergency=${encodeURIComponent(e.slug)}`} className={styles.small}>
              Open full map
            </Link>
          </div>
          {projection ? (
            <EmergencyMap
              slug={e.slug}
              width={projection.width}
              height={projection.height}
              shapes={projection.shapes.map((s) => ({ id: s.id, d: s.d, centroid: s.centroid, name: s.name }))}
              labels={mapLabelIds(grid.rows).map((id) => ({
                id,
                text: grid.rows.find((r) => r.districtPcode === id)?.districtName ?? id,
              }))}
              epicentre={
                epiPoint && e.epicentre ? { x: epiPoint[0], y: epiPoint[1], lon: e.epicentre.lon, lat: e.epicentre.lat } : null
              }
              modes={modes}
              noneFill={MAP_NONE}
              alt={mapAlt}
              fitIds={[...affected]}
              overlays={overlays}
            />
          ) : (
            <p className="note">The map is not available right now. The table has the same figures.</p>
          )}
          <div className={styles.scale}>
            <span className={styles.scaleTitle}>
              {unrecorded
                ? 'Estimated need, in shares of the largest district (all items: families affected)'
                : closed
                  ? 'Share of need missing when it closed'
                  : 'Share of need still missing'}
            </span>
            <div className={styles.scaleSteps}>
              {(unrecorded
                ? NEED_LEGEND
                : [
                    [M75, 'over 75%'],
                    [M50, '50–75%'],
                    [M25, '25–50%'],
                    [M10, '10–25%'],
                    [COVERED, 'covered'],
                  ]
              ).map(([c, l]) => (
                <span key={l}>
                  <span className={styles.scaleSwatch} style={{ background: c }} />
                  {l}
                </span>
              ))}
            </div>
            <span className="note">
              {e.epicentre ? 'Dot: epicentre (USGS). ' : ''}
              {overlays.some((o) => o.id === 'floods') ? 'Cyan: flood and mudflow areas mapped by UNOSAT (CC BY-SA). ' : ''}
              {overlays.some((o) => o.id === 'villages') ? 'Rings: villages in the table below, sized by modelled people (WorldPop, COD-PS 2027, OpenStreetMap). ' : ''}
              Grey: not affected. District lines: OCHA COD-AB 2026.
            </span>
          </div>
        </div>
      </section>

      {!unrecorded && (
      <section className="section" id="organisations">
        <div className="section-head">
          <h2 className="h2">Who is working here</h2>
          <span className="caption">
            {fmt(e.orgCount)} {e.orgCount === 1 ? 'organisation' : 'organisations'} reporting · sorted by families reached
          </span>
        </div>
        {orgs === null ? (
          <p className="note">The list of organisations is not available right now.</p>
        ) : orgRows.length === 0 ? (
          <NoReports where="for this emergency" compact />
        ) : (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Organisations working here, scrolls sideways">
            <table className={styles.orgTable}>
              <thead>
                <tr className={`thead ${styles.orgGrid}`}>
                  <th scope="col">Organisation</th>
                  <th scope="col">Items</th>
                  <th scope="col">Districts</th>
                  <th scope="col" className="num">
                    Families reached
                  </th>
                  <th scope="col" className="num">
                    Promised
                  </th>
                  <th scope="col">Evidence</th>
                  <th scope="col">Last report</th>
                </tr>
              </thead>
              <tbody>
                {(showAllOrgs ? orgRows : orgRows.slice(0, ORGS_SHOWN)).map((o) => {
                  const given = o.delivered
                    .filter((c) => c.delivered > 0)
                    .map((c) => {
                      const it = lookup.get(c.itemCode);
                      return it ? itemPhrase(it, 2) : c.itemCode;
                    });
                  const districts = o.districts ?? [];
                  const level = o.typicalLevel ?? null;
                  return (
                    <tr key={o.id} className={`trow ${styles.orgGrid} ${styles.orgRow}`}>
                      <th scope="row">
                        <Link href={`/organisations/${o.slug}`} className={styles.orgName}>
                          {o.name}
                        </Link>
                        <span className={styles.orgType}>{ORG_TYPE_LABEL[o.type]}</span>
                      </th>
                      <td className={styles.text2}>{given.length ? capitalise(given.join(', ')) : '—'}</td>
                      <td className={styles.text2}>
                        {districts.length === 0 ? '—' : districts.length <= 2 ? districts.join(', ') : `${districts.length} districts`}
                      </td>
                      <td className={`num ${styles.reached}`}>{o.familiesReached === undefined ? '—' : fmt(o.familiesReached)}</td>
                      <td className={`num ${styles.text2}`}>{o.pledgedOpen ? fmt(o.pledgedOpen) : '—'}</td>
                      <td className={styles.evidence}>
                        {level ? (
                          <>
                            <Pips level={level} />
                            <span className={styles.text2}>{LEVEL_PLURAL[level]}</span>
                          </>
                        ) : (
                          <span className={styles.text2}>—</span>
                        )}
                      </td>
                      <td className={styles.graphite}>{o.lastEntryAt ? fmtAgo(o.lastEntryAt, now) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {orgs && orgRows.length > ORGS_SHOWN && !showAllOrgs && (
          <Link href={`/emergencies/${e.slug}?orgs=all#organisations`} scroll={false} className={styles.moreLink}>
            See all {orgRows.length} organisations
          </Link>
        )}
      </section>
      )}

      {e.satelliteDamage && e.satelliteDamage.length > 0 && <SatelliteDamageSection analyses={e.satelliteDamage} />}

      {e.floodExtents && e.floodExtents.length > 0 && <FloodAreasSection extents={e.floodExtents} />}

      {villages && villages.summary.villages > 0 && (
        <VillageEstimatesSection
          data={villages}
          showDistrict
          sortable={{ initial: villageTable, action: `/emergencies/${e.slug}`, query: pageQuery }}
          cutNote={
            villages.nextCursor
              ? `The table holds the ${fmt(villages.items.length)} places with the most people of ${fmt(villages.summary.villages)}. Each district's page lists all of its places.`
              : undefined
          }
        />
      )}

      {!unrecorded && (
      <section className="section" id="ledger">
        <div className="section-head">
          <h2 className="h2">Latest entries in the ledger</h2>
          <Link href="/data" className={styles.small}>
            Every entry is public and downloadable
          </Link>
        </div>
        <ol className={`ruled ${styles.feed}`}>
          {feed.length === 0 && (
            <li className={styles.feedEmpty}>
              No deliveries or promises reported yet. Each one appears here, with its evidence level, as soon as an organisation records it.
            </li>
          )}
          {feed.map((f) => (
            <li key={f.key} className={styles.feedRow}>
              <span className={`mono ${styles.feedTime}`}>{f.dayOnly ? fmtDayMonth(f.at) : fmtDayTime(f.at)}</span>
              <ItemIcon kind={f.icon} size={22} />
              <span className={styles.feedText}>
                <strong>{f.org}</strong> {f.verb} <strong>{f.what}</strong>
                {f.where ? <> in {f.where}</> : null}
              </span>
              <span className={tagClass(f.tag.tone)}>{f.tag.label}</span>
            </li>
          ))}
        </ol>
      </section>
      )}

      <footer className="page-footer">
        {e.sources.map((s) => (
          <span key={s.label}>
            {safeHttp(s.url) ? (
              <a href={safeHttp(s.url)} rel="noopener noreferrer" target="_blank" className={styles.footerLink}>
                {s.label}
              </a>
            ) : (
              s.label
            )}
          </span>
        ))}
        <span>Need rules: Rana item catalogue (Sphere-based).</span>
        <span>
          Context for these districts, kept apart from the {unrecorded ? 'need figures' : 'gap'}:{' '}
          <Link href="/displacement" className={styles.footerLink}>
            displacement
          </Link>{' '}
          and{' '}
          <Link href="/risk" className={styles.footerLink}>
            hazard and risk
          </Link>
          .
        </span>
      </footer>
    </main>
  );
}

const LEVEL_PLURAL: Record<number, string> = {
  1: 'Self-reported',
  2: 'Photo + GPS',
  3: 'Signed lists',
  4: 'Third-party check',
};

function capitaliseFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function safeHttp(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
