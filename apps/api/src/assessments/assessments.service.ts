import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { ApiError, conflict, FieldError, invalidField, notFound } from '../common/problem';
import { RequestMeta } from '../common/http';
import { audit } from '../common/audit';
import { requestHash } from '../common/ids';
import { decodeCursor, encodeCursor, timeIdCursor, tsKey } from '../common/pagination';
import { iso, isoOrThrow, isRealDate } from '../common/time';
import { appToday } from '../common/clock';
import { Assessment, AssessmentInput, AssessmentsQuery, PatchAssessmentInput, TFigures, TGridRow } from '../contract/schemas';
import { EmergenciesService } from '../emergencies/emergencies.service';
import { FiguresChange, GapService, PreviewSource, previewFrom, previewSources, seasonDay, toGridRow } from '../gap/gap.service';
import { coordinatorIds, notify, orgAdminIds } from '../notifications/notifications.service';
import { approvedItems, checkPlace, createFieldPlace, districtInEmergency, throwIfErrors } from '../ledger/ledger.repo';
import { orgRef, OrgCols, PLACE_COLUMNS, PlaceRow, toPlaceRef } from '../ledger/views';

type Input = z.infer<typeof AssessmentInput>;
type Row = z.infer<typeof Assessment>;

interface StoredVillage {
  placeId: string;
  name: string;
  families: number;
  homesDestroyed: number;
  homesDamaged: number;
}

interface AssessmentDbRow extends OrgCols {
  id: string;
  org_id: string;
  client_id: string;
  emergency_id: string;
  emergency_slug: string;
  tracked_items: string[] | null;
  district_pcode: string;
  district_name: string;
  place_id: string | null;
  assessed_on: string;
  families: number;
  people: number | null;
  homes_destroyed: number;
  homes_damaged: number;
  killed: number | null;
  injured: number | null;
  priority_needs: string[];
  note: string | null;
  gps_lon: number | null;
  gps_lat: number | null;
  gps_accuracy_m: number | null;
  status: Row['status'];
  created_at: Date;
  decided_at: Date | null;
  created_by: string | null;
  method: Row['method'];
  access: Row['access'];
  confidence: Row['confidence'];
  villages: StoredVillage[];
  reviewer_note: string | null;
  families_before: number | null;
  families_without_shelter: number | null;
  request_id: string | null;
  edited_by_name: string | null;
  edited_at: Date | null;
  edits: StoredEdit[];
}

interface StoredEdit {
  field: string;
  from: unknown;
  to: unknown;
  at: string;
  by: string;
}

/** Fields a coordinator may correct before accepting (W-26): API field → column. */
const EDITABLE: Record<string, string> = {
  families: 'families',
  people: 'people',
  homesDestroyed: 'homes_destroyed',
  homesDamaged: 'homes_damaged',
  killed: 'killed',
  injured: 'injured',
  familiesBefore: 'families_before',
  familiesWithoutShelter: 'families_without_shelter',
  priorityNeeds: 'priority_needs',
  access: 'access',
  method: 'method',
  confidence: 'confidence',
};

const MAX_ASSESSMENT_PHOTOS = 10;

const ROW_SQL = `
  SELECT a.*, e.slug AS emergency_slug, e.tracked_items, d.name AS district_name,
         o.id AS o_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status
    FROM assessments a
    JOIN emergencies e ON e.id = a.emergency_id
    JOIN districts d ON d.pcode = a.district_pcode
    JOIN organisations o ON o.id = a.org_id`;

const ZERO: TFigures = { killed: 0, injured: 0, families: 0, people: 0, homesDestroyed: 0, homesDamaged: 0 };

@Injectable()
export class AssessmentsService {
  constructor(
    private readonly db: DbService,
    private readonly emergencies: EmergenciesService,
    private readonly gap: GapService,
  ) {}

  // -------------------------------------------------------------------------
  // Views
  // -------------------------------------------------------------------------

  /** Current figures the assessment would replace: the place's (place assessment) or the district's. */
  private currentFigures(src: PreviewSource | undefined, a: AssessmentDbRow): TFigures {
    if (a.place_id) return src?.places.get(a.place_id) ?? ZERO;
    return src?.district ?? ZERO;
  }

  /** The figures change accepting this assessment makes. */
  private change(a: AssessmentDbRow, current: TFigures): FiguresChange {
    const figures: TFigures = {
      killed: a.killed ?? current.killed,
      injured: a.injured ?? current.injured,
      families: a.families,
      people: a.people ?? current.people,
      homesDestroyed: a.homes_destroyed,
      homesDamaged: a.homes_damaged,
    };
    const villages = (a.villages ?? []).map((v) => ({
      placeId: v.placeId,
      figures: { ...ZERO, families: v.families, homesDestroyed: v.homesDestroyed, homesDamaged: v.homesDamaged },
    }));
    return a.place_id ? { places: [{ placeId: a.place_id, figures }, ...villages] } : { district: figures, places: villages };
  }

  private async toRows(db: Queryable, rows: AssessmentDbRow[]): Promise<Row[]> {
    const placeIds = [...new Set(rows.flatMap((r) => [r.place_id, ...(r.villages ?? []).map((v) => v.placeId)]).filter((x): x is string => !!x))];
    const places = placeIds.length
      ? new Map((await queryRows<PlaceRow>(db, `SELECT ${PLACE_COLUMNS} FROM places WHERE id = ANY($1::uuid[])`, [placeIds])).map((p) => [p.id, toPlaceRef(p)]))
      : new Map();
    const photoRows = rows.length
      ? await queryRows<{ assessment_id: string; id: string; gps_inside_district: boolean | null; taken_at: Date | null }>(
          db,
          `SELECT assessment_id, id, gps_inside_district, taken_at FROM uploads
            WHERE assessment_id = ANY($1::uuid[]) AND kind = 'photo' ORDER BY created_at, id LIMIT ${MAX_ASSESSMENT_PHOTOS * 200}`,
          [rows.map((r) => r.id)],
        )
      : [];
    // Figures, items and place figures for the whole page in a few queries (DB-12).
    const sources = await previewSources(
      db,
      rows.map((a) => ({ e: { id: a.emergency_id, tracked_items: a.tracked_items }, districtPcode: a.district_pcode })),
    );
    const monthDay = seasonDay({ id: '', tracked_items: null }).slice(5);
    const out: Row[] = [];
    for (const a of rows) {
      const src = sources.get(`${a.emergency_id}|${a.district_pcode}`);
      const current = this.currentFigures(src, a);
      const preview = src ? previewFrom(src, this.change(a, current), monthDay) : [];
      out.push({
        id: a.id,
        clientId: a.client_id,
        emergencySlug: a.emergency_slug,
        districtPcode: a.district_pcode,
        districtName: a.district_name,
        place: a.place_id ? (places.get(a.place_id) ?? null) : null,
        org: orgRef(a),
        assessedOn: a.assessed_on,
        families: a.families,
        people: a.people,
        homesDestroyed: a.homes_destroyed,
        homesDamaged: a.homes_damaged,
        killed: a.killed,
        injured: a.injured,
        priorityNeeds: a.priority_needs,
        note: a.note,
        gps: a.gps_lon !== null && a.gps_lat !== null ? { lon: a.gps_lon, lat: a.gps_lat, accuracyM: Number(a.gps_accuracy_m ?? 0) } : null,
        status: a.status,
        submittedAt: isoOrThrow(a.created_at),
        decidedAt: iso(a.decided_at),
        current,
        method: a.method,
        access: a.access,
        confidence: a.confidence,
        familiesChange: a.families - current.families,
        reviewerNote: a.reviewer_note,
        villages: (a.villages ?? []).map((v) => ({
          place: places.get(v.placeId) ?? null,
          name: v.name,
          families: v.families,
          homesDestroyed: v.homesDestroyed,
          homesDamaged: v.homesDamaged,
        })),
        needPreview: preview,
        familiesBefore: a.families_before,
        familiesWithoutShelter: a.families_without_shelter,
        photos: photoRows
          .filter((p) => p.assessment_id === a.id)
          .map((p) => ({ id: p.id, gpsInsideDistrict: p.gps_inside_district, takenAt: iso(p.taken_at) })),
        requestId: a.request_id,
        editedBy: a.edited_by_name,
        editedAt: iso(a.edited_at),
        edits: Array.isArray(a.edits) ? a.edits : [],
      });
    }
    return out;
  }

  private async one(db: Queryable, id: string, lock = false): Promise<AssessmentDbRow | null> {
    if (lock) await db.query(`SELECT id FROM assessments WHERE id = $1 FOR UPDATE`, [id]);
    return queryOne<AssessmentDbRow>(db, `${ROW_SQL} WHERE a.id = $1`, [id]);
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  /** Coordinators see every assessment; organisation members see their own organisation's. */
  async list(auth: AuthContext, q: z.infer<typeof AssessmentsQuery>): Promise<{ items: Row[]; nextCursor: string | null }> {
    const c = timeIdCursor(decodeCursor(q.cursor, 2));
    const rows = await queryRows<AssessmentDbRow & { cursor_ts: string }>(
      this.db.pool,
      `SELECT * FROM (SELECT x.*, ${tsKey('x.created_at')} AS cursor_ts FROM (${ROW_SQL}
        WHERE ($1::uuid IS NULL OR a.org_id = $1::uuid)
          AND ($2::text IS NULL OR e.slug = $2)
          AND ($3::text IS NULL OR a.district_pcode = $3)
          AND ($4::text IS NULL OR a.status = $4)
          AND (e.status <> 'draft' OR $5::boolean)
          AND ($6::timestamptz IS NULL OR (a.created_at, a.id) < ($6::timestamptz, $7::uuid))
        ORDER BY a.created_at DESC, a.id DESC LIMIT $8) x) y ORDER BY y.created_at DESC, y.id DESC`,
      [isCoordinator(auth) ? null : auth.orgId, q.emergency ?? null, q.district ?? null, q.status ?? null, isCoordinator(auth), c?.[0] ?? null, c?.[1] ?? null, q.limit + 1],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return { items: await this.toRows(this.db.pool, page), nextCursor: hasMore && last ? encodeCursor([last.cursor_ts, last.id]) : null };
  }

  async get(auth: AuthContext, id: string): Promise<Row> {
    const a = await this.one(this.db.pool, id);
    if (!a || !(isCoordinator(auth) || a.org_id === auth.orgId)) throw notFound('This assessment');
    return (await this.toRows(this.db.pool, [a]))[0]!;
  }

  // -------------------------------------------------------------------------
  // Create (idempotent on clientId)
  // -------------------------------------------------------------------------

  async create(auth: AuthContext, input: Input): Promise<{ created: boolean; body: Row }> {
    const orgId = auth.orgId!;
    const hash = requestHash(input);
    const replay = await this.replay(auth, input.clientId, hash);
    if (replay) return { created: false, body: replay };

    const e = await this.emergencies.find(input.emergencySlug, auth);
    EmergenciesService.assertOpenForRecords(e);
    const errors: FieldError[] = [];
    const inEmergency = await districtInEmergency(this.db.pool, e.id, input.districtPcode);
    if (!inEmergency) errors.push({ field: 'districtPcode', message: 'This district is not part of the emergency.' });
    if (!isRealDate(input.assessedOn)) errors.push({ field: 'assessedOn', message: 'Use a real date (YYYY-MM-DD).' });
    else if (input.assessedOn > appToday()) errors.push({ field: 'assessedOn', message: 'The assessment date cannot be in the future.' });
    else if (input.assessedOn < e.started_on) errors.push({ field: 'assessedOn', message: `The assessment date cannot be before the emergency started (${e.started_on}).` });
    const needs = await approvedItems(this.db.pool, input.priorityNeeds);
    input.priorityNeeds.forEach((code, i) => {
      if (!needs.has(code)) errors.push({ field: `priorityNeeds[${i}]`, message: 'This item is not in the approved catalogue.' });
      else if (input.priorityNeeds.indexOf(code) !== i) errors.push({ field: `priorityNeeds[${i}]`, message: 'Listed twice.' });
    });
    if (inEmergency) {
      if (input.placeId) {
        const pe = await checkPlace(this.db.pool, input.placeId, input.districtPcode, orgId);
        if (pe) errors.push(pe);
      }
      for (const [i, v] of (input.villages ?? []).entries()) {
        if (!v.placeId) continue;
        const pe = await checkPlace(this.db.pool, v.placeId, input.districtPcode, orgId, `villages[${i}].placeId`);
        if (pe) errors.push(pe);
        if (v.placeId === input.placeId) errors.push({ field: `villages[${i}].placeId`, message: 'This is the assessed village itself.' });
      }
      const villageIds = (input.villages ?? []).map((v) => v.placeId).filter(Boolean);
      if (new Set(villageIds).size !== villageIds.length) errors.push({ field: 'villages', message: 'A village is listed twice.' });
    }
    errors.push(...(await this.checkPhotos(orgId, input.photoUploadIds ?? [])));
    if (input.requestId) {
      const req = await queryOne<{ org_id: string; emergency_id: string; district_pcode: string }>(
        this.db.pool,
        `SELECT org_id, emergency_id, district_pcode FROM assessment_requests WHERE id = $1`,
        [input.requestId],
      );
      if (!req || req.org_id !== orgId) errors.push({ field: 'requestId', message: 'This request was not found.' });
      else if (req.emergency_id !== e.id || req.district_pcode !== input.districtPcode) errors.push({ field: 'requestId', message: 'This request is for another emergency or district.' });
    }
    throwIfErrors(errors);

    let id: string | null = null;
    try {
      id = await this.db.tx(async (tx) => {
        await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`assessment:${orgId}:${input.clientId}`]);
        if (await queryOne(tx, `SELECT 1 FROM assessments WHERE org_id = $1 AND client_id = $2`, [orgId, input.clientId])) return null;
        // The emergency cannot close, nor lose this district, while the record is written (DB-6).
        await this.emergencies.lockForRecords(tx, e.id);
        if (!(await districtInEmergency(tx, e.id, input.districtPcode))) throw invalidField('districtPcode', 'This district is not part of the emergency.');
        const key = `${orgId}:assessment:${input.clientId}`;
        const placeId = input.placeId ?? (input.newPlace ? await createFieldPlace(tx, auth, input.districtPcode, input.newPlace, key) : null);
        const villages: StoredVillage[] = [];
        for (const [i, v] of (input.villages ?? []).entries()) {
          const vid = v.placeId ?? (await createFieldPlace(tx, auth, input.districtPcode, v.newPlace!, `${key}:v${i}`));
          const name = v.newPlace?.name.trim() ?? (await queryOne<{ name: string }>(tx, `SELECT name FROM places WHERE id = $1`, [vid]))?.name ?? '';
          villages.push({ placeId: vid, name, families: v.families, homesDestroyed: v.homesDestroyed, homesDamaged: v.homesDamaged });
        }
        const r = await queryOne<{ id: string }>(
          tx,
          `INSERT INTO assessments (org_id, client_id, request_hash, emergency_id, district_pcode, place_id, assessed_on, families, people, homes_destroyed,
                                    homes_damaged, killed, injured, priority_needs, note, gps_lon, gps_lat, gps_accuracy_m, created_by, created_by_name,
                                    access, method, confidence, villages, families_before, families_without_shelter)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24::jsonb, $25, $26)
           RETURNING id`,
          [
            orgId, input.clientId, hash, e.id, input.districtPcode, placeId, input.assessedOn, input.families, input.people ?? null, input.homesDestroyed,
            input.homesDamaged, input.killed ?? null, input.injured ?? null, input.priorityNeeds, input.note ?? null,
            input.gps?.lon ?? null, input.gps?.lat ?? null, input.gps?.accuracyM ?? null, auth.userId, auth.name,
            input.access ?? null, input.method ?? null, input.confidence ?? null, JSON.stringify(villages),
            input.familiesBefore ?? null, input.familiesWithoutShelter ?? null,
          ],
        );
        const photoIds = input.photoUploadIds ?? [];
        if (photoIds.length) {
          // Attach only free photos of this organisation; a race with another record loses here.
          const attached = await tx.query(
            `UPDATE uploads SET assessment_id = $1
              WHERE id = ANY($2::uuid[]) AND org_id = $3 AND kind = 'photo' AND distribution_id IS NULL AND assessment_id IS NULL`,
            [r!.id, photoIds, orgId],
          );
          if (attached.rowCount !== photoIds.length) throw conflict('A photo is already attached to another record.', [{ field: 'photoUploadIds', message: 'Already attached.' }]);
        }
        await this.fulfilRequest(tx, orgId, e.id, input.districtPcode, placeId, input.requestId ?? null, r!.id);
        await notify(tx, await coordinatorIds(tx), {
          kind: 'assessment_submitted',
          title: `New assessment from ${auth.orgName ?? 'an organisation'}`,
          body: `${input.families} families, ${input.homesDestroyed} homes destroyed (${input.assessedOn}).`,
          link: `/coordination/assessments?a=${r!.id}`,
        });
        return r!.id;
      });
    } catch (err) {
      if ((err as { code?: string }).code !== '23505') throw err;
    }
    if (id === null) {
      const again = await this.replay(auth, input.clientId, hash);
      if (again) return { created: false, body: again };
      throw conflict('This clientId was already used for another assessment.', [{ field: 'clientId', message: 'Already used.' }]);
    }
    return { created: true, body: await this.get(auth, id) };
  }

  private async checkPhotos(orgId: string, ids: string[]): Promise<FieldError[]> {
    if (!ids.length) return [];
    const errors: FieldError[] = [];
    if (new Set(ids).size !== ids.length) errors.push({ field: 'photoUploadIds', message: 'The same photo is listed twice.' });
    const rows = await queryRows<{ id: string; org_id: string; kind: string; distribution_id: string | null; assessment_id: string | null }>(
      this.db.pool,
      `SELECT id, org_id, kind, distribution_id, assessment_id FROM uploads WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    ids.forEach((id, i) => {
      const u = rows.find((r) => r.id === id);
      const field = `photoUploadIds[${i}]`;
      if (!u || u.org_id !== orgId) errors.push({ field, message: 'This upload was not found.' });
      else if (u.kind !== 'photo') errors.push({ field, message: 'Only photos can be attached to an assessment.' });
      else if (u.distribution_id || u.assessment_id) errors.push({ field, message: 'This photo is already attached to another record.' });
    });
    return errors;
  }

  /**
   * An assessment answers an open request of its organisation (I-14): the one
   * named in requestId, otherwise the open request for the same village (or the
   * same district when neither names a village).
   */
  private async fulfilRequest(
    tx: Queryable,
    orgId: string,
    emergencyId: string,
    districtPcode: string,
    placeId: string | null,
    requestId: string | null,
    assessmentId: string,
  ): Promise<void> {
    const req = requestId
      ? await queryOne<{ id: string }>(tx, `SELECT id FROM assessment_requests WHERE id = $1 AND org_id = $2 AND status = 'open' FOR UPDATE`, [requestId, orgId])
      : await queryOne<{ id: string }>(
          tx,
          `SELECT id FROM assessment_requests
            WHERE org_id = $1 AND emergency_id = $2 AND district_pcode = $3 AND status = 'open' AND place_id IS NOT DISTINCT FROM $4::uuid
            ORDER BY created_at, id LIMIT 1 FOR UPDATE`,
          [orgId, emergencyId, districtPcode, placeId],
        );
    if (!req) return;
    await tx.query(`UPDATE assessment_requests SET status = 'done', assessment_id = $2, done_at = now() WHERE id = $1`, [req.id, assessmentId]);
    await tx.query(`UPDATE assessments SET request_id = $2 WHERE id = $1`, [assessmentId, req.id]);
  }

  private async replay(auth: AuthContext, clientId: string, hash: string): Promise<Row | null> {
    const r = await queryOne<{ id: string; request_hash: string }>(this.db.pool, `SELECT id, request_hash FROM assessments WHERE org_id = $1 AND client_id = $2`, [auth.orgId, clientId]);
    if (!r) return null;
    if (r.request_hash !== hash) throw conflict('This clientId was already used for another assessment. Make a new clientId.', [{ field: 'clientId', message: 'Already used.' }]);
    return this.get(auth, r.id);
  }

  // -------------------------------------------------------------------------
  // Coordinator decisions
  // -------------------------------------------------------------------------

  async accept(auth: AuthContext, id: string, note: string | null | undefined, meta: RequestMeta): Promise<{ assessment: Row; row: TGridRow }> {
    const emergencyId = await this.db.tx(async (tx) => {
      const a = await this.one(tx, id, true);
      if (!a) throw notFound('This assessment');
      if (a.status === 'accepted') throw conflict('This assessment was already accepted.');
      await this.emergencies.lockForRecords(tx, a.emergency_id);
      const src = (await previewSources(tx, [{ e: { id: a.emergency_id, tracked_items: a.tracked_items }, districtPcode: a.district_pcode }])).get(
        `${a.emergency_id}|${a.district_pcode}`,
      );
      const current = this.currentFigures(src, a);
      const change = this.change(a, current);
      const source = `Assessment by ${a.o_acronym ?? a.o_name}, ${a.assessed_on}`;
      if (change.district) {
        const f = change.district as TFigures;
        await tx.query(
          `UPDATE emergency_districts SET killed = $3, injured = $4, families = $5, people = $6, homes_destroyed = $7, homes_damaged = $8, source = $9
            WHERE emergency_id = $1 AND district_pcode = $2`,
          [a.emergency_id, a.district_pcode, f.killed, f.injured, f.families, f.people, f.homesDestroyed, f.homesDamaged, source],
        );
      }
      for (const p of change.places ?? []) {
        await tx.query(
          `INSERT INTO place_figures (emergency_id, place_id, killed, injured, families, people, homes_destroyed, homes_damaged, source, assessment_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (emergency_id, place_id) DO UPDATE
             SET killed = EXCLUDED.killed, injured = EXCLUDED.injured, families = EXCLUDED.families, people = EXCLUDED.people,
                 homes_destroyed = EXCLUDED.homes_destroyed, homes_damaged = EXCLUDED.homes_damaged, source = EXCLUDED.source,
                 assessment_id = EXCLUDED.assessment_id`,
          [a.emergency_id, p.placeId, p.figures.killed, p.figures.injured, p.figures.families, p.figures.people, p.figures.homesDestroyed, p.figures.homesDamaged, source, a.id],
        );
      }
      await tx.query(`UPDATE assessments SET status = 'accepted', decided_by = $2, decided_at = now(), reviewer_note = COALESCE($3, reviewer_note) WHERE id = $1`, [
        id,
        auth.userId,
        note ?? null,
      ]);
      await notify(tx, [a.created_by, ...(await orgAdminIds(tx, a.org_id))], {
        kind: 'assessment_accepted',
        title: `Your assessment of ${a.district_name} was accepted`,
        body: note ? `The figures now count in the gap (${a.families} families). Note from coordination: ${note}` : `The figures now count in the gap (${a.families} families).`,
        link: `/emergencies/${a.emergency_slug}/districts/${a.district_pcode}`,
      });
      await audit(tx, auth, meta, 'assessment.accept', 'assessment', id, { figures: current }, { change, note: note ?? null });
      return a.emergency_id;
    });
    const assessment = await this.get(auth, id);
    const e = (await this.emergencies.findById(emergencyId))!;
    const gap = await this.gap.forEmergency(e);
    const d = gap.districts.find((x) => x.pcode === assessment.districtPcode);
    if (!d) throw new ApiError('internal');
    return { assessment, row: toGridRow(d) };
  }

  /**
   * Coordinator corrections before accepting (W-26). Every changed field is kept
   * in `edits` with the old and new value; the organisation is told what changed.
   */
  async patch(auth: AuthContext, id: string, input: z.infer<typeof PatchAssessmentInput>, meta: RequestMeta): Promise<Row> {
    if (input.priorityNeeds) {
      const needs = await approvedItems(this.db.pool, input.priorityNeeds);
      const errors: FieldError[] = [];
      input.priorityNeeds.forEach((code, i) => {
        if (!needs.has(code)) errors.push({ field: `priorityNeeds[${i}]`, message: 'This item is not in the approved catalogue.' });
        else if (input.priorityNeeds!.indexOf(code) !== i) errors.push({ field: `priorityNeeds[${i}]`, message: 'Listed twice.' });
      });
      throwIfErrors(errors);
    }
    await this.db.tx(async (tx) => {
      const a = await this.one(tx, id, true);
      if (!a) throw notFound('This assessment');
      if (a.status === 'accepted') throw conflict('This assessment was already accepted, so its figures are in the gap. Ask the organisation for a new assessment instead.');
      const e = (await this.emergencies.findById(a.emergency_id, tx))!;
      EmergenciesService.assertOpenForRecords(e);
      // A-5: families without shelter tonight are some of the affected families.
      const withoutShelter = input.familiesWithoutShelter !== undefined ? input.familiesWithoutShelter : a.families_without_shelter;
      if (withoutShelter != null && withoutShelter > (input.families ?? a.families)) {
        throw invalidField('familiesWithoutShelter', 'Families without shelter cannot be more than the affected families.');
      }
      const at = new Date().toISOString();
      const edits: StoredEdit[] = [];
      const sets: string[] = [];
      const values: unknown[] = [id];
      const stored = a as unknown as Record<string, unknown>;
      const given = input as Record<string, unknown>;
      for (const [field, column] of Object.entries(EDITABLE)) {
        if (!(field in given)) continue;
        const to = given[field] ?? null;
        const from = stored[column] ?? null;
        if (JSON.stringify(from) === JSON.stringify(to)) continue;
        values.push(to);
        sets.push(`${column} = $${values.length}`);
        edits.push({ field, from, to, at, by: auth.name });
      }
      if (input.villages) {
        const current = a.villages ?? [];
        const errors: FieldError[] = [];
        input.villages.forEach((v, i) => {
          if (!current.some((c) => c.placeId === v.placeId)) errors.push({ field: `villages[${i}].placeId`, message: 'This village is not listed in the assessment.' });
          else if (input.villages!.findIndex((x) => x.placeId === v.placeId) !== i) errors.push({ field: `villages[${i}].placeId`, message: 'Listed twice.' });
        });
        throwIfErrors(errors);
        const next = current.map((c) => {
          const u = input.villages!.find((x) => x.placeId === c.placeId);
          if (!u || (u.families === c.families && u.homesDestroyed === c.homesDestroyed && u.homesDamaged === c.homesDamaged)) return c;
          const changed = { ...c, families: u.families, homesDestroyed: u.homesDestroyed, homesDamaged: u.homesDamaged };
          edits.push({ field: 'villages', from: c, to: changed, at, by: auth.name });
          return changed;
        });
        if (next.some((v, i) => v !== current[i])) {
          values.push(JSON.stringify(next));
          sets.push(`villages = $${values.length}::jsonb`);
        }
      }
      if (!edits.length) return;
      values.push(JSON.stringify(edits), auth.userId, auth.name);
      await tx.query(
        `UPDATE assessments SET ${sets.join(', ')}, edits = edits || $${values.length - 2}::jsonb,
                edited_by = $${values.length - 1}, edited_by_name = $${values.length}, edited_at = now()
          WHERE id = $1`,
        values,
      );
      const summary = edits
        .map((x) => (x.field === 'villages' ? `${(x.to as StoredVillage).name}: figures changed` : `${x.field}: ${String(x.from ?? 'none')} to ${String(x.to ?? 'none')}`))
        .join('; ');
      await notify(tx, [a.created_by, ...(await orgAdminIds(tx, a.org_id))], {
        kind: 'assessment_edited',
        title: `Coordination corrected your assessment of ${a.district_name}`,
        body: summary,
        link: '/workspace',
      });
      await audit(
        tx,
        auth,
        meta,
        'assessment.edit',
        'assessment',
        id,
        { edits: edits.map((x) => ({ field: x.field, value: x.from })) },
        { edits: edits.map((x) => ({ field: x.field, value: x.to })) },
      );
    });
    return this.get(auth, id);
  }

  async sendBack(auth: AuthContext, id: string, questions: string, meta: RequestMeta): Promise<Row> {
    await this.db.tx(async (tx) => {
      const a = await this.one(tx, id, true);
      if (!a) throw notFound('This assessment');
      if (a.status !== 'in_review') throw conflict(`This assessment is ${a.status === 'accepted' ? 'already accepted' : 'already sent back'}.`);
      await tx.query(`UPDATE assessments SET status = 'sent_back', reviewer_note = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [id, questions, auth.userId]);
      await notify(tx, [a.created_by, ...(await orgAdminIds(tx, a.org_id))], {
        kind: 'assessment_sent_back',
        title: `Coordination has questions about your assessment of ${a.district_name}`,
        body: questions,
        link: '/workspace',
      });
      await audit(tx, auth, meta, 'assessment.send_back', 'assessment', id, { status: a.status }, { status: 'sent_back', questions });
    });
    return this.get(auth, id);
  }
}
