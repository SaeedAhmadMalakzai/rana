// Counting figures (22 Nov 2026): the text of a figure part-way through its count. Pure, unit tested.
import { fmt, fmtCompact } from './format';

export type CountFormat = 'int' | 'compact' | 'pct' | 'pct1';

/** Ease-out (cubic): fast at first, settling on the final figure. */
export function easeOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - (1 - x) ** 3;
}

/** The figure at time t (0 to 1) of the count, formatted; t = 1 gives the exact final text. */
export function countFrame(value: number, t: number, format: CountFormat): string {
  const v = t >= 1 ? value : value * easeOut(t);
  if (format === 'pct') return `${Math.round(v)}%`;
  if (format === 'pct1') return `${v.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  if (format === 'compact') return t >= 1 ? fmtCompact(value) : fmtCompact(Math.round(v));
  return fmt(Math.round(v));
}

/** Time after the page starts loading within which a figure on screen may still count up from 0. */
export const LOAD_COUNT_WINDOW_MS = 1000;

/**
 * Whether a figure already on screen counts up: only when the page became interactive soon after it
 * started loading, or when it was opened by a link inside the site (nothing painted the final figure
 * first). Otherwise the final figure, already readable, stays still.
 */
export function countsOnScreen(sinceLoadMs: number, clientMount: boolean): boolean {
  return clientMount || sinceLoadMs <= LOAD_COUNT_WINDOW_MS;
}
