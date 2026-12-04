/**
 * Displacement (2026-11-21): IOM DTM district figures moved to the 457 districts, IDMC's national
 * series and IOM flow monitoring at border crossings. Tables are filled by seed:reference
 * (seed/displacement.ts) from scripts/build_displacement.py.
 * IOM's and IDMC's own geography and method: these are never added to, or shown as part of,
 * the need, delivered or promised figures. Figures of 1 to 4 people are not published.
 */
import { z } from 'zod';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { ApiError, notFound } from '../common/problem';
import { DisplacementDataset, DisplacementDistrict, DisplacementDistricts, DisplacementOverview } from '../contract/schemas';
import { SMALL_COUNT } from '../ledger/views';

/** The newest IOM round with district figures per year: the ranking uses it. */
export const LATEST_DISTRICT_DATASET = 'iom-cva-r3';

export const DISPLACEMENT_NOTE =
  "These figures use IOM's and IDMC's own geography and method. IOM reports on its list of 401 districts: a district split since then " +
  'gets a share by 2027 population, and districts merged since then are added up. They are context, not part of the need, delivered ' +
  'or promised figures on this site, and are never added to them. Figures of 1 to 4 people are not shown.';

type Figure = { people: number | null; suppressed: boolean };

/** A published figure: 1 to 4 people stay unpublished (the small-count rule). */
export function publicFigure(people: number | null | undefined): Figure {
  if (people === null || people === undefined) return { people: null, suppressed: false };
  if (people > 0 && people < SMALL_COUNT) return { people: null, suppressed: true };
  return { people, suppressed: false };
}

interface DatasetRow {
  key: string;
  name: string;
  publisher: string;
  geography: 'district' | 'national' | 'border_crossing';
  collected_from: string;
  collected_to: string;
  period_label: string;
  method: string;
  licence: string;
  url: string | null;
}

const DATASET_COLUMNS = `key, name, publisher, geography, collected_from::text, collected_to::text, period_label, method, licence, url`;

const toDataset = (r: DatasetRow): z.infer<typeof DisplacementDataset> => ({
  key: r.key,
  name: r.name,
  publisher: r.publisher,
  geography: r.geography,
  collectedFrom: r.collected_from,
  collectedTo: r.collected_to,
  periodLabel: r.period_label,
  method: r.method,
  licence: r.licence,
  url: r.url,
});

export async function displacementOverview(db: Queryable): Promise<z.infer<typeof DisplacementOverview>> {
  const [datasets, national, rounds] = await Promise.all([
    queryRows<DatasetRow>(db, `SELECT ${DATASET_COLUMNS} FROM displacement_datasets ORDER BY sort`),
    queryRows<{ dataset: string; period: string; category: string; detail: string; people: number }>(
      db,
      `SELECT dataset, period, category, detail, people FROM displacement_national ORDER BY period, category, detail`,
    ),
    queryRows<{ dataset: string; category: z.infer<typeof DisplacementDistrict>['rounds'][number]['figures'][number]['category']; period: string; people: string; districts: number }>(
      db,
      `SELECT x.dataset, x.category, x.period, sum(x.people)::text AS people, count(DISTINCT x.district_pcode)::int AS districts
         FROM displacement_district x JOIN displacement_datasets s ON s.key = x.dataset
        GROUP BY s.sort, x.dataset, x.category, x.period
        ORDER BY s.sort, x.category, x.period`,
    ),
  ]);

  const idmc = new Map<number, { year: number; newConflict: number | null; stockConflict: number | null; newDisaster: number | null }>();
  const idmcByHazard: { year: number; hazard: string; people: number }[] = [];
  const years = new Map<number, { year: number; inflow: number; outflow: number; months: Set<string> }>();
  const points = new Map<string, { point: string; inflow: number; outflow: number }>();
  for (const r of national) {
    if (r.dataset === 'idmc') {
      const year = Number(r.period);
      if (r.category === 'new_disaster_by_hazard') {
        idmcByHazard.push({ year, hazard: r.detail, people: r.people });
        continue;
      }
      const y = idmc.get(year) ?? { year, newConflict: null, stockConflict: null, newDisaster: null };
      if (r.category === 'new_conflict') y.newConflict = r.people;
      if (r.category === 'stock_conflict') y.stockConflict = r.people;
      if (r.category === 'new_disaster') y.newDisaster = r.people;
      idmc.set(year, y);
    } else if (r.dataset === 'iom-fmc' && (r.category === 'border_inflow' || r.category === 'border_outflow')) {
      const year = Number(r.period.slice(0, 4));
      const y = years.get(year) ?? { year, inflow: 0, outflow: 0, months: new Set<string>() };
      const p = points.get(r.detail) ?? { point: r.detail, inflow: 0, outflow: 0 };
      if (r.category === 'border_inflow') {
        y.inflow += r.people;
        p.inflow += r.people;
      } else {
        y.outflow += r.people;
        p.outflow += r.people;
      }
      y.months.add(r.period);
      years.set(year, y);
      points.set(r.detail, p);
    }
  }
  return {
    datasets: datasets.map(toDataset),
    idmc: [...idmc.values()].sort((a, b) => b.year - a.year),
    idmcByHazard: idmcByHazard.sort((a, b) => b.year - a.year || b.people - a.people || a.hazard.localeCompare(b.hazard)),
    borderCrossings: {
      years: [...years.values()].sort((a, b) => b.year - a.year).map((y) => ({ year: y.year, inflow: y.inflow, outflow: y.outflow, months: y.months.size })),
      points: [...points.values()].sort((a, b) => b.inflow - a.inflow || a.point.localeCompare(b.point)),
    },
    districtRounds: rounds.map((r) => ({ dataset: r.dataset, category: r.category, period: r.period, people: Number(r.people), districts: r.districts })),
    note: DISPLACEMENT_NOTE,
  };
}

export async function displacementForDistrict(db: Queryable, pcode: string): Promise<z.infer<typeof DisplacementDistrict>> {
  const d = await queryOne<{ pcode: string; name: string; province_name: string; population: number | null }>(
    db,
    `SELECT d.pcode, d.name, p.name AS province_name, d.population FROM districts d JOIN provinces p ON p.pcode = d.province_pcode WHERE d.pcode = $1`,
    [pcode],
  );
  if (!d) throw notFound('This district');
  const rows = await queryRows<{
    dataset: string;
    category: z.infer<typeof DisplacementDistrict>['rounds'][number]['figures'][number]['category'];
    period: string;
    people: number;
    basis: 'same' | 'split' | 'merged';
    source_pcodes: string[];
  }>(
    db,
    `SELECT x.dataset, x.category, x.period, x.people, x.basis, x.source_pcodes
       FROM displacement_district x JOIN displacement_datasets s ON s.key = x.dataset
      WHERE x.district_pcode = $1
      ORDER BY s.sort, x.category, x.period`,
    [pcode],
  );
  const keys = [...new Set(rows.map((r) => r.dataset))];
  const datasets = keys.length
    ? await queryRows<DatasetRow>(db, `SELECT ${DATASET_COLUMNS} FROM displacement_datasets WHERE key = ANY($1::text[]) ORDER BY sort`, [keys])
    : [];
  return {
    district: { pcode: d.pcode, name: d.name, provinceName: d.province_name, population: d.population },
    rounds: keys.map((key) => {
      const own = rows.filter((r) => r.dataset === key);
      return {
        dataset: key,
        basis: own[0]!.basis,
        sourcePcodes: own[0]!.source_pcodes,
        figures: own.map((r) => ({ category: r.category, period: r.period, ...publicFigure(r.people) })),
      };
    }),
    datasets: datasets.map(toDataset),
    note: DISPLACEMENT_NOTE,
  };
}

/**
 * Every district's figures in the newest IOM district round (2026-11-22, the country map and the
 * district tables): the newest year and the whole period, small counts held back as in the ranking.
 * Districts without a figure in that round are not in the map.
 */
export async function displacementForAllDistricts(db: Queryable): Promise<{
  dataset: { key: string; name: string; firstYear: number; latestYear: number } | null;
  districts: Map<string, { basis: 'same' | 'split' | 'merged' } & Record<'idpArrivals' | 'idpReturns' | 'returnsFromAbroad', { latest: Figure; total: Figure }>>;
}> {
  const dataset = await queryOne<{ key: string; name: string; first_year: number | null; latest_year: number | null }>(
    db,
    `SELECT s.key, s.name,
            (SELECT min(period)::int FROM displacement_district WHERE dataset = s.key AND period ~ '^[0-9]{4}$') AS first_year,
            (SELECT max(period)::int FROM displacement_district WHERE dataset = s.key AND period ~ '^[0-9]{4}$') AS latest_year
       FROM displacement_datasets s WHERE s.key = $1`,
    [LATEST_DISTRICT_DATASET],
  );
  if (!dataset || dataset.first_year === null || dataset.latest_year === null) return { dataset: null, districts: new Map() };
  const rows = await queryRows<Omit<RankRow, 'name' | 'province_name' | 'population' | 'order_key'>>(
    db,
    `SELECT x.district_pcode AS pcode,
            max(x.basis) AS basis,
            max(x.people) FILTER (WHERE x.category = 'idp_arrivals' AND x.period = $2) AS a_latest,
            max(x.people) FILTER (WHERE x.category = 'idp_arrivals' AND x.period = 'total') AS a_total,
            max(x.people) FILTER (WHERE x.category = 'idp_returns' AND x.period = $2) AS r_latest,
            max(x.people) FILTER (WHERE x.category = 'idp_returns' AND x.period = 'total') AS r_total,
            max(x.people) FILTER (WHERE x.category = 'returns_from_abroad' AND x.period = $2) AS b_latest,
            max(x.people) FILTER (WHERE x.category = 'returns_from_abroad' AND x.period = 'total') AS b_total
       FROM displacement_district x
      WHERE x.dataset = $1
      GROUP BY x.district_pcode`,
    [LATEST_DISTRICT_DATASET, String(dataset.latest_year)],
  );
  return {
    dataset: { key: dataset.key, name: dataset.name, firstYear: dataset.first_year, latestYear: dataset.latest_year },
    districts: new Map(
      rows.map((r) => [
        r.pcode,
        {
          basis: r.basis,
          idpArrivals: { latest: publicFigure(r.a_latest), total: publicFigure(r.a_total) },
          idpReturns: { latest: publicFigure(r.r_latest), total: publicFigure(r.r_total) },
          returnsFromAbroad: { latest: publicFigure(r.b_latest), total: publicFigure(r.b_total) },
        },
      ]),
    ),
  };
}

/** Sort keys are code constants, never user input. */
const SORT_COLUMN = { idp_arrivals: 'a_latest', idp_returns: 'r_latest', returns_from_abroad: 'b_latest' } as const;

interface RankRow {
  pcode: string;
  name: string;
  province_name: string;
  population: number | null;
  basis: 'same' | 'split' | 'merged';
  a_latest: number | null;
  a_total: number | null;
  r_latest: number | null;
  r_total: number | null;
  b_latest: number | null;
  b_total: number | null;
  order_key: number;
}

export async function displacementDistricts(
  db: Queryable,
  q: { sort: keyof typeof SORT_COLUMN; province?: string; limit: number; cursor?: string },
): Promise<z.infer<typeof DisplacementDistricts>> {
  const c = decodeCursor(q.cursor, 2);
  if (c && (typeof c[0] !== 'number' || !Number.isInteger(c[0]) || typeof c[1] !== 'string' || !/^AF\d{4}$/.test(c[1]))) {
    throw new ApiError('validation', { errors: [{ field: 'cursor', message: 'The cursor is not valid. Start again without it.' }] });
  }
  const dataset = await queryOne<DatasetRow & { first_year: number | null; latest_year: number | null }>(
    db,
    `SELECT ${DATASET_COLUMNS.split(', ').map((c) => `s.${c}`).join(', ')},
            (SELECT min(period)::int FROM displacement_district WHERE dataset = s.key AND period ~ '^[0-9]{4}$') AS first_year,
            (SELECT max(period)::int FROM displacement_district WHERE dataset = s.key AND period ~ '^[0-9]{4}$') AS latest_year
       FROM displacement_datasets s WHERE s.key = $1`,
    [LATEST_DISTRICT_DATASET],
  );
  if (!dataset || dataset.latest_year === null || dataset.first_year === null) throw notFound('Displacement figures');
  const sortCol = SORT_COLUMN[q.sort];
  // Figures of 1 to 4 sort as 0, so neither the order nor a cursor reveals them.
  const orderKey = `CASE WHEN f.${sortCol} IS NULL THEN -1 WHEN f.${sortCol} < ${SMALL_COUNT} THEN 0 ELSE f.${sortCol} END`;
  const FIGURES = `
    WITH f AS (
      SELECT x.district_pcode,
             max(x.basis) AS basis,
             max(x.people) FILTER (WHERE x.category = 'idp_arrivals' AND x.period = $2) AS a_latest,
             max(x.people) FILTER (WHERE x.category = 'idp_arrivals' AND x.period = 'total') AS a_total,
             max(x.people) FILTER (WHERE x.category = 'idp_returns' AND x.period = $2) AS r_latest,
             max(x.people) FILTER (WHERE x.category = 'idp_returns' AND x.period = 'total') AS r_total,
             max(x.people) FILTER (WHERE x.category = 'returns_from_abroad' AND x.period = $2) AS b_latest,
             max(x.people) FILTER (WHERE x.category = 'returns_from_abroad' AND x.period = 'total') AS b_total
        FROM displacement_district x JOIN districts d ON d.pcode = x.district_pcode
       WHERE x.dataset = $1 AND ($3::text IS NULL OR d.province_pcode = $3)
       GROUP BY x.district_pcode
    )`;
  const params = [LATEST_DISTRICT_DATASET, String(dataset.latest_year), q.province ?? null];
  const [rows, totals] = await Promise.all([
    queryRows<RankRow>(
      db,
      `${FIGURES}
       SELECT d.pcode, d.name, p.name AS province_name, d.population, f.basis, f.a_latest, f.a_total, f.r_latest, f.r_total, f.b_latest, f.b_total,
              (${orderKey})::int AS order_key
         FROM f JOIN districts d ON d.pcode = f.district_pcode JOIN provinces p ON p.pcode = d.province_pcode
        WHERE ($4::int IS NULL OR (${orderKey}) < $4::int OR ((${orderKey}) = $4::int AND d.pcode > $5::text))
        ORDER BY order_key DESC, d.pcode
        LIMIT $6`,
      [...params, c ? Number(c[0]) : null, c ? String(c[1]) : null, q.limit + 1],
    ),
    queryOne<{ districts: number; a_latest: string; a_total: string; r_latest: string; r_total: string; b_latest: string; b_total: string }>(
      db,
      `${FIGURES}
       SELECT count(*)::int AS districts,
              coalesce(sum(a_latest), 0)::text AS a_latest, coalesce(sum(a_total), 0)::text AS a_total,
              coalesce(sum(r_latest), 0)::text AS r_latest, coalesce(sum(r_total), 0)::text AS r_total,
              coalesce(sum(b_latest), 0)::text AS b_latest, coalesce(sum(b_total), 0)::text AS b_total
         FROM f`,
      params,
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
      idpArrivals: { latest: publicFigure(r.a_latest), total: publicFigure(r.a_total) },
      idpReturns: { latest: publicFigure(r.r_latest), total: publicFigure(r.r_total) },
      returnsFromAbroad: { latest: publicFigure(r.b_latest), total: publicFigure(r.b_total) },
    })),
    nextCursor: hasMore && last ? encodeCursor([last.order_key, last.pcode]) : null,
    dataset: toDataset(dataset),
    firstYear: dataset.first_year,
    latestYear: dataset.latest_year,
    sort: q.sort,
    districts: t.districts,
    totals: {
      idpArrivals: { latest: Number(t.a_latest), total: Number(t.a_total) },
      idpReturns: { latest: Number(t.r_latest), total: Number(t.r_total) },
      returnsFromAbroad: { latest: Number(t.b_latest), total: Number(t.b_total) },
    },
    note: DISPLACEMENT_NOTE,
  };
}
