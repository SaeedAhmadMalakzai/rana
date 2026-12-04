// Coverage bar: delivered (solid), promised (hatched) and the rest missing (orange).
import type { Cell } from '@/lib/api/types';
import { barLabel, barWidths } from '@/lib/gap';
import { DELIVERED, MISSING, TAG_GREY } from '@/lib/palette';

interface CoverageBarProps {
  cell: Pick<Cell, 'need' | 'delivered' | 'promised'> & Partial<Cell>;
  height?: number;
  label?: string;
  /** Hide from assistive tech when the same numbers are already in text next to it. */
  decorative?: boolean;
  className?: string;
}

export function CoverageBar({ cell, height = 14, label, decorative = false, className }: CoverageBarProps) {
  const w = barWidths(cell);
  const noNeed = !cell.need;
  const a11y = decorative
    ? { 'aria-hidden': true as const }
    : { role: 'img' as const, 'aria-label': label ?? barLabel('Coverage', { itemCode: '', missing: 0, deliveredPct: 0, missingPct: 0, ...cell } as Cell) };
  return (
    <span
      className={className ? `grow-x ${className}` : 'grow-x'}
      style={{ display: 'flex', height, background: noNeed ? TAG_GREY : MISSING, minWidth: 0 }}
      {...a11y}
    >
      {!noNeed && (
        <>
          <span style={{ width: w.delivered, background: DELIVERED }} />
          <span style={{ width: w.promised, background: 'var(--hatch)' }} />
        </>
      )}
    </span>
  );
}
