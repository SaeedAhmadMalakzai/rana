'use client';
// A column chart drawn in HTML and CSS (22 Nov 2026; interactive since the later pass), no chart
// library. The server renders it whole, so it reads without JavaScript; then:
// - pointing at, tapping or focusing a column shows its figures in the shared tip, highlights it,
//   dims the others and draws a guide at its height;
// - the chart is one tab stop: arrow keys, Home and End move between columns, Escape hides the tip;
// - the legend switches series on and off; the axis and the columns move to their new heights.
// Screen readers read every column's figures from its label; pages keep a table next to the chart.
import { useMemo, useRef, useState } from 'react';
import { barPct, niceTicks, shortNumber, valueFormat, type ValueFormat } from '@/lib/charts';
import { SeriesLegend, toggled, type LegendSeries } from './SeriesLegend';
import { TipBox, rovingKey, useTip } from './useTip';
import styles from './Charts.module.css';

export type ChartSeries = LegendSeries;

export interface ChartColumn {
  key: string;
  /** Label under the column. */
  label: string;
  /** Longer label for the tip and screen readers ("31 Aug 2025"); defaults to `label`. */
  long?: string;
  /** One value per series (stacked bottom to top); null when there is no figure. */
  values: (number | null)[];
  /** Extra line in the tip, e.g. the largest hazards. */
  note?: string;
}

interface ColumnChartProps {
  title: string;
  series: ChartSeries[];
  columns: ChartColumn[];
  /** Word after the figures in the label ("people"). */
  unit: string;
  format?: ValueFormat;
  /** Show every n-th column label on wide screens (every 2n-th on phones). */
  labelEvery?: number;
  hint?: string;
  /** Plot height in CSS pixels. */
  height?: number;
  /** Value axis with gridlines (default); off for the small home chart, which writes totals instead. */
  axis?: boolean;
  /** Each column's total written above it. */
  totals?: boolean;
}

export function ColumnChart({ title, series, columns, unit, format = 'int', labelEvery = 1, hint, height, axis = true, totals = false }: ColumnChartProps) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [focusIndex, setFocusIndex] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);
  const { active: activeKey, tipId, place, boxRef, tipRef, marks, tipEvents, hide } = useTip();
  const f = valueFormat(format);
  const visible = series.map((s) => !hidden.has(s.id));
  const total = (c: ChartColumn) => c.values.reduce<number>((a, v, k) => a + (visible[k] ? (v ?? 0) : 0), 0);
  const { top, ticks } = useMemo(() => {
    const max = Math.max(0, ...columns.map(total));
    // Without an axis the tallest column leaves room for its total above it.
    return axis ? niceTicks(max) : { top: Math.max(1, max * (totals ? 1.18 : 1)), ticks: [] as number[] };
  }, [columns, hidden, axis, totals]); // eslint-disable-line react-hooks/exhaustive-deps
  const activeIndex = columns.findIndex((c) => c.key === activeKey);
  const active = activeIndex >= 0 ? columns[activeIndex] : null;
  const many = series.length > 1;

  const focusColumn = (i: number) => {
    setFocusIndex(i);
    const el = listRef.current?.children[i] as HTMLElement | undefined;
    el?.focus();
  };

  return (
    <figure className={styles.figure}>
      <div ref={boxRef} className={`${styles.plot} ${styles.box}${axis ? '' : ` ${styles.noAxis}`}`} style={height ? { height } : undefined}>
        <div className={styles.grid} aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ bottom: `${barPct(t, top)}%` }}>
              <em>{shortNumber(t, format)}</em>
            </span>
          ))}
        </div>
        {active && <span className={styles.guide} style={{ bottom: `${barPct(total(active), top)}%` }} aria-hidden="true" />}
        <ol
          ref={listRef}
          className={styles.columns}
          aria-label={title}
          data-active={active ? '' : undefined}
          style={{ ['--n' as string]: columns.length }}
        >
          {columns.map((c, i) => {
            const parts = series.map((s, k) => `${s.label} ${c.values[k] === null ? 'no figure' : f(c.values[k])}`);
            const t = total(c);
            return (
              <li
                key={c.key}
                tabIndex={i === focusIndex ? 0 : -1}
                className={styles.column}
                data-tip={c.key}
                data-on={c.key === activeKey ? '' : undefined}
                aria-label={`${c.long ?? c.label}: ${parts.join(', ')}${unit ? ` ${unit}` : ''}.${c.note ? ` ${c.note}.` : ''}`}
                onKeyDown={(e) => {
                  const to = rovingKey(e, i, columns.length);
                  if (to !== null) focusColumn(to);
                }}
                {...marks}
                onFocus={(e) => {
                  setFocusIndex(i);
                  marks.onFocus(e);
                }}
              >
                {totals && (
                  <span className={styles.colTotal} aria-hidden="true">
                    {f(t)}
                  </span>
                )}
                <span className={`grow-y ${styles.stack}`} data-tip-anchor="" style={{ height: `${barPct(t, top)}%`, ['--i' as string]: i }} aria-hidden="true">
                  {series.map((s, k) => {
                    const v = visible[k] ? (c.values[k] ?? 0) : 0;
                    return <span key={s.id} style={{ height: t > 0 ? `${(100 * v) / t}%` : 0, background: s.colour }} />;
                  })}
                </span>
              </li>
            );
          })}
        </ol>
        <div className={styles.colLabels} style={{ ['--n' as string]: columns.length }} aria-hidden="true">
          {columns.map((c, i) => (
            <span key={c.key} style={i % labelEvery === 0 ? undefined : { visibility: 'hidden' }}>
              {c.label}
            </span>
          ))}
        </div>
        {active && (
          <TipBox ref={tipRef} id={tipId} place={place} events={tipEvents}>
            <strong>{active.long ?? active.label}</strong>
              {series.map((s, k) =>
                visible[k] ? (
                  <span key={s.id} className={styles.tipLine}>
                    <span className={styles.key} style={{ background: s.colour }} />
                    {s.label}
                    <span className={styles.tipValue}>{active.values[k] === null ? 'no figure' : f(active.values[k])}</span>
                  </span>
                ) : null,
              )}
              {many && visible.filter(Boolean).length > 1 && (
                <span className={`${styles.tipLine} ${styles.tipTotal}`}>
                  Together<span className={styles.tipValue}>{f(total(active))}</span>
                </span>
              )}
              {active.note && <span className={styles.tipMuted}>{active.note}</span>}
          </TipBox>
        )}
      </div>
      <SeriesLegend
        series={series}
        hidden={hidden}
        onToggle={(id) => {
          hide();
          setHidden((h) => toggled(h, id));
        }}
        hint={hint ?? 'Point at, tap or tab to a column for its figures; arrow keys move between columns.'}
      />
    </figure>
  );
}
