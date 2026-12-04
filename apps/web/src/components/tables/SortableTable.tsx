'use client';
// A district (or village) table that sorts, filters and grows in place (22 Nov 2026). The server
// renders the state in the URL (?sort=&dir=&q=&in=&show=), so the table reads and works without
// JavaScript: column heads are links, the filter is a GET form, "show more" is a link. With
// JavaScript the same controls act at once and the URL follows (no history entry per click).
//
// Light pages (later pass): with `source`, the page carries only the rows in view, and the full
// table is fetched from that cacheable URL when the reader shows intent (pointer over the table,
// focus inside it) or acts. Until it arrives the rows in view stay, marked busy; if it cannot be
// fetched, the action falls back to the same link as without JavaScript.
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { fmt } from '@/lib/format';
import { nextSort, paramNames, tableQuery, tableView, type SortColumn, type SortRow, type TableOptions, type TableState } from '@/lib/table';
import styles from './SortableTable.module.css';

export interface SortableTableProps {
  id: string;
  caption: string;
  /** Label of the scrolling region. */
  regionLabel: string;
  nameLabel: string;
  columns: SortColumn[];
  rows: SortRow[];
  options: TableOptions;
  initial: TableState;
  action: string;
  /** The page's query string, for the links and the form without JavaScript. */
  query: string;
  searchLabel: string;
  searchPlaceholder?: string;
  scopes?: { value: string; label: string }[];
  scopeLabel?: string;
  /** Singular and plural row word. */
  noun: [string, string];
  footer?: { head: string; cells: string[] };
  /** URL of the full rows ({ rows }); `rows` are then only the rows in view for `initial`. */
  source?: string;
  /** With `source`: all rows, and the rows matching `initial`'s filter. */
  counts?: { total: number; matching: number };
}

const sameState = (a: TableState, b: TableState) => a.sort === b.sort && a.dir === b.dir && a.q === b.q && a.scope === b.scope && a.show === b.show;

const subscribeNothing = () => () => {};

export function SortableTable(props: SortableTableProps) {
  const { id, caption, regionLabel, nameLabel, columns, rows, options, initial, action, query, searchLabel, searchPlaceholder, scopes, scopeLabel, noun, footer, source, counts } = props;
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  const router = useRouter();
  const [state, setState] = useState<TableState>(initial);
  const [fetched, setFetched] = useState<SortRow[] | null>(null);
  const full = source ? fetched : rows;
  const loadRef = useRef<Promise<SortRow[] | null> | null>(null);
  const ensureRows = () => {
    if (!source || loadRef.current) return loadRef.current;
    loadRef.current = fetch(source)
      .then((r) => (r.ok ? (r.json() as Promise<{ rows?: SortRow[] }>) : null))
      .then((j) => {
        const got = Array.isArray(j?.rows) && j.rows.length ? j.rows : null;
        if (got) setFetched(got);
        return got;
      })
      .catch(() => null);
    return loadRef.current;
  };
  const pending = !full && !sameState(state, initial);
  const view = useMemo(
    () => (full ? tableView(full, state) : { rows, matching: counts?.matching ?? rows.length, hasMore: (counts?.matching ?? rows.length) > rows.length }),
    [full, rows, state, counts],
  );
  const total = full ? full.length : (counts?.total ?? rows.length);
  const names = paramNames(options);
  const inputId = useId();
  const firstRun = useRef(true);

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const q = tableQuery(window.location.search, state, options);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${q}${window.location.hash}`);
  }, [state, options]);

  const href = (s: TableState) => `${action}${tableQuery(query, s, options)}#${id}`;

  // An action before the full rows are here: fetch them; if they cannot come, open the same
  // state as a page (what the link does without JavaScript).
  useEffect(() => {
    if (!pending) return;
    let gone = false;
    void ensureRows()?.then((got) => {
      if (!got && !gone) router.push(`${action}${tableQuery(query, state, options)}#${id}`);
    });
    return () => {
      gone = true;
    };
    // ensureRows is stable in effect (it only reads refs and props).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, state]);
  const remaining = view.matching - view.rows.length;
  const more = Math.min(options.pageSize, remaining);
  const grouped = columns.some((c) => c.group);
  const kept = [...new URLSearchParams(query)].filter(([k]) => !Object.values(names).includes(k) && k !== 'cursor');

  const sortHead = (colId: string, label: string, num?: boolean) => {
    const active = state.sort === colId;
    const next = nextSort(state, colId, options);
    const arrow = active ? (state.dir === 'asc' ? '↑' : '↓') : '↕';
    const content = (
      <>
        <span>{label}</span>
        <span aria-hidden="true" className={active ? styles.arrowOn : styles.arrow}>
          {arrow}
        </span>
      </>
    );
    const cls = `${styles.sort}${num ? ` ${styles.sortNum}` : ''}`;
    return hydrated ? (
      <button type="button" className={cls} onClick={() => setState(next)}>
        {content}
      </button>
    ) : (
      <a href={href(next)} className={cls}>
        {content}
      </a>
    );
  };

  const ariaSort = (colId: string): 'ascending' | 'descending' | undefined =>
    state.sort === colId ? (state.dir === 'asc' ? 'ascending' : 'descending') : undefined;

  const leafHead = (c: SortColumn, rowSpan?: number) => (
    <th key={c.id} scope="col" rowSpan={rowSpan} className={c.num ? 'num' : undefined} aria-sort={c.sortable === false ? undefined : ariaSort(c.id)}>
      {c.sortable === false ? c.label : sortHead(c.id, c.label, c.num)}
    </th>
  );

  // Two heading rows when columns are grouped: the group spans its columns, the rest span both rows.
  const topRow: React.ReactNode[] = [];
  const subRow: React.ReactNode[] = [];
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i]!;
    if (!grouped || !c.group) {
      topRow.push(leafHead(c, grouped ? 2 : undefined));
      continue;
    }
    let span = 1;
    while (columns[i + span]?.group === c.group) span++;
    topRow.push(
      <th key={`g-${c.id}`} scope="colgroup" colSpan={span} className={`num ${styles.group}`}>
        {c.group}
      </th>,
    );
    for (let k = 0; k < span; k++) subRow.push(leafHead(columns[i + k]!));
    i += span - 1;
  }

  const sortedLabel = state.sort === 'name' ? nameLabel : (columns.find((c) => c.id === state.sort)?.label ?? '');
  const status = pending
    ? `Loading all ${fmt(total)} ${noun[1]}…`
    : `${view.matching === total ? `All ${fmt(total)} ${noun[1]}` : `${fmt(view.matching)} of ${fmt(total)} ${noun[1]}`}${
    state.q ? ` matching “${state.q}”` : ''
  }${state.scope ? ` in ${scopes?.find((s) => s.value === state.scope)?.label ?? state.scope}` : ''} · sorted by ${sortedLabel.toLowerCase()}, ${
    state.dir === 'asc' ? 'lowest' : 'highest'
  } first`;

  return (
    <div
      className={styles.wrap}
      onPointerEnter={source ? () => void ensureRows() : undefined}
      onFocusCapture={source ? () => void ensureRows() : undefined}
      onTouchStart={source ? () => void ensureRows() : undefined}
    >
      <form
        action={`${action}#${id}`}
        method="get"
        role="search"
        aria-label={`Filter the ${noun[1]}`}
        className={styles.filters}
        onSubmit={(e) => e.preventDefault()}
      >
        {kept.map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {!hydrated && state.sort !== options.defaultSort && <input type="hidden" name={names.sort} value={state.sort} />}
        <div className={styles.field}>
          <label htmlFor={inputId}>{searchLabel}</label>
          <input
            id={inputId}
            type="search"
            name={names.q}
            className="input input-36"
            maxLength={60}
            autoComplete="off"
            placeholder={searchPlaceholder}
            value={state.q}
            onChange={(e) => setState((s) => ({ ...s, q: e.target.value.slice(0, 60), show: options.pageSize }))}
          />
        </div>
        {scopes && scopes.length > 1 && (
          <div className={styles.field}>
            <label htmlFor={`${inputId}-scope`}>{scopeLabel ?? 'Province'}</label>
            <select
              id={`${inputId}-scope`}
              name={names.scope}
              className="select input-36"
              value={state.scope}
              onChange={(e) => setState((s) => ({ ...s, scope: e.target.value, show: options.pageSize }))}
            >
              <option value="">All</option>
              {scopes.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {!hydrated && (
          <button type="submit" className="btn btn-sm">
            Apply
          </button>
        )}
        {(state.q || state.scope) && (
          <a
            href={href({ ...state, q: '', scope: '', show: options.pageSize })}
            className={`btn btn-sm ${styles.clear}`}
            onClick={(e) => {
              e.preventDefault();
              setState((s) => ({ ...s, q: '', scope: '', show: options.pageSize }));
            }}
          >
            Clear
          </a>
        )}
      </form>
      <p className={styles.status} aria-live="polite">
        {status}
      </p>

      <div className="table-scroll" tabIndex={0} role="region" aria-label={regionLabel} aria-busy={pending ? true : undefined}>
        <table className={styles.table}>
          <caption className="sr-only">
            {caption} Column heads sort the table.
          </caption>
          <thead>
            <tr>
              <th scope="col" rowSpan={grouped ? 2 : undefined} aria-sort={ariaSort('name')}>
                {options.sorts.name ? sortHead('name', nameLabel) : nameLabel}
              </th>
              {topRow}
            </tr>
            {grouped && <tr>{subRow}</tr>}
          </thead>
          <tbody className="fade-rows">
            {view.rows.map((r, i) => (
              <tr key={r.key} style={i < 16 ? ({ '--i': i } as React.CSSProperties) : undefined}>
                <th scope="row">
                  {r.head.href ? <a href={r.head.href}>{r.head.text}</a> : r.head.text}
                  {r.head.sub && <span className={styles.sub}> {r.head.sub}</span>}
                </th>
                {r.cells.map((c, k) => (
                  <td key={k} className={`${columns[k]?.num ? 'num' : ''}${c.startsWith('~') ? ` ${styles.muted}` : ''}${state.sort === columns[k]?.id ? ` ${styles.sorted}` : ''}`}>
                    {c.startsWith('~') ? c.slice(1) : c}
                    {r.notes?.[k] && <span className={styles.note}>{r.notes[k]}</span>}
                  </td>
                ))}
              </tr>
            ))}
            {view.rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className={styles.empty}>
                  No {noun[1]} match. Try fewer letters or another {scopeLabel?.toLowerCase() ?? 'province'}.
                </td>
              </tr>
            )}
          </tbody>
          {footer && !state.q && !state.scope && (
            <tfoot>
              <tr>
                <th scope="row">{footer.head}</th>
                {footer.cells.map((c, k) => (
                  <td key={k} className={`${columns[k]?.num ? 'num' : ''} ${styles.total}`}>
                    {c}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {view.hasMore && (
        <div className={styles.more}>
          <a
            href={href({ ...state, show: state.show + options.pageSize })}
            className="btn btn-sm"
            onClick={(e) => {
              e.preventDefault();
              setState((s) => ({ ...s, show: s.show + options.pageSize }));
            }}
          >
            Show {fmt(more)} more
          </a>
          <a
            href={href({ ...state, show: view.matching })}
            className="btn btn-sm btn-link"
            onClick={(e) => {
              e.preventDefault();
              setState((s) => ({ ...s, show: view.matching }));
            }}
          >
            Show all {fmt(view.matching)}
          </a>
        </div>
      )}
    </div>
  );
}

