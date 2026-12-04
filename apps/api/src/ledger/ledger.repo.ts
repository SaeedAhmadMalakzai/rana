import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { ApiError, conflict, FieldError, invalid } from '../common/problem';
import { uuidv5, SEED_NAMESPACE } from '../common/ids';
import { appToday, pledgeExpiryCutoff } from '../common/clock';
import { addDays, iso, isRealDate, kabulToday } from '../common/time';
import type { AuthContext } from '../auth/decorators';
import { isNearDuplicateQuantity } from './level';

/**
 * Checks shared by single entries, bulk imports and pledges. Each returns
 * field errors instead of throwing, so a bulk import can report every row.
 */

export const COUNTED_SQL = `('submitted', 'verified', 'flagged')`;

/**
 * SQL condition for a pledge that counts as promised: open, and not past its
 * expected date by more than the grace period (decision 10). `$cutoff` is the
 * placeholder of a 'YYYY-MM-DD' parameter from pledgeExpiryCutoff().
 */
export const openPledgeSql = (alias: string, cutoff: string): string =>
  `(${alias}.status = 'open' AND (${alias}.expected_by IS NULL OR ${alias}.expected_by >= ${cutoff}::date))`;

/** The status a reader sees: an open pledge past its grace period reads as expired before the job marks it. */
export function effectivePledgeStatus<S extends string>(status: S, expectedBy: string | null, cutoff: string = pledgeExpiryCutoff()): S | 'expired' {
  return status === 'open' && expectedBy !== null && expectedBy < cutoff ? 'expired' : status;
}

/** Who a pledge event is attributed to. */
export interface EventActor {
  userId: string | null;
  label: string;
}

export const actorOf = (auth: Pick<AuthContext, 'userId' | 'name' | 'role'>): EventActor => ({
  userId: auth.userId,
  label: auth.role === 'coordinator' || auth.role === 'admin' ? `${auth.name} (coordination)` : auth.name,
});

export const SYSTEM_ACTOR: EventActor = { userId: null, label: 'ReliefLedger (automatic)' };

/** One row in pledge_events (DB-3). Same transaction as the change it records. */
export async function pledgeEvent(
  db: Queryable,
  pledgeId: string,
  actor: EventActor,
  action: 'created' | 'published' | 'edited' | 'withdrawn' | 'fulfilled' | 'reopened' | 'expired',
  changes: { field: string; from: unknown; to: unknown }[] = [],
): Promise<void> {
  await db.query(`INSERT INTO pledge_events (pledge_id, action, by_user_id, by_label, changes) VALUES ($1, $2, $3, $4, $5::jsonb)`, [
    pledgeId,
    action,
    actor.userId,
    actor.label.slice(0, 200),
    JSON.stringify(changes),
  ]);
}

/**
 * Recomputes open/fulfilled for pledges after deliveries against them change.
 * Every pledge given is touched, so `updated_at` moves and /sync/changes sends its
 * new delivered and remaining figures (A-13). A status flip writes a pledge event.
 */
export async function refreshPledges(db: Queryable, pledgeIds: (string | null | undefined)[], actor: EventActor): Promise<void> {
  const ids = [...new Set(pledgeIds.filter((x): x is string => !!x))].sort();
  if (!ids.length) return;
  // Lock first, in id order: the next statement then reads every delivery committed by a
  // concurrent writer on the same pledge, so the status cannot be computed from a stale sum.
  await db.query(`SELECT 1 FROM pledges WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE`, [ids]);
  await db.query(
    `WITH x AS (
       SELECT p2.id,
              COALESCE(SUM(l.quantity) FILTER (WHERE d.status IN ${COUNTED_SQL}), 0) AS delivered,
              max(d.delivered_on) FILTER (WHERE d.status IN ${COUNTED_SQL}) AS last_on
         FROM pledges p2
         LEFT JOIN distribution_lines l ON l.pledge_id = p2.id
         LEFT JOIN distributions d ON d.id = l.distribution_id
        WHERE p2.id = ANY($1::uuid[])
        GROUP BY p2.id
     ), before AS (
       SELECT id, status FROM pledges WHERE id = ANY($1::uuid[])
     ), changed AS (
       UPDATE pledges p
          SET status = CASE WHEN p.status IN ('open', 'fulfilled') THEN CASE WHEN x.delivered >= p.quantity THEN 'fulfilled' ELSE 'open' END ELSE p.status END,
              fulfilled_on = CASE WHEN p.status IN ('open', 'fulfilled') THEN CASE WHEN x.delivered >= p.quantity THEN x.last_on ELSE NULL END ELSE p.fulfilled_on END,
              updated_at = now()
         FROM x
        WHERE p.id = x.id
       RETURNING p.id, p.status
     )
     INSERT INTO pledge_events (pledge_id, action, by_user_id, by_label, changes)
     SELECT c.id, CASE WHEN c.status = 'fulfilled' THEN 'fulfilled' ELSE 'reopened' END, $2::uuid, $3,
            jsonb_build_array(jsonb_build_object('field', 'status', 'from', b.status, 'to', c.status))
       FROM changed c JOIN before b ON b.id = c.id
      WHERE b.status <> c.status`,
    [ids, actor.userId, actor.label.slice(0, 200)],
  );
}

export async function districtInEmergency(db: Queryable, emergencyId: string, pcode: string): Promise<boolean> {
  return !!(await queryOne(db, `SELECT 1 FROM emergency_districts WHERE emergency_id = $1 AND district_pcode = $2`, [emergencyId, pcode]));
}

/** Days a delivery date may run ahead of the application's today: time zones and drifting phone clocks (2026-11-20). */
export const DELIVERED_ON_TOLERANCE_DAYS = 1;

/** The latest delivery date accepted on `today` (decision 10, with the tolerance above). */
export function latestDeliveredOn(today: string = appToday()): string {
  return addDays(today, DELIVERED_ON_TOLERANCE_DAYS);
}

/** A delivery date: real, at most one day after the application's today, not before the emergency started. */
export function checkDeliveredOn(deliveredOn: string, startedOn: string, field = 'deliveredOn'): FieldError | null {
  if (!isRealDate(deliveredOn)) return { field, message: 'Use a real date (YYYY-MM-DD).' };
  if (deliveredOn > latestDeliveredOn()) return { field, message: 'The delivery date cannot be in the future.' };
  if (deliveredOn < startedOn) return { field, message: `The delivery date cannot be before the emergency started (${startedOn}).` };
  return null;
}

export interface PlaceCheck {
  id: string;
  district_pcode: string;
  merged_into_id: string | null;
  removed_at: Date | null;
  confirmed: boolean;
  created_by_org_id: string | null;
}

/**
 * A place given by id must exist, be in the district, be usable by the org
 * (confirmed or its own) and not be removed. A merged place is a 409 whose
 * first error message is the id of the place it was merged into.
 */
export async function checkPlace(
  db: Queryable,
  placeId: string,
  districtPcode: string,
  orgId: string,
  field = 'placeId',
  opts: { allowMerged?: boolean } = {},
): Promise<FieldError | null> {
  const p = await queryOne<PlaceCheck & { merged_at: Date | null; merged_by_name: string | null }>(
    db,
    `SELECT p.id, p.district_pcode, p.merged_into_id, p.removed_at, p.confirmed, p.created_by_org_id, p.merged_at, u.name AS merged_by_name
       FROM places p LEFT JOIN users u ON u.id = p.merged_by
      WHERE p.id = $1`,
    [placeId],
  );
  if (!p || p.removed_at || (!p.confirmed && p.created_by_org_id !== orgId)) return { field, message: 'This village was not found.' };
  // allowMerged: the organisation says the merged village is a different one (confirmDistinctPlace, A-3).
  if (p.merged_into_id && !opts.allowMerged) {
    const into = await queryOne<{ id: string; name: string; code: string | null }>(db, `SELECT id, name, code FROM places WHERE id = $1`, [p.merged_into_id]);
    throw new ApiError('conflict', {
      detail: `This village was merged into ${into?.name ?? 'another one'}. Use the new village (errors[0].mergedInto.id, also errors[0].message) and send again.`,
      // message stays the bare id: clients built against the first API read it from there.
      errors: [
        {
          field,
          message: p.merged_into_id,
          mergedInto: { id: p.merged_into_id, name: into?.name ?? '', code: into?.code ?? null, mergedBy: p.merged_by_name, mergedAt: iso(p.merged_at) },
        },
      ],
    });
  }
  if (p.district_pcode !== districtPcode) return { field, message: 'This village is in another district.' };
  return null;
}

export async function approvedItems(db: Queryable, codes: string[]): Promise<Map<string, { code: string; in_grid: boolean; need_rule: string; unit_cost_usd_cents: number | null }>> {
  const rows = await queryRows<{ code: string; in_grid: boolean; need_rule: string; unit_cost_usd_cents: number | null }>(
    db,
    `SELECT code, in_grid, need_rule, unit_cost_usd_cents FROM items WHERE code = ANY($1::text[]) AND status = 'approved'`,
    [codes],
  );
  return new Map(rows.map((r) => [r.code, r]));
}

export interface MergedPlace {
  id: string;
  name: string;
  into_id: string;
  into_name: string;
  into_code: string | null;
}

/** The place and the village coordination merged it into; null when it is not merged. */
export async function mergedPlace(db: Queryable, placeId: string): Promise<MergedPlace | null> {
  return queryOne<MergedPlace>(
    db,
    `SELECT p.id, p.name, i.id AS into_id, i.name AS into_name, i.code AS into_code
       FROM places p JOIN places i ON i.id = p.merged_into_id
      WHERE p.id = $1`,
    [placeId],
  );
}

export interface PledgeForLine {
  id: string;
  org_id: string;
  emergency_id: string;
  district_pcode: string;
  place_id: string | null;
  item_code: string;
  status: 'draft' | 'open' | 'fulfilled' | 'withdrawn' | 'expired';
  expected_by: string | null;
  withdrawn_at: Date | null;
  withdrawn_by_name: string | null;
}

/** Where a delivery is: the pledge it counts against must be for the same cell (DB-10). */
export interface LineCell {
  orgId: string;
  emergencyId: string;
  districtPcode: string;
  placeId: string | null;
}

/**
 * A delivery may count against an open pledge of the same organisation, emergency,
 * district, item and (when the pledge names one) village. The pledges stay locked
 * until the transaction ends, so a concurrent withdrawal or delivery on the same
 * pledge waits (DB-6); the lock is the one refreshPledges needs anyway.
 */
export async function checkLinePledges(
  db: Queryable,
  lines: { itemCode: string; pledgeId?: string | null }[],
  cell: LineCell,
  fieldPrefix = 'lines',
  alreadyLinked: Set<string> = new Set(),
): Promise<{ errors: FieldError[]; conflicts: FieldError[] }> {
  const ids = [...new Set(lines.map((l) => l.pledgeId).filter((x): x is string => !!x))].sort();
  const pledges = ids.length
    ? await queryRows<PledgeForLine>(
        db,
        `SELECT p.id, p.org_id, p.emergency_id, p.district_pcode, p.place_id, p.item_code, p.status, p.expected_by, p.withdrawn_at, u.name AS withdrawn_by_name
           FROM pledges p LEFT JOIN users u ON u.id = p.withdrawn_by
          WHERE p.id = ANY($1::uuid[])
          ORDER BY p.id
          FOR NO KEY UPDATE OF p`,
        [ids],
      )
    : [];
  const by = new Map(pledges.map((p) => [p.id, p]));
  const cutoff = pledgeExpiryCutoff();
  const errors: FieldError[] = [];
  const conflicts: FieldError[] = [];
  lines.forEach((l, i) => {
    if (!l.pledgeId) return;
    const p = by.get(l.pledgeId);
    const field = `${fieldPrefix}[${i}].pledgeId`;
    const status = p ? effectivePledgeStatus(p.status, p.expected_by, cutoff) : null;
    // Another organisation's draft is private: it reads as not found.
    if (!p || (p.org_id !== cell.orgId && status === 'draft')) errors.push({ field, message: 'This pledge was not found.' });
    else if (p.org_id !== cell.orgId) conflicts.push({ field, message: 'This pledge belongs to another organisation.', reason: 'other_org' });
    else if (p.emergency_id !== cell.emergencyId) errors.push({ field, message: 'This pledge is for another emergency.' });
    else if (p.item_code !== l.itemCode) errors.push({ field, message: `This pledge is for ${p.item_code}, not ${l.itemCode}.` });
    else if (p.district_pcode !== cell.districtPcode) errors.push({ field, message: 'This pledge is for another district.' });
    else if (p.place_id && p.place_id !== cell.placeId) errors.push({ field, message: 'This pledge is for another village.' });
    else if (status === 'withdrawn')
      conflicts.push({ field, message: 'This pledge is withdrawn.', reason: 'withdrawn', withdrawnBy: p.withdrawn_by_name, withdrawnAt: iso(p.withdrawn_at) });
    else if (status === 'expired') conflicts.push({ field, message: 'This pledge is expired.', reason: 'expired' });
    else if (status === 'draft') conflicts.push({ field, message: 'This pledge is still a draft. Publish it first.', reason: 'draft' });
    else if (status === 'fulfilled' && !alreadyLinked.has(p.id)) conflicts.push({ field, message: 'This pledge is already fulfilled.', reason: 'fulfilled' });
  });
  return { errors, conflicts };
}

export function throwIfErrors(errors: FieldError[], conflicts: FieldError[] = []): void {
  if (errors.length) throw invalid(errors, errors[0]!.message);
  if (conflicts.length) throw conflict(conflicts[0]!.message, conflicts);
}

export interface DuplicateHit {
  id: string;
  reference: string;
  item_code: string;
  quantity: number;
  place_name: string | null;
  delivered_on: string;
  recorded_at: Date;
  recorded_by_name: string;
  recorded_via: string | null;
  status: string;
}

/** Same organisation, place (or district when no place), item and day, quantity within 5%. */
export async function findDuplicates(
  db: Queryable,
  q: { orgId: string; emergencyId: string; districtPcode: string; placeId: string | null; deliveredOn: string; lines: { itemCode: string; quantity: number }[]; excludeId?: string | null },
): Promise<{ line: number; hit: DuplicateHit }[]> {
  const rows = await queryRows<DuplicateHit>(
    db,
    `SELECT d.id, d.reference, l.item_code, l.quantity, p.name AS place_name, d.delivered_on, d.recorded_at, d.recorded_by_name, d.recorded_via, d.status
       FROM distributions d JOIN distribution_lines l ON l.distribution_id = d.id
       LEFT JOIN places p ON p.id = d.place_id
      WHERE d.org_id = $1 AND d.emergency_id = $2 AND d.district_pcode = $3 AND d.place_id IS NOT DISTINCT FROM $4::uuid
        AND d.delivered_on = $5 AND l.item_code = ANY($6::text[])
        AND d.status IN ('pending_approval', 'submitted', 'verified', 'flagged')
        AND ($7::uuid IS NULL OR d.id <> $7::uuid)
      ORDER BY d.recorded_at`,
    [q.orgId, q.emergencyId, q.districtPcode, q.placeId, q.deliveredOn, q.lines.map((l) => l.itemCode), q.excludeId ?? null],
  );
  const out: { line: number; hit: DuplicateHit }[] = [];
  q.lines.forEach((l, i) => {
    const hit = rows.find((r) => r.item_code === l.itemCode && isNearDuplicateQuantity(r.quantity, l.quantity));
    if (hit) out.push({ line: i, hit });
  });
  return out;
}

export function duplicateProblem(hits: { line: number; hit: DuplicateHit }[]): ApiError {
  const first = hits[0]!;
  return new ApiError('duplicate', {
    detail: `This looks like ${first.hit.reference}: same village, item and day with almost the same quantity. Send confirmDuplicate: true if it is a separate delivery.`,
    duplicateOf: { id: first.hit.id, reference: first.hit.reference },
    errors: hits.map((h) => ({
      field: `lines[${h.line}].quantity`,
      message: `Looks like ${h.hit.reference} (${h.hit.quantity} ${h.hit.item_code}).`,
      duplicateOf: { id: h.hit.id, reference: h.hit.reference },
      reference: h.hit.reference,
      itemCode: h.hit.item_code,
      quantity: h.hit.quantity,
      placeName: h.hit.place_name,
      deliveredOn: h.hit.delivered_on,
      recordedAt: h.hit.recorded_at.toISOString(),
      recordedBy: h.hit.recorded_by_name,
      recordedVia: h.hit.recorded_via,
      status: h.hit.status,
    })),
  });
}

/** Field place for a new village; the same clientId always gives the same place (offline retries). */
export async function createFieldPlace(
  db: Queryable,
  auth: AuthContext,
  districtPcode: string,
  place: { name: string; lon?: number | null; lat?: number | null },
  clientKey: string,
): Promise<string> {
  const clientId = uuidv5(`place:${clientKey}`, SEED_NAMESPACE);
  const r = await queryOne<{ id: string }>(
    db,
    `INSERT INTO places (district_pcode, name, lon, lat, source, confirmed, created_by_org_id, created_by, client_id)
     VALUES ($1, $2, $3, $4, 'field', false, $5, $6, $7)
     ON CONFLICT (created_by_org_id, client_id) DO UPDATE SET name = places.name
     RETURNING id`,
    [districtPcode, place.name.trim(), place.lon ?? null, place.lat ?? null, auth.orgId, auth.userId, clientId],
  );
  return r!.id;
}

/** 'RL-26-004813': two-digit year of recording plus a sequence number (gaps are allowed). */
export async function nextReference(db: Queryable): Promise<string> {
  const r = await queryOne<{ n: number }>(db, `SELECT nextval('distribution_ref_seq')::int AS n`);
  const yy = kabulToday().slice(2, 4);
  return `RL-${yy}-${String(r!.n).padStart(6, '0')}`;
}
