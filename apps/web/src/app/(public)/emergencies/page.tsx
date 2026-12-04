// W26 · Emergencies (design/canvas/W26-Emergencies.dc.html)
import type { Metadata } from 'next';
import Link from 'next/link';
import { CoverageBar } from '@/components/CoverageBar';
import { NoReports } from '@/components/states/NoReports';
import { AutoSubmitSelect } from '@/components/filters/AutoSubmitSelect';
import { Unavailable } from '@/components/states/Unavailable';
import { getMeta, publicGet, referenceNow } from '@/lib/api/server';
import type { EmergencySummary, Item } from '@/lib/api/types';
import { responseEnd } from '@/lib/emergency';
import { dayNumber, fmt, fmtDate } from '@/lib/format';
import { barLabel, emergencyLead, isUnrecorded, missingShare } from '@/lib/gap';
import { HAZARD_LABEL, itemMap } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import styles from './emergencies.module.css';
import { firstValues } from '@/lib/search-params';

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Emergencies',
  description: 'Active and closed emergencies in Afghanistan: damage figures, the estimated need and what organisations recorded against it.',
  alternates: { canonical: '/emergencies' },
};

type Search = { status?: string; hazard?: string; year?: string; province?: string };

const HAZARD_PLURAL: Partial<Record<EmergencySummary['hazard'], string>> = {
  earthquake: 'earthquakes',
  flood: 'floods',
  avalanche: 'avalanches',
  landslide: 'landslides',
  extreme_cold: 'cold spells',
  storm: 'storms',
  drought: 'droughts',
};

export default async function EmergenciesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const loaded = await safeLoad(async () => {
    const [meta, items, list] = await Promise.all([
      getMeta(),
      publicGet<{ items: Item[] }>('/items'),
      publicGet<{ items: EmergencySummary[] }>('/emergencies'),
    ]);
    return { meta, items: items.items, list: list.items };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { meta, items, list } = loaded.data;
  const now = referenceNow(meta);
  const lookup = itemMap(items);
  const tentCodes = new Set(items.filter((i) => i.icon === 'tent').map((i) => i.code));
  const tentMissing = (e: EmergencySummary) =>
    e.totals.filter((c) => tentCodes.has(c.itemCode)).reduce((a, c) => a + c.missing, 0);

  const isOpen = (e: EmergencySummary) => e.status !== 'closed';
  // Nothing recorded: need only, never a gap (accuracy pass, 22 Nov 2026).
  const recorded = (e: EmergencySummary) => !isUnrecorded(e.totals);
  const status = sp.status === 'active' || sp.status === 'closed' ? sp.status : 'all';
  const hazard = sp.hazard && sp.hazard in HAZARD_LABEL ? sp.hazard : '';
  const year = sp.year && /^\d{4}$/.test(sp.year) ? sp.year : '';
  const province = sp.province ?? '';

  const byFilters = list.filter(
    (e) =>
      (!hazard || e.hazard === hazard) &&
      (!year || e.startedOn.startsWith(year)) &&
      (!province || e.provinces.includes(province)),
  );
  const allActive = list.filter(isOpen);
  // Families still without shelter only where entries exist; otherwise the list goes by homes destroyed.
  const allRecorded = allActive.length > 0 && allActive.every(recorded);
  const active = byFilters
    .filter(isOpen)
    .sort((a, b) => (allRecorded ? tentMissing(b) - tentMissing(a) : b.figures.homesDestroyed - a.figures.homesDestroyed));
  const closed = byFilters.filter((e) => !isOpen(e)).sort((a, b) => (a.startedOn < b.startedOn ? 1 : -1));
  const families = allActive.filter(recorded).reduce((a, e) => a + tentMissing(e), 0);
  const showActive = status !== 'closed';
  const showClosed = status !== 'active';
  const nothing = (showActive ? active.length : 0) + (showClosed ? closed.length : 0) === 0;

  const years = [...new Set(list.map((e) => e.startedOn.slice(0, 4)))].sort().reverse();
  const provinces = [...new Set(list.flatMap((e) => e.provinces))].sort();
  const hazards = [...new Set(list.map((e) => e.hazard))];
  const pillHref = (s: string) => {
    const q = new URLSearchParams();
    if (s !== 'all') q.set('status', s);
    if (hazard) q.set('hazard', hazard);
    if (year) q.set('year', year);
    if (province) q.set('province', province);
    const qs = q.toString();
    return qs ? `/emergencies?${qs}` : '/emergencies';
  };
  const counts = { all: byFilters.length, active: byFilters.filter(isOpen).length, closed: byFilters.filter((e) => !isOpen(e)).length };
  const emptyTitle = `No ${status === 'all' ? '' : `${status} `}${hazard ? HAZARD_PLURAL[hazard as EmergencySummary['hazard']] ?? 'emergencies' : 'emergencies'}${
    year ? ` in ${year}` : ''
  }${province ? ` in ${province}` : ''}`;

  return (
    <>
      <main id="main" className={`page ${styles.page}`}>
        <div className={styles.intro}>
          <span className="eyebrow">EMERGENCIES · {fmtDate(now).toUpperCase()}</span>
          <h1 className={styles.h1}>
            {allActive.length === 0 ? (
              'No active responses right now'
            ) : (
              <>
                {allActive.length} active {allActive.length === 1 ? 'response' : 'responses'}
                {!allActive.some(recorded) ? ', no deliveries or promises recorded yet' : families > 0 ? (
                  <>
                    , <span className={styles.orange}>{fmt(families)} families</span> still without shelter or a promise of it
                  </>
                ) : null}
              </>
            )}
          </h1>
          <p className={styles.lead}>
            A cluster coordinator opens an emergency when a disaster needs a joint response and closes it when the response ends
            or is handed over. Closed emergencies stay here with their final figures.
            {list.some((e) => !isOpen(e) && !recorded(e))
              ? ' Past disasters taken from public records (OCHA incident records, GLIDE, USGS) show their damage and the estimated need; Rana has no deliveries or promises recorded for them.'
              : ''}
          </p>
        </div>

        <form role="search" aria-label="Filter emergencies" action="/emergencies" method="get" className={styles.filters}>
          <span className={styles.filterLabel} id="status-label">
            Status
          </span>
          <span className="pill-group" role="group" aria-labelledby="status-label">
            {(['all', 'active', 'closed'] as const).map((s) => (
              <Link key={s} href={pillHref(s)} className="pill pill-32" aria-current={status === s ? 'true' : undefined}>
                {s === 'all' ? 'All' : s === 'active' ? 'Active' : 'Closed'} · {counts[s]}
              </Link>
            ))}
          </span>
          {status !== 'all' && <input type="hidden" name="status" value={status} />}
          <span className={styles.divider} aria-hidden="true" />
          <AutoSubmitSelect
            name="hazard"
            label="Hazard"
            value={hazard}
            className={styles.select160}
            options={[{ value: '', label: 'Hazard: all' }, ...hazards.map((h) => ({ value: h, label: HAZARD_LABEL[h] }))]}
          />
          <AutoSubmitSelect
            name="year"
            label="Year"
            value={year}
            className={styles.select130}
            options={[{ value: '', label: 'Year: all' }, ...years.map((y) => ({ value: y, label: y }))]}
          />
          <AutoSubmitSelect
            name="province"
            label="Province"
            value={province}
            className={styles.select170}
            options={[{ value: '', label: 'Province: all' }, ...provinces.map((p) => ({ value: p, label: p }))]}
          />
          <noscript>
            <button type="submit" className="btn btn-sm">
              Apply
            </button>
          </noscript>
          <a href="/v1/exports/emergencies.csv" className={styles.download} download>
            Download list (CSV)
          </a>
        </form>

        {showActive && active.length > 0 && (
          <section aria-labelledby="act-h" className={styles.block}>
            <div className={styles.blockHead}>
              <h2 id="act-h" className="h2-20">
                Active
              </h2>
              <span className="caption">{allRecorded ? 'sorted by families still without shelter' : 'sorted by homes destroyed'}</span>
            </div>
            {active.every((e) => !recorded(e)) && <NoReports where="for these emergencies" compact />}
            {active.map((e) => {
              const day = e.day ?? dayNumber(e.startedOn, now);
              const ranked = e.totals
                .filter((c) => c.need > 0 && lookup.get(c.itemCode)?.inGrid)
                .map((c) => ({ cell: c, item: lookup.get(c.itemCode) as Item }))
                .sort((a, b) => missingShare(b.cell) - missingShare(a.cell));
              const unrecorded = !recorded(e);
              const lead = emergencyLead({ day: 0, items: ranked, furthestBehind: [] });
              const largest = lead.rest.split('. ')[0];
              const many = e.provinces.length > 3;
              return (
                <article key={e.slug} className={styles.article}>
                  <div className={styles.left}>
                    <span className={styles.tags}>
                      <span className={`${styles.tag} ${styles.tagActive}`}>
                        {e.status === 'recovery' ? 'Recovery' : 'Active'} · day {day}
                      </span>
                      <span className={`${styles.tag} ${styles.tagGrey}`}>
                        {HAZARD_LABEL[e.hazard]}
                        {e.magnitude ? ` M${e.magnitude.toFixed(1)}` : ''}
                      </span>
                    </span>
                    <h3 className={styles.h3}>
                      <Link href={`/emergencies/${e.slug}`} className={styles.inkLink}>
                        {e.title}
                      </Link>
                    </h3>
                    <span className="caption">
                      {many
                        ? `Since ${fmtDate(e.startedOn)} · ${e.provinces.length} provinces`
                        : `${fmtDate(e.startedOn)} · ${e.provinces.join(', ')}`}
                      {e.glide ? ` · ${e.glide}` : ''}
                    </span>
                    <div className={styles.stats}>
                      {[
                        [e.figures.families, 'families affected'],
                        [e.figures.homesDestroyed, 'homes destroyed'],
                        [e.figures.killed, 'people killed'],
                        many ? [e.provinces.length, 'provinces'] : [e.districtCount, 'districts'],
                        ...(unrecorded ? [] : [[e.orgCount, 'organisations reporting']]),
                      ].map(([v, l]) => (
                        <span key={l as string}>
                          <span className={styles.statValue}>{fmt(v as number)}</span>
                          <span className={styles.statLabel}>{l}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className={styles.right}>
                    <p className={styles.summary}>
                      {unrecorded ? (
                        'No deliveries or promises recorded yet. Estimated need:'
                      ) : lead.strong ? (
                        <>
                          <strong className={styles.strong}>{fmt(tentMissing(e))} families</strong> whose homes were destroyed
                          have neither a tent nor a promise of one.{' '}
                        </>
                      ) : null}
                      {!unrecorded && largest ? `${largest.replace(/\.$/, '')}.` : ''}
                    </p>
                    {ranked.slice(0, 3).map(({ cell, item }) =>
                      unrecorded ? (
                        <div key={item.code} className={styles.barRow}>
                          <span>{item.name}</span>
                          <span aria-hidden="true" />
                          <span className={styles.barNeed}>{fmt(cell.need)} needed</span>
                        </div>
                      ) : (
                        <div key={item.code} className={styles.barRow}>
                          <span>{item.name}</span>
                          <CoverageBar cell={cell} height={8} label={barLabel(item.name, cell)} />
                          <span className={styles.barGap}>{fmt(cell.missing)} missing</span>
                        </div>
                      ),
                    )}
                    <Link href={`/emergencies/${e.slug}`} className={styles.open}>
                      Open emergency page
                    </Link>
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {showClosed && closed.length > 0 && (
          <section aria-labelledby="cl-h" className={styles.block}>
            <div className={styles.blockHead}>
              <h2 id="cl-h" className="h2-20">
                Closed and past disasters
              </h2>
              <span className="caption">final figures; damage from OCHA incident reports</span>
            </div>
            <div className="table-scroll" style={{ borderTop: 0 }} tabIndex={0} role="region" aria-label="Closed and past disasters, scrolls sideways">
              <table className={styles.closedTable}>
                <thead>
                  <tr className={`${styles.closedGrid} ${styles.closedHead}`}>
                    <th scope="col">Disaster</th>
                    <th scope="col">Hazard</th>
                    <th scope="col">Dates</th>
                    <th scope="col" className="num">Families</th>
                    <th scope="col" className="num">Homes destroyed</th>
                    <th scope="col" className="num">Killed</th>
                    <th scope="col">What happened in the ledger</th>
                  </tr>
                </thead>
                <tbody>
                  {closed.map((e) => {
                    const covered = e.totals.filter((c) => c.need > 0 && missingShare(c) <= 0.1).length;
                    const withNeed = e.totals.filter((c) => c.need > 0).length;
                    const story =
                      !recorded(e)
                        ? `Damage figures and estimated need only; no deliveries or promises recorded here.${
                            e.figures.homesDamaged ? ` ${fmt(e.figures.homesDamaged)} more homes damaged.` : ''
                          }`
                        : `${fmt(e.orgCount)} ${e.orgCount === 1 ? 'organisation' : 'organisations'} reported. ${
                            covered === withNeed ? `All ${withNeed} items covered.` : `${covered} of ${withNeed} items covered.`
                          }`;
                    return (
                      <tr key={e.slug} className={`${styles.closedGrid} ${styles.closedRow}`}>
                        <th scope="row" className={styles.closedName}>
                          <Link href={`/emergencies/${e.slug}`} className={styles.inkLink}>
                            {e.title}
                          </Link>
                          <span className={styles.closedSub}>
                            {e.districtCount} {e.districtCount === 1 ? 'district' : 'districts'} of {e.provinces.join(', ')}
                          </span>
                        </th>
                        <td>
                          {HAZARD_LABEL[e.hazard]}
                          {e.magnitude ? ` M${e.magnitude.toFixed(1)}` : ''}
                        </td>
                        <td>
                          {fmtDate(e.startedOn)}
                          {responseEnd(e) ? ` to ${fmtDate(responseEnd(e)!)}` : ''}
                        </td>
                        <td className="num">{fmt(e.figures.families)}</td>
                        <td className="num">{fmt(e.figures.homesDestroyed)}</td>
                        <td className="num">{fmt(e.figures.killed)}</td>
                        <td className={styles.story}>{story}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className={styles.note}>
              Disasters before the ledger opened are listed for context. Figures are OCHA incident counts for the listed places
              and can differ from other totals.
            </p>
          </section>
        )}

        {nothing && (
          <section aria-labelledby="empty-h" className={styles.empty}>
            <h2 id="empty-h" className={styles.emptyTitle}>
              {emptyTitle.replace(/\s+/g, ' ')}
            </h2>
            <p className="caption" style={{ fontSize: 14 }}>
              Try another year, or <Link href="/emergencies">clear the filters</Link>.
            </p>
          </section>
        )}
      </main>
    </>
  );
}
