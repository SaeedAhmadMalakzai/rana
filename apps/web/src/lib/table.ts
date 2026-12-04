// Sortable, filterable district tables (22 Nov 2026): the state lives in the URL (?sort=&dir=&q=
// &province=&show=), so a table reads the same with or without JavaScript. Pure functions, shared
// by the server render and the browser.
import { foldName } from './choropleth';

export type SortDir = 'asc' | 'desc';

export interface TableState {
  sort: string;
  dir: SortDir;
  q: string;
  /** Province (or district, for a village table) code the rows are limited to; '' for all. */
  scope: string;
  /** Rows shown. */
  show: number;
}

export interface TableOptions {
  /** Column ids that can be sorted, with the direction a first click gives. */
  sorts: Record<string, SortDir>;
  defaultSort: string;
  pageSize: number;
  /** Name of the scope parameter ('province', 'district'). */
  scopeParam: string;
  /** Prefix for the parameters, when a page has more than one table ('v' → vsort, vq, …). */
  prefix?: string;
}

const SCOPE = /^AF\d{2}(\d{2})?$/;
const MAX_Q = 60;

export function paramNames(o: Pick<TableOptions, 'prefix' | 'scopeParam'>): Record<'sort' | 'dir' | 'q' | 'scope' | 'show', string> {
  const p = o.prefix ?? '';
  return { sort: `${p}sort`, dir: `${p}dir`, q: `${p}q`, scope: p ? `${p}${o.scopeParam}` : o.scopeParam, show: `${p}show` };
}

type Search = Record<string, string | string[] | undefined>;

/** Reads a table's state from the search parameters; anything unknown falls back to the defaults. */
export function parseTableState(sp: Search, o: TableOptions): TableState {
  const n = paramNames(o);
  const one = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const sortRaw = one(n.sort);
  const sort = sortRaw && sortRaw in o.sorts ? sortRaw : o.defaultSort;
  const dirRaw = one(n.dir);
  const dir: SortDir = dirRaw === 'asc' || dirRaw === 'desc' ? dirRaw : (o.sorts[sort] ?? 'desc');
  const q = (one(n.q) ?? '').trim().slice(0, MAX_Q);
  const scopeRaw = (one(n.scope) ?? '').toUpperCase();
  const showRaw = Number(one(n.show));
  const show = Number.isInteger(showRaw) && showRaw > o.pageSize ? Math.min(showRaw, 5000) : o.pageSize;
  return { sort, dir, q, scope: SCOPE.test(scopeRaw) ? scopeRaw : '', show };
}

/** Query string for a table state (defaults left out), keeping the page's other parameters. */
export function tableQuery(current: string, s: TableState, o: TableOptions): string {
  const n = paramNames(o);
  const q = new URLSearchParams(current);
  const set = (k: string, v: string | null) => (v ? q.set(k, v) : q.delete(k));
  set(n.sort, s.sort === o.defaultSort ? null : s.sort);
  set(n.dir, s.dir === (o.sorts[s.sort] ?? 'desc') ? null : s.dir);
  set(n.q, s.q || null);
  set(n.scope, s.scope || null);
  set(n.show, s.show > o.pageSize ? String(s.show) : null);
  // Older links paged with a cursor; the table now holds every row.
  q.delete('cursor');
  const str = q.toString();
  return str ? `?${str}` : '';
}

/** The state after a click on a column head: the same column flips, a new one starts in its own direction. */
export function nextSort(s: TableState, column: string, o: Pick<TableOptions, 'sorts' | 'pageSize'>): TableState {
  const dir: SortDir = s.sort === column ? (s.dir === 'desc' ? 'asc' : 'desc') : (o.sorts[column] ?? 'desc');
  return { ...s, sort: column, dir, show: o.pageSize };
}

export interface TableRow {
  key: string;
  /** Text the search box matches: name and province. */
  search: string;
  /** Province or district code for the scope filter. */
  scope: string;
  /** Sort key per column: numbers or text; null sorts last in both directions. */
  sort: Record<string, number | string | null>;
}

export interface SortColumn {
  id: string;
  label: string;
  /** Right-aligned figures. */
  num?: boolean;
  /** Heading over neighbouring columns ("Children in flood areas" over "Children" and "Share"). */
  group?: string;
  /** Not sortable when false. */
  sortable?: boolean;
}

/** A row as the sortable table draws it: the row head, then one pre-formatted cell per column. */
export interface SortRow extends TableRow {
  head: { text: string; href?: string; sub?: string };
  /** A leading "~" marks a muted cell ("—", "none seen", "under 5"). */
  cells: string[];
  /** Small text under a cell, by column position (e.g. the date of a satellite image). */
  notes?: Record<number, string>;
}

/** Marks a cell as muted when it carries no figure. */
export const muted = (text: string, isMuted: boolean): string => (isMuted ? `~${text}` : text);

/** Rows matching the search text (accents, case and punctuation ignored) and the scope. */
export function filterRows<T extends TableRow>(rows: T[], q: string, scope: string): T[] {
  const f = foldName(q);
  return rows.filter((r) => (!scope || r.scope === scope || r.scope.startsWith(scope)) && (!f || foldName(r.search).includes(f)));
}

/** Rows sorted by one column; missing values last whichever the direction; ties in name order. */
export function sortRows<T extends TableRow>(rows: T[], column: string, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a.sort[column] ?? null;
    const y = b.sort[column] ?? null;
    if (x === null && y === null) return a.search.localeCompare(b.search);
    if (x === null) return 1;
    if (y === null) return -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return c !== 0 ? sign * c : a.search.localeCompare(b.search);
  });
}

export interface TableView<T> {
  rows: T[];
  /** Rows after the filter, before the page cut. */
  matching: number;
  hasMore: boolean;
}

/** Filter, sort and cut to the rows shown. */
export function tableView<T extends TableRow>(rows: T[], s: TableState): TableView<T> {
  const matching = sortRows(filterRows(rows, s.q, s.scope), s.sort, s.dir);
  return { rows: matching.slice(0, s.show), matching: matching.length, hasMore: matching.length > s.show };
}
