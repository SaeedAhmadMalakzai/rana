'use client';
// W06 downloads table with a filter box and sortable Dataset, Rows and Updated heads (22 Nov 2026).
// Same markup and look as the board; the state is in the URL (?dq=&dsort=&ddir=), so without
// JavaScript the heads are links and the filter is a GET form.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { datasetUpdated, fmt } from '@/lib/format';
import { nextSort, paramNames, tableQuery, tableView, type SortRow, type TableState } from '@/lib/table';
import styles from './data.module.css';
import { DOWNLOADS_TABLE } from './downloads';

export interface DownloadSet {
  dataset: string;
  title: string;
  description: string;
  rows: number;
  updatedAt: string;
  cadence: string;
  source: string;
  licence: string;
  formats: string[];
  /** Board order. */
  order: number;
}

const subscribeNothing = () => () => {};

export function DownloadsTable({ sets, initial, query }: { sets: DownloadSet[]; initial: TableState; query: string }) {
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  const [state, setState] = useState(initial);
  const byKey = useMemo(() => new Map(sets.map((s) => [s.dataset, s])), [sets]);
  const rows = useMemo<SortRow[]>(
    () =>
      sets.map((s) => ({
        key: s.dataset,
        search: `${s.title} ${s.description} ${s.source} ${s.formats.join(' ')}`,
        scope: '',
        head: { text: s.title },
        cells: [],
        sort: { order: s.order, name: s.title, rows: s.rows, updated: s.updatedAt },
      })),
    [sets],
  );
  const view = tableView(rows, state);
  const names = paramNames(DOWNLOADS_TABLE);
  const firstRun = useRef(true);

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const q = tableQuery(window.location.search, state, DOWNLOADS_TABLE);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${q}${window.location.hash}`);
  }, [state]);

  const href = (s: TableState) => `/data${tableQuery(query, s, DOWNLOADS_TABLE)}#downloads`;
  const head = (id: string, label: string) => {
    const active = state.sort === id;
    const next = nextSort(state, id, DOWNLOADS_TABLE);
    const content = (
      <>
        {label}
        <span aria-hidden="true" className={active ? styles.arrowOn : styles.arrow}>
          {active ? (state.dir === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </>
    );
    return hydrated ? (
      <button type="button" className={styles.sortHead} onClick={() => setState(next)}>
        {content}
      </button>
    ) : (
      <a href={href(next)} className={styles.sortHead}>
        {content}
      </a>
    );
  };
  const ariaSort = (id: string) => (state.sort === id ? (state.dir === 'asc' ? 'ascending' : 'descending') : undefined);

  return (
    <>
      <form action="/data#downloads" method="get" role="search" aria-label="Filter the downloads" className={styles.filter} onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="downloads-q">Find a dataset</label>
        <input
          id="downloads-q"
          type="search"
          name={names.q}
          className="input input-36"
          maxLength={60}
          autoComplete="off"
          placeholder="e.g. flood, district, GeoJSON"
          value={state.q}
          onChange={(e) => setState((s) => ({ ...s, q: e.target.value.slice(0, 60) }))}
        />
        {!hydrated && (
          <button type="submit" className="btn btn-sm">
            Apply
          </button>
        )}
        <span className={styles.filterStatus} aria-live="polite">
          {view.matching === sets.length ? `${fmt(sets.length)} datasets` : `${fmt(view.matching)} of ${fmt(sets.length)} datasets`}
          {state.sort !== 'order' ? '' : ' · in the order of the ledger'}
        </span>
      </form>
      <div className="table-scroll" tabIndex={0} role="region" aria-labelledby="downloads">
        <table className={styles.sets}>
          <caption className="sr-only">Every dataset on the site with its rows, update rhythm, source and download formats. Column heads sort the table.</caption>
          <thead>
            <tr className={`${styles.setGrid} ${styles.head}`}>
              <th scope="col" aria-sort={ariaSort('name')}>
                {head('name', 'Dataset')}
              </th>
              <th scope="col" className={styles.num} aria-sort={ariaSort('rows')}>
                {head('rows', 'Rows')}
              </th>
              <th scope="col" aria-sort={ariaSort('updated')}>
                {head('updated', 'Updated')}
              </th>
              <th scope="col">Source</th>
              <th scope="col">Download</th>
            </tr>
          </thead>
          <tbody className="fade-rows">
            {view.rows.map((r, i) => {
              const s = byKey.get(r.key)!;
              return (
                <tr key={s.dataset} className={`${styles.setGrid} ${styles.row}`} style={{ ['--i' as string]: i }}>
                  <th scope="row" className={styles.setName}>
                    <span className={styles.strong}>{s.title}</span>
                    <span className={styles.desc}>{s.description}</span>
                  </th>
                  <td className={styles.num}>{fmt(s.rows)}</td>
                  <td className={styles.text2}>
                    {s.cadence}
                    <span className={styles.desc}>{datasetUpdated(s.updatedAt, s.rows)}</span>
                  </td>
                  <td className={styles.text2}>
                    {s.source}
                    <span className={styles.desc}>{s.licence}</span>
                  </td>
                  <td>
                    <span className={styles.formats}>
                      {s.formats.map((f) => (
                        <a
                          key={f}
                          href={`/v1/exports/${s.dataset}.${f}`}
                          className={`mono ${styles.format}`}
                          aria-label={`${s.title}, ${f === 'geojson' ? 'GeoJSON' : f.toUpperCase()}`}
                          download
                        >
                          {f === 'geojson' ? 'GeoJSON' : f.toUpperCase()}
                        </a>
                      ))}
                    </span>
                  </td>
                </tr>
              );
            })}
            {view.rows.length === 0 && (
              <tr className={styles.row}>
                <td className={styles.empty}>No dataset matches “{state.q}”. The API below reads every table.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
