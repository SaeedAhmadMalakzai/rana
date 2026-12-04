/**
 * Gap = Need − Delivered − Promised, per item and area.
 * Every number on a coverage screen is computed by these pure functions;
 * SQL only supplies raw figures and sums. See docs/API_CONTRACT.md "Need calculation".
 */

export type NeedRule =
  | 'per_family'
  | 'per_person'
  | 'per_destroyed_home'
  | 'per_damaged_home'
  | 'per_destroyed_home_person'
  | 'service';

export interface Figures {
  families: number;
  people: number;
  homesDestroyed: number;
  homesDamaged: number;
}

export interface Cell {
  itemCode: string;
  need: number;
  delivered: number;
  promised: number;
  missing: number;
  deliveredPct: number;
  missingPct: number;
}

export interface GridItemRule {
  code: string;
  needRule: NeedRule;
  needFactor: number;
}

/** People living in one home, used by `per_destroyed_home_person`. */
export const PEOPLE_PER_HOME = 7;

const nonNeg = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

export function needFor(f: Figures, rule: NeedRule, factor: number): number {
  const k = nonNeg(factor);
  switch (rule) {
    case 'per_family':
      return nonNeg(f.families) * k;
    case 'per_person':
      return nonNeg(f.people) * k;
    case 'per_destroyed_home':
      return nonNeg(f.homesDestroyed) * k;
    case 'per_damaged_home':
      return nonNeg(f.homesDamaged) * k;
    case 'per_destroyed_home_person':
      return nonNeg(f.homesDestroyed) * PEOPLE_PER_HOME * k;
    case 'service':
      return 0;
  }
}

/** District need is never below the sum of its places' need (accepted place assessments). */
export function areaNeed(district: Figures, places: Figures[], rule: NeedRule, factor: number): number {
  const own = needFor(district, rule, factor);
  const fromPlaces = places.reduce((s, p) => s + needFor(p, rule, factor), 0);
  return Math.max(own, fromPlaces);
}

/** What is still promised on one pledge: quantity minus what was delivered against it, never below 0. */
export function pledgeRemaining(quantity: number, deliveredAgainst: number): number {
  return Math.max(0, nonNeg(quantity) - nonNeg(deliveredAgainst));
}

/** floor(100·part/whole), 0 when whole is 0, clamped to 0..100. */
export function pct(part: number, whole: number): number {
  if (!(whole > 0)) return 0;
  return Math.min(100, Math.max(0, Math.floor((100 * part) / whole)));
}

export function makeCell(itemCode: string, need: number, delivered: number, promised: number): Cell {
  const n = nonNeg(need);
  const d = nonNeg(delivered);
  const p = nonNeg(promised);
  const missing = Math.max(0, n - d - p);
  return { itemCode, need: n, delivered: d, promised: p, missing, deliveredPct: pct(d, n), missingPct: pct(missing, n) };
}

/**
 * Totals across areas. Missing is the sum of each area's (already floored)
 * missing: extra deliveries in one district never hide a gap in another.
 */
export function sumCells(itemCodes: string[], rows: Cell[][]): Cell[] {
  return itemCodes.map((code) => {
    let need = 0;
    let delivered = 0;
    let promised = 0;
    let missing = 0;
    for (const row of rows) {
      const c = row.find((x) => x.itemCode === code);
      if (!c) continue;
      need += c.need;
      delivered += c.delivered;
      promised += c.promised;
      missing += c.missing;
    }
    return { itemCode: code, need, delivered, promised, missing, deliveredPct: pct(delivered, need), missingPct: pct(missing, need) };
  });
}

/** A village cell after the district cap (A-14): `coveredInDistrict` is the part of its gap covered by district-level aid. */
export interface PlaceCell extends Cell {
  coveredInDistrict: number;
}

/**
 * Keeps village gaps consistent with their district (A-14). Deliveries and promises
 * recorded for a district without a village, and surplus at one village, count for
 * the district's villages in proportion to their gaps: when the villages' missing adds
 * up to more than the district's missing for an item, each village's missing is scaled
 * down (rounded down), so the sum never exceeds the district's missing.
 */
export function capPlaceMissing(districtMissing: number, places: Cell[]): PlaceCell[] {
  const sum = places.reduce((s, c) => s + c.missing, 0);
  if (sum <= districtMissing) return places.map((c) => ({ ...c, coveredInDistrict: 0 }));
  return places.map((c) => {
    const missing = Math.floor((c.missing * Math.max(0, districtMissing)) / sum);
    return { ...c, missing, missingPct: pct(missing, c.need), coveredInDistrict: c.missing - missing };
  });
}

/** Share of all need that is missing, weighted by need (Σ missing / Σ need). Kept for exports; the contract v1.1 overall % is meanPct. */
export function weightedMissingPct(cells: Cell[]): number {
  const need = cells.reduce((s, c) => s + c.need, 0);
  const missing = cells.reduce((s, c) => s + c.missing, 0);
  return pct(missing, need);
}

/**
 * Contract v1.1 rule 1: the overall % for a district or place is the mean of
 * the per-item percentages over grid items with need > 0 (not weighted by
 * quantity, so 4 blankets per family do not drown out the other items).
 * The mean is taken over the exact per-item shares and then rounded down,
 * which gives Noorgal 58% missing and 37% delivered as on the design boards.
 * 0 when no item has need.
 */
export function meanPct(cells: Cell[], field: 'missingPct' | 'deliveredPct'): number {
  const withNeed = cells.filter((c) => c.need > 0);
  if (!withNeed.length) return 0;
  const share = (c: Cell): number => Math.min(1, (field === 'missingPct' ? c.missing : c.delivered) / c.need);
  const mean = withNeed.reduce((s, c) => s + share(c), 0) / withNeed.length;
  return Math.max(0, Math.min(100, Math.floor(mean * 100 + 1e-9)));
}

export const ZERO_FIGURES: Figures = { families: 0, people: 0, homesDestroyed: 0, homesDamaged: 0 };

/** A seasonal need factor, e.g. 6 blankets per family from November to March. Dates are 'MM-DD'. */
export interface SeasonRule {
  from: string;
  to: string;
  needFactor: number;
}

/**
 * The need factor that applies on `monthDay` ('MM-DD'): the first season rule
 * whose window contains the day (windows may wrap over the new year), else
 * the item's base factor.
 */
export function seasonalFactor(base: number, season: SeasonRule[] | null | undefined, monthDay: string): number {
  for (const r of season ?? []) {
    const inside = r.from <= r.to ? monthDay >= r.from && monthDay <= r.to : monthDay >= r.from || monthDay <= r.to;
    if (inside) return r.needFactor;
  }
  return base;
}
