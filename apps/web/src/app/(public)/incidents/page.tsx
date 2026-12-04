// By date: incident, earthquake and alert records for a year, a month, one day or a range of days.
// No design board: built on the Organisations page (W27) pattern, 29 Nov 2026.
import type { Metadata } from 'next';
import Link from 'next/link';
import { BarList } from '@/components/charts/BarList';
import { ColumnChart } from '@/components/charts/ColumnChart';
import { AutoSubmitSelect } from '@/components/filters/AutoSubmitSelect';
import { Unavailable } from '@/components/states/Unavailable';
import { ApiError } from '@/lib/api/problem';
import { getMeta, getSources, publicGet, publicGetOptional, referenceNow, visitorGet, visitorGetOptional } from '@/lib/api/server';
import type { AlertRecord, EarthquakeRecord, EmergencySummary, Hazard, IncidentCounts, IncidentRecord, IncidentsStats, Paged } from '@/lib/api/types';
import { fmt, fmtDate, fmtDateTime, kabulToday } from '@/lib/format';
import { homesReported } from '@/lib/home';
import { sourceById, sourceLine } from '@/lib/freshness';
import { HAZARD_LABEL } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import { INK } from '@/lib/palette';
import {
  MONTH_NAMES,
  bucketLabel,
  bucketPeriod,
  coveredSpan,
  fillBuckets,
  parentPeriod,
  parsePeriod,
  periodBounds,
  periodParams,
  periodTitle,
  stepPeriod,
  type Period,
} from '@/lib/period';
import { askForRefreshIfDue } from '@/lib/refresh-poke';
import styles from './incidents.module.css';

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Disasters by date',
  description:
    'Natural disaster incidents in Afghanistan since 2012 by year, month or single day, with the earthquakes and alerts of the same period. From OCHA, USGS and GDACS, with the date of the newest record.',
  alternates: { canonical: '/incidents' },
};

const PAGE_SIZE = 50;
const LIST_SIZE = 50;
const MAGNITUDES = [3, 4, 5, 6] as const;
const DEFAULT_MAGNITUDE = 4;

type Measure = 'incidents' | 'killed' | 'families' | 'homesDestroyed';
const MEASURES: Record<Measure, { label: string; unit: string }> = {
  incidents: { label: 'Incidents', unit: 'incidents' },
  killed: { label: 'People killed', unit: 'people killed' },
  families: { label: 'Families affected', unit: 'families affected' },
  homesDestroyed: { label: 'Homes destroyed', unit: 'homes destroyed' },
};

const ALERT_TYPE: Record<string, string> = { EQ: 'Earthquake', FL: 'Flood', DR: 'Drought', TC: 'Cyclone', VO: 'Volcano', WF: 'Wildfire' };
const STEP_WORD: Record<string, string> = { year: 'year', month: 'month', day: 'day' };
const BUCKET_WORD = { year: 'year', month: 'month', day: 'day' } as const;

type RawSearch = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

type Read = <T>(path: string) => Promise<T>;

/** The incident list; an address with a stale or damaged page marker falls back to the first page. */
async function loadIncidents(read: Read, query: string, cursor: string | undefined): Promise<Paged<IncidentRecord>> {
  const base = `/incidents?${query}${query ? '&' : ''}limit=${PAGE_SIZE}`;
  if (!cursor) return read<Paged<IncidentRecord>>(base);
  try {
    return await read<Paged<IncidentRecord>>(`${base}&cursor=${encodeURIComponent(cursor)}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 400) return read<Paged<IncidentRecord>>(base);
    throw e;
  }
}

export default async function IncidentsPage({ searchParams }: { searchParams: Promise<RawSearch> }) {
  const raw = await searchParams;
  const sp = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, one(v)])) as Record<string, string | undefined>;

  const { period, invalid } = parsePeriod(sp);
  const hazard = sp.hazard && sp.hazard in HAZARD_LABEL ? (sp.hazard as Hazard) : '';
  const province = /^AF\d{2}$/.test(sp.province ?? '') ? sp.province! : '';
  const magnitude = MAGNITUDES.find((m) => String(m) === sp.mag) ?? DEFAULT_MAGNITUDE;
  const measure: Measure = sp.show && sp.show in MEASURES ? (sp.show as Measure) : 'incidents';
  const cursor = sp.cursor && sp.cursor.length <= 300 ? sp.cursor : undefined;

  const periodQuery = new URLSearchParams(periodParams(period));
  const filterQuery = new URLSearchParams(periodQuery);
  if (hazard) filterQuery.set('hazard', hazard);
  if (province) filterQuery.set('province', province);

  // The opening view is one address for everyone and is read through the shared cache. Once a visitor
  // has chosen a period, a filter or a further page, the addresses are theirs: those reads are
  // counted against them and not cached here (lib/api/server visitorGet).
  const chosen = filterQuery.size > 0 || magnitude !== DEFAULT_MAGNITUDE || cursor !== undefined;
  const read: Read = chosen ? visitorGet : publicGet;
  const readOptional = chosen ? visitorGetOptional : publicGetOptional;

  const loaded = await safeLoad(async () => {
    const [meta, sources, provinces, stats, list, quakes, alerts, emergencies] = await Promise.all([
      getMeta(),
      getSources(),
      publicGet<{ items: { pcode: string; name: string }[] }>('/admin/provinces'),
      read<IncidentsStats>(`/incidents/stats?${filterQuery}`),
      loadIncidents(read, filterQuery.toString(), cursor),
      readOptional<Paged<EarthquakeRecord>>(`/earthquakes?${periodQuery}${periodQuery.size ? '&' : ''}minMagnitude=${magnitude}&limit=${LIST_SIZE}`),
      readOptional<Paged<AlertRecord>>(`/alerts?${periodQuery}${periodQuery.size ? '&' : ''}limit=${LIST_SIZE}`),
      publicGetOptional<{ items: EmergencySummary[] }>('/emergencies'),
    ]);
    return { meta, sources, provinces: provinces.items, stats, list, quakes, alerts, emergencies: emergencies?.items ?? [] };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { meta, sources, provinces, stats, list, quakes, alerts, emergencies } = loaded.data;
  askForRefreshIfDue(sources);

  const today = kabulToday(referenceNow(meta));
  const bounds = periodBounds(period);
  const span = coveredSpan(bounds, stats.coverage);
  const provinceName = provinces.find((p) => p.pcode === province)?.name ?? '';
  const filtered = Boolean(hazard || province);
  const title = period.kind === 'all' ? 'All years' : periodTitle(period);
  /** "on this day" or "in this period", for sentences about the chosen dates. */
  const when = period.kind === 'day' ? 'on this day' : 'in this period';

  const href = (p: Period, extra: Record<string, string | undefined> = {}): string => {
    const q = new URLSearchParams(periodParams(p));
    const merged: Record<string, string | undefined> = {
      hazard: hazard || undefined,
      province: province || undefined,
      mag: magnitude === DEFAULT_MAGNITUDE ? undefined : String(magnitude),
      show: measure === 'incidents' ? undefined : measure,
      ...extra,
    };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `/incidents?${s}` : '/incidents';
  };
  /** Hidden fields that keep the other choices when one small form is sent. */
  const keep = (names: string[]) =>
    names.map((n) => {
      const value = { hazard, province, mag: magnitude === DEFAULT_MAGNITUDE ? '' : String(magnitude), show: measure === 'incidents' ? '' : measure }[n] ?? '';
      return value ? <input key={n} type="hidden" name={n} value={value} /> : null;
    });
  const keepPeriod = periodParams(period).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);

  // The year and month menus. Years run from the first incident record to this year.
  const firstYear = Number((stats.coverage.from ?? today).slice(0, 4));
  const thisYear = Number(today.slice(0, 4));
  const years = Array.from({ length: Math.max(1, thisYear - firstYear + 1) }, (_, i) => thisYear - i);
  const menuYear = period.kind === 'year' ? period.year : period.kind === 'month' ? Number(period.month.slice(0, 4)) : null;
  const menuMonth = period.kind === 'month' ? period.month : '';

  // Stepping stops at the first record and at today: nothing lies beyond either.
  const firstDay = stats.coverage.from ?? today;
  const inReach = (p: Period | null): p is Period => {
    const b = p && periodBounds(p);
    return !!b && b.to >= firstDay.slice(0, 4) + '-01-01' && b.from <= today;
  };
  const before = stepPeriod(period, -1);
  const after = stepPeriod(period, 1);
  const up = parentPeriod(period);
  const crumbs: Period[] = [];
  for (let p = up; p; p = parentPeriod(p)) crumbs.unshift(p);

  // Counts per year, month or day, with the quiet periods the API leaves out.
  const columns = span ? fillBuckets(stats.buckets, stats.bucket, span.from, span.to) : [];
  const showChart = columns.length > 1;
  const breakdown = stats.bucket === 'day' ? columns.filter((c) => c.incidents > 0) : columns;
  const labelEvery = stats.bucket === 'day' ? (columns.length > 31 ? 4 : 2) : stats.bucket === 'month' && columns.length > 14 ? 3 : 1;

  // Why a period shows nothing: before the record starts, after it ends, or simply quiet.
  const none = stats.totals.incidents === 0;
  const afterEnd = !!bounds && !!stats.coverage.to && bounds.from > stats.coverage.to;
  const beforeStart = !!bounds && !!stats.coverage.from && bounds.to < stats.coverage.from;
  const cutShort = !!bounds && !!stats.coverage.to && !afterEnd && bounds.to > stats.coverage.to && bounds.from <= stats.coverage.to;

  const incidentsSource = sourceById(sources, 'ocha-incidents');
  const quakeSource = sourceById(sources, 'usgs-earthquakes');
  const alertSource = sourceById(sources, 'gdacs-alerts');

  const started = bounds ? emergencies.filter((e) => e.startedOn >= bounds.from && e.startedOn <= bounds.to) : [];
  const csvHref = `/v1/incidents.csv${filterQuery.size ? `?${filterQuery}` : ''}`;
  // A selection whose records carry no home figures at all reads "not reported", never 0 (3 Dec 2026 audit).
  const homesKnown = homesReported(stats.totals);
  const totals: { value: number | null; label: string }[] = [
    { value: stats.totals.incidents, label: stats.totals.incidents === 1 ? 'incident' : 'incidents' },
    { value: stats.totals.killed, label: 'people killed' },
    { value: stats.totals.injured, label: 'people injured' },
    { value: stats.totals.families, label: 'families affected' },
    { value: homesKnown ? stats.totals.homesDestroyed : null, label: 'homes destroyed' },
    { value: homesKnown ? stats.totals.homesDamaged : null, label: 'homes damaged' },
    { value: stats.totals.districts, label: stats.totals.districts === 1 ? 'district' : 'districts' },
  ];
  const value = (c: IncidentCounts): number => c[measure];

  return (
    <>
      <main id="main" className={`page ${styles.page}`}>
        <div className={styles.intro}>
          <span className="eyebrow">DISASTERS BY DATE</span>
          <h1 className={styles.h1}>What was recorded, by year, month or day</h1>
          <p className={styles.lead}>
            Pick a year, a month, one day or any range of days. The page lists the natural disaster incidents OCHA recorded for
            those dates, the earthquakes USGS measured and the alerts GDACS raised. One incident is one report for one district on
            one day.
          </p>
          {stats.coverage.from && stats.coverage.to && (
            <p className={styles.reach}>
              Incident records: {fmt(stats.coverage.incidents)}, from {fmtDate(stats.coverage.from)} to {fmtDate(stats.coverage.to)}.
              {quakeSource?.dataThrough ? ` Earthquakes: to ${fmtDate(quakeSource.dataThrough)}.` : ''}{' '}
              <a href="#sources">Dates of every source</a>
            </p>
          )}
        </div>

        <div className={styles.pickers}>
          <form action="/incidents" method="get" className={styles.pick} aria-label="Choose a year and a month">
            <span className={styles.pickLabel}>Year or month</span>
            <AutoSubmitSelect
              name="year"
              label="Year"
              value={menuYear ? String(menuYear) : ''}
              className={styles.s130}
              options={[{ value: '', label: 'All years' }, ...years.map((y) => ({ value: String(y), label: String(y) }))]}
            />
            {menuYear && (
              <AutoSubmitSelect
                name="month"
                label="Month"
                value={menuMonth}
                className={styles.s150}
                options={[
                  { value: '', label: 'All months' },
                  ...MONTH_NAMES.map((m, i) => ({ value: `${menuYear}-${String(i + 1).padStart(2, '0')}`, label: m })),
                ]}
              />
            )}
            {keep(['hazard', 'province', 'mag', 'show'])}
            <noscript>
              <button type="submit" className="btn btn-sm">
                Show
              </button>
            </noscript>
          </form>

          <form action="/incidents" method="get" className={styles.pick} aria-label="Choose one day">
            <label className={styles.field}>
              <span className={styles.pickLabel}>One day</span>
              <input
                type="date"
                name="date"
                className="input input-36"
                defaultValue={period.kind === 'day' ? period.date : ''}
                min="1900-01-01"
                max={today}
                required
              />
            </label>
            {keep(['hazard', 'province', 'mag', 'show'])}
            <button type="submit" className="btn btn-sm">
              Show day
            </button>
          </form>

          <form action="/incidents" method="get" className={styles.pick} aria-label="Choose a range of days">
            <label className={styles.field}>
              <span className={styles.pickLabel}>From</span>
              <input type="date" name="from" className="input input-36" defaultValue={period.kind === 'range' ? period.from : ''} min="1900-01-01" max={today} required />
            </label>
            <label className={styles.field}>
              <span className={styles.pickLabel}>to</span>
              <input type="date" name="to" className="input input-36" defaultValue={period.kind === 'range' ? period.to : ''} min="1900-01-01" max={today} required />
            </label>
            {keep(['hazard', 'province', 'mag', 'show'])}
            <button type="submit" className="btn btn-sm">
              Show range
            </button>
          </form>
        </div>

        {invalid && (
          <p role="status" className={styles.notice}>
            That date could not be read, so {period.kind === 'year' ? `all of ${period.year} is` : 'all years are'} shown. Write a day as
            year-month-day, for example 2025-08-31, and a month as year-month, for example 2025-08.
          </p>
        )}

        <section aria-labelledby="period-h" className={styles.block}>
          <div className={styles.periodHead}>
            <div className={styles.periodName}>
              {crumbs.length > 0 && (
                <nav aria-label="Wider period" className="crumbs">
                  {crumbs.map((p) => (
                    <span key={p.kind} className={styles.crumb}>
                      <Link href={href(p)}>{p.kind === 'all' ? 'All years' : periodTitle(p)}</Link>
                      <span aria-hidden="true">/</span>
                    </span>
                  ))}
                </nav>
              )}
              <h2 id="period-h" className={styles.periodTitle}>
                {title}
                {filtered && (
                  <span className={styles.periodFilter}>
                    {' '}
                    {[hazard ? HAZARD_LABEL[hazard].toLowerCase() : '', provinceName].filter(Boolean).join(', ')}
                  </span>
                )}
              </h2>
            </div>
            {(before || after) && (
              <span className={styles.steps}>
                {inReach(before) ? (
                  <Link href={href(before)} className="btn btn-sm">
                    Previous {STEP_WORD[period.kind]}
                  </Link>
                ) : (
                  <span className="btn btn-sm" aria-disabled="true">
                    Previous {STEP_WORD[period.kind]}
                  </span>
                )}
                {inReach(after) ? (
                  <Link href={href(after)} className="btn btn-sm">
                    Next {STEP_WORD[period.kind]}
                  </Link>
                ) : (
                  <span className="btn btn-sm" aria-disabled="true">
                    Next {STEP_WORD[period.kind]}
                  </span>
                )}
              </span>
            )}
          </div>

          <dl className={styles.totals}>
            {totals.map((t) => (
              <div key={t.label}>
                <dd className={`${styles.totalValue}${t.value === null ? ` ${styles.totalValueNone}` : ''}`}>{t.value === null ? 'not reported' : fmt(t.value)}</dd>
                <dt className={styles.totalLabel}>{t.label}</dt>
              </div>
            ))}
          </dl>

          {afterEnd && (
            <p className={styles.notice}>
              OCHA has published incident records up to {fmtDate(stats.coverage.to!)}. Nothing later is available yet. This site asks
              OCHA once a day and loads a new file when one appears. Earthquakes and alerts for these dates are below.
            </p>
          )}
          {beforeStart && (
            <p className={styles.notice}>
              The incident record starts on {fmtDate(stats.coverage.from!)}. Earthquakes go back further and are listed below.
            </p>
          )}
          {cutShort && (
            <p className={styles.notice}>
              OCHA has published incident records up to {fmtDate(stats.coverage.to!)}, so the figures above cover this period only to
              that date.
            </p>
          )}
          {none && !afterEnd && !beforeStart && (
            <p className={styles.notice}>
              No incident was recorded {when}
              {filtered ? ' with these filters' : ''}.{' '}
              {filtered && <Link href={href(period, { hazard: undefined, province: undefined })}>Clear the filters</Link>}
            </p>
          )}

          {(!none || filtered) && (
          <form action="/incidents" method="get" className={styles.filters} aria-label="Filter the incident records">
            <AutoSubmitSelect
              name="hazard"
              label="Hazard"
              value={hazard}
              className={styles.s170}
              options={[{ value: '', label: 'Hazard: all' }, ...Object.entries(HAZARD_LABEL).map(([v, l]) => ({ value: v, label: l }))]}
            />
            <AutoSubmitSelect
              name="province"
              label="Province"
              value={province}
              className={styles.s190}
              options={[{ value: '', label: 'Province: all' }, ...provinces.map((p) => ({ value: p.pcode, label: p.name }))]}
            />
            {showChart && (
              <AutoSubmitSelect
                name="show"
                label="Figure drawn in the chart"
                value={measure === 'incidents' ? '' : measure}
                className={styles.s210}
                options={(Object.keys(MEASURES) as Measure[]).map((m) => ({ value: m === 'incidents' ? '' : m, label: `Chart: ${MEASURES[m].label.toLowerCase()}` }))}
              />
            )}
            {keepPeriod}
            {keep(['mag'])}
            <noscript>
              <button type="submit" className="btn btn-sm">
                Apply
              </button>
            </noscript>
            {filtered && (
              <Link href={href(period, { hazard: undefined, province: undefined })} className={styles.clear}>
                Clear filters
              </Link>
            )}
            {!none && (
              <a href={csvHref} className={`btn btn-sm ${styles.csv}`} download>
                Download these records (CSV)
              </a>
            )}
          </form>
          )}
        </section>

        {showChart && (
          <section aria-labelledby="chart-h" className={styles.block}>
            <div className={styles.blockHead}>
              <h2 id="chart-h" className="h2-20">
                {MEASURES[measure].label} per {BUCKET_WORD[stats.bucket]}
              </h2>
              <span className="caption">
                {fmtDate(span!.from)} to {fmtDate(span!.to)}
              </span>
            </div>
            <div className={styles.chartBox}>
              <ColumnChart
                title={`${MEASURES[measure].label} per ${BUCKET_WORD[stats.bucket]}, ${fmtDate(span!.from)} to ${fmtDate(span!.to)}`}
                unit={MEASURES[measure].unit}
                height={220}
                labelEvery={labelEvery}
                series={[{ id: measure, label: MEASURES[measure].label, colour: INK }]}
                columns={columns.map((c) => {
                  const l = bucketLabel(c.key);
                  return { key: c.key, label: l.short, long: l.long, values: [value(c)] };
                })}
                hint={`Point at or tap a column for its figure. Open a ${BUCKET_WORD[stats.bucket]} from the table below.`}
              />
            </div>
            <div className={styles.scroll} tabIndex={0} role="region" aria-label={`Figures per ${BUCKET_WORD[stats.bucket]}, scrolls sideways`}>
              <table className={`${styles.table} ${styles.narrow}`}>
                <caption className="sr-only">
                  Incident figures per {BUCKET_WORD[stats.bucket]}. Each {BUCKET_WORD[stats.bucket]} links to its own records.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{stats.bucket === 'year' ? 'Year' : stats.bucket === 'month' ? 'Month' : 'Day'}</th>
                    <th scope="col" className="num">Incidents</th>
                    <th scope="col" className="num">Killed</th>
                    <th scope="col" className="num">Injured</th>
                    <th scope="col" className="num">Families affected</th>
                    <th scope="col" className="num">Homes destroyed</th>
                    <th scope="col" className="num">Homes damaged</th>
                  </tr>
                </thead>
                <tbody>
                  {[...breakdown].reverse().map((c) => (
                    <tr key={c.key}>
                      <th scope="row">
                        {c.incidents > 0 ? <Link href={href(bucketPeriod(c.key))}>{bucketLabel(c.key).long}</Link> : bucketLabel(c.key).long}
                      </th>
                      <td className="num">{fmt(c.incidents)}</td>
                      <td className="num">{fmt(c.killed)}</td>
                      <td className="num">{fmt(c.injured)}</td>
                      <td className="num">{fmt(c.families)}</td>
                      <td className="num">{homesReported(c) ? fmt(c.homesDestroyed) : 'not reported'}</td>
                      <td className="num">{homesReported(c) ? fmt(c.homesDamaged) : 'not reported'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {stats.bucket === 'day' && breakdown.length < columns.length && (
              <p className="note">Days with no incident are drawn in the chart and left out of the table.</p>
            )}
          </section>
        )}

        {!none && (stats.byHazard.length > 1 || stats.byProvince.length > 1) && (
          <section aria-label="Incidents by hazard and by province" className={styles.split}>
            {stats.byHazard.length > 1 && (
              <div className={styles.block}>
                <div className={styles.blockHead}>
                  <h2 className="h2-20">By hazard</h2>
                  <span className="caption">incidents</span>
                </div>
                <BarList
                  label={`Incidents by hazard, ${title}`}
                  shareOf="incidents in this period"
                  series={[{ id: 'incidents', label: 'Incidents', colour: INK }]}
                  rows={stats.byHazard.map((h) => ({
                    key: h.hazard,
                    label: HAZARD_LABEL[h.hazard],
                    sub: `${fmt(h.killed)} killed`,
                    href: href(period, { hazard: h.hazard }),
                    values: [h.incidents],
                  }))}
                />
              </div>
            )}
            {stats.byProvince.length > 1 && (
              <div className={styles.block}>
                <div className={styles.blockHead}>
                  <h2 className="h2-20">By province</h2>
                  <span className="caption">incidents, {stats.byProvince.length > 12 ? 'twelve largest' : 'largest first'}</span>
                </div>
                <BarList
                  label={`Incidents by province, ${title}`}
                  shareOf="incidents in this period"
                  series={[{ id: 'incidents', label: 'Incidents', colour: INK }]}
                  rows={stats.byProvince.slice(0, 12).map((p) => ({
                    key: p.pcode ?? 'none',
                    label: p.name ?? 'Province not stated',
                    sub: `${fmt(p.killed)} killed`,
                    href: p.pcode ? href(period, { province: p.pcode }) : undefined,
                    values: [p.incidents],
                  }))}
                />
              </div>
            )}
          </section>
        )}

        {!none && (
          <section aria-labelledby="records-h" className={styles.block}>
            <div className={styles.blockHead}>
              <h2 id="records-h" className="h2-20">
                Incident records
              </h2>
              <span className="caption">
                {cursor ? 'continued' : `${fmt(Math.min(list.items.length, stats.totals.incidents))} of ${fmt(stats.totals.incidents)}`}, newest first
              </span>
            </div>
            <div className={styles.scroll} tabIndex={0} role="region" aria-label="Incident records, scrolls sideways">
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Hazard</th>
                    <th scope="col">District</th>
                    <th scope="col">Province</th>
                    <th scope="col" className="num">Killed</th>
                    <th scope="col" className="num">Injured</th>
                    <th scope="col" className="num">Families affected</th>
                    <th scope="col" className="num">Homes destroyed</th>
                    <th scope="col" className="num">Homes damaged</th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((r) => (
                    <tr key={r.id}>
                      <th scope="row" className={styles.date}>
                        {period.kind === 'day' ? fmtDate(r.date) : <Link href={href({ kind: 'day', date: r.date })}>{fmtDate(r.date)}</Link>}
                      </th>
                      <td>{HAZARD_LABEL[r.hazard]}</td>
                      <td>{r.districtPcode && r.districtName ? <Link href={`/districts/${r.districtPcode}`}>{r.districtName}</Link> : (r.districtName ?? 'Not matched')}</td>
                      <td>{r.provinceName ?? '—'}</td>
                      <td className="num">{fmt(r.killed)}</td>
                      <td className="num">{fmt(r.injured)}</td>
                      <td className="num">{fmt(r.families)}</td>
                      <td className="num">{fmt(r.homesDestroyed)}</td>
                      <td className="num">{fmt(r.homesDamaged)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(cursor || list.nextCursor) && (
              <nav aria-label="Pages of incident records" className={styles.pager}>
                {cursor ? (
                  <Link href={`${href(period)}#records-h`} className="btn btn-sm">
                    Back to the newest
                  </Link>
                ) : (
                  <span />
                )}
                {list.nextCursor ? (
                  <Link href={`${href(period, { cursor: list.nextCursor })}#records-h`} className="btn btn-sm">
                    Next {PAGE_SIZE}
                  </Link>
                ) : (
                  <span className="btn btn-sm" aria-disabled="true">
                    Next {PAGE_SIZE}
                  </span>
                )}
              </nav>
            )}
            <p className="note">
              Source: {sourceLine(incidentsSource, 'OCHA Afghanistan natural disaster incident records')}. A district written
              &ldquo;Not matched&rdquo; is one whose name in the source file fits no district of the 2026 boundaries. Each
              report carries the date OCHA gave it, so the losses of a disaster late in the day can stand under the next day.
            </p>
          </section>
        )}

        {started.length > 0 && (
          <section aria-labelledby="em-h" className={styles.block}>
            <div className={styles.blockHead}>
              <h2 id="em-h" className="h2-20">
                Emergencies that began in this period
              </h2>
              <span className="caption">on Rana</span>
            </div>
            <ul className={styles.plainList}>
              {started.map((e) => (
                <li key={e.slug}>
                  <Link href={`/emergencies/${e.slug}`}>{e.title}</Link>
                  <span className={styles.muted}>
                    {fmtDate(e.startedOn)}: {fmt(e.figures.families)} families affected, {fmt(e.figures.killed)} killed
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="eq-h" className={styles.block}>
          <div className={styles.blockHead}>
            <h2 id="eq-h" className="h2-20">
              Earthquakes in and around Afghanistan
            </h2>
            <span className="caption">
              {title}
              {filtered ? ', not narrowed by hazard or province' : ''}
            </span>
          </div>
          <form action="/incidents" method="get" className={styles.inlineForm} aria-label="Smallest earthquake listed">
            <AutoSubmitSelect
              name="mag"
              label="Smallest magnitude listed"
              value={magnitude === DEFAULT_MAGNITUDE ? '' : String(magnitude)}
              className={styles.s190}
              options={MAGNITUDES.map((m) => ({ value: m === DEFAULT_MAGNITUDE ? '' : String(m), label: `Magnitude ${m} and above` }))}
            />
            {keepPeriod}
            {keep(['hazard', 'province', 'show'])}
            <noscript>
              <button type="submit" className="btn btn-sm">
                Apply
              </button>
            </noscript>
          </form>
          {!quakes ? (
            <p className={styles.notice}>The earthquake list is not available right now.</p>
          ) : quakes.items.length === 0 ? (
            <p className={styles.notice}>
              No earthquake of magnitude {magnitude} or above was measured {when}.
            </p>
          ) : (
            <div className={styles.scroll} tabIndex={0} role="region" aria-label="Earthquakes, scrolls sideways">
              <table className={`${styles.table} ${styles.narrow}`}>
                <thead>
                  <tr>
                    <th scope="col">Kabul time</th>
                    <th scope="col" className="num">Magnitude</th>
                    <th scope="col">Where</th>
                    <th scope="col" className="num">Depth</th>
                    <th scope="col">USGS record</th>
                  </tr>
                </thead>
                <tbody>
                  {quakes.items.map((q) => (
                    <tr key={q.id}>
                      <th scope="row" className={styles.date}>
                        {fmtDateTime(q.time)}
                      </th>
                      <td className={`num ${q.magnitude >= 6 ? styles.strong : ''}`}>{q.magnitude.toFixed(1)}</td>
                      <td>{q.place ?? `${q.lat.toFixed(2)}, ${q.lon.toFixed(2)}`}</td>
                      <td className="num">{q.depthKm === null ? '—' : `${Math.round(q.depthKm)} km`}</td>
                      <td>
                        {q.url ? (
                          <a href={q.url} rel="noopener noreferrer">
                            Open<span className="sr-only"> the USGS record of the magnitude {q.magnitude.toFixed(1)} earthquake on {fmtDate(q.localDate)}</span>
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="note">
            {quakes?.nextCursor ? `The ${LIST_SIZE} most recent are listed. Choose a shorter period or a larger magnitude to see the rest. ` : ''}
            Source: {sourceLine(quakeSource, 'USGS earthquake catalogue')}. The catalogue covers Afghanistan and the border areas of
            its neighbours, so some places listed are outside the country.
          </p>
        </section>

        <section aria-labelledby="al-h" className={styles.block}>
          <div className={styles.blockHead}>
            <h2 id="al-h" className="h2-20">
              Disaster alerts
            </h2>
            <span className="caption">
              {period.kind === 'all' ? 'every alert held' : `alerts that started ${period.kind === 'day' ? 'on' : period.kind === 'range' ? 'from' : 'in'} ${title}`}
            </span>
          </div>
          {!alerts ? (
            <p className={styles.notice}>The alert list is not available right now.</p>
          ) : alerts.items.length === 0 ? (
            <p className={styles.notice}>GDACS raised no alert for Afghanistan that started {when}.</p>
          ) : (
            <div className={styles.scroll} tabIndex={0} role="region" aria-label="Disaster alerts, scrolls sideways">
              <table className={`${styles.table} ${styles.narrow}`}>
                <thead>
                  <tr>
                    <th scope="col">Started</th>
                    <th scope="col">Ended</th>
                    <th scope="col">Type</th>
                    <th scope="col">Alert</th>
                    <th scope="col">Level</th>
                    <th scope="col">GDACS report</th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.items.map((a) => (
                    <tr key={a.id}>
                      <th scope="row" className={styles.date}>
                        {fmtDate(a.from)}
                      </th>
                      <td className={styles.date}>{a.to ? fmtDate(a.to) : '—'}</td>
                      <td>{ALERT_TYPE[a.type] ?? a.type}</td>
                      <td>{a.name}</td>
                      <td>{a.alertLevel ?? '—'}</td>
                      <td>
                        {a.url ? (
                          <a href={a.url} rel="noopener noreferrer">
                            Open<span className="sr-only"> the GDACS report on {a.name}, {fmtDate(a.from)}</span>
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="note">
            {alerts?.nextCursor ? `The ${LIST_SIZE} most recent are listed. Choose a shorter period to see the rest. ` : ''}
            Source: {sourceLine(alertSource, 'GDACS')}.
          </p>
        </section>

        <section id="sources" aria-labelledby="src-h" className={styles.block}>
          <div className={styles.blockHead}>
            <h2 id="src-h" className="h2-20">
              How current these records are
            </h2>
            <span className="caption">times are Kabul time</span>
          </div>
          <div className={styles.scroll} tabIndex={0} role="region" aria-label="Sources and their dates, scrolls sideways">
            <table className={`${styles.table} ${styles.narrow}`}>
              <thead>
                <tr>
                  <th scope="col">Record</th>
                  <th scope="col">Publisher</th>
                  <th scope="col">Newest record held</th>
                  <th scope="col">Publisher last asked</th>
                  <th scope="col">Asked</th>
                </tr>
              </thead>
              <tbody>
                {[incidentsSource, quakeSource, alertSource].map((s) =>
                  s ? (
                    <tr key={s.id}>
                      <th scope="row">{s.title}</th>
                      <td>
                        <a href={s.url} rel="noopener noreferrer">
                          {s.publisher}
                        </a>
                      </td>
                      <td>{s.dataThrough ? fmtDate(s.dataThrough) : '—'}</td>
                      <td>{s.status === 'error' ? 'Not reached; stored copy unchanged' : s.lastCheckedAt ? fmtDateTime(s.lastCheckedAt) : 'Not yet'}</td>
                      <td>{(s.checkEveryMinutes ?? 0) >= 1440 ? 'Once a day' : 'Every hour'}</td>
                    </tr>
                  ) : null,
                )}
              </tbody>
            </table>
          </div>
          <p className="note">
            {!sources && 'The dates of the last checks are not available right now. '}
            OCHA publishes the incident file every few months, so its newest record is older than today. A new file is loaded within a
            day of OCHA publishing it. <Link href="/data#sources">Every source and its date</Link>
          </p>
        </section>
      </main>
    </>
  );
}
