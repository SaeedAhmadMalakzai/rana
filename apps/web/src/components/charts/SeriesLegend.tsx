'use client';
// A chart legend whose entries switch their series on and off (22 Nov 2026, later). Before the page
// is interactive (and without JavaScript) it is a plain key. The last series shown cannot be
// switched off, so a chart is never empty by accident.
import { useSyncExternalStore } from 'react';
import styles from './Charts.module.css';

export interface LegendSeries {
  id: string;
  label: string;
  colour: string;
}

interface SeriesLegendProps {
  series: LegendSeries[];
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** Words after the keys ("Point at a year for its figures."). */
  hint?: string;
}

const subscribeNothing = () => () => {};

export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
}

export function SeriesLegend({ series, hidden, onToggle, hint }: SeriesLegendProps) {
  const hydrated = useHydrated();
  const shown = series.filter((s) => !hidden.has(s.id)).length;
  return (
    <figcaption className={styles.legend}>
      {series.map((s) => {
        const on = !hidden.has(s.id);
        const key = <span className={styles.key} style={{ background: s.colour }} aria-hidden="true" />;
        if (!hydrated || series.length < 2) {
          return (
            <span key={s.id}>
              {key}
              {s.label}
            </span>
          );
        }
        return (
          <button
            key={s.id}
            type="button"
            className={styles.toggle}
            aria-pressed={on}
            disabled={on && shown === 1}
            title={on ? `Hide ${s.label.toLowerCase()}` : `Show ${s.label.toLowerCase()}`}
            onClick={() => onToggle(s.id)}
          >
            {key}
            {s.label}
          </button>
        );
      })}
      {hint && <span className={styles.hint}>{hint}</span>}
    </figcaption>
  );
}

/** Toggles one id in a set (a new set, for React state). */
export function toggled(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
