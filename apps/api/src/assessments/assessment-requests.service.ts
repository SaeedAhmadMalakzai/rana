import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { conflict, FieldError, notFound } from '../common/problem';
import { RequestMeta } from '../common/http';
import { audit } from '../common/audit';
import { decodeCursor, encodeCursor, timeIdCursor, tsKey } from '../common/pagination';
import { iso, isoOrThrow, isRealDate, kabulToday } from '../common/time';
import { appToday } from '../common/clock';
import { AssessmentRequest, AssessmentRequestInput, AssessmentRequestsQuery, TOrgRef } from '../contract/schemas';
import { EmergenciesService } from '../emergencies/emergencies.service';
import { notify, orgMemberIds } from '../notifications/notifications.service';
import { checkPlace, districtInEmergency, throwIfErrors } from '../ledger/ledger.repo';
import { orgRef, OrgCols, placeRef, PlaceCols } from '../ledger/views';

type Row = z.infer<typeof AssessmentRequest>;
type Input = z.infer<typeof AssessmentRequestInput>;

/** Open requests shown on the workspace home and in the offline copy. */
const MAX_OPEN_LISTED = 50;

interface RequestDbRow extends OrgCols, PlaceCols {
  id: string;
  org_id: string;
  emergency_slug: string;
  district_pcode: string;
  district_name: string;
  note: string | null;
  due_on: string | null;
  status: Row['status'];
  requested_by_name: string;
  r_id: string | null;
  r_slug: string | null;
  r_name: string | null;
  r_acronym: string | null;
  r_type: TOrgRef['type'] | null;
  r_status: TOrgRef['status'] | null;
  created_at: Date;
  assessment_id: string | null;
  done_at: Date | null;
}

const REQUEST_SQL = `
  SELECT q.id, q.org_id, e.slug AS emergency_slug, q.district_pcode, d.name AS district_name, q.note, to_char(q.due_on, 'YYYY-MM-DD') AS due_on,
         q.status, q.requested_by_name, q.created_at, q.assessment_id, q.done_at,
         o.id AS o_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status,
         r.id AS r_id, r.slug AS r_slug, r.name AS r_name, r.acronym AS r_acronym, r.type AS r_type, r.status AS r_status,
         p.id AS p_id, p.name AS p_name, p.district_pcode AS p_district, p.lon AS p_lon, p.lat AS p_lat, p.source AS p_source,
         p.confirmed AS p_confirmed, p.code AS p_code
    FROM assessment_requests q
    JOIN emergencies e ON e.id = q.emergency_id
    JOIN districts d ON d.pcode = q.district_pcode
    JOIN organisations o ON o.id = q.org_id
    LEFT JOIN organisations r ON r.id = q.requested_by_org_id
    LEFT JOIN places p ON p.id = q.place_id`;

function toRequest(r: RequestDbRow): Row {
  return {
    id: r.id,
    emergencySlug: r.emergency_slug,
    districtPcode: r.district_pcode,
    districtName: r.district_name,
    place: placeRef(r),
    org: orgRef(r),
    note: r.note,
    dueOn: r.due_on,
    status: r.status,
    requestedBy: {
      name: r.requested_by_name,
      org: r.r_id ? { id: r.r_id, slug: r.r_slug ?? '', name: r.r_name ?? '', acronym: r.r_acronym, type: r.r_type ?? 'coordination', status: r.r_status ?? 'verified' } : null,
    },
    requestedAt: isoOrThrow(r.created_at),
    assessmentId: r.assessment_id,
    doneAt: iso(r.done_at),
  };
}

/**
 * Open requests for an organisation, oldest first (I-14): the workspace home
 * lists all of them, the offline copy those of one emergency.
 */
export async function openRequestsFor(db: Queryable, orgId: string, emergencyId: string | null): Promise<Row[]> {
  const rows = await queryRows<RequestDbRow>(
    db,
    `${REQUEST_SQL}
      WHERE q.org_id = $1 AND q.status = 'open' AND e.status <> 'draft' AND ($2::uuid IS NULL OR q.emergency_id = $2::uuid)
      ORDER BY q.created_at, q.id LIMIT ${MAX_OPEN_LISTED}`,
    [orgId, emergencyId],
  );
  return rows.map(toRequest);
}

@Injectable()
export class AssessmentRequestsService {
  constructor(
    private readonly db: DbService,
    private readonly emergencies: EmergenciesService,
  ) {}

  private async one(db: Queryable, id: string): Promise<Row | null> {
    const r = await queryOne<RequestDbRow>(db, `${REQUEST_SQL} WHERE q.id = $1`, [id]);
    return r ? toRequest(r) : null;
  }

  /** Coordinators see every request; organisation members see their own organisation's. */
  async list(auth: AuthContext, q: z.infer<typeof AssessmentRequestsQuery>): Promise<{ items: Row[]; nextCursor: string | null }> {
    const c = timeIdCursor(decodeCursor(q.cursor, 2));
    const rows = await queryRows<RequestDbRow & { cursor_ts: string }>(
      this.db.pool,
      `SELECT x.*, ${tsKey('x.created_at')} AS cursor_ts FROM (${REQUEST_SQL}
        WHERE ($1::uuid IS NULL OR q.org_id = $1::uuid)
          AND ($2::text IS NULL OR e.slug = $2)
          AND ($3::text = 'all' OR q.status = $3)
          AND (e.status <> 'draft' OR $4::boolean)
          AND ($5::timestamptz IS NULL OR (q.created_at, q.id) < ($5::timestamptz, $6::uuid))
        ORDER BY q.created_at DESC, q.id DESC LIMIT $7) x ORDER BY x.created_at DESC, x.id DESC`,
      [isCoordinator(auth) ? null : auth.orgId, q.emergency ?? null, q.status, isCoordinator(auth), c?.[0] ?? null, c?.[1] ?? null, q.limit + 1],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return { items: page.map(toRequest), nextCursor: hasMore && last ? encodeCursor([last.cursor_ts, last.id]) : null };
  }

  async get(auth: AuthContext, id: string): Promise<Row> {
    const r = await this.one(this.db.pool, id);
    if (!r || !(isCoordinator(auth) || r.org.id === auth.orgId)) throw notFound('This request');
    return r;
  }

  /**
   * A coordinator asks an organisation for a rapid assessment of a district or
   * village (I-14). One open request per organisation and area: asking again
   * returns the open one (200) instead of a second request.
   */
  async create(auth: AuthContext, input: Input, meta: RequestMeta): Promise<{ created: boolean; body: Row }> {
    const e = await this.emergencies.find(input.emergencySlug, auth);
    if (e.status === 'draft') throw conflict('This emergency is not published yet; organisations cannot see it.', [{ field: 'emergencySlug', message: 'Not published yet.' }]);
    if (e.status === 'closed') {
      throw conflict('This emergency is closed.', [{ field: 'emergencySlug', message: 'Closed.', closedAt: iso(e.closed_at), closedOn: e.closed_at ? kabulToday(e.closed_at) : null }]);
    }
    const errors: FieldError[] = [];
    const inEmergency = await districtInEmergency(this.db.pool, e.id, input.districtPcode);
    if (!inEmergency) errors.push({ field: 'districtPcode', message: 'This district is not part of the emergency.' });
    const org = await queryOne<{ id: string; type: string; status: string }>(this.db.pool, `SELECT id, type, status FROM organisations WHERE id = $1 AND merged_into_id IS NULL`, [input.orgId]);
    if (!org) errors.push({ field: 'orgId', message: 'This organisation was not found.' });
    else if (org.type === 'coordination') errors.push({ field: 'orgId', message: 'Ask an organisation that works in the field.' });
    else if (org.status !== 'verified') errors.push({ field: 'orgId', message: 'This organisation is not verified, so it cannot send assessments.' });
    if (inEmergency && org && input.placeId) {
      // The village must be one the organisation can see (checkPlace answers 409 for a merged village).
      const pe = await checkPlace(this.db.pool, input.placeId, input.districtPcode, org.id);
      if (pe) errors.push(pe);
    }
    if (input.dueOn) {
      if (!isRealDate(input.dueOn)) errors.push({ field: 'dueOn', message: 'Use a real date (YYYY-MM-DD).' });
      else if (input.dueOn < appToday()) errors.push({ field: 'dueOn', message: 'The date cannot be in the past.' });
    }
    throwIfErrors(errors);

    const placeId = input.placeId ?? null;
    const note = input.note?.trim() || null;
    const outcome = await this.db.tx(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`assessment-request:${e.id}:${input.orgId}:${input.districtPcode}:${placeId ?? '-'}`]);
      const open = await queryOne<{ id: string }>(
        tx,
        `SELECT id FROM assessment_requests
          WHERE emergency_id = $1 AND org_id = $2 AND district_pcode = $3 AND place_id IS NOT DISTINCT FROM $4::uuid AND status = 'open'`,
        [e.id, input.orgId, input.districtPcode, placeId],
      );
      if (open) return { created: false, id: open.id };
      const r = await queryOne<{ id: string }>(
        tx,
        `INSERT INTO assessment_requests (emergency_id, district_pcode, place_id, org_id, note, due_on, requested_by, requested_by_name, requested_by_org_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [e.id, input.districtPcode, placeId, input.orgId, note, input.dueOn ?? null, auth.userId, auth.name, auth.orgId],
      );
      const where = placeId ? ((await queryOne<{ name: string }>(tx, `SELECT name FROM places WHERE id = $1`, [placeId]))?.name ?? 'a village') : null;
      const district = (await queryOne<{ name: string }>(tx, `SELECT name FROM districts WHERE pcode = $1`, [input.districtPcode]))?.name ?? input.districtPcode;
      await notify(tx, await orgMemberIds(tx, input.orgId), {
        kind: 'assessment_requested',
        title: `${auth.orgName ?? 'Coordination'} asks for a rapid assessment of ${where ? `${where}, ${district}` : district}`,
        body: [note, input.dueOn ? `Please send it by ${input.dueOn}.` : null, `Asked by ${auth.name}.`].filter(Boolean).join(' '),
        link: '/workspace',
      });
      await audit(tx, auth, meta, 'assessment_request.create', 'assessment_request', r!.id, null, {
        emergencyId: e.id,
        districtPcode: input.districtPcode,
        placeId,
        orgId: input.orgId,
        dueOn: input.dueOn ?? null,
      });
      return { created: true, id: r!.id };
    });
    return { created: outcome.created, body: (await this.one(this.db.pool, outcome.id))! };
  }

  /** The coordinator withdraws an open request; the organisation is told. Cancelling twice is harmless. */
  async cancel(auth: AuthContext, id: string, meta: RequestMeta): Promise<Row> {
    await this.db.tx(async (tx) => {
      const r = await queryOne<{ id: string; status: Row['status']; org_id: string; district_pcode: string }>(
        tx,
        `SELECT id, status, org_id, district_pcode FROM assessment_requests WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!r) throw notFound('This request');
      if (r.status === 'cancelled') return;
      if (r.status === 'done') throw conflict('This request was already answered with an assessment.');
      await tx.query(`UPDATE assessment_requests SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);
      const district = (await queryOne<{ name: string }>(tx, `SELECT name FROM districts WHERE pcode = $1`, [r.district_pcode]))?.name ?? r.district_pcode;
      await notify(tx, await orgMemberIds(tx, r.org_id), {
        kind: 'assessment_request_cancelled',
        title: `The assessment request for ${district} was withdrawn`,
        body: `${auth.name} no longer needs this assessment.`,
        link: '/workspace',
      });
      await audit(tx, auth, meta, 'assessment_request.cancel', 'assessment_request', id, { status: r.status }, { status: 'cancelled' });
    });
    return (await this.one(this.db.pool, id))!;
  }
}
