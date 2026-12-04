'use client';
// Header search with suggestions (W18 "typing" state): a combobox over GET /v1/search from two
// letters on. Up and down arrows move, Enter opens the highlighted row (or the full results page),
// Escape closes. Without JavaScript it is a plain GET form to /search.
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import type { SearchResponse } from '@/lib/api/types';
import { MAX_QUERY, MIN_QUERY, highlight, resultsHref, suggestions, type Suggestion } from '@/lib/search';
import styles from './PublicHeader.module.css';

const DEBOUNCE_MS = 180;
const SHOWN = 6;

export function HeaderSearch() {
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ term: string; rows: Suggestion[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const term = q.trim();
  const ready = term.length >= MIN_QUERY;

  useEffect(() => {
    if (term.length < MIN_QUERY) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/v1/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal, headers: { accept: 'application/json' } });
        if (!res.ok) return;
        const data = (await res.json()) as SearchResponse;
        setResults({ term, rows: suggestions(data, SHOWN) });
        setActive(-1);
      } catch {
        // Aborted or offline: keep the last suggestions; Enter still opens the results page.
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [term]);

  const rows = ready && results ? results.rows : [];
  const expanded = open && ready && results !== null;
  // The last row is always "See all results".
  const total = expanded ? rows.length + 1 : 0;
  const optionId = (i: number) => `${listId}-o${i}`;
  const allHref = resultsHref(term);

  function go(href: string) {
    setOpen(false);
    setActive(-1);
    router.push(href);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      if (!ready) return;
      e.preventDefault();
      setOpen(true);
      setActive((a) => (total ? Math.min(a + 1, total - 1) : -1));
    } else if (e.key === 'ArrowUp') {
      if (!expanded) return;
      e.preventDefault();
      setActive((a) => Math.max(a - 1, -1));
    } else if (e.key === 'Escape') {
      if (expanded) {
        e.preventDefault();
        setOpen(false);
        setActive(-1);
      }
    } else if (e.key === 'Enter') {
      if (expanded && active >= 0) {
        e.preventDefault();
        go(rows[active]?.href ?? allHref);
      }
    }
  }

  return (
    <form
      role="search"
      action="/search"
      method="get"
      className={styles.search}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
          setActive(-1);
        }
      }}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13ZM15.5 15.5 20 20" />
      </svg>
      <label htmlFor="site-search" className="sr-only">
        Search
      </label>
      <input
        id="site-search"
        type="search"
        name="q"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
        placeholder="District, village or organisation"
        autoComplete="off"
        maxLength={MAX_QUERY}
        className={styles.searchInput}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      <ul id={listId} role="listbox" aria-label="Suggestions" className={styles.suggest} hidden={!expanded}>
        {rows.map((r, i) => (
          <li
            key={r.key}
            id={optionId(i)}
            role="option"
            aria-selected={active === i}
            className={styles.option}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => go(r.href)}
          >
            <span className={styles.optionLabel}>
              {highlight(r.label, term).map((s, k) => (s.match ? <strong key={k}>{s.text}</strong> : <span key={k}>{s.text}</span>))}
            </span>
            <span className={styles.optionContext}>{r.context}</span>
          </li>
        ))}
        {expanded && rows.length === 0 && (
          <li role="presentation" className={styles.optionNone}>
            Nothing matches “{term}” yet
          </li>
        )}
        <li
          id={optionId(rows.length)}
          role="option"
          aria-selected={active === rows.length}
          className={styles.optionAll}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setActive(rows.length)}
          onClick={() => go(allHref)}
        >
          See all results for “{term}”
        </li>
      </ul>
      <span className="sr-only" role="status" aria-live="polite">
        {expanded ? `${rows.length} ${rows.length === 1 ? 'suggestion' : 'suggestions'}. Up and down arrows move, Enter opens.` : ''}
      </span>
    </form>
  );
}
