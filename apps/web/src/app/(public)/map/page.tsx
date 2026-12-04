// W25 · Gap map (design/canvas/W25-GapMap.dc.html). All state lives in the URL:
// ?emergency=&item=&by=share|families&district=AF1514
// 22 Nov 2026: ?view=country shows the whole-country map (all 457 districts) with the gap of the
// active emergencies, people in need, risk and displacement: ?measure=&district=&province=.
import type { Metadata } from 'next';
import Link from 'next/link';
import { CoverageBar } from '@/components/CoverageBar';
import { ItemIcon } from '@/components/ItemIcon';
import { AutoSubmitSelect } from '@/components/filters/AutoSubmitSelect';
import { CountryMapSection } from '@/components/maps/CountryMapSection';
import { EmergencyMap } from '@/components/maps/EmergencyMap';
import { Unavailable } from '@/components/states/Unavailable';
import { getMeta, publicGet, publicGetOptional } from '@/lib/api/server';
import type { Cell, ContextDistricts, EmergencyDetail, EmergencySummary, GridResponse, GridRow, Item } from '@/lib/api/types';
import { gapValues } from '@/lib/choropleth';
import { MAP_NONE, mapLabelIds } from '@/lib/emergency';
import { fmt, fmtDateTime } from '@/lib/format';
import { NEED_LEGEND, SCALE_COLOURS, barLabel, cellFor, isUnrecorded, missingShare, needFill, needStep, overallShares, scaleStep, unitPlural } from '@/lib/gap';
import { projectFeatures, type GeoCollection } from '@/lib/geo';
import { safeLoad } from '@/lib/load';
import styles from './map.module.css';
import { COVERED, M10, M25, M50, M75 } from '@/lib/palette';
import { firstValues } from '@/lib/search-params';

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Map',
  description: 'Map of every district an emergency affected, item by item: the estimated need and what organisations recorded against it, with the same data as a list.',
  alternates: { canonical: '/map' },
};

type Search = { emergency?: string; item?: string; by?: string; district?: string; view?: string };
/** Every parameter, for the whole-country view (measure, province, table and list state). */
type AllParams = Search & Record<string, string | string[] | undefined>;

const STEP_COLOURS = [M75, M50, M25, M10, COVERED] as const;

export default async function GapMapPage({ searchParams }: { searchParams: Promise<AllParams> }) {
  const sp = firstValues(await searchParams);
  if (sp.view === 'country') return <CountryView sp={sp} />;
  const loaded = await safeLoad(async () => {
    const [meta, list] = await Promise.all([getMeta(), publicGet<{ items: EmergencySummary[] }>('/emergencies')]);
    const open = list.items.filter((e) => e.status !== 'closed');
    const choices = open.length ? open : list.items;
    const chosen =
      choices.find((e) => e.slug === sp.emergency) ?? [...choices].sort((a, b) => b.figures.families - a.figures.families)[0] ?? null;
    if (!chosen) return { meta, choices, chosen: null, grid: null, geo: null, detail: null };
    const s = encodeURIComponent(chosen.slug);
    const [grid, geo, detail] = await Promise.all([
      publicGet<GridResponse>(`/emergencies/${s}/grid`),
      publicGetOptional<GeoCollection>(`/geo/districts.geojson?emergency=${s}`),
      publicGetOptional<EmergencyDetail>(`/emergencies/${s}`),
    ]);
    return { meta, choices, chosen, grid, geo, detail };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { choices, chosen, grid, geo, detail } = loaded.data;

  if (!chosen || !grid) {
    return (
      <main id="main" className="page">
        <h1 className="h2">Map</h1>
        <p className="caption">There is no emergency in the ledger yet.</p>
      </main>
    );
  }

  const items = grid.items;
  const item = items.find((i) => i.code === sp.item) ?? null;
  // Nothing recorded for this emergency: the map shows the estimated need only (accuracy pass, 22 Nov 2026).
  const unrecorded = isUnrecorded(chosen.totals);
  const by = sp.by === 'families' ? 'families' : 'share';
  const selected = grid.rows.find((r) => r.districtPcode === sp.district) ?? null;

  // Value per district for the chosen item (or all items) and colouring.
  const value = (r: GridRow): { share: number; families: number } | null => {
    if (item) {
      const c = cellFor(r.cells, item.code);
      if (!c || c.need <= 0) return null;
      return { share: missingShare(c), families: Math.round(c.missing / Math.max(1, item.needFactor)) };
    }
    const o = overallShares(r.cells);
    if (!o) return null;
    const perItem = r.cells
      .filter((c) => c.need > 0)
      .map((c) => c.missing / Math.max(1, items.find((i) => i.code === c.itemCode)?.needFactor ?? 1));
    const families = perItem.length ? Math.round(perItem.reduce((a, b) => a + b, 0) / perItem.length) : 0;
    return { share: o.missing, families };
  };
  const values = new Map(grid.rows.map((r) => [r.districtPcode, value(r)]));
  const maxFamilies = Math.max(1, ...[...values.values()].map((v) => v?.families ?? 0));
  const familyStep = (n: number) => {
    const f = n / maxFamilies;
    if (n === 0) return SCALE_COLOURS.covered.bg;
    if (f > 0.75) return STEP_COLOURS[0];
    if (f > 0.5) return STEP_COLOURS[1];
    if (f > 0.25) return STEP_COLOURS[2];
    return STEP_COLOURS[3];
  };
  // The need view: all items by families affected, an item by its need, against the largest district.
  const needOf = (r: GridRow): number => (item ? (cellFor(r.cells, item.code)?.need ?? 0) : r.families);
  const maxNeed = Math.max(0, ...grid.rows.map(needOf));
  const fills: Record<string, string> = {};
  const shares: Record<string, number> = {};
  const notes: Record<string, string> = {};
  for (const [pcode, v] of values) {
    if (!v) continue;
    if (unrecorded) {
      const r = grid.rows.find((x) => x.districtPcode === pcode)!;
      const n = needOf(r);
      if (n <= 0) continue;
      fills[pcode] = needFill(needStep(n, maxNeed));
      shares[pcode] = Math.round((100 * n) / Math.max(1, maxNeed));
      notes[pcode] = item ? `${fmt(n)} ${item.icon === 'cash' ? 'families' : unitPlural(item.unit, n)} needed` : `${fmt(n)} families affected`;
      continue;
    }
    fills[pcode] = by === 'share' ? SCALE_COLOURS[scaleStep(v.share)].bg : familyStep(v.families);
    shares[pcode] = Math.round(v.share * 100);
  }
  const ranked = grid.rows
    .filter((r) => values.get(r.districtPcode))
    .sort((a, b) =>
      unrecorded
        ? needOf(b) - needOf(a)
        : by === 'share'
          ? (values.get(b.districtPcode)?.share ?? 0) - (values.get(a.districtPcode)?.share ?? 0)
          : (values.get(b.districtPcode)?.families ?? 0) - (values.get(a.districtPcode)?.families ?? 0),
    );
  const half = Math.ceil(ranked.length / 2);
  const columns = [ranked.slice(0, half), ranked.slice(half)];

  const affected = grid.rows.map((r) => r.districtPcode);
  const projection = geo
    ? projectFeatures(geo, 900, { fitTo: geo.features.filter((f) => affected.includes(String(f.properties?.pcode ?? ''))) })
    : null;
  const epi = projection && chosen.epicentre ? projection.project(chosen.epicentre.lon, chosen.epicentre.lat) : null;

  const href = (patch: Partial<Search>) => {
    const q = new URLSearchParams();
    const merged: Search = { emergency: chosen.slug, item: item?.code, by: by === 'share' ? undefined : by, district: selected?.districtPcode, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
    return `/map?${q.toString()}`;
  };
  const what = item ? item.name.toLowerCase() : 'all items';
  const darkest = ranked.slice(0, 3).map((r) => r.districtName);
  // A closed emergency's figures are as of closing: past tense, never "still".
  const wasClosed = chosen.status === 'closed';
  const alt = `Map of the districts affected by the ${chosen.title}, coloured by ${
    unrecorded
      ? item
        ? 'the estimated need'
        : 'the families affected'
      : by === 'share'
        ? wasClosed
          ? 'share of need missing when it closed'
          : 'share of need still missing'
        : wasClosed
          ? 'families without, when it closed,'
          : 'families still without'
  }${unrecorded && !item ? '' : ` for ${what}`}.${selected ? ` ${selected.districtName} is selected.` : ''}${darkest.length ? ` Darkest: ${darkest.join(', ')}.` : ''} The list below has the same data.`;

  const legendTitle = unrecorded
    ? `${item ? `Estimated need, ${what}` : 'Families affected'}, in shares of the largest district`
    : by === 'share'
      ? `Share of need ${wasClosed ? 'missing when it closed' : 'still missing'}, ${item ? what : 'all items (average of item shares)'}`
      : `Families ${wasClosed ? 'without, when it closed' : 'still without'}, ${item ? what : 'all items (average of items)'}`;
  const legend = unrecorded
    ? NEED_LEGEND
    : by === 'share'
      ? [
          [STEP_COLOURS[0], 'over 75%'],
          [STEP_COLOURS[1], '50–75%'],
          [STEP_COLOURS[2], '25–50%'],
          [STEP_COLOURS[3], '10–25%'],
          [STEP_COLOURS[4], 'covered'],
        ]
      : [
          [STEP_COLOURS[0], `over ${fmt(Math.round(maxFamilies * 0.75))}`],
          [STEP_COLOURS[1], `${fmt(Math.round(maxFamilies * 0.5))}–${fmt(Math.round(maxFamilies * 0.75))}`],
          [STEP_COLOURS[2], `${fmt(Math.round(maxFamilies * 0.25))}–${fmt(Math.round(maxFamilies * 0.5))}`],
          [STEP_COLOURS[3], `under ${fmt(Math.round(maxFamilies * 0.25))}`],
          [STEP_COLOURS[4], 'none'],
        ];

  return (
    <>
      <div className={styles.bar}>
        <form action="/map" method="get" className={styles.barInner}>
          <h1 className={styles.h1}>{unrecorded ? 'Need map' : 'Gap map'}</h1>
          <ViewSwitch view="emergency" />
          <AutoSubmitSelect
            name="emergency"
            label="Emergency"
            value={chosen.slug}
            className={styles.picker}
            options={choices.map((e) => ({ value: e.slug, label: e.title }))}
          />
          <noscript>
            <button type="submit" className="btn btn-sm">
              Show
            </button>
          </noscript>
          <span className={styles.divider} aria-hidden="true" />
          <span role="group" aria-label="Item" className="pill-group">
            <Link href={href({ item: undefined })} className="pill pill-32" aria-current={!item ? 'true' : undefined}>
              All items
            </Link>
            {items.map((i) => (
              <Link key={i.code} href={href({ item: i.code })} className="pill pill-32" aria-current={item?.code === i.code ? 'true' : undefined}>
                {i.shortName}
              </Link>
            ))}
          </span>
          {!unrecorded && (
            <span role="group" aria-label="Colour by" className={styles.segmented}>
              <Link href={href({ by: undefined })} aria-current={by === 'share' ? 'true' : undefined}>
                Share missing
              </Link>
              <Link href={href({ by: 'families' })} aria-current={by === 'families' ? 'true' : undefined}>
                Families without
              </Link>
            </span>
          )}
        </form>
      </div>

      <main id="main" className={styles.layout}>
        <section aria-label="Map" className={styles.mapCol}>
          {projection ? (
            <EmergencyMap
              key={`${chosen.slug}-${item?.code ?? 'all'}-${by}`}
              slug={chosen.slug}
              width={projection.width}
              height={projection.height}
              shapes={projection.shapes.map((s) => ({ id: s.id, d: s.d, centroid: s.centroid, name: s.name }))}
              labels={mapLabelIds(grid.rows).map((id) => ({ id, text: grid.rows.find((r) => r.districtPcode === id)?.districtName ?? id }))}
              epicentre={epi && chosen.epicentre ? { x: epi[0], y: epi[1], lon: chosen.epicentre.lon, lat: chosen.epicentre.lat } : null}
              modes={[{ id: item?.code ?? 'all', label: item?.shortName ?? 'All items', fills, shares, ...(unrecorded ? { notes } : {}) }]}
              noneFill={MAP_NONE}
              alt={alt}
              fitIds={affected}
              selectedId={selected?.districtPcode}
              linkTemplate={href({ district: '{pcode}' }).replace('%7Bpcode%7D', '{pcode}')}
              className={styles.mapFrame}
            />
          ) : (
            <p className="note">The map is not available right now. The list below has the same data.</p>
          )}
          <div className={styles.legendRow}>
            <div className={styles.legend}>
              <span className={styles.legendTitle}>{legendTitle}</span>
              <div className={styles.steps}>
                {legend.map(([c, l]) => (
                  <span key={l}>
                    <span style={{ background: c }} />
                    {l}
                  </span>
                ))}
              </div>
            </div>
            <span className="note" style={{ maxWidth: 420 }}>
              {chosen.epicentre ? 'Dot: epicentre (USGS). ' : ''}Grey: not affected. District lines: OCHA COD-AB 2026. Updated{' '}
              {fmtDateTime(detail?.updatedAt ?? chosen.updatedAt)}.{' '}
              <a href={`/v1/geo/districts.geojson?emergency=${encodeURIComponent(chosen.slug)}`} download>
                Download as GeoJSON
              </a>
            </span>
          </div>

          <section aria-labelledby="list-h" className={styles.list}>
            <div className={styles.listHead}>
              <h2 id="list-h" className={styles.listTitle}>
                The same data as a list
              </h2>
              <span className="note">
                District · families affected
                {unrecorded ? (item ? ` · ${item.shortName.toLowerCase()} needed` : '') : by === 'share' ? ' · missing overall' : ' · families without'}
              </span>
            </div>
            <div className={styles.listCols}>
              {columns.map((col, ci) => (
                <ul key={ci} className={styles.listCol}>
                  {col.map((r) => {
                    const v = values.get(r.districtPcode);
                    return (
                      <li key={r.districtPcode}>
                        <Link
                          href={href({ district: r.districtPcode })}
                          scroll={false}
                          className={styles.listRow}
                          aria-current={selected?.districtPcode === r.districtPcode ? 'true' : undefined}
                        >
                          <span className={styles.swatch} style={{ background: fills[r.districtPcode] ?? MAP_NONE }} aria-hidden="true" />
                          <span className={styles.listName}>
                            <span>{r.districtName}</span>
                            <span className={styles.listProv}>{r.provinceName}</span>
                          </span>
                          <span className="num">{fmt(r.families)}</span>
                          <span className={`num ${unrecorded ? styles.listNeed : styles.listValue}`}>
                            {unrecorded
                              ? item
                                ? fmt(needOf(r))
                                : ''
                              : by === 'share'
                                ? `${Math.round((v?.share ?? 0) * 100)}%`
                                : fmt(v?.families ?? 0)}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ))}
            </div>
            <Link href={`/emergencies/${chosen.slug}#grid`} className={styles.allLink}>
              All {grid.rows.length} districts with every item
            </Link>
          </section>
        </section>

        {selected && (
          <SelectedDistrict
            slug={chosen.slug}
            row={selected}
            items={items}
            closeHref={href({ district: undefined })}
            unrecorded={unrecorded}
            closed={chosen.status === 'closed'}
          />
        )}
      </main>
    </>
  );
}

/** One emergency (the W25 map) or the whole country. */
function ViewSwitch({ view }: { view: 'emergency' | 'country' }) {
  return (
    <span role="group" aria-label="Map view" className={`${styles.segmented} ${styles.viewSwitch}`}>
      <Link href="/map" aria-current={view === 'emergency' ? 'true' : undefined}>
        One emergency
      </Link>
      <Link href="/map?view=country" aria-current={view === 'country' ? 'true' : undefined}>
        Whole country
      </Link>
    </span>
  );
}

/** The whole-country view: every district, with the gap of the active emergencies and the context measures. */
async function CountryView({ sp }: { sp: AllParams }) {
  const loaded = await safeLoad(async () => {
    const [list, context] = await Promise.all([
      publicGet<{ items: EmergencySummary[] }>('/emergencies'),
      publicGetOptional<ContextDistricts>('/context/districts'),
    ]);
    // The gap layer only for active emergencies with entries: with none recorded it would show need as a gap.
    const active = list.items.filter((e) => e.status !== 'closed' && !isUnrecorded(e.totals));
    const grids = await Promise.all(
      active.map(async (e) => ({ slug: e.slug, title: e.title, rows: (await publicGet<GridResponse>(`/emergencies/${encodeURIComponent(e.slug)}/grid`)).rows })),
    );
    return { context, grids };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { context, grids } = loaded.data;
  const gap = gapValues(grids);
  return (
    <>
      <div className={styles.bar}>
        <div className={styles.barInner}>
          <h1 className={styles.h1}>{grids.length ? 'Gap map' : 'Map'}</h1>
          <ViewSwitch view="country" />
        </div>
      </div>
      <main id="main" className={styles.countryMain}>
        <p className={styles.countryLead}>
          All {context ? fmt(context.items.length) : ''} districts of Afghanistan.{' '}
          {grids.length
            ? `The gap covers the districts of the ${grids.length === 1 ? 'active emergency' : `${grids.length} active emergencies`} (${grids
                .map((g) => g.title)
                .join(', ')}); people in need, risk and displacement are other organisations’ figures, never added to the gap.`
            : 'No active emergency has deliveries or promises recorded, so the map opens on people in need; risk and displacement are other organisations’ figures.'}
        </p>
        <section id="country-map" aria-label="Map of every district">
          <CountryMapSection
            context={context}
            set="country"
            defaultMeasure={grids.length ? 'gap' : 'need'}
            searchParams={sp}
            action="/map"
            keep={{ view: 'country' }}
            gap={grids.length ? gap : undefined}
          />
        </section>
      </main>
    </>
  );
}

function SelectedDistrict({
  slug,
  row,
  items,
  closeHref,
  unrecorded,
  closed,
}: {
  slug: string;
  row: GridRow;
  items: Item[];
  closeHref: string;
  unrecorded: boolean;
  closed: boolean;
}) {
  const o = overallShares(row.cells);
  const withNeed = items
    .map((item) => ({ item, cell: cellFor(row.cells, item.code) }))
    .filter((x): x is { item: Item; cell: Cell } => !!x.cell && x.cell.need > 0)
    .sort((a, b) => missingShare(b.cell) - missingShare(a.cell));
  const noNeed = items.filter((i) => !withNeed.some((w) => w.item.code === i.code));
  const allDestroyed = row.families > 0 && row.homesDestroyed >= row.families;
  return (
    <aside aria-labelledby="sel-h" className={styles.aside}>
      <div className={styles.asideHead}>
        <div className={styles.asideTitle}>
          <span className="eyebrow">SELECTED DISTRICT · {row.districtPcode}</span>
          <h2 id="sel-h" className={styles.asideH2}>
            {row.districtName}, {row.provinceName}
          </h2>
        </div>
        <Link href={closeHref} scroll={false} aria-label="Close the district panel" className={`btn ${styles.close}`}>
          ×
        </Link>
      </div>
      <div className={styles.asideStats}>
        {!unrecorded && (
          <span>
            <span className={styles.statOrange}>{o ? `${Math.round(o.missing * 100)}%` : '—'}</span>
            <span className={styles.statLabel}>missing overall</span>
          </span>
        )}
        <span>
          <span className={styles.stat}>{fmt(row.families)}</span>
          <span className={styles.statLabel}>{allDestroyed ? 'families, all homes destroyed' : 'families affected'}</span>
        </span>
        {unrecorded ? (
          <span>
            <span className={styles.stat}>{fmt(row.homesDestroyed)}</span>
            <span className={styles.statLabel}>homes destroyed</span>
          </span>
        ) : (
          <span>
            <span className={styles.stat}>{fmt(row.orgCount)}</span>
            <span className={styles.statLabel}>{row.orgCount === 1 ? 'organisation' : 'organisations'}</span>
          </span>
        )}
      </div>
      {unrecorded ? (
        <p className="caption">Estimated need. Rana has no deliveries or promises recorded for this emergency.</p>
      ) : (
      <div className="legend" style={{ fontSize: 12 }} aria-hidden="true">
        <span>
          <span className="sw sw-12 sw-d" />
          Delivered
        </span>
        <span>
          <span className="sw sw-12 sw-p" />
          Promised
        </span>
        <span>
          <span className="sw sw-12 sw-m" />
          Missing
        </span>
      </div>
      )}
      <div>
        {withNeed.map(({ item, cell }) => (
          <div key={item.code} className={styles.itemRow}>
            <div className={styles.itemLine}>
              <ItemIcon kind={item.icon} size={18} />
              <span className={styles.itemName}>{item.name}</span>
              {unrecorded ? (
                <>
                  <span className={styles.itemNeed}>{fmt(cell.need)}</span>
                  <span className={styles.itemOf}>{item.icon === 'cash' ? 'families' : unitPlural(item.unit, cell.need)} needed</span>
                </>
              ) : (
                <>
                  <span className={styles.itemMissing}>{fmt(cell.missing)}</span>
                  <span className={styles.itemOf}>
                    of {fmt(cell.need)} {item.icon === 'cash' ? 'families' : unitPlural(item.unit, cell.need)}
                  </span>
                </>
              )}
            </div>
            {!unrecorded && <CoverageBar cell={cell} height={8} label={barLabel(item.name, cell)} />}
          </div>
        ))}
      </div>
      {noNeed.map((i) => (
        <p key={i.code} className="caption">
          {i.name}: {i.needRule === 'per_damaged_home' ? 'no damaged homes recorded here' : 'no need recorded here'}.
        </p>
      ))}
      <div className={styles.asideActions}>
        <Link href={`/emergencies/${slug}/districts/${row.districtPcode}`} className="btn btn-primary">
          Open district page
        </Link>
        {!closed && (
          <Link href={`/workspace/pledges?emergency=${encodeURIComponent(slug)}&district=${row.districtPcode}`} className="btn" prefetch={false}>
            {unrecorded ? 'Pledge items' : 'Pledge to fill a gap'}
          </Link>
        )}
      </div>
    </aside>
  );
}
