import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { clientOf } from '../auth/auth.service';
import { ApiError, conflict, FieldError, invalidField, notFound } from '../common/problem';
import { RequestMeta } from '../common/http';
import { audit } from '../common/audit';
import { requestHash } from '../common/ids';
import { alreadyDone, claimKey, IdempotencyKey } from '../common/idempotency';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { iso, isoOrThrow, kabulDayStart } from '../common/time';
import { textPdf } from '../common/pdf';
import { DistributionInput, PatchDistributionInput, ProposeCorrectionInput, QueueEntry, TDistributionPrivate, VerifyDistributionInput } from '../contract/schemas';
import { EmergenciesService, EmergencyRow } from '../emergencies/emergencies.service';
import { GapService, EmergencyGap } from '../gap/gap.service';
import { coordinatorIds, notify, orgAdminIds } from '../notifications/notifications.service';
import { canTransition, computeLevel, coordinatorLevel, DistributionStatus, isEditable, VerificationLevel } from './level';
import {
  actorOf,
  approvedItems,
  checkDeliveredOn,
  checkLinePledges,
  checkPlace,
  createFieldPlace,
  districtInEmergency,
  duplicateProblem,
  findDuplicates,
  MergedPlace,
  mergedPlace,
  nextReference,
  refreshPledges,
  throwIfErrors,
} from './ledger.repo';
import { gpsInsideDistrict } from './geo';
import { privateDistributions } from './views';

type Input = z.infer<typeof DistributionInput>;
type PatchInput = z.infer<typeof PatchDistributionInput>;

interface DistRow {
  id: string;
  reference: string;
  org_id: string;
  emergency_id: string;
  district_pcode: string;
  place_id: string | null;
  delivered_on: string;
  households_reached: number;
  level: VerificationLevel;
  status: DistributionStatus;
  third_party_confirmed: boolean;
  signed_list_upload_id: string | null;
  note: string | null;
  gps_lon: number | null;
  gps_lat: number | null;
  gps_accuracy_m: number | null;
  version: number;
  recorded_by: string | null;
  reached_women: number | null;
  reached_men: number | null;
  reached_girls: number | null;
  reached_boys: number | null;
  female_headed_families: number | null;
  people_with_disabilities: number | null;
}

/** A device time further ahead of the server than this flags the entry (clockSkew). */
const MAX_CLOCK_SKEW_SECONDS = 5 * 60;
/** Photo positions that can give evidence level 2 (decision 8). */
const LEVEL2_SOURCES = ['exif', 'device'];

/**
 * Who reads a record: its own organisation, and coordinators once it left the
 * organisation's approval step (SEC-12: pending_approval entries are internal drafts).
 */
export function canRead(auth: AuthContext, row: { org_id: string; status: string }): boolean {
  if (auth.orgId && row.org_id === auth.orgId) return true;
  return isCoordinator(auth) && row.status !== 'pending_approval';
}

/**
 * The device time of a record (decision 8, changed 2026-11-20): not before the day the
 * emergency started (Kabul time). A time ahead of the server is not refused, because
 * field phones often have wrong clocks: create() stores the receive time instead,
 * keeps the device's value and flags the entry (clockSkew) when it was more than
 * 5 minutes ahead.
 */
export function checkRecordedAt(recordedAt: string | null, startedOn: string): FieldError | null {
  if (!recordedAt) return null;
  const t = Date.parse(recordedAt);
  if (Number.isNaN(t)) return { field: 'recordedAt', message: 'Use an ISO 8601 date and time.' };
  if (t < Date.parse(`${startedOn}T00:00:00+04:30`)) return { field: 'recordedAt', message: `recordedAt cannot be before the emergency started (${startedOn}).` };
  return null;
}

/**
 * The idempotency fingerprint of a create request. The confirm* answers do not change
 * what is stored, and evidence ids are left out: a retry that carries photos or a signed
 * list added since the first try is the same record, and the new files are attached (AND-R-1).
 */
const fingerprint = (input: Input): string => {
  const { confirmDuplicate: _c, confirmDistinctPlace: _d, photoUploadIds: _p, signedListUploadId: _s, ...rest } = input;
  const households = rest.householdsReached ?? rest.reached?.families;
  return requestHash({ ...rest, householdsReached: households, reached: rest.reached ? { ...rest.reached } : undefined });
};

/** The fingerprint stored before 2026-11-20 (evidence included): records created then still replay. */
const legacyFingerprint = (input: Input): string => {
  const { confirmDuplicate: _c, confirmDistinctPlace: _d, ...rest } = input;
  const households = rest.householdsReached ?? rest.reached?.families;
  return requestHash({ ...rest, householdsReached: households, reached: rest.reached ? { ...rest.reached } : undefined });
};

/** Photos one entry can carry (DistributionInput.photoUploadIds). */
const MAX_RECORD_PHOTOS = 6;

export interface EvidenceInput {
  photoUploadIds?: string[] | null;
  signedListUploadId?: string | null;
}

/** Event note when an entry is kept at a merged village (A-3). */
const distinctPlaceNote = (m: MergedPlace): string =>
  `Kept at ${m.name}: the organisation says it is a different village from ${m.into_name}, which coordination merged it into.`;

@Injectable()
export class DistributionsService {
  constructor(
    private readonly db: DbService,
    private readonly emergencies: EmergenciesService,
    private readonly gap: GapService,
  ) {}

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  /** Organisation members see their own records; coordinators see all. */
  async list(auth: AuthContext, q: { emergency?: string; status?: string; mine?: boolean; limit: number; cursor?: string }) {
    const c = decodeCursor(q.cursor, 2);
    // Coordinators belong to no organisation: "mine" is empty for them.
    if (isCoordinator(auth) && q.mine) return { items: [], nextCursor: null };
    const orgFilter = isCoordinator(auth) ? null : auth.orgId;
    // An organisation's entries waiting for its own approval are internal drafts: coordinators do not see them (SEC-12).
    const rows = await queryRows<{ id: string; recorded_at: Date }>(
      this.db.pool,
      `SELECT d.id, d.recorded_at FROM distributions d JOIN emergencies e ON e.id = d.emergency_id
        WHERE ($1::uuid IS NULL OR d.org_id = $1::uuid)
          AND ($2::text IS NULL OR e.slug = $2)
          AND ($3::text IS NULL OR d.status = $3)
          AND ($4::timestamptz IS NULL OR (d.recorded_at, d.id) < ($4::timestamptz, $5::uuid))
          AND NOT ($7::boolean AND d.status = 'pending_approval')
        ORDER BY d.recorded_at DESC, d.id DESC LIMIT $6`,
      [orgFilter, q.emergency ?? null, q.status ?? null, c ? String(c[0]) : null, c ? String(c[1]) : null, q.limit + 1, isCoordinator(auth)],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return { items: await privateDistributions(this.db.pool, page.map((r) => r.id)), nextCursor: hasMore && last ? encodeCursor([iso(last.recorded_at)!, last.id]) : null };
  }

  /** Another organisation's record is a 404 (its existence is not revealed through this endpoint). */
  async get(auth: AuthContext, id: string, db: Queryable = this.db.pool): Promise<TDistributionPrivate> {
    const row = await queryOne<{ org_id: string; status: DistributionStatus }>(db, `SELECT org_id, status FROM distributions WHERE id = $1`, [id]);
    if (!row || !canRead(auth, row)) throw notFound('This record');
    const [d] = await privateDistributions(db, [id]);
    return d!;
  }

  private async lockOwn(tx: PoolClient, auth: AuthContext, id: string): Promise<DistRow> {
    const d = await queryOne<DistRow>(tx, `SELECT * FROM distributions WHERE id = $1 FOR UPDATE`, [id]);
    if (!d || d.org_id !== auth.orgId) throw notFound('This record');
    return d;
  }

  private async lockAny(tx: PoolClient, id: string): Promise<DistRow> {
    const d = await queryOne<DistRow>(tx, `SELECT * FROM distributions WHERE id = $1 FOR UPDATE`, [id]);
    if (!d) throw notFound('This record');
    return d;
  }

  private async event(
    tx: Queryable,
    distributionId: string,
    auth: AuthContext,
    action: string,
    note: string | null,
    changes: { field: string; from: unknown; to: unknown }[] = [],
  ): Promise<void> {
    await tx.query(
      `INSERT INTO distribution_events (distribution_id, action, by_user_id, by_label, note, changes) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [distributionId, action, auth.userId, isCoordinator(auth) ? `${auth.name} (coordination)` : auth.name, note, JSON.stringify(changes)],
    );
  }

  // -------------------------------------------------------------------------
  // Create (idempotent on clientId)
  // -------------------------------------------------------------------------

  async create(auth: AuthContext, input: Input, meta: RequestMeta, opts: { bulkUploadId?: string } = {}): Promise<{ created: boolean; body: TDistributionPrivate }> {
    const orgId = auth.orgId!;
    const hash = fingerprint(input);
    const legacy = legacyFingerprint(input);
    const replay = await this.replay(auth, input, meta, hash, legacy);
    if (replay) return { created: false, body: replay };

    const found = await this.emergencies.find(input.emergencySlug, auth);
    const lateEntry = input.submitForApproval && !opts.bulkUploadId ? { deliveredOn: input.deliveredOn } : undefined;
    EmergenciesService.assertOpenForRecords(found, 'emergencySlug', lateEntry);

    const households = input.householdsReached ?? input.reached!.families;
    // The client type comes from the session, never from the body (SEC-13).
    const recordedVia = opts.bulkUploadId ? 'bulk' : (auth.client ?? clientOf(meta.userAgent, null));
    let createdId: string | null = null;
    try {
      createdId = await this.db.tx(async (tx) => {
        // Two identical requests in flight: the second waits here, then finds the first one's record.
        await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`distribution:${orgId}:${input.clientId}`]);
        const again = await queryOne<{ id: string; reference: string; request_hash: string }>(
          tx,
          `SELECT id, reference, request_hash FROM distributions WHERE org_id = $1 AND client_id = $2`,
          [orgId, input.clientId],
        );
        if (again) {
          if (again.request_hash !== hash && again.request_hash !== legacy) throw this.clientIdReused(again);
          return null;
        }
        // Checks run inside the transaction, with the emergency share-locked (DB-6).
        const e = await this.emergencies.lockForRecords(tx, found.id, 'emergencySlug', lateEntry);
        await this.validate(tx, auth, e, input, null);
        const placeId = input.placeId ?? (input.newPlace ? await createFieldPlace(tx, auth, input.districtPcode, input.newPlace, `${orgId}:${input.clientId}`) : null);
        const photoIds = input.photoUploadIds ?? [];
        const inside = await this.photosInside(tx, photoIds, input.districtPcode);
        const level = computeLevel({ photoGpsInsideDistrict: inside, hasSignedList: !!input.signedListUploadId, thirdPartyConfirmed: false });
        const status: DistributionStatus = input.submitForApproval ? 'pending_approval' : 'submitted';
        // The device's time; the server's own clock decides below (LEAST with now()).
        const deviceTime = input.recordedAt ? new Date(input.recordedAt) : null;
        const r = input.reached;
        const reference = await nextReference(tx);
        // "They are different villages" (A-3): the entry stays at the village the organisation chose.
        const disputed = input.confirmDistinctPlace && placeId ? await mergedPlace(tx, placeId) : null;
        // Field phones often have wrong clocks (2026-11-20): a device time later than the receive
        // time (now(), which is also created_at) is stored as the receive time; the device's value
        // is kept, and more than 5 minutes ahead flags the entry for the verification queue.
        const d = await queryOne<{ id: string }>(
          tx,
          `INSERT INTO distributions (reference, org_id, emergency_id, district_pcode, place_id, delivered_on, households_reached, level, status,
                                      gps_lon, gps_lat, gps_accuracy_m, note, recorded_offline, recorded_at, client_id, request_hash, recorded_by,
                                      recorded_by_name, signed_list_upload_id, reached_women, reached_men, reached_girls, reached_boys,
                                      female_headed_families, people_with_disabilities, recorded_via, bulk_upload_id,
                                      device_recorded_at, clock_skew)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, LEAST($15::timestamptz, now()), $16, $17, $18, $19, $20, $21, $22, $23,
                   $24, $25, $26, $27, $28,
                   CASE WHEN $15::timestamptz > now() THEN $15::timestamptz END,
                   COALESCE($15::timestamptz > now() + make_interval(secs => $29::double precision), false))
           RETURNING id`,
          [
            reference, orgId, e.id, input.districtPcode, placeId, input.deliveredOn, households, level, status,
            input.gps?.lon ?? null, input.gps?.lat ?? null, input.gps?.accuracyM ?? null, input.note ?? null, input.recordedOffline ?? false, deviceTime,
            input.clientId, hash, auth.userId, auth.name, input.signedListUploadId ?? null,
            r?.women ?? null, r?.men ?? null, r?.girls ?? null, r?.boys ?? null, r?.femaleHeadedFamilies ?? null, r?.peopleWithDisabilities ?? null,
            recordedVia,
            opts.bulkUploadId ?? null,
            MAX_CLOCK_SKEW_SECONDS,
          ],
        );
        const id = d!.id;
        await this.insertLines(tx, id, input.lines);
        await this.attachUploads(tx, id, orgId, [...photoIds, ...(input.signedListUploadId ? [input.signedListUploadId] : [])]);
        await this.event(tx, id, auth, status === 'pending_approval' ? 'sent_for_approval' : 'submitted', disputed ? distinctPlaceNote(disputed) : null);
        if (disputed) await this.reportDistinctPlace(tx, auth, meta, id, reference, disputed);
        await refreshPledges(tx, input.lines.map((l) => l.pledgeId), actorOf(auth));
        await audit(tx, auth, meta, 'distribution.create', 'distribution', id, null, {
          reference,
          status,
          emergencyId: e.id,
          districtPcode: input.districtPcode,
          placeId,
          deliveredOn: input.deliveredOn,
          householdsReached: households,
          lines: input.lines.map((l) => ({ itemCode: l.itemCode, quantity: l.quantity, pledgeId: l.pledgeId ?? null })),
          recordedVia,
          bulkUploadId: opts.bulkUploadId ?? null,
        });
        if (status === 'pending_approval') {
          await notify(tx, await orgAdminIds(tx, orgId), {
            kind: 'approval_requested',
            title: 'An entry is waiting for your approval',
            body: `${auth.name} sent a delivery from ${input.deliveredOn} for approval.`,
            link: `/workspace/ledger/${id}`,
          });
        }
        return id;
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        const again = await this.replay(auth, input, meta, hash, legacy);
        if (again) return { created: false, body: again };
      }
      throw err;
    }
    if (createdId === null) {
      const again = await this.replay(auth, input, meta, hash, legacy);
      if (again) return { created: false, body: again };
      throw new ApiError('conflict', { detail: 'This clientId was already used. Make a new clientId for a new record.' });
    }
    return { created: true, body: await this.get(auth, createdId) };
  }

  /** 409 client_id_reused: the clientId already made another record; `existing` names it (AND-R-1). */
  private clientIdReused(existing: { id: string; reference: string }): ApiError {
    return new ApiError('client_id_reused', {
      detail: `This clientId already recorded ${existing.reference} with different details. Make a new clientId for a new record.`,
      errors: [{ field: 'clientId', message: 'Already used for a different record.' }],
      existing: { id: existing.id, reference: existing.reference },
    });
  }

  /**
   * A retried create: same clientId and same details (evidence aside) returns the stored
   * record. Photos or a signed list that were not on the first try are attached (AND-R-1).
   */
  private async replay(auth: AuthContext, input: Input, meta: RequestMeta, hash: string, legacy: string): Promise<TDistributionPrivate | null> {
    const existing = await queryOne<{ id: string; reference: string; request_hash: string }>(
      this.db.pool,
      `SELECT id, reference, request_hash FROM distributions WHERE org_id = $1 AND client_id = $2`,
      [auth.orgId, input.clientId],
    );
    if (!existing) return null;
    if (existing.request_hash !== hash && existing.request_hash !== legacy) throw this.clientIdReused(existing);
    if ((input.photoUploadIds?.length ?? 0) > 0 || input.signedListUploadId) {
      await this.addEvidence(auth, existing.id, { photoUploadIds: input.photoUploadIds, signedListUploadId: input.signedListUploadId }, meta, 'replay');
    }
    const [d] = await privateDistributions(this.db.pool, [existing.id]);
    return d!;
  }

  /**
   * Adds photos or a signed list to the organisation's own entry (AND-R-9), also when it is
   * verified or the emergency is closed. Files already on the entry are skipped (a retry is
   * harmless). The level is recomputed and only ever goes up; coordination is notified.
   * In 'replay' mode (a retried create) files that cannot be attached are left out silently.
   */
  async addEvidence(auth: AuthContext, id: string, input: EvidenceInput, meta: RequestMeta, mode: 'request' | 'replay' = 'request'): Promise<TDistributionPrivate> {
    const wanted = [...new Set(input.photoUploadIds ?? [])];
    const signed = input.signedListUploadId ?? null;
    await this.db.tx(async (tx) => {
      const d = await this.lockOwn(tx, auth, id);
      if (d.status === 'withdrawn' || d.status === 'rejected') {
        if (mode === 'replay') return;
        throw conflict(`This entry is ${d.status}; evidence can no longer be added.`);
      }
      const onRecord = (await queryRows<{ id: string }>(tx, `SELECT id FROM uploads WHERE distribution_id = $1 AND kind = 'photo' ORDER BY created_at, id`, [id])).map((r) => r.id);
      let photos = wanted.filter((p) => !onRecord.includes(p));
      let newSigned = signed && signed !== d.signed_list_upload_id ? signed : null;
      if (newSigned && d.signed_list_upload_id) {
        if (mode === 'request') throw conflict('This entry already has a signed list.', [{ field: 'signedListUploadId', message: 'Already set.' }]);
        newSigned = null;
      }
      if (onRecord.length + photos.length > MAX_RECORD_PHOTOS) {
        if (mode === 'request') throw invalidField('photoUploadIds', `An entry can have at most ${MAX_RECORD_PHOTOS} photos; it has ${onRecord.length}.`);
        photos = photos.slice(0, Math.max(0, MAX_RECORD_PHOTOS - onRecord.length));
      }
      const errors = await this.checkUploads(tx, auth.orgId!, photos, newSigned, id);
      if (errors.length) {
        if (mode === 'request') throw new ApiError('validation', { errors });
        const bad = new Set(errors.map((e) => e.field));
        photos = photos.filter((_, i) => !bad.has(`photoUploadIds[${i}]`) && !bad.has('photoUploadIds'));
        if (bad.has('signedListUploadId')) newSigned = null;
      }
      if (!photos.length && !newSigned) return;
      await this.attachUploads(tx, id, auth.orgId!, [...photos, ...(newSigned ? [newSigned] : [])]);
      const allPhotos = [...onRecord, ...photos];
      const inside = await this.photosInside(tx, allPhotos, d.district_pcode);
      const hasSigned = !!(newSigned ?? d.signed_list_upload_id);
      const computed = computeLevel({ photoGpsInsideDistrict: inside, hasSignedList: hasSigned, thirdPartyConfirmed: d.third_party_confirmed });
      const level = Math.max(d.level, computed) as VerificationLevel;
      await tx.query(`UPDATE distributions SET signed_list_upload_id = COALESCE($2, signed_list_upload_id), level = $3, version = version + 1 WHERE id = $1`, [id, newSigned, level]);
      const changes = [
        ...(photos.length ? [{ field: 'photoUploadIds', from: onRecord, to: allPhotos }] : []),
        ...(newSigned ? [{ field: 'signedListUploadId', from: d.signed_list_upload_id, to: newSigned }] : []),
      ];
      await this.event(tx, id, auth, 'evidence_added', null, changes);
      if (level !== d.level) await this.event(tx, id, auth, 'level_changed', null, [{ field: 'level', from: d.level, to: level }]);
      await audit(tx, auth, meta, 'distribution.evidence_added', 'distribution', id, { level: d.level }, { level, photos, signedListUploadId: newSigned, via: mode });
      const what = [photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'}` : null, newSigned ? 'a signed list' : null].filter(Boolean).join(' and ');
      await notify(tx, await coordinatorIds(tx), {
        kind: 'evidence_added',
        title: `New evidence on ${d.reference}`,
        body: `${auth.orgName ?? 'The organisation'} added ${what}${d.status === 'verified' ? ' to a verified entry' : ''}.`,
        link: `/coordination/verification?entry=${id}`,
        setting: 'level_changed',
      });
    });
    return this.get(auth, id);
  }

  /** Every rule of a new or edited record (docs/API_CONTRACT.md "Conflicts"). */
  private async validate(
    db: Queryable,
    auth: AuthContext,
    e: EmergencyRow,
    v: {
      districtPcode: string;
      placeId?: string | null;
      newPlace?: unknown;
      deliveredOn: string;
      lines: { itemCode: string; quantity: number; pledgeId?: string | null }[];
      photoUploadIds?: string[] | null;
      signedListUploadId?: string | null;
      recordedAt?: string | null;
      confirmDuplicate?: boolean | null;
      confirmDistinctPlace?: boolean | null;
    },
    existing: DistRow | null,
  ): Promise<void> {
    const orgId = auth.orgId!;
    const errors: FieldError[] = [];
    if (!(await districtInEmergency(db, e.id, v.districtPcode))) errors.push({ field: 'districtPcode', message: 'This district is not part of the emergency.' });
    const dateError = checkDeliveredOn(v.deliveredOn, e.started_on);
    if (dateError) errors.push(dateError);
    const recordedError = checkRecordedAt(v.recordedAt ?? null, e.started_on);
    if (recordedError) errors.push(recordedError);
    const codes = v.lines.map((l) => l.itemCode);
    const dup = codes.findIndex((c, i) => codes.indexOf(c) !== i);
    if (dup >= 0) errors.push({ field: `lines[${dup}].itemCode`, message: 'Each item can appear only once. Add the quantities together.' });
    const items = await approvedItems(db, codes);
    v.lines.forEach((l, i) => {
      if (!items.has(l.itemCode)) errors.push({ field: `lines[${i}].itemCode`, message: 'This item is not in the approved catalogue.' });
    });
    if (v.placeId && !errors.some((x) => x.field === 'districtPcode')) {
      // A merged village is refused unless the organisation says it is a different one, or the entry is already there.
      const allowMerged = !!v.confirmDistinctPlace || (!!existing && existing.place_id === v.placeId);
      const pe = await checkPlace(db, v.placeId, v.districtPcode, orgId, 'placeId', { allowMerged });
      if (pe) errors.push(pe);
    }
    const linked = new Set<string>();
    if (existing) {
      for (const r of await queryRows<{ pledge_id: string }>(db, `SELECT pledge_id FROM distribution_lines WHERE distribution_id = $1 AND pledge_id IS NOT NULL`, [existing.id])) linked.add(r.pledge_id);
    }
    const pledgeCheck = await checkLinePledges(db, v.lines, { orgId, emergencyId: e.id, districtPcode: v.districtPcode, placeId: v.placeId ?? null }, 'lines', linked);
    errors.push(...pledgeCheck.errors);
    errors.push(...(await this.checkUploads(db, orgId, v.photoUploadIds ?? [], v.signedListUploadId ?? null, existing?.id ?? null)));
    throwIfErrors(errors, pledgeCheck.conflicts);

    if (!v.confirmDuplicate) {
      const hits = await findDuplicates(db, {
        orgId,
        emergencyId: e.id,
        districtPcode: v.districtPcode,
        placeId: v.placeId ?? null,
        deliveredOn: v.deliveredOn,
        lines: v.lines,
        excludeId: existing?.id ?? null,
      });
      if (hits.length && !v.newPlace) throw duplicateProblem(hits);
    }
  }

  /** Coordination hears that an organisation kept an entry at a village they merged (confirmDistinctPlace). */
  private async reportDistinctPlace(tx: Queryable, auth: AuthContext, meta: RequestMeta, id: string, reference: string, m: MergedPlace): Promise<void> {
    await notify(tx, await coordinatorIds(tx), {
      kind: 'place_merge_disputed',
      title: 'An organisation says two villages are different',
      body: `${auth.orgName ?? 'An organisation'} kept ${reference} at ${m.name}, which was merged into ${m.into_name}. Check whether they are different villages.`,
      link: `/coordination/verification?entry=${id}`,
    });
    await audit(tx, auth, meta, 'distribution.distinct_place', 'distribution', id, { mergedInto: m.into_id }, { placeId: m.id });
  }

  private async checkUploads(db: Queryable, orgId: string, photoIds: string[], signedId: string | null, distributionId: string | null): Promise<FieldError[]> {
    const all = [...photoIds, ...(signedId ? [signedId] : [])];
    if (!all.length) return [];
    const errors: FieldError[] = [];
    if (new Set(photoIds).size !== photoIds.length) errors.push({ field: 'photoUploadIds', message: 'The same photo is listed twice.' });
    const rows = await queryRows<{ id: string; org_id: string; kind: string; distribution_id: string | null; assessment_id: string | null }>(
      db,
      `SELECT id, org_id, kind, distribution_id, assessment_id FROM uploads WHERE id = ANY($1::uuid[])`,
      [all],
    );
    const by = new Map(rows.map((r) => [r.id, r]));
    const usable = (id: string) => {
      const u = by.get(id);
      return u && u.org_id === orgId && u.assessment_id === null && (u.distribution_id === null || u.distribution_id === distributionId) ? u : null;
    };
    photoIds.forEach((id, i) => {
      const u = usable(id);
      if (!u) errors.push({ field: `photoUploadIds[${i}]`, message: 'This photo was not found or is attached to another record.' });
      else if (u.kind !== 'photo') errors.push({ field: `photoUploadIds[${i}]`, message: 'This upload is not a photo.' });
    });
    if (signedId) {
      const u = usable(signedId);
      if (!u) errors.push({ field: 'signedListUploadId', message: 'This file was not found or is attached to another record.' });
      else if (u.kind !== 'signed_list') errors.push({ field: 'signedListUploadId', message: 'This upload is not a signed list.' });
    }
    return errors;
  }

  /**
   * Recomputes "GPS inside the district" for the record's photos. True when at least one
   * photo inside the district has a position from EXIF or the phone app's camera: a typed
   * position (gps_source client) is self-reported and never gives level 2 (decision 8).
   */
  private async photosInside(tx: Queryable, photoIds: string[], districtPcode: string): Promise<boolean> {
    if (!photoIds.length) return false;
    const photos = await queryRows<{ id: string; gps_lon: number | null; gps_lat: number | null; gps_source: string | null }>(
      tx,
      `SELECT id, gps_lon, gps_lat, gps_source FROM uploads WHERE id = ANY($1::uuid[])`,
      [photoIds],
    );
    let any = false;
    for (const p of photos) {
      const inside = p.gps_lon !== null && p.gps_lat !== null ? await gpsInsideDistrict(tx, districtPcode, p.gps_lon, p.gps_lat) : null;
      await tx.query(`UPDATE uploads SET district_pcode = $2, gps_inside_district = $3 WHERE id = $1`, [p.id, districtPcode, inside]);
      if (inside && LEVEL2_SOURCES.includes(p.gps_source ?? '')) any = true;
    }
    return any;
  }

  private async insertLines(tx: Queryable, id: string, lines: { itemCode: string; quantity: number; pledgeId?: string | null }[]): Promise<void> {
    for (const [i, l] of lines.entries()) {
      await tx.query(`INSERT INTO distribution_lines (distribution_id, line_no, item_code, quantity, pledge_id) VALUES ($1, $2, $3, $4, $5)`, [id, i, l.itemCode, l.quantity, l.pledgeId ?? null]);
    }
  }

  private async attachUploads(tx: Queryable, id: string, orgId: string, uploadIds: string[]): Promise<void> {
    if (!uploadIds.length) return;
    const r = await tx.query(
      `UPDATE uploads SET distribution_id = $1 WHERE id = ANY($2::uuid[]) AND org_id = $3 AND assessment_id IS NULL AND (distribution_id IS NULL OR distribution_id = $1)`,
      [id, uploadIds, orgId],
    );
    if (r.rowCount !== new Set(uploadIds).size) throw conflict('A file was attached to another record at the same time. Upload it again.', [{ field: 'photoUploadIds', message: 'Already attached.' }]);
  }

  // -------------------------------------------------------------------------
  // Edit, withdraw, approve (the organisation)
  // -------------------------------------------------------------------------

  async patch(auth: AuthContext, id: string, input: PatchInput, meta: RequestMeta, key: IdempotencyKey | null = null): Promise<TDistributionPrivate> {
    // A retried edit (same key) returns the entry as it is now instead of a version conflict (AND-R-10).
    if (await alreadyDone(this.db.pool, auth.userId, key)) return this.get(auth, id);
    const current = await queryOne<DistRow>(this.db.pool, `SELECT * FROM distributions WHERE id = $1`, [id]);
    if (!current || current.org_id !== auth.orgId) throw notFound('This record');
    if (!isEditable(current.status)) throw conflict(`This entry is ${current.status} and can no longer be edited. Withdraw it and record a new one if it is wrong.`);
    if (input.version !== undefined && input.version !== current.version) throw conflict('Someone changed this entry since you opened it. Reload it and try again.', [{ field: 'version', message: `Current version is ${current.version}.` }]);
    EmergenciesService.assertOpenForRecords((await this.emergencies.findById(current.emergency_id))!);
    const currentLines = await queryRows<{ item_code: string; quantity: number; pledge_id: string | null }>(this.db.pool, `SELECT item_code, quantity, pledge_id FROM distribution_lines WHERE distribution_id = $1 ORDER BY line_no`, [id]);
    const currentPhotos = (await queryRows<{ id: string }>(this.db.pool, `SELECT id FROM uploads WHERE distribution_id = $1 AND kind = 'photo' ORDER BY created_at, id`, [id])).map((r) => r.id);

    const next = {
      districtPcode: input.districtPcode ?? current.district_pcode,
      placeId: input.placeId !== undefined ? input.placeId : input.newPlace ? null : current.place_id,
      newPlace: input.newPlace ?? null,
      deliveredOn: input.deliveredOn ?? current.delivered_on,
      lines: input.lines ?? currentLines.map((l) => ({ itemCode: l.item_code, quantity: l.quantity, pledgeId: l.pledge_id })),
      photoUploadIds: input.photoUploadIds !== undefined ? (input.photoUploadIds ?? []) : currentPhotos,
      signedListUploadId: input.signedListUploadId !== undefined ? input.signedListUploadId : current.signed_list_upload_id,
      // The duplicate check only runs again when the fields that define a duplicate change.
      confirmDuplicate:
        (input.confirmDuplicate ?? false) ||
        (input.districtPcode === undefined && input.placeId === undefined && !input.newPlace && input.deliveredOn === undefined && input.lines === undefined),
      confirmDistinctPlace: input.confirmDistinctPlace ?? false,
    };
    if (input.districtPcode && input.districtPcode !== current.district_pcode && input.placeId === undefined && !input.newPlace) next.placeId = null;

    const households = input.householdsReached ?? input.reached?.families ?? current.households_reached;
    const changes: { field: string; from: unknown; to: unknown }[] = [];
    const track = (field: string, from: unknown, to: unknown) => {
      if (JSON.stringify(from) !== JSON.stringify(to)) changes.push({ field, from, to });
    };
    track('districtPcode', current.district_pcode, next.districtPcode);
    track('deliveredOn', current.delivered_on, next.deliveredOn);
    track('householdsReached', current.households_reached, households);
    track('lines', currentLines.map((l) => ({ itemCode: l.item_code, quantity: l.quantity, pledgeId: l.pledge_id })), next.lines.map((l) => ({ itemCode: l.itemCode, quantity: l.quantity, pledgeId: l.pledgeId ?? null })));
    track('note', current.note, input.note !== undefined ? input.note : current.note);
    track('photoUploadIds', currentPhotos, next.photoUploadIds);
    track('signedListUploadId', current.signed_list_upload_id, next.signedListUploadId);
    if (input.gps !== undefined) track('gps', current.gps_lon === null ? null : { lon: current.gps_lon, lat: current.gps_lat }, input.gps ? { lon: input.gps.lon, lat: input.gps.lat } : null);
    if (input.reached) {
      track('reached', [current.reached_women, current.reached_men, current.reached_girls, current.reached_boys, current.female_headed_families, current.people_with_disabilities], [
        input.reached.women ?? null, input.reached.men ?? null, input.reached.girls ?? null, input.reached.boys ?? null, input.reached.femaleHeadedFamilies ?? null, input.reached.peopleWithDisabilities ?? null,
      ]);
    }
    if (input.placeId !== undefined || input.newPlace) track('placeId', current.place_id, next.placeId ?? (input.newPlace ? '(new village)' : null));
    if (!changes.length) return this.get(auth, id);

    await this.db.tx(async (tx) => {
      if (await claimKey(tx, auth.userId, key)) return;
      const d = await this.lockOwn(tx, auth, id);
      if (d.version !== current.version) throw conflict('Someone changed this entry at the same time. Reload it and try again.');
      const e = await this.emergencies.lockForRecords(tx, d.emergency_id);
      await this.validate(tx, auth, e, next, d);
      const placeId = next.newPlace ? await createFieldPlace(tx, auth, next.districtPcode, next.newPlace, `${auth.orgId}:${id}:v${d.version + 1}`) : next.placeId;
      const disputed = next.confirmDistinctPlace && placeId && placeId !== d.place_id ? await mergedPlace(tx, placeId) : null;
      const inside = await this.photosInside(tx, next.photoUploadIds, next.districtPcode);
      const level = computeLevel({ photoGpsInsideDistrict: inside, hasSignedList: !!next.signedListUploadId, thirdPartyConfirmed: d.third_party_confirmed });
      const r = input.reached;
      await tx.query(
        `UPDATE distributions SET district_pcode = $2, place_id = $3, delivered_on = $4, households_reached = $5, level = $6,
                note = $7, signed_list_upload_id = $8, gps_lon = $9, gps_lat = $10, gps_accuracy_m = $11, version = version + 1,
                reached_women = $12, reached_men = $13, reached_girls = $14, reached_boys = $15, female_headed_families = $16, people_with_disabilities = $17
          WHERE id = $1`,
        [
          id, next.districtPcode, placeId, next.deliveredOn, households, level,
          input.note !== undefined ? input.note : d.note, next.signedListUploadId,
          input.gps !== undefined ? (input.gps?.lon ?? null) : d.gps_lon, input.gps !== undefined ? (input.gps?.lat ?? null) : d.gps_lat,
          input.gps !== undefined ? (input.gps?.accuracyM ?? null) : d.gps_accuracy_m,
          r ? (r.women ?? null) : d.reached_women, r ? (r.men ?? null) : d.reached_men, r ? (r.girls ?? null) : d.reached_girls, r ? (r.boys ?? null) : d.reached_boys,
          r ? (r.femaleHeadedFamilies ?? null) : d.female_headed_families, r ? (r.peopleWithDisabilities ?? null) : d.people_with_disabilities,
        ],
      );
      const oldPledges = (await queryRows<{ pledge_id: string | null }>(tx, `SELECT pledge_id FROM distribution_lines WHERE distribution_id = $1`, [id])).map((x) => x.pledge_id);
      if (input.lines) {
        await tx.query(`DELETE FROM distribution_lines WHERE distribution_id = $1`, [id]);
        await this.insertLines(tx, id, next.lines);
      }
      const keep = [...next.photoUploadIds, ...(next.signedListUploadId ? [next.signedListUploadId] : [])];
      await tx.query(`UPDATE uploads SET distribution_id = NULL WHERE distribution_id = $1 AND NOT (id = ANY($2::uuid[]))`, [id, keep]);
      await this.attachUploads(tx, id, auth.orgId!, keep);
      await this.event(tx, id, auth, 'edited', disputed ? distinctPlaceNote(disputed) : null, changes);
      if (disputed) await this.reportDistinctPlace(tx, auth, meta, id, d.reference, disputed);
      if (level !== d.level) await this.event(tx, id, auth, 'level_changed', null, [{ field: 'level', from: d.level, to: level }]);
      await refreshPledges(tx, [...oldPledges, ...next.lines.map((l) => l.pledgeId)], actorOf(auth));
      // An open correction about a value the organisation just changed is answered by the edit (DB-13).
      await this.closeCorrectionsOnEdit(tx, auth, id, changes);
      await audit(tx, auth, meta, 'distribution.edit', 'distribution', id, { version: d.version }, { version: d.version + 1, changes });
    });
    return this.get(auth, id);
  }

  async withdraw(auth: AuthContext, id: string, reason: string, meta: RequestMeta): Promise<TDistributionPrivate> {
    await this.db.tx(async (tx) => {
      const d = await this.lockOwn(tx, auth, id);
      if (!canTransition(d.status, 'withdrawn')) throw conflict(`This entry is ${d.status} and cannot be withdrawn.`);
      await tx.query(`UPDATE distributions SET status = 'withdrawn', withdrawn_reason = $2, withdrawn_at = now(), version = version + 1 WHERE id = $1`, [id, reason]);
      await tx.query(`UPDATE distribution_corrections SET status = 'declined', reply = 'The entry was withdrawn.', decided_by = $2, decided_at = now() WHERE distribution_id = $1 AND status = 'proposed'`, [id, auth.userId]);
      await this.event(tx, id, auth, 'withdrawn', reason, [{ field: 'status', from: d.status, to: 'withdrawn' }]);
      await refreshPledges(tx, await this.linePledges(tx, id), actorOf(auth));
      await audit(tx, auth, meta, 'distribution.withdraw', 'distribution', id, { status: d.status }, { status: 'withdrawn', reason });
    });
    return this.get(auth, id);
  }

  async approve(auth: AuthContext, id: string, meta: RequestMeta): Promise<TDistributionPrivate> {
    if (auth.role !== 'org_admin') throw new ApiError('forbidden', { detail: 'Only your organisation administrator can approve entries.' });
    await this.db.tx(async (tx) => {
      const d = await this.lockOwn(tx, auth, id);
      if (d.status !== 'pending_approval') throw conflict(`This entry is ${d.status}, not waiting for approval.`);
      await tx.query(`UPDATE distributions SET status = 'submitted', approved_by = $2, approved_at = now(), version = version + 1 WHERE id = $1`, [id, auth.userId]);
      await this.event(tx, id, auth, 'approved', null, [{ field: 'status', from: 'pending_approval', to: 'submitted' }]);
      await refreshPledges(tx, await this.linePledges(tx, id), actorOf(auth));
      await audit(tx, auth, meta, 'distribution.approve', 'distribution', id, { status: 'pending_approval' }, { status: 'submitted' });
      await notify(tx, [d.recorded_by].filter((x) => x !== auth.userId), { kind: 'entry_approved', title: 'Your entry was approved', body: `${d.reference} is now public.`, link: `/workspace/ledger/${id}` });
    });
    return this.get(auth, id);
  }

  /** Open corrections about a field the organisation just edited are closed with a note (DB-13). */
  private async closeCorrectionsOnEdit(tx: Queryable, auth: AuthContext, id: string, changes: { field: string }[]): Promise<void> {
    const edited = new Set(changes.map((c) => c.field));
    if (!edited.has('lines') && !edited.has('householdsReached')) return;
    const closed = await queryRows<{ id: string; proposed_by: string | null; item_code: string; field: string }>(
      tx,
      `UPDATE distribution_corrections c SET status = 'declined', reply = 'The organisation edited the entry; propose the correction again if it still applies.',
              decided_by = $2, decided_at = now()
        WHERE c.distribution_id = $1 AND c.status = 'proposed'
          AND ((c.field = 'quantity' AND $3::boolean AND NOT EXISTS (
                  SELECT 1 FROM distribution_lines l WHERE l.distribution_id = c.distribution_id AND l.item_code = c.item_code AND l.quantity = c.from_value))
               OR (c.field = 'householdsReached' AND $4::boolean AND NOT EXISTS (
                  SELECT 1 FROM distributions d WHERE d.id = c.distribution_id AND d.households_reached = c.from_value)))
        RETURNING c.id, c.proposed_by, c.item_code, c.field`,
      [id, auth.userId, edited.has('lines'), edited.has('householdsReached')],
    );
    for (const c of closed) {
      await this.event(tx, id, auth, 'correction_declined', 'Closed by an edit of the same value.');
      await notify(tx, [c.proposed_by], {
        kind: 'correction_declined',
        title: 'A correction was closed by an edit',
        body: `${auth.orgName ?? 'The organisation'} edited ${c.field === 'quantity' ? c.item_code : 'the families reached'}; propose the correction again if it still applies.`,
        link: `/coordination/verification?entry=${id}`,
        setting: 'correction_requested',
      });
    }
  }

  private async linePledges(tx: Queryable, id: string): Promise<string[]> {
    return (await queryRows<{ pledge_id: string }>(tx, `SELECT pledge_id FROM distribution_lines WHERE distribution_id = $1 AND pledge_id IS NOT NULL`, [id])).map((r) => r.pledge_id);
  }

  // -------------------------------------------------------------------------
  // Corrections and replies
  // -------------------------------------------------------------------------

  async proposeCorrection(auth: AuthContext, id: string, input: z.infer<typeof ProposeCorrectionInput>, meta: RequestMeta): Promise<TDistributionPrivate> {
    await this.db.tx(async (tx) => {
      const d = await this.lockAny(tx, id);
      if (!['submitted', 'verified', 'flagged'].includes(d.status)) throw conflict(`This entry is ${d.status}; corrections are for public entries.`);
      let from: number;
      if (input.field === 'quantity') {
        const line = await queryOne<{ quantity: number }>(tx, `SELECT quantity FROM distribution_lines WHERE distribution_id = $1 AND item_code = $2`, [id, input.itemCode]);
        if (!line) throw invalidField('itemCode', 'This entry has no line for this item.');
        from = line.quantity;
      } else {
        if (!(await queryOne(tx, `SELECT 1 FROM items WHERE code = $1`, [input.itemCode]))) throw invalidField('itemCode', 'Unknown item.');
        from = d.households_reached;
      }
      if (from === input.to) throw invalidField('to', 'The proposed value is the same as the recorded one.');
      const c = await queryOne<{ id: string }>(
        tx,
        `INSERT INTO distribution_corrections (distribution_id, item_code, field, from_value, to_value, note, proposed_by, proposed_by_label)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING id`,
        [id, input.itemCode, input.field, from, input.to, input.note ?? null, auth.userId, `${auth.name} (coordination)`],
      );
      if (!c) throw conflict('This entry already has an open correction. Wait for the organisation to answer it.');
      await this.event(tx, id, auth, 'correction_proposed', input.note ?? null, [{ field: input.field === 'quantity' ? `lines.${input.itemCode}.quantity` : 'householdsReached', from, to: input.to }]);
      await notify(tx, [d.recorded_by, ...(await orgAdminIds(tx, d.org_id))], {
        kind: 'correction_requested',
        title: `Correction proposed on ${d.reference}`,
        body: `${auth.name} proposes ${input.field === 'quantity' ? `${input.itemCode} ${from} → ${input.to}` : `families ${from} → ${input.to}`}.`,
        link: `/workspace/ledger/${id}`,
        setting: 'correction_requested',
      });
      await audit(tx, auth, meta, 'distribution.propose_correction', 'distribution', id, { [input.field]: from }, { [input.field]: input.to, itemCode: input.itemCode });
    });
    return this.get(auth, id);
  }

  async decideCorrection(
    auth: AuthContext,
    id: string,
    accept: boolean,
    reply: string | null | undefined,
    meta: RequestMeta,
    key: IdempotencyKey | null = null,
  ): Promise<TDistributionPrivate> {
    await this.db.tx(async (tx) => {
      // A retried decision (same key) is not made twice (AND-R-10).
      if (await claimKey(tx, auth.userId, key)) return;
      const d = await this.lockOwn(tx, auth, id);
      const c = await queryOne<{ id: string; item_code: string; field: 'quantity' | 'householdsReached'; from_value: number; to_value: number; proposed_by: string | null }>(
        tx,
        `SELECT id, item_code, field, from_value, to_value, proposed_by FROM distribution_corrections WHERE distribution_id = $1 AND status = 'proposed' FOR UPDATE`,
        [id],
      );
      if (!c) throw conflict('There is no open correction on this entry.');
      if (accept) {
        if (!isEditable(d.status) && d.status !== 'verified') throw conflict(`This entry is ${d.status}; the correction cannot be applied.`);
        // The value must still be the one the correction was proposed against (DB-13).
        if (c.field === 'quantity') {
          const r = await tx.query(`UPDATE distribution_lines SET quantity = $3 WHERE distribution_id = $1 AND item_code = $2 AND quantity = $4`, [id, c.item_code, c.to_value, c.from_value]);
          if (!r.rowCount) throw conflict('The entry changed since this correction was proposed. Decline it, or ask coordination to propose it again.');
        } else {
          const r = await tx.query(`UPDATE distributions SET households_reached = $2 WHERE id = $1 AND households_reached = $3`, [id, c.to_value, c.from_value]);
          if (!r.rowCount) throw conflict('The entry changed since this correction was proposed. Decline it, or ask coordination to propose it again.');
        }
        await tx.query(`UPDATE distributions SET version = version + 1 WHERE id = $1`, [id]);
        await refreshPledges(tx, await this.linePledges(tx, id), actorOf(auth));
      }
      await tx.query(`UPDATE distribution_corrections SET status = $2, reply = $3, decided_by = $4, decided_at = now() WHERE id = $1`, [c.id, accept ? 'accepted' : 'declined', reply ?? null, auth.userId]);
      const field = c.field === 'quantity' ? `lines.${c.item_code}.quantity` : 'householdsReached';
      await this.event(tx, id, auth, accept ? 'correction_accepted' : 'correction_declined', reply ?? null, accept ? [{ field, from: c.from_value, to: c.to_value }] : []);
      if (reply) await this.insertReply(tx, id, auth, reply);
      await audit(tx, auth, meta, accept ? 'distribution.correction_accepted' : 'distribution.correction_declined', 'distribution', id, { [field]: c.from_value }, accept ? { [field]: c.to_value } : { reply: reply ?? null });
      await notify(tx, [c.proposed_by], {
        kind: accept ? 'correction_accepted' : 'correction_declined',
        title: `${auth.orgName ?? 'The organisation'} ${accept ? 'accepted' : 'declined'} the correction on ${d.reference}`,
        body: reply ?? (accept ? 'The entry was corrected.' : 'No reason given.'),
        link: `/coordination/verification?entry=${id}`,
        setting: 'correction_requested',
      });
    });
    return this.get(auth, id);
  }

  private async insertReply(tx: Queryable, id: string, auth: AuthContext, message: string): Promise<void> {
    await tx.query(
      `INSERT INTO distribution_replies (distribution_id, by_user_id, by_label, org_label, message) VALUES ($1, $2, $3, $4, $5)`,
      [id, auth.userId, auth.name, isCoordinator(auth) ? 'Coordination' : (auth.orgName ?? 'Organisation'), message],
    );
  }

  async reply(auth: AuthContext, id: string, message: string, key: IdempotencyKey | null = null): Promise<TDistributionPrivate> {
    if (!isCoordinator(auth) && auth.orgStatus !== 'verified') {
      throw new ApiError('forbidden', { detail: 'Your organisation must be verified before it can reply on entries.' });
    }
    await this.db.tx(async (tx) => {
      // A retried reply (same key) is posted once (AND-R-10).
      if (await claimKey(tx, auth.userId, key)) return;
      const d = await this.lockAny(tx, id);
      if (!isCoordinator(auth) && d.org_id !== auth.orgId) throw notFound('This record');
      await this.insertReply(tx, id, auth, message);
      await this.event(tx, id, auth, 'replied', message);
      if (isCoordinator(auth)) {
        await notify(tx, [d.recorded_by, ...(await orgAdminIds(tx, d.org_id))], { kind: 'reply', title: `Coordination replied on ${d.reference}`, body: message.slice(0, 300), link: `/workspace/ledger/${id}` });
      } else {
        const coordinators = await queryRows<{ id: string }>(
          tx,
          `SELECT DISTINCT e.by_user_id AS id FROM distribution_events e JOIN users u ON u.id = e.by_user_id
            WHERE e.distribution_id = $1 AND u.role IN ('coordinator', 'admin')`,
          [id],
        );
        await notify(tx, coordinators.length ? coordinators.map((c) => c.id) : await coordinatorIds(tx), {
          kind: 'reply',
          title: `${auth.orgName ?? 'An organisation'} replied on ${d.reference}`,
          body: message.slice(0, 300),
          link: `/coordination/verification?entry=${id}`,
        });
      }
    });
    return this.get(auth, id);
  }

  // -------------------------------------------------------------------------
  // Coordinator decisions
  // -------------------------------------------------------------------------

  async verify(auth: AuthContext, id: string, input: z.infer<typeof VerifyDistributionInput>, meta: RequestMeta): Promise<TDistributionPrivate> {
    await this.db.tx(async (tx) => {
      const d = await this.lockAny(tx, id);
      if (!canTransition(d.status, 'verified')) throw conflict(`This entry is ${d.status} and cannot be verified.`);
      const ev = await queryOne<{ inside: boolean | null }>(
        tx,
        `SELECT bool_or(gps_inside_district) AS inside FROM uploads WHERE distribution_id = $1 AND kind = 'photo' AND gps_source = ANY($2::text[])`,
        [id, LEVEL2_SOURCES],
      );
      const thirdParty = input.level === 4 || input.thirdPartyConfirmed === true || (d.third_party_confirmed && input.thirdPartyConfirmed !== false && input.level == null);
      const computed = computeLevel({ photoGpsInsideDistrict: ev?.inside === true, hasSignedList: !!d.signed_list_upload_id, thirdPartyConfirmed: thirdParty });
      const level = coordinatorLevel(computed, input.level ?? null);
      if (level === 'needs_evidence') {
        const need = input.level === 3 ? 'a signed distribution list' : 'a photo with GPS inside the district';
        throw conflict(`Level ${input.level} needs ${need}, which this entry does not have. Choose a lower level or level 4 (third-party confirmed).`, [
          { field: 'level', message: `Needs ${need}.` },
        ]);
      }
      await tx.query(
        `UPDATE distributions SET status = 'verified', level = $2, third_party_confirmed = $3, verified_at = now(), verified_by = $4, version = version + 1 WHERE id = $1`,
        [id, level, level === 4, auth.userId],
      );
      await this.event(tx, id, auth, 'verified', input.note ?? null, d.status !== 'verified' ? [{ field: 'status', from: d.status, to: 'verified' }] : []);
      if (level !== d.level) await this.event(tx, id, auth, 'level_changed', null, [{ field: 'level', from: d.level, to: level }]);
      await notify(tx, [d.recorded_by, ...(await orgAdminIds(tx, d.org_id))], {
        kind: 'level_changed',
        title: `${d.reference} was verified at level ${level}`,
        body: input.note ?? (level === 4 ? 'Confirmed by a third party.' : 'Checked by coordination.'),
        link: `/workspace/ledger/${id}`,
        setting: 'level_changed',
      });
      await audit(tx, auth, meta, 'distribution.verify', 'distribution', id, { status: d.status, level: d.level }, { status: 'verified', level });
    });
    return this.get(auth, id);
  }

  async flag(auth: AuthContext, id: string, reason: string, meta: RequestMeta, action: 'flagged' | 'asked' = 'flagged'): Promise<TDistributionPrivate> {
    await this.db.tx(async (tx) => {
      const d = await this.lockAny(tx, id);
      if (!canTransition(d.status, 'flagged')) throw conflict(`This entry is ${d.status} and cannot be flagged.`);
      await tx.query(`UPDATE distributions SET status = 'flagged', flag_reason = $2, version = version + 1 WHERE id = $1`, [id, reason]);
      await this.event(tx, id, auth, action, reason, d.status !== 'flagged' ? [{ field: 'status', from: d.status, to: 'flagged' }] : []);
      await notify(tx, [d.recorded_by, ...(await orgAdminIds(tx, d.org_id))], {
        kind: action === 'asked' ? 'question' : 'flagged',
        title: action === 'asked' ? `Coordination has a question about ${d.reference}` : `${d.reference} is being checked`,
        body: reason,
        link: `/workspace/ledger/${id}`,
        setting: 'correction_requested',
      });
      await audit(tx, auth, meta, action === 'asked' ? 'distribution.ask' : 'distribution.flag', 'distribution', id, { status: d.status }, { status: 'flagged', reason });
    });
    return this.get(auth, id);
  }

  async reject(auth: AuthContext, id: string, reason: string, meta: RequestMeta): Promise<TDistributionPrivate> {
    await this.db.tx(async (tx) => {
      const d = await this.lockAny(tx, id);
      if (!canTransition(d.status, 'rejected')) throw conflict(`This entry is ${d.status} and cannot be rejected.`);
      await tx.query(`UPDATE distributions SET status = 'rejected', reject_reason = $2, version = version + 1 WHERE id = $1`, [id, reason]);
      await tx.query(`UPDATE distribution_corrections SET status = 'declined', reply = 'The entry was rejected.', decided_by = $2, decided_at = now() WHERE distribution_id = $1 AND status = 'proposed'`, [id, auth.userId]);
      await this.event(tx, id, auth, 'rejected', reason, [{ field: 'status', from: d.status, to: 'rejected' }]);
      await refreshPledges(tx, await this.linePledges(tx, id), actorOf(auth));
      await notify(tx, [d.recorded_by, ...(await orgAdminIds(tx, d.org_id))], {
        kind: 'rejected',
        title: `${d.reference} was rejected`,
        body: reason,
        link: `/workspace/ledger/${id}`,
        setting: 'level_changed',
      });
      await audit(tx, auth, meta, 'distribution.reject', 'distribution', id, { status: d.status }, { status: 'rejected', reason });
    });
    return this.get(auth, id);
  }

  // -------------------------------------------------------------------------
  // Verification queue
  // -------------------------------------------------------------------------

  async queue(q: { emergency?: string; status?: 'submitted' | 'flagged'; level?: number; limit: number; cursor?: string }) {
    const c = decodeCursor(q.cursor, 2);
    const statuses = q.status ? [q.status] : ['submitted', 'flagged'];
    const rows = await queryRows<{ id: string; recorded_at: Date; emergency_id: string }>(
      this.db.pool,
      `SELECT d.id, d.recorded_at, d.emergency_id FROM distributions d JOIN emergencies e ON e.id = d.emergency_id
        WHERE d.status = ANY($1::text[]) AND ($2::text IS NULL OR e.slug = $2) AND ($3::int IS NULL OR d.level = $3)
          AND ($4::timestamptz IS NULL OR (d.recorded_at, d.id) > ($4::timestamptz, $5::uuid))
        ORDER BY d.recorded_at, d.id LIMIT $6`,
      [statuses, q.emergency ?? null, q.level ?? null, c ? String(c[0]) : null, c ? String(c[1]) : null, q.limit + 1],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const ids = page.map((r) => r.id);
    const [items, photos, dupes, counts] = await Promise.all([
      privateDistributions(this.db.pool, ids),
      queryRows<{ distribution_id: string; n: number; inside: boolean | null; with_gps: number; source: 'exif' | 'device' | 'client' | null }>(
        this.db.pool,
        // The strongest position source among the photos: exif, then device, then client (decision 8: the queue shows it).
        `SELECT distribution_id, count(*)::int AS n, bool_or(gps_inside_district) AS inside, count(gps_lon)::int AS with_gps,
                (array_agg(gps_source ORDER BY CASE gps_source WHEN 'exif' THEN 0 WHEN 'device' THEN 1 WHEN 'client' THEN 2 END, (gps_inside_district IS TRUE) DESC)
                   FILTER (WHERE gps_source IS NOT NULL))[1] AS source
           FROM uploads WHERE distribution_id = ANY($1::uuid[]) AND kind = 'photo' GROUP BY distribution_id`,
        [ids],
      ),
      queryRows<{ id: string; other: string }>(
        this.db.pool,
        `SELECT DISTINCT ON (a.id) a.id, b.id AS other
           FROM distributions a
           JOIN distribution_lines la ON la.distribution_id = a.id
           JOIN distributions b ON b.org_id = a.org_id AND b.emergency_id = a.emergency_id AND b.district_pcode = a.district_pcode
                               AND b.place_id IS NOT DISTINCT FROM a.place_id AND b.delivered_on = a.delivered_on AND b.id <> a.id
                               AND b.status IN ('pending_approval', 'submitted', 'verified', 'flagged')
           JOIN distribution_lines lb ON lb.distribution_id = b.id AND lb.item_code = la.item_code
          WHERE a.id = ANY($1::uuid[]) AND abs(la.quantity - lb.quantity) <= 0.05 * GREATEST(la.quantity, lb.quantity)
          ORDER BY a.id, b.recorded_at`,
        [ids],
      ),
      queryOne<{ submitted: number; flagged: number; done_today: number }>(
        this.db.pool,
        `SELECT (SELECT count(*)::int FROM distributions d JOIN emergencies e ON e.id = d.emergency_id WHERE d.status = 'submitted' AND ($1::text IS NULL OR e.slug = $1)) AS submitted,
                (SELECT count(*)::int FROM distributions d JOIN emergencies e ON e.id = d.emergency_id WHERE d.status = 'flagged' AND ($1::text IS NULL OR e.slug = $1)) AS flagged,
                (SELECT count(DISTINCT ev.distribution_id)::int FROM distribution_events ev
                   JOIN distributions d ON d.id = ev.distribution_id JOIN emergencies e ON e.id = d.emergency_id
                   JOIN users u ON u.id = ev.by_user_id
                  WHERE ev.action IN ('verified', 'flagged', 'rejected', 'asked') AND u.role IN ('coordinator', 'admin')
                    AND ev.at >= $2 AND ($1::text IS NULL OR e.slug = $1)) AS done_today`,
        [q.emergency ?? null, kabulDayStart()],
      ),
    ]);
    const photoBy = new Map(photos.map((p) => [p.distribution_id, p]));
    const dupBy = new Map(dupes.map((x) => [x.id, x.other]));
    const gaps = new Map<string, Promise<EmergencyGap>>();
    const gapFor = (emergencyId: string): Promise<EmergencyGap> => {
      if (!gaps.has(emergencyId)) gaps.set(emergencyId, this.emergencies.findById(emergencyId).then((e) => this.gap.forEmergency(e!)));
      return gaps.get(emergencyId)!;
    };
    const emergencyOf = new Map(page.map((r) => [r.id, r.emergency_id]));
    const out: z.infer<typeof QueueEntry>[] = [];
    for (const d of items) {
      const g = await gapFor(emergencyOf.get(d.id)!);
      const cells = g.districts.find((x) => x.pcode === d.districtPcode)?.cells ?? [];
      const overNeed = d.lines.some((l) => {
        const cell = cells.find((x) => x.itemCode === l.itemCode);
        return !!cell && cell.need > 0 && cell.delivered > cell.need;
      });
      const p = photoBy.get(d.id);
      out.push({
        ...d,
        checks: {
          gpsInsideDistrict: p ? (p.inside === true ? true : p.with_gps > 0 ? false : null) : null,
          gpsSource: p?.source ?? null,
          overNeed,
          duplicateOf: dupBy.get(d.id) ?? null,
          photoCount: p?.n ?? 0,
          clockSkew: d.clockSkew,
        },
      });
    }
    const last = page[page.length - 1];
    return {
      items: out,
      nextCursor: hasMore && last ? encodeCursor([iso(last.recorded_at)!, last.id]) : null,
      counts: { submitted: counts?.submitted ?? 0, flagged: counts?.flagged ?? 0, doneToday: counts?.done_today ?? 0 },
    };
  }

  // -------------------------------------------------------------------------
  // Receipt (no beneficiary data)
  // -------------------------------------------------------------------------

  async receipt(auth: AuthContext, id: string): Promise<{ pdf: Buffer; reference: string }> {
    const d = await this.get(auth, id);
    const items = new Map((await queryRows<{ code: string; name: string; unit: string }>(this.db.pool, `SELECT code, name, unit FROM items`)).map((i) => [i.code, i]));
    const e = await queryOne<{ title: string }>(this.db.pool, `SELECT title FROM emergencies WHERE slug = $1`, [d.emergencySlug]);
    const lines = [
      { text: 'ReliefLedger - delivery receipt', bold: true, size: 16 },
      { text: '' },
      { text: `Reference: ${d.reference}`, bold: true },
      { text: `Organisation: ${d.org.name}${d.org.acronym ? ` (${d.org.acronym})` : ''}` },
      { text: `Emergency: ${e?.title ?? d.emergencySlug}` },
      { text: `District: ${d.districtName} (${d.districtPcode})` },
      { text: `Village: ${d.place ? `${d.place.name}${d.place.code ? ` (${d.place.code})` : ''}` : 'not given'}` },
      { text: `Delivered on: ${d.deliveredOn}` },
      { text: `Families reached: ${d.householdsReached}` },
      { text: '' },
      { text: 'Items', bold: true },
      ...d.lines.map((l) => ({ text: `  ${l.quantity} x ${items.get(l.itemCode)?.name ?? l.itemCode} (${l.itemCode})` })),
      { text: '' },
      { text: `Status: ${d.status}    Evidence level: ${d.level}` },
      { text: `Evidence: ${d.hasPhoto ? 'photo' : 'no photo'}, ${d.hasSignedList ? 'signed list' : 'no signed list'}` },
      { text: `Recorded: ${d.recordedAt} by ${d.recordedBy.name}` },
      { text: `Version: ${d.version}` },
      { text: '' },
      { text: 'This receipt holds no names or personal data of the people who received aid.' },
      { text: `Generated ${isoOrThrow(new Date())}` },
    ];
    return { pdf: textPdf(lines), reference: d.reference };
  }
}
