import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { ApiError, FieldError, notFound } from '../common/problem';
import { decodeCursor, encodeCursor, tsKey } from '../common/pagination';
import { appToday, pledgeExpiryCutoff } from '../common/clock';
import { daysBetween, formatDay, iso, isoOrThrow, kabulToday } from '../common/time';
import {
  Activity,
  DistrictInEmergency,
  EmergencyDetail,
  EmergencyOrganisation,
  FundingView,
  GridResponse,
  TCell,
  TEmergencySummary,
  TOrgRef,
  VillageEstimates,
} from '../contract/schemas';
import { EmergencyGap, GapService, toGridRow, topGaps } from '../gap/gap.service';
import { makeCell, sumCells } from '../gap/gap.math';
import { OrgCols, orgRef, publicCoords, publicDistributions, publicPledges, suppressSmall } from '../ledger/views';
import { openPledgeSql } from '../ledger/ledger.repo';
import { satelliteDamage } from '../public/context.repo';
import { floodExtents, floodExtentsGeo } from '../public/floods.repo';
import { emergencyVillages } from '../public/villages.repo';

export interface EmergencyRow {
  id: string;
  slug: string;
  title: string;
  hazard: TEmergencySummary['hazard'];
  status: TEmergencySummary['status'];
  glide: string | null;
  usgs_id: string | null;
  started_on: string;
  description: string;
  epicentre_lon: number | null;
  epicentre_lat: number | null;
  sources: { label: string; url: string }[];
  declared_by_org_id: string | null;
  lead_org_id: string | null;
  damage_source: string | null;
  tracked_items: string[] | null;
  magnitude: number | null;
  closed_at: Date | null;
  updated_at: Date;
  last_change: Date;
  is_demo: boolean;
}

const EMERGENCY_SQL = `
  SELECT e.id, e.slug, e.title, e.hazard, e.status, e.glide, e.usgs_id, e.started_on, e.description, e.epicentre_lon, e.epicentre_lat,
         e.sources, e.declared_by_org_id, e.lead_org_id, e.damage_source, e.tracked_items, e.magnitude, e.closed_at, e.updated_at, e.is_demo,
         GREATEST(e.updated_at,
                  (SELECT max(updated_at) FROM distributions WHERE emergency_id = e.id AND status <> 'pending_approval'),
                  (SELECT max(updated_at) FROM pledges WHERE emergency_id = e.id AND status <> 'draft'),
                  (SELECT max(updated_at) FROM emergency_districts WHERE emergency_id = e.id)) AS last_change
    FROM emergencies e`;

const STATUS_ORDER: Record<string, number> = { active: 0, recovery: 1, draft: 2, closed: 3 };

export type ActivityItem = z.infer<typeof Activity>;
type EmergencyOrg = z.infer<typeof EmergencyOrganisation>;

interface OrgItemSum extends OrgCols {
  org_id: string;
  item_code: string;
  delivered: number;
  promised: number;
}

/** Delivered and still-promised quantities per organisation and item (optionally in one district). */
function orgItemSums(db: Queryable, emergencyId: string, district: string | null): Promise<OrgItemSum[]> {
  return queryRows<OrgItemSum>(
    db,
    `WITH counted AS (
       SELECT d.org_id, d.district_pcode, l.item_code, l.quantity, l.pledge_id
         FROM distributions d JOIN distribution_lines l ON l.distribution_id = d.id
        WHERE d.emergency_id = $1 AND d.status IN ('submitted', 'verified', 'flagged')
     ),
     against AS (SELECT pledge_id, SUM(quantity) AS q FROM counted WHERE pledge_id IS NOT NULL GROUP BY pledge_id)
     SELECT x.org_id, x.item_code, SUM(x.delivered)::bigint AS delivered, SUM(x.promised)::bigint AS promised,
            o.id AS o_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status
       FROM (
         SELECT org_id, item_code, quantity AS delivered, 0 AS promised FROM counted WHERE ($2::text IS NULL OR district_pcode = $2)
         UNION ALL
         SELECT p.org_id, p.item_code, 0, GREATEST(0, p.quantity - COALESCE(a.q, 0))
           FROM pledges p LEFT JOIN against a ON a.pledge_id = p.id
          WHERE p.emergency_id = $1 AND ${openPledgeSql('p', '$3')} AND ($2::text IS NULL OR p.district_pcode = $2)
       ) x
       JOIN organisations o ON o.id = x.org_id
      GROUP BY x.org_id, x.item_code, o.id`,
    [emergencyId, district, pledgeExpiryCutoff()],
  );
}

const ACTIVITY_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

/** (time, kind, id) of the activity cursor, checked so a crafted cursor is a 400. */
function activityCursor(c: (string | number)[] | null): [string, string, string] | null {
  if (!c) return null;
  const [t, kind, id] = c;
  if (typeof t !== 'string' || !ACTIVITY_TS.test(t) || typeof kind !== 'string' || !['distribution', 'pledge', 'verification'].includes(kind) || typeof id !== 'string') {
    throw new ApiError('validation', { errors: [{ field: 'cursor', message: 'The cursor is not valid. Start again without it.' }] });
  }
  return [t, kind, id];
}

@Injectable()
export class EmergenciesService {
  constructor(
    private readonly db: DbService,
    private readonly gap: GapService,
  ) {}

  /** Drafts are visible to coordinators only; everyone else gets 404. */
  async find(slug: string, auth: AuthContext | null, db: Queryable = this.db.pool): Promise<EmergencyRow> {
    const e = await queryOne<EmergencyRow>(db, `${EMERGENCY_SQL} WHERE e.slug = $1`, [slug]);
    if (!e || (e.status === 'draft' && !isCoordinator(auth))) throw notFound('This emergency');
    return e;
  }

  async findById(id: string, db: Queryable = this.db.pool): Promise<EmergencyRow | null> {
    return queryOne<EmergencyRow>(db, `${EMERGENCY_SQL} WHERE e.id = $1`, [id]);
  }

  /**
   * First step of a ledger write (DB-6): share-locks the emergency inside the write
   * transaction, then reads it. Writers run side by side; a coordinator closing the
   * emergency waits for them, and writes after the close see it closed.
   */
  async lockForRecords(tx: Queryable, id: string, field = 'emergencySlug', lateEntry?: { deliveredOn: string }): Promise<EmergencyRow> {
    await tx.query(`SELECT 1 FROM emergencies WHERE id = $1 FOR SHARE`, [id]);
    const e = await this.findById(id, tx);
    if (!e) throw notFound('This emergency');
    EmergenciesService.assertOpenForRecords(e, field, lateEntry);
    return e;
  }

  summary(e: EmergencyRow, gap: EmergencyGap): TEmergencySummary {
    const figures = { killed: 0, injured: 0, families: 0, people: 0, homesDestroyed: 0, homesDamaged: 0 };
    for (const d of gap.districts) {
      figures.killed += d.figures.killed;
      figures.injured += d.figures.injured;
      figures.families += d.figures.families;
      figures.people += d.figures.people;
      figures.homesDestroyed += d.figures.homesDestroyed;
      figures.homesDamaged += d.figures.homesDamaged;
    }
    // Day N runs on the application clock (decision 10); a closed emergency stops at its closing day.
    const end = e.status === 'closed' && e.closed_at ? kabulToday(e.closed_at) : appToday();
    return {
      id: e.id,
      slug: e.slug,
      title: e.title,
      hazard: e.hazard,
      status: e.status,
      glide: e.glide,
      usgsId: e.usgs_id,
      startedOn: e.started_on,
      provinces: [...new Set(gap.districts.map((d) => d.provinceName))].sort((a, b) => a.localeCompare(b)),
      districtCount: gap.districts.length,
      figures,
      totals: gap.totals as TCell[],
      orgCount: gap.orgCount,
      updatedAt: isoOrThrow(e.last_change ?? e.updated_at),
      epicentre: e.epicentre_lon !== null && e.epicentre_lat !== null ? { lon: e.epicentre_lon, lat: e.epicentre_lat } : null,
      topGaps: topGaps(gap.totals),
      day: Math.max(0, daysBetween(e.started_on, end)),
      magnitude: e.magnitude,
    };
  }

  async summaryOf(e: EmergencyRow): Promise<TEmergencySummary> {
    return this.summary(e, await this.gap.forEmergency(e));
  }

  async list(status: string | undefined, auth: AuthContext | null): Promise<TEmergencySummary[]> {
    if (status === 'draft' && !isCoordinator(auth)) return [];
    const rows = await queryRows<EmergencyRow>(
      this.db.pool,
      `${EMERGENCY_SQL} WHERE ($1::text IS NULL AND e.status <> 'draft') OR e.status = $1 ORDER BY e.started_on DESC, e.slug`,
      [status ?? null],
    );
    const out = await Promise.all(rows.map((e) => this.summaryOf(e)));
    return out.sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) || b.startedOn.localeCompare(a.startedOn));
  }

  private async orgRefById(id: string | null): Promise<TOrgRef | null> {
    if (!id) return null;
    const r = await queryOne<OrgCols>(
      this.db.pool,
      `SELECT id AS o_id, slug AS o_slug, name AS o_name, acronym AS o_acronym, type AS o_type, status AS o_status FROM organisations WHERE id = $1`,
      [id],
    );
    return r ? orgRef(r) : null;
  }

  async detail(slug: string, auth: AuthContext | null): Promise<z.infer<typeof EmergencyDetail>> {
    const e = await this.find(slug, auth);
    const [summary, declaredBy, leadOrg, damage, floods] = await Promise.all([
      this.summaryOf(e),
      this.orgRefById(e.declared_by_org_id),
      this.orgRefById(e.lead_org_id),
      satelliteDamage(this.db.pool, e.id),
      floodExtents(this.db.pool, e.id),
    ]);
    return {
      ...summary,
      description: e.description,
      sources: Array.isArray(e.sources) ? e.sources : [],
      declaredBy,
      leadOrg,
      damageSource: e.damage_source,
      trackedItems: e.tracked_items,
      demo: e.is_demo,
      satelliteDamage: damage,
      floodExtents: floods,
    };
  }

  /** UNOSAT flood and mudflow outlines for the emergency map (GeoJSON text). */
  async floodExtentsGeo(slug: string, auth: AuthContext | null): Promise<string> {
    const e = await this.find(slug, auth);
    return floodExtentsGeo(this.db.pool, e.id);
  }

  /** Village-level model estimates in the emergency's districts (or one of them). */
  async villages(slug: string, q: { district?: string; limit: number; cursor?: string }, auth: AuthContext | null): Promise<z.infer<typeof VillageEstimates>> {
    const e = await this.find(slug, auth);
    if (q.district) {
      const inEmergency = await queryOne<{ ok: boolean }>(
        this.db.pool,
        'SELECT true AS ok FROM emergency_districts WHERE emergency_id = $1 AND district_pcode = $2',
        [e.id, q.district],
      );
      if (!inEmergency) throw notFound('This district in the emergency');
    }
    return emergencyVillages(this.db.pool, e.id, q);
  }

  async grid(slug: string, sort: 'missing' | 'name' | 'need', province: string | undefined, auth: AuthContext | null): Promise<z.infer<typeof GridResponse>> {
    const e = await this.find(slug, auth);
    const gap = await this.gap.forEmergency(e);
    const districts = province ? gap.districts.filter((d) => d.provincePcode === province) : gap.districts;
    const sorted = [...districts].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'need') return b.figures.families - a.figures.families || a.name.localeCompare(b.name);
      return b.missingPct - a.missingPct || b.figures.families - a.figures.families || a.name.localeCompare(b.name);
    });
    const codes = gap.items.map((i) => i.code);
    return {
      items: gap.items,
      rows: sorted.map(toGridRow),
      totals: (province ? sumCells(codes, districts.map((d) => d.cells)) : gap.totals) as TCell[],
    };
  }

  async district(slug: string, pcode: string, auth: AuthContext | null): Promise<z.infer<typeof DistrictInEmergency>> {
    const e = await this.find(slug, auth);
    const gap = await this.gap.forEmergency(e);
    const d = gap.districts.find((x) => x.pcode === pcode);
    if (!d) throw notFound('This district in the emergency');

    const placeIds = [...gap.places.values()].filter((p) => p.districtPcode === pcode).map((p) => p.placeId);
    const [places, lastDeliveries, access, orgSums, orgStats, distIds, pledgeIds, reached] = await Promise.all([
      queryRows<{ id: string; name: string; district_pcode: string; lon: number | null; lat: number | null; source: 'osm' | 'gazetteer' | 'field'; confirmed: boolean; code: string | null }>(
        this.db.pool,
        `SELECT id, name, district_pcode, lon, lat, source, confirmed, code FROM places WHERE id = ANY($1::uuid[])`,
        [placeIds],
      ),
      queryRows<{ place_id: string; delivered_on: string; item_code: string; quantity: number }>(
        this.db.pool,
        `SELECT DISTINCT ON (d.place_id) d.place_id, d.delivered_on, l.item_code, l.quantity
           FROM distributions d JOIN distribution_lines l ON l.distribution_id = d.id
          WHERE d.emergency_id = $1 AND d.district_pcode = $2 AND d.place_id IS NOT NULL AND d.status IN ('submitted', 'verified', 'flagged')
          ORDER BY d.place_id, d.delivered_on DESC, d.recorded_at DESC, l.line_no`,
        [e.id, pcode],
      ),
      queryRows<{ place_id: string; access: string | null }>(
        this.db.pool,
        // Road access is optional on an assessment (A-6): the latest accepted one that gives it.
        `SELECT DISTINCT ON (place_id) place_id, access FROM assessments
          WHERE emergency_id = $1 AND district_pcode = $2 AND place_id IS NOT NULL AND status = 'accepted' AND access IS NOT NULL
          ORDER BY place_id, assessed_on DESC, created_at DESC`,
        [e.id, pcode],
      ),
      orgItemSums(this.db.pool, e.id, pcode),
      queryRows<{ org_id: string; families: number }>(
        this.db.pool,
        `SELECT org_id, SUM(households_reached)::bigint AS families FROM distributions
          WHERE emergency_id = $1 AND district_pcode = $2 AND status IN ('submitted', 'verified', 'flagged') GROUP BY org_id`,
        [e.id, pcode],
      ),
      queryRows<{ id: string }>(
        this.db.pool,
        `SELECT id FROM distributions WHERE emergency_id = $1 AND district_pcode = $2 AND status <> 'pending_approval'
          ORDER BY recorded_at DESC, id DESC LIMIT 50`,
        [e.id, pcode],
      ),
      queryRows<{ id: string }>(
        this.db.pool,
        `SELECT id FROM pledges p WHERE p.emergency_id = $1 AND p.district_pcode = $2 AND ${openPledgeSql('p', '$3')} ORDER BY p.created_at DESC, p.id DESC LIMIT 200`,
        [e.id, pcode, pledgeExpiryCutoff()],
      ),
      // People reached in the district, summed over counted deliveries (decision 7: groups only as district totals).
      queryOne<{ families: number; women: number | null; men: number | null; girls: number | null; boys: number | null; fhh: number | null; pwd: number | null }>(
        this.db.pool,
        `SELECT COALESCE(SUM(households_reached), 0)::bigint AS families, SUM(reached_women)::bigint AS women, SUM(reached_men)::bigint AS men,
                SUM(reached_girls)::bigint AS girls, SUM(reached_boys)::bigint AS boys, SUM(female_headed_families)::bigint AS fhh,
                SUM(people_with_disabilities)::bigint AS pwd
           FROM distributions WHERE emergency_id = $1 AND district_pcode = $2 AND status IN ('submitted', 'verified', 'flagged')`,
        [e.id, pcode],
      ),
    ]);

    const lastBy = new Map(lastDeliveries.map((l) => [l.place_id, l]));
    const accessBy = new Map(access.map((a) => [a.place_id, a.access]));
    const placeRows = places
      .map((p) => {
        const g = gap.places.get(p.id)!;
        const last = lastBy.get(p.id);
        // Public precision (decision 7): rounded, and no point for an unconfirmed village.
        const point = publicCoords({ lon: p.lon, lat: p.lat, confirmed: p.confirmed });
        return {
          id: p.id,
          name: p.name,
          districtPcode: p.district_pcode,
          lon: point.lon,
          lat: point.lat,
          source: p.source,
          confirmed: p.confirmed,
          code: p.code,
          cells: g.cells,
          lastDeliveryOn: last?.delivered_on ?? null,
          lastDelivery: last ? { on: last.delivered_on, itemCode: last.item_code, quantity: last.quantity } : null,
          families: g.figures?.families ?? 0,
          missingPct: g.missingPct,
          deliveredPct: g.deliveredPct,
          access: accessBy.get(p.id) ?? null,
        };
      })
      .sort((a, b) => b.families - a.families || a.name.localeCompare(b.name));

    const familiesBy = new Map(orgStats.map((o) => [o.org_id, o.families]));
    const orgs = new Map<string, { ref: TOrgRef; delivered: number; pledgedOpen: number; items: Set<string>; byItem: { itemCode: string; delivered: number; promised: number }[] }>();
    for (const s of orgSums) {
      const o = orgs.get(s.org_id) ?? { ref: orgRef(s), delivered: 0, pledgedOpen: 0, items: new Set<string>(), byItem: [] };
      o.delivered += s.delivered;
      o.pledgedOpen += s.promised;
      if (s.delivered > 0 || s.promised > 0) o.items.add(s.item_code);
      o.byItem.push({ itemCode: s.item_code, delivered: s.delivered, promised: s.promised });
      orgs.set(s.org_id, o);
    }
    const organisations = [...orgs.entries()]
      .map(([id, o]) => ({
        ...o.ref,
        delivered: o.delivered,
        pledgedOpen: o.pledgedOpen,
        items: [...o.items].sort(),
        householdsReached: familiesBy.get(id) ?? 0,
        byItem: o.byItem.sort((a, b) => a.itemCode.localeCompare(b.itemCode)),
      }))
      .filter((o) => o.delivered > 0 || o.pledgedOpen > 0)
      .sort((a, b) => b.householdsReached - a.householdsReached || b.delivered - a.delivered || a.name.localeCompare(b.name));

    const [distributions, pledges] = await Promise.all([
      publicDistributions(this.db.pool, distIds.map((r) => r.id)),
      publicPledges(this.db.pool, pledgeIds.map((r) => r.id)),
    ]);
    return {
      emergency: { slug: e.slug, title: e.title },
      district: { pcode: d.pcode, name: d.name, nameLocal: d.nameLocal, provinceName: d.provinceName, population: d.population, households: d.households },
      figures: d.figures,
      cells: d.cells as TCell[],
      missingPct: d.missingPct,
      deliveredPct: d.deliveredPct,
      places: placeRows,
      organisations,
      distributions,
      pledges,
      reachedTotals: {
        families: Number(reached?.families ?? 0),
        women: suppressSmall(reached?.women === null || reached?.women === undefined ? null : Number(reached.women)),
        men: suppressSmall(reached?.men === null || reached?.men === undefined ? null : Number(reached.men)),
        girls: suppressSmall(reached?.girls === null || reached?.girls === undefined ? null : Number(reached.girls)),
        boys: suppressSmall(reached?.boys === null || reached?.boys === undefined ? null : Number(reached.boys)),
        femaleHeadedFamilies: suppressSmall(reached?.fhh === null || reached?.fhh === undefined ? null : Number(reached.fhh)),
        peopleWithDisabilities: suppressSmall(reached?.pwd === null || reached?.pwd === undefined ? null : Number(reached.pwd)),
      },
    };
  }

  async activity(slug: string, limit: number, cursor: string | undefined, auth: AuthContext | null): Promise<{ items: ActivityItem[]; nextCursor: string | null }> {
    const e = await this.find(slug, auth);
    const c = activityCursor(decodeCursor(cursor, 3));
    // Each branch is cut at the cursor and limited before the merge (DB-18). Keys keep microseconds (DB-2).
    // A delivery appears at the Kabul day it became public (decision 7: no exact field times in public).
    const after = `($2::timestamptz IS NULL OR (x.at, x.kind, x.id) < ($2::timestamptz, $3::text, $4::text))`;
    const rows = await queryRows<{ kind: 'distribution' | 'pledge' | 'verification'; at: Date; cursor_ts: string; id: string; ref_id: string | null }>(
      this.db.pool,
      `SELECT kind, at, ${tsKey('at')} AS cursor_ts, id, ref_id FROM (
          (SELECT x.* FROM (
             SELECT 'distribution'::text AS kind,
                    (date_trunc('day', COALESCE(d.approved_at, d.created_at) AT TIME ZONE 'Asia/Kabul') AT TIME ZONE 'Asia/Kabul') AS at,
                    d.id::text AS id, NULL::text AS ref_id
               FROM distributions d WHERE d.emergency_id = $1 AND d.status <> 'pending_approval') x
            WHERE ${after} ORDER BY x.at DESC, x.id DESC LIMIT $5)
          UNION ALL
          (SELECT x.* FROM (
             SELECT 'pledge'::text AS kind, p.created_at AS at, p.id::text AS id, NULL::text AS ref_id
               FROM pledges p WHERE p.emergency_id = $1 AND p.status <> 'draft') x
            WHERE ${after} ORDER BY x.at DESC, x.id DESC LIMIT $5)
          UNION ALL
          (SELECT x.* FROM (
             SELECT 'verification'::text AS kind, ev.at, 'ev' || lpad(ev.id::text, 12, '0') AS id, ev.distribution_id::text AS ref_id
               FROM distribution_events ev JOIN distributions d ON d.id = ev.distribution_id
              WHERE d.emergency_id = $1 AND ev.action = 'verified' AND d.status <> 'pending_approval') x
            WHERE ${after} ORDER BY x.at DESC, x.id DESC LIMIT $5)
        ) u
       ORDER BY at DESC, kind DESC, id DESC
       LIMIT $5`,
      [e.id, c?.[0] ?? null, c?.[1] ?? null, c?.[2] ?? null, limit + 1],
    );
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const distIds = page.filter((r) => r.kind === 'distribution').map((r) => r.id);
    const pledgeIds = page.filter((r) => r.kind === 'pledge').map((r) => r.id);
    const verifiedIds = page.filter((r) => r.kind === 'verification').map((r) => r.ref_id!);
    const [dists, pledges, verified] = await Promise.all([
      publicDistributions(this.db.pool, distIds),
      publicPledges(this.db.pool, pledgeIds),
      queryRows<OrgCols & { id: string; reference: string; level: 1 | 2 | 3 | 4 }>(
        this.db.pool,
        `SELECT d.id, d.reference, d.level, o.id AS o_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status
           FROM distributions d JOIN organisations o ON o.id = d.org_id WHERE d.id = ANY($1::uuid[])`,
        [verifiedIds],
      ),
    ]);
    const dBy = new Map(dists.map((d) => [d.id, d]));
    const pBy = new Map(pledges.map((p) => [p.id, p]));
    const vBy = new Map(verified.map((v) => [v.id, v]));
    const items: ActivityItem[] = [];
    for (const r of page) {
      const at = isoOrThrow(r.at);
      if (r.kind === 'distribution' && dBy.has(r.id)) items.push({ kind: 'distribution', at, distribution: dBy.get(r.id)! });
      else if (r.kind === 'pledge' && pBy.has(r.id)) items.push({ kind: 'pledge', at, pledge: pBy.get(r.id)! });
      else if (r.kind === 'verification' && vBy.has(r.ref_id!)) {
        const v = vBy.get(r.ref_id!)!;
        items.push({ kind: 'verification', at, distributionId: v.id, reference: v.reference, level: v.level, org: orgRef(v) });
      }
    }
    const last = page[page.length - 1];
    return { items, nextCursor: hasMore && last ? encodeCursor([last.cursor_ts, last.kind, last.id]) : null };
  }

  async organisations(slug: string, auth: AuthContext | null): Promise<{ items: EmergencyOrg[] }> {
    const e = await this.find(slug, auth);
    const [gap, sums, stats] = await Promise.all([
      this.gap.forEmergency(e),
      orgItemSums(this.db.pool, e.id, null),
      queryRows<{
        org_id: string;
        n: number;
        families: number;
        l1: number;
        l2: number;
        l3: number;
        l4: number;
        districts: string[];
        last_entry: Date | null;
      }>(
        this.db.pool,
        `SELECT d.org_id, count(*)::int AS n, SUM(d.households_reached)::bigint AS families,
                count(*) FILTER (WHERE d.level = 1)::int AS l1, count(*) FILTER (WHERE d.level = 2)::int AS l2,
                count(*) FILTER (WHERE d.level = 3)::int AS l3, count(*) FILTER (WHERE d.level = 4)::int AS l4,
                array_agg(DISTINCT dist.name ORDER BY dist.name) AS districts,
                (SELECT max(recorded_at) FROM distributions x WHERE x.org_id = d.org_id AND x.emergency_id = $1 AND x.status <> 'pending_approval') AS last_entry
           FROM distributions d JOIN districts dist ON dist.pcode = d.district_pcode
          WHERE d.emergency_id = $1 AND d.status IN ('submitted', 'verified', 'flagged')
          GROUP BY d.org_id`,
        [e.id],
      ),
    ]);
    const statsBy = new Map(stats.map((s) => [s.org_id, s]));
    const needBy = new Map(gap.totals.map((t) => [t.itemCode, t.need]));
    const orgs = new Map<string, { ref: TOrgRef; delivered: Map<string, number>; promised: Map<string, number>; pledgedOpen: number }>();
    for (const s of sums) {
      const o = orgs.get(s.org_id) ?? { ref: orgRef(s), delivered: new Map(), promised: new Map(), pledgedOpen: 0 };
      o.delivered.set(s.item_code, (o.delivered.get(s.item_code) ?? 0) + s.delivered);
      o.promised.set(s.item_code, (o.promised.get(s.item_code) ?? 0) + s.promised);
      o.pledgedOpen += s.promised;
      orgs.set(s.org_id, o);
    }
    const items: EmergencyOrg[] = [];
    for (const [id, o] of orgs) {
      const st = statsBy.get(id);
      if (!st && o.pledgedOpen === 0) continue;
      const mix = { 1: st?.l1 ?? 0, 2: st?.l2 ?? 0, 3: st?.l3 ?? 0, 4: st?.l4 ?? 0 };
      // Typical level: the most common one; on a tie the lower (more cautious) level.
      let typical: 1 | 2 | 3 | 4 | null = null;
      for (const lvl of [1, 2, 3, 4] as const) if (mix[lvl] > 0 && (typical === null || mix[lvl] > mix[typical])) typical = lvl;
      items.push({
        ...o.ref,
        delivered: gap.items.map((i) => makeCell(i.code, needBy.get(i.code) ?? 0, o.delivered.get(i.code) ?? 0, o.promised.get(i.code) ?? 0)) as TCell[],
        pledgedOpen: o.pledgedOpen,
        distributions: st?.n ?? 0,
        familiesReached: st?.families ?? 0,
        districts: st?.districts ?? [],
        levelMix: mix,
        typicalLevel: typical,
        lastEntryAt: iso(st?.last_entry ?? null),
      });
    }
    items.sort((a, b) => b.familiesReached - a.familiesReached || b.pledgedOpen - a.pledgedOpen || a.name.localeCompare(b.name));
    return { items };
  }

  async funding(slug: string, auth: AuthContext | null): Promise<z.infer<typeof FundingView>> {
    const e = await this.find(slug, auth);
    const [gap, flows, byYear] = await Promise.all([
      this.gap.forEmergency(e),
      queryRows<{ id: string; date: string | null; donor: string; recipient: string; amount_usd: number; status: string; sectors: string[]; boundary: string | null }>(
        this.db.pool,
        `SELECT f.id, f.date, f.donor, f.recipient, f.amount_usd, f.status, f.sectors, f.boundary
           FROM emergency_funding_flows ef JOIN funding_flows f ON f.id = ef.flow_id
          WHERE ef.emergency_id = $1
          ORDER BY f.date DESC NULLS LAST, f.amount_usd DESC, f.id`,
        [e.id],
      ),
      queryRows<{ year: number; funded: number; flows: number }>(
        this.db.pool,
        // DB-8: money into the country only (internal flows were counted when they came in); no fixed end year.
        `SELECT EXTRACT(YEAR FROM date)::int AS year, SUM(amount_usd)::bigint AS funded, count(*)::int AS flows
           FROM funding_flows
          WHERE date >= DATE '2021-01-01' AND status <> 'pledge' AND COALESCE(boundary, 'incoming') = 'incoming'
          GROUP BY 1 ORDER BY 1`,
      ),
    ]);
    const counted = flows.filter((f) => f.status !== 'pledge' && (f.boundary ?? 'incoming') === 'incoming');
    const donors = new Map<string, number>();
    for (const f of counted) donors.set(f.donor, (donors.get(f.donor) ?? 0) + f.amount_usd);
    const costOf = new Map(gap.items.map((i) => [i.code, i.unitCostUsdCents]));
    const requiredUsd = gap.items.every((i) => i.unitCostUsdCents !== null)
      ? gap.totals.reduce((s, c) => s + Math.floor((c.need * (costOf.get(c.itemCode) ?? 0)) / 100), 0)
      : null;
    return {
      emergency: { slug: e.slug, title: e.title },
      requiredUsd,
      fundedUsd: counted.reduce((s, f) => s + f.amount_usd, 0),
      byItem: gap.totals.map((c) => {
        const cents = costOf.get(c.itemCode) ?? null;
        return {
          itemCode: c.itemCode,
          missing: c.missing,
          unitCostUsdCents: cents,
          missingValueUsd: cents === null ? null : Math.floor((c.missing * cents) / 100),
          promisedValueUsd: cents === null ? null : Math.floor((c.promised * cents) / 100),
        };
      }),
      flows: flows.map((f) => ({ id: f.id, date: f.date, donor: f.donor, recipient: f.recipient, amountUsd: f.amount_usd, status: f.status, sectors: f.sectors, boundary: f.boundary })),
      donors: [...donors.entries()].map(([donor, amountUsd]) => ({ donor, amountUsd })).sort((a, b) => b.amountUsd - a.amountUsd || a.donor.localeCompare(b.donor)),
      countryByYear: byYear.map((y) => ({ year: y.year, fundedUsd: y.funded, flows: y.flows })),
    };
  }

  /** Checks used by write paths: the emergency must take new records. */
  /**
   * Records need an open emergency. One exception (docs/API_CONTRACT.md, I-4):
   * an entry sent for approval (`lateEntry`) may still be added to a closed
   * emergency when the delivery happened on or before the day it closed, so
   * deliveries recorded offline before the closing are not lost.
   */
  static assertOpenForRecords(e: EmergencyRow, field = 'emergencySlug', lateEntry?: { deliveredOn: string }): void {
    if (e.status === 'draft') throw notFound('This emergency');
    if (e.status !== 'closed') return;
    const closedOn = e.closed_at ? kabulToday(e.closed_at) : null;
    if (lateEntry && closedOn && lateEntry.deliveredOn <= closedOn) return;
    const when = closedOn ? ` on ${formatDay(closedOn)}` : '';
    const errors: FieldError[] = [{ field, message: `The emergency was closed${when}.`, closedAt: iso(e.closed_at), closedOn }];
    if (lateEntry && closedOn) errors.push({ field: 'deliveredOn', message: `This delivery is after the emergency closed (${formatDay(closedOn)}).` });
    throw new ApiError('conflict', {
      detail: lateEntry
        ? `This emergency was closed${when}. Only deliveries made on or before that day can still be sent for approval.`
        : `This emergency was closed${when}. Deliveries made before it closed can still be sent for approval (submitForApproval: true); no other entries, edits, promises or assessments are accepted.`,
      errors,
    });
  }
}

