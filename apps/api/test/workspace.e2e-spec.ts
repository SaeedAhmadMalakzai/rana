import type { NestExpressApplication } from '@nestjs/platform-express';
import { bearer, createApp, expectProblem, FLOODS, http, lastLink, Session, signIn, tokenFromLink, USERS, uuid } from './helpers';

/** Workspace summary, offline sync, the organisation team (v1.1), notifications and settings. */
describe('workspace, sync and team', () => {
  let app: NestExpressApplication;
  let farida: Session; // HKRC org_admin
  let hamid: Session; // HKRC member
  let nasrin: Session; // coordinator

  beforeAll(async () => {
    app = await createApp();
    [farida, hamid, nasrin] = await Promise.all([signIn(app, USERS.farida), signIn(app, USERS.hamid), signIn(app, USERS.nasrin)]);
  });

  afterAll(async () => {
    await app.close();
  });

  it('summarises the workspace for organisation members only', async () => {
    const res = await http(app).get('/v1/workspace/summary').set(bearer(farida));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ feedback: expect.any(Array), promisesDue: expect.any(Array) });
    expect(res.body.feedback.length).toBeLessThanOrEqual(10);
    expectProblem(await http(app).get('/v1/workspace/summary').set(bearer(nasrin)), 403, 'forbidden');
  });

  it('serves the offline bootstrap and changes since a time', async () => {
    const boot = await http(app).get(`/v1/sync/bootstrap?emergency=${FLOODS}`).set(bearer(hamid));
    expect(boot.status).toBe(200);
    expect(boot.body.serverTime).toEqual(expect.any(String));
    expect(Array.isArray(boot.body.myPledges)).toBe(true);
    expectProblem(await http(app).get(`/v1/sync/changes?emergency=${FLOODS}`).set(bearer(hamid)), 400, 'validation');
    const changes = await http(app).get(`/v1/sync/changes?emergency=${FLOODS}&since=${encodeURIComponent(boot.body.serverTime)}`).set(bearer(hamid));
    expect(changes.status).toBe(200);
    expect(changes.body.serverTime >= boot.body.serverTime).toBe(true);
  });

  describe('team', () => {
    it('lists members to every member, but only the org admin invites', async () => {
      const list = await http(app).get('/v1/org/members').set(bearer(hamid));
      expect(list.status).toBe(200);
      expect(list.body.items.map((m: { email: string }) => m.email)).toEqual(expect.arrayContaining([USERS.farida, USERS.hamid]));
      const byMember = await http(app).post('/v1/org/invitations').set(bearer(hamid)).send({ email: `x-${uuid().slice(0, 6)}@example.org`, name: 'X', role: 'member' });
      expectProblem(byMember, 403, 'forbidden');
    });

    it('invites a person who accepts and can then sign in', async () => {
      const email = `new-${uuid().slice(0, 8)}@hkrc.example`;
      const inv = await http(app).post('/v1/org/invitations').set(bearer(farida)).send({ email, name: 'Nadia Stanekzai', jobTitle: 'Field officer', role: 'member' });
      expect(inv.status).toBe(201);
      expect(inv.body.devLink).toBeUndefined();
      const token = tokenFromLink(lastLink(app, email));
      expect(token.length).toBeGreaterThan(20);

      const members = await http(app).get('/v1/org/members').set(bearer(farida));
      expect(members.body.items.find((m: { email: string }) => m.email === email)).toMatchObject({ status: 'invited' });

      const password = `pw-${uuid()}`;
      const accepted = await http(app).post('/v1/auth/accept-invitation').send({ token, password });
      expect(accepted.status).toBe(201);
      expectProblem(await http(app).post('/v1/auth/accept-invitation').send({ token, password }), 400);

      const login = await http(app).post('/v1/auth/login').send({ email, password });
      expect(login.status).toBe(200);
    });

    it('cancels an invitation; the link stops working', async () => {
      const goneEmail = `gone-${uuid().slice(0, 8)}@hkrc.example`;
      const inv = await http(app).post('/v1/org/invitations').set(bearer(farida)).send({ email: goneEmail, name: 'Gone', role: 'member' });
      const token = tokenFromLink(lastLink(app, goneEmail));
      expect((await http(app).delete(`/v1/org/invitations/${inv.body.id}`).set(bearer(farida))).status).toBe(204);
      expectProblem(await http(app).post('/v1/auth/accept-invitation').send({ token, password: `pw-${uuid()}` }), 400);
    });

    it('never removes the last org admin', async () => {
      const kvdo = await signIn(app, 'gulrahman.safi@kvdo.example');
      const res = await http(app).patch(`/v1/org/members/${kvdo.user.id}`).set(bearer(kvdo)).send({ role: 'member' });
      expectProblem(res, 409, 'conflict');
    });

    it('cannot change people of another organisation', async () => {
      const laila = await signIn(app, USERS.laila);
      expectProblem(await http(app).patch(`/v1/org/members/${laila.user.id}`).set(bearer(farida)).send({ status: 'deactivated' }), 404, 'not_found');
    });
  });

  describe('notifications and settings', () => {
    it('lists notifications and marks them read', async () => {
      const list = await http(app).get('/v1/notifications').set(bearer(farida));
      expect(list.status).toBe(200);
      expect(list.body.items.length).toBeGreaterThan(0);
      expect((await http(app).post('/v1/notifications/read').set(bearer(farida)).send({ all: true })).status).toBe(204);
      const after = await http(app).get('/v1/notifications').set(bearer(farida));
      expect(after.body.items.every((n: { read: boolean }) => n.read)).toBe(true);
      expectProblem(await http(app).post('/v1/notifications/read').set(bearer(farida)).send({ all: false }), 400, 'validation');
    });

    it('saves notification settings and refuses unknown choices', async () => {
      const current = await http(app).get('/v1/me/notification-settings').set(bearer(hamid));
      expect(current.status).toBe(200);
      const next = { ...current.body, gap_changed: 'off', pledge_due: 'daily' };
      const saved = await http(app).put('/v1/me/notification-settings').set(bearer(hamid)).send(next);
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual(next);
      expectProblem(await http(app).put('/v1/me/notification-settings').set(bearer(hamid)).send({ ...next, gap_changed: 'hourly' }), 400, 'validation');
    });

    it('keeps the job title apart from the role', async () => {
      const res = await http(app).patch('/v1/me').set(bearer(hamid)).send({ jobTitle: 'Logistics officer' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ jobTitle: 'Logistics officer', role: 'member' });
      expectProblem(await http(app).patch('/v1/me').set(bearer(hamid)).send({ role: 'org_admin' }), 400, 'validation');
    });
  });
});
