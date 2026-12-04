/**
 * Humanitarian Data Exchange (HDX): the OCHA natural-disaster incident files,
 * which are loaded automatically, and the slower datasets, where only the
 * publisher's "last modified" date is read so the site can say whether its
 * copy is still the newest.
 */
import path from 'node:path';
import type { Pool } from 'pg';
import { withTransaction } from '../db/pool';
import { fileYear, IncidentSourceRow, parseIncidentCsv, pickSnapshotFiles } from '../seed/incident-files';
import { importIncidents } from '../seed/incident-import';
import { syncRecordFigures } from '../seed/real-emergencies';
import { parseJson, SourceFetchError } from './fetch';
import { isRecord, RefreshContext, RefreshOutcome, text } from './types';

const PACKAGE_SHOW = 'https://data.humdata.org/api/3/action/package_show?id=';
export const INCIDENTS_DATASET = 'afghanistan-natural-disaster-incidents';
const MAX_PACKAGE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** A file with fewer than this share of the rows we hold for its year is taken as a broken upload and refused. */
const MIN_ROW_SHARE = 0.5;
/** A yearly file whose rows are mostly dated in other years is not the file its name says. */
const MIN_IN_YEAR_SHARE = 0.5;

export interface HdxResource {
  /** File name from the download link, lower case. */
  file: string;
  url: string;
  format: string;
  modified: string | null;
}

export interface HdxPackage {
  /** When the publisher last changed the data (ISO 8601), if stated. */
  modified: string | null;
  resources: HdxResource[];
}

/** HDX stamps are UTC without a zone ("2026-09-07T05:21:45.331965"). */
function hdxTime(v: unknown): string | null {
  const s = text(v, 40);
  if (!s) return null;
  const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** The parts of a CKAN package_show reply we use. Throws when the reply is not a successful package. */
export function hdxPackage(body: unknown): HdxPackage {
  const result = isRecord(body) && body.success === true && isRecord(body.result) ? body.result : null;
  if (!result) throw new SourceFetchError('HDX: the dataset listing could not be read', true);
  const resources: HdxResource[] = [];
  for (const r of Array.isArray(result.resources) ? result.resources : []) {
    if (!isRecord(r)) continue;
    const url = text(r.url, 1000);
    if (!url) continue;
    let file: string;
    try {
      file = path.posix.basename(new URL(url).pathname).toLowerCase();
    } catch {
      continue;
    }
    if (!/^[a-z0-9][a-z0-9._-]{0,200}$/.test(file)) continue;
    resources.push({ file, url, format: (text(r.format, 20) ?? '').toUpperCase(), modified: hdxTime(r.last_modified) });
  }
  const stamps = resources.map((r) => r.modified).filter((m): m is string => m !== null);
  return { modified: hdxTime(result.last_modified) ?? (stamps.length ? stamps.sort().at(-1)! : null), resources };
}

export async function readHdxPackage(ctx: Pick<RefreshContext, 'fetch'>, dataset: string): Promise<HdxPackage> {
  return hdxPackage(parseJson(await ctx.fetch(`${PACKAGE_SHOW}${encodeURIComponent(dataset)}`, { maxBytes: MAX_PACKAGE_BYTES }), 'HDX'));
}

/**
 * Which published CSV files to load: for each year the file that reaches
 * furthest (among those on HDX and those already stored), when it is on HDX
 * and is either not stored yet or was re-published since we last read it.
 */
export function incidentFilesToLoad(resources: readonly HdxResource[], storedFiles: readonly string[], seen: Record<string, unknown>): HdxResource[] {
  const csv = new Map(resources.filter((r) => r.format === 'CSV' && r.file.endsWith('.csv') && fileYear(r.file) !== null).map((r) => [r.file, r]));
  const snapshot = pickSnapshotFiles([...csv.keys(), ...storedFiles]);
  const stored = new Set(storedFiles);
  return [...csv.values()].filter((r) => snapshot.has(r.file) && (!stored.has(r.file) || seen[r.file] !== r.modified)).sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * Why a downloaded incident file must not be loaded, or null when it may be.
 *
 * Loading a file replaces every stored row of its year, under whatever file name those rows came
 * (the longer file replaces the shorter one). So the comparison is with all rows held for the year,
 * not only with an earlier copy of the same name: a cut-short "January to November" file must not
 * wipe a complete "January to August".
 */
export function incidentFileProblem(file: string, dates: readonly string[], heldForYear: number): string | null {
  if (!dates.length) return `HDX: ${file} has no readable incident rows`;
  const year = fileYear(file);
  const inYear = dates.filter((d) => Number(d.slice(0, 4)) === year).length;
  if (inYear < dates.length * MIN_IN_YEAR_SHARE) return `HDX: ${file} has ${dates.length - inYear} of ${dates.length} rows dated outside ${year}; not loaded`;
  if (dates.length < heldForYear * MIN_ROW_SHARE) return `HDX: ${file} has ${dates.length} rows where we hold ${heldForYear} for ${year}; not loaded`;
  return null;
}

export async function refreshIncidents(ctx: RefreshContext): Promise<RefreshOutcome> {
  const pkg = await readHdxPackage(ctx, INCIDENTS_DATASET);
  const storedRows = await ctx.pool.query<{ source_file: string; n: number }>(
    'SELECT source_file, count(*)::int AS n FROM incidents WHERE source_file IS NOT NULL GROUP BY source_file',
  );
  const storedCount = new Map(storedRows.rows.map((r) => [r.source_file, r.n]));
  const seen = isRecord(ctx.previous.files) ? ctx.previous.files : {};
  const todo = incidentFilesToLoad(pkg.resources, [...storedCount.keys()], seen);

  // Downloads first; the database transaction below makes no network calls.
  const rows: IncidentSourceRow[] = [];
  for (const r of todo) {
    const parsed = parseIncidentCsv((await ctx.fetch(r.url, { maxBytes: MAX_FILE_BYTES, accept: 'text/csv,*/*' })).toString('utf8'), r.file);
    const dates = parsed.map((p) => p.incident_date).filter((d): d is string => Boolean(d));
    const year = fileYear(r.file);
    const heldForYear = [...storedCount].reduce((n, [file, count]) => (fileYear(file) === year ? n + count : n), 0);
    const problem = incidentFileProblem(r.file, dates, heldForYear);
    if (problem) throw new SourceFetchError(problem, false);
    rows.push(...parsed);
  }

  let changed = 0;
  let removed = 0;
  if (rows.length) {
    const result = await withTransaction(ctx.pool, async (client) => {
      const r = await importIncidents(client, rows, { replaceAll: false });
      if (r.rows || r.removed) await syncRecordFigures(client);
      return r;
    });
    changed = result.rows + result.removed;
    removed = result.removed;
    ctx.log(`incidents: ${todo.map((t) => t.file).join(', ')}: ${result.rows} rows written, ${result.removed} removed`);
  }
  const files = { ...seen, ...Object.fromEntries(todo.map((r) => [r.file, r.modified])) };
  return { changed, sourceModifiedAt: pkg.modified, detail: { files, loaded: todo.map((r) => r.file), removed } };
}

// ---------------------------------------------------------------------------
// Slower datasets: watch the publisher's date, load by hand
// ---------------------------------------------------------------------------

/** Reads each dataset's last-modified date and stores it under `hdx:<dataset>`. One dataset failing does not stop the rest. */
export async function watchHdxDatasets(ctx: RefreshContext, datasets: readonly string[]): Promise<RefreshOutcome> {
  const failed: string[] = [];
  let changed = 0;
  for (const dataset of datasets) {
    let modified: string | null = null;
    let ok = true;
    try {
      modified = (await readHdxPackage(ctx, dataset)).modified;
    } catch (err) {
      ok = false;
      failed.push(dataset);
      ctx.log(`watch ${dataset}: ${(err as Error).message}`);
    }
    changed += await recordWatch(ctx.pool, `hdx:${dataset}`, ok, modified);
  }
  if (failed.length === datasets.length && datasets.length) throw new SourceFetchError('HDX: no dataset listing could be read', true);
  return { changed, detail: { datasets: datasets.length, failed } };
}

async function recordWatch(pool: Pool, source: string, ok: boolean, modified: string | null): Promise<number> {
  const r = await pool.query<{ moved: boolean }>(
    `INSERT INTO source_refresh (source, last_checked_at, last_ok_at, source_modified_at, last_changed_at, status)
     VALUES ($1, now(), CASE WHEN $2 THEN now() END, $3::timestamptz, CASE WHEN $3::timestamptz IS NOT NULL THEN now() END, CASE WHEN $2 THEN 'ok' ELSE 'error' END)
     ON CONFLICT (source) DO UPDATE SET
       last_checked_at = now(),
       last_ok_at = CASE WHEN $2 THEN now() ELSE source_refresh.last_ok_at END,
       last_changed_at = CASE WHEN $2 AND $3::timestamptz IS DISTINCT FROM source_refresh.source_modified_at THEN now() ELSE source_refresh.last_changed_at END,
       source_modified_at = CASE WHEN $2 THEN $3::timestamptz ELSE source_refresh.source_modified_at END,
       status = CASE WHEN $2 THEN 'ok' ELSE 'error' END
     RETURNING (last_changed_at = last_checked_at) AS moved`,
    [source, ok, modified],
  );
  return r.rows[0]?.moved ? 1 : 0;
}
