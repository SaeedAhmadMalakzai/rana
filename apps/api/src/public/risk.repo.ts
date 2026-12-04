/**
 * Hazard and risk context (2026-11-21). Tables filled by seed:reference (seed/risk.ts):
 * HeiGIT counts moved to the 457 districts, CLIMADA points counted per district, INFORM national.
 * Risk is kept apart from events and from the need, delivered and promised figures. Shares are
 * worked out here from the moved counts; the national INFORM score is never spread over districts.
 * Counts of 1 to 4 children are not published.
 */
import { z } from 'zod';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { ApiError, notFound } from '../common/problem';
import { RiskDataset, RiskDistrict, RiskDistricts, RiskOverview } from '../contract/schemas';
import { SMALL_COUNT } from '../ledger/views';
import { publicFigure } from './displacement.repo';

export const RISK_NOTE =
  'Risk is context: where hazards have struck or could strike, and how far people are from help. It is kept apart from the emergencies ' +
  'and from the need, delivered and promised figures, and is never added to them. HeiGIT reports on its list of 401 districts: a district ' +
  'split since then gets a share of its counts by 2027 population, and districts merged since then are added up. CLIMADA figures are ' +
  'counted from points inside each district. The INFORM score is for the whole country only. Counts of 1 to 4 children are not shown.';

/** Hazard sources looked at and not shown (2026-11-21), with the reason. */
export const RISK_NOT_LOADED: { name: string; reason: string }[] = [
  {
    name: 'GAR15 global exposure (UNDRR, 2015)',
    reason: "Its own terms say it should not be used for local applications or life-saving decisions, and HDX lists its licence as 'Other'.",
  },
  {
    name: 'Combined Drought Indicator (OCHA, 2015 to 2025)',
    reason: 'The maps carry classes 0 to 7 but no legend came with them, so the classes cannot be named yet.',
  },
  {
    name: 'Nexus Risks Index (GCRI, 2025)',
    reason: 'National indicators only, with no district figures and no table that traces each value to its source.',
  },
];

interface DatasetRow {
  key: string;
  name: string;
  publisher: string;
  geography: 'district' | 'national';
  period_label: string;
  method: string;
  licence: string;
  url: string | null;
}

const DATASET_COLUMNS = 'key, name, publisher, geography, period_label, method, licence, url';

const toDataset = (r: DatasetRow): z.infer<typeof RiskDataset> => ({
  key: r.key,
  name: r.name,
  publisher: r.publisher,
  geography: r.geography,
  periodLabel: r.period_label,
  method: r.method,
  licence: r.licence,
  url: r.url,
});

/** One row per district with every measure side by side (numeric values as text). */
const PIVOT = `
  SELECT d.pcode, d.name, pr.name AS province_name, d.population, d.province_pcode,
         max(r.value) FILTER (WHERE r.dataset = 'heigit' AND r.measure = 'children_u15_flood_rp100') AS fc,
         max(r.value) FILTER (WHERE r.dataset = 'heigit' AND r.measure = 'children_u15') AS ch,
         max(r.value) FILTER (WHERE r.dataset = 'heigit' AND r.measure = 'rural_near_road') AS rn,
         max(r.value) FILTER (WHERE r.dataset = 'heigit' AND r.measure = 'rural_population') AS rp,
         max(r.value) FILTER (WHERE r.dataset = 'heigit' AND r.measure = 'population_hospital_1h') AS ph,
         max(r.value) FILTER (WHERE r.dataset = 'heigit' AND r.measure = 'population') AS hp,
         max(r.value) FILTER (WHERE r.dataset = 'climada-flood' AND r.measure = 'flood_km2') AS fkm,
         max(r.value) FILTER (WHERE r.dataset = 'climada-earthquake' AND r.measure = 'quake_mmi_max') AS mmi,
         max(r.basis) FILTER (WHERE r.dataset = 'heigit') AS basis
    FROM districts d
    JOIN provinces pr ON pr.pcode = d.province_pcode
    LEFT JOIN risk_district r ON r.district_pcode = d.pcode
   GROUP BY d.pcode, d.name, pr.name, d.population, d.province_pcode`;

/** A share of two counts, one decimal; null without a denominator. */
export function sharePct(part: number | null, whole: number | null): number | null {
  if (part === null || whole === null || whole <= 0) return null;
  return Math.round((1000 * part) / whole) / 10;
}

interface PivotRow {
  pcode: string;
  name: string;
  province_name: string;
  population: number | null;
  fc: string | null;
  ch: string | null;
  rn: string | null;
  rp: string | null;
  ph: string | null;
  hp: string | null;
  fkm: string | null;
  mmi: string | null;
  basis: 'same' | 'split' | 'merged' | null;
}

const num = (v: string | null): number | null => (v === null ? null : Number(v));

/**
 * HeiGIT counts people within an hour of a hospital on a slightly different base than its own
 * population: in 10 of its districts the count is up to 6.5% higher. Such a share shows as 100.
 */
const capped = (pct: number | null): number | null => (pct === null ? null : Math.min(100, pct));

/** The published measures of one district: shares from the moved counts, small counts held back. */
export function riskIndicators(r: Pick<PivotRow, 'fc' | 'ch' | 'rn' | 'rp' | 'ph' | 'hp' | 'fkm' | 'mmi'>) {
  const fc = num(r.fc);
  const figure = publicFigure(fc);
  return {
    floodChildren: { ...figure, sharePct: figure.people === null ? null : sharePct(fc, num(r.ch)) },
    ruralAccessPct: sharePct(num(r.rn), num(r.rp)),
    hospitalHourPct: capped(sharePct(num(r.ph), num(r.hp))),
    floodedKm2: num(r.fkm),
    shakingMmi: num(r.mmi),
  };
}

async function national(db: Queryable): Promise<z.infer<typeof RiskOverview>['national']> {
  const rows = await queryRows<{ measure: string; value: string; reference_from: string; reference_to: string }>(
    db,
    `SELECT measure, value::text, reference_from::text, reference_to::text FROM risk_national WHERE dataset = 'inform'`,
  );
  if (rows.length === 0) return null;
  const v = (m: string) => Number(rows.find((r) => r.measure === m)?.value ?? NaN);
  return {
    riskClass: v('risk_class'),
    globalRank: v('global_rank'),
    overallRisk: v('overall_risk'),
    hazardExposure: v('hazard_exposure_risk'),
    vulnerability: v('vulnerability_risk'),
    lackOfCopingCapacity: v('coping_capacity_risk'),
    referenceFrom: rows[0]!.reference_from,
    referenceTo: rows[0]!.reference_to,
  };
}

async function countryShares(db: Queryable): Promise<z.infer<typeof RiskOverview>['countryShares']> {
  const t = await queryOne<{ fc: string | null; ch: string | null; rn: string | null; rp: string | null; ph: string | null; hp: string | null }>(
    db,
    `SELECT sum(value) FILTER (WHERE measure = 'children_u15_flood_rp100')::text AS fc, sum(value) FILTER (WHERE measure = 'children_u15')::text AS ch,
            sum(value) FILTER (WHERE measure = 'rural_near_road')::text AS rn, sum(value) FILTER (WHERE measure = 'rural_population')::text AS rp,
            sum(value) FILTER (WHERE measure = 'population_hospital_1h')::text AS ph, sum(value) FILTER (WHERE measure = 'population')::text AS hp
       FROM risk_district WHERE dataset = 'heigit'`,
  );
  return {
    floodChildrenPct: sharePct(num(t?.fc ?? null), num(t?.ch ?? null)),
    ruralAccessPct: sharePct(num(t?.rn ?? null), num(t?.rp ?? null)),
    hospitalHourPct: sharePct(num(t?.ph ?? null), num(t?.hp ?? null)),
  };
}

const datasets = async (db: Queryable) =>
  (await queryRows<DatasetRow>(db, `SELECT ${DATASET_COLUMNS} FROM risk_datasets ORDER BY sort`)).map(toDataset);

export async function riskOverview(db: Queryable): Promise<z.infer<typeof RiskOverview>> {
  const [nat, shares, sets, counts] = await Promise.all([
    national(db),
    countryShares(db),
    datasets(db),
    queryOne<{ total: number; with_floods: number; shaking8: number; km2: string }>(
      db,
      `SELECT (SELECT count(*)::int FROM districts) AS total,
              count(*) FILTER (WHERE measure = 'flood_km2' AND value > 0)::int AS with_floods,
              count(*) FILTER (WHERE measure = 'quake_mmi_max' AND value >= 8)::int AS shaking8,
              coalesce(sum(value) FILTER (WHERE measure = 'flood_km2'), 0)::text AS km2
         FROM risk_district WHERE dataset IN ('climada-flood', 'climada-earthquake')`,
    ),
  ]);
  return {
    national: nat,
    countryShares: shares,
    floodedKm2: Number(counts!.km2),
    districts: { total: counts!.total, withFloods: counts!.with_floods, shakingAtLeast8: counts!.shaking8 },
    datasets: sets,
    notLoaded: RISK_NOT_LOADED,
    note: RISK_NOTE,
  };
}

export async function riskForDistrict(db: Queryable, pcode: string): Promise<z.infer<typeof RiskDistrict>> {
  const r = await queryOne<PivotRow>(db, `SELECT * FROM (${PIVOT}) x WHERE x.pcode = $1`, [pcode]);
  if (!r) throw notFound('This district');
  const [nat, shares, sets, sources] = await Promise.all([
    national(db),
    countryShares(db),
    datasets(db),
    queryOne<{ source_pcodes: string[] }>(db, `SELECT source_pcodes FROM risk_district WHERE dataset = 'heigit' AND district_pcode = $1 LIMIT 1`, [pcode]),
  ]);
  return {
    district: { pcode: r.pcode, name: r.name, provinceName: r.province_name, population: r.population },
    indicators: riskIndicators(r),
    basis: r.basis,
    sourcePcodes: sources?.source_pcodes ?? [],
    countryShares: shares,
    national: nat,
    datasets: sets,
    note: RISK_NOTE,
  };
}

/**
 * Every district's published measures in one go (2026-11-22, the country map and the district
 * tables): the same values and small-count rule as the ranking, keyed by district code.
 */
export async function riskForAllDistricts(
  db: Queryable,
): Promise<Map<string, ReturnType<typeof riskIndicators> & { basis: PivotRow['basis'] }>> {
  const rows = await queryRows<PivotRow>(db, PIVOT);
  return new Map(rows.map((r) => [r.pcode, { ...riskIndicators(r), basis: r.basis }]));
}

/** Order keys per sort, highest first. Code constants, never user input. Missing values sort last. */
const ORDER_KEY = {
  flood_children: `CASE WHEN fc IS NULL THEN -1 WHEN fc < ${SMALL_COUNT} THEN 0 ELSE fc END`,
  flood_share: `CASE WHEN fc IS NULL OR ch IS NULL OR ch <= 0 THEN -1 WHEN fc < ${SMALL_COUNT} THEN 0 ELSE round(100 * fc / ch, 1) END`,
  flooded_area: `coalesce(fkm, -1)`,
  shaking: `coalesce(mmi, -1)`,
  // Lowest share first: the key is the negative share, so "highest first" still holds.
  rural_access: `CASE WHEN rp IS NULL OR rp <= 0 THEN -1000 ELSE -round(100 * rn / rp, 1) END`,
  hospital_access: `CASE WHEN hp IS NULL OR hp <= 0 THEN -1000 ELSE -round(100 * ph / hp, 1) END`,
} as const;

export async function riskDistricts(
  db: Queryable,
  q: { sort: keyof typeof ORDER_KEY; province?: string; limit: number; cursor?: string },
): Promise<z.infer<typeof RiskDistricts>> {
  const c = decodeCursor(q.cursor, 2);
  if (c && (typeof c[0] !== 'number' || !Number.isFinite(c[0]) || typeof c[1] !== 'string' || !/^AF\d{4}$/.test(c[1]))) {
    throw new ApiError('validation', { errors: [{ field: 'cursor', message: 'The cursor is not valid. Start again without it.' }] });
  }
  const key = ORDER_KEY[q.sort];
  const FILTERED = `WITH f AS (SELECT * FROM (${PIVOT}) x WHERE ($1::text IS NULL OR x.province_pcode = $1))`;
  const [rows, totals] = await Promise.all([
    queryRows<PivotRow & { order_key: string }>(
      db,
      `${FILTERED}
       SELECT f.*, (${key})::text AS order_key FROM f
        WHERE ($2::numeric IS NULL OR (${key}) < $2::numeric OR ((${key}) = $2::numeric AND f.pcode > $3::text))
        ORDER BY (${key}) DESC, f.pcode
        LIMIT $4`,
      [q.province ?? null, c ? Number(c[0]) : null, c ? String(c[1]) : null, q.limit + 1],
    ),
    queryOne<{ districts: number; fc: string; ch: string | null; fkm: string }>(
      db,
      `${FILTERED}
       SELECT count(*)::int AS districts,
              coalesce(sum(fc) FILTER (WHERE fc >= ${SMALL_COUNT}), 0)::text AS fc,
              sum(ch)::text AS ch,
              coalesce(sum(fkm), 0)::text AS fkm
         FROM f`,
      [q.province ?? null],
    ),
  ]);
  const hasMore = rows.length > q.limit;
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  const t = totals!;
  return {
    items: page.map((r) => ({
      pcode: r.pcode,
      name: r.name,
      provinceName: r.province_name,
      population: r.population,
      basis: r.basis,
      ...riskIndicators(r),
    })),
    nextCursor: hasMore && last ? encodeCursor([Number(last.order_key), last.pcode]) : null,
    sort: q.sort,
    districts: t.districts,
    totals: {
      floodChildren: Number(t.fc),
      floodSharePct: sharePct(Number(t.fc), num(t.ch)),
      floodedKm2: Math.round(Number(t.fkm) * 100) / 100,
    },
    note: RISK_NOTE,
  };
}
