import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { notFound } from '../common/problem';
import { addDays, isoOrThrow } from '../common/time';
import { appToday, pledgeExpiryCutoff } from '../common/clock';
import { openPledgeSql } from '../ledger/ledger.repo';
import { listItems, toItem } from '../catalogue/items.repo';
import { SyncResponse, TCell, WorkspaceSummary } from '../contract/schemas';
import { EmergenciesService, EmergencyRow } from '../emergencies/emergencies.service';
import { GapService, orgCells, toGridRow } from '../gap/gap.service';
import { ReferenceService } from '../public/reference.service';
import { orgRef, OrgCols, PLACE_COLUMNS, PlaceRow, publicDistributions, publicPledges, toPlaceRef } from '../ledger/views';
import { openRequestsFor } from '../assessments/assessment-requests.service';

type Summary = z.infer<typeof WorkspaceSummary>;
type Feedback = Summary['feedback'][number];

const RECENT_LIMIT = 10;
const FEEDBACK_LIMIT = 10;
const GAPS_NEAR_YOU = 6;
const DUE_WITHIN_DAYS = 7;

const FEEDBACK_KIND: Record<string, Feedback['kind']> = {
  verified: 'verified',
  flagged: 'flagged',
  correction_proposed: 'correction',
  asked: 'question',
  rejected: 'rejected',
};

@Injectable()
export class WorkspaceService {
  constructor(
    private readonly db: DbService,
    private readonly emergencies: EmergenciesService,
    private readonly gap: GapService,
    private readonly reference: ReferenceService,
  ) {}

  /** Emergencies an organisation works in: every active/recovery one, plus closed ones it has records in. */
  private async emergencyList(orgId: string): Promise<{ id: string; slug: string; title: string; status: Summary['emergencies'][number]['status']; started_on: string; mine: boolean }[]> {
    return queryRows(
      this.db.pool,
      `SELECT e.id, e.slug, e.title, e.status, e.started_on,
              EXISTS (SELECT 1 FROM distributions d WHERE d.emergency_id = e.id AND d.org_id = $1)
              OR EXISTS (SELECT 1 FROM pledges p WHERE p.emergency_id = e.id AND p.org_id = $1) AS mine
         FROM emergencies e
        WHERE e.status IN ('active', 'recovery')
           OR (e.status = 'closed' AND (EXISTS (SELECT 1 FROM distributions d WHERE d.emergency_id = e.id AND d.org_id = $1)
                                        OR EXISTS (SELECT 1 FROM pledges p WHERE p.emergency_id = e.id AND p.org_id = $1)))
        ORDER BY CASE e.status WHEN 'active' THEN 0 WHEN 'recovery' THEN 1 ELSE 2 END, e.started_on DESC`,
      [orgId],
    );
  }

  async summary(auth: AuthContext, emergencySlug: string | undefined): Promise<Summary> {
    const orgId = auth.orgId!;
    const org = await queryOne<OrgCols>(
      this.db.pool,
      `SELECT id AS o_id, slug AS o_slug, name AS o_name, acronym AS o_acronym, type AS o_type, status AS o_status FROM organisations WHERE id = $1`,
      [orgId],
    );
    if (!org) throw notFound('Your organisation');
    const list = await this.emergencyList(orgId);
    let chosen: EmergencyRow | null = null;
    if (emergencySlug) {
      chosen = await this.emergencies.find(emergencySlug, auth);
    } else {
      // Default: the first active emergency the organisation works in, else the first active one.
      const pick = list.find((e) => e.mine && e.status !== 'closed') ?? list.find((e) => e.status !== 'closed') ?? list[0];
      if (pick) chosen = await this.emergencies.findById(pick.id);
    }
    const base: Summary = {
      org: orgRef(org),
      emergency: null,
      emergencies: list.map((e) => ({ slug: e.slug, title: e.title, status: e.status })),
      delivered: [],
      pledgedOpen: [],
      toVerify: 0,
      flagged: 0,
      drafts: 0,
      recent: [],
      gapsNearYou: [],
      householdsReached: 0,
      entries: 0,
      openPledges: { count: 0, quantity: 0, remaining: 0 },
      feedback: [],
      promisesDue: [],
      assessmentRequests: await openRequestsFor(this.db.pool, orgId, null),
    };
    if (!chosen) return base;
    const e = chosen;
    const today = appToday();
    const cutoff = pledgeExpiryCutoff(today);

    const [gap, own, counts, recentIds, feedbackRows, dueIds, pledgeTotals, districts] = await Promise.all([
      this.gap.forEmergency(e),
      this.gap.forEmergency(e, { orgId }),
      queryOne<{ to_verify: number; flagged: number; pending: number; drafts: number; households: number; entries: number }>(
        this.db.pool,
        `SELECT count(*) FILTER (WHERE status = 'submitted')::int AS to_verify,
                count(*) FILTER (WHERE status = 'flagged')::int AS flagged,
                count(*) FILTER (WHERE status = 'pending_approval')::int AS pending,
                (SELECT count(*)::int FROM pledges WHERE org_id = $1 AND emergency_id = $2 AND status = 'draft') AS drafts,
                COALESCE(sum(households_reached) FILTER (WHERE status IN ('submitted', 'verified', 'flagged')), 0)::bigint AS households,
                count(*)::int AS entries
           FROM distributions WHERE org_id = $1 AND emergency_id = $2`,
        [orgId, e.id],
      ),
      queryRows<{ id: string }>(
        this.db.pool,
        `SELECT id FROM distributions WHERE org_id = $1 AND emergency_id = $2 AND status <> 'pending_approval' ORDER BY recorded_at DESC, id DESC LIMIT $3`,
        [orgId, e.id, RECENT_LIMIT],
      ),
      queryRows<{ distribution_id: string; reference: string; action: string; note: string | null; at: Date; by_label: string }>(
        this.db.pool,
        `SELECT ev.distribution_id, d.reference, ev.action, ev.note, ev.at, ev.by_label
           FROM distribution_events ev
           JOIN distributions d ON d.id = ev.distribution_id
           JOIN users u ON u.id = ev.by_user_id
          WHERE d.org_id = $1 AND d.emergency_id = $2 AND u.role IN ('coordinator', 'admin')
            AND ev.action IN ('verified', 'flagged', 'correction_proposed', 'asked', 'rejected')
          ORDER BY ev.at DESC, ev.id DESC LIMIT $3`,
        [orgId, e.id, FEEDBACK_LIMIT],
      ),
      queryRows<{ id: string }>(
        this.db.pool,
        `SELECT id FROM pledges p WHERE p.org_id = $1 AND p.emergency_id = $2 AND ${openPledgeSql('p', '$4')} AND p.expected_by IS NOT NULL AND p.expected_by <= $3::date
          ORDER BY p.expected_by, p.created_at`,
        [orgId, e.id, addDays(today, DUE_WITHIN_DAYS), cutoff],
      ),
      queryOne<{ n: number; quantity: number }>(
        this.db.pool,
        `SELECT count(*)::int AS n, COALESCE(sum(quantity), 0)::bigint AS quantity FROM pledges p WHERE p.org_id = $1 AND p.emergency_id = $2 AND ${openPledgeSql('p', '$3')}`,
        [orgId, e.id, cutoff],
      ),
      queryRows<{ district_pcode: string }>(
        this.db.pool,
        `SELECT district_pcode FROM distributions WHERE org_id = $1 AND emergency_id = $2
          UNION SELECT district_pcode FROM pledges WHERE org_id = $1 AND emergency_id = $2`,
        [orgId, e.id],
      ),
    ]);

    const cells = orgCells(gap, own) as TCell[];
    const remaining = own.totals.reduce((s, c) => s + c.promised, 0);
    const near = new Set(districts.map((d) => d.district_pcode));
    const gapsNearYou = gap.districts
      .filter((d) => near.has(d.pcode))
      .flatMap((d) => d.cells.filter((c) => c.need > 0 && c.missing > 0).map((c) => ({ d, c })))
      .sort((a, b) => b.c.missing - a.c.missing || b.c.missingPct - a.c.missingPct || a.d.name.localeCompare(b.d.name))
      .slice(0, GAPS_NEAR_YOU)
      .map(({ d, c }) => ({ districtPcode: d.pcode, districtName: d.name, itemCode: c.itemCode, missing: c.missing }));

    return {
      ...base,
      emergency: { slug: e.slug, title: e.title, status: e.status },
      delivered: cells,
      pledgedOpen: cells.filter((c) => c.promised > 0),
      toVerify: counts?.to_verify ?? 0,
      flagged: counts?.flagged ?? 0,
      drafts: (counts?.pending ?? 0) + (counts?.drafts ?? 0),
      recent: await publicDistributions(this.db.pool, recentIds.map((r) => r.id)),
      gapsNearYou,
      householdsReached: counts?.households ?? 0,
      entries: counts?.entries ?? 0,
      openPledges: { count: pledgeTotals?.n ?? 0, quantity: pledgeTotals?.quantity ?? 0, remaining },
      feedback: feedbackRows.map((f) => ({
        distributionId: f.distribution_id,
        reference: f.reference,
        kind: FEEDBACK_KIND[f.action] ?? 'flagged',
        note: f.note,
        at: isoOrThrow(f.at),
        by: f.by_label,
      })),
      promisesDue: await publicPledges(this.db.pool, dueIds.map((r) => r.id)),
    };
  }

  // -------------------------------------------------------------------------
  // Offline sync
  // -------------------------------------------------------------------------

  /**
   * One download for offline use; with `since`, only rows changed at or after it (the grid is
   * always complete: it is derived). DB-1: every read runs in one REPEATABLE READ snapshot, and
   * the watermark (`serverTime`) is the database clock minus SYNC_OVERLAP_SECONDS, as text with
   * microseconds. Write transactions of the app role end within 30 s (migration 0005), so a row
   * committed after the snapshot always has updated_at at or after the next `since`. Re-sending
   * the overlap is harmless: clients merge rows by id.
   */
  async sync(auth: AuthContext, slug: string, since: string | undefined): Promise<z.infer<typeof SyncResponse>> {
    return this.db.snapshot(async (db) => {
      const mark = await queryOne<{ t: string }>(
        db,
        `SELECT to_char((now() - make_interval(secs => $1)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS t`,
        [SYNC_OVERLAP_SECONDS],
      );
      const e = await this.emergencies.find(slug, auth, db);
      const sinceTs = since ?? null;
      const orgId = isCoordinator(auth) ? null : auth.orgId;
      const meta = await this.reference.meta(db);
      const gap = await this.gap.forEmergency(e, { db });
      const itemRows = await listItems(db, false);
      // Villages changed since, and every village of a district added to the emergency since.
      const places = await queryRows<PlaceRow>(
        db,
        `SELECT ${PLACE_COLUMNS.split(', ').map((c) => `p.${c}`).join(', ')}
           FROM places p JOIN emergency_districts ed ON ed.district_pcode = p.district_pcode AND ed.emergency_id = $1
          WHERE p.removed_at IS NULL AND p.merged_into_id IS NULL
            AND (p.confirmed OR p.created_by_org_id = $2::uuid)
            AND ($3::timestamptz IS NULL OR p.updated_at >= $3::timestamptz OR ed.created_at >= $3::timestamptz)
          ORDER BY p.district_pcode, p.name, p.id`,
        [e.id, orgId, sinceTs],
      );
      const removed = sinceTs
        ? await queryRows<{ id: string }>(
            db,
            `SELECT p.id FROM places p JOIN emergency_districts ed ON ed.district_pcode = p.district_pcode AND ed.emergency_id = $1
              WHERE (p.removed_at IS NOT NULL OR p.merged_into_id IS NOT NULL) AND p.updated_at >= $2::timestamptz`,
            [e.id, sinceTs],
          )
        : [];
      // Own pledges changed since; refreshPledges touches a pledge whenever a delivery against it changes (A-13).
      const pledgeIds = orgId
        ? await queryRows<{ id: string }>(
            db,
            `SELECT p.id FROM pledges p WHERE p.org_id = $1 AND p.emergency_id = $2
                AND ($3::timestamptz IS NULL OR p.updated_at >= $3::timestamptz
                     OR EXISTS (SELECT 1 FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id
                                 WHERE l.pledge_id = p.id AND d.updated_at >= $3::timestamptz))
              ORDER BY p.created_at DESC, p.id DESC`,
            [orgId, e.id, sinceTs],
          )
        : [];
      const requests = orgId ? await openRequestsFor(db, orgId, e.id) : [];
      // Per-village figures (I-8): always complete like the grid, for villages this caller can see.
      const gapPlaces = [...gap.places.values()];
      const visible = gapPlaces.length
        ? new Set(
            (
              await queryRows<{ id: string }>(
                db,
                `SELECT id FROM places WHERE id = ANY($1::uuid[]) AND removed_at IS NULL AND merged_into_id IS NULL AND (confirmed OR created_by_org_id = $2::uuid)`,
                [gapPlaces.map((p) => p.placeId), orgId],
              )
            ).map((r) => r.id),
          )
        : new Set<string>();
      const changedItems = sinceTs
        ? new Set((await queryRows<{ code: string }>(db, `SELECT code FROM items WHERE updated_at >= $1::timestamptz`, [sinceTs])).map((r) => r.code))
        : null;
      const items = changedItems ? itemRows.filter((i) => changedItems.has(i.code)) : itemRows;
      return this.syncBody(e, gap, meta, items, places, removed, await publicPledges(db, pledgeIds.map((r) => r.id)), gapPlaces, visible, requests, mark!.t);
    });
  }

  private syncBody(
    e: EmergencyRow,
    gap: Awaited<ReturnType<GapService['forEmergency']>>,
    meta: Awaited<ReturnType<ReferenceService['meta']>>,
    items: Awaited<ReturnType<typeof listItems>>,
    places: PlaceRow[],
    removed: { id: string }[],
    myPledges: Awaited<ReturnType<typeof publicPledges>>,
    gapPlaces: ReturnType<Awaited<ReturnType<GapService['forEmergency']>>['places']['values']> extends Iterable<infer P> ? P[] : never,
    visible: Set<string>,
    requests: Awaited<ReturnType<typeof openRequestsFor>>,
    serverTime: string,
  ): z.infer<typeof SyncResponse> {
    return {
      meta,
      items: items.map(toItem),
      emergency: this.emergencies.summary(e, gap),
      districts: gap.districts.map(toGridRow),
      places: places.map(toPlaceRef),
      removedPlaceIds: removed.map((r) => r.id),
      myPledges,
      placeFigures: gapPlaces
        .filter((p) => visible.has(p.placeId))
        .map((p) => ({
          placeId: p.placeId,
          districtPcode: p.districtPcode,
          families: p.figures?.families ?? 0,
          figures: p.figures,
          cells: p.cells,
          missingPct: p.missingPct,
          deliveredPct: p.deliveredPct,
        })),
      assessmentRequests: requests,
      serverTime,
    };
  }
}

/** Seconds the sync watermark stays behind the database clock (DB-1). Longer than the app role's 30 s transaction limit. */
export const SYNC_OVERLAP_SECONDS = 60;
