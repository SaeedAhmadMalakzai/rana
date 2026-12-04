/**
 * Pre-2026 district codes (the 401 districts most sources still report) to the 457
 * districts of the 2026 boundaries. Pure functions, unit-tested; the seed uses them for
 * the needs (JIAF) and 3W presence tables.
 *
 * The COD-AB gives each 2026 district the code of the old district it came from
 * (districts.pcode_pre_2026). Two codes that sources use are not in that list:
 * - AF2116 Sharak-e-Hayratan: no 2026 district names it as its old district. The town of
 *   Hairatan lies inside 2026 Kaldar (AF2113), and Kaldar's 2027 population (56,152) takes
 *   in both old Kaldar (30,382) and Hayratan (13,555), so it is read as Kaldar.
 * - AF2110 Khulm: the 3W and older OCHA files give Khulm this Balkh code; the 401-district
 *   COD and the 2026 boundaries code Khulm AF2008 (Samangan).
 * Codes AF2506 and AF2507 swapped places between the old and new lists (Gizab and
 * Chinarto); the crosswalk handles that because it goes by the old code, never by the
 * new code that happens to be equal.
 */

/** Old codes missing from the COD-AB crosswalk, read as another old code. */
export const OLD_CODE_ALIASES: Readonly<Record<string, string>> = {
  AF2116: 'AF2113',
  AF2110: 'AF2008',
};

export interface CrosswalkDistrict {
  pcode: string;
  pcodePre2026: string | null;
  population: number;
}

export interface CrosswalkPart {
  pcode: string;
  /** 2027 population, used to share counts between the parts of a split district. */
  weight: number;
}

export type Crosswalk = ReadonlyMap<string, readonly CrosswalkPart[]>;

export function buildCrosswalk(districts: readonly CrosswalkDistrict[], aliases: Readonly<Record<string, string>> = OLD_CODE_ALIASES): Crosswalk {
  const map = new Map<string, CrosswalkPart[]>();
  for (const d of districts) {
    if (!d.pcodePre2026) continue;
    map.set(d.pcodePre2026, [...(map.get(d.pcodePre2026) ?? []), { pcode: d.pcode, weight: Math.max(0, d.population) }]);
  }
  for (const parts of map.values()) parts.sort((a, b) => a.pcode.localeCompare(b.pcode));
  for (const [from, to] of Object.entries(aliases)) {
    const target = map.get(to);
    if (!map.has(from) && target) map.set(from, target);
  }
  return map;
}

/**
 * Splits a whole number between weights so the parts add up to it exactly
 * (largest remainder; ties go to the earlier index). Equal parts when every weight is 0.
 */
export function splitInteger(value: number, weights: readonly number[]): number[] {
  if (!weights.length) return [];
  const total = weights.reduce((s, w) => s + w, 0);
  const shares = total > 0 ? weights.map((w) => (value * w) / total) : weights.map(() => value / weights.length);
  const parts = shares.map((s) => Math.floor(s));
  let left = value - parts.reduce((s, p) => s + p, 0);
  const order = shares.map((s, i) => ({ i, rem: s - Math.floor(s) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i]! += 1;
    left -= 1;
  }
  return parts;
}

export type NeedsBasis = 'same' | 'split' | 'merged';

export interface OldNeedsRow {
  pcodePre2026: string;
  /** Sector (or 'overall') to people in need; null when the source has no figure. */
  pin: Record<string, number | null>;
  /** Sector (or 'overall') to severity 1–5; null when the source has no figure. */
  severity: Record<string, number | null>;
}

export interface NewNeedsRow {
  pcode: string;
  sector: string;
  pin: number | null;
  severity: number | null;
  basis: NeedsBasis;
  sourcePcodes: string[];
}

/**
 * People in need move to the 2026 districts: a split old district shares its figure by 2027
 * population; districts made from several old ones add them up. Severity is a phase, not a
 * count: each part keeps its old district's phase, and a merged district takes the highest.
 */
export function needsToNewDistricts(rows: readonly OldNeedsRow[], crosswalk: Crosswalk): { rows: NewNeedsRow[]; unmapped: string[] } {
  const acc = new Map<string, { pin: Map<string, number | null>; severity: Map<string, number | null>; sources: Set<string>; split: boolean }>();
  const unmapped: string[] = [];
  for (const r of rows) {
    const parts = crosswalk.get(r.pcodePre2026);
    if (!parts?.length) {
      unmapped.push(r.pcodePre2026);
      continue;
    }
    const pinShares = new Map<string, number[] | null>();
    for (const [sector, v] of Object.entries(r.pin)) pinShares.set(sector, v === null ? null : splitInteger(v, parts.map((p) => p.weight)));
    parts.forEach((part, i) => {
      const a = acc.get(part.pcode) ?? { pin: new Map(), severity: new Map(), sources: new Set<string>(), split: false };
      a.sources.add(r.pcodePre2026);
      a.split ||= parts.length > 1;
      for (const [sector, shares] of pinShares) {
        const prev = a.pin.get(sector) ?? null;
        const add = shares === null ? null : shares[i]!;
        a.pin.set(sector, prev === null ? add : add === null ? prev : prev + add);
      }
      for (const [sector, v] of Object.entries(r.severity)) {
        const prev = a.severity.get(sector) ?? null;
        a.severity.set(sector, prev === null ? v : v === null ? prev : Math.max(prev, v));
      }
      acc.set(part.pcode, a);
    });
  }
  const out: NewNeedsRow[] = [];
  for (const [pcode, a] of [...acc].sort(([x], [y]) => x.localeCompare(y))) {
    const basis: NeedsBasis = a.sources.size > 1 ? 'merged' : a.split ? 'split' : 'same';
    const sectors = [...new Set([...a.pin.keys(), ...a.severity.keys()])].sort();
    for (const sector of sectors) {
      out.push({ pcode, sector, pin: a.pin.get(sector) ?? null, severity: a.severity.get(sector) ?? null, basis, sourcePcodes: [...a.sources].sort() });
    }
  }
  return { rows: out, unmapped: [...new Set(unmapped)].sort() };
}

export interface OldCountsRow {
  pcodePre2026: string;
  /** Any label (for example "idp_arrivals|2024") to a count of people; null when the source has none. */
  counts: Record<string, number | null>;
}

export interface NewCountsRow {
  pcode: string;
  key: string;
  value: number;
  basis: NeedsBasis;
  sourcePcodes: string[];
}

/**
 * Counts of people move like people in need: a split old district shares each count by 2027
 * population (the parts add up exactly), and a district made from several old ones adds them up.
 * Counts the source does not have stay out.
 */
export function countsToNewDistricts(rows: readonly OldCountsRow[], crosswalk: Crosswalk): { rows: NewCountsRow[]; unmapped: string[] } {
  const { rows: moved, unmapped } = needsToNewDistricts(
    rows.map((r) => ({ pcodePre2026: r.pcodePre2026, pin: r.counts, severity: {} })),
    crosswalk,
  );
  return {
    rows: moved.filter((r) => r.pin !== null).map((r) => ({ pcode: r.pcode, key: r.sector, value: r.pin!, basis: r.basis, sourcePcodes: r.sourcePcodes })),
    unmapped,
  };
}

const QUARTER = /^\d{4}Q[1-4]$/;

export interface OldPresenceRow {
  orgId: string;
  pcodePre2026: string;
  sector: string;
  firstQuarter: string;
  lastQuarter: string;
  quarters: number;
}

export interface NewPresenceRow {
  orgId: string;
  pcode: string;
  sector: string;
  firstQuarter: string;
  lastQuarter: string;
  quarters: number;
  sourcePcodes: string[];
  /** The reported district is now split into several; the organisation may work in only some. */
  shared: boolean;
}

/** 3W presence moves to every 2026 district of the reported old district; duplicates are combined. */
export function presenceToNewDistricts(rows: readonly OldPresenceRow[], crosswalk: Crosswalk): { rows: NewPresenceRow[]; unmapped: string[] } {
  const acc = new Map<string, NewPresenceRow>();
  const unmapped: string[] = [];
  for (const r of rows) {
    if (!QUARTER.test(r.firstQuarter) || !QUARTER.test(r.lastQuarter)) throw new Error(`presence: bad quarter ${r.firstQuarter}–${r.lastQuarter}`);
    const parts = crosswalk.get(r.pcodePre2026);
    if (!parts?.length) {
      unmapped.push(r.pcodePre2026);
      continue;
    }
    for (const part of parts) {
      const key = `${r.orgId}|${part.pcode}|${r.sector}`;
      const prev = acc.get(key);
      if (!prev) {
        acc.set(key, { orgId: r.orgId, pcode: part.pcode, sector: r.sector, firstQuarter: r.firstQuarter, lastQuarter: r.lastQuarter, quarters: r.quarters, sourcePcodes: [r.pcodePre2026], shared: parts.length > 1 });
        continue;
      }
      prev.firstQuarter = prev.firstQuarter < r.firstQuarter ? prev.firstQuarter : r.firstQuarter;
      prev.lastQuarter = prev.lastQuarter > r.lastQuarter ? prev.lastQuarter : r.lastQuarter;
      prev.quarters = Math.max(prev.quarters, r.quarters);
      prev.sourcePcodes = [...new Set([...prev.sourcePcodes, r.pcodePre2026])].sort();
      prev.shared ||= parts.length > 1;
    }
  }
  return { rows: [...acc.values()], unmapped: [...new Set(unmapped)].sort() };
}
