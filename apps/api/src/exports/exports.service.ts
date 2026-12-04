import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { ApiError, notFound } from '../common/problem';
import { iso, isoOrThrow, kabulToday } from '../common/time';
import { toCsv } from '../common/csv';
import { pledgeExpiryCutoff } from '../common/clock';
import { ExportsList } from '../contract/schemas';
import { EmergenciesService, EmergencyRow } from '../emergencies/emergencies.service';
import { GapService } from '../gap/gap.service';
import { ReferenceService } from '../public/reference.service';

export type ExportFormat = 'csv' | 'json' | 'geojson';
type Row = Record<string, unknown>;

interface Ctx {
  auth: AuthContext | null;
  emergency: EmergencyRow | null;
  mine: boolean;
}

interface Dataset {
  title: string;
  description: string;
  formats: ExportFormat[];
  licence: string;
  source: string;
  /** Datasets with private fields for the caller's own organisation (`mine=true`). */
  mine?: boolean;
  columns(ctx: Ctx): string[];
  rows(ctx: Ctx): Promise<Row[]>;
  count(): Promise<number>;
  updatedAt(): Promise<Date | null>;
  geojson?(ctx: Ctx): Promise<string>;
}

const LEDGER_LICENCE = 'CC BY 4.0 (ReliefLedger ledger data)';

// Public precision (decision 7): the recording day only, and no per-delivery counts of vulnerable groups.
const DISTRIBUTION_PUBLIC = [
  'reference', 'emergency', 'district_pcode', 'district_name', 'place_name', 'place_code', 'organisation', 'organisation_acronym', 'delivered_on',
  'households_reached', 'line', 'item_code', 'quantity', 'level', 'status', 'being_checked', 'withdrawn_reason', 'recorded_on', 'source', 'licence',
];
const DISTRIBUTION_PRIVATE = [
  'recorded_at', 'reached_women', 'reached_men', 'reached_girls', 'reached_boys', 'female_headed_families', 'people_with_disabilities',
  'note', 'gps_lon', 'gps_lat', 'gps_accuracy_m', 'recorded_by', 'recorded_via', 'flag_reason', 'pledge_id', 'client_id',
];

/** Public exports are cached briefly: each one builds a whole dataset (SEC-5). */
const EXPORT_CACHE_MS = 60_000;
const EXPORT_CACHE_MAX = 64;

const PLEDGE_PUBLIC = [
  'reference', 'emergency', 'district_pcode', 'district_name', 'place_name', 'organisation', 'organisation_acronym', 'item_code', 'quantity', 'delivered', 'remaining',
  'expected_by', 'status', 'created_at', 'fulfilled_on', 'funded_by', 'public_note', 'withdrawn_reason', 'source', 'licence',
];

@Injectable()
export class ExportsService {
  private readonly datasets: Record<string, Dataset>;
  private readonly cache = new Map<string, { at: number; value: Promise<{ body: string; contentType: string; filename: string }> }>();

  constructor(
    private readonly db: DbService,
    private readonly emergencies: EmergenciesService,
    private readonly gap: GapService,
    private readonly reference: ReferenceService,
  ) {
    this.datasets = this.build();
  }

  private max(sql: string): Promise<Date | null> {
    return queryOne<{ at: Date | null }>(this.db.pool, sql).then((r) => r?.at ?? null);
  }

  private n(sql: string): Promise<number> {
    return queryOne<{ n: number }>(this.db.pool, sql).then((r) => r?.n ?? 0);
  }

  private build(): Record<string, Dataset> {
    const db = this.db;
    const tag = (licence: string, source: string) => (r: Row): Row => ({ ...r, source, licence });
    return {
      grid: {
        title: 'Gaps by district and item',
        description: 'Need, delivered, promised and missing per emergency, district and item.',
        formats: ['csv', 'json'],
        licence: LEDGER_LICENCE,
        source: 'ReliefLedger (figures from OCHA and accepted assessments)',
        columns: () => ['emergency', 'district_pcode', 'district_name', 'province_name', 'item_code', 'need', 'delivered', 'promised', 'missing', 'missing_pct', 'delivered_pct', 'families', 'homes_destroyed', 'homes_damaged', 'figures_source', 'source', 'licence'],
        rows: async (ctx) => {
          const list = ctx.emergency ? [ctx.emergency] : await this.publicEmergencies();
          const out: Row[] = [];
          for (const e of list) {
            const gap = await this.gap.forEmergency(e);
            for (const d of [...gap.districts].sort((a, b) => a.pcode.localeCompare(b.pcode))) {
              for (const c of d.cells) {
                out.push(
                  tag(LEDGER_LICENCE, 'ReliefLedger')({
                    emergency: e.slug, district_pcode: d.pcode, district_name: d.name, province_name: d.provinceName, item_code: c.itemCode,
                    need: c.need, delivered: c.delivered, promised: c.promised, missing: c.missing, missing_pct: c.missingPct, delivered_pct: c.deliveredPct,
                    families: d.figures.families, homes_destroyed: d.figures.homesDestroyed, homes_damaged: d.figures.homesDamaged, figures_source: d.source,
                  }),
                );
              }
            }
          }
          return out;
        },
        count: () =>
          this.n(`SELECT COALESCE(sum((SELECT count(*) FROM emergency_districts ed WHERE ed.emergency_id = e.id) *
                     (SELECT count(*) FROM items i WHERE i.status = 'approved' AND i.in_grid AND i.need_rule <> 'service'
                         AND (e.tracked_items IS NULL OR i.code = ANY(e.tracked_items)))), 0)::int AS n
                    FROM emergencies e WHERE e.status <> 'draft'`),
        updatedAt: () => this.max(`SELECT GREATEST((SELECT max(updated_at) FROM distributions), (SELECT max(updated_at) FROM pledges), (SELECT max(updated_at) FROM emergency_districts)) AS at`),
      },
      distributions: {
        title: 'Ledger entries: deliveries',
        description: 'Every recorded delivery, one row per item line, with evidence level, status and corrections. No names of people.',
        formats: ['csv', 'json'],
        licence: LEDGER_LICENCE,
        source: 'Organisations recording on ReliefLedger',
        mine: true,
        columns: (ctx) => (ctx.mine ? [...DISTRIBUTION_PUBLIC, ...DISTRIBUTION_PRIVATE] : DISTRIBUTION_PUBLIC),
        rows: async (ctx) => {
          const rows = await queryRows<Row>(
            db.pool,
            `SELECT d.reference, e.slug AS emergency, d.district_pcode, dist.name AS district_name, p.name AS place_name, p.code AS place_code,
                    o.name AS organisation, o.acronym AS organisation_acronym, d.delivered_on, d.households_reached, l.line_no + 1 AS line,
                    l.item_code, l.quantity, d.level, d.status, (d.status = 'flagged') AS being_checked, d.withdrawn_reason, d.recorded_at,
                    d.reached_women, d.reached_men, d.reached_girls, d.reached_boys, d.female_headed_families, d.people_with_disabilities,
                    d.note, d.gps_lon, d.gps_lat, d.gps_accuracy_m, d.recorded_by_name AS recorded_by, d.recorded_via, d.flag_reason, l.pledge_id, d.client_id
               FROM distributions d
               JOIN distribution_lines l ON l.distribution_id = d.id
               JOIN emergencies e ON e.id = d.emergency_id
               JOIN districts dist ON dist.pcode = d.district_pcode
               JOIN organisations o ON o.id = d.org_id
               LEFT JOIN places p ON p.id = d.place_id
              WHERE ($1::uuid IS NULL OR d.emergency_id = $1::uuid)
                AND (e.status <> 'draft' OR $4::boolean)
                AND (CASE WHEN $2::boolean THEN d.org_id = $3::uuid ELSE d.status <> 'pending_approval' END)
              ORDER BY d.recorded_at, d.reference, l.line_no`,
            [ctx.emergency?.id ?? null, ctx.mine, ctx.auth?.orgId ?? null, isCoordinator(ctx.auth)],
          );
          return rows.map((r) => {
            const out = tag(LEDGER_LICENCE, 'ReliefLedger')(r);
            out.recorded_on = kabulToday(r.recorded_at as Date);
            if (!ctx.mine) for (const k of DISTRIBUTION_PRIVATE) delete out[k];
            return out;
          });
        },
        count: () => this.n(`SELECT count(*)::int AS n FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id JOIN emergencies e ON e.id = d.emergency_id WHERE d.status <> 'pending_approval' AND e.status <> 'draft'`),
        updatedAt: () => this.max(`SELECT max(updated_at) AS at FROM distributions`),
      },
      pledges: {
        title: 'Ledger entries: promises',
        description: 'Pledges of items per district, with what was delivered against them.',
        formats: ['csv', 'json'],
        licence: LEDGER_LICENCE,
        source: 'Organisations recording on ReliefLedger',
        mine: true,
        columns: (ctx) => (ctx.mine ? [...PLEDGE_PUBLIC, 'over_need_reason'] : PLEDGE_PUBLIC),
        rows: async (ctx) => {
          const rows = await queryRows<Row>(
            db.pool,
            `SELECT pl.reference, e.slug AS emergency, pl.district_pcode, dist.name AS district_name, p.name AS place_name, o.name AS organisation, o.acronym AS organisation_acronym,
                    pl.item_code, pl.quantity, x.delivered,
                    CASE WHEN s.status IN ('open', 'draft') THEN GREATEST(0, pl.quantity - x.delivered) ELSE 0 END AS remaining,
                    pl.expected_by, s.status, pl.created_at, pl.fulfilled_on, pl.funded_by, pl.public_note, pl.withdrawn_reason, pl.over_need_reason
               FROM pledges pl
               JOIN emergencies e ON e.id = pl.emergency_id
               JOIN districts dist ON dist.pcode = pl.district_pcode
               JOIN organisations o ON o.id = pl.org_id
               LEFT JOIN places p ON p.id = pl.place_id
               CROSS JOIN LATERAL (SELECT COALESCE(SUM(l.quantity), 0)::bigint AS delivered FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id
                                    WHERE l.pledge_id = pl.id AND d.status IN ('submitted', 'verified', 'flagged')) x
               -- An open pledge past its grace period reads as expired (decision 10).
               CROSS JOIN LATERAL (SELECT CASE WHEN pl.status = 'open' AND pl.expected_by < $5::date THEN 'expired' ELSE pl.status END AS status) s
              WHERE ($1::uuid IS NULL OR pl.emergency_id = $1::uuid)
                AND (e.status <> 'draft' OR $4::boolean)
                AND (CASE WHEN $2::boolean THEN pl.org_id = $3::uuid ELSE pl.status <> 'draft' END)
              ORDER BY pl.created_at, pl.id`,
            [ctx.emergency?.id ?? null, ctx.mine, ctx.auth?.orgId ?? null, isCoordinator(ctx.auth), pledgeExpiryCutoff()],
          );
          return rows.map((r) => {
            const out = tag(LEDGER_LICENCE, 'ReliefLedger')(r);
            if (!ctx.mine) delete out.over_need_reason;
            return out;
          });
        },
        count: () => this.n(`SELECT count(*)::int AS n FROM pledges pl JOIN emergencies e ON e.id = pl.emergency_id WHERE pl.status <> 'draft' AND e.status <> 'draft'`),
        updatedAt: () => this.max(`SELECT max(updated_at) AS at FROM pledges`),
      },
      organisations: {
        title: 'Organisations',
        description: 'Members and organisations listed from OCHA 3W: type, status, provinces and sectors.',
        formats: ['csv', 'json'],
        licence: 'CC BY 4.0 (members); names from OCHA 3W (CC BY-IGO)',
        source: 'ReliefLedger members, OCHA 3W',
        columns: () => ['slug', 'name', 'acronym', 'type', 'status', 'provinces', 'sectors', 'website', 'founded_year', 'first_year', 'last_year', 'aliases', 'joined_at', 'listed_from', 'source', 'licence'],
        rows: async (ctx) =>
          (
            await queryRows<Row>(
              db.pool,
              `SELECT o.slug, o.name, o.acronym, o.type, o.status, o.provinces, o.sectors, o.website, o.founded_year, o.first_year, o.last_year, o.aliases, o.joined_at,
                      o.source AS listed_from
                 FROM organisations o
                WHERE o.merged_into_id IS NULL AND o.status <> 'pending'
                  AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM distributions d WHERE d.org_id = o.id AND d.emergency_id = $1 AND d.status <> 'pending_approval')
                       OR EXISTS (SELECT 1 FROM pledges p WHERE p.org_id = o.id AND p.emergency_id = $1 AND p.status <> 'draft'))
                ORDER BY lower(o.name), o.id`,
              [ctx.emergency?.id ?? null],
            )
          ).map(tag('CC BY 4.0 / CC BY-IGO', 'ReliefLedger, OCHA 3W')),
        count: () => this.n(`SELECT count(*)::int AS n FROM organisations WHERE merged_into_id IS NULL AND status <> 'pending'`),
        updatedAt: () => this.max(`SELECT max(updated_at) AS at FROM organisations`),
      },
      emergencies: {
        title: 'Emergencies',
        description: 'Declared emergencies with their figures.',
        formats: ['csv', 'json'],
        licence: LEDGER_LICENCE,
        source: 'ReliefLedger coordination (figures from OCHA and assessments)',
        columns: () => ['slug', 'title', 'hazard', 'status', 'started_on', 'closed_at', 'glide', 'usgs_id', 'magnitude', 'districts', 'killed', 'injured', 'families', 'people', 'homes_destroyed', 'homes_damaged', 'lead_organisation', 'source', 'licence'],
        rows: async (ctx) =>
          (
            await queryRows<Row>(
              db.pool,
              `SELECT e.slug, e.title, e.hazard, e.status, e.started_on, e.closed_at, e.glide, e.usgs_id, e.magnitude,
                      count(ed.*)::int AS districts, COALESCE(sum(ed.killed), 0)::int AS killed, COALESCE(sum(ed.injured), 0)::int AS injured,
                      COALESCE(sum(ed.families), 0)::int AS families, COALESCE(sum(ed.people), 0)::int AS people,
                      COALESCE(sum(ed.homes_destroyed), 0)::int AS homes_destroyed, COALESCE(sum(ed.homes_damaged), 0)::int AS homes_damaged,
                      lo.name AS lead_organisation
                 FROM emergencies e
                 LEFT JOIN emergency_districts ed ON ed.emergency_id = e.id
                 LEFT JOIN organisations lo ON lo.id = e.lead_org_id
                WHERE (e.status <> 'draft' OR $2::boolean) AND ($1::uuid IS NULL OR e.id = $1::uuid)
                GROUP BY e.id, lo.name ORDER BY e.started_on DESC`,
              [ctx.emergency?.id ?? null, isCoordinator(ctx.auth)],
            )
          ).map(tag(LEDGER_LICENCE, 'ReliefLedger')),
        count: () => this.n(`SELECT count(*)::int AS n FROM emergencies WHERE status <> 'draft'`),
        updatedAt: () => this.max(`SELECT max(updated_at) AS at FROM emergencies`),
      },
      items: {
        title: 'Item catalogue and need rules',
        description: 'Items, units and how the need is calculated.',
        formats: ['csv', 'json'],
        licence: LEDGER_LICENCE,
        source: 'Clusters, Sphere standards',
        columns: () => ['code', 'name', 'short_name', 'sector', 'unit', 'need_rule', 'need_factor', 'season', 'standard', 'unit_cost_usd_cents', 'in_grid', 'version', 'source', 'licence'],
        rows: async () =>
          (
            await queryRows<Row>(
              db.pool,
              `SELECT code, name, short_name, sector, unit, need_rule, need_factor, season::text AS season, standard, unit_cost_usd_cents, in_grid, version
                 FROM items WHERE status = 'approved' ORDER BY sort_order, code`,
            )
          ).map(tag(LEDGER_LICENCE, 'ReliefLedger')),
        count: () => this.n(`SELECT count(*)::int AS n FROM items WHERE status = 'approved'`),
        updatedAt: () => this.max(`SELECT max(updated_at) AS at FROM items`),
      },
      boundaries: {
        title: 'District boundaries',
        description: 'Simplified district shapes with P-codes (2026 edition).',
        formats: ['geojson'],
        licence: 'CC BY-IGO',
        source: 'OCHA COD-AB Afghanistan (HDX)',
        columns: () => [],
        rows: async () => [],
        geojson: (ctx) => this.reference.districtsGeo(ctx.emergency?.slug, undefined, ctx.auth),
        count: () => this.n(`SELECT count(*)::int AS n FROM districts`),
        updatedAt: () => this.max(`SELECT max(updated_at) AS at FROM districts`),
      },
      incidents: {
        title: 'Disaster incidents since 2012',
        description: 'District-level records of deaths, injuries, families affected and homes.',
        formats: ['csv', 'json'],
        licence: 'CC BY / CC BY-IGO (per yearly file, see HDX)',
        source: 'OCHA Afghanistan natural disaster incidents (HDX)',
        columns: () => ['date', 'year', 'hazard', 'province_pcode', 'district_pcode', 'province_name', 'district_name', 'killed', 'injured', 'families_affected', 'individuals_affected', 'houses_damaged', 'houses_destroyed', 'source_file', 'source', 'licence'],
        rows: async (ctx) =>
          (
            await queryRows<Row>(
              db.pool,
              `SELECT i.incident_date AS date, i.year, i.hazard, i.province_pcode, i.district_pcode, i.province_name_raw AS province_name,
                      i.district_name_raw AS district_name, i.killed, i.injured, i.families_affected, i.individuals_affected, i.houses_damaged, i.houses_destroyed,
                      i.source_file
                 FROM incidents i
                WHERE $1::uuid IS NULL OR i.district_pcode IN (SELECT district_pcode FROM emergency_districts WHERE emergency_id = $1)
                ORDER BY i.incident_date, i.id`,
              [ctx.emergency?.id ?? null],
            )
          ).map(tag('CC BY / CC BY-IGO', 'OCHA Afghanistan (HDX)')),
        count: () => this.n(`SELECT count(*)::int AS n FROM incidents`),
        updatedAt: () => this.max(`SELECT max(incident_date)::timestamptz AS at FROM incidents`),
      },
      earthquakes: {
        title: 'Earthquakes, M3 and above',
        description: 'Location, depth and magnitude of earthquakes in and near Afghanistan since 1900.',
        formats: ['csv', 'json', 'geojson'],
        licence: 'Public domain (USGS)',
        source: 'USGS earthquake catalogue',
        columns: () => ['event_id', 'time_utc', 'magnitude', 'mag_type', 'place', 'lat', 'lon', 'depth_km', 'alert', 'felt_reports', 'mmi', 'url', 'source', 'licence'],
        rows: async () =>
          (
            await queryRows<Row>(
              db.pool,
              `SELECT event_id, time_utc, magnitude, mag_type, place, lat, lon, depth_km, alert, felt_reports, mmi, url FROM earthquakes ORDER BY time_utc, event_id`,
            )
          ).map(tag('Public domain', 'USGS')),
        geojson: async () => {
          const rows = await queryRows<{ event_id: string; time_utc: Date; magnitude: number; place: string | null; lon: number; lat: number; depth_km: number | null; url: string | null }>(
            db.pool,
            `SELECT event_id, time_utc, magnitude, place, lon, lat, depth_km, url FROM earthquakes ORDER BY time_utc, event_id`,
          );
          return JSON.stringify({
            type: 'FeatureCollection',
            features: rows.map((r) => ({
              type: 'Feature',
              properties: { eventId: r.event_id, time: iso(r.time_utc), magnitude: Number(r.magnitude), place: r.place, depthKm: r.depth_km, url: r.url, source: 'USGS', licence: 'Public domain' },
              geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
            })),
          });
        },
        count: () => this.n(`SELECT count(*)::int AS n FROM earthquakes`),
        updatedAt: () => this.max(`SELECT max(time_utc) AS at FROM earthquakes`),
      },
      funding: {
        title: 'Funding flows',
        description: 'Humanitarian funding to Afghanistan since 2021 (amounts in US dollars).',
        formats: ['csv', 'json'],
        licence: 'FTS terms of use (attribution: OCHA FTS)',
        source: 'OCHA Financial Tracking Service',
        columns: () => ['id', 'date', 'status', 'flow_type', 'boundary', 'amount_usd', 'original_amount', 'original_currency', 'donor', 'donor_type', 'recipient', 'recipient_type', 'sectors', 'plan', 'fts_emergency', 'source', 'licence'],
        rows: async (ctx) =>
          (
            await queryRows<Row>(
              db.pool,
              `SELECT f.id, f.date, f.status, f.flow_type, f.boundary, f.amount_usd, f.original_amount, f.original_currency, f.donor, f.donor_type, f.recipient, f.recipient_type,
                      f.sectors, f.plan, f.fts_emergency
                 FROM funding_flows f
                WHERE $1::uuid IS NULL OR f.id IN (SELECT flow_id FROM emergency_funding_flows WHERE emergency_id = $1)
                ORDER BY f.date NULLS LAST, f.id`,
              [ctx.emergency?.id ?? null],
            )
          ).map(tag('FTS terms', 'OCHA FTS')),
        count: () => this.n(`SELECT count(*)::int AS n FROM funding_flows`),
        updatedAt: () => this.max(`SELECT max(date)::timestamptz AS at FROM funding_flows`),
      },
      baseline: {
        title: 'District baseline',
        description: 'Population by age and sex, households and vulnerable groups per district.',
        formats: ['csv', 'json'],
        licence: 'CC BY (OCHA COD-PS, HDX)',
        source: 'OCHA COD-PS 2027 estimate and 2026 households table (HDX)',
        columns: () => [
          'pcode', 'name', 'province_pcode', 'province_name', 'population', 'population_year', 'rural', 'urban', 'children_0_17', 'women_18_59', 'men_18_59',
          'women_60plus', 'men_60plus', 'households', 'households_basis', 'female_headed_households', 'people_with_disabilities', 'children_under5', 'elderly_65plus',
          'area_sqkm', 'pcode_pre_2026', 'source', 'licence',
        ],
        rows: async (ctx) =>
          (
            await queryRows<Row>(
              db.pool,
              `SELECT d.pcode, d.name, d.province_pcode, p.name AS province_name, d.population, d.population_year, d.rural, d.urban, d.children_0_17, d.women_18_59,
                      d.men_18_59, d.women_60plus, d.men_60plus, d.households, d.households_basis, d.female_headed_households, d.people_with_disabilities,
                      d.children_under5, d.elderly_65plus, d.area_sqkm, d.pcode_pre_2026
                 FROM districts d JOIN provinces p ON p.pcode = d.province_pcode
                WHERE $1::uuid IS NULL OR d.pcode IN (SELECT district_pcode FROM emergency_districts WHERE emergency_id = $1)
                ORDER BY d.pcode`,
              [ctx.emergency?.id ?? null],
            )
          ).map(tag('CC BY', 'OCHA COD-PS (HDX)')),
        count: () => this.n(`SELECT count(*)::int AS n FROM districts`),
        updatedAt: () => this.max(`SELECT max(updated_at) AS at FROM districts`),
      },
    };
  }

  private async publicEmergencies(): Promise<EmergencyRow[]> {
    const ids = await queryRows<{ id: string }>(this.db.pool, `SELECT id FROM emergencies WHERE status <> 'draft' ORDER BY started_on DESC`);
    const out: EmergencyRow[] = [];
    for (const r of ids) {
      const e = await this.emergencies.findById(r.id);
      if (e) out.push(e);
    }
    return out;
  }

  async list(): Promise<z.infer<typeof ExportsList>> {
    const items = await Promise.all(
      Object.entries(this.datasets).map(async ([id, d]) => {
        const [rows, at] = await Promise.all([d.count(), d.updatedAt()]);
        return {
          dataset: id,
          title: d.title,
          description: d.description,
          formats: d.formats,
          rows,
          updatedAt: isoOrThrow(at ?? new Date(0)),
          licence: d.licence,
          source: d.source,
          url: `/v1/exports/${id}.${d.formats[0]}`,
        };
      }),
    );
    return { items };
  }

  /** The export file: CSV (formula-safe), JSON or GeoJSON. */
  async file(
    auth: AuthContext | null,
    dataset: string,
    format: ExportFormat,
    q: { emergency?: string; mine?: boolean },
  ): Promise<{ body: string; contentType: string; filename: string }> {
    const d = Object.hasOwn(this.datasets, dataset) ? this.datasets[dataset] : undefined;
    if (!d || !d.formats.includes(format)) throw notFound('This export');
    if (q.mine && !d.mine) throw new ApiError('validation', { errors: [{ field: 'mine', message: 'Only deliveries and promises have private exports.' }] });
    if (q.mine && !auth) throw new ApiError('unauthenticated', { detail: 'Sign in to export your organisation’s records.' });
    if (q.mine && !auth?.orgId) throw new ApiError('forbidden', { detail: 'Private exports are for organisation members.' });
    const emergency = q.emergency ? await this.emergencies.find(q.emergency, auth) : null;
    const ctx: Ctx = { auth, emergency, mine: !!q.mine };
    if (q.mine) return this.build1(d, dataset, format, ctx);
    // Public files are the same for every caller (coordinators also see draft emergencies): cache per variant.
    const key = `${dataset}|${format}|${emergency?.slug ?? ''}|${isCoordinator(auth) ? 'c' : 'p'}`;
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < EXPORT_CACHE_MS) return hit.value;
    const value = this.build1(d, dataset, format, ctx);
    this.cache.set(key, { at: now, value });
    value.catch(() => this.cache.delete(key));
    if (this.cache.size > EXPORT_CACHE_MAX) {
      for (const [k, v] of this.cache) if (now - v.at >= EXPORT_CACHE_MS || this.cache.size > EXPORT_CACHE_MAX) this.cache.delete(k);
    }
    return value;
  }

  private async build1(d: Dataset, dataset: string, format: ExportFormat, ctx: Ctx): Promise<{ body: string; contentType: string; filename: string }> {
    const { emergency } = ctx;
    const q = { mine: ctx.mine };
    const base = `relief-ledger-${dataset}${emergency ? `-${emergency.slug}` : ''}${q.mine ? '-mine' : ''}`;
    if (format === 'geojson') {
      return { body: await d.geojson!(ctx), contentType: 'application/geo+json', filename: `${base}.geojson` };
    }
    const rows = await d.rows(ctx);
    if (format === 'csv') return { body: toCsv(d.columns(ctx), rows), contentType: 'text/csv; charset=utf-8', filename: `${base}.csv` };
    return {
      body: JSON.stringify({ dataset, title: d.title, licence: d.licence, source: d.source, generatedAt: new Date().toISOString(), emergency: emergency?.slug ?? null, rows }),
      contentType: 'application/json; charset=utf-8',
      filename: `${base}.json`,
    };
  }
}
