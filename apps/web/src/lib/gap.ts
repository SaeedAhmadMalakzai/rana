// Gap arithmetic and the coverage colour scale. Gap = Need − Delivered − Promised.
// The server computes cells; these helpers only derive display values from them.
import type { Cell, Item } from './api/types';
import { capitalise, fmt, joinWords, numberWord } from './format';
import { CHART_MID, COVERED, DELIVERED_DARK, INK, M10, M25, M50, M75, MAP_NONE, NEED_RAMP, PAPER } from './palette';

/**
 * Nothing recorded (22 Nov 2026, accuracy pass): no delivery and no promise in any of these cells.
 * Pass an emergency's totals to ask it of the emergency; every page then shows the estimated need
 * only, never a gap, because ReliefLedger cannot say how much of the need was met elsewhere.
 */
export function isUnrecorded(cells: readonly Pick<Cell, 'delivered' | 'promised'>[]): boolean {
  return cells.every((c) => c.delivered === 0 && c.promised === 0);
}

/** Steps of the neutral need scale (the grey need ramp, never the missing orange). */
export type NeedStep = 1 | 2 | 3 | 4 | 5;

/**
 * Step for an estimated need compared with the largest one shown beside it (same thresholds as the
 * gap scale): up to 10 % of the largest · 25 % · 50 % · 75 % · more. Null when there is no need.
 */
export function needStep(value: number, max: number): NeedStep | null {
  if (!(value > 0) || !(max > 0)) return null;
  const f = value / max;
  if (f <= 0.1) return 1;
  if (f <= 0.25) return 2;
  if (f <= 0.5) return 3;
  if (f <= 0.75) return 4;
  return 5;
}

/** Fill for a need step (NEED_RAMP), or the map's "none" grey. */
export function needFill(step: NeedStep | null): string {
  return step ? NEED_RAMP[step - 1]! : MAP_NONE;
}

/** Legend rows of the need scale, darkest first, in shares of the largest need. */
export const NEED_LEGEND: readonly [string, string][] = [
  [NEED_RAMP[4], 'over 75%'],
  [NEED_RAMP[3], '50–75%'],
  [NEED_RAMP[2], '25–50%'],
  [NEED_RAMP[1], '10–25%'],
  [NEED_RAMP[0], 'up to 10%'],
];

/** Steps of the coverage scale (Foundations · Data colours). */
export type ScaleStep = 'none' | 'covered' | 'm10' | 'm25' | 'm50' | 'm75';

export const SCALE_COLOURS: Record<ScaleStep, { bg: string; fg: string }> = {
  none: { bg: PAPER, fg: CHART_MID },
  covered: { bg: COVERED, fg: DELIVERED_DARK },
  m10: { bg: M10, fg: INK },
  m25: { bg: M25, fg: INK },
  m50: { bg: M50, fg: INK },
  m75: { bg: M75, fg: PAPER },
};

/** Map fill for areas with no need in the selected item / not affected. */
export { MAP_NONE };

/** Missing over need as a fraction 0..1 (0 when need is 0). */
export function missingShare(c: Pick<Cell, 'need' | 'missing'>): number {
  if (!c.need) return 0;
  return Math.max(0, Math.min(1, c.missing / c.need));
}

/**
 * Scale step for a share of need still missing:
 * ≤10 % covered · ≤25 % · ≤50 % · ≤75 % · over 75 %.
 */
export function scaleStep(share: number | null): ScaleStep {
  if (share === null) return 'none';
  if (share <= 0.1) return 'covered';
  if (share <= 0.25) return 'm10';
  if (share <= 0.5) return 'm25';
  if (share <= 0.75) return 'm50';
  return 'm75';
}

/** Step for a cell; cells with no need are 'none'. */
export function cellStep(c: Cell | undefined): ScaleStep {
  if (!c || c.need <= 0) return 'none';
  return scaleStep(missingShare(c));
}

/** Chip on the home gap table: never "covered", lightest step is 10–25 %. */
export function chipStep(share: number): Exclude<ScaleStep, 'none' | 'covered'> {
  if (share > 0.75) return 'm75';
  if (share > 0.5) return 'm50';
  if (share > 0.25) return 'm25';
  return 'm10';
}

/** Rounded percentage used in labels ("30% delivered"), as drawn in the design. */
export function pct(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((100 * part) / whole);
}

/** Widths (in % of need, one decimal) for the delivered and promised segments of a bar. */
export function barWidths(c: Pick<Cell, 'need' | 'delivered' | 'promised'>): {
  delivered: string;
  promised: string;
} {
  if (!c.need) return { delivered: '0%', promised: '0%' };
  const d = Math.min(c.delivered, c.need);
  const p = Math.min(c.promised, Math.max(0, c.need - d));
  return {
    delivered: `${((100 * d) / c.need).toFixed(1)}%`,
    promised: `${((100 * p) / c.need).toFixed(1)}%`,
  };
}

/** Text alternative for a coverage bar. */
export function barLabel(name: string, c: Cell): string {
  if (!c.need) return `${name}: no need`;
  return `${name}: ${pct(c.delivered, c.need)}% delivered, ${pct(c.promised, c.need)}% promised, ${fmt(c.missing)} missing`;
}

/** Sum cells item by item. */
export function sumCells(cells: Cell[]): Cell {
  const need = cells.reduce((a, c) => a + c.need, 0);
  const delivered = cells.reduce((a, c) => a + c.delivered, 0);
  const promised = cells.reduce((a, c) => a + c.promised, 0);
  const missing = cells.reduce((a, c) => a + c.missing, 0);
  return {
    itemCode: '*',
    need,
    delivered,
    promised,
    missing,
    deliveredPct: need ? Math.floor((100 * delivered) / need) : 0,
    missingPct: need ? Math.floor((100 * missing) / need) : 0,
  };
}

export function cellFor(cells: Cell[], itemCode: string): Cell | undefined {
  return cells.find((c) => c.itemCode === itemCode);
}

/** How the coverage of an item reads in prose. */
export function coverageWord(c: Cell): string {
  if (!c.need) return 'not needed';
  const covered = (c.delivered + c.promised) / c.need;
  if (covered >= 0.9) return 'covered';
  if (covered >= 0.75) return 'mostly covered';
  if (covered >= 0.4) return 'half covered';
  return 'barely covered';
}

/** Plural unit label used after quantities ("of 6,340 tents"). */
export function unitPlural(unit: string, n = 2): string {
  if (n === 1) return unit;
  if (/(s|sh|ch|x)$/.test(unit)) return `${unit}es`;
  if (/[^aeiou]y$/.test(unit)) return `${unit.slice(0, -1)}ies`;
  if (unit.endsWith('family')) return unit.replace(/family$/, 'families');
  return `${unit}s`;
}

/** Item name in plural lower case for prose and quantities: "Family tent" → "family tents". */
export function itemPhrase(item: Pick<Item, 'name'>, quantity: number): string {
  const lower = item.name.charAt(0).toLowerCase() + item.name.slice(1);
  if (quantity === 1) return lower;
  // pluralise the head noun before any comma or bracket ("Food basket (1 month)")
  const m = /^([^,(]+?)(\s*[,(].*)?$/.exec(lower);
  const head = m?.[1] ?? lower;
  const tail = m?.[2] ?? '';
  if (/(cash|water|food)$/.test(head)) return lower;
  if (/s$/.test(head)) return lower;
  return `${unitPlural(head)}${tail}`;
}

/**
 * Item label in lists of several items, as the boards draw it (W01): plural, no bracketed detail,
 * cash by its short name. "Family tents", "Food baskets", "Cash".
 */
export function itemListLabel(item: Pick<Item, 'name' | 'shortName' | 'icon'>): string {
  if (item.icon === 'cash') return item.shortName;
  const plural = itemPhrase(item, 2).replace(/\s*\(.*\)\s*$/, '');
  return plural.charAt(0).toUpperCase() + plural.slice(1);
}

/** "120 family tents" / "cash to 90 families". */
export function quantityPhrase(item: Pick<Item, 'name' | 'icon'>, quantity: number): string {
  if (item.icon === 'cash') return `cash to ${fmt(quantity)} ${quantity === 1 ? 'family' : 'families'}`;
  return `${fmt(quantity)} ${itemPhrase(item, quantity)}`;
}

/** Items ordered by share missing, largest first (W02 "What is still missing"). */
export function byMissingShare<T extends { cell: Cell }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => missingShare(b.cell) - missingShare(a.cell));
}

export interface EmergencyLeadInput {
  day: number;
  items: { item: Item; cell: Cell }[];
  furthestBehind: string[];
  /** A closed emergency reads in the past tense, as of closing ("When it closed, …"). */
  closed?: boolean;
}

/**
 * The lead sentence of an emergency page, built from the data:
 * "Twelve days in, 3,833 families whose homes were destroyed have neither a tent nor a promise of one."
 * followed by the largest gaps, what is mostly covered and the districts furthest behind.
 * Only for an emergency with entries; an unrecorded one uses `unrecordedLead`.
 */
export function emergencyLead({ day, items, furthestBehind, closed = false }: EmergencyLeadInput): {
  strong: string | null;
  prefix: string;
  rest: string;
} {
  const prefix = closed ? 'when it closed, ' : day > 0 ? `${numberWord(day)} ${day === 1 ? 'day' : 'days'} in, ` : '';
  const [is, are, have] = closed ? ['was', 'were', 'had'] : ['is', 'are', 'have'];
  const tent = items.find((r) => r.item.icon === 'tent');
  const strong =
    tent && tent.cell.missing > 0
      ? `${fmt(tent.cell.missing)} families whose homes were destroyed ${have} neither a tent nor a promise of one`
      : null;
  const ranked = byMissingShare(items.filter((r) => r.cell.need > 0));
  const largest = ranked
    .filter((r) => missingShare(r.cell) > 0.25)
    .slice(0, 3)
    .map((r) => r.item.shortName.toLowerCase());
  const covered = ranked
    .filter((r) => missingShare(r.cell) <= 0.25)
    .map((r) => r.item.shortName.toLowerCase());
  const parts: string[] = [];
  if (largest.length) {
    parts.push(
      `${capitalise(joinWords(largest))} ${largest.length === 1 ? `${is} the largest gap` : `${are} the largest gaps`}.`,
    );
  }
  if (covered.length) {
    parts.push(`${capitalise(joinWords(covered))} ${covered.length === 1 ? is : are} mostly covered.`);
  }
  if (furthestBehind.length) {
    parts.push(
      `${joinWords(furthestBehind)} ${furthestBehind.length === 1 ? is : are} furthest behind.`,
    );
  }
  return { strong, prefix, rest: parts.join(' ') };
}

/** Items named after the tent in the lead of an unrecorded emergency. */
const LEAD_OTHER_ITEMS = 3;

/**
 * The lead of an emergency with no deliveries or promises recorded: the estimated need only, never a
 * shortfall. "An estimated 6,340 families whose homes were destroyed needed a tent. Other estimated
 * needs: 34,292 blankets, 8,573 food baskets and cash to 8,573 families."
 */
export function unrecordedLead({ items, closed }: { items: { item: Item; cell: Cell }[]; closed: boolean }): {
  strong: string | null;
  rest: string;
} {
  const withNeed = items.filter((r) => r.cell.need > 0);
  const tent = withNeed.find((r) => r.item.icon === 'tent');
  const strong = tent
    ? `An estimated ${fmt(tent.cell.need)} ${tent.cell.need === 1 ? 'family whose home was' : 'families whose homes were'} destroyed ${closed ? 'needed' : 'need'} a tent`
    : null;
  const others = withNeed
    .filter((r) => r !== tent)
    .sort((a, b) => b.cell.need - a.cell.need)
    .slice(0, LEAD_OTHER_ITEMS)
    .map((r) => quantityPhrase(r.item, r.cell.need));
  const rest = others.length ? `${tent ? 'Other estimated needs' : 'Estimated needs'}: ${joinWords(others)}.` : '';
  return { strong, rest };
}

/**
 * Overall shares for a district or village: the plain average of the per-item
 * percentages across items with need > 0 (design/NEW_SCREENS.md rule 4; not weighted,
 * so 4 blankets per family do not drown out the other items). Returns null when no need.
 */
export function overallShares(cells: Cell[]): { delivered: number; promised: number; missing: number } | null {
  const withNeed = cells.filter((c) => c.need > 0);
  if (!withNeed.length) return null;
  const avg = (f: (c: Cell) => number) => withNeed.reduce((a, c) => a + f(c), 0) / withNeed.length;
  return {
    delivered: avg((c) => Math.min(1, c.delivered / c.need)),
    promised: avg((c) => Math.min(1, c.promised / c.need)),
    missing: avg((c) => missingShare(c)),
  };
}
