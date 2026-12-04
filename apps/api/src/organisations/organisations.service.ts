import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import { queryOne, queryRows } from '../db/pool';
import { notFound } from '../common/problem';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { addDays, iso } from '../common/time';
import { appToday } from '../common/clock';
import { OrgListRow, OrgProfile, TCell } from '../contract/schemas';
import { GapService } from '../gap/gap.service';
import { makeCell } from '../gap/gap.math';
import { pledgeViews, publicDistributions, stripPledge } from '../ledger/views';
import { EmergenciesService } from '../emergencies/emergencies.service';
import { likeContains } from '../public/reference.service';
import { orgPresence } from '../public/context.repo';

interface OrgRow {
  id: string;
  slug: string;
  name: string;
  acronym: string | null;
  type: z.infer<typeof OrgListRow>['type'];
  status: z.infer<typeof OrgListRow>['status'];
  website: string | null;
  registration_no: string | null;
  hq_province: string | null;
  joined_at: Date | null;
  provinces: string[];
  sectors: string[];
  first_year: number | null;
  last_year: number | null;
  contact_email: string | null;
  public_email?: string | null;
  founded_year: number | null;
  aliases: string[];
}

const FAMILIES_WINDOW_DAYS = 60;

@Injectable()
export class OrganisationsService {
  constructor(
    private readonly db: DbService,
    private readonly gap: GapService,
    private readonly emergencies: EmergenciesService,
  ) {}

  async list(q: { q?: string; type?: string; status?: string; limit: number; cursor?: string }) {
    const c = decodeCursor(q.cursor, 2);
    // Applications (status pending) are not public (decision 2, SEC-6). The cursor key comes from SQL lower() (DB-2).
    const rows = await queryRows<OrgRow & { sort_name: string }>(
      this.db.pool,
      `SELECT id, slug, name, acronym, type, status, provinces, sectors, last_year, lower(name) AS sort_name
         FROM organisations
        WHERE merged_into_id IS NULL AND status <> 'pending'
          AND ($1::text IS NULL OR name ILIKE $1 OR acronym ILIKE $1 OR EXISTS (SELECT 1 FROM unnest(aliases) a WHERE a ILIKE $1))
          AND ($2::text IS NULL OR type = $2)
          AND ($3::text IS NULL OR status = $3)
          AND ($4::text IS NULL OR (lower(name), id) > ($4::text, $5::uuid))
        ORDER BY lower(name), id
        LIMIT $6`,
      [q.q ? likeContains(q.q) : null, q.type ?? null, q.status ?? null, c ? String(c[0]) : null, c ? String(c[1]) : null, q.limit + 1],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        acronym: r.acronym,
        type: r.type,
        status: r.status,
        provinces: r.provinces,
        sectors: r.sectors,
        lastYear: r.last_year,
      })),
      nextCursor: hasMore && last ? encodeCursor([last.sort_name, last.id]) : null,
    };
  }

  async profile(slug: string): Promise<z.infer<typeof OrgProfile>> {
    const o = await queryOne<OrgRow>(
      this.db.pool,
      `SELECT o.id, o.slug, o.name, o.acronym, o.type, o.status, o.website, o.registration_no, p.name AS hq_province, o.joined_at,
              o.provinces, o.sectors, o.first_year, o.last_year, o.contact_email, o.public_email, o.founded_year, o.aliases
         FROM organisations o LEFT JOIN provinces p ON p.pcode = o.hq_province_pcode
        WHERE o.slug = $1 AND o.merged_into_id IS NULL AND o.status <> 'pending'`,
      [slug],
    );
    if (!o) throw notFound('This organisation');

    const [emergencyRows, recentIds, funding, families, latest, districts, pledgeIds, corrections, presence] = await Promise.all([
      queryRows<{ id: string; slug: string; title: string; n: number; families: number; l1: number; l2: number; l3: number; l4: number }>(
        this.db.pool,
        `SELECT e.id, e.slug, e.title,
                count(d.id) FILTER (WHERE d.status IN ('submitted', 'verified', 'flagged'))::int AS n,
                COALESCE(SUM(d.households_reached) FILTER (WHERE d.status IN ('submitted', 'verified', 'flagged')), 0)::bigint AS families,
                count(d.id) FILTER (WHERE d.level = 1 AND d.status IN ('submitted', 'verified', 'flagged'))::int AS l1,
                count(d.id) FILTER (WHERE d.level = 2 AND d.status IN ('submitted', 'verified', 'flagged'))::int AS l2,
                count(d.id) FILTER (WHERE d.level = 3 AND d.status IN ('submitted', 'verified', 'flagged'))::int AS l3,
                count(d.id) FILTER (WHERE d.level = 4 AND d.status IN ('submitted', 'verified', 'flagged'))::int AS l4
           FROM emergencies e
           LEFT JOIN distributions d ON d.emergency_id = e.id AND d.org_id = $1
          WHERE e.status <> 'draft'
            AND (EXISTS (SELECT 1 FROM distributions x WHERE x.emergency_id = e.id AND x.org_id = $1 AND x.status IN ('submitted', 'verified', 'flagged'))
              OR EXISTS (SELECT 1 FROM pledges y WHERE y.emergency_id = e.id AND y.org_id = $1 AND y.status IN ('open', 'fulfilled')))
          GROUP BY e.id ORDER BY e.started_on DESC`,
        [o.id],
      ),
      queryRows<{ id: string }>(
        this.db.pool,
        `SELECT d.id FROM distributions d JOIN emergencies e ON e.id = d.emergency_id
          WHERE d.org_id = $1 AND d.status <> 'pending_approval' AND e.status <> 'draft'
          ORDER BY d.recorded_at DESC, d.id DESC LIMIT 10`,
        [o.id],
      ),
      queryOne<{ received: number | null; flows: number }>(
        this.db.pool,
        `SELECT SUM(amount_usd)::bigint AS received, count(*)::int AS flows FROM funding_flows
          WHERE status <> 'pledge' AND (lower(recipient) = lower($1) OR ($2::text IS NOT NULL AND lower(recipient) = lower($2))
                OR lower(recipient) = ANY(SELECT lower(a) FROM unnest($3::text[]) a))`,
        [o.name, o.acronym, o.aliases],
      ),
      queryOne<{ families: number | null }>(
        this.db.pool,
        `SELECT SUM(households_reached)::bigint AS families FROM distributions WHERE org_id = $1 AND status IN ('submitted', 'verified', 'flagged')`,
        [o.id],
      ),
      queryOne<{ last: string | null }>(
        this.db.pool,
        `SELECT max(delivered_on) AS last FROM distributions WHERE org_id = $1 AND status IN ('submitted', 'verified', 'flagged')`,
        [o.id],
      ),
      queryRows<{ pcode: string; name: string; families: number }>(
        this.db.pool,
        `SELECT d.district_pcode AS pcode, dist.name, SUM(d.households_reached)::bigint AS families
           FROM distributions d JOIN districts dist ON dist.pcode = d.district_pcode
          WHERE d.org_id = $1 AND d.status IN ('submitted', 'verified', 'flagged')
          GROUP BY d.district_pcode, dist.name ORDER BY families DESC, dist.name`,
        [o.id],
      ),
      queryRows<{ id: string; status: string }>(
        this.db.pool,
        `SELECT pl.id, pl.status FROM pledges pl JOIN emergencies e ON e.id = pl.emergency_id
          WHERE pl.org_id = $1 AND pl.status <> 'draft' AND e.status <> 'draft'
          ORDER BY pl.created_at DESC, pl.id DESC LIMIT 200`,
        [o.id],
      ),
      queryOne<{ n: number }>(
        this.db.pool,
        `SELECT count(*)::int AS n FROM distribution_corrections c JOIN distributions d ON d.id = c.distribution_id
          WHERE d.org_id = $1 AND c.status = 'accepted'`,
        [o.id],
      ),
      orgPresence(this.db.pool, o.id),
    ]);

    // Families reached per day over the 60 days up to the organisation's latest delivery (or today).
    const end = latest?.last ?? appToday();
    const start = addDays(end, -(FAMILIES_WINDOW_DAYS - 1));
    const perDay = await queryRows<{ day: string; families: number }>(
      this.db.pool,
      `SELECT delivered_on AS day, SUM(households_reached)::bigint AS families FROM distributions
        WHERE org_id = $1 AND status IN ('submitted', 'verified', 'flagged') AND delivered_on BETWEEN $2::date AND $3::date
        GROUP BY delivered_on`,
      [o.id, start, end],
    );
    const perDayBy = new Map(perDay.map((p) => [p.day, p.families]));
    const familiesReachedByDay = Array.from({ length: FAMILIES_WINDOW_DAYS }, (_, i) => {
      const date = addDays(start, i);
      return { date, families: perDayBy.get(date) ?? 0 };
    });

    const emergencies = [];
    for (const er of emergencyRows) {
      const e = await this.emergencies.findById(er.id);
      if (!e) continue;
      const [all, own] = await Promise.all([this.gap.forEmergency(e), this.gap.forEmergency(e, { orgId: o.id })]);
      const ownBy = new Map(own.totals.map((c) => [c.itemCode, c]));
      emergencies.push({
        slug: er.slug,
        title: er.title,
        delivered: all.totals.map((t) => makeCell(t.itemCode, t.need, ownBy.get(t.itemCode)?.delivered ?? 0, ownBy.get(t.itemCode)?.promised ?? 0)) as TCell[],
        pledgedOpen: own.totals.reduce((s, c) => s + c.promised, 0),
        distributions: er.n,
        levelMix: { 1: er.l1, 2: er.l2, 3: er.l3, 4: er.l4 },
        householdsReached: er.families,
      });
    }

    const pledges = await pledgeViews(this.db.pool, pledgeIds.map((p) => p.id));
    const open = pledges.filter((p) => p.status === 'open').map(stripPledge);
    const past = pledges
      .filter((p) => p.status !== 'open')
      .map((p) => {
        const onTime = p.status === 'fulfilled' && p.fulfilledOn && p.expectedBy ? p.fulfilledOn <= p.expectedBy : p.status === 'expired' ? false : null;
        return { ...stripPledge(p), fulfilledOn: p.fulfilledOn, onTime };
      });
    const judged = past.filter((p) => p.onTime !== null);
    const onTimeRate = judged.length ? Math.floor((100 * judged.filter((p) => p.onTime).length) / judged.length) : null;

    return {
      id: o.id,
      slug: o.slug,
      name: o.name,
      acronym: o.acronym,
      type: o.type,
      status: o.status,
      website: o.website,
      registrationNo: o.registration_no,
      hqProvince: o.hq_province,
      joinedAt: iso(o.joined_at),
      provinces: o.provinces,
      sectors: o.sectors,
      emergencies,
      recent: await publicDistributions(this.db.pool, recentIds.map((r) => r.id)),
      funding: { receivedUsd: funding?.received ?? 0, flows: funding?.flows ?? 0 },
      firstYear: o.first_year,
      lastYear: o.last_year,
      familiesReached: families?.families ?? 0,
      familiesReachedByDay,
      promises: { open, past },
      onTimeRate,
      corrections: corrections?.n ?? 0,
      // The address the organisation publishes; never a sign-in address (decision 2).
      contactEmail: o.public_email ?? o.contact_email,
      foundedYear: o.founded_year,
      districts: districts.map((d) => ({ pcode: d.pcode, name: d.name, familiesReached: d.families })),
      presence,
    };
  }
}
