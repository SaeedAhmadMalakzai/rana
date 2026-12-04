import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import type { Response } from 'supertest';
import { BULK_COLUMNS } from '../src/ledger/bulk.service';
import { readXlsx } from '../src/ledger/sheet';
import { bearer, createApp, expectProblem, FLOODS, http, KUNAR, lastCode, lastLink, Session, signIn, testPool, TINY_PNG, tokenFromLink, USERS, uuid } from './helpers';

/**
 * Contract issues W-18…W-29, I-1…I-14 and A-1…A-10 (docs/CONTRACT_ISSUES.md), decided in
 * docs/API_CONTRACT.md "Changes during build" on 2026-11-19. Writes go to the
 * floods emergency (Behsud AF0602, Pachiragam AF0611, Lalpura AF0618) and to
 * the closed Herat emergency, so the Kunar grid stays as seeded.
 */
describe('contract issues (W-18…W-29, I-1…I-14, A-1…A-10)', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let farida: Session; // HKRC org_admin
  let hamid: Session; // HKRC member
  let laila: Session; // Northlight member (another organisation)
  let nasrin: Session; // coordinator
  let omid: Session; // coordinator

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    [farida, hamid, laila, nasrin, omid] = await Promise.all([
      signIn(app, USERS.farida),
      signIn(app, USERS.hamid),
      signIn(app, USERS.laila),
      signIn(app, USERS.nasrin),
      signIn(app, USERS.omid),
    ]);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const placesIn = async (pcode: string, n: number): Promise<{ id: string; name: string }[]> =>
    (
      await db.query<{ id: string; name: string }>(
        `SELECT id, name FROM places WHERE district_pcode = $1 AND confirmed AND merged_into_id IS NULL AND removed_at IS NULL ORDER BY name, id LIMIT $2`,
        [pcode, n],
      )
    ).rows;

  const notificationsOf = async (email: string, kind: string): Promise<number> =>
    (
      await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.kind = $2 AND n.at > now() - interval '10 minutes'`,
        [email, kind],
      )
    ).rows[0]!.n;

  const uploadPhoto = async (s: Session): Promise<string> => {
    const up = await http(app).post('/v1/uploads').set(bearer(s)).field('kind', 'photo').field('clientId', uuid()).attach('file', TINY_PNG, { filename: 'photo.png', contentType: 'image/png' });
    expect(up.status).toBe(201);
    return up.body.id as string;
  };


  // ---------------------------------------------------------------------------
  // I-14 assessment requests
  // ---------------------------------------------------------------------------

  describe('assessment requests (I-14)', () => {
    const DISTRICT = 'AF0602';
    let places: { id: string; name: string }[];
    const ask = (s: Session, over: Record<string, unknown> = {}) =>
      http(app)
        .post('/v1/assessment-requests')
        .set(bearer(s))
        .send({ emergencySlug: FLOODS, districtPcode: DISTRICT, orgId: farida.org!.id, note: 'Please check the houses by the river.', ...over });

    beforeAll(async () => {
      places = await placesIn(DISTRICT, 8);
      expect(places.length).toBe(8);
    });

    it('shows the seeded request for Wadir on the HKRC home and in its offline copy', async () => {
      const summary = await http(app).get('/v1/workspace/summary').set(bearer(hamid));
      expect(summary.status).toBe(200);
      const wadir = (summary.body.assessmentRequests as { place: { name: string } | null }[]).find((r) => r.place?.name === 'Wadir');
      expect(wadir).toMatchObject({
        emergencySlug: KUNAR,
        districtPcode: 'AF1514',
        districtName: 'Noorgal',
        status: 'open',
        org: { acronym: 'HKRC' },
        requestedBy: { name: 'Nasrin Ahmadzai', org: { acronym: 'SC-East', type: 'coordination' } },
        assessmentId: null,
      });
      const boot = await http(app).get(`/v1/sync/bootstrap?emergency=${KUNAR}`).set(bearer(hamid));
      expect(boot.body.assessmentRequests.map((r: { place: { name: string } | null }) => r.place?.name)).toContain('Wadir');
      // Another organisation and coordinators do not get HKRC's request.
      const other = await http(app).get('/v1/workspace/summary').set(bearer(laila));
      expect(other.body.assessmentRequests.every((r: { org: { id: string } }) => r.org.id === laila.org!.id)).toBe(true);
      const coordinatorBoot = await http(app).get(`/v1/sync/bootstrap?emergency=${KUNAR}`).set(bearer(nasrin));
      expect(coordinatorBoot.body.assessmentRequests).toEqual([]);
    });

    it('keeps one open request per organisation and area, even when asked twice at once', async () => {
      const body = { placeId: places[0]!.id, dueOn: '2099-12-31' };
      const results = await Promise.all([0, 1].map(() => ask(nasrin, body)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect(results[0]!.body).toMatchObject({ status: 'open', dueOn: '2099-12-31', place: { id: places[0]!.id }, requestedBy: { name: 'Nasrin Ahmadzai' } });
      const again = await ask(omid, body);
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(results[0]!.body.id);
      const { rows } = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM assessment_requests WHERE org_id = $1 AND district_pcode = $2 AND place_id = $3 AND status = 'open'`,
        [farida.org!.id, DISTRICT, places[0]!.id],
      );
      expect(rows[0]!.n).toBe(1);
      expect(await notificationsOf(USERS.hamid, 'assessment_requested')).toBeGreaterThan(0);
    });

    it('refuses districts outside the emergency, organisations that cannot record, past dates and unknown fields', async () => {
      expectProblem(await ask(nasrin, { districtPcode: 'AF0101' }), 400, 'validation');
      expectProblem(await ask(nasrin, { orgId: nasrin.org!.id }), 400, 'validation');
      const pending = (await db.query<{ id: string }>(`SELECT id FROM organisations WHERE status = 'pending' AND type <> 'coordination' LIMIT 1`)).rows[0]!.id;
      expectProblem(await ask(nasrin, { orgId: pending }), 400, 'validation');
      expectProblem(await ask(nasrin, { orgId: uuid() }), 400, 'validation');
      expectProblem(await ask(nasrin, { dueOn: '2020-01-01' }), 400, 'validation');
      expectProblem(await ask(nasrin, { status: 'done' }), 400, 'validation');
      expectProblem(await ask(nasrin, { placeId: (await placesIn('AF0618', 1))[0]!.id }), 400, 'validation');
      expectProblem(await ask(farida), 403, 'forbidden');
      expectProblem(await ask(hamid), 403, 'forbidden');
    });

    it('shows a request only to its organisation and to coordinators', async () => {
      const r = await ask(nasrin, { placeId: places[1]!.id });
      expect(r.status).toBe(201);
      expect((await http(app).get(`/v1/assessment-requests/${r.body.id}`).set(bearer(hamid))).status).toBe(200);
      expect((await http(app).get(`/v1/assessment-requests/${r.body.id}`).set(bearer(omid))).status).toBe(200);
      expectProblem(await http(app).get(`/v1/assessment-requests/${r.body.id}`).set(bearer(laila)), 404, 'not_found');
      const list = await http(app).get('/v1/assessment-requests?status=all&limit=200').set(bearer(laila));
      expect(list.status).toBe(200);
      expect(list.body.items.map((x: { id: string }) => x.id)).not.toContain(r.body.id);
      const mine = await http(app).get(`/v1/assessment-requests?emergency=${FLOODS}`).set(bearer(hamid));
      expect(mine.body.items.map((x: { id: string }) => x.id)).toContain(r.body.id);
      expectProblem(await http(app).post(`/v1/assessment-requests/${r.body.id}/cancel`).set(bearer(farida)).send({}), 403, 'forbidden');
    });

    it('is answered by the assessment the organisation sends for it', async () => {
      const r = await ask(nasrin, { placeId: places[2]!.id });
      expect(r.status).toBe(201);
      const assessment = await http(app)
        .post('/v1/assessments')
        .set(bearer(hamid))
        .send({
          clientId: uuid(),
          emergencySlug: FLOODS,
          districtPcode: DISTRICT,
          placeId: places[2]!.id,
          assessedOn: '2025-08-07',
          families: 6,
          homesDestroyed: 2,
          homesDamaged: 3,
          priorityNeeds: ['SHL-TENT-FAM'],
          access: 'on_foot',
          method: 'elder_or_shura',
          requestId: r.body.id,
        });
      expect(assessment.status).toBe(201);
      expect(assessment.body.requestId).toBe(r.body.id);
      const done = await http(app).get(`/v1/assessment-requests/${r.body.id}`).set(bearer(nasrin));
      expect(done.body).toMatchObject({ status: 'done', assessmentId: assessment.body.id, doneAt: expect.any(String) });
      expectProblem(await http(app).post(`/v1/assessment-requests/${r.body.id}/cancel`).set(bearer(nasrin)).send({}), 409, 'conflict');
    });

    it('is also answered by an assessment of the same village sent without requestId', async () => {
      const r = await ask(nasrin, { placeId: places[3]!.id });
      const assessment = await http(app)
        .post('/v1/assessments')
        .set(bearer(farida))
        .send({
          clientId: uuid(),
          emergencySlug: FLOODS,
          districtPcode: DISTRICT,
          placeId: places[3]!.id,
          assessedOn: '2025-08-08',
          families: 4,
          homesDestroyed: 1,
          homesDamaged: 1,
          priorityNeeds: [],
          access: 'truck',
          method: 'observed',
        });
      expect(assessment.status).toBe(201);
      expect(assessment.body.requestId).toBe(r.body.id);
    });

    it("refuses a requestId of another organisation's request", async () => {
      const r = await ask(nasrin, { placeId: places[4]!.id });
      const res = await http(app)
        .post('/v1/assessments')
        .set(bearer(laila))
        .send({
          clientId: uuid(),
          emergencySlug: FLOODS,
          districtPcode: DISTRICT,
          placeId: places[4]!.id,
          assessedOn: '2025-08-08',
          families: 4,
          homesDestroyed: 1,
          homesDamaged: 1,
          priorityNeeds: [],
          access: 'truck',
          method: 'observed',
          requestId: r.body.id,
        });
      expectProblem(res, 400, 'validation');
      expect(res.body.errors.map((e: { field: string }) => e.field)).toContain('requestId');
      expect((await http(app).get(`/v1/assessment-requests/${r.body.id}`).set(bearer(nasrin))).body.status).toBe('open');
    });

    it('cancels an open request once and tells the organisation; the area can be asked again', async () => {
      const r = await ask(nasrin, { placeId: places[5]!.id });
      const cancelled = await http(app).post(`/v1/assessment-requests/${r.body.id}/cancel`).set(bearer(omid)).send({});
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.status).toBe('cancelled');
      expect((await http(app).post(`/v1/assessment-requests/${r.body.id}/cancel`).set(bearer(omid)).send({})).status).toBe(200);
      expect(await notificationsOf(USERS.hamid, 'assessment_request_cancelled')).toBeGreaterThan(0);
      const next = await ask(nasrin, { placeId: places[5]!.id });
      expect(next.status).toBe(201);
      expect(next.body.id).not.toBe(r.body.id);
      expectProblem(await http(app).post(`/v1/assessment-requests/${uuid()}/cancel`).set(bearer(omid)).send({}), 404, 'not_found');
    });
  });

  // ---------------------------------------------------------------------------
  // Assessments: I-1, A-5, I-10, W-25, W-26
  // ---------------------------------------------------------------------------

  describe('assessments: new fields, photos, coordinator edits and an accept note', () => {
    const DISTRICT = 'AF0602';
    let places: { id: string; name: string }[];
    const assessment = (placeId: string, over: Record<string, unknown> = {}) => ({
      clientId: uuid(),
      emergencySlug: FLOODS,
      districtPcode: DISTRICT,
      placeId,
      assessedOn: '2025-08-09',
      families: 12,
      homesDestroyed: 3,
      homesDamaged: 4,
      priorityNeeds: ['SHL-TENT-FAM'],
      access: 'small_car',
      method: 'observed',
      ...over,
    });

    beforeAll(async () => {
      places = (await placesIn(DISTRICT, 16)).slice(8);
      expect(places.length).toBe(8);
    });

    it('stores families before, families without shelter and the photos (I-1, A-5, I-10)', async () => {
      const photo = await uploadPhoto(hamid);
      const created = await http(app)
        .post('/v1/assessments')
        .set(bearer(hamid))
        .send(assessment(places[0]!.id, { familiesBefore: 40, familiesWithoutShelter: 7, photoUploadIds: [photo] }));
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ familiesBefore: 40, familiesWithoutShelter: 7, photos: [{ id: photo }], edits: [], editedBy: null });
      // The same photo cannot go on a second record, an assessment or a delivery.
      const second = await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment(places[1]!.id, { photoUploadIds: [photo] }));
      expectProblem(second, 400, 'validation');
      expect(second.body.errors[0].field).toBe('photoUploadIds[0]');
      const delivery = await http(app)
        .post('/v1/distributions')
        .set(bearer(hamid))
        .send({ clientId: uuid(), emergencySlug: FLOODS, districtPcode: DISTRICT, placeId: places[1]!.id, deliveredOn: '2025-08-10', householdsReached: 2, lines: [{ itemCode: 'NFI-BLANKET', quantity: 2 }], photoUploadIds: [photo] });
      expectProblem(delivery, 400, 'validation');
      // Another organisation's photo is not found.
      const lailaPhoto = await uploadPhoto(laila);
      expectProblem(await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment(places[1]!.id, { photoUploadIds: [lailaPhoto] })), 400, 'validation');
      const { rows } = await db.query<{ assessment_id: string | null }>(`SELECT assessment_id FROM uploads WHERE id = $1`, [lailaPhoto]);
      expect(rows[0]!.assessment_id).toBeNull();
    });

    it('lets a coordinator correct figures before accepting and keeps each change (W-26)', async () => {
      const created = await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment(places[2]!.id));
      expect(created.status).toBe(201);
      const id = created.body.id as string;
      expectProblem(await http(app).patch(`/v1/assessments/${id}`).set(bearer(farida)).send({ families: 15 }), 403, 'forbidden');
      expectProblem(await http(app).patch(`/v1/assessments/${id}`).set(bearer(nasrin)).send({}), 400, 'validation');
      expectProblem(await http(app).patch(`/v1/assessments/${id}`).set(bearer(nasrin)).send({ status: 'accepted' }), 400, 'validation');
      expectProblem(await http(app).patch(`/v1/assessments/${id}`).set(bearer(nasrin)).send({ priorityNeeds: ['NO-SUCH-ITEM'] }), 400, 'validation');

      const edited = await http(app).patch(`/v1/assessments/${id}`).set(bearer(nasrin)).send({ families: 15, method: 'phone', confidence: 'low', homesDestroyed: 3 });
      expect(edited.status).toBe(200);
      expect(edited.body).toMatchObject({ families: 15, method: 'phone', confidence: 'low', status: 'in_review', editedBy: 'Nasrin Ahmadzai', editedAt: expect.any(String) });
      expect(edited.body.edits.map((e: { field: string; from: unknown; to: unknown }) => [e.field, e.from, e.to])).toEqual([
        ['families', 12, 15],
        ['method', 'observed', 'phone'],
        ['confidence', null, 'low'],
      ]);
      expect(await notificationsOf(USERS.hamid, 'assessment_edited')).toBeGreaterThan(0);
      // Sending the same values again changes nothing.
      const same = await http(app).patch(`/v1/assessments/${id}`).set(bearer(omid)).send({ families: 15 });
      expect(same.status).toBe(200);
      expect(same.body.edits).toHaveLength(3);
      expect(same.body.editedBy).toBe('Nasrin Ahmadzai');

      // W-25: accept with a note for the assessor.
      const accepted = await http(app).post(`/v1/assessments/${id}/accept`).set(bearer(omid)).send({ note: 'Counted again with the shura list, thank you.' });
      expect(accepted.status).toBe(200);
      expect(accepted.body.assessment).toMatchObject({ status: 'accepted', reviewerNote: 'Counted again with the shura list, thank you.', families: 15 });
      expectProblem(await http(app).patch(`/v1/assessments/${id}`).set(bearer(nasrin)).send({ families: 16 }), 409, 'conflict');
      expectProblem(await http(app).patch(`/v1/assessments/${uuid()}`).set(bearer(nasrin)).send({ families: 16 }), 404, 'not_found');
    });

    it('accepts with an empty body as before (W-25)', async () => {
      const created = await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment(places[3]!.id));
      const accepted = await http(app).post(`/v1/assessments/${created.body.id}/accept`).set(bearer(nasrin));
      expect(accepted.status).toBe(200);
      expect(accepted.body.assessment.reviewerNote).toBeNull();
    });

    it('takes an assessment without road access or method; both are then null (A-6)', async () => {
      const created = await http(app)
        .post('/v1/assessments')
        .set(bearer(hamid))
        .send(assessment(places[7]!.id, { access: undefined, method: undefined }));
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ access: null, method: null });
      const nulls = await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment(places[7]!.id, { access: null, method: null }));
      expect(nulls.status).toBe(201);
      expect(nulls.body).toMatchObject({ access: null, method: null });
      expectProblem(await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment(places[7]!.id, { access: 'by_air' })), 400, 'validation');
    });

    it('keeps families without shelter within the affected families (A-5)', async () => {
      const over = await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment(places[7]!.id, { familiesWithoutShelter: 13 }));
      expectProblem(over, 400, 'validation');
      expect(over.body.errors[0].field).toBe('familiesWithoutShelter');
      const created = await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment(places[7]!.id, { familiesWithoutShelter: 12 }));
      expect(created.status).toBe(201);
      const lower = await http(app).patch(`/v1/assessments/${created.body.id}`).set(bearer(nasrin)).send({ families: 10 });
      expectProblem(lower, 400, 'validation');
      expect(lower.body.errors[0].field).toBe('familiesWithoutShelter');
      const both = await http(app).patch(`/v1/assessments/${created.body.id}`).set(bearer(nasrin)).send({ families: 10, familiesWithoutShelter: 9 });
      expect(both.status).toBe(200);
      expect(both.body).toMatchObject({ families: 10, familiesWithoutShelter: 9 });
    });

    it('edits village figures only for villages listed in the assessment', async () => {
      const created = await http(app)
        .post('/v1/assessments')
        .set(bearer(hamid))
        .send(assessment(places[4]!.id, { villages: [{ placeId: places[5]!.id, families: 3, homesDestroyed: 1, homesDamaged: 1 }] }));
      expect(created.status).toBe(201);
      const id = created.body.id as string;
      const unknown = await http(app).patch(`/v1/assessments/${id}`).set(bearer(nasrin)).send({ villages: [{ placeId: places[6]!.id, families: 4, homesDestroyed: 1, homesDamaged: 1 }] });
      expectProblem(unknown, 400, 'validation');
      const ok = await http(app).patch(`/v1/assessments/${id}`).set(bearer(nasrin)).send({ villages: [{ placeId: places[5]!.id, families: 4, homesDestroyed: 1, homesDamaged: 1 }] });
      expect(ok.status).toBe(200);
      expect(ok.body.villages[0]).toMatchObject({ families: 4, place: { id: places[5]!.id } });
      expect(ok.body.edits).toHaveLength(1);
      expect(ok.body.edits[0]).toMatchObject({ field: 'villages', from: { families: 3 }, to: { families: 4 } });
    });
  });

  // ---------------------------------------------------------------------------
  // Distributions: I-2, I-3, I-4, I-7
  // ---------------------------------------------------------------------------

  describe('distributions', () => {
    const DISTRICT = 'AF0611';
    let places: { id: string; name: string }[];
    let day = 0;
    const delivery = (over: Record<string, unknown> = {}) => ({
      clientId: uuid(),
      emergencySlug: FLOODS,
      districtPcode: DISTRICT,
      placeId: places[0]!.id,
      deliveredOn: `2025-09-${String(++day).padStart(2, '0')}`,
      householdsReached: 2,
      lines: [{ itemCode: 'NFI-BLANKET', quantity: 4 }],
      ...over,
    });

    beforeAll(async () => {
      places = await placesIn(DISTRICT, 2);
    });

    it('names the entry already in the ledger in a duplicate problem (I-2)', async () => {
      const body = delivery();
      const first = await http(app).post('/v1/distributions').set(bearer(hamid)).send(body);
      expect(first.status).toBe(201);
      const dup = await http(app).post('/v1/distributions').set(bearer(farida)).send({ ...body, clientId: uuid() });
      expectProblem(dup, 409, 'duplicate');
      expect(dup.body.duplicateOf).toEqual({ id: first.body.id, reference: first.body.reference });
      expect(dup.body.errors[0]).toMatchObject({
        duplicateOf: { id: first.body.id, reference: first.body.reference },
        reference: first.body.reference,
        itemCode: 'NFI-BLANKET',
        quantity: 4,
        placeName: places[0]!.name,
        deliveredOn: body.deliveredOn,
        recordedAt: expect.any(String),
        recordedBy: 'Hamid Safi',
        recordedVia: 'web',
        status: 'submitted',
      });
      // Another organisation is never shown HKRC's entry: its own record is not a duplicate of it.
      const other = await http(app).post('/v1/distributions').set(bearer(laila)).send({ ...body, clientId: uuid() });
      expect(other.status).toBe(201);
    });

    it('names the village a place was merged into (I-3)', async () => {
      const a = await http(app).post('/v1/places').set(bearer(hamid)).send({ clientId: uuid(), districtPcode: DISTRICT, name: `Qala ${uuid().slice(0, 8)}` });
      const b = await http(app).post('/v1/places').set(bearer(hamid)).send({ clientId: uuid(), districtPcode: DISTRICT, name: `Banda ${uuid().slice(0, 8)}` });
      expect([a.status, b.status]).toEqual([201, 201]);
      await db.query(`UPDATE places SET merged_into_id = $2 WHERE id = $1`, [a.body.id, b.body.id]);
      const res = await http(app).post('/v1/distributions').set(bearer(hamid)).send(delivery({ placeId: a.body.id }));
      expectProblem(res, 409, 'conflict');
      // A-12: who merged it and when are part of the answer (merged here directly in the database, so nobody).
      expect(res.body.errors[0]).toEqual({ field: 'placeId', message: b.body.id, mergedInto: { id: b.body.id, name: b.body.name, code: null, mergedAt: expect.any(String), mergedBy: null } });
    });

    it('keeps an entry at a merged village when the organisation says they are different villages (A-3)', async () => {
      const a = await http(app).post('/v1/places').set(bearer(hamid)).send({ clientId: uuid(), districtPcode: DISTRICT, name: `Kili ${uuid().slice(0, 8)}` });
      const b = await http(app).post('/v1/places').set(bearer(hamid)).send({ clientId: uuid(), districtPcode: DISTRICT, name: `Dag ${uuid().slice(0, 8)}` });
      expect([a.status, b.status]).toEqual([201, 201]);
      await db.query(`UPDATE places SET merged_into_id = $2 WHERE id = $1`, [a.body.id, b.body.id]);
      const told = await notificationsOf(USERS.nasrin, 'place_merge_disputed');

      const body = delivery({ placeId: a.body.id, confirmDistinctPlace: true });
      const kept = await http(app).post('/v1/distributions').set(bearer(hamid)).send(body);
      expect(kept.status).toBe(201);
      expect(kept.body.place).toMatchObject({ id: a.body.id, name: a.body.name });
      // The same clientId again (an answer lost on the way), with or without the flag: the same entry, coordination told once.
      const again = await http(app).post('/v1/distributions').set(bearer(hamid)).send(body);
      const plain = await http(app).post('/v1/distributions').set(bearer(hamid)).send({ ...body, confirmDistinctPlace: undefined });
      expect([again.status, again.body.id, plain.status, plain.body.id]).toEqual([200, kept.body.id, 200, kept.body.id]);
      expect(await notificationsOf(USERS.nasrin, 'place_merge_disputed')).toBe(told + 1);
      const events = await db.query<{ action: string; note: string | null }>(`SELECT action, note FROM distribution_events WHERE distribution_id = $1`, [kept.body.id]);
      expect(events.rows).toEqual([{ action: 'submitted', note: expect.stringMatching(/different village/) }]);

      // The entry stays editable where it is; moving another entry there still needs the answer.
      const edited = await http(app).patch(`/v1/distributions/${kept.body.id}`).set(bearer(hamid)).send({ note: 'Upper hamlet, across the stream' });
      expect(edited.status).toBe(200);
      expect(edited.body.place).toMatchObject({ id: a.body.id });
      const other = await http(app).post('/v1/distributions').set(bearer(hamid)).send(delivery());
      expect(other.status).toBe(201);
      expectProblem(await http(app).patch(`/v1/distributions/${other.body.id}`).set(bearer(hamid)).send({ placeId: a.body.id }), 409, 'conflict');
      // An assessment of the merged village is still refused; the answer is for deliveries only.
      const assessment = { clientId: uuid(), emergencySlug: FLOODS, districtPcode: DISTRICT, placeId: a.body.id, assessedOn: '2025-08-09', families: 2, homesDestroyed: 1, homesDamaged: 0, priorityNeeds: [] };
      const refused = await http(app).post('/v1/assessments').set(bearer(hamid)).send(assessment);
      expectProblem(refused, 409, 'conflict');
      expect(refused.body.errors[0]).toMatchObject({ field: 'placeId', mergedInto: { id: b.body.id } });
      expectProblem(await http(app).post('/v1/assessments').set(bearer(hamid)).send({ ...assessment, confirmDistinctPlace: true }), 400, 'validation');
    });

    it('says since when an entry is public; nothing while it waits for approval (I-7)', async () => {
      const submitted = await http(app).post('/v1/distributions').set(bearer(hamid)).send(delivery());
      expect(submitted.status).toBe(201);
      expect((await http(app).get(`/v1/distributions/${submitted.body.id}`).set(bearer(hamid))).body.publicAt).toEqual(expect.any(String));
      const pending = await http(app).post('/v1/distributions').set(bearer(hamid)).send(delivery({ submitForApproval: true }));
      expect(pending.status).toBe(201);
      expect((await http(app).get(`/v1/distributions/${pending.body.id}`).set(bearer(hamid))).body.publicAt).toBeNull();
      expect((await http(app).post(`/v1/distributions/${pending.body.id}/approve`).set(bearer(farida)).send({})).status).toBe(200);
      const approved = await http(app).get(`/v1/distributions/${pending.body.id}`).set(bearer(hamid));
      expect(approved.body.publicAt).toEqual(expect.any(String));
      expect(approved.body.publicAt >= pending.body.recordedAt).toBe(true);
    });

    describe('a closed emergency (I-4)', () => {
      const HERAT = 'herat-earthquakes-2023';
      const late = (over: Record<string, unknown> = {}) => ({
        clientId: uuid(),
        emergencySlug: HERAT,
        districtPcode: 'AF3201',
        placeId: null,
        deliveredOn: '2023-11-02',
        householdsReached: 3,
        lines: [{ itemCode: 'NFI-BLANKET', quantity: 3 }],
        ...over,
      });

      it('refuses new entries and gives the field and the closing date', async () => {
        const res = await http(app).post('/v1/distributions').set(bearer(hamid)).send(late());
        expectProblem(res, 409, 'conflict');
        expect(res.body.errors[0]).toMatchObject({ field: 'emergencySlug', closedAt: '2024-04-30T00:00:00.000Z', closedOn: '2024-04-30' });
        expect(res.body.detail).toMatch(/closed on 30 Apr 2024/);
        expect(res.body.detail).toMatch(/submitForApproval/);
      });

      it('accepts a delivery made before the closing for approval, and refuses one made after it', async () => {
        const ok = await http(app).post('/v1/distributions').set(bearer(hamid)).send(late({ submitForApproval: true }));
        expect(ok.status).toBe(201);
        expect(ok.body.status).toBe('pending_approval');
        const after = await http(app).post('/v1/distributions').set(bearer(hamid)).send(late({ submitForApproval: true, deliveredOn: '2024-05-02' }));
        expectProblem(after, 409, 'conflict');
        expect(after.body.errors.map((e: { field: string }) => e.field)).toEqual(['emergencySlug', 'deliveredOn']);
        const approved = await http(app).post(`/v1/distributions/${ok.body.id}/approve`).set(bearer(farida)).send({});
        expect(approved.status).toBe(200);
        expect(approved.body.status).toBe('submitted');
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Pledges: W-20, I-6, A-4, I-5, A-7
  // ---------------------------------------------------------------------------

  describe('pledge references and public withdrawal reasons', () => {
    const DISTRICT = 'AF0618';

    it('gives every pledge a PL reference; the references drawn on the boards are seeded', async () => {
      const mine = await http(app).get(`/v1/pledges?mine=true&emergency=${KUNAR}&limit=200`).set(bearer(farida));
      expect(mine.status).toBe(200);
      const items = mine.body.items as { reference: string; itemCode: string; quantity: number }[];
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((p) => /^PL-\d{2}-\d{6}$/.test(p.reference))).toBe(true);
      expect(items.find((p) => p.reference === 'PL-25-000418')).toMatchObject({ itemCode: 'SHL-TENT-FAM', quantity: 200 });
      expect(items.find((p) => p.reference === 'PL-25-000409')).toMatchObject({ itemCode: 'WASH-HYG-KIT', quantity: 275 });
    });

    it('numbers a new pledge and keeps the withdrawal reason public (or none)', async () => {
      const created = await http(app)
        .post('/v1/pledges')
        .set(bearer(farida))
        .send({ clientId: uuid(), emergencySlug: FLOODS, districtPcode: DISTRICT, lines: [{ itemCode: 'FOOD-BASKET-1M', quantity: 5 }, { itemCode: 'CASH-MPC', quantity: 2 }] });
      expect(created.status).toBe(201);
      const [food, cash] = created.body.items as { id: string; reference: string }[];
      expect(food!.reference).toMatch(/^PL-\d{2}-\d{6}$/);
      expect(Number(food!.reference.slice(6))).toBeGreaterThanOrEqual(1000);
      expect(food!.reference).not.toBe(cash!.reference);

      const reason = 'The truck went to Achin instead';
      const withdrawn = await http(app).patch(`/v1/pledges/${food!.id}`).set(bearer(farida)).send({ status: 'withdrawn', reason });
      expect(withdrawn.status).toBe(200);
      expect(withdrawn.body).toMatchObject({ status: 'withdrawn', withdrawnReason: reason, reference: food!.reference });
      const silent = await http(app).patch(`/v1/pledges/${cash!.id}`).set(bearer(farida)).send({ status: 'withdrawn' });
      expect(silent.status).toBe(200);
      expect(silent.body.withdrawnReason).toBeNull();

      const pub = await http(app).get(`/v1/pledges?emergency=${FLOODS}&status=withdrawn&limit=200`);
      expect(pub.status).toBe(200);
      expect(pub.body.items.find((p: { id: string }) => p.id === food!.id)).toMatchObject({ withdrawnReason: reason, reference: food!.reference });
    });

    it('says why a pledge cannot take a delivery or a change: withdrawn, expired, fulfilled or another organisation', async () => {
      const pledge = (s: Session, lines: { itemCode: string; quantity: number }[], over: Record<string, unknown> = {}) =>
        http(app)
          .post('/v1/pledges')
          .set(bearer(s))
          .send({ clientId: uuid(), emergencySlug: FLOODS, districtPcode: DISTRICT, lines, force: true, reason: 'Checking the pledge states', ...over });
      const mine = await pledge(farida, [{ itemCode: 'NFI-BLANKET', quantity: 3 }, { itemCode: 'WASH-HYG-KIT', quantity: 2 }, { itemCode: 'SHL-ESK', quantity: 1 }]);
      const theirs = await pledge(laila, [{ itemCode: 'NFI-BLANKET', quantity: 2 }]);
      const theirDraft = await pledge(laila, [{ itemCode: 'NFI-BLANKET', quantity: 2 }], { status: 'draft' });
      expect([mine.status, theirs.status, theirDraft.status]).toEqual([201, 201, 201]);
      const [blanket, hygiene, esk] = mine.body.items as { id: string }[];
      expect((await http(app).patch(`/v1/pledges/${blanket!.id}`).set(bearer(farida)).send({ status: 'withdrawn' })).status).toBe(200);
      await db.query(`UPDATE pledges SET status = 'expired' WHERE id = $1`, [hygiene!.id]);

      let day = 0;
      const deliver = (itemCode: string, pledgeId: string, quantity = 1) =>
        http(app)
          .post('/v1/distributions')
          .set(bearer(farida))
          .send({
            clientId: uuid(), emergencySlug: FLOODS, districtPcode: DISTRICT, placeId: null, deliveredOn: `2025-08-${String(10 + ++day).padStart(2, '0')}`,
            householdsReached: 1, lines: [{ itemCode, quantity, pledgeId }],
          });
      const reasonOf = (res: Response) => {
        expectProblem(res, 409, 'conflict');
        expect(res.body.errors[0].field).toBe('lines[0].pledgeId');
        return res.body.errors[0].reason as string;
      };
      expect(reasonOf(await deliver('NFI-BLANKET', blanket!.id))).toBe('withdrawn');
      expect(reasonOf(await deliver('WASH-HYG-KIT', hygiene!.id))).toBe('expired');
      expect(reasonOf(await deliver('NFI-BLANKET', theirs.body.items[0].id))).toBe('other_org');
      // Another organisation's draft is private: not found.
      expectProblem(await deliver('NFI-BLANKET', theirDraft.body.items[0].id), 400, 'validation');
      expect((await deliver('SHL-ESK', esk!.id)).status).toBe(201);
      expect(reasonOf(await deliver('SHL-ESK', esk!.id))).toBe('fulfilled');

      // Changing or publishing a pledge that is not open says why, on the status field.
      const change = await http(app).patch(`/v1/pledges/${esk!.id}`).set(bearer(farida)).send({ quantity: 4 });
      expectProblem(change, 409, 'conflict');
      expect(change.body.errors).toEqual([{ field: 'status', message: 'This pledge is fulfilled.', reason: 'fulfilled' }]);
      const withdraw = await http(app).patch(`/v1/pledges/${hygiene!.id}`).set(bearer(farida)).send({ status: 'withdrawn' });
      expectProblem(withdraw, 409, 'conflict');
      expect(withdraw.body.errors[0]).toMatchObject({ field: 'status', reason: 'expired' });
      const publish = await http(app).post(`/v1/pledges/${blanket!.id}/publish`).set(bearer(farida)).send({});
      expectProblem(publish, 409, 'conflict');
      expect(publish.body.errors[0]).toMatchObject({ field: 'status', reason: 'withdrawn' });
      // Another organisation's pledge cannot be changed at all, and is not shown as theirs.
      expectProblem(await http(app).patch(`/v1/pledges/${theirs.body.items[0].id}`).set(bearer(farida)).send({ quantity: 1 }), 404, 'not_found');
    });
  });

  // ---------------------------------------------------------------------------
  // Catalogue, registry, team, bulk template, join, uploads
  // ---------------------------------------------------------------------------

  it('lists proposals for one item to coordinators (W-29)', async () => {
    const open = await http(app).get('/v1/items/CASH-MPC/changes').set(bearer(nasrin));
    expect(open.status).toBe(200);
    expect(open.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ itemCode: 'CASH-MPC', status: 'proposed', changes: { unitCostUsdCents: 11500 } })]));
    expect(open.body.items.every((c: { status: string }) => c.status === 'proposed')).toBe(true);
    const all = await http(app).get('/v1/items/CASH-MPC/changes?status=all').set(bearer(nasrin));
    expect(all.body.items.length).toBeGreaterThanOrEqual(open.body.items.length);
    expectProblem(await http(app).get('/v1/items/CASH-MPC/changes?status=maybe').set(bearer(nasrin)), 400, 'validation');
    expectProblem(await http(app).get('/v1/items/NO-SUCH-ITEM/changes').set(bearer(nasrin)), 404, 'not_found');
    expectProblem(await http(app).get('/v1/items/CASH-MPC/changes').set(bearer(farida)), 403, 'forbidden');
  });

  it('lists organisations that look like the same one (W-24)', async () => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO organisations (slug, name, acronym, type, status, source) VALUES ($1, 'Hindu-Kush Relief Committee', NULL, 'national_ngo', 'listed', 'admin') RETURNING id`,
      [`hindu-kush-relief-committee-${uuid().slice(0, 8)}`],
    );
    const copy = rows[0]!.id;
    try {
      const res = await http(app).get('/v1/registry/duplicates').set(bearer(nasrin));
      expect(res.status).toBe(200);
      const pair = (res.body.items as { a: { id: string; records: number }; b: { id: string; records: number }; similarityPct: number; sameAcronym: boolean }[]).find(
        (p) => [p.a.id, p.b.id].includes(copy) && [p.a.id, p.b.id].includes(farida.org!.id),
      );
      expect(pair).toBeDefined();
      expect(pair!.similarityPct).toBeGreaterThanOrEqual(70);
      expect(pair!.sameAcronym).toBe(false);
      expect((pair!.a.id === copy ? pair!.a : pair!.b).records).toBe(0);
      expectProblem(await http(app).get('/v1/registry/duplicates').set(bearer(farida)), 403, 'forbidden');
    } finally {
      await db.query(`DELETE FROM organisations WHERE id = $1`, [copy]);
    }
  });

  describe('invitations: resend and age (W-23)', () => {
    const invite = (email: string) => http(app).post('/v1/org/invitations').set(bearer(farida)).send({ email, name: 'Resend Test', role: 'member' });
    /** The token in the newest invitation mail (links are never in responses outside development). */
    const tokenOf = (email: string): string => tokenFromLink(lastLink(app, email));

    it('sends an invitation again with a new link; the old link stops working', async () => {
      const email = `resend-${uuid().slice(0, 8)}@hkrc.example`;
      const inv = await invite(email);
      expect(inv.status).toBe(201);
      expect(inv.body).toMatchObject({ resends: 0, lastSentAt: expect.any(String) });
      expect(inv.body.devLink).toBeUndefined();
      const firstToken = tokenOf(email);
      const listed = (await http(app).get('/v1/org/members').set(bearer(farida))).body.items.find((m: { email: string }) => m.email === email);
      expect(listed).toMatchObject({ status: 'invited', invitedAt: inv.body.lastSentAt, invitationExpiresAt: inv.body.expiresAt });

      const again = await http(app).post(`/v1/org/invitations/${inv.body.id}/resend`).set(bearer(farida)).send({});
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ id: inv.body.id, resends: 1 });
      expect(again.body.lastSentAt >= inv.body.lastSentAt).toBe(true);
      const secondToken = tokenOf(email);
      expect(secondToken).not.toBe(firstToken);

      const password = `pw-${uuid()}`;
      expectProblem(await http(app).post('/v1/auth/accept-invitation').send({ token: firstToken, password }), 400);
      expect((await http(app).post('/v1/auth/accept-invitation').send({ token: secondToken, password })).status).toBe(201);
      expectProblem(await http(app).post(`/v1/org/invitations/${inv.body.id}/resend`).set(bearer(farida)).send({}), 404, 'not_found');
    });

    it('lets only the own org admin resend, at most five times', async () => {
      const inv = await invite(`limit-${uuid().slice(0, 8)}@hkrc.example`);
      expectProblem(await http(app).post(`/v1/org/invitations/${inv.body.id}/resend`).set(bearer(hamid)).send({}), 403, 'forbidden');
      const kvdo = await signIn(app, 'gulrahman.safi@kvdo.example');
      expectProblem(await http(app).post(`/v1/org/invitations/${inv.body.id}/resend`).set(bearer(kvdo)).send({}), 404, 'not_found');
      for (let i = 1; i <= 5; i++) {
        const r = await http(app).post(`/v1/org/invitations/${inv.body.id}/resend`).set(bearer(farida)).send({});
        expect(r.status).toBe(200);
        expect(r.body.resends).toBe(i);
      }
      expectProblem(await http(app).post(`/v1/org/invitations/${inv.body.id}/resend`).set(bearer(farida)).send({}), 409, 'conflict');
    });

    it('does not let an expired invitation block a new one', async () => {
      const email = `expired-${uuid().slice(0, 8)}@hkrc.example`;
      const inv = await invite(email);
      await db.query(`UPDATE org_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1`, [inv.body.id]);
      const next = await invite(email);
      expect(next.status).toBe(201);
      expect(next.body.id).not.toBe(inv.body.id);
    });
  });

  it('offers the bulk template as an Excel workbook with the CSV columns (W-22)', async () => {
    const res = await http(app)
      .get('/v1/distributions/bulk/template.xlsx')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/);
    expect(res.headers['content-disposition']).toMatch(/relief-ledger-deliveries-template\.xlsx/);
    const rows = readXlsx(res.body as Buffer);
    expect(rows[0]).toEqual([...BULK_COLUMNS]);
    expect(rows).toHaveLength(3);
    expect(rows[1]!.slice(1, 6)).toEqual(['AF1510', 'Shalatak', 'SHL-TENT-FAM', '12', '12']);
    // The bulk check reads it like any workbook.
    const checked = await http(app)
      .post('/v1/distributions/bulk/validate')
      .set(bearer(hamid))
      .field('emergencySlug', KUNAR)
      .attach('file', res.body as Buffer, { filename: 'template.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect(checked.status).toBe(200);
    expect(checked.body.rows).toBe(2);
  });

  it('accepts AWN as a network when an organisation asks to join (W-18)', async () => {
    const email = `awn-${uuid().slice(0, 8)}@example.org`;
    const res = await http(app)
      .post('/v1/auth/join')
      .send({ orgName: `Women Relief ${uuid().slice(0, 6)}`, orgType: 'national_ngo', contactName: 'Test Applicant', email, password: `pw-${uuid()}`, provinces: ['AF15'], networks: ['AWN'] });
    expect(res.status).toBe(202);
    expect((await http(app).post('/v1/auth/join/verify').send({ joinId: res.body.joinId, code: lastCode(app, email) })).status).toBe(201);
    // The application is a claim on a new pending organisation (decision 1).
    const { rows } = await db.query<{ networks: string[]; proposed: { networks: string[] } }>(
      `SELECT o.networks, c.proposed FROM org_claims c JOIN organisations o ON o.id = c.org_id JOIN users u ON u.id = c.user_id WHERE u.email = $1`,
      [email],
    );
    expect(rows[0]!.networks).toEqual(['AWN']);
    expect(rows[0]!.proposed.networks).toEqual(['AWN']);
  });

  it('accepts a PDF as a signed list but not as a photo (A-9)', async () => {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n', 'latin1');
    const list = await http(app).post('/v1/uploads').set(bearer(hamid)).field('kind', 'signed_list').field('clientId', uuid()).attach('file', pdf, { filename: 'list.pdf', contentType: 'application/pdf' });
    expect(list.status).toBe(201);
    expect(list.body.kind).toBe('signed_list');
    const photo = await http(app).post('/v1/uploads').set(bearer(hamid)).field('kind', 'photo').field('clientId', uuid()).attach('file', pdf, { filename: 'list.pdf', contentType: 'application/pdf' });
    expectProblem(photo, 400, 'validation');
  });

  it('adds per-village figures to the offline copy, matching the public village figures (I-8)', async () => {
    const boot = await http(app).get(`/v1/sync/bootstrap?emergency=${KUNAR}`).set(bearer(hamid));
    expect(boot.status).toBe(200);
    const figures = boot.body.placeFigures as { placeId: string; districtPcode: string; families: number; missingPct: number; deliveredPct: number; cells: unknown[] }[];
    expect(figures.length).toBeGreaterThan(0);
    const known = new Set((boot.body.places as { id: string }[]).map((p) => p.id));
    expect(figures.every((f) => known.has(f.placeId))).toBe(true);
    const district = await http(app).get(`/v1/emergencies/${KUNAR}/districts/AF1514`);
    const wadir = (district.body.places as { id: string; name: string; families: number; missingPct: number; deliveredPct: number }[]).find((p) => p.name === 'Wadir')!;
    expect(figures.find((f) => f.placeId === wadir.id)).toMatchObject({ districtPcode: 'AF1514', families: wadir.families, missingPct: wadir.missingPct, deliveredPct: wadir.deliveredPct });
  });
});
