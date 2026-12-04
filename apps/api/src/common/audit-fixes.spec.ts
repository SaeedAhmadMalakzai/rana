import sharp from 'sharp';
import { assertRecentSignIn } from '../auth/decorators';
import { passwordProblem } from '../auth/password-policy';
import { devCodesExposed, Env, parseEnv, secretBits } from '../config/env';
import { migrationProblems, scramVerifier, splitStatements } from '../db/migrate';
import { checkRecordedAt } from '../ledger/distributions.service';
import { latestDeliveredOn } from '../ledger/ledger.repo';
import { capPlaceMissing, makeCell } from '../gap/gap.math';
import { deletedEmail } from '../me/account-deletion.service';
import { signedInt } from '../seed/files';
import { cleanOrgName, duplicateGroups, nameSimilarity } from '../seed/reference';
import { demoSeedRefusal } from '../seed/seed';
import { cleanImage, pdfActiveContent } from '../uploads/evidence';
import { pledgeExpiryCutoff } from './clock';
import { csvCell } from './csv';
import { shortIp } from './http';
import { idempotencyKey } from './idempotency';
import { ApiError } from './problem';
import { controlCharErrors } from './validation';

/** Unit tests for the audit fixes (docs/audit/FIX_PLAN.md) that need no database. */

const strong = (c: string) => `${c}${'A1b2C3d4E5f6G7h8I9j0K-L_M+N/OpQrStUvWxYz'.repeat(2)}`.slice(0, 64);
const production = (over: Record<string, string | undefined> = {}) => ({
  NODE_ENV: 'production',
  HOST: '0.0.0.0',
  DATABASE_URL: 'postgres://relief_ledger_app:x@db.internal:5432/relief_ledger',
  JWT_SECRET: strong('j'),
  CODE_PEPPER: strong('p'),
  TRUSTED_PROXY_SECRET: strong('t'),
  MAIL_MODE: 'smtp',
  SMTP_URL: 'smtps://user:pass@smtp.example.org:465',
  MAIL_FROM: 'ReliefLedger <no-reply@relief-ledger.example>',
  WEB_BASE_URL: 'https://relief-ledger.example',
  CORS_ORIGINS: 'https://relief-ledger.example',
  ...over,
});

describe('configuration (decision 3, SEC-2, SEC-24)', () => {
  it('accepts a complete production configuration', () => {
    expect(parseEnv(production()).NODE_ENV).toBe('production');
  });

  it.each([
    ['weak secret', { JWT_SECRET: 'a'.repeat(40) }, /JWT_SECRET is too weak/],
    ['equal secrets', { CODE_PEPPER: strong('j') }, /must all differ/],
    ['no mail', { MAIL_MODE: 'dev-file' }, /MAIL_MODE=smtp/],
    ['smtp without address', { SMTP_URL: undefined }, /SMTP_URL and MAIL_FROM/],
    ['localhost web address', { WEB_BASE_URL: 'http://localhost:3600' }, /WEB_BASE_URL must be a public https address/],
    ['http origin', { CORS_ORIGINS: 'http://relief-ledger.example' }, /CORS origin/],
    ['demo clock', { DEMO_AS_OF: '2025-09-12' }, /DEMO_AS_OF must not be set/],
    ['dev codes', { AUTH_EXPOSE_DEV_CODES: 'true' }, /AUTH_EXPOSE_DEV_CODES must not be set/],
    ['seed switch', { ALLOW_SEED: 'true' }, /ALLOW_SEED must not be set/],
    ['seed password', { SEED_PASSWORD: 'a-long-seed-password-1' }, /SEED_PASSWORD must not be set/],
  ])('refuses production with %s', (_label, over, message) => {
    expect(() => parseEnv(production(over))).toThrow(message);
  });

  it('needs NODE_ENV and a loopback host outside production', () => {
    expect(() => parseEnv(production({ NODE_ENV: undefined }))).toThrow(/NODE_ENV must be set/);
    expect(() => parseEnv(production({ NODE_ENV: 'development', HOST: '0.0.0.0' }))).toThrow(/not a loopback address/);
  });

  it('returns sign-in codes only in development with the switch on a loopback host', () => {
    const e = (over: Partial<Env>) => ({ NODE_ENV: 'development', AUTH_EXPOSE_DEV_CODES: true, HOST: '127.0.0.1', ...over }) as Env;
    expect(devCodesExposed(e({}))).toBe(true);
    expect(devCodesExposed(e({ AUTH_EXPOSE_DEV_CODES: false }))).toBe(false);
    expect(devCodesExposed(e({ NODE_ENV: 'test' }))).toBe(false);
    expect(devCodesExposed(e({ NODE_ENV: 'production' }))).toBe(false);
    expect(devCodesExposed(e({ HOST: '0.0.0.0' }))).toBe(false);
  });

  it('reads where evidence files go and how large they may be (serverless hosting, 2026-11-29)', () => {
    expect(parseEnv(production())).toMatchObject({ STORAGE_DRIVER: 'local', MAX_UPLOAD_MB: 8 });
    expect(parseEnv(production({ STORAGE_DRIVER: 'vercel-blob', MAX_UPLOAD_MB: '4' }))).toMatchObject({ STORAGE_DRIVER: 'vercel-blob', MAX_UPLOAD_MB: 4 });
    expect(() => parseEnv(production({ STORAGE_DRIVER: 's3' }))).toThrow(/STORAGE_DRIVER/);
    expect(() => parseEnv(production({ MAX_UPLOAD_MB: '9' }))).toThrow(/MAX_UPLOAD_MB/);
    expect(() => parseEnv(production({ MAX_UPLOAD_MB: '0' }))).toThrow(/MAX_UPLOAD_MB/);
  });

  it('measures secret strength', () => {
    expect(secretBits('a'.repeat(100))).toBe(0);
    expect(secretBits('0123456789abcdef'.repeat(4))).toBe(256);
    expect(secretBits(strong('x'))).toBeGreaterThanOrEqual(256);
  });
});

describe('seeds (decision 11, DB-5, DB-8, DB-14)', () => {
  const ok = { NODE_ENV: 'development' as const, ALLOW_SEED: true, SEED_PASSWORD: 'a-long-seed-password' };
  it('refuses the demo seed in production, without ALLOW_SEED, without a password or on another host', () => {
    expect(demoSeedRefusal(ok, 'postgres://u:p@localhost:5460/relief_ledger')).toBeNull();
    expect(demoSeedRefusal({ ...ok, NODE_ENV: 'production' }, 'postgres://u:p@localhost:5460/relief_ledger')).toMatch(/production/);
    expect(demoSeedRefusal({ ...ok, ALLOW_SEED: false }, 'postgres://u:p@localhost:5460/relief_ledger')).toMatch(/ALLOW_SEED/);
    expect(demoSeedRefusal({ ...ok, SEED_PASSWORD: undefined }, 'postgres://u:p@localhost:5460/relief_ledger')).toMatch(/SEED_PASSWORD/);
    expect(demoSeedRefusal(ok, 'postgres://u:p@db.example.org:5432/relief_ledger')).toMatch(/this machine/);
  });

  it('cleans organisation names and finds near-duplicates with the same acronym', () => {
    expect(cleanOrgName('  Women�s  Aid Network ')).toBe("Women's Aid Network");
    expect(cleanOrgName('Relief�Organisation')).toBe('Relief Organisation');
    expect(cleanOrgName('ＡＣＦ')).toBe('ACF');
    expect(nameSimilarity('Action Against Hunger', 'Action Against Hunger')).toBe(1);
    const rows = [
      { id: 'a', name: 'Afghan Relief Committee', acronym: 'ARC', lastYear: 2023 },
      { id: 'b', name: 'Afghan Relief Committe', acronym: 'ARC', lastYear: 2025 },
      { id: 'c', name: 'American Refugee Council', acronym: 'ARC', lastYear: 2024 },
      { id: 'd', name: 'Afghan Relief Committee', acronym: null, lastYear: 2025 },
    ];
    const groups = duplicateGroups(rows);
    expect(groups.map((g) => g.map((r) => r.id))).toEqual([['b', 'a']]);
  });

  it('keeps the sign of funding amounts', () => {
    expect(signedInt('-1250000.4')).toBe(-1250000);
    expect(signedInt('')).toBe(0);
    expect(signedInt(undefined)).toBe(0);
    expect(signedInt('300.6')).toBe(301);
  });
});

describe('migration runner (DB-15)', () => {
  it('stops on a missing applied file or a new file that sorts before the last applied one', () => {
    expect(migrationProblems(['0001_a.sql', '0002_b.sql', '0003_c.sql'], ['0001_a.sql', '0002_b.sql'])).toEqual([]);
    expect(migrationProblems(['0001_a.sql', '0003_c.sql'], ['0001_a.sql', '0002_b.sql'])).toEqual(['Migration 0002_b.sql was applied but its file is missing.']);
    expect(migrationProblems(['0001_a.sql', '0002_late.sql', '0003_c.sql'], ['0001_a.sql', '0003_c.sql'])[0]).toMatch(/0002_late.sql sorts before 0003_c.sql/);
  });

  it('splits a no-transaction file into statements', () => {
    const sql = '-- migrate:no-transaction\nCREATE INDEX CONCURRENTLY a ON t (x);\n-- second\nCREATE INDEX CONCURRENTLY b ON t (y); -- trailing\n';
    expect(splitStatements(sql)).toEqual(['CREATE INDEX CONCURRENTLY a ON t (x)', 'CREATE INDEX CONCURRENTLY b ON t (y)']);
  });

  it('writes a SCRAM-SHA-256 verifier, never the password', () => {
    const v = scramVerifier('a-password-of-sorts', Buffer.alloc(16, 1));
    expect(v).toMatch(/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(v).not.toContain('a-password-of-sorts');
    expect(scramVerifier('a-password-of-sorts', Buffer.alloc(16, 1))).toBe(v);
  });
});

describe('sign-in and requests', () => {
  it('allows coordinator decisions for 15 minutes after a sign-in (SEC-28)', () => {
    const now = Date.parse('2025-09-12T10:00:00Z');
    expect(() => assertRecentSignIn({ authenticatedAt: new Date(now - 14 * 60_000) }, now)).not.toThrow();
    expect(() => assertRecentSignIn({ authenticatedAt: new Date(now - 16 * 60_000) }, now)).toThrow(ApiError);
    expect(() => assertRecentSignIn({ authenticatedAt: null }, now)).toThrow(/sign in again/i);
  });

  it('stores addresses shortened to /24 and /48 (SEC-14)', () => {
    expect(shortIp('203.0.113.77')).toBe('203.0.113.0');
    expect(shortIp('::ffff:198.51.100.9')).toBe('198.51.100.0');
    expect(shortIp('2001:db8:1234:5678::1')).toMatch(/^2001:db8:1234:/);
    expect(shortIp(null)).toBeNull();
  });

  it('takes a retry key from the body or the Idempotency-Key header (AND-R-10)', () => {
    const req = (h?: string) => ({ headers: h === undefined ? {} : { 'idempotency-key': h } });
    expect(idempotencyKey(req(), null, 's', {})).toBeNull();
    const a = idempotencyKey(req('key-12345678'), null, 'scope', { x: 1 })!;
    const b = idempotencyKey(req(), 'key-12345678', 'scope', { x: 1 })!;
    expect(a).toEqual(b);
    expect(idempotencyKey(req(), 'key-12345678', 'scope', { x: 2 })!.hash).not.toBe(a.hash);
    expect(() => idempotencyKey(req('bad key!'), null, 's', {})).toThrow(ApiError);
    expect(() => idempotencyKey(req('key-12345678'), 'other-key-123', 's', {})).toThrow(/differ/);
  });

  it('refuses control characters and line breaks in one-line fields (SEC-22, SEC-27)', () => {
    expect(controlCharErrors({ q: 'Noorgal\u0000' })).toHaveLength(1);
    expect(controlCharErrors({ name: 'Two\nlines' })).toHaveLength(1);
    expect(controlCharErrors({ note: 'Two\nlines are fine in a note' })).toEqual([]);
  });

  it('checks recordedAt against the start of the emergency only: a device clock ahead is not refused (decision 8, 2026-11-20)', () => {
    expect(checkRecordedAt('2025-09-12T09:59:00Z', '2025-08-31')).toBeNull();
    expect(checkRecordedAt('2099-01-01T00:00:00Z', '2025-08-31')).toBeNull();
    // The emergency starts at midnight Kabul time (UTC+4:30).
    expect(checkRecordedAt('2025-08-30T19:29:59Z', '2025-08-31')?.message).toMatch(/before the emergency started/);
    expect(checkRecordedAt('2025-08-30T19:30:00Z', '2025-08-31')).toBeNull();
    expect(checkRecordedAt('not a time', '2025-08-31')?.message).toMatch(/ISO 8601/);
    expect(checkRecordedAt(null, '2025-08-31')).toBeNull();
  });

  it('accepts a delivery date at most one day after the application\'s today (2026-11-20)', () => {
    expect(latestDeliveredOn('2025-09-12')).toBe('2025-09-13');
    expect(latestDeliveredOn('2025-12-31')).toBe('2026-01-01');
  });
});

describe('ledger maths and dates', () => {
  it('caps village gaps so they never add up to more than the district gap (A-14)', () => {
    const places = [makeCell('NFI', 10, 0, 0), makeCell('NFI', 30, 0, 0)];
    const capped = capPlaceMissing(20, places);
    expect(capped.map((c) => c.missing)).toEqual([5, 15]);
    expect(capped.map((c) => c.coveredInDistrict)).toEqual([5, 15]);
    expect(capPlaceMissing(50, places).map((c) => c.missing)).toEqual([10, 30]);
    expect(capPlaceMissing(0, places).map((c) => c.missing)).toEqual([0, 0]);
  });

  it('expires pledges 14 days after their date (decision 10)', () => {
    expect(pledgeExpiryCutoff('2025-09-12')).toBe('2025-08-29');
  });

  it('quotes every CSV text cell and neutralises formulas (SEC-20)', () => {
    expect(csvCell('=1+1')).toBe(`"'=1+1"`);
    expect(csvCell('  @SUM(A1)')).toBe(`"'  @SUM(A1)"`);
    expect(csvCell('\tcmd')).toBe(`"'\tcmd"`);
    expect(csvCell('a;=cmd|calc')).toBe('"a;=cmd|calc"');
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });

  it('names a deleted account with a placeholder nobody can own', () => {
    expect(deletedEmail('00000000-0000-0000-0000-000000000001')).toMatch(/^former-[0-9a-f]{24}@deleted\.invalid$/);
  });
});

describe('evidence files (decision 6, SEC-21)', () => {
  it('re-encodes images without metadata and within 2560 px', async () => {
    const jpeg = await sharp({ create: { width: 4000, height: 30, channels: 3, background: '#336699' } })
      .jpeg()
      .withExif({ IFD0: { Artist: 'someone-private' } })
      .toBuffer();
    const out = await cleanImage(jpeg, 'image/jpeg');
    expect(out.width).toBe(2560);
    expect(out.data.includes(Buffer.from('someone-private'))).toBe(false);
    expect((await sharp(out.data).metadata()).exif).toBeUndefined();
  });

  it('refuses images over 40 megapixels', async () => {
    const png = await sharp({ create: { width: 8000, height: 5001, channels: 3, background: '#000000' } }).png().toBuffer();
    await expect(cleanImage(png, 'image/png')).rejects.toThrow(ApiError);
  });

  it('finds active content in PDFs', () => {
    expect(pdfActiveContent(Buffer.from('%PDF-1.4\n1 0 obj << /S /JavaScript /JS (app.alert(1)) >> endobj\n%%EOF', 'latin1'))).toBe('JavaScript');
    // Names written with #xx escapes are decoded first.
    expect(pdfActiveContent(Buffer.from('%PDF-1.4\n1 0 obj << /S /Java#53cript >> endobj\n%%EOF', 'latin1'))).toBe('JavaScript');
    expect(pdfActiveContent(Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n', 'latin1'))).toBeNull();
  });
});

describe('password policy (SEC-16)', () => {
  it('refuses easy passwords and accepts a long unrelated one', () => {
    expect(passwordProblem('aaaaaaaaaaaa')).toMatch(/different characters/);
    expect(passwordProblem('123456789012')).toMatch(/runs/);
    expect(passwordProblem('qwertyuiopas')).toMatch(/runs/);
    expect(passwordProblem('Password2025!')).toMatch(/common/);
    expect(passwordProblem('Kabul123456!')).toMatch(/common/);
    expect(passwordProblem('farida-noori-77', { email: 'farida.noori@hkrc.example' })).toMatch(/email/);
    expect(passwordProblem('green-Hindu-Kush-relief', { orgName: 'Hindu Kush Relief' })).toMatch(/organisation/);
    expect(passwordProblem('correct horse battery staple')).toBeNull();
  });
});
