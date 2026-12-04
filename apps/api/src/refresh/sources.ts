/**
 * The external sources behind the site: who publishes each one, how it reaches
 * us and how often we ask. This list is what GET /v1/sources reports, so the
 * site states the same cadence the refresh actually runs.
 *
 * - automatic: read from the publisher on a schedule and loaded into the tables.
 * - watched: the publisher's "last modified" date is read daily; a new edition
 *   is loaded by hand (these are boundary, population and survey files whose
 *   editions need checking before they replace the old one).
 * - fixed: a one-off product for a past event; it does not change.
 */
import { refreshFts } from './fts';
import { refreshGdacs } from './gdacs';
import { INCIDENTS_DATASET, refreshIncidents, watchHdxDatasets } from './hdx';
import type { RefreshContext, RefreshOutcome } from './types';
import { refreshUsgs } from './usgs';

export type SourceMode = 'automatic' | 'watched' | 'fixed';

export interface SourceInfo {
  id: string;
  title: string;
  publisher: string;
  what: string;
  licence: string;
  url: string;
  mode: SourceMode;
  /** How often the publisher itself updates, in plain words. */
  publisherUpdates: string;
  /** Our copy's download date, for watched and fixed sources (YYYY-MM-DD). */
  loadedOn?: string;
  /** HDX dataset behind a watched source. */
  hdxDataset?: string;
}

const HDX = (dataset: string): string => `https://data.humdata.org/dataset/${dataset}`;
const COPY_19_NOV = '2026-11-19';
const COPY_21_NOV = '2026-11-21';

export const SOURCES: readonly SourceInfo[] = [
  {
    id: 'usgs-earthquakes', title: 'Earthquake catalogue', publisher: 'USGS', what: 'Earthquakes of magnitude 3 and above in and around Afghanistan',
    licence: 'Public domain', url: 'https://earthquake.usgs.gov/earthquakes/search/', mode: 'automatic', publisherUpdates: 'Within minutes of an earthquake',
  },
  {
    id: 'gdacs-alerts', title: 'Disaster alerts', publisher: 'GDACS', what: 'Alerts for earthquakes, floods, droughts and storms, with an alert level',
    licence: 'Terms of GDACS', url: 'https://www.gdacs.org/', mode: 'automatic', publisherUpdates: 'As events are detected',
  },
  {
    id: 'fts-funding', title: 'Funding flows', publisher: 'OCHA FTS', what: 'Donors, recipients and amounts reported for Afghanistan',
    licence: 'FTS terms', url: 'https://fts.unocha.org/countries/1/summary', mode: 'automatic', publisherUpdates: 'Daily, as donors and agencies report',
  },
  {
    id: 'ocha-incidents', title: 'Natural disaster incidents', publisher: 'OCHA Afghanistan', what: 'Deaths, injuries, families affected and homes, by district and day, from 2012',
    licence: 'CC BY-IGO', url: HDX(INCIDENTS_DATASET), mode: 'automatic', publisherUpdates: 'A new file every few months',
  },
  {
    id: 'hdx:cod-ab-afg', title: 'Administrative boundaries', publisher: 'OCHA (COD-AB)', what: 'Province and district shapes and P-codes',
    licence: 'Humanitarian use', url: HDX('cod-ab-afg'), mode: 'watched', publisherUpdates: 'When boundaries change', loadedOn: COPY_19_NOV, hdxDataset: 'cod-ab-afg',
  },
  {
    id: 'hdx:cod-ps-afg', title: 'Population statistics', publisher: 'OCHA (COD-PS)', what: 'District population, households and vulnerable groups',
    licence: 'CC BY-IGO', url: HDX('cod-ps-afg'), mode: 'watched', publisherUpdates: 'Yearly', loadedOn: COPY_19_NOV, hdxDataset: 'cod-ps-afg',
  },
  {
    id: 'hdx:afghanistan-operational-presence', title: 'Who does what where', publisher: 'OCHA (3W)', what: 'Organisations present by province and sector',
    licence: 'CC BY-IGO', url: HDX('afghanistan-operational-presence'), mode: 'watched', publisherUpdates: 'Every few months', loadedOn: COPY_19_NOV,
    hdxDataset: 'afghanistan-operational-presence',
  },
  {
    id: 'hdx:afg-jiaf-humanitarian-needs-pin-and-severity', title: 'People in need', publisher: 'OCHA (JIAF)', what: 'People in need and severity by district, 2026',
    licence: 'CC BY-IGO', url: HDX('afg-jiaf-humanitarian-needs-pin-and-severity'), mode: 'watched', publisherUpdates: 'Yearly', loadedOn: COPY_21_NOV,
    hdxDataset: 'afg-jiaf-humanitarian-needs-pin-and-severity',
  },
  {
    id: 'hdx:hotosm_afg_populated_places', title: 'Settlements', publisher: 'OpenStreetMap via HOT', what: 'Villages and towns as mapped by volunteers',
    licence: 'ODbL', url: HDX('hotosm_afg_populated_places'), mode: 'watched', publisherUpdates: 'Monthly export', loadedOn: COPY_19_NOV, hdxDataset: 'hotosm_afg_populated_places',
  },
  {
    id: 'hdx:hotosm_afg_health_facilities', title: 'Health sites', publisher: 'OpenStreetMap via HOT', what: 'Hospitals and clinics as mapped by volunteers',
    licence: 'ODbL', url: HDX('hotosm_afg_health_facilities'), mode: 'watched', publisherUpdates: 'Monthly export', loadedOn: COPY_19_NOV, hdxDataset: 'hotosm_afg_health_facilities',
  },
  {
    id: 'hdx:hotosm_afg_education_facilities', title: 'Schools', publisher: 'OpenStreetMap via HOT', what: 'Schools as mapped by volunteers',
    licence: 'ODbL', url: HDX('hotosm_afg_education_facilities'), mode: 'watched', publisherUpdates: 'Monthly export', loadedOn: COPY_19_NOV,
    hdxDataset: 'hotosm_afg_education_facilities',
  },
  {
    id: 'hdx:worldpop-population-counts-2015-2030-afg', title: 'Population grid', publisher: 'WorldPop', what: 'Village model estimates (people per mapped place)',
    licence: "Listed on HDX as 'Other'", url: HDX('worldpop-population-counts-2015-2030-afg'), mode: 'watched', publisherUpdates: 'Occasionally', loadedOn: COPY_19_NOV,
    hdxDataset: 'worldpop-population-counts-2015-2030-afg',
  },
  {
    id: 'hdx:afghanistan-displacement-data-baseline-assessment-iom-dtm', title: 'Displacement by district', publisher: 'IOM DTM',
    what: 'Displaced people and returns by district and year', licence: 'CC BY', url: HDX('afghanistan-displacement-data-baseline-assessment-iom-dtm'), mode: 'watched',
    publisherUpdates: 'After each assessment round', loadedOn: COPY_19_NOV, hdxDataset: 'afghanistan-displacement-data-baseline-assessment-iom-dtm',
  },
  {
    id: 'hdx:idmc-idp-data-afg', title: 'National displacement figures', publisher: 'IDMC', what: 'Internal displacement by conflict and disaster, by year',
    licence: 'CC BY-IGO', url: HDX('idmc-idp-data-afg'), mode: 'watched', publisherUpdates: 'Yearly', loadedOn: COPY_19_NOV, hdxDataset: 'idmc-idp-data-afg',
  },
  {
    id: 'hdx:afghanistan---risk-assessment-indicators', title: 'Risk assessment indicators', publisher: 'HeiGIT',
    what: 'Children in flood areas, rural road access and hospital access by district', licence: 'CC BY-SA', url: HDX('afghanistan---risk-assessment-indicators'),
    mode: 'watched', publisherUpdates: 'Occasionally', loadedOn: COPY_19_NOV, hdxDataset: 'afghanistan---risk-assessment-indicators',
  },
  {
    id: 'hdx:climada-flood-dataset', title: 'Flood and earthquake hazard', publisher: 'ETH Zürich (CLIMADA)', what: 'Area flooded 2000–2018 and strongest past shaking, per district',
    licence: 'CC BY', url: HDX('climada-flood-dataset'), mode: 'watched', publisherUpdates: 'Occasionally', loadedOn: COPY_19_NOV, hdxDataset: 'climada-flood-dataset',
  },
  {
    id: 'hdx:hdx-hapi-national-risk', title: 'National risk index', publisher: 'INFORM via HDX HAPI', what: 'INFORM Risk 2025 for the whole country',
    licence: 'CC BY', url: HDX('hdx-hapi-national-risk'), mode: 'watched', publisherUpdates: 'Yearly', loadedOn: COPY_19_NOV, hdxDataset: 'hdx-hapi-national-risk',
  },
  {
    id: 'unosat-products', title: 'Satellite damage and flood areas', publisher: 'UNITAR-UNOSAT', what: 'Damaged structures per analysis; water and mudflow outlines of the 2024 floods',
    licence: 'CC BY-SA', url: 'https://data.humdata.org/organization/un-operational-satellite-appplications-programme-unosat', mode: 'fixed',
    publisherUpdates: 'One product per event; a product does not change', loadedOn: COPY_19_NOV,
  },
];

/** A scheduled piece of work. One job can serve several sources (the HDX watch). */
export interface RefreshJob {
  /** Key in source_refresh. For an automatic source it is the source id. */
  id: string;
  everyMinutes: number;
  run: (ctx: RefreshContext) => Promise<RefreshOutcome>;
}

const HOUR = 60;
const DAY = 24 * HOUR;
export const HDX_WATCH_JOB = 'hdx-watch';

export const REFRESH_JOBS: readonly RefreshJob[] = [
  { id: 'usgs-earthquakes', everyMinutes: HOUR, run: refreshUsgs },
  { id: 'gdacs-alerts', everyMinutes: HOUR, run: refreshGdacs },
  { id: 'fts-funding', everyMinutes: DAY, run: refreshFts },
  { id: 'ocha-incidents', everyMinutes: DAY, run: refreshIncidents },
  {
    id: HDX_WATCH_JOB,
    everyMinutes: DAY,
    run: (ctx) => watchHdxDatasets(ctx, SOURCES.flatMap((s) => (s.mode === 'watched' && s.hdxDataset ? [s.hdxDataset] : []))),
  },
];

/** How often the job behind a source runs, in minutes; null for a fixed source. */
export function checkEveryMinutes(source: SourceInfo): number | null {
  if (source.mode === 'fixed') return null;
  const job = REFRESH_JOBS.find((j) => j.id === (source.mode === 'watched' ? HDX_WATCH_JOB : source.id));
  return job?.everyMinutes ?? null;
}
