// Home, direction B "Questions" (3 Dec 2026, owner's pick; design/canvas B-Questions). Opens on what the
// records show: four national figures, the latest emergency, and one chart that answers a question, with
// Chart, Map and Table views. Then a few more questions, each answered in one sentence and a small chart.
// No figure counts up from zero, and a column the source left empty reads "not reported", never 0.
import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { YearsQuestion, type MapProvince } from '@/components/home/YearsQuestion';
import { DrawOnView } from '@/components/motion/DrawOnView';
import { Unavailable } from '@/components/states/Unavailable';
import { getMeta, getSources, publicGet, publicGetOptional, referenceNow } from '@/lib/api/server';
import type { ContextDistricts, EmergencySummary, IncidentSummary, IncidentsStats } from '@/lib/api/types';
import { dayNumber, fmt, fmtDate, numberWord } from '@/lib/format';
import { compactPath, projectFeatures, type GeoCollection, type GeoFeature } from '@/lib/geo';
import {
  aidSentence,
  byNewest,
  hazardTotals,
  monthsAnswer,
  provinceValues,
  topNeed,
  topProvinces,
  yearNote,
  yearRows,
  yearsSentence,
} from '@/lib/home';
import { HAZARD_LABEL } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import { askForRefreshIfDue } from '@/lib/refresh-poke';
import styles from './home.module.css';

export const revalidate = 60;

// Title and description come from the root layout; the home page adds its own canonical address.
export const metadata: Metadata = { alternates: { canonical: '/' } };

const FROM_YEAR = 2012;
const FROM = `${FROM_YEAR}-01-01`;
const MAP_WIDTH = 600;
const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

async function load() {
  const [meta, sources, summary, stats, months, emergencies, context, country] = await Promise.all([
    getMeta(),
    getSources(),
    publicGet<IncidentSummary>(`/incidents/summary?from=${FROM_YEAR}`),
    publicGet<IncidentsStats>(`/incidents/stats?from=${FROM}&bucket=year`),
    publicGetOptional<IncidentsStats>(`/incidents/stats?from=${FROM}&bucket=month`),
    publicGet<{ items: EmergencySummary[] }>('/emergencies'),
    publicGetOptional<ContextDistricts>('/context/districts'),
    publicGetOptional<GeoCollection>('/geo/country.geojson'),
  ]);
  return { meta, sources, summary, stats, months, emergencies: emergencies.items, context, country };
}

/** A province's place across the map: the mean x of its outline's points. The map's sunrise uses it. */
function meanX(geometry: GeoFeature['geometry'], project: (lon: number, lat: number) => [number, number]): number {
  if (!geometry) return 0;
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let sum = 0;
  let n = 0;
  for (const poly of polys) {
    for (const [lon, lat] of poly[0] ?? []) {
      sum += project(lon, lat)[0];
      n += 1;
    }
  }
  return n ? Math.round(sum / n) : 0;
}

/** The 34 provinces as SVG paths with their all-years figures, for the Map view. */
function provinceMap(country: GeoCollection | null, values: ReturnType<typeof provinceValues>): { width: number; height: number; provinces: MapProvince[] } | null {
  if (!country?.features.length) return null;
  const p = projectFeatures(country, MAP_WIDTH, { padding: 4 });
  const byCode = new Map(values.map((v) => [v.pcode, v]));
  const provinces = country.features.flatMap((f) => {
    const pcode = String(f.properties?.pcode ?? '');
    const v = byCode.get(pcode);
    const d = compactPath(f.geometry, p.project);
    if (!pcode || !d) return [];
    return [
      {
        pcode,
        name: v?.name ?? String(f.properties?.name ?? pcode),
        d,
        x: meanX(f.geometry, p.project),
        incidents: v?.incidents ?? 0,
        killed: v?.killed ?? 0,
        homes: v?.homes ?? 0,
        peopleInNeed: v?.peopleInNeed ?? null,
      },
    ];
  });
  return { width: p.width, height: p.height, provinces };
}

export default async function HomePage() {
  const loaded = await safeLoad(load);
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { meta, sources, summary, stats, months, emergencies, context, country } = loaded.data;
  askForRefreshIfDue(sources);
  const now = referenceNow(meta);

  const rows = yearRows(summary, stats);
  const totals = stats.totals;
  const recordedFrom = stats.recorded.from;
  const recordedTo = stats.recorded.to;
  const notes = Object.fromEntries(rows.map((r) => [r.year, yearNote(r, emergencies, recordedTo)]));
  // The last year is open until the records reach 31 December; the chart opens on the last full one.
  const last = rows[rows.length - 1];
  const lastIsPartial = !!last && !!recordedTo && recordedTo.startsWith(String(last.year)) && !recordedTo.endsWith('-12-31');
  const defaultYear = (lastIsPartial ? rows[rows.length - 2] : last)?.year ?? FROM_YEAR;

  const districts = context?.items ?? [];
  const values = provinceValues(stats.byProvince, districts);
  const map = provinceMap(country, values);
  const provincesAnswer = topProvinces(stats.byProvince, FROM_YEAR);
  const monthsQ = months ? monthsAnswer(months.buckets, FROM_YEAR) : null;
  const needQ = topNeed(districts, context?.needsYear ?? null);
  const aid = aidSentence(emergencies);

  const newest = byNewest(emergencies);
  const latest = newest[0];
  const before = newest.slice(1, 3);
  const period = recordedFrom && recordedTo ? `${fmtDate(recordedFrom)} to ${fmtDate(recordedTo)}` : '';
  const source = `Source: ${stats.source}${period ? `, ${period}` : ''}. Counted as recorded; authorities’ totals for single events can be higher.`;

  const figures = [
    { value: totals.incidents, label: `disasters recorded since ${FROM_YEAR}` },
    { value: totals.killed, label: 'people killed' },
    { value: totals.homesDestroyed, label: 'homes destroyed' },
    { value: totals.families, label: 'families affected' },
  ];
  const maxProv = Math.max(1, ...provincesAnswer.rows.map((r) => r.incidents));
  const maxNeed = Math.max(1, ...needQ.rows.map((r) => r.people));
  const maxMonth = Math.max(1, ...(monthsQ?.totals ?? [1]));

  return (
    <main id="main" className={styles.page}>
      <section className={styles.intro}>
        <h1 className={styles.h1}>Disasters, needs and aid in Afghanistan, counted from public records.</h1>
        <p className={styles.lead}>Floods, earthquakes and cold, the people they hit, and the help recorded for them, district by district.</p>
        <div className={styles.figures}>
          {figures.map((f) => (
            <a key={f.label} href="#q-years" className={styles.figure}>
              <span className={styles.figureValue}>{fmt(f.value)}</span>
              <span className={styles.figureLabel}>{f.label}</span>
            </a>
          ))}
        </div>
        <p className={styles.small}>
          OCHA Afghanistan incident records{period ? `, ${period}` : ''}. Authorities’ totals for single events can be higher.
        </p>
      </section>

      {latest && (
        <section className={styles.latestWrap} aria-labelledby="latest">
          <div className={styles.latest}>
            <div className={styles.latestName}>
              <p className={styles.kicker}>{latest.status === 'active' ? 'Active emergency' : 'Latest emergency'}</p>
              <h2 id="latest" className={styles.h2Latest}>
                {latest.title}
              </h2>
              <p className={styles.muted}>
                {HAZARD_LABEL[latest.hazard]}
                {latest.magnitude ? ` M${latest.magnitude.toFixed(1)}` : ''}, from {fmtDate(latest.startedOn)}.{' '}
                {latest.status === 'closed' ? 'Closed.' : `Day ${latest.day ?? dayNumber(latest.startedOn, now)}.`}
              </p>
            </div>
            <dl className={styles.latestFigures}>
              <div>
                <dt>Provinces</dt>
                <dd>{fmt(latest.provinces.length)}</dd>
              </div>
              <div>
                <dt>Families affected</dt>
                <dd>{fmt(latest.figures.families)}</dd>
              </div>
              <div>
                <dt>Homes destroyed</dt>
                <dd>{fmt(latest.figures.homesDestroyed)}</dd>
              </div>
              <div>
                <dt>People killed</dt>
                <dd>{fmt(latest.figures.killed)}</dd>
              </div>
            </dl>
            <Link href={`/emergencies/${latest.slug}`} className={styles.strongLink}>
              Open the emergency
            </Link>
          </div>
          {before.length > 0 && (
            <p className={styles.before}>
              Before it:{' '}
              {before.map((e, i) => (
                <span key={e.slug}>
                  {i > 0 && ', and '}
                  <Link href={`/emergencies/${e.slug}`}>{e.title}</Link>, {fmtDate(e.startedOn)}
                </span>
              ))}
              . <Link href="/emergencies">All {numberWord(newest.length).toLowerCase()} emergencies</Link>
            </p>
          )}
        </section>
      )}

      <section id="q-years" className={styles.question} aria-labelledby="q1">
        <h2 id="q1" className={styles.h2}>
          How many disasters hit each year, and how many people died?
        </h2>
        <p className={styles.answer}>{yearsSentence(stats, FROM_YEAR)}</p>
        <YearsQuestion
          rows={rows}
          totals={hazardTotals(rows)}
          notes={notes}
          defaultYear={defaultYear}
          needsYear={context?.needsYear ?? null}
          map={map}
          defaultProvince={provincesAnswer.rows[0]?.pcode ?? values[0]?.pcode ?? ''}
          fromYear={FROM_YEAR}
          source={source}
          csvHref={`/v1/incidents.csv?from=${FROM}`}
        />
      </section>

      <section className={styles.more} aria-labelledby="more">
        <h2 id="more" className={styles.h2More}>
          More questions
        </h2>
        {provincesAnswer.rows.length > 0 && (
          <div className={styles.q}>
            <div>
              <h3 className={styles.qTitle}>
                <Link href="/places">Which provinces are hit most often?</Link>
              </h3>
              <p className={styles.muted}>{provincesAnswer.sentence}</p>
            </div>
            <DrawOnView className={styles.bars}>
              {provincesAnswer.rows.map((r, i) => (
                <div key={r.pcode} className={styles.barRow} style={{ '--i': i } as CSSProperties}>
                  <span>{r.name}</span>
                  <span className={styles.barTrack}>
                    <span className={styles.bar} style={{ width: `${Math.round((r.incidents / maxProv) * 100)}%` }} />
                  </span>
                  <span className={styles.barValue}>{fmt(r.incidents)}</span>
                </div>
              ))}
            </DrawOnView>
          </div>
        )}
        {monthsQ && monthsQ.sentence && (
          <div className={styles.q}>
            <div>
              <h3 className={styles.qTitle}>
                <Link href="/incidents">Which months bring the most disasters?</Link>
              </h3>
              <p className={styles.muted}>{monthsQ.sentence}</p>
            </div>
            <DrawOnView className={styles.months}>
              {monthsQ.totals.map((v, i) => (
                <span key={i} className={styles.month} style={{ '--i': i } as CSSProperties}>
                  <span
                    className={styles.monthBar}
                    style={{ height: Math.max(2, Math.round((v / maxMonth) * 58)), background: i === monthsQ.peak ? 'var(--ink)' : 'var(--chart-mid)' }}
                  />
                  <span className={styles.monthLetter}>{MONTH_LETTERS[i]}</span>
                </span>
              ))}
            </DrawOnView>
          </div>
        )}
        {needQ.rows.length > 0 && (
          <div className={styles.q}>
            <div>
              <h3 className={styles.qTitle}>
                <Link href="/map?view=country&measure=need">Where do the most people need help{context?.needsYear ? ` in ${context.needsYear}` : ''}?</Link>
              </h3>
              <p className={styles.muted}>{needQ.sentence}</p>
            </div>
            <DrawOnView className={styles.bars}>
              {needQ.rows.map((r, i) => (
                <div key={r.pcode} className={`${styles.barRow} ${styles.barRowWide}`} style={{ '--i': i } as CSSProperties}>
                  <span>{r.name}</span>
                  <span className={styles.barTrack}>
                    <span className={`${styles.bar} ${styles.barNeed}`} style={{ width: `${Math.round((r.people / maxNeed) * 100)}%` }} />
                  </span>
                  <span className={styles.barValue}>{fmt(r.people)}</span>
                </div>
              ))}
            </DrawOnView>
          </div>
        )}
        <div className={`${styles.q} ${styles.qLast}`}>
          <div>
            <h3 className={styles.qTitle}>
              <Link href="/emergencies">What aid has been recorded?</Link>
            </h3>
            <p className={styles.muted}>{aid.sentence}</p>
          </div>
          {aid.recorded === 0 && (
            <DrawOnView className={styles.needOnly}>
              <span className={styles.needBox} />
              <span>need, nothing recorded</span>
            </DrawOnView>
          )}
        </div>
      </section>

      <section className={styles.register}>
        <p>Did your organisation deliver aid after a disaster? Record it item by item and district by district, so the next organisation sees what is still missing.</p>
        <Link href="/sign-in#join" className={styles.strongLink}>
          Register your organisation
        </Link>
        <Link href="/data#method">How recording works</Link>
      </section>
    </main>
  );
}
