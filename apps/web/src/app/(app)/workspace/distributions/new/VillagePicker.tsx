'use client';
// W10 village search: a combobox over places in the affected districts, with
// "add as a new village" when the name is not in the gazetteer yet.
import { useEffect, useId, useRef, useState } from 'react';
import styles from '@/components/workspace/form.module.css';
import type { PlaceRef } from '@/lib/api/types';
import { distanceKm } from '@/lib/geo';

export type ChosenPlace =
  | { kind: 'place'; place: PlaceRef }
  | { kind: 'new'; name: string; districtPcode: string };

type District = { pcode: string; name: string; provinceName: string };

type Props = {
  districts: District[];
  value: ChosenPlace | null;
  onChange: (v: ChosenPlace | null) => void;
  gps: { lon: number; lat: number } | null;
  error?: string;
};

export function VillagePicker({ districts, value, onChange, gps, error }: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const [q, setQ] = useState(value ? (value.kind === 'place' ? value.place.name : value.name) : '');
  const [matches, setMatches] = useState<PlaceRef[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [newDistrict, setNewDistrict] = useState(districts[0]?.pcode ?? '');
  const byPcode = new Map(districts.map((d) => [d.pcode, d]));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2 || (value && (value.kind === 'place' ? value.place.name : value.name) === term)) {
      return;
    }
    const ctl = new AbortController();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      fetch(`/bff/search?q=${encodeURIComponent(term)}`, { signal: ctl.signal, headers: { accept: 'application/json' } })
        .then((r) => (r.ok ? (r.json() as Promise<{ places?: PlaceRef[] }>) : { places: [] }))
        .then((d) => {
          const inScope = (d.places ?? []).filter((p) => byPcode.has(p.districtPcode));
          setMatches(inScope.slice(0, 6));
          setOpen(true);
          setActive(inScope.length ? 0 : -1);
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      ctl.abort();
      if (timer.current) clearTimeout(timer.current);
    };
    // byPcode is derived from districts; districts identity is stable per page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, value]);

  function choose(p: PlaceRef) {
    onChange({ kind: 'place', place: p });
    setQ(p.name);
    setOpen(false);
  }

  const optionCount = matches.length + (q.trim().length >= 2 ? 1 : 0);
  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || !optionCount) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % optionCount);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a - 1 + optionCount) % optionCount);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0 && active < matches.length) choose(matches[active]!);
      else if (active === matches.length) addNew();
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }
  function addNew() {
    onChange({ kind: 'new', name: q.trim(), districtPcode: newDistrict });
    setOpen(false);
  }

  const chosenCode = value?.kind === 'place' ? value.place.code : null;
  const describedBy = error ? `${id}-error` : undefined;
  return (
    <>
      <div className={`field ${styles.span2}`}>
        <label htmlFor={`${id}-input`}>Village</label>
        <span className={styles.searchBox} style={error ? { borderColor: 'var(--m75)' } : undefined}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13ZM15.5 15.5 20 20" />
          </svg>
          <input
            id={`${id}-input`}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            autoComplete="off"
            value={q}
            placeholder="Type at least 2 letters"
            onChange={(e) => {
              setQ(e.target.value);
              if (value) onChange(null);
            }}
            onKeyDown={onKeyDown}
            onFocus={() => matches.length && setOpen(true)}
          />
          {chosenCode && <span className={styles.searchCode}>{chosenCode}</span>}
        </span>
        {error && (
          <span id={`${id}-error`} className="error-text">
            {error}
          </span>
        )}
      </div>
      {open && q.trim().length >= 2 && (
        <ul id={listId} role="listbox" aria-label="Matching villages" className={styles.matches}>
          {matches.map((m, i) => {
            const d = byPcode.get(m.districtPcode);
            const km = gps && m.lon !== null && m.lat !== null ? distanceKm(gps, { lon: m.lon, lat: m.lat }) : null;
            return (
              <li
                key={m.id}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                className={styles.match}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(m);
                }}
              >
                <span>
                  <strong>{m.name}</strong> · {d ? `${d.name}, ${d.provinceName}` : m.districtPcode}
                </span>
                <span className={styles.matchCode}>
                  {m.code ?? m.districtPcode}
                  {km !== null ? ` · ${km < 10 ? km.toFixed(1) : Math.round(km)} km${i === 0 ? ' from your GPS point' : ''}` : ''}
                </span>
              </li>
            );
          })}
          <li
            id={`${id}-opt-${matches.length}`}
            role="option"
            aria-selected={active === matches.length}
            className={styles.match}
            onMouseDown={(e) => {
              e.preventDefault();
              addNew();
            }}
          >
            <span>
              Add <strong>“{q.trim()}”</strong> as a new village
            </span>
            <span className={styles.matchCode}>a coordinator confirms it</span>
          </li>
        </ul>
      )}
      {value?.kind === 'new' && (
        <div className={`field ${styles.span2}`}>
          <label htmlFor={`${id}-district`}>District of the new village</label>
          <select
            id={`${id}-district`}
            className="select"
            value={value.districtPcode}
            onChange={(e) => {
              setNewDistrict(e.target.value);
              onChange({ kind: 'new', name: value.name, districtPcode: e.target.value });
            }}
          >
            {districts.map((d) => (
              <option key={d.pcode} value={d.pcode}>
                {d.name}, {d.provinceName} · {d.pcode}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}
