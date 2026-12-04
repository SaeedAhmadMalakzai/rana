// A share drawn as a ring (22 Nov 2026, later), e.g. "34% of people within one hour of a hospital".
// Server component: the figure is text in the middle column, the ring only draws it; the arc fills
// in on first view (CSS here, MotionObserver for sections further down) and not with "reduce motion".
import styles from './Charts.module.css';

export interface RingItem {
  key: string;
  /** 0–100, or null for no figure (an empty ring). */
  pct: number | null;
  valueText: string;
  label: string;
  /** Small line under the label ("whole country 41%"). */
  note?: string;
  colour: string;
}

const R = 15.915; // circumference 100, so stroke-dashoffset reads as a percentage

export function Rings({ items, label }: { items: RingItem[]; label: string }) {
  return (
    <ul className={styles.rings} aria-label={label}>
      {items.map((it) => {
        const pct = it.pct === null ? 0 : Math.max(0, Math.min(100, it.pct));
        return (
          <li key={it.key} className={styles.ring}>
            <svg viewBox="0 0 36 36" aria-hidden="true">
              <circle cx="18" cy="18" r={R} fill="none" stroke="var(--tag-grey)" strokeWidth="4" />
              {it.pct !== null && pct > 0 && (
                <circle
                  className={styles.ringArc}
                  data-arc=""
                  cx="18"
                  cy="18"
                  r={R}
                  stroke={it.colour}
                  strokeWidth="4"
                  pathLength={100}
                  strokeDasharray="100"
                  style={{ strokeDashoffset: 100 - pct }}
                />
              )}
            </svg>
            <span className={styles.ringText}>
              <span className={styles.ringValue}>{it.valueText}</span>
              <span>{it.label}</span>
              {it.note && <span className="note">{it.note}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
