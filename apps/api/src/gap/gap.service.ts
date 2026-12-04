import { Injectable } from '@nestjs/common';
import type { Queryable } from '../db/pool';
import { parallel, queryRows } from '../db/pool';
import { DbService } from '../db/db.service';
import { gridItems, ItemRow, toItem } from '../catalogue/items.repo';
import type { TCell, TFigures, TGridRow, TItem } from '../contract/schemas';
import { appToday, pledgeExpiryCutoff } from '../common/clock';
import { kabulToday } from '../common/time';
import { areaNeed, capPlaceMissing, Cell, Figures, makeCell, meanPct, needFor, PlaceCell, seasonalFactor, sumCells, ZERO_FIGURES } from './gap.math';

/**
 * Raw sums for the gap, per emergency. SQL adds up quantities; every number
 * shown on a screen is then made by the tested functions in gap.math.ts:
 *  - delivered: lines of distributions with status submitted, verified or flagged
 *  - promised:  open pledges minus what was delivered against them (never below 0); an open
 *               pledge more than 14 days past its expected date counts as expired (decision 10)
 *  - need:      district figures (or the sum of its places, whichever is larger) x item rule
 */

export interface EmergencyRef {
  id: string;
  tracked_items: string[] | null;
  /** A closed emergency keeps the seasonal factor of its closing day (DB-21). */
  status?: string;
  closed_at?: Date | null;
}

/** The day whose season applies: the closing day of a closed emergency, else the application's today. */
export function seasonDay(e: EmergencyRef, today?: string): string {
  if (today) return today;
  if (e.status === 'closed' && e.closed_at) return kabulToday(e.closed_at);
  return appToday();
}

export interface DistrictGap {
  pcode: string;
  name: string;
  nameLocal: string;
  provincePcode: string;
  provinceName: string;
  population: number;
  households: number | null;
  figures: TFigures;
  source: string | null;
  cells: Cell[];
  missingPct: number;
  deliveredPct: number;
  orgCount: number;
}

export interface PlaceGap {
  placeId: string;
  districtPcode: string;
  figures: TFigures | null;
  cells: PlaceCell[];
  missingPct: number;
  deliveredPct: number;
}

export interface EmergencyGap {
  emergencyId: string;
  itemRows: ItemRow[];
  items: TItem[];
  districts: DistrictGap[];
  places: Map<string, PlaceGap>;
  totals: Cell[];
  orgCount: number;
}

interface DistrictRow {
  pcode: string;
  name: string;
  name_local: string | null;
  province_pcode: string;
  province_name: string;
  population: number | null;
  households: number | null;
  killed: number;
  injured: number;
  families: number;
  people: number;
  homes_destroyed: number;
  homes_damaged: number;
  source: string | null;
}

interface PlaceFigureRow {
  place_id: string;
  district_pcode: string;
  killed: number;
  injured: number;
  families: number;
  people: number;
  homes_destroyed: number;
  homes_damaged: number;
}

interface SumRow {
  district_pcode: string;
  place_id: string | null;
  item_code: string;
  delivered: number;
  promised: number;
}

const figuresOf = (r: { killed: number; injured: number; families: number; people: number; homes_destroyed: number; homes_damaged: number }): TFigures => ({
  killed: r.killed,
  injured: r.injured,
  families: r.families,
  people: r.people,
  homesDestroyed: r.homes_destroyed,
  homesDamaged: r.homes_damaged,
});

const needFigures = (f: TFigures): Figures => ({ families: f.families, people: f.people, homesDestroyed: f.homesDestroyed, homesDamaged: f.homesDamaged });

/** Delivered and promised per district, place and item; optionally for one organisation only. */
export function ledgerSums(db: Queryable, emergencyId: string, orgId: string | null, cutoff: string = pledgeExpiryCutoff()): Promise<SumRow[]> {
  return queryRows<SumRow>(
    db,
    `WITH counted AS (
       SELECT d.district_pcode, d.place_id, l.item_code, l.quantity, l.pledge_id, d.org_id
         FROM distributions d
         JOIN distribution_lines l ON l.distribution_id = d.id
        WHERE d.emergency_id = $1 AND d.status IN ('submitted', 'verified', 'flagged')
     ),
     against AS (
       SELECT pledge_id, SUM(quantity) AS q FROM counted WHERE pledge_id IS NOT NULL GROUP BY pledge_id
     )
     SELECT district_pcode, place_id, item_code, SUM(delivered)::bigint AS delivered, SUM(promised)::bigint AS promised
       FROM (
         SELECT district_pcode, place_id, item_code, quantity AS delivered, 0 AS promised
           FROM counted WHERE ($2::uuid IS NULL OR org_id = $2::uuid)
         UNION ALL
         SELECT p.district_pcode, p.place_id, p.item_code, 0, GREATEST(0, p.quantity - COALESCE(a.q, 0))
           FROM pledges p LEFT JOIN against a ON a.pledge_id = p.id
          WHERE p.emergency_id = $1 AND p.status = 'open' AND (p.expected_by IS NULL OR p.expected_by >= $3::date)
            AND ($2::uuid IS NULL OR p.org_id = $2::uuid)
       ) x
      GROUP BY district_pcode, place_id, item_code`,
    [emergencyId, orgId, cutoff],
  );
}

@Injectable()
export class GapService {
  constructor(private readonly db: DbService) {}

  /** Need, delivered, promised and missing for every district and place of an emergency. */
  async forEmergency(e: EmergencyRef, opts: { orgId?: string | null; db?: Queryable; today?: string } = {}): Promise<EmergencyGap> {
    const db = opts.db ?? this.db.pool;
    const monthDay = seasonDay(e, opts.today).slice(5);
    const cutoff = pledgeExpiryCutoff();
    const [itemRows, districtRows, placeRows, sums, orgCounts] = await parallel(
      db,
      () => gridItems(db, e.tracked_items),
      () => queryRows<DistrictRow>(
        db,
        `SELECT ed.district_pcode AS pcode, d.name, d.name_local, d.province_pcode, p.name AS province_name, d.population, d.households,
                ed.killed, ed.injured, ed.families, ed.people, ed.homes_destroyed, ed.homes_damaged, ed.source
           FROM emergency_districts ed
           JOIN districts d ON d.pcode = ed.district_pcode
           JOIN provinces p ON p.pcode = d.province_pcode
          WHERE ed.emergency_id = $1`,
        [e.id],
      ),
      () => queryRows<PlaceFigureRow>(
        db,
        `SELECT pf.place_id, pl.district_pcode, pf.killed, pf.injured, pf.families, pf.people, pf.homes_destroyed, pf.homes_damaged
           FROM place_figures pf JOIN places pl ON pl.id = pf.place_id
          WHERE pf.emergency_id = $1`,
        [e.id],
      ),
      () => ledgerSums(db, e.id, opts.orgId ?? null, cutoff),
      () => queryRows<{ district_pcode: string | null; n: number }>(
        db,
        `SELECT district_pcode, COUNT(DISTINCT org_id)::int AS n FROM (
            SELECT district_pcode, org_id FROM distributions WHERE emergency_id = $1 AND status IN ('submitted', 'verified', 'flagged')
            UNION
            SELECT district_pcode, org_id FROM pledges
             WHERE emergency_id = $1 AND (status = 'fulfilled' OR (status = 'open' AND (expected_by IS NULL OR expected_by >= $2::date)))
          ) x GROUP BY ROLLUP (district_pcode)`,
        [e.id, cutoff],
      ),
    );

    const factors = new Map(itemRows.map((i) => [i.code, seasonalFactor(i.need_factor, i.season, monthDay)]));
    const placesByDistrict = new Map<string, PlaceFigureRow[]>();
    for (const p of placeRows) placesByDistrict.set(p.district_pcode, [...(placesByDistrict.get(p.district_pcode) ?? []), p]);

    const byDistrict = new Map<string, Map<string, { delivered: number; promised: number }>>();
    const byPlace = new Map<string, { district: string; items: Map<string, { delivered: number; promised: number }> }>();
    for (const s of sums) {
      const d = byDistrict.get(s.district_pcode) ?? new Map<string, { delivered: number; promised: number }>();
      const cur = d.get(s.item_code) ?? { delivered: 0, promised: 0 };
      d.set(s.item_code, { delivered: cur.delivered + s.delivered, promised: cur.promised + s.promised });
      byDistrict.set(s.district_pcode, d);
      if (s.place_id) {
        const p = byPlace.get(s.place_id) ?? { district: s.district_pcode, items: new Map() };
        const pc = p.items.get(s.item_code) ?? { delivered: 0, promised: 0 };
        p.items.set(s.item_code, { delivered: pc.delivered + s.delivered, promised: pc.promised + s.promised });
        byPlace.set(s.place_id, p);
      }
    }
    const orgByDistrict = new Map(orgCounts.filter((o) => o.district_pcode !== null).map((o) => [o.district_pcode!, o.n]));
    const orgTotal = orgCounts.find((o) => o.district_pcode === null)?.n ?? 0;

    const districts: DistrictGap[] = districtRows.map((r) => {
      const figures = figuresOf(r);
      const placeFigs = (placesByDistrict.get(r.pcode) ?? []).map((p) => needFigures(figuresOf(p)));
      const sumsHere = byDistrict.get(r.pcode);
      const cells = itemRows.map((i) => {
        const need = areaNeed(needFigures(figures), placeFigs, i.need_rule, factors.get(i.code) ?? i.need_factor);
        const s = sumsHere?.get(i.code);
        return makeCell(i.code, need, s?.delivered ?? 0, s?.promised ?? 0);
      });
      return {
        pcode: r.pcode,
        name: r.name,
        nameLocal: r.name_local ?? '',
        provincePcode: r.province_pcode,
        provinceName: r.province_name,
        population: r.population ?? 0,
        households: r.households,
        figures,
        source: r.source,
        cells,
        missingPct: meanPct(cells, 'missingPct'),
        deliveredPct: meanPct(cells, 'deliveredPct'),
        orgCount: orgByDistrict.get(r.pcode) ?? 0,
      };
    });

    const raw: { id: string; districtPcode: string; figures: TFigures | null; cells: Cell[] }[] = [];
    const placeIds = new Set<string>([...placeRows.map((p) => p.place_id), ...byPlace.keys()]);
    const figByPlace = new Map(placeRows.map((p) => [p.place_id, p]));
    for (const id of placeIds) {
      const fig = figByPlace.get(id);
      const figures = fig ? figuresOf(fig) : null;
      const s = byPlace.get(id);
      const cells = itemRows.map((i) => {
        const need = needFor(needFigures(figures ?? { ...ZERO_FIGURES, killed: 0, injured: 0 }), i.need_rule, factors.get(i.code) ?? i.need_factor);
        const v = s?.items.get(i.code);
        return makeCell(i.code, need, v?.delivered ?? 0, v?.promised ?? 0);
      });
      raw.push({ id, districtPcode: fig?.district_pcode ?? s?.district ?? '', figures, cells });
    }
    // A-14: village missing never adds up to more than the district's missing for an item.
    const districtCells = new Map(districts.map((d) => [d.pcode, new Map(d.cells.map((c) => [c.itemCode, c]))]));
    const capped = new Map<string, PlaceCell[]>();
    for (const pcode of new Set(raw.map((r) => r.districtPcode))) {
      const here = raw.filter((r) => r.districtPcode === pcode);
      const perPlace = here.map(() => [] as PlaceCell[]);
      itemRows.forEach((item, k) => {
        const districtMissing = districtCells.get(pcode)?.get(item.code)?.missing ?? 0;
        capPlaceMissing(districtMissing, here.map((r) => r.cells[k]!)).forEach((c, j) => perPlace[j]!.push(c));
      });
      here.forEach((r, j) => capped.set(r.id, perPlace[j]!));
    }
    const places = new Map<string, PlaceGap>();
    for (const r of raw) {
      const cells = capped.get(r.id) ?? r.cells.map((c) => ({ ...c, coveredInDistrict: 0 }));
      places.set(r.id, {
        placeId: r.id,
        districtPcode: r.districtPcode,
        figures: r.figures,
        cells,
        missingPct: meanPct(cells, 'missingPct'),
        deliveredPct: meanPct(cells, 'deliveredPct'),
      });
    }

    const codes = itemRows.map((i) => i.code);
    return {
      emergencyId: e.id,
      itemRows,
      items: itemRows.map(toItem),
      districts,
      places,
      totals: sumCells(codes, districts.map((d) => d.cells)),
      orgCount: orgTotal,
    };
  }
}

export interface FiguresChange {
  /** New district figures (fields left out keep their current value). */
  district?: Partial<TFigures> | null;
  /** New figures for places in the district (added or replaced). */
  places?: { placeId: string; figures: TFigures }[];
}

/** What a need preview reads for one (emergency, district): grid items, district figures, place figures. */
export interface PreviewSource {
  items: ItemRow[];
  district: TFigures | null;
  places: Map<string, TFigures>;
}

/** Before and after need per grid item for one change of figures (pure; the data comes from PreviewSource). */
export function previewFrom(src: PreviewSource, change: FiguresChange, monthDay: string): { itemCode: string; before: number; after: number }[] {
  if (!src.district) return [];
  const now = src.district;
  const next: TFigures = { ...now };
  for (const [k, v] of Object.entries(change.district ?? {})) if (typeof v === 'number') next[k as keyof TFigures] = v;
  const placesNext = new Map(src.places);
  for (const p of change.places ?? []) placesNext.set(p.placeId, p.figures);
  return src.items.map((i) => {
    const factor = seasonalFactor(i.need_factor, i.season, monthDay);
    return {
      itemCode: i.code,
      before: areaNeed(needFigures(now), [...src.places.values()].map(needFigures), i.need_rule, factor),
      after: areaNeed(needFigures(next), [...placesNext.values()].map(needFigures), i.need_rule, factor),
    };
  });
}

/**
 * Need per grid item in one district, now and after a change of figures
 * (assessment preview). Uses the same rules as the grid: district need is
 * never below the sum of its places.
 */
export async function needPreview(
  db: Queryable,
  e: EmergencyRef,
  districtPcode: string,
  change: FiguresChange,
  today?: string,
): Promise<{ itemCode: string; before: number; after: number }[]> {
  const src = (await previewSources(db, [{ e, districtPcode }])).get(`${e.id}|${districtPcode}`)!;
  return previewFrom(src, change, seasonDay(e, today).slice(5));
}

/**
 * Preview data for many (emergency, district) pairs in three queries plus one per
 * distinct emergency for its items (DB-12). Keyed `${emergencyId}|${districtPcode}`.
 */
export async function previewSources(db: Queryable, wanted: { e: EmergencyRef; districtPcode: string }[]): Promise<Map<string, PreviewSource>> {
  const out = new Map<string, PreviewSource>();
  if (!wanted.length) return out;
  const pairs = [...new Map(wanted.map((w) => [`${w.e.id}|${w.districtPcode}`, w])).values()];
  const emergencies = [...new Map(pairs.map((w) => [w.e.id, w.e])).values()];
  const ids = pairs.map((w) => w.e.id);
  const pcodes = pairs.map((w) => w.districtPcode);
  const [districtRows, placeRows, ...itemLists] = await parallel(
    db,
    () =>
      queryRows<{ emergency_id: string; district_pcode: string; killed: number; injured: number; families: number; people: number; homes_destroyed: number; homes_damaged: number }>(
        db,
        `SELECT emergency_id, district_pcode, killed, injured, families, people, homes_destroyed, homes_damaged FROM emergency_districts
          WHERE (emergency_id, district_pcode) IN (SELECT * FROM unnest($1::uuid[], $2::text[]))`,
        [ids, pcodes],
      ),
    () =>
      queryRows<PlaceFigureRow & { emergency_id: string }>(
        db,
        `SELECT pf.emergency_id, pf.place_id, pl.district_pcode, pf.killed, pf.injured, pf.families, pf.people, pf.homes_destroyed, pf.homes_damaged
           FROM place_figures pf JOIN places pl ON pl.id = pf.place_id
          WHERE (pf.emergency_id, pl.district_pcode) IN (SELECT * FROM unnest($1::uuid[], $2::text[]))`,
        [ids, pcodes],
      ),
    ...emergencies.map((e) => () => gridItems(db, e.tracked_items)),
  );
  const itemsOf = new Map(emergencies.map((e, i) => [e.id, itemLists[i] as ItemRow[]]));
  for (const w of pairs) {
    const key = `${w.e.id}|${w.districtPcode}`;
    const d = (districtRows as { emergency_id: string; district_pcode: string }[]).find((r) => r.emergency_id === w.e.id && r.district_pcode === w.districtPcode);
    out.set(key, {
      items: itemsOf.get(w.e.id) ?? [],
      district: d ? figuresOf(d as unknown as PlaceFigureRow) : null,
      places: new Map(
        (placeRows as (PlaceFigureRow & { emergency_id: string })[])
          .filter((r) => r.emergency_id === w.e.id && r.district_pcode === w.districtPcode)
          .map((r) => [r.place_id, figuresOf(r)]),
      ),
    });
  }
  return out;
}

export function toGridRow(d: DistrictGap): TGridRow {
  return {
    districtPcode: d.pcode,
    districtName: d.name,
    provinceName: d.provinceName,
    families: d.figures.families,
    homesDestroyed: d.figures.homesDestroyed,
    homesDamaged: d.figures.homesDamaged,
    cells: d.cells as TCell[],
    missingPct: d.missingPct,
    deliveredPct: d.deliveredPct,
    orgCount: d.orgCount,
  };
}

/** The three items with the largest missing share (need > 0 and something missing). */
export function topGaps(totals: Cell[]): { itemCode: string; missing: number; missingPct: number }[] {
  return totals
    .filter((c) => c.need > 0 && c.missing > 0)
    .sort((a, b) => b.missingPct - a.missingPct || b.missing - a.missing || a.itemCode.localeCompare(b.itemCode))
    .slice(0, 3)
    .map((c) => ({ itemCode: c.itemCode, missing: c.missing, missingPct: c.missingPct }));
}

/** Organisation cells: need is the emergency's need for the item; delivered and promised are the organisation's own. */
export function orgCells(gap: EmergencyGap, orgGap: EmergencyGap): Cell[] {
  return gap.totals.map((t) => {
    const own = orgGap.totals.find((c) => c.itemCode === t.itemCode);
    return makeCell(t.itemCode, t.need, own?.delivered ?? 0, own?.promised ?? 0);
  });
}
