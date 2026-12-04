import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { ApiError, conflict, FieldError, invalid, notFound } from '../common/problem';
import { audit } from '../common/audit';
import { appToday, pledgeExpiryCutoff } from '../common/clock';
import { RequestMeta } from '../common/http';
import { requestHash } from '../common/ids';
import { decodeCursor, encodeCursor, timeIdCursor, tsKey } from '../common/pagination';
import { iso, isRealDate } from '../common/time';
import { PatchPledgeInput, PledgeInput, PledgesQuery, PublishPledgeInput, TPledgePublic } from '../contract/schemas';
import { EmergenciesService, EmergencyRow } from '../emergencies/emergencies.service';
import { GapService } from '../gap/gap.service';
import { coordinatorIds, notify } from '../notifications/notifications.service';
import { actorOf, approvedItems, checkPlace, districtInEmergency, effectivePledgeStatus, pledgeEvent, refreshPledges, throwIfErrors } from './ledger.repo';
import { publicPledges } from './views';

type Input = z.infer<typeof PledgeInput>;

/** A pledge may exceed what is still missing in its cell by this share of the missing quantity (contract: "missing + 10%"). */
export const OVER_NEED_MARGIN = 0.1;
export const allowedPledge = (missing: number): number => missing + Math.floor(missing * OVER_NEED_MARGIN);

interface PledgeRow {
  id: string;
  org_id: string;
  emergency_id: string;
  district_pcode: string;
  place_id: string | null;
  item_code: string;
  quantity: number;
  expected_by: string | null;
  status: 'draft' | 'open' | 'fulfilled' | 'withdrawn' | 'expired';
  funded_by: string | null;
  public_note: string | null;
  withdrawn_at: Date | null;
  withdrawn_by_name: string | null;
}

/** 409 for a pledge that is not open; a withdrawn one says who withdrew it and when (A-11). */
function notOpen(p: PledgeRow, status: string, detail: string): ApiError {
  const error: FieldError = { field: 'status', message: `This pledge is ${status}.`, reason: status as FieldError['reason'] };
  if (status === 'withdrawn') {
    error.withdrawnBy = p.withdrawn_by_name;
    error.withdrawnAt = iso(p.withdrawn_at);
  }
  return conflict(detail, [error]);
}

interface CellClaim {
  /** Error field, e.g. lines[0].quantity. */
  field: string;
  districtPcode: string;
  itemCode: string;
  /** Quantity that would become "promised" in the cell. */
  adds: number;
  /** Promised quantity that this change releases in the same cell (an edited pledge's own remaining). */
  frees: number;
}

@Injectable()
export class PledgesService {
  constructor(
    private readonly db: DbService,
    private readonly emergencies: EmergenciesService,
    private readonly gap: GapService,
  ) {}

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  /** Public list (drafts never shown); mine=true lists the caller's organisation including drafts. */
  async list(auth: AuthContext | null, q: z.infer<typeof PledgesQuery>): Promise<{ items: TPledgePublic[]; nextCursor: string | null }> {
    if (q.mine && !auth) throw new ApiError('unauthenticated', { detail: 'Sign in to see your organisation’s pledges.' });
    if (q.mine && isCoordinator(auth)) return { items: [], nextCursor: null };
    if (q.emergency) await this.emergencies.find(q.emergency, auth);
    const c = timeIdCursor(decodeCursor(q.cursor, 2));
    const mine = !!q.mine && !!auth?.orgId;
    // The cursor keeps microseconds (DB-2); the status filter reads expiry as the public does (decision 10).
    const rows = await queryRows<{ id: string; cursor_ts: string }>(
      this.db.pool,
      `SELECT p.id, ${tsKey('p.created_at')} AS cursor_ts FROM pledges p JOIN emergencies e ON e.id = p.emergency_id
        WHERE ($1::uuid IS NULL OR p.org_id = $1::uuid)
          AND ($2::boolean OR p.status <> 'draft')
          AND (e.status <> 'draft' OR $3::boolean)
          AND ($4::text IS NULL OR e.slug = $4)
          AND ($5::text IS NULL OR (CASE WHEN p.status = 'open' AND p.expected_by < $9::date THEN 'expired' ELSE p.status END) = $5)
          AND ($6::timestamptz IS NULL OR (p.created_at, p.id) < ($6::timestamptz, $7::uuid))
        ORDER BY p.created_at DESC, p.id DESC LIMIT $8`,
      [mine ? auth!.orgId : null, mine, isCoordinator(auth), q.emergency ?? null, q.status ?? null, c?.[0] ?? null, c?.[1] ?? null, q.limit + 1, pledgeExpiryCutoff()],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return { items: await publicPledges(this.db.pool, page.map((r) => r.id)), nextCursor: hasMore && last ? encodeCursor([last.cursor_ts, last.id]) : null };
  }

  // -------------------------------------------------------------------------
  // Create: one pledge per line, idempotent on clientId
  // -------------------------------------------------------------------------

  async create(auth: AuthContext, input: Input, meta: RequestMeta): Promise<{ created: boolean; items: TPledgePublic[] }> {
    const orgId = auth.orgId!;
    // force/reason only answer the over-need question; a retry with them is still the same promise.
    const hash = requestHash({ ...input, force: undefined, reason: undefined });
    const replay = await this.replay(orgId, input.clientId, hash);
    if (replay) return { created: false, items: replay };

    const found = await this.emergencies.find(input.emergencySlug, auth);
    EmergenciesService.assertOpenForRecords(found);
    const status = input.status ?? 'open';

    let inserted: string[] | null = null;
    try {
      inserted = await this.db.tx(async (tx) => {
        await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`pledge:${orgId}:${input.clientId}`]);
        const again = await queryRows<{ id: string; request_hash: string }>(tx, `SELECT id, request_hash FROM pledges WHERE org_id = $1 AND client_id = $2`, [orgId, input.clientId]);
        if (again.length) {
          if (again.some((r) => r.request_hash !== hash)) throw this.clientIdConflict();
          return null;
        }
        // Checks run inside the transaction, with the emergency share-locked (DB-6).
        const e = await this.emergencies.lockForRecords(tx, found.id);
        await this.checkCreate(tx, orgId, e, input);
        if (status === 'open') {
          await this.assertWithinNeed(
            tx,
            e,
            input.lines.map((l, i) => ({ field: `lines[${i}].quantity`, districtPcode: input.districtPcode, itemCode: l.itemCode, adds: l.quantity, frees: 0 })),
            !!input.force,
          );
        }
        const ids: string[] = [];
        for (const [i, l] of input.lines.entries()) {
          const r = await queryOne<{ id: string }>(
            tx,
            `INSERT INTO pledges (org_id, emergency_id, district_pcode, place_id, item_code, quantity, expected_by, status, client_id, line_no,
                                  request_hash, over_need_reason, created_by, funded_by, public_note)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
            [
              orgId, e.id, input.districtPcode, l.placeId ?? input.placeId ?? null, l.itemCode, l.quantity, input.expectedBy ?? null, status, input.clientId, i,
              hash, input.force ? input.reason : null, auth.userId, input.fundedBy ?? null, input.publicNote ?? null,
            ],
          );
          ids.push(r!.id);
          await pledgeEvent(tx, r!.id, actorOf(auth), 'created', [
            { field: 'status', from: null, to: status },
            { field: 'quantity', from: null, to: l.quantity },
          ]);
        }
        await audit(tx, auth, meta, 'pledge.create', 'pledge', ids[0]!, null, {
          ids,
          status,
          emergencyId: e.id,
          districtPcode: input.districtPcode,
          lines: input.lines,
          expectedBy: input.expectedBy ?? null,
          force: input.force ? (input.reason ?? null) : null,
        });
        if (input.force && status === 'open') await this.notifyForced(tx, auth, e, input.districtPcode, input.reason ?? '');
        return ids;
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        const again = await this.replay(orgId, input.clientId, hash);
        if (again) return { created: false, items: again };
      }
      throw err;
    }
    if (inserted === null) {
      const again = await this.replay(orgId, input.clientId, hash);
      if (again) return { created: false, items: again };
      throw this.clientIdConflict();
    }
    return { created: true, items: await publicPledges(this.db.pool, inserted) };
  }

  /** Field checks of a new pledge, inside the write transaction. */
  private async checkCreate(tx: Queryable, orgId: string, e: EmergencyRow, input: Input): Promise<void> {
    const errors: FieldError[] = [];
    if (!(await districtInEmergency(tx, e.id, input.districtPcode))) errors.push({ field: 'districtPcode', message: 'This district is not part of the emergency.' });
    if (input.expectedBy) {
      const ex = this.checkExpectedBy(input.expectedBy);
      if (ex) errors.push(ex);
    }
    if (input.force && !input.reason) errors.push({ field: 'reason', message: 'Say why you pledge more than is missing.' });
    const items = await approvedItems(tx, input.lines.map((l) => l.itemCode));
    const seen = new Set<string>();
    for (const [i, l] of input.lines.entries()) {
      if (!items.has(l.itemCode)) errors.push({ field: `lines[${i}].itemCode`, message: 'This item is not in the approved catalogue.' });
      const placeId = l.placeId ?? input.placeId ?? null;
      const key = `${l.itemCode}|${placeId ?? ''}`;
      if (seen.has(key)) errors.push({ field: `lines[${i}].itemCode`, message: 'The same item and village appear twice. Add the quantities together.' });
      seen.add(key);
    }
    if (!errors.some((x) => x.field === 'districtPcode')) {
      if (input.placeId) {
        const pe = await checkPlace(tx, input.placeId, input.districtPcode, orgId);
        if (pe) errors.push(pe);
      }
      for (const [i, l] of input.lines.entries()) {
        if (!l.placeId) continue;
        const pe = await checkPlace(tx, l.placeId, input.districtPcode, orgId, `lines[${i}].placeId`);
        if (pe) errors.push(pe);
      }
    }
    throwIfErrors(errors);
  }

  private clientIdConflict(): ApiError {
    return conflict('This clientId was already used for a different pledge. Make a new clientId for a new pledge.', [{ field: 'clientId', message: 'Already used.' }]);
  }

  private async replay(orgId: string, clientId: string, hash: string): Promise<TPledgePublic[] | null> {
    const rows = await queryRows<{ id: string; request_hash: string }>(this.db.pool, `SELECT id, request_hash FROM pledges WHERE org_id = $1 AND client_id = $2 ORDER BY line_no`, [orgId, clientId]);
    if (!rows.length) return null;
    if (rows.some((r) => r.request_hash !== hash)) throw this.clientIdConflict();
    return publicPledges(this.db.pool, rows.map((r) => r.id));
  }

  private checkExpectedBy(expectedBy: string): FieldError | null {
    if (!isRealDate(expectedBy)) return { field: 'expectedBy', message: 'Use a real date (YYYY-MM-DD).' };
    if (expectedBy < appToday()) return { field: 'expectedBy', message: 'The expected date cannot be in the past.' };
    return null;
  }

  /**
   * Over-need rule: what a change adds to "promised" in a cell may not exceed
   * what is still missing there (plus what the change itself frees) + 10%,
   * unless forced with a reason. Cells are locked in a fixed order so two
   * pledges for the same cell cannot both take the last of the gap.
   */
  private async assertWithinNeed(tx: Queryable, e: EmergencyRow, claims: CellClaim[], force: boolean): Promise<void> {
    if (!claims.length) return;
    const keys = [...new Set(claims.map((c) => `pledge-cell:${e.id}:${c.districtPcode}:${c.itemCode}`))].sort();
    for (const k of keys) await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [k]);
    if (force) return;
    const gap = await this.gap.forEmergency(e, { db: tx });
    const used = new Map<string, number>();
    const errors: FieldError[] = [];
    const parts: string[] = [];
    for (const c of claims) {
      const district = gap.districts.find((d) => d.pcode === c.districtPcode);
      const cell = district?.cells.find((x) => x.itemCode === c.itemCode);
      if (!district || !cell) continue; // not a tracked grid item here: there is no gap to exceed
      const key = `${c.districtPcode}:${c.itemCode}`;
      const total = (used.get(key) ?? 0) + c.adds - c.frees;
      used.set(key, total);
      const room = cell.missing;
      const allowed = allowedPledge(room);
      if (total > allowed) {
        errors.push({ field: c.field, message: `Only ${room} still missing in ${district.name}; up to ${allowed} accepted (10% margin).` });
        parts.push(`${c.itemCode} in ${district.name}: ${room} missing, up to ${allowed} accepted`);
      }
    }
    if (errors.length) {
      throw conflict(`This pledge is more than is still missing (${parts.join('; ')}). Lower the quantity, or send force: true with a reason.`, errors);
    }
  }

  private async notifyForced(tx: Queryable, auth: AuthContext, e: EmergencyRow, districtPcode: string, reason: string): Promise<void> {
    await notify(tx, await coordinatorIds(tx), {
      kind: 'pledge_over_need',
      title: `${auth.orgName ?? 'An organisation'} pledged more than is missing`,
      body: `${e.title}, ${districtPcode}. Reason: ${reason}`,
      link: `/emergencies/${e.slug}/districts/${districtPcode}`,
      setting: 'gap_changed',
    });
  }

  // -------------------------------------------------------------------------
  // Change, withdraw, publish
  // -------------------------------------------------------------------------

  private async lockOwn(tx: Queryable, auth: AuthContext, id: string): Promise<PledgeRow> {
    const p = await queryOne<PledgeRow>(
      tx,
      `SELECT p.*, u.name AS withdrawn_by_name FROM pledges p LEFT JOIN users u ON u.id = p.withdrawn_by WHERE p.id = $1 FOR UPDATE OF p`,
      [id],
    );
    if (!p || p.org_id !== auth.orgId) throw notFound('This pledge');
    return p;
  }

  private async deliveredAgainst(tx: Queryable, id: string): Promise<number> {
    const r = await queryOne<{ n: number }>(
      tx,
      `SELECT COALESCE(SUM(l.quantity), 0)::bigint AS n FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id
        WHERE l.pledge_id = $1 AND d.status IN ('submitted', 'verified', 'flagged')`,
      [id],
    );
    return r?.n ?? 0;
  }

  async patch(auth: AuthContext, id: string, input: z.infer<typeof PatchPledgeInput>, meta: RequestMeta): Promise<TPledgePublic> {
    const errors: FieldError[] = [];
    if (input.expectedBy) {
      const ex = this.checkExpectedBy(input.expectedBy);
      if (ex) errors.push(ex);
    }
    if (input.force && !input.reason && input.status !== 'withdrawn') errors.push({ field: 'reason', message: 'Say why you pledge more than is missing.' });
    throwIfErrors(errors);

    await this.db.tx(async (tx) => {
      const p = await this.lockOwn(tx, auth, id);
      const e = await this.emergencies.lockForRecords(tx, p.emergency_id);
      const status = effectivePledgeStatus(p.status, p.expected_by);
      if (input.status === 'withdrawn') {
        if (status === 'withdrawn') return;
        if (status !== 'open' && status !== 'draft') throw notOpen(p, status, `This pledge is ${status} and cannot be withdrawn.`);
        // `reason` is the public withdrawal reason here (optional: the web withdraws without one).
        await tx.query(`UPDATE pledges SET status = 'withdrawn', withdrawn_reason = $2, withdrawn_at = now(), withdrawn_by = $3 WHERE id = $1`, [
          id,
          input.reason ?? null,
          auth.userId,
        ]);
        await pledgeEvent(tx, id, actorOf(auth), 'withdrawn', [{ field: 'status', from: p.status, to: 'withdrawn' }]);
        await audit(tx, auth, meta, 'pledge.withdraw', 'pledge', id, { status: p.status }, { status: 'withdrawn', reason: input.reason ?? null });
        return;
      }
      if (status !== 'open' && status !== 'draft') throw notOpen(p, status, `This pledge is ${status} and can no longer be changed.`);
      const delivered = await this.deliveredAgainst(tx, id);
      if (input.quantity !== undefined && input.quantity < delivered) {
        throw invalid([{ field: 'quantity', message: `${delivered} were already delivered against this pledge; the quantity cannot be lower.` }]);
      }
      if (input.quantity !== undefined && input.quantity > p.quantity && p.status === 'open') {
        const oldRemaining = Math.max(0, p.quantity - delivered);
        const newRemaining = Math.max(0, input.quantity - delivered);
        await this.assertWithinNeed(tx, e, [{ field: 'quantity', districtPcode: p.district_pcode, itemCode: p.item_code, adds: newRemaining, frees: oldRemaining }], !!input.force);
        if (input.force) await this.notifyForced(tx, auth, e, p.district_pcode, input.reason ?? '');
      }
      await tx.query(
        `UPDATE pledges SET quantity = $2, expected_by = $3, funded_by = $4, public_note = $5,
                over_need_reason = COALESCE($6, over_need_reason)
          WHERE id = $1`,
        [
          id,
          input.quantity ?? p.quantity,
          input.expectedBy !== undefined ? input.expectedBy : p.expected_by,
          input.fundedBy !== undefined ? input.fundedBy : p.funded_by,
          input.publicNote !== undefined ? input.publicNote : p.public_note,
          input.force ? input.reason : null,
        ],
      );
      const changes: { field: string; from: unknown; to: unknown }[] = [];
      const track = (field: string, from: unknown, to: unknown) => {
        if (to !== undefined && JSON.stringify(from) !== JSON.stringify(to)) changes.push({ field, from, to });
      };
      track('quantity', p.quantity, input.quantity);
      track('expectedBy', p.expected_by, input.expectedBy);
      track('fundedBy', p.funded_by, input.fundedBy);
      track('publicNote', p.public_note, input.publicNote);
      if (changes.length) {
        await pledgeEvent(tx, id, actorOf(auth), 'edited', changes);
        await audit(tx, auth, meta, 'pledge.edit', 'pledge', id, Object.fromEntries(changes.map((c) => [c.field, c.from])), {
          ...Object.fromEntries(changes.map((c) => [c.field, c.to])),
          force: input.force ? (input.reason ?? null) : null,
        });
      }
      await refreshPledges(tx, [id], actorOf(auth));
    });
    return (await publicPledges(this.db.pool, [id]))[0]!;
  }

  async publish(auth: AuthContext, id: string, input: z.infer<typeof PublishPledgeInput>, meta: RequestMeta): Promise<TPledgePublic> {
    if (input.force && !input.reason) throwIfErrors([{ field: 'reason', message: 'Say why you pledge more than is missing.' }]);
    await this.db.tx(async (tx) => {
      const p = await this.lockOwn(tx, auth, id);
      if (p.status === 'open') return;
      if (p.status !== 'draft') throw notOpen(p, effectivePledgeStatus(p.status, p.expected_by), `This pledge is ${p.status}; only drafts can be published.`);
      const e = await this.emergencies.lockForRecords(tx, p.emergency_id);
      if (p.expected_by && p.expected_by < appToday()) {
        throw invalid([{ field: 'expectedBy', message: 'The expected date has passed. Change it before publishing.' }]);
      }
      await this.assertWithinNeed(tx, e, [{ field: 'quantity', districtPcode: p.district_pcode, itemCode: p.item_code, adds: p.quantity, frees: 0 }], !!input.force);
      await tx.query(`UPDATE pledges SET status = 'open', over_need_reason = COALESCE($2, over_need_reason), created_at = now() WHERE id = $1`, [id, input.force ? input.reason : null]);
      await pledgeEvent(tx, id, actorOf(auth), 'published', [{ field: 'status', from: 'draft', to: 'open' }]);
      await audit(tx, auth, meta, 'pledge.publish', 'pledge', id, { status: 'draft' }, { status: 'open', force: input.force ? (input.reason ?? null) : null });
      if (input.force) await this.notifyForced(tx, auth, e, p.district_pcode, input.reason ?? '');
    });
    return (await publicPledges(this.db.pool, [id]))[0]!;
  }
}
