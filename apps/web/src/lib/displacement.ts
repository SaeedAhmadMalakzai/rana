// Labels and table shapes for the displacement figures (IOM DTM, IDMC), 2026-11-21.
// These figures use IOM's own geography and method and are never added to the ledger figures.
import type { DisplacementCategory, DisplacementFigure, DisplacementRound } from './api/types';
import { fmt } from './format';

export const DISPLACEMENT_LABEL: Record<DisplacementCategory, string> = {
  returns_from_abroad: 'Came back from abroad',
  idp_arrivals: 'Displaced people who arrived',
  idp_returns: 'Displaced people who returned home',
  idp_departures: 'People who fled',
  out_migrants: 'Moved abroad',
};

/** Row order in every table: returns from abroad first (the largest movement since 2023). */
export const DISPLACEMENT_ORDER: DisplacementCategory[] = ['returns_from_abroad', 'idp_arrivals', 'idp_returns', 'idp_departures', 'out_migrants'];

/** "2012-2018" → "2012–2018", "total" → "Total", a year as it is. */
export function periodLabel(p: string): string {
  if (p === 'total') return 'Total';
  return p.replace('-', '–');
}

/** Spans and years in time order (by their first year, a span before a year it starts in), "total" last. */
export function comparePeriods(a: string, b: string): number {
  if (a === b) return 0;
  if (a === 'total') return 1;
  if (b === 'total') return -1;
  const ya = Number(a.slice(0, 4));
  const yb = Number(b.slice(0, 4));
  if (ya !== yb) return ya - yb;
  return b.length - a.length;
}

/** A figure as text: "under 5" for 1 to 4 people (not published), "—" when there is none. */
export function figureText(f: DisplacementFigure | undefined): string {
  if (!f) return '—';
  if (f.suppressed) return 'under 5';
  return fmt(f.people);
}

export interface RoundTable {
  periods: string[];
  rows: { category: DisplacementCategory; label: string; cells: (DisplacementFigure | undefined)[] }[];
}

/** One round as a table: a row per category present, a column per period (time order, total last). */
export function roundTable(round: DisplacementRound): RoundTable {
  const periods = [...new Set(round.figures.map((f) => f.period))].sort(comparePeriods);
  const rows = DISPLACEMENT_ORDER.filter((c) => round.figures.some((f) => f.category === c)).map((category) => ({
    category,
    label: DISPLACEMENT_LABEL[category],
    cells: periods.map((p) => round.figures.find((f) => f.category === category && f.period === p)),
  }));
  return { periods, rows };
}

/** How IOM's district became this one: the same district, a share of a split one, or several added up. */
export function basisNote(round: Pick<DisplacementRound, 'basis' | 'sourcePcodes'>): string {
  const codes = round.sourcePcodes.join(', ');
  if (round.basis === 'split') return `A share of IOM's district ${codes}, which is now split: shared by 2027 population.`;
  if (round.basis === 'merged') return `IOM's districts ${codes} added up: they now form this district.`;
  return `IOM's district ${codes}.`;
}
