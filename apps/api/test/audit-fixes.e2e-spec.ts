import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client, type Pool } from 'pg';
import sharp from 'sharp';
import type { Response } from 'supertest';
import { Mailer } from '../src/auth/mailer';
import { migrationUrl } from '../src/config/env';
import { JobsService } from '../src/jobs/jobs.service';
import { BULK_COLUMNS } from '../src/ledger/bulk.service';
import { bearer, createApp, expectProblem, FLOODS, http, KUNAR, lastCode, lastLink, lastMail, Session, signIn, startSignIn, testPool, TINY_PNG, tokenFromLink, USERS, uuid } from './helpers';

/**
 * The audit fixes (docs/audit/FIX_PLAN.md): critical and high findings, the twelve
 * decisions, A-11…A-14, the phone-app review items AND-R-1/2/9/10 and account deletion.
 * Writes go to an emergency this file declares, so the demo grids stay as seeded.
 */
describe('audit fixes', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let jobs: JobsService;
  let farida: Session; // HKRC org_admin
  let hamid: Session; // HKRC member (web)
  let hamidPhone: Session; // HKRC member (Android app)
  let laila: Session; // Northlight member
  let nasrin: Session; // coordinator
  let omid: Session; // coordinator
  let admin: Session; // platform administrator
  let slug: string;
  let places: string[];
  let inside: { lon: number; lat: number };
  const DISTRICT = 'AF1508';

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    jobs = app.get(JobsService);
    // One sign-in at a time per person: a new challenge ends the older ones (decision 4).
    hamid = await signIn(app, USERS.hamid);
    hamidPhone = await signIn(app, USERS.hamid, 'android');
    [farida, laila, nasrin, omid, admin] = await Promise.all([
      signIn(app, USERS.farida),
      signIn(app, USERS.laila),
      signIn(app, USERS.nasrin),
      signIn(app, USERS.omid),
      signIn(app, USERS.admin),
    ]);
    const created = await http(app)
      .post('/v1/emergencies')
      .set(bearer(nasrin))
      .send({
        title: `Audit avalanche ${uuid().slice(0, 6)}`,
        hazard: 'avalanche',
        startedOn: '2025-09-01',
        description: 'Created by the audit-fix e2e tests.',
        districtPcodes: [DISTRICT, 'AF1509'],
        figures: { killed: 0, injured: 0, families: 400, people: 2800, homesDestroyed: 100, homesDamaged: 50 },
        trackedItems: ['SHL-TENT-FAM', 'NFI-BLANKET'],
        status: 'active',
      });
    if (created.status !== 201) throw new Error(`emergency: ${created.status} ${JSON.stringify(created.body)}`);
    slug = created.body.slug;
    for (const pcode of [DISTRICT, 'AF1509']) {
      const put = await http(app)
        .put(`/v1/emergencies/${slug}/districts/${pcode}/figures`)
        .set(bearer(nasrin))
        .send({ killed: 0, injured: 0, families: 400, people: 2800, homesDestroyed: 100, homesDamaged: 50, source: 'Audit e2e' });
      if (put.status !== 200) throw new Error(`figures: ${put.status} ${JSON.stringify(put.body)}`);
    }
    places = (
      await db.query<{ id: string }>(
        `SELECT id FROM places WHERE district_pcode = $1 AND confirmed AND merged_into_id IS NULL AND removed_at IS NULL ORDER BY name, id LIMIT 3`,
        [DISTRICT],
      )
    ).rows.map((r) => r.id);
    inside = (
      await db.query<{ lon: number; lat: number }>(
        `SELECT ST_X(p) AS lon, ST_Y(p) AS lat FROM (SELECT ST_PointOnSurface(geom) AS p FROM districts WHERE pcode = $1) s`,
        [DISTRICT],
      )
    ).rows[0]!;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  let day = 0;
  /** Deliveries in this file's emergency; each one differs so none looks like a duplicate. */
  const delivery = (over: Record<string, unknown> = {}) => {
    day += 1;
    return {
      clientId: uuid(),
      emergencySlug: slug,
      districtPcode: DISTRICT,
      placeId: null,
      deliveredOn: `2025-09-${String(1 + (day % 12)).padStart(2, '0')}`,
      householdsReached: 2 + day,
      lines: [{ itemCode: 'NFI-BLANKET', quantity: 1 + day }],
      confirmDuplicate: true,
      ...over,
    };
  };
  const pledge = (quantity: number, over: Record<string, unknown> = {}) => ({
    clientId: uuid(),
    emergencySlug: slug,
    districtPcode: DISTRICT,
    lines: [{ itemCode: 'NFI-BLANKET', quantity }],
    ...over,
  });
  const record = async (s: Session, over: Record<string, unknown> = {}) => {
    const res = await http(app).post('/v1/distributions').set(bearer(s)).send(delivery(over));
    if (res.status !== 201) throw new Error(`delivery: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body as { id: string; reference: string; version: number; level: number; status: string };
  };
  const upload = (s: Session, file: Buffer, fields: Record<string, string> = {}, name = 'photo.png', type = 'image/png') => {
    const req = http(app).post('/v1/uploads').set(bearer(s)).field('kind', fields.kind ?? 'photo').field('clientId', uuid());
    for (const [k, v] of Object.entries(fields)) if (k !== 'kind') req.field(k, v);
    return req.attach('file', file, { filename: name, contentType: type });
  };
  const binary = (req: ReturnType<ReturnType<typeof http>['get']>) =>
    req.buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
  const userId = async (email: string): Promise<string> => (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email])).rows[0]!.id;
  const auditCount = async (action: string, entityId: string): Promise<number> =>
    (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = $1 AND entity_id = $2`, [action, entityId])).rows[0]!.n;
  const notified = async (email: string, kind: string): Promise<number> =>
    (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.kind = $2`, [email, kind]))
      .rows[0]!.n;

  /**
   * Each application comes "through the BFF" from its own address: applications are
   * limited to 10 per address a day, and every test request comes from 127.0.0.1.
   */
  let visitor = 0;
  const viaBff = (): Record<string, string> => ({ 'X-Forwarded-For': `198.51.100.${(visitor += 1) % 250}`, 'X-RL-Proxy-Secret': process.env.TRUSTED_PROXY_SECRET! });

  async function joinApplicant(over: Record<string, unknown> = {}): Promise<{ email: string; password: string; session: Session }> {
    const email = `aud-${uuid().slice(0, 8)}@example.org`;
    const password = `pw-${uuid()}`;
    const res = await http(app)
      .post('/v1/auth/join')
      .set(viaBff())
      .send({ orgName: `Audit Relief ${uuid().slice(0, 6)}`, orgType: 'national_ngo', contactName: 'Audit Applicant', email, password, provinces: ['AF15'], ...over });
    if (res.status !== 202) throw new Error(`join: ${res.status} ${JSON.stringify(res.body)}`);
    const v = await http(app).post('/v1/auth/join/verify').send({ joinId: res.body.joinId, code: lastCode(app, email) });
    if (v.status !== 201) throw new Error(`join/verify: ${v.status} ${JSON.stringify(v.body)}`);
    return { email, password, session: v.body as Session };
  }

  async function signInWith(email: string, password: string, client: 'web' | 'ios' | 'android' = 'web'): Promise<Session> {
    const { challengeId, devCode } = await startSignIn(app, email, password);
    const res = await http(app).post('/v1/auth/verify').send({ challengeId, code: devCode, client });
    if (res.status !== 200) throw new Error(`verify: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body as Session;
  }

  // -------------------------------------------------------------------------
  describe('sign-in and accounts', () => {
    it('counts wrong codes per account across challenges; a new challenge ends the older ones (decision 4, SEC-4)', async () => {
      const acct = await joinApplicant();
      const wrong = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
      const a = await startSignIn(app, acct.email, acct.password);
      for (let i = 0; i < 3; i++) expectProblem(await http(app).post('/v1/auth/verify').send({ challengeId: a.challengeId, code: wrong(a.devCode) }), 401, 'code_invalid');
      const b = await startSignIn(app, acct.email, acct.password);
      // The first challenge died when the second started, even with its right code.
      expectProblem(await http(app).post('/v1/auth/verify').send({ challengeId: a.challengeId, code: a.devCode }), 401, 'code_invalid');
      const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM auth_failures WHERE user_id = $1`, [await userId(acct.email)]);
      expect(rows[0]!.n).toBeGreaterThanOrEqual(3);
      let last: Response | null = null;
      for (let i = 0; i < 2; i++) last = await http(app).post('/v1/auth/verify').send({ challengeId: b.challengeId, code: wrong(b.devCode) });
      expectProblem(last!, 429, 'rate_limited');
      expect([401, 429]).toContain((await http(app).post('/v1/auth/verify').send({ challengeId: b.challengeId, code: b.devCode })).status);
      expect(await auditCount('auth.signin_paused', await userId(acct.email))).toBe(1);
    });

    it('join: the code comes first, an existing address gets the same answer, nothing is created before the code (decision 2, SEC-6, SEC-7)', async () => {
      const body = (email: string) => ({ orgName: `Probe ${uuid().slice(0, 6)}`, orgType: 'national_ngo', contactName: 'Probe', email, password: `pw-${uuid()}`, provinces: ['AF15'] });
      const fresh = `probe-${uuid().slice(0, 8)}@example.org`;
      const known = await http(app).post('/v1/auth/join').set(viaBff()).send(body(USERS.hamid));
      const unknown = await http(app).post('/v1/auth/join').set(viaBff()).send(body(fresh));
      expect([known.status, unknown.status]).toEqual([202, 202]);
      expect(Object.keys(known.body).sort()).toEqual(Object.keys(unknown.body).sort());
      expect(known.body.devCode).toBeUndefined();
      expect(lastMail(app, USERS.hamid).subject).toBe('Someone tried to join ReliefLedger with your email');
      expect(lastMail(app, USERS.hamid).text).not.toMatch(/\b\d{6}\b/);
      expect((await db.query(`SELECT 1 FROM users WHERE email = $1`, [fresh])).rowCount).toBe(0);
      // The existing account's application cannot be completed: there is no code for it.
      expectProblem(await http(app).post('/v1/auth/join/verify').send({ joinId: known.body.joinId, code: '123456' }), 401);
      const wrongCode = String((Number(lastCode(app, fresh)) + 1) % 1_000_000).padStart(6, '0');
      expectProblem(await http(app).post('/v1/auth/join/verify').send({ joinId: unknown.body.joinId, code: wrongCode }), 401);
      const ok = await http(app).post('/v1/auth/join/verify').send({ joinId: unknown.body.joinId, code: lastCode(app, fresh) });
      expect(ok.status).toBe(201);
      expect(ok.body.user.role).toBe('applicant');
      // An applicant has no organisation rights.
      expectProblem(await http(app).post('/v1/distributions').set(bearer(ok.body)).send(delivery()), 403, 'forbidden');
    });

    it('claims a listed organisation without touching its record; approval copies only accepted fields (decision 1, SEC-1)', async () => {
      const { rows } = await db.query<{ id: string; slug: string; name: string; website: string | null }>(
        `SELECT o.id, o.slug, o.name, o.website FROM organisations o
          WHERE o.status = 'listed' AND o.merged_into_id IS NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM org_claims c WHERE c.org_id = o.id) ORDER BY o.name LIMIT 2`,
      );
      const [target, other] = rows as [{ id: string; slug: string; name: string; website: string | null }, { id: string; slug: string; name: string; website: string | null }];
      const a = await joinApplicant({ existingOrgId: target.id, orgName: 'Hijacked Name Ltd', website: 'https://claimed.example' });
      const after = await db.query<{ name: string; website: string | null; status: string }>(`SELECT name, website, status FROM organisations WHERE id = $1`, [target.id]);
      expect(after.rows[0]).toEqual({ name: target.name, website: target.website, status: 'listed' });
      expect(a.session.user.role).toBe('applicant');

      // A second application for the same organisation waits behind the first (one pending claim per organisation).
      const second = await http(app)
        .post('/v1/auth/join')
        .set(viaBff())
        .send({ orgName: 'Second', orgType: 'national_ngo', contactName: 'Second', email: `second-${uuid().slice(0, 8)}@example.org`, password: `pw-${uuid()}`, provinces: ['AF15'], existingOrgId: target.id });
      expect([202, 409]).toContain(second.status);

      const claims = await http(app).get('/v1/claims').set(bearer(nasrin));
      const claim = claims.body.items.find((c: { registry: { id: string } | null }) => c.registry?.id === target.id);
      expect(claim).toMatchObject({ kind: 'existing', proposed: { name: 'Hijacked Name Ltd', website: 'https://claimed.example' } });
      const approved = await http(app).post(`/v1/claims/${claim.id}/approve`).set(bearer(nasrin)).send({ acceptedFields: ['website'] });
      expect(approved.status).toBe(200);
      const final = await db.query<{ name: string; website: string | null; status: string }>(`SELECT name, website, status FROM organisations WHERE id = $1`, [target.id]);
      expect(final.rows[0]).toEqual({ name: target.name, website: 'https://claimed.example', status: 'verified' });
      const who = await db.query<{ role: string; org_id: string }>(`SELECT role, org_id FROM users WHERE email = $1`, [a.email]);
      expect(who.rows[0]).toEqual({ role: 'org_admin', org_id: target.id });
      expect(await auditCount('organisation.claim_approved', claim.id)).toBe(1);

      // An organisation that has an administrator cannot be claimed again.
      expectProblem(
        await http(app)
          .post('/v1/auth/join')
          .set(viaBff())
          .send({ orgName: 'Again', orgType: 'national_ngo', contactName: 'Again', email: `again-${uuid().slice(0, 8)}@example.org`, password: `pw-${uuid()}`, provinces: ['AF15'], existingOrgId: target.id }),
        409,
      );

      // Rejection removes the applicant's account and the claim; the listed record is untouched.
      const r = await joinApplicant({ existingOrgId: other.id, orgName: 'Not Them' });
      const list = await http(app).get('/v1/claims').set(bearer(omid));
      const rc = list.body.items.find((c: { registry: { id: string } | null }) => c.registry?.id === other.id);
      expect((await http(app).post(`/v1/claims/${rc.id}/reject`).set(bearer(omid)).send({ reason: 'Not this organisation' })).status).toBe(200);
      expect((await db.query(`SELECT 1 FROM users WHERE email = $1`, [r.email])).rowCount).toBe(0);
      expect((await db.query(`SELECT 1 FROM org_claims WHERE id = $1`, [rc.id])).rowCount).toBe(0);
      expect((await db.query<{ name: string }>(`SELECT name FROM organisations WHERE id = $1`, [other.id])).rows[0]!.name).toBe(other.name);
    });

    it('needs a sign-in within 15 minutes for coordinator decisions (SEC-28)', async () => {
      const s = await signIn(app, USERS.omid);
      await db.query(`UPDATE refresh_tokens SET authenticated_at = now() - interval '20 minutes' WHERE user_id = $1`, [await userId(USERS.omid)]);
      expectProblem(await http(app).post(`/v1/item-changes/${uuid()}/approve`).set(bearer(s)).send({}), 403, 'reauth_required');
      expectProblem(await http(app).post(`/v1/organisations/${uuid()}/suspend`).set(bearer(s)).send({ note: 'x y z' }), 403, 'reauth_required');
      // Reading still works; a fresh sign-in allows the action again (here: 404, the change does not exist).
      expect((await http(app).get('/v1/claims').set(bearer(s))).status).toBe(200);
      omid = await signIn(app, USERS.omid);
      expectProblem(await http(app).post(`/v1/item-changes/${uuid()}/approve`).set(bearer(omid)).send({}), 404, 'not_found');
    });

    it('puts reset tokens in the link fragment; a reset ends the other open links and every session (SEC-15, SEC-16)', async () => {
      const a = await joinApplicant();
      expect((await http(app).post('/v1/auth/forgot').send({ email: a.email })).status).toBe(202);
      const first = tokenFromLink(lastLink(app, a.email));
      expect((await http(app).post('/v1/auth/forgot').send({ email: a.email })).status).toBe(202);
      const second = tokenFromLink(lastLink(app, a.email));
      expect(second).not.toBe(first);
      // An easy password is refused and the link stays usable.
      expectProblem(await http(app).post('/v1/auth/reset').send({ token: second, password: 'Password2025!' }), 400, 'validation');
      const next = `pw-${uuid()}`;
      expect((await http(app).post('/v1/auth/reset').send({ token: second, password: next })).status).toBe(204);
      // The account's other link no longer works.
      expectProblem(await http(app).post('/v1/auth/reset').send({ token: first, password: `pw-${uuid()}` }), 400, 'validation');
      expectProblem(await http(app).post('/v1/auth/refresh').send({ refreshToken: a.session.refreshToken }), 401);
      expect((await signInWith(a.email, next)).user.email).toBe(a.email);
    });

    it('ends a session 90 days after its sign-in whatever the refreshes (SEC-14)', async () => {
      // Fresh accounts here: each person may start only 10 sign-ins an hour.
      const acct = await joinApplicant();
      const s = await signInWith(acct.email, acct.password, 'android');
      const fresh = await http(app).post('/v1/auth/refresh').send({ refreshToken: s.refreshToken });
      expect(fresh.status).toBe(200);
      await db.query(
        `UPDATE refresh_tokens SET session_expires_at = now() - interval '1 minute'
          WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE replaced_by IS NOT NULL AND user_id = $1 ORDER BY created_at DESC LIMIT 1)`,
        [await userId(acct.email)],
      );
      expectProblem(await http(app).post('/v1/auth/refresh').send({ refreshToken: fresh.body.refreshToken }), 401, 'unauthenticated');
      expectProblem(await http(app).get('/v1/me').set(bearer(fresh.body)), 401, 'unauthenticated');
    });

    it('uses the forwarded address only with the BFF secret (decision 5)', async () => {
      const acct = await joinApplicant();
      const id = await userId(acct.email);
      const login = async (headers: Record<string, string>) => {
        const l = await http(app).post('/v1/auth/login').set(headers).send({ email: acct.email, password: acct.password });
        expect(l.status).toBe(200);
        const v = await http(app).post('/v1/auth/verify').set(headers).send({ challengeId: l.body.challengeId, code: lastCode(app, acct.email) });
        expect(v.status).toBe(200);
        return (await db.query<{ ip: string | null }>(`SELECT host(ip) AS ip FROM audit_log WHERE action = 'auth.signed_in' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0]!.ip;
      };
      const spoofed = await login({ 'X-Forwarded-For': '203.0.113.7' });
      expect(spoofed ?? '').not.toMatch(/^203\.0\.113\./);
      const viaBff = await login({ 'X-Forwarded-For': '198.51.100.23', 'X-RL-Proxy-Secret': process.env.TRUSTED_PROXY_SECRET! });
      expect(viaBff).toMatch(/^198\.51\.100\./);
      // A host between the BFF and the API (Vercel) rewrites X-Forwarded-For; the BFF's own header still names the visitor.
      const secret = { 'X-RL-Proxy-Secret': process.env.TRUSTED_PROXY_SECRET! };
      expect(await login({ 'X-Forwarded-For': '192.0.2.50', 'X-RL-Client-IP': '198.51.100.77', ...secret })).toMatch(/^198\.51\.100\./);
      // Without the secret the header is a visitor's claim and is ignored; with it, a value that is not an address falls back.
      expect((await login({ 'X-RL-Client-IP': '203.0.113.9' })) ?? '').not.toMatch(/^203\.0\.113\./);
      expect(await login({ 'X-Forwarded-For': '198.51.100.24', 'X-RL-Client-IP': 'not-an-address', ...secret })).toMatch(/^198\.51\.100\./);
    });

    it("counts the web server's page reads in a budget of their own, apart from visitors", async () => {
      const secret = { 'X-RL-Proxy-Secret': process.env.TRUSTED_PROXY_SECRET! };
      const limitOf = async (headers: Record<string, string>) => {
        const r = await http(app).get('/v1/meta').set(headers);
        expect(r.status).toBe(200);
        return { limit: Number(r.headers['ratelimit-limit']), remaining: Number(r.headers['ratelimit-remaining']) };
      };
      const web = Number(process.env.RATE_LIMIT_WEB_PER_MIN);
      const visitor = Number(process.env.RATE_LIMIT_DEFAULT_PER_MIN);
      expect(web).not.toBe(visitor);
      // The secret and no visitor: a page read.
      const first = await limitOf(secret);
      expect(first.limit).toBe(web);
      expect((await limitOf(secret)).remaining).toBe(first.remaining - 1);
      // A visitor's call passed on by the web server is counted per visitor, and so is anyone without the secret.
      const named = await limitOf({ ...secret, 'X-RL-Client-IP': '198.51.100.201' });
      expect(named.limit).toBe(visitor);
      expect(named.remaining).toBe(visitor - 1);
      expect((await limitOf({ 'X-RL-Proxy-Secret': 'not-the-secret-0123456789abcdefghijklmnop' })).limit).toBe(visitor);
      expect((await limitOf({})).limit).toBe(visitor);
      // Neither of them used up the page-read budget.
      expect((await limitOf(secret)).remaining).toBe(first.remaining - 2);
    });

    it('keeps the history tables append-only for the application role and the owner (decision 9, DB-4)', async () => {
      const denied = async (sql: string) => {
        await expect(db.query(sql)).rejects.toMatchObject({ code: '42501' });
      };
      await denied(`UPDATE audit_log SET action = action WHERE id = (SELECT min(id) FROM audit_log)`);
      await denied(`DELETE FROM audit_log WHERE id = (SELECT min(id) FROM audit_log)`);
      await denied(`DELETE FROM distribution_events WHERE id = (SELECT min(id) FROM distribution_events)`);
      await denied(`UPDATE pledge_events SET action = action WHERE false`);
      await denied(`TRUNCATE item_history`);
      const owner = new Client({ connectionString: migrationUrl(true) });
      await owner.connect();
      try {
        await expect(owner.query(`UPDATE audit_log SET action = action WHERE id = (SELECT min(id) FROM audit_log)`)).rejects.toThrow(/append-only/);
        await expect(owner.query(`DELETE FROM distribution_events WHERE id = (SELECT min(id) FROM distribution_events)`)).rejects.toThrow(/append-only/);
      } finally {
        await owner.end();
      }
      // Sign-ins are audited (SEC-11).
      expect(await auditCount('auth.signed_in', await userId(USERS.nasrin))).toBeGreaterThan(0);
    });
  });

  // -------------------------------------------------------------------------
  describe('evidence and public data', () => {
    it('re-encodes photos: no EXIF, at most 2560 px; more than 40 megapixels is refused (decision 6, SEC-8, SEC-21)', async () => {
      const jpeg = await sharp({ create: { width: 3000, height: 40, channels: 3, background: '#557799' } })
        .jpeg()
        .withExif({ IFD0: { Artist: 'secret-artist-name', Copyright: 'secret-copyright' } })
        .toBuffer();
      expect(jpeg.includes(Buffer.from('secret-artist-name'))).toBe(true);
      const up = await upload(hamid, jpeg, {}, 'wide.jpg', 'image/jpeg');
      expect(up.status).toBe(201);
      const file = await binary(http(app).get(`/v1/uploads/${up.body.id}`).set(bearer(hamid)));
      expect(file.status).toBe(200);
      const stored = file.body as Buffer;
      expect(stored.includes(Buffer.from('secret-artist-name'))).toBe(false);
      const meta = await sharp(stored).metadata();
      expect(meta.exif).toBeUndefined();
      expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(2560);

      const huge = await sharp({ create: { width: 7000, height: 6000, channels: 3, background: '#000000' } }).png({ compressionLevel: 9 }).toBuffer();
      expectProblem(await upload(hamid, huge, {}, 'huge.png'), 400, 'validation');
    });

    it('serves signed lists as attachments in a sandbox; coordinators see evidence only on submitted records; downloads are audited (decision 6, SEC-12)', async () => {
      const pdf = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n', 'latin1');
      const list = await upload(hamid, pdf, { kind: 'signed_list' }, 'list.pdf', 'application/pdf');
      expect(list.status).toBe(201);
      const own = await http(app).get(`/v1/uploads/${list.body.id}`).set(bearer(hamid));
      expect(own.status).toBe(200);
      expect(own.headers['content-disposition']).toMatch(/^attachment;/);
      expect(own.headers['content-security-policy']).toMatch(/sandbox/);
      expectProblem(await http(app).get(`/v1/uploads/${list.body.id}`).set(bearer(nasrin)), 404, 'not_found');

      // A member's entry waiting for the administrator's approval is internal to the organisation.
      const waiting = await record(hamid, { signedListUploadId: list.body.id, submitForApproval: true });
      expect(waiting.status).toBe('pending_approval');
      expectProblem(await http(app).get(`/v1/distributions/${waiting.id}`).set(bearer(nasrin)), 404, 'not_found');
      expectProblem(await http(app).get(`/v1/uploads/${list.body.id}`).set(bearer(nasrin)), 404, 'not_found');
      expect((await http(app).post(`/v1/distributions/${waiting.id}/approve`).set(bearer(farida)).send({})).status).toBe(200);
      expect((await http(app).get(`/v1/uploads/${list.body.id}`).set(bearer(nasrin))).status).toBe(200);
      const { rows } = await db.query<{ actor: string }>(`SELECT actor_user_id::text AS actor FROM audit_log WHERE action = 'upload.download' AND entity_id = $1`, [list.body.id]);
      expect(rows.map((r) => r.actor)).toEqual(expect.arrayContaining([await userId(USERS.nasrin)]));
    });

    it('publishes rounded points of confirmed villages, the recording day and families only (decision 7, SEC-9)', async () => {
      const res = await http(app).get(`/v1/emergencies/${KUNAR}/activity?limit=100`);
      expect(res.status).toBe(200);
      const deliveries = (res.body.items as { kind: string; distribution?: unknown }[]).filter((i) => i.kind === 'distribution').map((i) => i.distribution);
      expect(deliveries.length).toBeGreaterThan(10);
      for (const d of deliveries as { place: { lon: number | null; lat: number | null; confirmed: boolean } | null; recordedAt: string; reached: Record<string, number | null> }[]) {
        expect(d.recordedAt).toMatch(/T00:00:00(\.000)?Z$|T19:30:00(\.000)?Z$/);
        expect(d.reached).toMatchObject({ women: null, men: null, girls: null, boys: null, femaleHeadedFamilies: null, peopleWithDisabilities: null });
        if (!d.place) continue;
        if (!d.place.confirmed) expect([d.place.lon, d.place.lat]).toEqual([null, null]);
        for (const v of [d.place.lon, d.place.lat]) if (v !== null) expect(Math.round(v * 100) / 100).toBe(v);
      }
    });

    it('gives level 2 only for a position from EXIF or the phone app; checks recordedAt (decision 8, SEC-13)', async () => {
      const at = { lon: String(inside.lon), lat: String(inside.lat) };
      expectProblem(await upload(hamid, TINY_PNG, { ...at, gpsSource: 'device' }), 400, 'validation');
      const typed = await upload(hamid, TINY_PNG, at);
      expect(typed.status).toBe(201);
      expect(typed.body.gpsSource).toBe('client');
      const fromApp = await upload(hamidPhone, TINY_PNG, { ...at, gpsSource: 'device' });
      expect(fromApp.status).toBe(201);
      expect(fromApp.body.gpsSource).toBe('device');

      const web = await record(hamid, { photoUploadIds: [typed.body.id] });
      const phone = await record(hamidPhone, { photoUploadIds: [fromApp.body.id] });
      expect(web.level).toBeLessThan(2);
      expect(phone.level).toBe(2);
      const queue = await http(app).get(`/v1/verification/queue?emergency=${slug}&limit=100`).set(bearer(nasrin));
      expect(queue.status).toBe(200);
      const row = JSON.stringify(queue.body);
      expect(row).toContain('"gpsSource":"device"');

      // Before the emergency started is refused; a clock ahead of the server is not (next test).
      const early = await http(app).post('/v1/distributions').set(bearer(hamid)).send(delivery({ recordedAt: '2025-08-01T08:00:00Z' }));
      expectProblem(early, 400, 'validation');
      expect(early.body.errors.map((e: { field: string }) => e.field)).toContain('recordedAt');
    });

    it('takes entries from phones whose clock runs ahead: recordedAt becomes the receive time, the queue shows clockSkew (2026-11-20)', async () => {
      type Entry = { id: string; recordedAt: string; receivedAt: string; clockSkew: boolean; deviceRecordedAt: string | null; checks?: { clockSkew: boolean } };
      const queueEntry = async (id: string): Promise<Entry | undefined> => {
        let cursor: string | null = null;
        do {
          const page = await http(app)
            .get('/v1/verification/queue')
            .query({ emergency: slug, limit: 100, ...(cursor ? { cursor } : {}) })
            .set(bearer(nasrin));
          expect(page.status).toBe(200);
          const hit = (page.body.items as Entry[]).find((x) => x.id === id);
          if (hit) return hit;
          cursor = page.body.nextCursor as string | null;
        } while (cursor);
        return undefined;
      };

      // Two days ahead: accepted, dated when the server received it, the device's time kept, flagged.
      const twoDaysAhead = new Date(Date.now() + 2 * 86_400_000).toISOString();
      const body = delivery({ recordedAt: twoDaysAhead, recordedOffline: true });
      const sent = Date.now();
      const ahead = await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send(body);
      expect(ahead.status).toBe(201);
      const a = ahead.body as Entry;
      expect(a.clockSkew).toBe(true);
      expect(a.recordedAt).toBe(a.receivedAt);
      expect(Date.parse(a.deviceRecordedAt!)).toBe(Date.parse(twoDaysAhead));
      // The database and the tests share this machine's clock.
      expect(Math.abs(Date.parse(a.receivedAt) - sent)).toBeLessThan(60_000);
      const stored = await db.query<{ recorded_at: Date; created_at: Date; device_recorded_at: Date; clock_skew: boolean }>(
        `SELECT recorded_at, created_at, device_recorded_at, clock_skew FROM distributions WHERE id = $1`,
        [a.id],
      );
      expect(stored.rows[0]!.recorded_at.getTime()).toBe(stored.rows[0]!.created_at.getTime());
      expect(stored.rows[0]!.clock_skew).toBe(true);
      // A retry of the same request is the same record.
      const retry = await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send(body);
      expect(retry.status).toBe(200);
      expect(retry.body).toMatchObject({ id: a.id, clockSkew: true, recordedAt: a.recordedAt });

      // A minute ahead: also dated at the receive time, but within the 5-minute tolerance, so not flagged.
      const minuteAhead = new Date(Date.now() + 60_000).toISOString();
      const small = (await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send(delivery({ recordedAt: minuteAhead }))).body as Entry;
      expect(small).toMatchObject({ clockSkew: false });
      expect(small.recordedAt).toBe(small.receivedAt);
      expect(Date.parse(small.deviceRecordedAt!)).toBe(Date.parse(minuteAhead));

      // A device time in the past is kept as sent.
      const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
      const normal = (await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send(delivery({ recordedAt: hourAgo }))).body as Entry;
      expect(normal).toMatchObject({ clockSkew: false, deviceRecordedAt: null });
      expect(Date.parse(normal.recordedAt)).toBe(Date.parse(hourAgo));
      expect(Date.parse(normal.receivedAt)).toBeGreaterThan(Date.parse(normal.recordedAt));

      // The verification queue shows the flag.
      expect(await queueEntry(a.id)).toMatchObject({ clockSkew: true, checks: { clockSkew: true } });
      expect(await queueEntry(small.id)).toMatchObject({ clockSkew: false, checks: { clockSkew: false } });
      expect(await queueEntry(normal.id)).toMatchObject({ clockSkew: false, checks: { clockSkew: false } });
      // The organisation sees it on its own record; the public record does not carry it.
      expect((await http(app).get(`/v1/distributions/${a.id}`).set(bearer(farida))).body).toMatchObject({ clockSkew: true, deviceRecordedAt: a.deviceRecordedAt });
      const feed = await http(app).get(`/v1/emergencies/${slug}/activity?limit=100`);
      expect(feed.status).toBe(200);
      const pub = (feed.body.items as { distribution?: Record<string, unknown> }[]).find((i) => i.distribution?.id === a.id)?.distribution;
      expect(pub).toBeDefined();
      for (const key of ['clockSkew', 'deviceRecordedAt', 'receivedAt']) expect(pub).not.toHaveProperty(key);
    });

    it('accepts a delivery date one day after the application\'s today, not two (2026-11-20)', async () => {
      // The demo clock reads 2025-09-12 in the tests.
      const tomorrow = await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send(delivery({ deliveredOn: '2025-09-13' }));
      expect(tomorrow.status).toBe(201);
      expect(tomorrow.body.deliveredOn).toBe('2025-09-13');
      const later = await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send(delivery({ deliveredOn: '2025-09-14' }));
      expectProblem(later, 400, 'validation');
      expect(later.body.errors).toContainEqual({ field: 'deliveredOn', message: 'The delivery date cannot be in the future.' });
      // A correction is held to the same rule.
      const patched = await http(app)
        .patch(`/v1/distributions/${tomorrow.body.id}`)
        .set(bearer(hamidPhone))
        .send({ deliveredOn: '2025-09-14', version: tomorrow.body.version });
      expectProblem(patched, 400, 'validation');
    });
  });

  // -------------------------------------------------------------------------
  describe('ledger history, sync and lists', () => {
    it('sends rows committed late on the next sync: the watermark trails the clock by 60 s (DB-1)', async () => {
      const first = await http(app).get(`/v1/sync/bootstrap?emergency=${slug}`).set(bearer(hamid));
      expect(first.status).toBe(200);
      const mark = first.body.serverTime as string;
      expect(mark).toMatch(/\.\d{6}Z$/);
      expect(Date.now() - Date.parse(mark)).toBeGreaterThanOrEqual(55_000);
      const p = await http(app).post('/v1/places').set(bearer(hamid)).send({ clientId: uuid(), districtPcode: DISTRICT, name: `Late ${uuid().slice(0, 8)}` });
      expect(p.status).toBe(201);
      // As if its transaction began before the first sync and committed after it.
      await db.query(`UPDATE places SET updated_at = $2::timestamptz + interval '30 seconds' WHERE id = $1`, [p.body.id, mark]);
      const next = await http(app).get(`/v1/sync/bootstrap?emergency=${slug}&since=${encodeURIComponent(mark)}`).set(bearer(hamid));
      expect(next.status).toBe(200);
      expect(next.body.places.map((x: { id: string }) => x.id)).toContain(p.body.id);
    });

    it('pages pledges by the full timestamp: rows in the same millisecond are not skipped (DB-2)', async () => {
      const made = await Promise.all([1, 2, 3].map(() => http(app).post('/v1/pledges').set(bearer(farida)).send(pledge(1))));
      const ids = made.map((r) => {
        expect(r.status).toBe(201);
        return r.body.items[0].id as string;
      });
      await db.query(
        `UPDATE pledges SET created_at = '2030-01-01T00:00:00.123Z'::timestamptz + (array_position($1::uuid[], id) * interval '1 microsecond') WHERE id = ANY($1::uuid[])`,
        [ids],
      );
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 5; i++) {
        const page: Response = await http(app)
          .get(`/v1/pledges?emergency=${slug}&mine=true&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
          .set(bearer(farida));
        expect(page.status).toBe(200);
        seen.push(...page.body.items.map((x: { id: string }) => x.id));
        cursor = page.body.nextCursor;
        if (!cursor || seen.length >= 3) break;
      }
      expect(seen.slice(0, 3).sort()).toEqual([...ids].sort());
    });

    it('records every change of a pledge; a withdrawn pledge names who withdrew it (DB-3, A-11)', async () => {
      const made = await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge(4));
      expect(made.status).toBe(201);
      const id = made.body.items[0].id as string;
      expect((await http(app).patch(`/v1/pledges/${id}`).set(bearer(farida)).send({ quantity: 3 })).status).toBe(200);
      expect((await http(app).patch(`/v1/pledges/${id}`).set(bearer(farida)).send({ status: 'withdrawn', reason: 'Stock went to Kunar' })).status).toBe(200);
      const events = await db.query<{ action: string }>(`SELECT action FROM pledge_events WHERE pledge_id = $1 ORDER BY at, id`, [id]);
      expect(events.rows.map((e) => e.action)).toEqual(['created', 'edited', 'withdrawn']);
      expect(await auditCount('pledge.withdraw', id)).toBe(1);
      const res = await http(app)
        .post('/v1/distributions')
        .set(bearer(farida))
        .send(delivery({ lines: [{ itemCode: 'NFI-BLANKET', quantity: 2, pledgeId: id }] }));
      expectProblem(res, 409, 'conflict');
      expect(res.body.errors[0]).toMatchObject({ reason: 'withdrawn', withdrawnBy: 'Farida Noori', withdrawnAt: expect.any(String) });
    });

    it('touches a pledge when a delivery counts against it (A-13)', async () => {
      const made = await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge(6));
      const id = made.body.items[0].id as string;
      await db.query(`UPDATE pledges SET updated_at = now() - interval '1 hour' WHERE id = $1`, [id]);
      const before = (await db.query<{ t: Date }>(`SELECT updated_at AS t FROM pledges WHERE id = $1`, [id])).rows[0]!.t;
      await record(farida, { lines: [{ itemCode: 'NFI-BLANKET', quantity: 2, pledgeId: id }] });
      const after = (await db.query<{ t: Date }>(`SELECT updated_at AS t FROM pledges WHERE id = $1`, [id])).rows[0]!.t;
      expect(after.getTime()).toBeGreaterThan(before.getTime());
    });

    it('never shows a village missing more than its district (A-14)', async () => {
      for (const em of [KUNAR, FLOODS]) {
        const res = await http(app).get(`/v1/sync/bootstrap?emergency=${em}`).set(bearer(nasrin));
        expect(res.status).toBe(200);
        const district = new Map<string, number>();
        for (const r of res.body.districts as { districtPcode: string; cells: { itemCode: string; missing: number }[] }[]) {
          for (const c of r.cells) district.set(`${r.districtPcode}|${c.itemCode}`, c.missing);
        }
        for (const p of res.body.placeFigures as { districtPcode: string; cells: { itemCode: string; missing: number }[] }[]) {
          for (const c of p.cells) expect(c.missing).toBeLessThanOrEqual(district.get(`${p.districtPcode}|${c.itemCode}`) ?? Infinity);
        }
      }
    });

    it('shows the demo clock and the demo flag (decisions 10 and 11)', async () => {
      const meta = await http(app).get('/v1/meta');
      expect(meta.body).toMatchObject({ asOf: '2025-09-12', demoClock: true, maxUploadMb: 8 });
      expect((await http(app).get(`/v1/emergencies/${KUNAR}`)).body.demo).toBe(true);
      expect((await http(app).get(`/v1/emergencies/${slug}`)).body.demo).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  describe('phone-app review (AND-R-1, AND-R-9, AND-R-10)', () => {
    it('AND-R-1: a retry that only adds evidence returns the stored record and attaches it; other changes are 409', async () => {
      const body = delivery();
      const first = await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send(body);
      expect(first.status).toBe(201);
      const photo = await upload(hamidPhone, TINY_PNG);
      const again = await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send({ ...body, photoUploadIds: [photo.body.id] });
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(first.body.id);
      const stored = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM uploads WHERE distribution_id = $1`, [first.body.id]);
      expect(stored.rows[0]!.n).toBe(1);
      const changed = await http(app).post('/v1/distributions').set(bearer(hamidPhone)).send({ ...body, householdsReached: body.householdsReached + 1 });
      expectProblem(changed, 409, 'client_id_reused');
      expect(changed.body.existing).toEqual({ id: first.body.id, reference: first.body.reference });
    });

    it('AND-R-9: adds evidence to a verified entry; the level only goes up; audited; coordinators told', async () => {
      const d = await record(hamid);
      expect((await http(app).post(`/v1/distributions/${d.id}/verify`).set(bearer(nasrin)).send({})).status).toBe(200);
      const told = await notified(USERS.nasrin, 'evidence_added');
      const photo = await upload(hamidPhone, TINY_PNG, { lon: String(inside.lon), lat: String(inside.lat), gpsSource: 'device' });
      const res = await http(app).post(`/v1/distributions/${d.id}/evidence`).set(bearer(hamid)).send({ photoUploadIds: [photo.body.id] });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('verified');
      expect(res.body.level).toBeGreaterThanOrEqual(Math.max(2, d.level));
      expect(await auditCount('distribution.evidence_added', d.id)).toBe(1);
      expect(await notified(USERS.nasrin, 'evidence_added')).toBe(told + 1);
      // The same file again changes nothing; another organisation cannot add to it.
      const again = await http(app).post(`/v1/distributions/${d.id}/evidence`).set(bearer(hamid)).send({ photoUploadIds: [photo.body.id] });
      expect(again.status).toBe(200);
      expect(again.body.version).toBe(res.body.version);
      const theirs = await upload(laila, TINY_PNG);
      expectProblem(await http(app).post(`/v1/distributions/${d.id}/evidence`).set(bearer(laila)).send({ photoUploadIds: [theirs.body.id] }), 404, 'not_found');
      expectProblem(await http(app).post(`/v1/distributions/${d.id}/evidence`).set(bearer(hamid)).send({}), 400, 'validation');
    });

    it('AND-R-10: correction decisions, replies and edits run once per retry key', async () => {
      const d = await record(hamid, { lines: [{ itemCode: 'NFI-BLANKET', quantity: 40 }] });
      expect((await http(app).post(`/v1/distributions/${d.id}/propose-correction`).set(bearer(nasrin)).send({ itemCode: 'NFI-BLANKET', field: 'quantity', to: 30 })).status).toBe(200);
      const key = uuid();
      const accept = await http(app).post(`/v1/distributions/${d.id}/accept-correction`).set(bearer(farida)).send({ clientId: key });
      expect(accept.status).toBe(200);
      const retry = await http(app).post(`/v1/distributions/${d.id}/accept-correction`).set(bearer(farida)).send({ clientId: key });
      expect(retry.status).toBe(200);
      expect(retry.body.version).toBe(accept.body.version);
      expectProblem(await http(app).post(`/v1/distributions/${d.id}/accept-correction`).set(bearer(farida)).send({ clientId: key, reply: 'Different body' }), 409, 'client_id_reused');

      const replyKey = uuid();
      for (let i = 0; i < 2; i++) expect((await http(app).post(`/v1/distributions/${d.id}/reply`).set(bearer(hamid)).send({ message: 'Counted again on site', clientId: replyKey })).status).toBe(200);
      const replies = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM distribution_events WHERE distribution_id = $1 AND action = 'replied'`, [d.id]);
      expect(replies.rows[0]!.n).toBe(1);

      const editKey = uuid();
      const edit = await http(app).patch(`/v1/distributions/${d.id}`).set(bearer(hamid)).set('Idempotency-Key', editKey).send({ note: 'Second list attached' });
      expect(edit.status).toBe(200);
      const editAgain = await http(app).patch(`/v1/distributions/${d.id}`).set(bearer(hamid)).set('Idempotency-Key', editKey).send({ note: 'Second list attached' });
      expect(editAgain.status).toBe(200);
      expect(editAgain.body.version).toBe(edit.body.version);
      const viaBody = uuid();
      const e1 = await http(app).patch(`/v1/distributions/${d.id}`).set(bearer(hamid)).send({ note: 'Third note', clientId: viaBody });
      const e2 = await http(app).patch(`/v1/distributions/${d.id}`).set(bearer(hamid)).send({ note: 'Third note', clientId: viaBody });
      expect([e1.status, e2.status, e2.body.version]).toEqual([200, 200, e1.body.version]);
      expectProblem(await http(app).patch(`/v1/distributions/${d.id}`).set(bearer(hamid)).send({ note: 'Other note', clientId: viaBody }), 409, 'client_id_reused');
    });
  });

  // -------------------------------------------------------------------------
  describe('coordination and bulk', () => {
    it('needs an approver who neither created nor last edited a draft item (DB-9)', async () => {
      const code = `AUD-ITEM-${uuid().slice(0, 4).toUpperCase()}`;
      const [nasrinNow, omidNow, adminNow] = [nasrin, omid, admin];
      expect((await http(app).post('/v1/items').set(bearer(nasrinNow)).send({ code, name: 'Audit bucket', shortName: 'Bucket', icon: 'water', sector: 'WASH', unit: 'bucket', needRule: 'per_family', needFactor: 1 })).status).toBe(201);
      expect((await http(app).patch(`/v1/items/${code}`).set(bearer(omidNow)).send({ needFactor: 2 })).status).toBe(200);
      expectProblem(await http(app).patch(`/v1/items/${code}`).set(bearer(omidNow)).send({ status: 'approved' }), 403, 'forbidden');
      expectProblem(await http(app).patch(`/v1/items/${code}`).set(bearer(nasrinNow)).send({ status: 'approved' }), 403, 'forbidden');
      expectProblem(await http(app).patch(`/v1/items/${code}`).set(bearer(adminNow)).send({ status: 'approved', needFactor: 3 }), 400, 'validation');
      const ok = await http(app).patch(`/v1/items/${code}`).set(bearer(adminNow)).send({ status: 'approved' });
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe('approved');
    });

    const csv = (rows: string[][]): Buffer => Buffer.from([BULK_COLUMNS.join(','), ...rows.map((r) => r.join(','))].join('\n'), 'utf8');
    const validate = (file: Buffer) => http(app).post('/v1/distributions/bulk/validate').set(bearer(farida)).field('emergencySlug', slug).attach('file', file, { filename: 'rows.csv' });

    it('asks for the map when a village name is not unique in the district (DB-20)', async () => {
      const name = `Twin ${uuid().slice(0, 6)}`;
      for (let i = 0; i < 2; i++) {
        await db.query(`INSERT INTO places (district_pcode, name, source, confirmed) VALUES ($1, $2, 'field', true)`, [DISTRICT, name]);
      }
      const v = await validate(csv([['2025-09-05', DISTRICT, name, 'NFI-BLANKET', '3', '3', '', '']]));
      expect(v.status).toBe(200);
      expect(v.body.valid).toBe(0);
      expect(v.body.errors[0]).toMatchObject({ row: 2, field: 'place_name' });
      expect(v.body.errors[0].message).toMatch(/several villages called/);
    });

    it('reports rows that fail at commit with their numbers; a retry answers the same (DB-23)', async () => {
      const made = await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge(5));
      const pledgeId = made.body.items[0].id as string;
      const placeName = (await db.query<{ name: string }>(`SELECT name FROM places WHERE id = $1`, [places[0]])).rows[0]!.name;
      const v = await validate(
        csv([
          ['2025-09-06', DISTRICT, placeName, 'NFI-BLANKET', '2', '2', pledgeId, ''],
          ['2025-09-07', DISTRICT, placeName, 'NFI-BLANKET', '3', '3', '', ''],
        ]),
      );
      expect(v.status).toBe(200);
      expect(v.body.valid).toBe(2);
      expect((await http(app).patch(`/v1/pledges/${pledgeId}`).set(bearer(farida)).send({ status: 'withdrawn', reason: 'Moved to another district' })).status).toBe(200);
      const commit = await http(app).post('/v1/distributions/bulk/commit').set(bearer(farida)).send({ uploadId: v.body.uploadId });
      expect(commit.status).toBe(200);
      expect(commit.body).toMatchObject({ created: 1, createdRows: [3], skippedRows: [], failedRows: [{ row: 2, message: expect.any(String) }] });
      const again = await http(app).post('/v1/distributions/bulk/commit').set(bearer(farida)).send({ uploadId: v.body.uploadId });
      expect(again.body).toEqual(commit.body);
    });
  });

  // -------------------------------------------------------------------------
  describe('account deletion', () => {
    it('asks once, admins are told, an administrator completes it: anonymised, signed out, records kept', async () => {
      // A new HKRC member records a delivery, then asks for deletion.
      const email = `leaver-${uuid().slice(0, 8)}@hkrc.example`;
      const password = `pw-${uuid()}`;
      expect((await http(app).post('/v1/org/invitations').set(bearer(farida)).send({ email, name: 'Leaving Member', role: 'member' })).status).toBe(201);
      const token = new URLSearchParams(new URL(/https?:\/\/\S+/.exec(lastMail(app, email).text)![0]).hash.slice(1)).get('token');
      expect((await http(app).post('/v1/auth/accept-invitation').send({ token, password })).status).toBe(201);
      const leaver = await signInWith(email, password, 'ios');
      const d = await record(leaver);
      const id = await userId(email);

      const told = await notified(USERS.admin, 'account_deletion_requested');
      expectProblem(await http(app).get('/v1/me/deletion-request').set(bearer(leaver)), 404, 'not_found');
      const asked = await http(app).post('/v1/me/deletion-request').set(bearer(leaver)).send({ reason: 'Leaving the organisation' });
      expect(asked.status).toBe(202);
      expect(asked.body).toMatchObject({ id: expect.any(String), status: 'pending', requestedAt: expect.any(String), completedAt: null });
      expect(asked.body.createdAt).toBe(asked.body.requestedAt);
      const twice = await http(app).post('/v1/me/deletion-request').set(bearer(leaver)).send({});
      expect(twice.body.id).toBe(asked.body.id);
      // GET /me/deletion-request: the latest request, for the signed-in person only.
      const mine = await http(app).get('/v1/me/deletion-request').set(bearer(leaver));
      expect(mine.status).toBe(200);
      expect(mine.body).toEqual({ id: asked.body.id, status: 'pending', requestedAt: asked.body.requestedAt, createdAt: asked.body.createdAt, completedAt: null });
      expectProblem(await http(app).get('/v1/me/deletion-request').set(bearer(laila)), 404, 'not_found');
      expectProblem(await http(app).get('/v1/me/deletion-request'), 401, 'unauthenticated');
      expect(await notified(USERS.admin, 'account_deletion_requested')).toBe(told + 1);
      expect(await auditCount('account.deletion_requested', id)).toBe(1);

      expectProblem(await http(app).get('/v1/admin/deletion-requests').set(bearer(nasrin)), 403, 'forbidden');
      const list = await http(app).get('/v1/admin/deletion-requests').set(bearer(admin));
      expect(list.body.items.find((r: { id: string }) => r.id === asked.body.id)).toMatchObject({ reason: 'Leaving the organisation', user: { email } });
      expectProblem(await http(app).post(`/v1/admin/deletion-requests/${asked.body.id}/complete`).set(bearer(nasrin)).send({}), 403);

      const adminNow = admin;
      const done = await http(app).post(`/v1/admin/deletion-requests/${asked.body.id}/complete`).set(bearer(adminNow)).send({});
      expect(done.status).toBe(200);
      expect(done.body).toMatchObject({ id: asked.body.id, status: 'completed', completedAt: expect.any(String) });
      const u = await db.query<{ name: string; email: string; status: string; phone: string | null; deleted_at: Date | null }>(
        `SELECT name, email::text AS email, status, phone, deleted_at FROM users WHERE id = $1`,
        [id],
      );
      expect(u.rows[0]).toMatchObject({ name: 'Former member', status: 'disabled', phone: null });
      expect(u.rows[0]!.email).toMatch(/^former-[0-9a-f]{24}@deleted\.invalid$/);
      expect(u.rows[0]!.deleted_at).not.toBeNull();
      expectProblem(await http(app).get('/v1/me').set(bearer(leaver)), 401, 'unauthenticated');
      expectProblem(await http(app).post('/v1/auth/refresh').send({ refreshToken: leaver.refreshToken }), 401, 'unauthenticated');
      expectProblem(await http(app).post('/v1/auth/login').send({ email, password }), 401, 'unauthenticated');
      const kept = await db.query<{ org_id: string; recorded_by_name: string }>(`SELECT org_id, recorded_by_name FROM distributions WHERE id = $1`, [d.id]);
      expect(kept.rows[0]).toEqual({ org_id: farida.org!.id, recorded_by_name: 'Former member' });
      expect((await http(app).get(`/v1/distributions/${d.id}`).set(bearer(farida))).body.recordedBy).toMatchObject({ name: 'Former member' });
      expect(await auditCount('account.deleted', id)).toBe(1);
      // Completing again answers the same.
      expect((await http(app).post(`/v1/admin/deletion-requests/${asked.body.id}/complete`).set(bearer(adminNow)).send({})).body.status).toBe('completed');
    });

    it('rejecting an applicant who asked for deletion removes the account and the request together (W-36)', async () => {
      const a = await joinApplicant();
      const asked = await http(app).post('/v1/me/deletion-request').set(bearer(a.session)).send({ reason: 'Applied by mistake' });
      expect(asked.status).toBe(202);
      const claim = await db.query<{ id: string }>(`SELECT c.id FROM org_claims c JOIN users u ON u.id = c.user_id WHERE u.email = $1`, [a.email]);
      const claimId = claim.rows[0]!.id;
      const rejected = await http(app).post(`/v1/claims/${claimId}/reject`).set(bearer(omid)).send({ reason: 'Not a registered organisation' });
      expect(rejected.status).toBe(200);
      expect((await db.query(`SELECT 1 FROM users WHERE email = $1`, [a.email])).rowCount).toBe(0);
      expect((await db.query(`SELECT 1 FROM deletion_requests WHERE id = $1`, [asked.body.id])).rowCount).toBe(0);
      const logged = await db.query<{ after: { deletionRequestsCompleted: string[] } }>(
        `SELECT after FROM audit_log WHERE action = 'organisation.claim_rejected' AND entity_id = $1`,
        [claimId],
      );
      expect(logged.rows[0]!.after.deletionRequestsCompleted).toEqual([asked.body.id]);
    });

    it('refuses to delete the last administrator of an organisation (409)', async () => {
      const lone = await signIn(app, 'gulrahman.safi@kvdo.example');
      const asked = await http(app).post('/v1/me/deletion-request').set(bearer(lone)).send({ reason: 'Moving abroad' });
      expect(asked.status).toBe(202);
      const adminNow = admin;
      expectProblem(await http(app).post(`/v1/admin/deletion-requests/${asked.body.id}/complete`).set(bearer(adminNow)).send({}), 409, 'conflict');
      expect((await http(app).get('/v1/me').set(bearer(lone))).status).toBe(200);
      expect((await http(app).get('/v1/me/deletion-request').set(bearer(lone))).body).toMatchObject({ id: asked.body.id, status: 'pending', completedAt: null });
    });
  });

  // -------------------------------------------------------------------------
  describe('jobs (decisions 10 and 12)', () => {
    it('expires open pledges 14 days after their date; a pledge without a date never expires', async () => {
      const old = (await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge(2))).body.items[0].id as string;
      const undated = (await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge(2))).body.items[0].id as string;
      await db.query(`UPDATE pledges SET expected_by = '2025-08-20' WHERE id = $1`, [old]);
      await db.query(`UPDATE pledges SET expected_by = NULL WHERE id = $1`, [undated]);
      // Already on read, before the job runs.
      const listed = await http(app).get(`/v1/pledges?emergency=${slug}&mine=true&limit=100`).set(bearer(farida));
      const status = (pid: string) => listed.body.items.find((p: { id: string }) => p.id === pid)?.status;
      expect([status(old), status(undated)]).toEqual(['expired', 'open']);
      expect(await jobs.expirePledges()).toBeGreaterThanOrEqual(1);
      const rows = await db.query<{ id: string; status: string }>(`SELECT id, status FROM pledges WHERE id = ANY($1::uuid[])`, [[old, undated]]);
      expect(Object.fromEntries(rows.rows.map((r) => [r.id, r.status]))).toEqual({ [old]: 'expired', [undated]: 'open' });
      const ev = await db.query<{ action: string }>(`SELECT action FROM pledge_events WHERE pledge_id = $1 ORDER BY at DESC, id DESC LIMIT 1`, [old]);
      expect(ev.rows[0]!.action).toBe('expired');
      expect(await notified(USERS.farida, 'pledge_expired')).toBeGreaterThan(0);
    });

    it('sends "due soon" and "overdue" notes once each', async () => {
      const soon = (await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge(1))).body.items[0].id as string;
      const late = (await http(app).post('/v1/pledges').set(bearer(farida)).send(pledge(1))).body.items[0].id as string;
      await db.query(`UPDATE pledges SET expected_by = '2025-09-14' WHERE id = $1`, [soon]);
      await db.query(`UPDATE pledges SET expected_by = '2025-09-09' WHERE id = $1`, [late]);
      const first = await jobs.pledgeReminders();
      expect(first.due).toBeGreaterThanOrEqual(1);
      expect(first.overdue).toBeGreaterThanOrEqual(1);
      const marks = await db.query<{ id: string; due: boolean; overdue: boolean }>(
        `SELECT id, due_reminded_at IS NOT NULL AS due, overdue_reminded_at IS NOT NULL AS overdue FROM pledges WHERE id = ANY($1::uuid[])`,
        [[soon, late]],
      );
      expect(Object.fromEntries(marks.rows.map((r) => [r.id, [r.due, r.overdue]]))).toEqual({ [soon]: [true, false], [late]: [false, true] });
      expect(await jobs.pledgeReminders()).toEqual({ due: 0, overdue: 0 });
    });

    it('leaves the demo pledges alone: no expiry, no "due" or "overdue" notes (W-37)', async () => {
      // The seed has open demo promises due around the demo day (2025-09-12) and some past it.
      const due = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pledges WHERE is_demo AND status = 'open' AND expected_by BETWEEN '2025-08-29' AND '2025-09-15'`,
      );
      expect(due.rows[0]!.n).toBeGreaterThan(0);
      const open = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pledges WHERE is_demo AND status = 'open'`)).rows[0]!.n;
      const demoEvents = async () =>
        (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pledge_events e JOIN pledges p ON p.id = e.pledge_id WHERE p.is_demo`)).rows[0]!.n;
      const [openBefore, eventsBefore] = [await open(), await demoEvents()];
      await jobs.expirePledges();
      await jobs.pledgeReminders();
      const touched = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pledges WHERE is_demo AND (due_reminded_at IS NOT NULL OR overdue_reminded_at IS NOT NULL)`,
      );
      expect(touched.rows[0]!.n).toBe(0);
      expect(await open()).toBe(openBefore);
      expect(await demoEvents()).toBe(eventsBefore);
    });

    it('mails one daily digest of unread notifications set to "daily"', async () => {
      const id = await userId(USERS.laila);
      await db.query(`UPDATE users SET last_digest_at = NULL WHERE id = $1`, [id]);
      await db.query(`INSERT INTO notifications (user_id, kind, title, body, link, setting) VALUES ($1, 'gap_changed', 'Gap changed in Matun', 'x', NULL, 'gap_changed')`, [id]);
      const outbox = app.get(Mailer).outbox;
      const before = outbox.length;
      const first = await jobs.digests();
      expect(first.sent).toBeGreaterThanOrEqual(1);
      const mail = outbox.slice(before).find((m) => m.to === USERS.laila);
      expect(mail?.subject).toMatch(/^ReliefLedger: \d+ updates? for you$/);
      expect(mail?.text).toContain('Gap changed in Matun');
      const second = await jobs.digests();
      expect(outbox.slice(before).filter((m) => m.to === USERS.laila)).toHaveLength(1);
      expect(second.failed).toBe(0);
    });

    it('purges unattached uploads after 7 days and keeps attached ones', async () => {
      const loose = await upload(hamid, TINY_PNG);
      const used = await upload(hamid, TINY_PNG);
      await record(hamid, { photoUploadIds: [used.body.id] });
      await db.query(`UPDATE uploads SET created_at = now() - interval '8 days' WHERE id = ANY($1::uuid[])`, [[loose.body.id, used.body.id]]);
      expect(await (jobs as unknown as { uploads: { purgeUnattached(n: number): Promise<number> } }).uploads.purgeUnattached(500)).toBeGreaterThanOrEqual(1);
      const left = await db.query<{ id: string }>(`SELECT id FROM uploads WHERE id = ANY($1::uuid[])`, [[loose.body.id, used.body.id]]);
      expect(left.rows.map((r) => r.id)).toEqual([used.body.id]);
    });

    it('purges ended sessions and old sign-in rows, also when a newer token goes first', async () => {
      const acct = await joinApplicant();
      const s = await signInWith(acct.email, acct.password, 'ios');
      const r2 = await http(app).post('/v1/auth/refresh').send({ refreshToken: s.refreshToken });
      expect((await http(app).post('/v1/auth/logout').send({ refreshToken: r2.body.refreshToken })).status).toBe(204);
      const fam = await db.query<{ family_id: string }>(`SELECT family_id FROM refresh_tokens WHERE replaced_by IS NOT NULL AND user_id = $1 ORDER BY created_at DESC LIMIT 1`, [await userId(acct.email)]);
      const family = fam.rows[0]!.family_id;
      // Only the newest (logged-out) token is old enough; its predecessor points at it.
      await db.query(`UPDATE refresh_tokens SET revoked_at = now() - interval '31 days' WHERE family_id = $1 AND replaced_by IS NULL`, [family]);
      const result = await jobs.purgeAuth();
      expect(result.sessions).toBeGreaterThanOrEqual(1);
      const left = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM refresh_tokens WHERE family_id = $1`, [family]);
      expect(left.rows[0]!.n).toBe(1);
    });

    it('runs one pass at a time across instances (advisory lock)', async () => {
      const other = new Client({ connectionString: process.env.DATABASE_URL_TEST ?? migrationUrl(true) });
      await other.connect();
      try {
        await other.query(`SELECT pg_advisory_lock(hashtext('relief-ledger:jobs'))`);
        expect(await jobs.tick()).toBeNull();
        await other.query(`SELECT pg_advisory_unlock(hashtext('relief-ledger:jobs'))`);
      } finally {
        await other.end();
      }
      const pass = await jobs.tick();
      expect(pass).not.toBeNull();
      expect(Object.keys(pass!).sort()).toEqual(['digests', 'expire-pledges', 'pledge-reminders', 'purge-auth', 'purge-uploads']);
      const runs = await db.query<{ job: string }>(`SELECT job FROM job_runs WHERE finished_at IS NOT NULL AND error IS NULL`);
      expect(runs.rows.length).toBeGreaterThanOrEqual(5);
    });
  });

  // -------------------------------------------------------------------------
  describe('closed emergencies', () => {
    it('AND-R-9: evidence can still be added after the emergency closed; new entries cannot', async () => {
      const d = await record(hamid);
      const closed = await http(app).patch(`/v1/emergencies/${slug}`).set(bearer(nasrin)).send({ status: 'closed' });
      expect(closed.status).toBe(200);
      expectProblem(await http(app).post('/v1/distributions').set(bearer(hamid)).send(delivery()), 409);
      const list = await upload(hamid, Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n', 'latin1'), { kind: 'signed_list' }, 'list.pdf', 'application/pdf');
      const res = await http(app).post(`/v1/distributions/${d.id}/evidence`).set(bearer(hamid)).send({ signedListUploadId: list.body.id });
      expect(res.status).toBe(200);
      expect(res.body.hasSignedList ?? res.body.signedListUploadId).toBeTruthy();
    });
  });
});
