'use client';
// A line over time (22 Nov 2026, later): e.g. funding received to date, one step per day with a
// grant. The server draws the whole line, so it reads without JavaScript; the line draws itself in
// on first view (a wipe from its start). Then a crosshair follows the pointer or a finger along the
// line, and the chart is one tab stop where the arrow keys, Home and End step through the dates;
// the shared tip shows each date's figures and Escape hides it. A live line repeats the figures
// for screen readers, and pages keep a table of the same figures next to the chart.
// Review fixes (22 Nov 2026, accuracy pass): one point draws a dot (a step path of one point draws
// nothing), and after Escape or a tap outside hid the tip, pointing at the same date shows it again.
import { useEffect, useMemo, useRef, useState } from 'react';
import { barPct, linePoints, nearestIndex, niceTicks, shortNumber, stepPath, valueFormat, type TimePoint, type ValueFormat } from '@/lib/charts';
import { fmtDate, fmtMonthYear } from '@/lib/format';
import { TipBox, rovingKey, useTip } from './useTip';
import styles from './Charts.module.css';

export interface LinePoint extends TimePoint {
  /** Extra line in the tip ("+ USD 1,500,000 in 2 grants"). */
  note?: string;
}

interface LineChartProps {
  title: string;
  /** Oldest first. */
  points: LinePoint[];
  label: string;
  colour: string;
  format?: ValueFormat;
}

export function LineChart({ title, points, label, colour, format = 'int' }: LineChartProps) {
  const f = valueFormat(format);
  const { top, ticks } = useMemo(() => niceTicks(Math.max(0, ...points.map((p) => p.value))), [points]);
  const pts = useMemo(() => linePoints(points, top), [points, top]);
  const d = stepPath(pts);
  const [idx, setIdx] = useState<number | null>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const { active, tipId, place, boxRef, tipRef, tipEvents, show, hide } = useTip();
  const shown = idx !== null && active !== null ? idx : null;
  const p = shown !== null ? points[shown] : null;
  const at = shown !== null ? pts[shown] : null;

  useEffect(() => {
    if (idx === null) hide();
    else if (probeRef.current) show(`p${idx}`, probeRef.current);
  }, [idx, show, hide]);

  if (!points.length) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const mid = points.length > 2 ? points[Math.floor(points.length / 2)] : null;
  // useTip hides the tip on its own (Escape, a tap outside) while idx stays put, so the effect above
  // would not run again for the same index: show it from here.
  const pick = (i: number) => {
    if (i === idx && active === null && probeRef.current) show(`p${i}`, probeRef.current);
    setIdx(i);
  };
  const fromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return;
    const x = (100 * (e.clientX - r.left)) / r.width;
    pick(nearestIndex(pts, document.dir === 'rtl' ? 100 - x : x));
  };
  const probe = at ?? pts[pts.length - 1]!;
  const lone = pts.length === 1 ? pts[0]! : null;

  return (
    <figure className={styles.figure}>
      <div
        ref={boxRef}
        className={`${styles.linePlot} ${styles.box}`}
        tabIndex={0}
        role="group"
        aria-label={`${title}. ${label}: ${f(last.value)} by ${fmtDate(last.date)}. Arrow keys step through the dates.`}
        onPointerMove={fromPointer}
        onPointerDown={fromPointer}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch') setIdx(null);
        }}
        onFocus={() => setIdx((i) => i ?? points.length - 1)}
        onBlur={() => setIdx(null)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return;
          const to = rovingKey(e, idx ?? points.length - 1, points.length);
          if (to !== null) pick(to);
        }}
      >
        <div className={styles.grid} aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ bottom: `${barPct(t, top)}%` }}>
              <em>{shortNumber(t, format)}</em>
            </span>
          ))}
        </div>
        <svg className={styles.lineSvg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className={styles.lineArea} d={`${d}V100H${pts[0]!.x}Z`} fill={colour} />
          <path
            className={styles.lineDraw}
            data-draw=""
            d={d}
            fill="none"
            stroke={colour}
            strokeWidth={2.5}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {lone && !at && (
          <span className={styles.dot} style={{ insetInlineStart: `${lone.x}%`, top: `${100 - lone.y}%`, background: colour }} aria-hidden="true" />
        )}
        {at && (
          <>
            <span className={styles.cross} style={{ insetInlineStart: `${at.x}%` }} aria-hidden="true" />
            <span className={styles.dot} style={{ insetInlineStart: `${at.x}%`, top: `${100 - at.y}%`, background: colour }} aria-hidden="true" />
          </>
        )}
        <span ref={probeRef} aria-hidden="true" style={{ position: 'absolute', width: 1, height: 1, insetInlineStart: `${probe.x}%`, top: `${100 - probe.y}%` }} />
        <div className={styles.xLabels} aria-hidden="true">
          <span style={{ insetInlineStart: '0%', transform: 'none' }}>{fmtMonthYear(first.date)}</span>
          {mid && pts.length > 2 && pts[Math.floor(points.length / 2)]!.x > 25 && pts[Math.floor(points.length / 2)]!.x < 75 && (
            <span style={{ insetInlineStart: `${pts[Math.floor(points.length / 2)]!.x}%` }}>{fmtMonthYear(mid.date)}</span>
          )}
          <span style={{ insetInlineEnd: '0%', transform: 'none' }}>{fmtMonthYear(last.date)}</span>
        </div>
        {p && (
          <TipBox ref={tipRef} id={tipId} place={place} events={tipEvents}>
            <strong>{fmtDate(p.date)}</strong>
              <span className={styles.tipLine}>
                <span className={styles.key} style={{ background: colour }} />
                {label}
                <span className={styles.tipValue}>{f(p.value)}</span>
              </span>
              {p.note && <span className={styles.tipMuted}>{p.note}</span>}
          </TipBox>
        )}
        <span className="sr-only" aria-live="polite">
          {p ? `${fmtDate(p.date)}: ${label} ${f(p.value)}.${p.note ? ` ${p.note}.` : ''}` : ''}
        </span>
      </div>
      <figcaption className={styles.legend}>
        <span>
          <span className={styles.key} style={{ background: colour }} aria-hidden="true" />
          {label}
        </span>
        <span className={styles.hint}>Point along the line, drag a finger across it, or tab to it and use the arrow keys.</span>
      </figcaption>
    </figure>
  );
}
