'use client';
// Ranked horizontal bars with their figures written out (22 Nov 2026; interactive since the later
// pass). Every figure is visible text, so the list is its own text equivalent; bars grow in on first
// view. Then:
// - pointing at, tapping or focusing a row shows its figures and shares in the shared tip,
//   highlights it and dims the others (one tab stop; arrow keys, Home and End move);
// - the legend switches series on and off: the hidden bars shrink away and the rest rescale;
// - a ranked list re-sorts by the series still shown, and its rows slide to their new places (FLIP).
import { useRef, useState } from 'react';
import { barPct, sharePct, valueFormat, type ValueFormat } from '@/lib/charts';
import { useFlip } from '@/components/motion/useFlip';
import { SeriesLegend, toggled } from './SeriesLegend';
import type { ChartSeries } from './ColumnChart';
import { TipBox, rovingKey, useTip } from './useTip';
import styles from './Charts.module.css';

export interface BarRow {
  key: string;
  label: string;
  sub?: string;
  values: number[];
  /** Text written instead of a value ("under 5", "not asked"), by series position. */
  texts?: (string | undefined)[];
  /** Link for the row name (a district or organisation page). */
  href?: string;
}

interface BarListProps {
  label: string;
  series: ChartSeries[];
  rows: BarRow[];
  format?: ValueFormat;
  /** Re-sort by the first series shown when the legend changes (rankings, not years). */
  ranked?: boolean;
  /** Write each row's share of the list total in the tip ("12% of all funding"). */
  shareOf?: string;
  hint?: string;
}

export function BarList({ label, series, rows, format = 'int', ranked = false, shareOf, hint }: BarListProps) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [focusIndex, setFocusIndex] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);
  const { active: activeKey, tipId, place, boxRef, tipRef, marks, tipEvents, hide } = useTip();
  const f = valueFormat(format);
  const visible = series.map((s) => !hidden.has(s.id));
  const lead = visible.indexOf(true);
  const order = ranked && lead > 0 ? [...rows].sort((a, b) => (b.values[lead] ?? 0) - (a.values[lead] ?? 0)) : rows;
  useFlip(listRef, order.map((r) => r.key).join('|'));
  const top = Math.max(1, ...order.flatMap((r) => r.values.filter((_, k) => visible[k])));
  const totals = series.map((_, k) => rows.reduce((a, r) => a + (r.values[k] ?? 0), 0));
  const active = order.find((r) => r.key === activeKey) ?? null;

  const focusRow = (i: number) => {
    setFocusIndex(i);
    (listRef.current?.children[i] as HTMLElement | undefined)?.focus();
  };

  return (
    <figure className={styles.figure}>
      <div ref={boxRef} className={styles.box}>
        <ol ref={listRef} className={`${styles.barList} fade-rows`} aria-label={label} data-active={active ? '' : undefined}>
          {order.map((r, i) => {
            const { onFocus, onBlur, ...pointer } = marks;
            // A row with a link: the link takes focus (and shows the tip); otherwise the row does.
            const focus = {
              onFocus: (e: React.FocusEvent<HTMLElement>) => {
                setFocusIndex(i);
                onFocus(e);
              },
              onBlur,
              'aria-describedby': activeKey === r.key ? tipId : undefined,
            };
            return (
              <li
                key={r.key}
                data-flip={r.key}
                data-tip={r.key}
                data-on={r.key === activeKey ? '' : undefined}
                tabIndex={r.href ? undefined : i === focusIndex ? 0 : -1}
                style={{ ['--i' as string]: i }}
                onKeyDown={(e) => {
                  if (r.href) return;
                  const to = rovingKey(e, i, order.length, 'y');
                  if (to !== null) focusRow(to);
                }}
                {...pointer}
                {...(r.href ? {} : focus)}
              >
                <span className={styles.barName}>
                  {r.href ? (
                    <a href={r.href} data-tip={r.key} {...focus}>
                      {r.label}
                    </a>
                  ) : (
                    r.label
                  )}
                  {r.sub && <span className={styles.barSub}> {r.sub}</span>}
                </span>
                {series.map((s, k) => (
                  <span key={s.id} className={styles.barLine} data-off={visible[k] ? undefined : ''}>
                    <span className={styles.barTrack} aria-hidden="true">
                      <span className="grow-x" style={{ width: `${barPct(r.values[k] ?? 0, top)}%`, background: s.colour }} />
                    </span>
                    <span className={`num ${styles.barValue}`}>
                      <span className="sr-only">{s.label}: </span>
                      {r.texts?.[k] ?? f(r.values[k] ?? 0)}
                    </span>
                  </span>
                ))}
              </li>
            );
          })}
        </ol>
        {active && (
          <TipBox ref={tipRef} id={tipId} place={place} events={tipEvents}>
            <strong>{active.label}</strong>
              {active.sub && <span className={styles.tipMuted}>{active.sub}</span>}
              {series.map((s, k) => (
                <span key={s.id} className={styles.tipLine}>
                  <span className={styles.key} style={{ background: s.colour }} />
                  {s.label}
                  <span className={styles.tipValue}>{active.texts?.[k] ?? f(active.values[k] ?? 0)}</span>
                </span>
              ))}
              {shareOf &&
                series.map((s, k) => (
                  <span key={`share-${s.id}`} className={styles.tipMuted}>
                    {sharePct(active.values[k] ?? 0, totals[k] ?? 0)}% of {series.length > 1 ? `${s.label.toLowerCase()}, ` : ''}
                    {shareOf}
                  </span>
                ))}
          </TipBox>
        )}
      </div>
      {(series.length > 1 || hint) && (
        <SeriesLegend
          series={series}
          hidden={hidden}
          onToggle={(id) => {
            hide();
            setHidden((h) => toggled(h, id));
          }}
          hint={hint ?? (series.length > 1 ? `Switch a series off to compare the other${ranked ? '; the list re-sorts' : ''}.` : undefined)}
        />
      )}
    </figure>
  );
}
