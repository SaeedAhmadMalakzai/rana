import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { bearer, createApp, expectProblem, FLOODS, http, Session, signIn, testPool, TINY_PNG, USERS, uuid } from './helpers';

/**
 * Distributions: idempotent writes, concurrent retries, duplicates, statuses
 * that do and do not count in the gap, and who may see or change a record.
 * Everything here writes to the floods emergency (district Matun, AF1401).
 */
describe('distributions', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let farida: Session; // HKRC org_admin
  let hamid: Session; // HKRC member
  let laila: Session; // Northlight member (another organisation)
  let nasrin: Session; // coordinator
  let placeId: string;
  const DISTRICT = 'AF1401';

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    [farida, hamid, laila, nasrin] = await Promise.all([signIn(app, USERS.farida), signIn(app, USERS.hamid), signIn(app, USERS.laila), signIn(app, USERS.nasrin)]);
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM places WHERE district_pcode = $1 AND name = 'Mahdi Kheyl' AND merged_into_id IS NULL`, [DISTRICT]);
    placeId = rows[0]!.id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  let day = 0;
  /** Each record gets its own delivery date so the duplicate check only fires where a test wants it. */
  const input = (over: Record<string, unknown> = {}) => ({
    clientId: uuid(),
    emergencySlug: FLOODS,
    districtPcode: DISTRICT,
    placeId,
    deliveredOn: `2025-08-${String(++day).padStart(2, '0')}`,
    householdsReached: 5,
    lines: [{ itemCode: 'NFI-BLANKET', quantity: 10 }],
    ...over,
  });

  async function blanketsDelivered(): Promise<number> {
    const res = await http(app).get(`/v1/emergencies/${FLOODS}/grid`);
    expect(res.status).toBe(200);
    const col = (res.body.items as { code: string }[]).findIndex((i) => i.code === 'NFI-BLANKET');
    const row = (res.body.rows as { districtPcode: string; cells: { delivered: number }[] }[]).find((r) => r.districtPcode === DISTRICT)!;
    return row.cells[col]!.delivered;
  }

  const countByClientId = async (clientId: string): Promise<number> =>
    (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM distributions WHERE client_id = $1`, [clientId])).rows[0]!.n;

  describe('idempotency', () => {
    it('returns the stored record with 200 when the same clientId is sent again', async () => {
      const body = input();
      const first = await http(app).post('/v1/distributions').set(bearer(hamid)).send(body);
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({ status: 'submitted', version: 1, reference: expect.stringMatching(/^RL-\d{2}-\d{6}$/) });
      const again = await http(app).post('/v1/distributions').set(bearer(hamid)).send(body);
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(first.body.id);
      expect(again.body.reference).toBe(first.body.reference);
      expect(await countByClientId(body.clientId)).toBe(1);
    });

    it('creates exactly one record when two identical requests arrive at the same time', async () => {
      const before = await blanketsDelivered();
      const body = input({ lines: [{ itemCode: 'NFI-BLANKET', quantity: 7 }] });
      const results = await Promise.all([0, 1, 2].map(() => http(app).post('/v1/distributions').set(bearer(hamid)).send(body)));
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 200, 201]);
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect(await countByClientId(body.clientId)).toBe(1);
      // Counted once in the gap: no double delivery.
      expect(await blanketsDelivered()).toBe(before + 7);
    });

    it('refuses the same clientId with a different body (409 client_id_reused, AND-R-1)', async () => {
      const body = input();
      const first = await http(app).post('/v1/distributions').set(bearer(hamid)).send(body);
      expect(first.status).toBe(201);
      const changed = await http(app).post('/v1/distributions').set(bearer(hamid)).send({ ...body, householdsReached: 6 });
      expectProblem(changed, 409, 'client_id_reused');
      expect(changed.body.existing).toEqual({ id: first.body.id, reference: first.body.reference });
    });
  });

  describe('validation', () => {
    it('rejects unknown fields, unknown items, future dates and districts outside the emergency', async () => {
      expectProblem(await http(app).post('/v1/distributions').set(bearer(hamid)).send({ ...input(), orgId: farida.org!.id }), 400, 'validation');
      expectProblem(await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ lines: [{ itemCode: 'NO-SUCH-ITEM', quantity: 1 }] })), 400, 'validation');
      expectProblem(await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ deliveredOn: '2099-01-01' })), 400, 'validation');
      expectProblem(await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ districtPcode: 'AF0101', placeId: null })), 400, 'validation');
      expectProblem(await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ lines: [] })), 400, 'validation');
    });

    it('asks before saving a probable duplicate, and saves it when confirmed', async () => {
      const body = input();
      expect((await http(app).post('/v1/distributions').set(bearer(hamid)).send(body)).status).toBe(201);
      const dup = await http(app).post('/v1/distributions').set(bearer(farida)).send({ ...body, clientId: uuid() });
      expectProblem(dup, 409, 'duplicate');
      const confirmed = await http(app).post('/v1/distributions').set(bearer(farida)).send({ ...body, clientId: uuid(), confirmDuplicate: true });
      expect(confirmed.status).toBe(201);
    });
  });

  describe('access', () => {
    let id: string;
    beforeAll(async () => {
      const res = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input());
      expect(res.status).toBe(201);
      id = res.body.id;
    });

    it('hides a record from another organisation (404, not 403)', async () => {
      expectProblem(await http(app).get(`/v1/distributions/${id}`).set(bearer(laila)), 404, 'not_found');
      expectProblem(await http(app).patch(`/v1/distributions/${id}`).set(bearer(laila)).send({ version: 1, note: 'mine now' }), 404, 'not_found');
      expectProblem(await http(app).post(`/v1/distributions/${id}/withdraw`).set(bearer(laila)).send({ reason: 'Not ours to withdraw at all' }), 404, 'not_found');
      expectProblem(await http(app).get(`/v1/distributions/${id}/receipt.pdf`).set(bearer(laila)), 404, 'not_found');
      const list = await http(app).get(`/v1/distributions?emergency=${FLOODS}&limit=200`).set(bearer(laila));
      expect(list.status).toBe(200);
      expect(list.body.items.map((d: { id: string }) => d.id)).not.toContain(id);
    });

    it('lets the own organisation and coordinators read it', async () => {
      expect((await http(app).get(`/v1/distributions/${id}`).set(bearer(farida))).status).toBe(200);
      expect((await http(app).get(`/v1/distributions/${id}`).set(bearer(nasrin))).status).toBe(200);
      const pdf = await http(app).get(`/v1/distributions/${id}/receipt.pdf`).set(bearer(farida));
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
      expect(pdf.headers['cache-control']).toMatch(/no-store/);
    });

    it('keeps coordinators out of recording and members out of verifying', async () => {
      expectProblem(await http(app).post('/v1/distributions').set(bearer(nasrin)).send(input()), 403, 'forbidden');
      expectProblem(await http(app).post(`/v1/distributions/${id}/verify`).set(bearer(farida)).send({}), 403, 'forbidden');
      expectProblem(await http(app).post(`/v1/distributions/${id}/approve`).set(bearer(hamid)).send({}), 403, 'forbidden');
      expectProblem(await http(app).post('/v1/distributions').send(input()), 401, 'unauthenticated');
    });

    it('keeps evidence files private to the organisation and coordinators', async () => {
      const up = await http(app)
        .post('/v1/uploads')
        .set(bearer(hamid))
        .field('kind', 'photo')
        .field('clientId', uuid())
        .attach('file', TINY_PNG, { filename: 'photo.png', contentType: 'image/png' });
      expect(up.status).toBe(201);
      expect((await http(app).get(`/v1/uploads/${up.body.id}`).set(bearer(farida))).status).toBe(200);
      // Coordinators see evidence only once it belongs to a submitted record (decision 6).
      expectProblem(await http(app).get(`/v1/uploads/${up.body.id}`).set(bearer(nasrin)), 404, 'not_found');
      const rec = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ photoUploadIds: [up.body.id] }));
      expect(rec.status).toBe(201);
      expect((await http(app).get(`/v1/uploads/${up.body.id}`).set(bearer(nasrin))).status).toBe(200);
      expectProblem(await http(app).get(`/v1/uploads/${up.body.id}`).set(bearer(laila)), 404, 'not_found');
      expectProblem(await http(app).get(`/v1/uploads/${up.body.id}`), 401, 'unauthenticated');
      // A text file renamed to .png is refused (magic bytes, not the name).
      const fake = await http(app)
        .post('/v1/uploads')
        .set(bearer(hamid))
        .field('kind', 'photo')
        .field('clientId', uuid())
        .attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'photo.png', contentType: 'image/png' });
      expectProblem(fake, 400, 'validation');
    });
  });

  describe('statuses and the gap', () => {
    it('does not count an entry waiting for approval until the org admin approves it', async () => {
      const before = await blanketsDelivered();
      const res = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ submitForApproval: true, lines: [{ itemCode: 'NFI-BLANKET', quantity: 13 }] }));
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('pending_approval');
      expect(await blanketsDelivered()).toBe(before);
      const district = await http(app).get(`/v1/emergencies/${FLOODS}/districts/${DISTRICT}`);
      expect(district.body.distributions.map((d: { id: string }) => d.id)).not.toContain(res.body.id);

      const approved = await http(app).post(`/v1/distributions/${res.body.id}/approve`).set(bearer(farida)).send({});
      expect(approved.status).toBe(200);
      expect(approved.body.status).toBe('submitted');
      expect(await blanketsDelivered()).toBe(before + 13);
    });

    it('stops counting a withdrawn entry but keeps it public with the reason', async () => {
      const res = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ lines: [{ itemCode: 'NFI-BLANKET', quantity: 11 }] }));
      const before = await blanketsDelivered();
      const short = await http(app).post(`/v1/distributions/${res.body.id}/withdraw`).set(bearer(hamid)).send({ reason: 'oops' });
      expectProblem(short, 400, 'validation');
      const w = await http(app).post(`/v1/distributions/${res.body.id}/withdraw`).set(bearer(hamid)).send({ reason: 'Entered twice by mistake' });
      expect(w.status).toBe(200);
      expect(w.body).toMatchObject({ status: 'withdrawn', withdrawnReason: 'Entered twice by mistake' });
      expect(await blanketsDelivered()).toBe(before - 11);
    });

    it('applies an accepted correction and bumps the version', async () => {
      const res = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ lines: [{ itemCode: 'NFI-BLANKET', quantity: 20 }] }));
      const before = await blanketsDelivered();
      const proposed = await http(app)
        .post(`/v1/distributions/${res.body.id}/propose-correction`)
        .set(bearer(nasrin))
        .send({ itemCode: 'NFI-BLANKET', field: 'quantity', to: 18, note: 'Signed list shows 18' });
      expect(proposed.status).toBe(200);
      expect(proposed.body.proposedCorrection).toMatchObject({ field: 'quantity', from: 20, to: 18 });
      const second = await http(app).post(`/v1/distributions/${res.body.id}/propose-correction`).set(bearer(nasrin)).send({ itemCode: 'NFI-BLANKET', field: 'quantity', to: 17 });
      expectProblem(second, 409, 'conflict');

      expectProblem(await http(app).post(`/v1/distributions/${res.body.id}/accept-correction`).set(bearer(laila)).send({}), 404, 'not_found');
      const accepted = await http(app).post(`/v1/distributions/${res.body.id}/accept-correction`).set(bearer(hamid)).send({ reply: 'Agreed' });
      expect(accepted.status).toBe(200);
      expect(accepted.body.version).toBe(2);
      expect(accepted.body.proposedCorrection).toBeNull();
      expect(accepted.body.lines[0].quantity).toBe(18);
      expect(await blanketsDelivered()).toBe(before - 2);
    });

    it('rejects edits made against an old version', async () => {
      const res = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input());
      const ok = await http(app).patch(`/v1/distributions/${res.body.id}`).set(bearer(hamid)).send({ version: 1, note: 'Second visit' });
      expect(ok.status).toBe(200);
      expect(ok.body.version).toBe(2);
      expectProblem(await http(app).patch(`/v1/distributions/${res.body.id}`).set(bearer(hamid)).send({ version: 1, note: 'Stale' }), 409, 'conflict');
    });

    it('lets a coordinator verify, ask and reject; a rejected entry stops counting', async () => {
      const res = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ lines: [{ itemCode: 'NFI-BLANKET', quantity: 9 }] }));
      expect(res.body.level).toBe(1);
      // Raising to level 2 or 3 needs the evidence (none attached here).
      expectProblem(await http(app).post(`/v1/distributions/${res.body.id}/verify`).set(bearer(nasrin)).send({ level: 3 }), 409, 'conflict');
      const verified = await http(app).post(`/v1/distributions/${res.body.id}/verify`).set(bearer(nasrin)).send({});
      expect(verified.status).toBe(200);
      expect(verified.body.status).toBe('verified');
      // Level 4 means confirmed by a third party; the coordinator may set it.
      const third = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input());
      const l4 = await http(app).post(`/v1/distributions/${third.body.id}/verify`).set(bearer(nasrin)).send({ level: 4 });
      expect(l4.body.level).toBe(4);

      const other = await http(app).post('/v1/distributions').set(bearer(hamid)).send(input({ lines: [{ itemCode: 'NFI-BLANKET', quantity: 4 }] }));
      const asked = await http(app).post(`/v1/distributions/${other.body.id}/ask`).set(bearer(nasrin)).send({ question: 'Which villages exactly?' });
      expect(asked.body).toMatchObject({ status: 'flagged', flagReason: 'Which villages exactly?' });
      const before = await blanketsDelivered();
      const rejected = await http(app).post(`/v1/distributions/${other.body.id}/reject`).set(bearer(nasrin)).send({ reason: 'No such delivery took place' });
      expect(rejected.body.status).toBe('rejected');
      expect(await blanketsDelivered()).toBe(before - 4);

      const queue = await http(app).get('/v1/verification/queue').set(bearer(nasrin));
      expect(queue.status).toBe(200);
      expect(queue.body.counts).toMatchObject({ submitted: expect.any(Number), flagged: expect.any(Number), doneToday: expect.any(Number) });
      expectProblem(await http(app).get('/v1/verification/queue').set(bearer(hamid)), 403, 'forbidden');
    });
  });
});
