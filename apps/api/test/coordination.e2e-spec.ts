import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { bearer, createApp, expectProblem, FLOODS, http, lastCode, lastLink, Session, signIn, testPool, USERS, uuid } from './helpers';

/**
 * Coordination: declaring emergencies (drafts are not public), figures,
 * the item catalogue's four-eyes rule, the registry, and assessments.
 * Nothing here touches the Kunar demo grid: the test emergency tracks its own
 * items and new items stay out of the grid.
 */
describe('coordination', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let nasrin: Session;
  let omid: Session;
  let admin: Session;
  let farida: Session;
  let laila: Session;

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    [nasrin, omid, admin, farida, laila] = await Promise.all([
      signIn(app, USERS.nasrin),
      signIn(app, USERS.omid),
      signIn(app, USERS.admin),
      signIn(app, USERS.farida),
      signIn(app, USERS.laila),
    ]);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('emergencies', () => {
    let slug: string;

    it('keeps a draft emergency out of public view until it is activated', async () => {
      const created = await http(app)
        .post('/v1/emergencies')
        .set(bearer(nasrin))
        .send({
          title: `Test avalanche ${uuid().slice(0, 6)}`,
          hazard: 'avalanche',
          startedOn: '2025-09-05', // not after the demo clock's today (2025-09-12)
          description: 'Created by the e2e tests.',
          districtPcodes: ['AF1606', 'AF1508'],
          figures: { killed: 1, injured: 2, families: 30, people: 210, homesDestroyed: 5, homesDamaged: 10 },
          trackedItems: ['SHL-TENT-FAM', 'NFI-BLANKET'],
          status: 'draft',
        });
      expect(created.status).toBe(201);
      slug = created.body.slug;
      expect(created.body.status).toBe('draft');

      const publicList = await http(app).get('/v1/emergencies');
      expect(publicList.body.items.map((e: { slug: string }) => e.slug)).not.toContain(slug);
      expectProblem(await http(app).get(`/v1/emergencies/${slug}`), 404, 'not_found');
      expect((await http(app).get(`/v1/emergencies/${slug}`).set(bearer(nasrin))).status).toBe(200);

      const active = await http(app).patch(`/v1/emergencies/${slug}`).set(bearer(omid)).send({ status: 'active' });
      expect(active.status).toBe(200);
      expect((await http(app).get(`/v1/emergencies/${slug}`)).status).toBe(200);
      // Once public, an emergency never goes back to draft.
      expectProblem(await http(app).patch(`/v1/emergencies/${slug}`).set(bearer(omid)).send({ status: 'draft' }), 409, 'conflict');
    });

    it('updates district figures and the need follows', async () => {
      const put = await http(app)
        .put(`/v1/emergencies/${slug}/districts/AF1606/figures`)
        .set(bearer(nasrin))
        .send({ killed: 0, injured: 0, families: 40, people: 280, homesDestroyed: 12, homesDamaged: 3, source: 'Joint assessment, e2e' });
      expect(put.status).toBe(200);
      const grid = await http(app).get(`/v1/emergencies/${slug}/grid`);
      const row = grid.body.rows.find((r: { districtPcode: string }) => r.districtPcode === 'AF1606');
      expect(grid.body.items.map((i: { code: string }) => i.code)).toEqual(['SHL-TENT-FAM', 'NFI-BLANKET']);
      expect(row.cells[0]).toMatchObject({ itemCode: 'SHL-TENT-FAM', need: 12 });
      expectProblem(await http(app).put(`/v1/emergencies/${slug}/districts/AF0101/figures`).set(bearer(nasrin)).send({ killed: 0, injured: 0, families: 1, people: 1, homesDestroyed: 0, homesDamaged: 0, source: 'x y' }), 404, 'not_found');
    });
  });

  describe('items (four-eyes rule)', () => {
    const code = `TEST-ITEM-${uuid().slice(0, 4).toUpperCase()}`;

    it('creates items as drafts and needs another coordinator to approve them', async () => {
      const created = await http(app)
        .post('/v1/items')
        .set(bearer(nasrin))
        .send({ code, name: 'Test jerrycan', shortName: 'Jerrycan', icon: 'water', sector: 'WASH', unit: 'jerrycan', needRule: 'per_family', needFactor: 2 });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ code, status: 'draft', version: 1 });
      expectProblem(await http(app).get(`/v1/items/${code}/history`), 404, 'not_found');

      expectProblem(await http(app).patch(`/v1/items/${code}`).set(bearer(nasrin)).send({ status: 'approved' }), 403, 'forbidden');
      const approved = await http(app).patch(`/v1/items/${code}`).set(bearer(omid)).send({ status: 'approved' });
      expect(approved.status).toBe(200);
      expect(approved.body.status).toBe('approved');
    });

    it('changes an approved item only through a proposal approved by someone else', async () => {
      expectProblem(await http(app).patch(`/v1/items/${code}`).set(bearer(nasrin)).send({ needFactor: 3 }), 409, 'conflict');
      const proposal = await http(app).post(`/v1/items/${code}/changes`).set(bearer(omid)).send({ needFactor: 3, reason: 'Two jerrycans were not enough in 2025' });
      expect(proposal.status).toBe(201);
      expectProblem(await http(app).post(`/v1/item-changes/${proposal.body.id}/approve`).set(bearer(omid)).send({}), 403, 'forbidden');
      const ok = await http(app).post(`/v1/item-changes/${proposal.body.id}/approve`).set(bearer(nasrin)).send({ note: 'Agreed' });
      expect(ok.status).toBe(200);

      const history = await http(app).get(`/v1/items/${code}/history`);
      expect(history.status).toBe(200);
      // Every recorded change is a version: created (1), approved (2), the proposal (3).
      expect(history.body.item).toEqual({ code, version: 3 });
      expect(history.body.items.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
      expect(history.body.items[0]).toMatchObject({ version: 3, changes: { needFactor: { from: 2, to: 3 } } });
      expect(history.body.items[1]).toMatchObject({ version: 2, changes: { status: { from: 'draft', to: 'approved' } } });
      expect(history.body.proposals).toEqual([]); // proposals are for coordinators only
      const forCoordinator = await http(app).get(`/v1/items/${code}/history`).set(bearer(nasrin));
      expect(forCoordinator.body.proposals).toHaveLength(1);
    });
  });

  describe('registry', () => {
    it('approves a new organisation through its claim, suspends and reinstates it (decision 1)', async () => {
      const email = `apply-${uuid().slice(0, 8)}@example.org`;
      const orgName = `Badakhshan Water Trust ${uuid().slice(0, 4)}`;
      const join = await http(app).post('/v1/auth/join').send({ orgName, orgType: 'national_ngo', contactName: 'Applicant', email, password: `pw-${uuid()}`, provinces: ['AF16'] });
      expect(join.status).toBe(202);
      const applicant = await http(app).post('/v1/auth/join/verify').send({ joinId: join.body.joinId, code: lastCode(app, email) });
      expect(applicant.status).toBe(201);
      expect(applicant.body.user.role).toBe('applicant');
      // A pending organisation is not public (decision 2).
      const pub = await http(app).get(`/v1/organisations?q=${encodeURIComponent(orgName)}`);
      expect(JSON.stringify(pub.body)).not.toContain(orgName);
      const list = await http(app).get(`/v1/registry?status=pending&q=${encodeURIComponent(orgName)}`).set(bearer(nasrin));
      expect(list.status).toBe(200);
      const id = list.body.items[0].id as string;
      expect(list.body.items[0]).toMatchObject({ status: 'pending', aliases: [], reportingQualityPct: null });

      const claims = await http(app).get('/v1/claims').set(bearer(nasrin));
      expect(claims.status).toBe(200);
      const claim = claims.body.items.find((c: { registry: { id: string } }) => c.registry.id === id);
      expect(claim).toMatchObject({ kind: 'new', status: 'pending', applicant: { email }, proposed: { name: orgName } });
      expectProblem(await http(app).get('/v1/claims').set(bearer(farida)), 403, 'forbidden');

      expect((await http(app).post(`/v1/organisations/${id}/approve`).set(bearer(nasrin)).send({})).body.status).toBe('verified');
      expectProblem(await http(app).post(`/v1/organisations/${id}/approve`).set(bearer(nasrin)).send({}), 409, 'conflict');
      // The applicant is now the organisation's administrator.
      const { rows: who } = await db.query<{ role: string; org_id: string | null }>(`SELECT role, org_id FROM users WHERE email = $1`, [email]);
      expect(who[0]).toEqual({ role: 'org_admin', org_id: id });
      expect((await http(app).post(`/v1/organisations/${id}/suspend`).set(bearer(nasrin)).send({ note: 'Reports under review' })).body.status).toBe('suspended');
      expect((await http(app).post(`/v1/organisations/${id}/reinstate`).set(bearer(nasrin)).send({})).body.status).toBe('verified');
    });

    it('lets only an administrator merge an empty duplicate, keeping its name as an alias', async () => {
      const { rows } = await db.query<{ id: string; name: string }>(
        `SELECT o.id, o.name FROM organisations o
          WHERE o.status = 'listed' AND o.merged_into_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM distributions d WHERE d.org_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM pledges p WHERE p.org_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM emergencies e WHERE e.lead_org_id = o.id)
          ORDER BY o.name LIMIT 2`,
      );
      const [dup, target] = rows as [{ id: string; name: string }, { id: string; name: string }];
      expectProblem(await http(app).post(`/v1/organisations/${dup.id}/merge`).set(bearer(nasrin)).send({ intoId: target.id }), 403, 'forbidden');
      expectProblem(await http(app).post(`/v1/organisations/${farida.org!.id}/merge`).set(bearer(admin)).send({ intoId: target.id }), 409, 'conflict');
      const merged = await http(app).post(`/v1/organisations/${dup.id}/merge`).set(bearer(admin)).send({ intoId: target.id });
      expect(merged.status).toBe(200);
      const aliases = await db.query<{ aliases: string[] }>(`SELECT aliases FROM organisations WHERE id = $1`, [target.id]);
      expect(aliases.rows[0]!.aliases).toContain(dup.name);
    });

    it('invites an organisation by email', async () => {
      const res = await http(app).post('/v1/organisations/invitations').set(bearer(omid)).send({ orgName: 'Pamir Mountain Aid', email: 'contact@pamir-aid.example' });
      expect(res.status).toBe(201);
      // Web path (CONTRACT_ISSUES W-28): the sign-in page with the join form.
      expect(res.body.devLink).toBeUndefined();
      expect(lastLink(app, 'contact@pamir-aid.example')).toContain('/sign-in?join=1&org=Pamir%20Mountain%20Aid&email=contact%40pamir-aid.example');
    });

    it('lists hazard suggestions for coordinators', async () => {
      const res = await http(app).get('/v1/hazard-feed/suggestions').set(bearer(nasrin));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.items ?? res.body)).toBe(true);
    });
  });

  describe('assessments', () => {
    it('lets a coordinator accept an assessment, which replaces the figures', async () => {
      const { rows } = await db.query<{ id: string }>(`SELECT id FROM places WHERE district_pcode = 'AF0617' AND confirmed AND merged_into_id IS NULL ORDER BY name LIMIT 1`);
      const body = {
        clientId: uuid(),
        emergencySlug: FLOODS,
        districtPcode: 'AF0617',
        placeId: rows[0]!.id,
        assessedOn: '2025-08-05',
        families: 9,
        homesDestroyed: 4,
        homesDamaged: 5,
        priorityNeeds: ['SHL-TENT-FAM'],
        access: 'on_foot',
        method: 'walk_through',
        confidence: 'high',
      };
      const created = await http(app).post('/v1/assessments').set(bearer(farida)).send(body);
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ status: 'in_review', needPreview: expect.any(Array) });
      expect((await http(app).post('/v1/assessments').set(bearer(farida)).send(body)).status).toBe(200);

      expectProblem(await http(app).get(`/v1/assessments/${created.body.id}`).set(bearer(laila)), 404, 'not_found');
      expectProblem(await http(app).post(`/v1/assessments/${created.body.id}/accept`).set(bearer(farida)).send({}), 403, 'forbidden');

      const before = await http(app).get(`/v1/emergencies/${FLOODS}/districts/AF0617`);
      const tentsBefore = before.body.cells.find((c: { itemCode: string }) => c.itemCode === 'SHL-TENT-FAM').need as number;
      const accepted = await http(app).post(`/v1/assessments/${created.body.id}/accept`).set(bearer(nasrin)).send({});
      expect(accepted.status).toBe(200);
      const after = await http(app).get(`/v1/emergencies/${FLOODS}/districts/AF0617`);
      const tentsAfter = after.body.cells.find((c: { itemCode: string }) => c.itemCode === 'SHL-TENT-FAM').need as number;
      expect(tentsAfter).toBeGreaterThanOrEqual(Math.max(tentsBefore, 4));
      expectProblem(await http(app).post(`/v1/assessments/${created.body.id}/send-back`).set(bearer(nasrin)).send({ questions: 'Why so many?' }), 409, 'conflict');
    });
  });
});
