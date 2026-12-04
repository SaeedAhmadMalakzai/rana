import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { bearer, createApp, expectProblem, FLOODS, http, Session, signIn, testPool, USERS, uuid } from './helpers';

/**
 * Pledges: the over-need rule (missing + 10 %), forced pledges, drafts that
 * do not count until published, idempotency and ownership.
 * Writes go to the floods emergency, district Kamdesh (AF1606): need 10 tents,
 * 10 food baskets, 10 hygiene kits, nothing delivered or promised when seeded.
 */
describe('pledges', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let farida: Session;
  let laila: Session;
  let nasrin: Session;
  let places: string[];
  const DISTRICT = 'AF1606';

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    [farida, laila, nasrin] = await Promise.all([signIn(app, USERS.farida), signIn(app, USERS.laila), signIn(app, USERS.nasrin)]);
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM places WHERE district_pcode = $1 AND merged_into_id IS NULL AND removed_at IS NULL ORDER BY name LIMIT 2`,
      [DISTRICT],
    );
    places = rows.map((r) => r.id);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const pledge = (lines: { itemCode: string; quantity: number; placeId?: string }[], over: Record<string, unknown> = {}) => ({
    clientId: uuid(),
    emergencySlug: FLOODS,
    districtPcode: DISTRICT,
    lines,
    ...over,
  });

  async function cell(itemCode: string): Promise<{ need: number; delivered: number; promised: number; missing: number }> {
    const res = await http(app).get(`/v1/emergencies/${FLOODS}/districts/${DISTRICT}`);
    expect(res.status).toBe(200);
    return (res.body.cells as { itemCode: string; need: number; delivered: number; promised: number; missing: number }[]).find((c) => c.itemCode === itemCode)!;
  }

  it('starts from the seeded figures', async () => {
    expect(await cell('SHL-TENT-FAM')).toMatchObject({ need: 10, delivered: 0, promised: 0, missing: 10 });
  });

  it('refuses a pledge above what is missing plus 10 %, unless forced with a reason', async () => {
    const over = await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge([{ itemCode: 'SHL-TENT-FAM', quantity: 12 }]));
    expectProblem(over, 409, 'conflict');
    expect(over.body.errors[0].message).toMatch(/Only 10 still missing .*up to 11 accepted/);

    const noReason = await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge([{ itemCode: 'SHL-TENT-FAM', quantity: 12 }], { force: true }));
    expectProblem(noReason, 400, 'validation');

    const forced = await http(app)
      .post('/v1/pledges')
      .set(bearer(farida))
      .send(pledge([{ itemCode: 'SHL-TENT-FAM', quantity: 12 }], { force: true, reason: 'Two families arrived from Barg-e Matal' }));
    expect(forced.status).toBe(201);
    expect(forced.body.items[0]).toMatchObject({ itemCode: 'SHL-TENT-FAM', quantity: 12, status: 'open' });
    expect(await cell('SHL-TENT-FAM')).toMatchObject({ promised: 12, missing: 0 });

    // Coordinators are told about forced pledges.
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.kind = 'pledge_over_need' AND n.at > now() - interval '5 minutes'`,
      [USERS.nasrin],
    );
    expect(rows[0]!.n).toBeGreaterThan(0);
  });

  it('adds up every line of one request for the same district and item', async () => {
    const res = await http(app)
      .post('/v1/pledges')
      .set(bearer(farida))
      .send(pledge([
        { itemCode: 'WASH-HYG-KIT', quantity: 6, placeId: places[0]! },
        { itemCode: 'WASH-HYG-KIT', quantity: 6, placeId: places[1]! },
      ]));
    expectProblem(res, 409, 'conflict');
  });

  it('keeps drafts private and uncounted until they are published', async () => {
    const draft = await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge([{ itemCode: 'FOOD-BASKET-1M', quantity: 8 }], { status: 'draft' }));
    expect(draft.status).toBe(201);
    const id = draft.body.items[0].id as string;
    expect(draft.body.items[0].status).toBe('draft');
    expect((await cell('FOOD-BASKET-1M')).promised).toBe(0);

    const publicList = await http(app).get(`/v1/pledges?emergency=${FLOODS}&limit=200`);
    expect(publicList.body.items.map((p: { id: string }) => p.id)).not.toContain(id);
    const theirs = await http(app).get(`/v1/pledges?emergency=${FLOODS}&mine=true&limit=200`).set(bearer(laila));
    expect(theirs.body.items.map((p: { id: string }) => p.id)).not.toContain(id);
    const mine = await http(app).get(`/v1/pledges?emergency=${FLOODS}&mine=true&limit=200`).set(bearer(farida));
    expect(mine.body.items.map((p: { id: string }) => p.id)).toContain(id);

    expectProblem(await http(app).post(`/v1/pledges/${id}/publish`).set(bearer(laila)).send({}), 404, 'not_found');
    const published = await http(app).post(`/v1/pledges/${id}/publish`).set(bearer(farida)).send({});
    expect(published.status).toBe(200);
    expect(published.body.status).toBe('open');
    expect((await cell('FOOD-BASKET-1M')).promised).toBe(8);
    // Publishing again (a retry) changes nothing and answers the same.
    const again = await http(app).post(`/v1/pledges/${id}/publish`).set(bearer(farida)).send({});
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ id, status: 'open', quantity: 8 });
    expect((await cell('FOOD-BASKET-1M')).promised).toBe(8);
  });

  it('runs the over-need check when a draft is published', async () => {
    const draft = await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge([{ itemCode: 'WASH-HYG-KIT', quantity: 30 }], { status: 'draft' }));
    expect(draft.status).toBe(201);
    expectProblem(await http(app).post(`/v1/pledges/${draft.body.items[0].id}/publish`).set(bearer(farida)).send({}), 409, 'conflict');
  });

  it('is idempotent per clientId', async () => {
    const body = pledge([{ itemCode: 'WASH-HYG-KIT', quantity: 2 }]);
    const first = await http(app).post('/v1/pledges').set(bearer(farida)).send(body);
    const again = await http(app).post('/v1/pledges').set(bearer(farida)).send(body);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.items.map((p: { id: string }) => p.id)).toEqual(first.body.items.map((p: { id: string }) => p.id));
    expectProblem(await http(app).post('/v1/pledges').set(bearer(farida)).send({ ...body, lines: [{ itemCode: 'WASH-HYG-KIT', quantity: 3 }] }), 409, 'conflict');
  });

  it('lets only the owning organisation change a pledge, and only members of a verified organisation create one', async () => {
    const res = await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge([{ itemCode: 'NFI-BLANKET', quantity: 4 }]));
    const id = res.body.items[0].id as string;
    expectProblem(await http(app).patch(`/v1/pledges/${id}`).set(bearer(laila)).send({ status: 'withdrawn' }), 404, 'not_found');
    const before = (await cell('NFI-BLANKET')).promised;
    const withdrawn = await http(app).patch(`/v1/pledges/${id}`).set(bearer(farida)).send({ status: 'withdrawn' });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.status).toBe('withdrawn');
    expect((await cell('NFI-BLANKET')).promised).toBe(before - 4);

    expectProblem(await http(app).post('/v1/pledges').set(bearer(nasrin)).send(pledge([{ itemCode: 'NFI-BLANKET', quantity: 1 }])), 403, 'forbidden');
    expectProblem(await http(app).post('/v1/pledges').send(pledge([{ itemCode: 'NFI-BLANKET', quantity: 1 }])), 401, 'unauthenticated');
    expectProblem(
      await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge([{ itemCode: 'NFI-BLANKET', quantity: 1 }], { expectedBy: '2020-01-01' })),
      400,
      'validation',
    );
  });
});
