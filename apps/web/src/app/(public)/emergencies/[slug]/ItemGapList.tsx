'use client';
// "What is still missing" (W02), interactive since 22 Nov 2026 (later): one row per item, the
// coverage bar and the missing count written out. Pointing at, tapping or focusing a row shows its
// need, delivered, promised and missing in the shared tip and dims the other rows; the list is one
// tab stop (arrow keys, Home, End; Escape hides the tip).
// Accuracy pass (22 Nov 2026): with nothing recorded for the emergency (`unrecorded`) a row gives the
// estimated need only: no coverage bar, no "missing", no share.
import { useRef, useState } from 'react';
import { CoverageBar } from '@/components/CoverageBar';
import { ItemIcon } from '@/components/ItemIcon';
import { TipBox, rovingKey, useTip } from '@/components/charts/useTip';
import charts from '@/components/charts/Charts.module.css';
import type { Cell, ItemIconKind } from '@/lib/api/types';
import { fmt } from '@/lib/format';
import { barLabel } from '@/lib/gap';
import styles from './emergency.module.css';

export interface ItemGapRow {
  code: string;
  name: string;
  icon: ItemIconKind;
  rule: string;
  /** "tents", "families": the unit of the need, already plural for the figure. */
  unit: string;
  cell: Cell;
}

export function ItemGapList({ rows, unrecorded = false, closed = false }: { rows: ItemGapRow[]; unrecorded?: boolean; closed?: boolean }) {
  const { active: activeKey, tipId, place, boxRef, tipRef, marks, tipEvents } = useTip();
  const [focusIndex, setFocusIndex] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const active = rows.find((r) => r.code === activeKey) ?? null;

  return (
    <div ref={boxRef} className={charts.box}>
      <ul
        ref={listRef}
        className={styles.itemList}
        aria-label={unrecorded ? 'Items, with the estimated need' : 'Items, the least covered first'}
        data-active={active ? '' : undefined}
      >
        {rows.map((r, i) => {
          return (
            <li
              key={r.code}
              className={unrecorded ? `${styles.itemRow} ${styles.itemRowNeed}` : styles.itemRow}
              tabIndex={i === focusIndex ? 0 : -1}
              data-tip={r.code}
              data-on={r.code === activeKey ? '' : undefined}
              aria-describedby={r.code === activeKey ? tipId : undefined}
              onKeyDown={(e) => {
                const to = rovingKey(e, i, rows.length, 'y');
                if (to === null) return;
                setFocusIndex(to);
                (listRef.current?.children[to] as HTMLElement | undefined)?.focus();
              }}
              {...marks}
              onFocus={(e) => {
                setFocusIndex(i);
                marks.onFocus(e);
              }}
            >
              <div className={styles.itemName}>
                <ItemIcon kind={r.icon} size={24} />
                <div>
                  <span className={styles.itemTitle}>{r.name}</span>
                  <span className={styles.itemRule}>{r.rule}</span>
                </div>
              </div>
              {unrecorded ? (
                <div className={styles.itemGap}>
                  <span>
                    <strong className={styles.needNumber}>{fmt(r.cell.need)}</strong> {r.unit} needed
                  </span>
                </div>
              ) : (
                <>
                  <CoverageBar cell={r.cell} height={14} label={barLabel(r.name, r.cell)} />
                  <div className={styles.itemGap}>
                    <span>
                      <strong className={styles.gapNumber}>{fmt(r.cell.missing)}</strong> missing
                    </span>
                    <span>
                      of {fmt(r.cell.need)} {r.unit}
                    </span>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {active && unrecorded && (
        <TipBox ref={tipRef} id={tipId} place={place} events={tipEvents}>
          <strong>{active.name}</strong>
          <span className={charts.tipLine}>
            <span className={charts.key} style={{ background: 'transparent' }} />
            Estimated need<span className={charts.tipValue}>{fmt(active.cell.need)}</span>
          </span>
          <span className={charts.tipMuted}>{active.rule}. No deliveries or promises are recorded for this emergency.</span>
        </TipBox>
      )}
      {active && !unrecorded && (
        <TipBox ref={tipRef} id={tipId} place={place} events={tipEvents}>
          <strong>{active.name}</strong>
            <span className={charts.tipLine}>
              <span className={charts.key} style={{ background: 'transparent' }} />
              Need<span className={charts.tipValue}>{fmt(active.cell.need)}</span>
            </span>
            <span className={charts.tipLine}>
              <span className={charts.key} style={{ background: 'var(--cobalt)' }} />
              Delivered<span className={charts.tipValue}>{fmt(active.cell.delivered)}</span>
            </span>
            <span className={charts.tipLine}>
              <span className={charts.key} style={{ background: 'var(--hatch)' }} />
              Promised<span className={charts.tipValue}>{fmt(active.cell.promised)}</span>
            </span>
            <span className={`${charts.tipLine} ${charts.tipTotal}`}>
              <span className={charts.key} style={{ background: 'var(--missing)' }} />
              Missing<span className={charts.tipValue}>{fmt(active.cell.missing)}</span>
            </span>
            <span className={charts.tipMuted}>
              {active.cell.need ? Math.round((100 * active.cell.missing) / active.cell.need) : 0}% of the need ({active.unit}){' '}
              {closed ? 'was missing when it closed' : 'is still missing'}.
            </span>
        </TipBox>
      )}
    </div>
  );
}
