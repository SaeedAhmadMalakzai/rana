// Derived values for an emergency page (W02) and the district page (W03).
import type { Cell, EmergencySummary, GridRow, Item } from './api/types';
import { fmt, joinWords, numberWord } from './format';
import { MAP_NONE, SCALE_COLOURS, cellFor, cellStep, isUnrecorded, missingShare, needFill, needStep, overallShares, quantityPhrase, scaleStep } from './gap';
import { featureAt, lonLatCentroids, type GeoCollection } from './geo';
import { CHART_MID, FLOOD, GRAPHITE, INK } from './palette';

/** Districts to name in "… are furthest behind": the two with the largest overall missing share
 *  among districts holding at least 5 % of the families, listed largest first by families. */
export function furthestBehind(rows: GridRow[], totalFamilies: number): string[] {
  const big = rows.filter((r) => totalFamilies > 0 && r.families / totalFamilies >= 0.05);
  const ranked = big
    .map((r) => ({ r, share: overallShares(r.cells)?.missing ?? 0 }))
    .sort((a, b) => b.share - a.share)
    .slice(0, 2)
    .map((x) => x.r);
  return ranked.sort((a, b) => b.families - a.families).map((r) => r.districtName);
}

export interface MapModeData {
  id: string;
  label: string;
  fills: Record<string, string>;
  shares: Record<string, number>;
  /** Hover text after the district name; without it the map says "N% missing". */
  notes?: Record<string, string>;
}

/**
 * Map colouring: "All items" uses the plain average of per-item shares (NEW_SCREENS rule 4).
 * With nothing recorded (`unrecorded`) the map shows the estimated need instead, in the grey need
 * ramp: all items by families affected, an item by its need, each against the largest district.
 */
export function mapModes(rows: GridRow[], items: Item[], unrecorded = false): MapModeData[] {
  const chips = (['tent', 'food', 'cash'] as const)
    .map((icon) => items.find((i) => i.icon === icon))
    .filter((i): i is Item => !!i);
  if (unrecorded) return needModes(rows, chips);
  const all: MapModeData = { id: 'all', label: 'All items', fills: {}, shares: {} };
  for (const r of rows) {
    const o = overallShares(r.cells);
    if (!o) continue;
    all.fills[r.districtPcode] = SCALE_COLOURS[scaleStep(o.missing)].bg;
    all.shares[r.districtPcode] = Math.round(o.missing * 100);
  }
  const modes = [all];
  for (const item of chips) {
    const m: MapModeData = { id: item.code, label: pluralShort(item), fills: {}, shares: {} };
    for (const r of rows) {
      const c = cellFor(r.cells, item.code);
      if (!c || c.need <= 0) continue;
      m.fills[r.districtPcode] = SCALE_COLOURS[cellStep(c)].bg;
      m.shares[r.districtPcode] = Math.round(missingShare(c) * 100);
    }
    modes.push(m);
  }
  return modes;
}

/** The need modes of an unrecorded emergency: `shares` hold each district's step in % of the largest. */
function needModes(rows: GridRow[], chips: Item[]): MapModeData[] {
  const all: MapModeData = { id: 'all', label: 'All items', fills: {}, shares: {}, notes: {} };
  const maxFamilies = Math.max(0, ...rows.map((r) => r.families));
  for (const r of rows) {
    if (r.families <= 0) continue;
    all.fills[r.districtPcode] = needFill(needStep(r.families, maxFamilies));
    all.shares[r.districtPcode] = Math.round((100 * r.families) / maxFamilies);
    all.notes![r.districtPcode] = `${fmt(r.families)} ${r.families === 1 ? 'family' : 'families'} affected`;
  }
  const modes = [all];
  for (const item of chips) {
    const m: MapModeData = { id: item.code, label: pluralShort(item), fills: {}, shares: {}, notes: {} };
    const max = Math.max(0, ...rows.map((r) => cellFor(r.cells, item.code)?.need ?? 0));
    for (const r of rows) {
      const c = cellFor(r.cells, item.code);
      if (!c || c.need <= 0) continue;
      m.fills[r.districtPcode] = needFill(needStep(c.need, max));
      m.shares[r.districtPcode] = Math.round((100 * c.need) / max);
      m.notes![r.districtPcode] = `${quantityPhrase(item, c.need)} needed`;
    }
    modes.push(m);
  }
  return modes;
}

/** Chip label for an item: "Tents", "Food", "Cash". */
export function pluralShort(item: Pick<Item, 'shortName' | 'icon'>): string {
  if (item.icon === 'food' || item.icon === 'cash' || item.icon === 'water' || item.icon === 'health') return item.shortName;
  return /s$/.test(item.shortName) ? item.shortName : `${item.shortName}s`;
}

/** Label the districts the design labels: 60+ families, plus provincial centres (pcode ending 01). */
export function mapLabelIds(rows: GridRow[]): string[] {
  return rows.filter((r) => r.families >= 60 || r.districtPcode.endsWith('01')).map((r) => r.districtPcode);
}

/**
 * Text for one grid cell: missing count (or "Covered") and the share delivered. With nothing recorded
 * for the emergency (`unrecorded`), the estimated need and "needed": never a share delivered.
 */
export function gridCellText(c: Cell | undefined, unrecorded = false): { top: string; sub: string } {
  if (!c || c.need <= 0) return { top: '—', sub: 'no need' };
  if (unrecorded) return { top: fmt(c.need), sub: 'needed' };
  const top = c.missing === 0 && cellStep(c) === 'covered' ? 'Covered' : c.missing.toLocaleString('en-US');
  return { top, sub: `${Math.round((100 * c.delivered) / c.need)}% delivered` };
}

/** Class of a grid cell: the gap scale (s-*), or the need scale (n-1…n-5) when nothing is recorded. */
export function gridCellClass(c: Cell | undefined, unrecorded: boolean, maxNeed: number): string {
  if (!unrecorded) return `s-${cellStep(c)}`;
  const step = c ? needStep(c.need, maxNeed) : null;
  return step ? `n-${step}` : 's-none';
}

/**
 * The day an emergency closed (YYYY-MM-DD): the API counts `day` up to the closing day for a closed
 * emergency, so it is the start plus that many days. Null for an open one.
 */
export function closedOn(e: Pick<EmergencySummary, 'status' | 'startedOn' | 'day'>): string | null {
  if (e.status !== 'closed' || typeof e.day !== 'number' || !Number.isFinite(e.day)) return null;
  const start = Date.parse(`${e.startedOn}T00:00:00Z`);
  if (Number.isNaN(start)) return null;
  return new Date(start + e.day * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The closing day to print next to the start date. Null when nothing is recorded: such an emergency is
 * a past disaster taken from public records, and its closing date is an import convention, not an
 * event. "31 Aug 2025 to 28 Feb 2026" would read as a disaster that lasted six months.
 */
export function responseEnd(e: Pick<EmergencySummary, 'status' | 'startedOn' | 'day' | 'totals'>): string | null {
  return isUnrecorded(e.totals) ? null : closedOn(e);
}

const IMPORT_NOTE = /\s*Imported from public records:[^.]*\.\s*$/;

/** An emergency's description without the import note, which the page states in its own callout. */
export function eventSummary(description: string | null | undefined): string {
  return (description ?? '').replace(IMPORT_NOTE, '').trim();
}

/**
 * Where the epicentre lies: "in Noorgal, Kunar" when a district outline contains the point,
 * else "near …" the district whose centre is closest. Null without a point or districts.
 */
export function epicentreText(
  epi: { lon: number; lat: number } | null | undefined,
  geo: GeoCollection | null | undefined,
  rows: Pick<GridRow, 'districtPcode' | 'districtName' | 'provinceName'>[],
): string | null {
  if (!epi) return null;
  const byPcode = new Map(rows.map((r) => [r.districtPcode, r]));
  const hit = geo ? featureAt(geo, epi.lon, epi.lat) : null;
  if (hit) {
    const pcode = String(hit.properties?.pcode ?? '');
    const r = byPcode.get(pcode);
    const name = r?.districtName ?? (typeof hit.properties?.name === 'string' ? hit.properties.name : null);
    if (name) return `in ${name}${r ? `, ${r.provinceName}` : ''}`;
  }
  const centroids = geo ? lonLatCentroids(geo) : {};
  let best: { r: (typeof rows)[number]; d: number } | null = null;
  for (const r of rows) {
    const c = centroids[r.districtPcode];
    if (!c) continue;
    const d = (c[0] - epi.lon) ** 2 + (c[1] - epi.lat) ** 2;
    if (!best || d < best.d) best = { r, d };
  }
  return best ? `near ${best.r.districtName}, ${best.r.provinceName}` : null;
}

/** "under 25 families each" for the hidden smaller districts. */
export function underFamilies(hidden: GridRow[]): number {
  const max = Math.max(0, ...hidden.map((r) => r.families));
  return Math.ceil((max + 1) / 5) * 5;
}

export { MAP_NONE };

/** URL value for an item on the phone grid (W23 "?item=tent"): its icon when unique, else its code. */
export function itemParam(items: Pick<Item, 'code' | 'icon'>[], item: Pick<Item, 'code' | 'icon'>): string {
  const sameIcon = items.filter((i) => i.icon === item.icon).length;
  return sameIcon === 1 ? item.icon : item.code;
}

/** The item a phone grid shows: the one named in ?item= (icon or code), else the first. */
export function pickItem<T extends Pick<Item, 'code' | 'icon'>>(items: T[], param: string | undefined): T | undefined {
  if (param) {
    const p = param.toLowerCase();
    const hit = items.find((i) => itemParam(items, i).toLowerCase() === p) ?? items.find((i) => i.code.toLowerCase() === p);
    if (hit) return hit;
  }
  return items[0];
}

/** Recent emergencies listed on the home page when none is active. */
export const RECENT_SHOWN = 3;

/** The most recent closed emergencies, newest first. */
export function recentClosed<T extends Pick<EmergencySummary, 'status' | 'startedOn'>>(list: T[], n = RECENT_SHOWN): T[] {
  return list
    .filter((e) => e.status === 'closed')
    .sort((a, b) => (a.startedOn < b.startedOn ? 1 : a.startedOn > b.startedOn ? -1 : 0))
    .slice(0, n);
}

/** Tones for the recent emergencies on the home map: the hazard's chart colour first, never the gap orange. */
const RECENT_TONES: Record<'flood' | 'other', readonly string[]> = {
  flood: [FLOOD, GRAPHITE, CHART_MID],
  other: [GRAPHITE, CHART_MID, INK],
};

/**
 * Provinces of the recent emergencies on the country map, with a legend naming each one. Where two
 * overlap, the one with fewer provinces is drawn on top so every emergency stays visible.
 */
export function recentMap(
  recent: Pick<EmergencySummary, 'slug' | 'title' | 'hazard' | 'provinces'>[],
  provinceCodes: Map<string, string>,
): { fills: Record<string, string>; legend: { colour: string; label: string }[]; alt: string } {
  const used = new Set<string>();
  const tones = recent.map((e) => {
    const options = RECENT_TONES[e.hazard === 'flood' ? 'flood' : 'other'];
    const colour = options.find((c) => !used.has(c)) ?? options[options.length - 1]!;
    used.add(colour);
    return { e, colour };
  });
  const fills: Record<string, string> = {};
  for (const { e, colour } of [...tones].sort((a, b) => b.e.provinces.length - a.e.provinces.length)) {
    for (const name of e.provinces) {
      const code = provinceCodes.get(name);
      if (code) fills[code] = colour;
    }
  }
  const where = (e: (typeof recent)[number]) => (e.provinces.length > 4 ? `${e.provinces.length} provinces` : joinWords(e.provinces));
  const overlap = new Set<string>();
  const seen = new Set<string>();
  for (const e of recent) for (const p of e.provinces) (seen.has(p) ? overlap : seen).add(p);
  const alt = recent.length
    ? `Map of Afghanistan's provinces, shaded for the ${recent.length === 1 ? 'most recent emergency' : `${numberWord(recent.length)} most recent emergencies`}: ${recent
        .map((e) => `the ${e.title} in ${where(e)}`)
        .join('; ')}.${overlap.size ? ' Where they overlap, the one with fewer provinces is shown.' : ''}`
    : "Map of Afghanistan's provinces.";
  return { fills, legend: tones.map(({ e, colour }) => ({ colour, label: e.title })), alt };
}

/** Cells of a district-in-emergency lead (only the ones the district has). */
export interface DistrictLeadInput {
  families: number;
  tent?: Cell;
  cash?: Cell;
  food?: Cell;
  closed: boolean;
  unrecorded: boolean;
  /** "Food is barely covered" (lib/gap coverageWord). */
  coverage: (c: Cell) => string;
}

/**
 * The lead of a district inside an emergency, in three parts around the strong phrase. With nothing
 * recorded it gives the families hit and says ReliefLedger cannot tell how much of the need was met;
 * a closed emergency reads in the past tense, as of closing.
 */
export function districtLead(x: DistrictLeadInput): { before: string; strong: string | null; after: string } {
  // Always the count: "every family here" would claim the whole district, which no source says.
  const hit = `${fmt(x.families)} ${x.families === 1 ? 'family here was' : 'families here were'} hit.`;
  if (x.unrecorded) {
    const tent = x.tent && x.tent.need > 0 ? `An estimated ${fmt(x.tent.need)} ${x.tent.need === 1 ? 'family' : 'families'} whose homes were destroyed ${x.closed ? 'needed' : 'need'} a tent. ` : '';
    return {
      before: `${hit} ${tent}`,
      strong: null,
      after: `Rana has no deliveries or promises recorded for this emergency, so it cannot say how much of the need ${x.closed ? 'was' : 'is'} met.`,
    };
  }
  const tentGap = x.tent && x.tent.missing > 0 ? x.tent.missing : 0;
  const cashGap = x.cash && x.cash.missing > 0 ? x.cash.missing : 0;
  const prefix = x.closed ? 'When it closed, ' : '';
  const strong = tentGap
    ? x.closed
      ? `${prefix}${fmt(tentGap)} ${tentGap === 1 ? 'family had' : 'families had'} no tent and no promise of one`
      : `${fmt(tentGap)} ${tentGap === 1 ? 'family still has' : 'families still have'} no tent and no promise of one`
    : null;
  const cash = tentGap && cashGap ? `, and ${fmt(cashGap)} ${x.closed ? 'had had' : 'have had'} no cash support.` : tentGap ? '.' : '';
  const food = x.food && x.food.need > 0 ? ` Food ${x.closed ? 'was' : 'is'} ${x.coverage(x.food)}.` : '';
  return { before: `${hit} `, strong, after: `${cash}${food}` };
}
