import type { NestExpressApplication } from '@nestjs/platform-express';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client, type Pool } from 'pg';
import { migrationUrl } from '../src/config/env';
import { cleanupRefusal, cleanupTestData, ORPHAN_MIN_AGE_MS } from '../src/dev/cleanup-test-data';
import { bearer, createApp, FLOODS, http, lastCode, Session, signIn, testPool, TINY_PNG, USERS, uuid } from './helpers';

/**
 * dev:cleanup-test-data (W-38): removes test rows and files, leaves the demo alone,
 * switches the append-only triggers off only inside its own transaction, and records
 * one audit row. Runs against the test database with a temporary storage folder.
 * It signs everyone out, so this file signs in again where it needs to.
 */
describe('dev:cleanup-test-data (W-38)', () => {
  let app: NestExpressApplication;
  let db: Pool;
  let owner: Client;
  let storage: string;
  let hamid: Session;
  const DISTRICT = 'AF1401';

  beforeAll(async () => {
    app = await createApp();
    db = testPool();
    owner = new Client({ connectionString: migrationUrl(true) });
    await owner.connect();
    storage = await mkdtemp(path.join(os.tmpdir(), 'rl-cleanup-'));
    hamid = await signIn(app, USERS.hamid);
  });

  afterAll(async () => {
    await rm(storage, { recursive: true, force: true });
    await owner.end();
    await db.end();
    await app.close();
  });

  const count = async (sql: string, params: unknown[] = []): Promise<number> => (await db.query<{ n: number }>(sql, params)).rows[0]!.n;
  const demoCounts = async () => ({
    deliveries: await count(`SELECT count(*)::int AS n FROM distributions WHERE is_demo`),
    promises: await count(`SELECT count(*)::int AS n FROM pledges WHERE is_demo`),
    uploads: await count(`SELECT count(*)::int AS n FROM uploads WHERE is_demo`),
    notifications: await count(`SELECT count(*)::int AS n FROM notifications WHERE substr(id::text, 15, 1) = '5'`),
    events: await count(`SELECT count(*)::int AS n FROM distribution_events e JOIN distributions d ON d.id = e.distribution_id WHERE d.is_demo`),
    users: await count(`SELECT count(*)::int AS n FROM users WHERE substr(id::text, 15, 1) = '5'`),
  });
  const put = async (key: string, ageMs: number): Promise<void> => {
    const full = path.join(storage, key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, 'x');
    const t = new Date(Date.now() - ageMs);
    await utimes(full, t, t);
  };
  const exists = (key: string): Promise<boolean> =>
    readFile(path.join(storage, key)).then(
      () => true,
      () => false,
    );

  it('refuses anything but development on this machine', () => {
    expect(cleanupRefusal({ NODE_ENV: 'test' }, 'postgres://u@localhost:5460/relief_ledger')).toMatch(/NODE_ENV=development/);
    expect(cleanupRefusal({ NODE_ENV: 'production' }, 'postgres://u@localhost:5460/relief_ledger')).toMatch(/NODE_ENV=development/);
    expect(cleanupRefusal({ NODE_ENV: 'development' }, 'postgres://u@db.example.org:5432/relief_ledger')).toMatch(/this machine/);
    expect(cleanupRefusal({ NODE_ENV: 'development' }, undefined)).toMatch(/not set/);
    expect(cleanupRefusal({ NODE_ENV: 'development' }, 'postgres://u@127.0.0.1:5460/relief_ledger')).toBeNull();
  });

  it('lists without changing anything, then removes test rows and files and leaves the demo alone', async () => {
    // Test data: a delivery with a photo, a promise, a deletion request, a join that never got its
    // code, an application, reminder marks on a demo promise (the old job, W-37), and files.
    const place = (await db.query<{ id: string }>(`SELECT id FROM places WHERE district_pcode = $1 AND name = 'Mahdi Kheyl' AND merged_into_id IS NULL`, [DISTRICT])).rows[0]!.id;
    const photo = await http(app).post('/v1/uploads').set(bearer(hamid)).field('kind', 'photo').field('clientId', uuid()).attach('file', TINY_PNG, { filename: 'p.png', contentType: 'image/png' });
    expect(photo.status).toBe(201);
    const delivery = await http(app)
      .post('/v1/distributions')
      .set(bearer(hamid))
      .send({
        clientId: uuid(),
        emergencySlug: FLOODS,
        districtPcode: DISTRICT,
        placeId: place,
        deliveredOn: '2025-08-29',
        householdsReached: 3,
        lines: [{ itemCode: 'NFI-BLANKET', quantity: 3 }],
        photoUploadIds: [photo.body.id],
        confirmDuplicate: true,
      });
    expect(delivery.status).toBe(201);
    const pledge = await http(app)
      .post('/v1/pledges')
      .set(bearer(hamid))
      .send({ clientId: uuid(), emergencySlug: FLOODS, districtPcode: DISTRICT, lines: [{ itemCode: 'NFI-BLANKET', quantity: 4 }] });
    expect(pledge.status).toBe(201);
    expect((await http(app).post('/v1/me/deletion-request').set(bearer(hamid)).send({ reason: 'Cleanup test' })).status).toBe(202);
    const bff = (n: number) => ({ 'X-Forwarded-For': `203.0.113.${n}`, 'X-RL-Proxy-Secret': process.env.TRUSTED_PROXY_SECRET! });
    const joinBody = (email: string) => ({ orgName: `Cleanup Relief ${uuid().slice(0, 6)}`, orgType: 'national_ngo', contactName: 'Cleanup Applicant', email, password: `pw-${uuid()}`, provinces: ['AF15'] });
    expect((await http(app).post('/v1/auth/join').set(bff(10)).send(joinBody(`cleanup-unverified-${uuid().slice(0, 8)}@example.org`))).status).toBe(202);
    const applicantEmail = `cleanup-applicant-${uuid().slice(0, 8)}@example.org`;
    const joined = await http(app).post('/v1/auth/join').set(bff(11)).send(joinBody(applicantEmail));
    expect(joined.status).toBe(202);
    expect((await http(app).post('/v1/auth/join/verify').send({ joinId: joined.body.joinId, code: lastCode(app, applicantEmail) })).status).toBe(201);
    const applicant = (await db.query<{ id: string; org_id: string }>(`SELECT u.id, c.org_id FROM users u JOIN org_claims c ON c.user_id = u.id WHERE u.email = $1`, [applicantEmail])).rows[0]!;
    const demoPledge = (await db.query<{ id: string }>(`SELECT id FROM pledges WHERE is_demo ORDER BY id LIMIT 1`)).rows[0]!.id;
    await db.query(`UPDATE pledges SET due_reminded_at = now() WHERE id = $1`, [demoPledge]);

    const key = (await db.query<{ storage_key: string }>(`SELECT storage_key FROM uploads WHERE id = $1`, [photo.body.id])).rows[0]!.storage_key;
    const orgDir = path.posix.dirname(key);
    await put(key, ORPHAN_MIN_AGE_MS * 2);
    await put(`${orgDir}/orphan-old.jpg`, ORPHAN_MIN_AGE_MS * 2);
    await put(`${orgDir}/orphan-new.jpg`, 0);
    await put('demo/signed-list.pdf', ORPHAN_MIN_AGE_MS * 2);

    const demoBefore = await demoCounts();
    const audits = () => count(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'dev.cleanup_test_data'`);
    const auditsBefore = await audits();

    // Dry run: exact counts, nothing changed.
    const dry = await cleanupTestData(owner, { apply: false, storageDir: storage });
    expect(dry.applied).toBe(false);
    expect(dry.removed.deliveries).toBeGreaterThanOrEqual(1);
    expect(dry.removed.promises).toBeGreaterThanOrEqual(1);
    expect(dry.removed.deliveryHistory).toBeGreaterThanOrEqual(1);
    expect(dry.removed.promiseHistory).toBeGreaterThanOrEqual(1);
    expect(dry.removed).toMatchObject({ joinRequests: expect.any(Number), demoPromiseReminderMarks: 1 });
    expect(dry.removed.deletionRequests).toBeGreaterThanOrEqual(1);
    expect(dry.removed.applications).toBeGreaterThanOrEqual(1);
    expect(dry.files.orphans).toEqual([`${orgDir}/orphan-old.jpg`]);
    expect(await count(`SELECT count(*)::int AS n FROM distributions WHERE id = $1`, [delivery.body.id])).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM users WHERE id = $1`, [applicant.id])).toBe(1);
    expect(await exists(`${orgDir}/orphan-old.jpg`)).toBe(true);
    expect(await audits()).toBe(auditsBefore);

    const done = await cleanupTestData(owner, { apply: true, storageDir: storage });
    expect(done.removed).toEqual(dry.removed);
    // The test rows are gone, with their history.
    expect(await count(`SELECT count(*)::int AS n FROM distributions WHERE NOT is_demo`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM distribution_events WHERE distribution_id = $1`, [delivery.body.id])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM pledges WHERE NOT is_demo`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM uploads WHERE NOT is_demo`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM deletion_requests`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM join_requests`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM users WHERE id = $1`, [applicant.id])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM organisations WHERE id = $1`, [applicant.org_id])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM notifications WHERE substr(id::text, 15, 1) <> '5'`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM refresh_tokens`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM pledges WHERE due_reminded_at IS NOT NULL OR overdue_reminded_at IS NOT NULL`)).toBe(0);
    // The demo is as it was.
    expect(await demoCounts()).toEqual(demoBefore);
    // Files: the removed upload's and the old orphan go; a file being written and the demo files stay.
    expect(done.files).toMatchObject({ removed: 2, failed: [] });
    expect([await exists(key), await exists(`${orgDir}/orphan-old.jpg`), await exists(`${orgDir}/orphan-new.jpg`), await exists('demo/signed-list.pdf')]).toEqual([false, false, true, true]);
    // One audit row; the history tables are append-only again, for the owner too.
    expect(await audits()).toBe(auditsBefore + 1);
    const row = (await db.query<{ after: { removed: Record<string, number>; appendOnlyBypass: string[] } }>(
      `SELECT after FROM audit_log WHERE action = 'dev.cleanup_test_data' ORDER BY id DESC LIMIT 1`,
    )).rows[0]!;
    expect(row.after.removed).toEqual(done.removed);
    expect(row.after.appendOnlyBypass).toEqual(['distribution_events_append_only', 'pledge_events_append_only']);
    const triggers = await db.query<{ tgname: string; tgenabled: string }>(
      `SELECT tgname, tgenabled FROM pg_trigger WHERE tgname IN ('distribution_events_append_only', 'pledge_events_append_only') ORDER BY tgname`,
    );
    expect(triggers.rows).toEqual([
      { tgname: 'distribution_events_append_only', tgenabled: 'O' },
      { tgname: 'pledge_events_append_only', tgenabled: 'O' },
    ]);
    await expect(owner.query(`DELETE FROM distribution_events WHERE id = (SELECT min(id) FROM distribution_events)`)).rejects.toThrow(/append-only/);

    // Everyone was signed out. A second run finds nothing and writes no audit row; signing in works again.
    expect((await http(app).get('/v1/me').set(bearer(hamid))).status).toBe(401);
    const again = await cleanupTestData(owner, { apply: true, storageDir: storage });
    expect(Object.entries(again.removed).filter(([, n]) => n > 0)).toEqual([]);
    expect(await audits()).toBe(auditsBefore + 1);
    hamid = await signIn(app, USERS.hamid);
    expect((await http(app).get('/v1/me').set(bearer(hamid))).status).toBe(200);
  });
});
