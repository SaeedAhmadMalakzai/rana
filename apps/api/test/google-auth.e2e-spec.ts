import type { NestExpressApplication } from '@nestjs/platform-express';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWTPayload } from 'jose';
import type { Pool } from 'pg';
import { GoogleIdTokens } from '../src/auth/google';
import { bearer, createApp, expectProblem, http, lastCode, lastLink, lastMail, Session, signIn, testPool, tokenFromLink, USERS, uuid } from './helpers';

/**
 * Join resend (POST /auth/join/resend) and sign in / join with Google (POST /auth/google,
 * POST /auth/join/google), 2026-11-21. Google's keys are replaced by a local key set, so the
 * tokens here are signed by the test, exactly as Google would sign them.
 */
describe('join resend and Google sign-in', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let key: CryptoKey;
  const AUD = process.env.GOOGLE_CLIENT_ID!;
  const NONCE = 'e2e-nonce-0123456789abcdefghij';

  /**
   * Each request comes "through the BFF" from its own network: join sends are limited per address a
   * day, and addresses are kept cut to /24, so the third part changes (198.18.0.0/15 is for testing).
   */
  let visitor = 0;
  const viaBff = (): Record<string, string> => {
    visitor += 1;
    return { 'X-Forwarded-For': `198.${18 + ((visitor >> 8) & 1)}.${visitor & 255}.9`, 'X-RL-Proxy-Secret': process.env.TRUSTED_PROXY_SECRET! };
  };

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    const pair = await generateKeyPair('RS256', { extractable: true });
    key = pair.privateKey;
    app.get(GoogleIdTokens).useKeys(createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }] }));
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const idToken = (claims: JWTPayload): Promise<string> =>
    new SignJWT({ iss: 'https://accounts.google.com', aud: AUD, email_verified: true, nonce: NONCE, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1', typ: 'JWT' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(key);
  const google = async (claims: JWTPayload, nonce = NONCE) => http(app).post('/v1/auth/google').set(viaBff()).send({ idToken: await idToken(claims), nonce });
  const newSub = (): string => String(100_000_000_000_000_000_000n + BigInt(Math.floor(Math.random() * 1e15)));
  const userRow = async (email: string) =>
    (await db.query<{ id: string; password_hash: string | null; google_sub: string | null; role: string }>(`SELECT id, password_hash, google_sub, role FROM users WHERE email = $1`, [email]))
      .rows[0];
  const audits = async (action: string, entityId: string) =>
    (await db.query<{ details: Record<string, unknown> | null }>(`SELECT after AS details FROM audit_log WHERE action = $1 AND entity_id = $2`, [action, entityId])).rows;

  const joinBody = (email: string) => ({ orgName: `Resend Relief ${uuid().slice(0, 6)}`, orgType: 'national_ngo', contactName: 'Resend Applicant', email, password: `pw-${uuid()}`, provinces: ['AF15'] });
  const joinForm = (over: Record<string, unknown> = {}) => ({ orgName: `Google Relief ${uuid().slice(0, 6)}`, orgType: 'national_ngo', contactName: 'Google Applicant', provinces: ['AF15'], ...over });
  /** The cooldown has passed: the last code was sent more than 60 seconds ago. */
  const coolDown = (joinId: string) => db.query(`UPDATE join_requests SET last_sent_at = now() - interval '61 seconds' WHERE id = $1`, [joinId]);

  /** A new applicant made through the Google join; returns the email and the session. */
  async function googleApplicant(): Promise<{ email: string; sub: string; session: Session }> {
    const email = `g-${uuid().slice(0, 8)}@example.org`;
    const sub = newSub();
    const started = await google({ sub, email, name: 'Google Applicant' });
    expect(started.status).toBe(200);
    const joined = await http(app).post('/v1/auth/join/google').set(viaBff()).send(joinForm({ joinToken: started.body.joinToken }));
    if (joined.status !== 201) throw new Error(`join/google: ${joined.status} ${JSON.stringify(joined.body)}`);
    return { email, sub, session: joined.body as Session };
  }

  // -------------------------------------------------------------------------
  describe('POST /auth/join/resend', () => {
    it('sends a new code after 60 seconds; the old code stops working and the new one creates the account', async () => {
      const email = `resend-${uuid().slice(0, 8)}@example.org`;
      const started = await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(email));
      expect(started.status).toBe(202);
      const first = lastCode(app, email);

      const early = await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: started.body.joinId });
      expectProblem(early, 429, 'rate_limited');
      expect(Number(early.headers['retry-after'])).toBeGreaterThan(0);
      expect(early.body.detail).toMatch(/new code in \d+ seconds/);

      await coolDown(started.body.joinId);
      const again = await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: started.body.joinId });
      expect(again.status).toBe(202);
      expect(again.body).toEqual({ status: 'code_sent', joinId: started.body.joinId, sentTo: started.body.sentTo });
      const second = lastCode(app, email);
      expect(lastMail(app, email).subject).toBe('Your ReliefLedger application code');

      if (second !== first) expectProblem(await http(app).post('/v1/auth/join/verify').send({ joinId: started.body.joinId, code: first }), 401, 'code_invalid');
      const ok = await http(app).post('/v1/auth/join/verify').send({ joinId: started.body.joinId, code: second });
      expect(ok.status).toBe(201);
      expect(ok.body.user.role).toBe('applicant');
      // Used: no further codes.
      await coolDown(started.body.joinId);
      const used = await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: started.body.joinId });
      expectProblem(used, 401, 'code_invalid');
      expect(used.body.errors).toEqual([{ field: 'joinId', message: 'This application can no longer be finished.' }]);
    });

    it('answers an address that already has an account the same way, and mails its owner a notice without a code', async () => {
      const fresh = `resend-${uuid().slice(0, 8)}@example.org`;
      const known = await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(USERS.laila));
      const unknown = await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(fresh));
      await coolDown(known.body.joinId);
      await coolDown(unknown.body.joinId);
      const a = await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: known.body.joinId });
      const b = await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: unknown.body.joinId });
      expect([a.status, b.status]).toEqual([202, 202]);
      expect(Object.keys(a.body).sort()).toEqual(Object.keys(b.body).sort());
      expect(lastMail(app, USERS.laila).subject).toBe('Someone tried to join ReliefLedger with your email');
      expect(lastMail(app, USERS.laila).text).not.toMatch(/\b\d{6}\b/);
      expectProblem(await http(app).post('/v1/auth/join/verify').send({ joinId: known.body.joinId, code: '123456' }), 401, 'code_invalid');
    });

    it('allows 5 new codes per application, and counts them against the daily limit of the address', async () => {
      const email = `resend-${uuid().slice(0, 8)}@example.org`;
      const started = await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(email));
      // 1 application + 4 new codes reach the 5 codes an address may get in a day.
      for (let i = 0; i < 4; i++) {
        await coolDown(started.body.joinId);
        expect((await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: started.body.joinId })).status).toBe(202);
      }
      await coolDown(started.body.joinId);
      const daily = await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: started.body.joinId });
      expectProblem(daily, 429, 'rate_limited');
      expect(daily.body.detail).toBe('Too many applications today. Try again tomorrow.');
      expectProblem(await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(email)), 429, 'rate_limited');

      // The per-application ceiling: 5 new codes, then start again.
      const other = `resend-${uuid().slice(0, 8)}@example.org`;
      const s2 = await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(other));
      await db.query(`UPDATE join_requests SET resends = 5 WHERE id = $1`, [s2.body.joinId]);
      await coolDown(s2.body.joinId);
      const limit = await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: s2.body.joinId });
      expectProblem(limit, 429, 'rate_limited');
      expect(limit.body.detail).toMatch(/Send the application again/);
    });

    it('says an expired application has ended (10 minutes), for the code and for a new code', async () => {
      const email = `resend-${uuid().slice(0, 8)}@example.org`;
      const started = await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(email));
      await db.query(`UPDATE join_requests SET expires_at = now() - interval '1 second', last_sent_at = now() - interval '11 minutes' WHERE id = $1`, [started.body.joinId]);
      const verify = await http(app).post('/v1/auth/join/verify').send({ joinId: started.body.joinId, code: lastCode(app, email) });
      expectProblem(verify, 401, 'code_invalid');
      expect(verify.body.detail).toMatch(/expired/);
      expect(verify.body.errors).toEqual([{ field: 'joinId', message: 'This application can no longer be finished.' }]);
      const resend = await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: started.body.joinId });
      expectProblem(resend, 401, 'code_invalid');
      expect(resend.body.detail).toMatch(/expired/);
      expectProblem(await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId: uuid() }), 401, 'code_invalid');
      expectProblem(await http(app).post('/v1/auth/join/resend').send({ joinId: 'nope' }), 400, 'validation');
    });

    it('ends the application after 5 wrong codes and says so', async () => {
      const email = `resend-${uuid().slice(0, 8)}@example.org`;
      const started = await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(email));
      const wrong = String((Number(lastCode(app, email)) + 1) % 1_000_000).padStart(6, '0');
      let last = await http(app).post('/v1/auth/join/verify').send({ joinId: started.body.joinId, code: wrong });
      expect(last.body.detail).toBe('The code is not right. 4 tries left.');
      for (let i = 0; i < 4; i++) last = await http(app).post('/v1/auth/join/verify').send({ joinId: started.body.joinId, code: wrong });
      expectProblem(last, 401, 'code_invalid');
      expect(last.body.errors.map((e: { field: string }) => e.field)).toEqual(['code', 'joinId']);
    });
  });

  // -------------------------------------------------------------------------
  describe('POST /auth/google', () => {
    it('signs in an existing account by its email, links the Google account once and then requires the same one', async () => {
      const a = await googleApplicant();
      // Another password account, signed in with Google for the first time (the email in other case).
      const email = `pw-${uuid().slice(0, 8)}@example.org`;
      const joined = await http(app).post('/v1/auth/join').set(viaBff()).send(joinBody(email));
      const v = await http(app).post('/v1/auth/join/verify').send({ joinId: joined.body.joinId, code: lastCode(app, email) });
      expect(v.status).toBe(201);
      const sub = newSub();
      const first = await google({ sub, email: email.toUpperCase(), name: 'Someone' });
      expect(first.status).toBe(200);
      expect(first.body.status).toBe('signed_in');
      expect(first.body.session.user.email).toBe(email);
      expect(typeof first.body.session.accessToken).toBe('string');
      const row = await userRow(email);
      expect(row!.google_sub).toBe(sub);
      expect(row!.password_hash).not.toBeNull();
      expect(await audits('auth.google_linked', row!.id)).toHaveLength(1);
      expect((await audits('auth.signed_in', row!.id)).some((r) => r.details?.method === 'google')).toBe(true);

      const second = await google({ sub, email });
      expect(second.body.status).toBe('signed_in');
      expect(await audits('auth.google_linked', row!.id)).toHaveLength(1);
      // Another Google account with the same email address is refused.
      expectProblem(await google({ sub: newSub(), email }), 409, 'conflict');
      // A Google account already linked to one account cannot sign in to another by its email.
      expectProblem(await google({ sub: a.sub, email }), 409, 'conflict');
      expectProblem(await google({ sub: a.sub, email: `nobody-${uuid().slice(0, 8)}@example.org` }), 409, 'conflict');
      const me = await http(app).get('/v1/me').set(bearer(first.body.session));
      expect(me.body.signIn).toEqual({ password: true, google: true });
    });

    it('refuses tokens Google did not issue for this sign-in, unconfirmed emails and inactive accounts', async () => {
      const email = `nobody-${uuid().slice(0, 8)}@example.org`;
      expectProblem(await google({ sub: newSub(), email }, 'another-nonce-0123456789abcdef'), 401, 'unauthenticated');
      expectProblem(await google({ sub: newSub(), email, aud: 'someone-else.apps.googleusercontent.com' }), 401, 'unauthenticated');
      const unverified = await google({ sub: newSub(), email, email_verified: false });
      expectProblem(unverified, 401, 'unauthenticated');
      expect(unverified.body.detail).toMatch(/not confirmed/);
      expect(unverified.body.errors).toEqual([{ field: 'email', message: 'Not confirmed by Google.' }]);
      expectProblem(await http(app).post('/v1/auth/google').send({ idToken: 'a.b.c', nonce: NONCE }), 401, 'unauthenticated');
      expectProblem(await http(app).post('/v1/auth/google').send({ idToken: 'not a token', nonce: NONCE }), 400, 'validation');
      expectProblem(await http(app).post('/v1/auth/google').send({ idToken: await idToken({ sub: newSub(), email }), nonce: NONCE, extra: 1 }), 400, 'validation');

      const a = await googleApplicant();
      await db.query(`UPDATE users SET status = 'disabled' WHERE email = $1`, [a.email]);
      expectProblem(await google({ sub: a.sub, email: a.email }), 403, 'forbidden');
      await db.query(`UPDATE users SET status = 'active', signin_paused_until = now() + interval '10 minutes' WHERE email = $1`, [a.email]);
      expectProblem(await google({ sub: a.sub, email: a.email }), 429, 'rate_limited');
      await db.query(`UPDATE users SET signin_paused_until = NULL WHERE email = $1`, [a.email]);
      expect((await google({ sub: a.sub, email: a.email })).body.status).toBe('signed_in');
    });

    it('without an account: a join token, then the join creates an applicant with no password and no emailed code', async () => {
      const email = `g-${uuid().slice(0, 8)}@example.org`;
      const sub = newSub();
      const started = await google({ sub, email: `  ${email.toUpperCase()}`.trim(), name: 'Gul\nApplicant' });
      expect(started.status).toBe(200);
      expect(started.body).toEqual({ status: 'join_required', joinToken: expect.stringMatching(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{20,}$/), email, name: 'Gul Applicant', expiresIn: 1800 });
      // Nothing exists yet, and no mail was sent.
      expect(await userRow(email)).toBeUndefined();
      expect(() => lastMail(app, email)).toThrow();
      // The join token never works as a code join.
      const joinId = started.body.joinToken.split('.')[0];
      expectProblem(await http(app).post('/v1/auth/join/verify').send({ joinId, code: '123456' }), 401, 'code_invalid');
      expectProblem(await http(app).post('/v1/auth/join/resend').set(viaBff()).send({ joinId }), 401, 'code_invalid');
      // Email and password are not part of this form.
      expectProblem(await http(app).post('/v1/auth/join/google').send(joinForm({ joinToken: started.body.joinToken, email: 'other@example.org' })), 400, 'validation');
      expectProblem(await http(app).post('/v1/auth/join/google').send(joinForm({ joinToken: `${joinId}.${'x'.repeat(43)}` })), 401, 'code_invalid');

      const joined = await http(app).post('/v1/auth/join/google').set(viaBff()).send(joinForm({ joinToken: started.body.joinToken, contactName: 'Gul Applicant', jobTitle: 'Manager' }));
      expect(joined.status).toBe(201);
      expect(joined.body.user).toMatchObject({ email, role: 'applicant', name: 'Gul Applicant', jobTitle: 'Manager' });
      const row = await userRow(email);
      expect(row).toMatchObject({ password_hash: null, google_sub: sub, role: 'applicant' });
      const me = await http(app).get('/v1/me').set(bearer(joined.body));
      expect(me.body.signIn).toEqual({ password: false, google: true });
      expect(me.body.claim).toMatchObject({ kind: 'new', status: 'pending' });
      const claims = await db.query<{ id: string }>(`SELECT id FROM org_claims WHERE user_id = $1`, [row!.id]);
      expect((await audits('organisation.claimed', claims.rows[0]!.id))[0]!.details).toMatchObject({ via: 'google' });
      // The token works once.
      expectProblem(await http(app).post('/v1/auth/join/google').set(viaBff()).send(joinForm({ joinToken: started.body.joinToken })), 401, 'code_invalid');
      // Next time Google signs the applicant in.
      expect((await google({ sub, email })).body.status).toBe('signed_in');
    });

    it('an account without a password: password sign-in answers like a wrong password; "Forgot password" sets one', async () => {
      const a = await googleApplicant();
      const wrong = await http(app).post('/v1/auth/login').send({ email: a.email, password: 'whatever-it-is-123' });
      const unknown = await http(app).post('/v1/auth/login').send({ email: `nobody-${uuid().slice(0, 8)}@example.org`, password: 'whatever-it-is-123' });
      expectProblem(wrong, 401, 'unauthenticated');
      expect(wrong.body).toEqual(unknown.body);
      const change = await http(app).post('/v1/me/password').set(bearer(a.session)).send({ currentPassword: 'anything', newPassword: `pw-${uuid()}` });
      expectProblem(change, 400, 'validation');
      expect(change.body.errors[0]).toMatchObject({ field: 'currentPassword', message: expect.stringMatching(/no password yet/) });

      expect((await http(app).post('/v1/auth/forgot').send({ email: a.email })).status).toBe(202);
      const password = `pw-${uuid()}`;
      expect((await http(app).post('/v1/auth/reset').send({ token: tokenFromLink(lastLink(app, a.email)), password })).status).toBe(204);
      const login = await http(app).post('/v1/auth/login').send({ email: a.email, password });
      expect(login.status).toBe(200);
      const s = await http(app).post('/v1/auth/verify').send({ challengeId: login.body.challengeId, code: lastCode(app, a.email) });
      expect(s.status).toBe(200);
      expect((await http(app).get('/v1/me').set(bearer(s.body))).body.signIn).toEqual({ password: true, google: true });
      // Google still works too.
      expect((await google({ sub: a.sub, email: a.email })).body.status).toBe('signed_in');
    });

    it('a join token expires after 30 minutes; a claim conflict keeps the token usable', async () => {
      const started = await google({ sub: newSub(), email: `g-${uuid().slice(0, 8)}@example.org` });
      const joinId = started.body.joinToken.split('.')[0];
      await db.query(`UPDATE join_requests SET expires_at = now() - interval '1 second' WHERE id = $1`, [joinId]);
      const expired = await http(app).post('/v1/auth/join/google').set(viaBff()).send(joinForm({ joinToken: started.body.joinToken }));
      expectProblem(expired, 401, 'code_invalid');
      expect(expired.body.errors).toEqual([{ field: 'joinToken', message: 'Expired or already used.' }]);

      const s2 = await google({ sub: newSub(), email: `g-${uuid().slice(0, 8)}@example.org` });
      // An organisation that already has an administrator cannot be claimed (409), and the token is not used up.
      const hkrc = (await db.query<{ org_id: string }>(`SELECT org_id FROM users WHERE email = $1`, [USERS.farida])).rows[0]!.org_id;
      expectProblem(await http(app).post('/v1/auth/join/google').set(viaBff()).send(joinForm({ joinToken: s2.body.joinToken, existingOrgId: hkrc })), 409, 'conflict');
      expect((await http(app).post('/v1/auth/join/google').set(viaBff()).send(joinForm({ joinToken: s2.body.joinToken }))).status).toBe(201);
    });

    it('a Google sign-in does not count as a recent sign-in for coordinator decisions (SEC-28); password and code do', async () => {
      const sub = newSub();
      const g = await google({ sub, email: USERS.omid });
      expect(g.body.status).toBe('signed_in');
      const s = g.body.session as Session;
      expectProblem(await http(app).post(`/v1/item-changes/${uuid()}/approve`).set(bearer(s)).send({}), 403, 'reauth_required');
      // Reading works as usual, and a refreshed Google session is still not a recent password sign-in.
      expect((await http(app).get('/v1/claims').set(bearer(s))).status).toBe(200);
      const r = await http(app).post('/v1/auth/refresh').send({ refreshToken: s.refreshToken });
      expect(r.status).toBe(200);
      expectProblem(await http(app).post(`/v1/item-changes/${uuid()}/approve`).set(bearer(r.body)).send({}), 403, 'reauth_required');
      const fresh = await signIn(app, USERS.omid);
      expectProblem(await http(app).post(`/v1/item-changes/${uuid()}/approve`).set(bearer(fresh)).send({}), 404, 'not_found');
    });

    it('counts a Google join against the daily join limit of the address', async () => {
      const email = `g-${uuid().slice(0, 8)}@example.org`;
      for (let i = 0; i < 5; i++) expect((await google({ sub: newSub(), email })).body.status).toBe('join_required');
      expectProblem(await google({ sub: newSub(), email }), 429, 'rate_limited');
      // Only the newest open application of an address can be finished.
      const rows = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM join_requests WHERE email = $1 AND dead_at IS NULL AND consumed_at IS NULL`, [email]);
      expect(rows.rows[0]!.n).toBe(1);
    });
  });
});
