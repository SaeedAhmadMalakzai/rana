// W06 · Open data and API (design/canvas/W06-OpenData.dc.html). Datasets, rows, sources and
// licences come from GET /exports; the API example is the live answer for the district with the
// largest gap in the largest open emergency, trimmed to three items as drawn.
// Accuracy pass (22 Nov 2026): a dataset with no rows says "no entries yet" (not a 1970 date), and the
// gap table is titled by what it holds for every emergency today: the need.
// 29 Nov 2026: how often each source is checked, the date of its newest record and the date of the
// last check come from GET /sources instead of fixed text.
import type { Metadata } from 'next';
import Link from 'next/link';
import { Unavailable } from '@/components/states/Unavailable';
import { getSources, publicGet, publicGetOptional } from '@/lib/api/server';
import type { Cell, EmergencySummary, GridResponse, SourcesResponse } from '@/lib/api/types';
import { fmtDate } from '@/lib/format';
import { checkedText, heldText, modeText, sourceById } from '@/lib/freshness';
import { safeLoad } from '@/lib/load';
import { askForRefreshIfDue } from '@/lib/refresh-poke';
import { parseTableState } from '@/lib/table';
import styles from './data.module.css';
import { DOWNLOADS_TABLE } from './downloads';
import { DownloadsTable } from './DownloadsTable';

export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Open data and API',
  description:
    'Download every table on Rana as CSV, JSON or GeoJSON, or read it from the free API. HXL hashtags and OCHA P-codes on every file.',
  alternates: { canonical: '/data' },
};

type ExportSet = {
  dataset: string;
  title: string;
  description: string;
  formats: string[];
  rows: number;
  updatedAt: string;
  licence: string;
  source?: string;
  url?: string;
};

/** Board order: ledger first, then gaps, members, baseline, shapes, history, feeds, catalogue. */
const ORDER = ['distributions', 'pledges', 'grid', 'organisations', 'baseline', 'boundaries', 'incidents', 'earthquakes', 'funding', 'items', 'emergencies'];

/** Datasets that change when someone records or edits something here, not on a schedule. */
const LIVE_CADENCE: Record<string, string> = {
  distributions: 'live, as organisations record',
  pledges: 'live, as organisations record',
  grid: 'live, as entries change',
  emergencies: 'live, as coordinators edit',
  organisations: 'live for members; OCHA 3W list by edition',
  items: 'when clusters agree changes',
};

/** The external source behind a dataset (GET /sources ids). */
const DATASET_SOURCE: Record<string, string> = {
  baseline: 'hdx:cod-ps-afg',
  boundaries: 'hdx:cod-ab-afg',
  incidents: 'ocha-incidents',
  earthquakes: 'usgs-earthquakes',
  funding: 'fts-funding',
};

/** How often a dataset changes (board "Updated" column), from what the API says about its source. */
function cadenceOf(dataset: string, sources: SourcesResponse | null): string {
  const live = LIVE_CADENCE[dataset];
  if (live) return live;
  const source = sourceById(sources, DATASET_SOURCE[dataset] ?? '');
  if (!source) return 'when the source changes';
  if (source.mode === 'watched') return 'when the publisher issues a new edition';
  const every = source.checkEveryMinutes ?? 0;
  return every >= 1440 ? 'publisher checked once a day' : 'publisher checked about every hour';
}

/** The API's titles where they would claim more than the data holds (the grid is mostly need today). */
const TITLES: Record<string, { title: string; description: string }> = {
  grid: {
    title: 'Need by district and item',
    description: 'Estimated need, delivered and promised quantities, and the remainder, per emergency, district and item.',
  },
};

const ENDPOINTS = [
  { path: '/v1/emergencies?status=active', what: 'Active and past emergencies, with damage figures and totals by item' },
  { path: '/v1/emergencies/{slug}/grid', what: 'Need, delivered and promised quantities and the remainder, by district and item' },
  { path: '/v1/emergencies/{slug}/activity', what: 'Latest deliveries, promises and checks, newest first' },
  { path: '/v1/emergencies/{slug}/districts/{pcode}', what: 'One district: items, villages, organisations, entries' },
  { path: '/v1/districts/{pcode}', what: 'Baseline and disaster history for one district' },
  { path: '/v1/organisations/{slug}', what: 'Public profile, deliveries and promises' },
  { path: '/v1/incidents?month=2026-03', what: 'Incident records for a day, month, year or range (date, month, year, from, to)' },
  { path: '/v1/incidents/stats?year=2026', what: 'Incident totals, and counts per day, month or year' },
  { path: '/v1/earthquakes?date=2025-08-31', what: 'Earthquakes for a day, month, year or range; /v1/alerts the same for GDACS alerts' },
  { path: '/v1/sources', what: 'Every source, the date of its newest record and when it was last checked' },
  { path: '/v1/exports/{dataset}.csv', what: 'Any table on this page as CSV or JSON' },
  { path: '/v1/items', what: 'Item catalogue and need rules' },
];

/** The sources this service loads by itself, in the order they are listed under "How often it changes". */
const AUTOMATIC = ['usgs-earthquakes', 'gdacs-alerts', 'fts-funding', 'ocha-incidents'];

/** "How often it changes": what is live, what is re-read on a schedule and what waits for a new edition. */
function schedule(sources: SourcesResponse | null): { what: string; when: string }[] {
  const rows = [{ what: 'Ledger entries and need figures', when: 'as soon as they are recorded' }];
  for (const id of AUTOMATIC) {
    const s = sourceById(sources, id);
    if (!s) continue;
    const pace = (s.checkEveryMinutes ?? 0) >= 1440 ? 'checked once a day' : 'checked about every hour';
    rows.push({ what: `${s.title} (${s.publisher})`, when: s.dataThrough ? `${pace}, newest ${fmtDate(s.dataThrough)}` : pace });
  }
  rows.push({ what: 'Population, boundaries and the other baseline sets', when: 'loaded by hand when the publisher issues a new edition' });
  return rows;
}

const NEVER = [
  'Names, phone numbers, ID numbers or photos of people who received aid',
  'Exact GPS points: locations are rounded to the village centre',
  'Signed distribution lists: only their existence and the count',
  'Villages of fewer than 5 families: merged into "other places"',
  'Staff names of organisations: only role contacts',
];

/** Context pages built from these sources (2026-11-21); in the main menu too since 22 Nov 2026. */
const CONTEXT_PAGES = [
  {
    href: '/displacement',
    title: 'Displacement',
    what: "Displaced people and returns from abroad by district and year (IOM DTM), national figures (IDMC) and border crossings. IOM's own geography and method.",
  },
  {
    href: '/risk',
    title: 'Risk',
    what: 'Children in flood areas, area flooded since 2000, strongest past shaking and distance to roads and hospitals, by district (HeiGIT, CLIMADA); INFORM for the country. Kept apart from the need and ledger figures.',
  },
];

/** Cells shown in the example, as drawn. */
const EXAMPLE_CELLS = 3;
const DATASET = /^[a-z0-9-]+$/;
const FORMAT = /^[a-z]+$/;

type DistrictAnswer = {
  emergency: { slug: string; title: string };
  district: { pcode: string; name: string; provinceName: string; population: number };
  cells: Cell[];
};

function orderOf(dataset: string): number {
  const i = ORDER.indexOf(dataset);
  return i === -1 ? ORDER.length : i;
}

/** The board's example layout: one object per line group, cells on two lines each. */
function exampleJson(a: DistrictAnswer): string {
  const q = (v: string) => JSON.stringify(v);
  const cells = a.cells.filter((c) => c.need > 0).slice(0, EXAMPLE_CELLS).map(
    (c) =>
      `    { "itemCode": ${q(c.itemCode)}, "need": ${c.need},\n` +
      `      "delivered": ${c.delivered}, "promised": ${c.promised}, "missing": ${c.missing},\n` +
      `      "deliveredPct": ${c.deliveredPct}, "missingPct": ${c.missingPct} }`,
  );
  return [
    '{',
    `  "emergency": { "slug": ${q(a.emergency.slug)},`,
    `                 "title": ${q(a.emergency.title)} },`,
    `  "district": { "pcode": ${q(a.district.pcode)}, "name": ${q(a.district.name)},`,
    `                "provinceName": ${q(a.district.provinceName)}, "population": ${a.district.population} },`,
    '  "cells": [',
    cells.join(',\n'),
    '  ]',
    '}',
  ].join('\n');
}

async function loadExample(): Promise<DistrictAnswer | null> {
  const list = await publicGetOptional<{ items: EmergencySummary[] }>('/emergencies');
  const open = (list?.items ?? []).filter((e) => e.status !== 'closed');
  const top = [...open].sort((a, b) => b.figures.families - a.figures.families)[0];
  if (!top) return null;
  const slug = encodeURIComponent(top.slug);
  const grid = await publicGetOptional<GridResponse>(`/emergencies/${slug}/grid`);
  const missing = (r: GridResponse['rows'][number]) => r.cells.reduce((a, c) => a + c.missing, 0);
  const row = [...(grid?.rows ?? [])].sort((a, b) => missing(b) - missing(a))[0];
  if (!row) return null;
  return publicGetOptional<DistrictAnswer>(`/emergencies/${slug}/districts/${encodeURIComponent(row.districtPcode)}`);
}

export default async function OpenDataPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const loaded = await safeLoad(async () => {
    const [sets, example, sources] = await Promise.all([publicGet<{ items: ExportSet[] }>('/exports'), loadExample(), getSources()]);
    return { sets: sets.items, example, sources };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { example, sources } = loaded.data;
  askForRefreshIfDue(sources);
  const sets = loaded.data.sets
    .filter((s) => DATASET.test(s.dataset))
    .sort((a, b) => orderOf(a.dataset) - orderOf(b.dataset));
  const exampleRequest = example
    ? `GET /v1/emergencies/${example.emergency.slug}/districts/${example.district.pcode}`
    : null;

  return (
    <main id="main" className={`page ${styles.page}`}>
      <section className={styles.intro}>
        <h1 className={styles.h1}>Open data</h1>
        <p className={styles.lead}>
          Everything on the public site can be downloaded or read from the API, free, without an account. Files carry HXL hashtags and
          OCHA P-codes, so they join cleanly with HDX datasets and your own.
        </p>
        <p className={styles.licence}>Ledger data: Creative Commons Attribution 4.0 · source datasets keep their own licences, listed below.</p>
      </section>

      <section className="section" aria-labelledby="downloads">
        <h2 id="downloads" className="h2">
          Downloads
        </h2>
        <DownloadsTable
          sets={sets.map((x) => ({
            dataset: x.dataset,
            title: TITLES[x.dataset]?.title ?? x.title,
            description: TITLES[x.dataset]?.description ?? x.description,
            rows: x.rows,
            updatedAt: x.updatedAt,
            cadence: cadenceOf(x.dataset, sources),
            source: x.source ?? '–',
            licence: x.licence,
            formats: x.formats.filter((f) => FORMAT.test(f)),
            order: orderOf(x.dataset),
          }))}
          initial={parseTableState(sp, DOWNLOADS_TABLE)}
          query={new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))).toString()}
        />
      </section>

      <section className="split" aria-labelledby="api">
        <div className={`half ${styles.col}`}>
          <h2 id="api" className="h2">
            API
          </h2>
          <p className={styles.body}>
            Read-only JSON over HTTPS, free and without a key (up to 300 requests a minute per address). Lists are paged and every response
            says when its data last changed, so you can sync only what is new.
          </p>
          <ul className={styles.endpoints}>
            {ENDPOINTS.map((e) => (
              <li key={e.path} className={styles.endpoint}>
                <span className={`mono ${styles.verb}`}>GET</span>
                <span className={styles.endpointText}>
                  <span className={`mono ${styles.path}`}>{e.path}</span>
                  <span className={styles.what}>{e.what}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className={`half ${styles.exampleCol}`}>
          {example && exampleRequest ? (
            <>
              <span className={styles.exampleLabel} id="example">
                Example: one district&apos;s figures, {example.district.name}
              </span>
              <pre className={`mono ${styles.pre}`} tabIndex={0} aria-labelledby="example">
                {exampleRequest}
                {'\n'}
                {exampleJson(example)}
              </pre>
            </>
          ) : null}
          <span className="note">
            Base address: /v1 on this site · full reference in the OpenAPI file at{' '}
            <a href="/v1/openapi.json" className={styles.link}>
              /v1/openapi.json
            </a>
          </span>
        </div>
      </section>

      <section id="method" className={`split ${styles.method}`} aria-label="How the data is kept">
        <div className={styles.third}>
          <h2 className="h2-22">How often it changes</h2>
          <ul className={styles.schedule}>
            {schedule(sources).map((s) => (
              <li key={s.what}>
                <span>{s.what}</span>
                <span className={styles.graphite}>{s.when}</span>
              </li>
            ))}
          </ul>
          <p className="note">
            A check re-reads the publisher and stores only what changed. If a publisher cannot be reached, the stored copy stays as
            it is and the next check tries again. <a href="#sources">Dates of every source</a>
          </p>
        </div>
        <div className={styles.third}>
          <h2 className="h2-22">What is never published</h2>
          <ul className={styles.never}>
            {NEVER.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
        <div className={styles.third} id="corrections">
          <h2 className="h2-22">Corrections</h2>
          <p className={styles.corrections}>
            Entries are never deleted. A correction adds a new version with a reason, and both versions stay in the data with their
            timestamps.
          </p>
        </div>
      </section>

      <section className="section" aria-labelledby="context-pages">
        <h2 id="context-pages" className="h2">
          Context pages
        </h2>
        <ul className={styles.contextPages}>
          {CONTEXT_PAGES.map((c) => (
            <li key={c.href}>
              <Link href={c.href}>{c.title}</Link>
              <span className={styles.graphite}>{c.what}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="section" aria-labelledby="sources">
        <div className="section-head">
          <h2 id="sources" className="h2">
            Sources and their dates
          </h2>
          {sources && <span className="caption">times are Kabul time</span>}
        </div>
        {sources ? (
          <div className="table-scroll" tabIndex={0} role="region" aria-labelledby="sources">
            <table className={styles.sources}>
              <thead>
                <tr className={`${styles.sourceGrid} ${styles.sourceHead}`}>
                  <th scope="col">Source</th>
                  <th scope="col">Publisher</th>
                  <th scope="col">What it gives</th>
                  <th scope="col">What we hold</th>
                  <th scope="col">Publisher last asked</th>
                  <th scope="col">Licence</th>
                </tr>
              </thead>
              <tbody>
                {sources.sources.map((s) => (
                  <tr key={s.id} className={styles.sourceGrid}>
                    <th scope="row">
                      <a href={s.url} rel="noopener noreferrer" className={styles.link}>
                        {s.title}
                      </a>
                    </th>
                    <td>{s.publisher}</td>
                    <td>{s.what}</td>
                    <td>
                      {heldText(s)}
                      <span className={styles.sourceMode}>{modeText(s)}</span>
                    </td>
                    <td>{checkedText(s)}</td>
                    <td className={styles.sourceLicence}>{s.licence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={styles.body}>The list of sources and their dates is not available right now. Try again in a minute.</p>
        )}
        <p className="note">
          Earthquakes, alerts, funding flows and incident records are loaded automatically. For the other sets this service reads
          the publisher&apos;s date once a day and says here when a newer edition exists; a person then loads it, because a new
          edition can change district names and codes.
        </p>
      </section>
    </main>
  );
}
