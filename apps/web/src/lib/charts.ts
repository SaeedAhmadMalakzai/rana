// Small hand-drawn charts (22 Nov 2026): axis limits and labels; scales, the funding series and the
// line path since the later pass. Pure functions, unit tested.
import { fmt, fmtUsd, readableDates } from './format';

/** How a chart writes its figures: plain counts, whole US dollars, or percentages. */
export type ValueFormat = 'int' | 'usd' | 'pct';

/** The formatter for a chart's figures ("—" for no figure). */
export function valueFormat(format: ValueFormat): (n: number | null | undefined) => string {
  if (format === 'usd') return fmtUsd;
  if (format === 'pct') return (n) => (n === null || n === undefined || Number.isNaN(n) ? '—' : `${Math.round(n)}%`);
  return fmt;
}

/** A round top for the value axis and its ticks: 0, step, 2·step … ≥ max (1, 2 or 5 × 10ⁿ steps). */
export function niceTicks(max: number, count = 4): { top: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0) return { top: 1, ticks: [0, 1] };
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let t = 0; t <= top + step / 2; t += step) ticks.push(Math.round(t * 1e6) / 1e6);
  return { top, ticks };
}

/** Short axis labels: 1,500 → "1.5k", 2,000,000 → "2m"; dollars get a "$" ("$2m"), shares a "%". */
export function shortNumber(n: number, format: ValueFormat = 'int'): string {
  const a = Math.abs(n);
  const trim = (x: number) => x.toLocaleString('en', { maximumFractionDigits: 1 });
  const unit = format === 'usd' ? '$' : '';
  if (format === 'pct') return `${trim(n)}%`;
  if (a >= 1_000_000_000) return `${unit}${trim(n / 1_000_000_000)}bn`;
  if (a >= 1_000_000) return `${unit}${trim(n / 1_000_000)}m`;
  if (a >= 1_000) return `${unit}${trim(n / 1_000)}k`;
  return `${unit}${fmt(n)}`;
}

/** Share of the axis a value takes, 0–100 (for bar heights and widths). */
export function barPct(value: number | null | undefined, top: number): number {
  if (value === null || value === undefined || top <= 0 || value <= 0) return 0;
  return Math.min(100, Math.round((1000 * value) / top) / 10);
}

/** Share of a whole as a whole percentage, never NaN ("0%" of nothing). */
export function sharePct(part: number, whole: number): number {
  if (!whole || !Number.isFinite(part) || !Number.isFinite(whole)) return 0;
  return Math.round((100 * part) / whole);
}

// ---------------------------------------------------------------------------------------------
// Line chart: points over time
// ---------------------------------------------------------------------------------------------

export interface TimePoint {
  /** YYYY-MM-DD */
  date: string;
  value: number;
}

const DAY_MS = 86_400_000;
const dayOf = (date: string): number => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);

/** Each point's place on the plot, 0–100 % across (time) and up (value against `top`). */
export function linePoints(points: TimePoint[], top: number): { x: number; y: number }[] {
  if (!points.length) return [];
  const t0 = dayOf(points[0]!.date);
  const t1 = dayOf(points[points.length - 1]!.date);
  const span = Math.max(DAY_MS, t1 - t0);
  return points.map((p) => ({
    x: points.length === 1 ? 50 : Math.round((1000 * (dayOf(p.date) - t0)) / span) / 10,
    y: barPct(p.value, top),
  }));
}

/** SVG path (viewBox 0 0 100 100, y down) through the points as steps: the total holds until the next grant. */
export function stepPath(pts: { x: number; y: number }[]): string {
  if (!pts.length) return '';
  let d = `M${pts[0]!.x} ${100 - pts[0]!.y}`;
  for (let i = 1; i < pts.length; i++) d += `H${pts[i]!.x}V${100 - pts[i]!.y}`;
  return d;
}

/** The point nearest to a position across the plot (0–100), for the crosshair. */
export function nearestIndex(pts: { x: number }[], x: number): number {
  let best = 0;
  for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i]!.x - x) < Math.abs(pts[best]!.x - x)) best = i;
  return best;
}

// ---------------------------------------------------------------------------------------------
// Funding (OCHA FTS flows of one emergency)
// ---------------------------------------------------------------------------------------------

export interface FlowLike {
  date: string;
  amountUsd: number;
  sectors: string[];
  donor: string;
  /** FTS boundary: only "incoming" flows count towards the funded total. */
  boundary?: string;
}

/** Flows counted in the funded total: incoming ones (flows without a boundary count too, as older answers had none). */
export const countedFlows = <T extends FlowLike>(flows: T[]): T[] => flows.filter((f) => (f.boundary ?? 'incoming') === 'incoming' && f.amountUsd > 0);

/** The rule ReliefLedger used when it matched FTS flows to an emergency (the seed's public-record match). */
export const FLOW_MATCH_RULE =
  'Rana matches OCHA FTS flows to an emergency itself: by keywords in the flow description or FTS emergency name, dated within a window after the event. It is not an official FTS attribution.';

/**
 * How the flows were matched, for the note beside the funded total: the stored rule when the API
 * sends one ("FTS description matches kunar/earthquake; dated 2025-08-31 to 2026-02-28", dates
 * written the site's way), else the fixed sentence above.
 */
export function flowMatchNote(flows: readonly { matchedBy?: string | null }[]): string {
  const rule = flows.find((f) => typeof f.matchedBy === 'string' && f.matchedBy.trim())?.matchedBy?.trim();
  if (!rule) return FLOW_MATCH_RULE;
  return `How Rana matched these flows: ${readableDates(rule)}. It is not an official FTS attribution.`;
}

/** Funding received to date: one point per day with a grant, the running total in whole dollars. */
export function cumulativeByDay(flows: FlowLike[]): (TimePoint & { added: number; grants: number })[] {
  const byDay = new Map<string, { added: number; grants: number }>();
  for (const f of countedFlows(flows)) {
    const d = f.date.slice(0, 10);
    const cur = byDay.get(d) ?? { added: 0, grants: 0 };
    byDay.set(d, { added: cur.added + f.amountUsd, grants: cur.grants + 1 });
  }
  let run = 0;
  return [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, v]) => {
      run += v.added;
      return { date, value: run, added: v.added, grants: v.grants };
    });
}

/**
 * Funding by the sector named on each grant. A grant that names several sectors is counted once,
 * under "Several sectors", and one that names none under "Sector not given": nothing is split or
 * counted twice, so the rows add up to the funded total.
 */
export function fundingBySector(flows: FlowLike[]): { sector: string; amountUsd: number; grants: number }[] {
  const by = new Map<string, { amountUsd: number; grants: number }>();
  for (const f of countedFlows(flows)) {
    const key = f.sectors.length === 0 ? 'Sector not given' : f.sectors.length > 1 ? 'Several sectors' : f.sectors[0]!;
    const cur = by.get(key) ?? { amountUsd: 0, grants: 0 };
    by.set(key, { amountUsd: cur.amountUsd + f.amountUsd, grants: cur.grants + 1 });
  }
  return [...by.entries()].map(([sector, v]) => ({ sector, ...v })).sort((a, b) => b.amountUsd - a.amountUsd || a.sector.localeCompare(b.sector));
}

/** The largest rows, then everything else added up as one "others" row (kept last). */
export function topWithRest<T>(rows: T[], n: number, value: (r: T) => number, rest: (sum: number, count: number) => T): T[] {
  if (rows.length <= n + 1) return rows;
  const tail = rows.slice(n);
  return [...rows.slice(0, n), rest(tail.reduce((a, r) => a + value(r), 0), tail.length)];
}

// ---------------------------------------------------------------------------------------------
// Disasters per year (OCHA incident counts by hazard)
// ---------------------------------------------------------------------------------------------

/** Incidents per year in three groups (the home page's colours): floods, earthquakes, everything else. Years without one are 0. */
export function incidentYears(counted: { year: number; hazard: string; count: number }[]): { year: number; flood: number; earthquake: number; other: number }[] {
  if (!counted.length) return [];
  const from = Math.min(...counted.map((h) => h.year));
  const to = Math.max(...counted.map((h) => h.year));
  const years = Array.from({ length: to - from + 1 }, (_, i) => ({ year: from + i, flood: 0, earthquake: 0, other: 0 }));
  for (const h of counted) {
    const y = years[h.year - from]!;
    if (h.hazard === 'flood') y.flood += h.count;
    else if (h.hazard === 'earthquake') y.earthquake += h.count;
    else y.other += h.count;
  }
  return years;
}
