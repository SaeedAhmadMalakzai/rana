import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { bearer, createApp, expectProblem, http, lastCode, seedPassword, signIn, startSignIn, testPool, USERS, uuid } from './helpers';

describe('auth: two-step sign-in, sessions and refresh rotation', () => {
  let app: NestExpressApplication;
  let db: Pool;

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const wrongCode = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  /** A fresh applicant account (join with the mailed code) so pausing it cannot disturb other tests. */
  async function joinFreshAccount(): Promise<{ email: string; password: string }> {
    const email = `applicant-${uuid().slice(0, 8)}@example.org`;
    const password = `pw-${uuid()}`;
    const res = await http(app)
      .post('/v1/auth/join')
      .send({ orgName: `Test Relief ${uuid().slice(0, 6)}`, orgType: 'national_ngo', contactName: 'Test Applicant', email, password, provinces: ['AF15'] });
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ status: 'code_sent', joinId: expect.any(String) });
    expect(res.body.devCode).toBeUndefined();
    const verified = await http(app).post('/v1/auth/join/verify').send({ joinId: res.body.joinId, code: lastCode(app, email) });
    expect(verified.status).toBe(201);
    expect(verified.body.user.role).toBe('applicant');
    return { email, password };
  }

  it('answers wrong passwords and unknown emails the same way', async () => {
    const wrong = await http(app).post('/v1/auth/login').send({ email: USERS.farida, password: 'not-the-password' });
    const unknown = await http(app).post('/v1/auth/login').send({ email: 'nobody-here@example.org', password: 'not-the-password' });
    expectProblem(wrong, 401, 'unauthenticated');
    expectProblem(unknown, 401, 'unauthenticated');
    expect(unknown.body.detail).toBe(wrong.body.detail);
  });

  it('signs in with password, then the emailed code, and returns a session', async () => {
    const login = await http(app).post('/v1/auth/login').send({ email: USERS.farida, password: seedPassword() });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ status: 'code_required', challengeId: expect.any(String) });
    expect(login.body.sentTo).not.toBe(USERS.farida); // masked
    // The code is only in the mail (devCode exists only in development with AUTH_EXPOSE_DEV_CODES=true).
    expect(login.body.devCode).toBeUndefined();
    expect(login.headers['cache-control']).toBe('no-store');
    const code = lastCode(app, USERS.farida);

    const verify = await http(app).post('/v1/auth/verify').send({ challengeId: login.body.challengeId, code, client: 'ios' });
    expect(verify.status).toBe(200);
    expect(verify.body).toMatchObject({ accessToken: expect.any(String), refreshToken: expect.any(String), user: { email: USERS.farida, role: 'org_admin' } });

    const me = await http(app).get('/v1/me').set(bearer(verify.body));
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(USERS.farida);
    expect(me.body.permissions).toEqual(expect.arrayContaining(['distribution:write', 'org:manage']));

    // A used code cannot be used again.
    const again = await http(app).post('/v1/auth/verify').send({ challengeId: login.body.challengeId, code });
    expectProblem(again, 401, 'code_invalid');
  });

  it('pauses sign-in for 15 minutes after 5 wrong codes', async () => {
    const acct = await joinFreshAccount();
    const { challengeId, devCode } = await startSignIn(app, acct.email, acct.password);
    for (let i = 1; i <= 4; i++) {
      const res = await http(app).post('/v1/auth/verify').send({ challengeId, code: wrongCode(devCode) });
      expectProblem(res, 401, 'code_invalid');
      expect(res.body.detail).toContain(`${5 - i} ${5 - i === 1 ? 'try' : 'tries'} left`);
    }
    const fifth = await http(app).post('/v1/auth/verify').send({ challengeId, code: wrongCode(devCode) });
    expectProblem(fifth, 429, 'rate_limited');
    expect(fifth.body.detail).toMatch(/paused until/);

    // The right code no longer works, and a new sign-in is refused while paused.
    const right = await http(app).post('/v1/auth/verify').send({ challengeId, code: devCode });
    expect([401, 429]).toContain(right.status);
    const login = await http(app).post('/v1/auth/login').send({ email: acct.email, password: acct.password });
    expectProblem(login, 429, 'rate_limited');

    const { rows } = await db.query<{ minutes: number }>(
      `SELECT round(extract(epoch FROM signin_paused_until - now()) / 60)::int AS minutes FROM users WHERE email = $1`,
      [acct.email],
    );
    expect(rows[0]!.minutes).toBeGreaterThanOrEqual(14);
    expect(rows[0]!.minutes).toBeLessThanOrEqual(15);
  });

  it('allows a new code only 60 seconds after the last one', async () => {
    const { challengeId } = await startSignIn(app, USERS.hamid);
    const res = await http(app).post('/v1/auth/resend').send({ challengeId });
    expectProblem(res, 429, 'rate_limited');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('rotates refresh tokens; a retry within 60 s gets the same pair; reuse after that ends the session (AND-R-2)', async () => {
    const s1 = await signIn(app, USERS.hamid, 'android');
    const r2 = await http(app).post('/v1/auth/refresh').send({ refreshToken: s1.refreshToken });
    expect(r2.status).toBe(200);
    expect(r2.body.refreshToken).not.toBe(s1.refreshToken);
    expect((await http(app).get('/v1/me').set(bearer(r2.body))).status).toBe(200);

    // The phone lost the answer and sends the old token again within the grace window: the same pair, nothing revoked.
    const retry = await http(app).post('/v1/auth/refresh').send({ refreshToken: s1.refreshToken });
    expect(retry.status).toBe(200);
    expect(retry.body.refreshToken).toBe(r2.body.refreshToken);
    expect(retry.body.accessToken).toBe(r2.body.accessToken);
    expect(retry.body.expiresIn).toBeGreaterThan(0);
    expect((await http(app).get('/v1/me').set(bearer(r2.body))).status).toBe(200);
    const { rows: revoked } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM refresh_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = $1 AND t.revoked_reason = 'reuse_detected'`,
      [USERS.hamid],
    );
    expect(revoked[0]!.n).toBe(0);

    // After the window the old token is theft: the whole family is revoked.
    await db.query(
      `UPDATE refresh_tokens SET rotated_at = rotated_at - interval '2 minutes' WHERE rotated_at IS NOT NULL AND user_id = (SELECT id FROM users WHERE email = $1)`,
      [USERS.hamid],
    );
    const reuse = await http(app).post('/v1/auth/refresh').send({ refreshToken: s1.refreshToken });
    expectProblem(reuse, 401, 'unauthenticated');
    const next = await http(app).post('/v1/auth/refresh').send({ refreshToken: r2.body.refreshToken });
    expectProblem(next, 401, 'unauthenticated');
    // Access tokens of that session stop working at once.
    expectProblem(await http(app).get('/v1/me').set(bearer(r2.body)), 401, 'unauthenticated');

    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM refresh_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = $1 AND t.revoked_reason = 'reuse_detected'`,
      [USERS.hamid],
    );
    expect(rows[0]!.n).toBeGreaterThanOrEqual(2);
  });

  it('logs out: the refresh token and the access token both stop working', async () => {
    const s = await signIn(app, USERS.hamid);
    const out = await http(app).post('/v1/auth/logout').send({ refreshToken: s.refreshToken });
    expect(out.status).toBe(204);
    expectProblem(await http(app).get('/v1/me').set(bearer(s)), 401, 'unauthenticated');
    expectProblem(await http(app).post('/v1/auth/refresh').send({ refreshToken: s.refreshToken }), 401, 'unauthenticated');
  });

  it('lists sessions and revokes the others', async () => {
    const a = await signIn(app, USERS.laila, 'web');
    const b = await signIn(app, USERS.laila, 'ios');
    const list = await http(app).get('/v1/me/sessions').set(bearer(a));
    expect(list.status).toBe(200);
    const current = list.body.items.filter((i: { current: boolean }) => i.current);
    expect(current).toHaveLength(1);
    expect(list.body.items.length).toBeGreaterThanOrEqual(2);

    expect((await http(app).post('/v1/me/sessions/revoke-others').set(bearer(a))).status).toBe(204);
    expect((await http(app).get('/v1/me').set(bearer(a))).status).toBe(200);
    expectProblem(await http(app).get('/v1/me').set(bearer(b)), 401, 'unauthenticated');
  });

  it('rejects garbage tokens and unknown fields', async () => {
    expectProblem(await http(app).get('/v1/me').set('Authorization', 'Bearer not-a-token'), 401, 'unauthenticated');
    const extra = await http(app).post('/v1/auth/login').send({ email: USERS.farida, password: 'x', role: 'admin' });
    expectProblem(extra, 400, 'validation');
  });
});
