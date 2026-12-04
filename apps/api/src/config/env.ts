import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { z } from 'zod';

/**
 * Environment configuration, validated once at start-up.
 * Values come from the process environment; outside production `apps/api/.env`
 * is loaded first (Node's built-in loader, no extra dependency).
 */

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/** Optional keys: an empty value in .env counts as "not set". */
const opt = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const EnvSchema = z.object({
  // No default: an instance must say what it is (SEC-2).
  NODE_ENV: z.enum(['development', 'test', 'production'], { error: 'NODE_ENV must be set to development, test or production' }),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4600),
  /** The API connects as the non-owner application role (relief_ledger_app). */
  DATABASE_URL: z.string().url(),
  DATABASE_URL_TEST: opt(z.string().url()),
  /** Migrations and seeds run as the owner role. Falls back to DATABASE_URL when not set. */
  MIGRATION_DATABASE_URL: opt(z.string().url()),
  MIGRATION_DATABASE_URL_TEST: opt(z.string().url()),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('relief-ledger-api'),
  JWT_AUDIENCE: z.string().min(1).default('relief-ledger'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  CODE_PEPPER: z.string().min(32, 'CODE_PEPPER must be at least 32 characters'),
  CORS_ORIGINS: z.string().default('http://localhost:3600,http://127.0.0.1:3600'),
  STORAGE_DIR: z.string().min(1).default('./storage'),
  /**
   * Where evidence files are kept. local: STORAGE_DIR on this machine. vercel-blob: the private
   * Vercel Blob store connected to the project (serverless hosting has no disk that lasts).
   */
  STORAGE_DRIVER: z.enum(['local', 'vercel-blob']).default('local'),
  /** Largest evidence file accepted, in MB. Vercel takes request bodies up to 4.5 MB, so a deployment there sets 4. */
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(8).default(8),
  RATE_LIMIT_AUTH_PER_MIN: z.coerce.number().int().min(1).default(10),
  /** Ceiling per client address across all emails on the sign-in routes (SEC-5). */
  RATE_LIMIT_AUTH_IP_PER_MIN: z.coerce.number().int().min(1).default(30),
  RATE_LIMIT_DEFAULT_PER_MIN: z.coerce.number().int().min(1).default(300),
  /**
   * All page reads of the web server together (requests with TRUSTED_PROXY_SECRET that name no
   * visitor). The web server keeps each answer for a minute, so this is new pages drawn per minute.
   */
  RATE_LIMIT_WEB_PER_MIN: z.coerce.number().int().min(1).default(1200),
  TRUST_PROXY: bool.default(false),
  /** Shared secret of the web BFF. Only requests carrying it may name the client address in X-Forwarded-For. */
  TRUSTED_PROXY_SECRET: opt(z.string().min(32, 'TRUSTED_PROXY_SECRET must be at least 32 characters')),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  WEB_BASE_URL: z.string().url().default('http://localhost:3600'),
  /** smtp: real delivery (required in production). dev-file: storage/dev-mail. memory: tests only. disabled: dropped. */
  MAIL_MODE: z.enum(['smtp', 'dev-file', 'memory', 'disabled']).default('dev-file'),
  SMTP_URL: opt(z.string().url().refine((u) => /^smtps?:\/\//.test(u), 'SMTP_URL must start with smtp:// or smtps://')),
  MAIL_FROM: opt(z.string().min(3).max(200).refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'MAIL_FROM must be one line')),
  /** devCode / devLink in responses: only when NODE_ENV=development as well (SEC-2). */
  AUTH_EXPOSE_DEV_CODES: bool.default(false),
  /** Demo mode: the application clock is pinned to this Kabul date (decision 10). */
  DEMO_AS_OF: opt(z.string().regex(DATE_RE, 'DEMO_AS_OF must be YYYY-MM-DD')),
  /** The demo seed refuses to run without it (decision 3). */
  ALLOW_SEED: bool.default(false),
  /** Outside production the API listens on loopback only, unless this is set. */
  ALLOW_REMOTE_DEV: bool.default(false),
  /**
   * In-process job runner (decision 12): a timer in this process. Tests switch it off and call the jobs
   * directly; serverless hosting switches it off and a scheduler calls GET /v1/internal/tick instead.
   */
  JOBS_ENABLED: bool.default(true),
  SEED_PASSWORD: opt(z.string().min(16)),
  /**
   * Automatic source refresh (USGS, GDACS, FTS, OCHA incidents; src/refresh).
   * timer: this process checks every 10 minutes (a long-running server).
   * cron: nothing runs in-process; a scheduler calls GET /v1/internal/refresh with CRON_SECRET (serverless hosting).
   * off: no refresh (tests).
   */
  REFRESH_MODE: z.enum(['timer', 'cron', 'off']).default('timer'),
  /** Bearer secret for GET /v1/internal/refresh. Unset: the route answers 404. */
  CRON_SECRET: opt(z.string().min(32, 'CRON_SECRET must be at least 32 characters')),
  /** Sign in with Google: the OAuth client id(s) an ID token must be issued to (comma-separated). Unset: no Google sign-in. */
  GOOGLE_CLIENT_ID: opt(z.string().min(10).max(1000)),
  /** Development and tests only: where Google's signing keys are read (default Google's own). Refused in production. */
  GOOGLE_JWKS_URL: opt(z.string().url()),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

/** apps/api root (works from src/ with tsx and from dist/ with node). */
export const API_ROOT = path.resolve(__dirname, '..', '..');

export function loadEnvFile(): void {
  const file = path.join(API_ROOT, '.env');
  if (process.env.NODE_ENV !== 'production' && existsSync(file)) {
    // Does not override variables that are already set in the environment.
    process.loadEnvFile(file);
  }
}

export function env(): Env {
  if (cached) return cached;
  loadEnvFile();
  cached = parseEnv(process.env);
  return cached;
}

/** Parses and checks a configuration; throws one error listing every problem. Exported for tests. */
export function parseEnv(source: NodeJS.ProcessEnv | Record<string, string | undefined>): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const problems = configProblems(parsed.data);
  if (problems.length) throw new Error(`Invalid environment configuration: ${problems.join('; ')}`);
  return parsed.data;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase();
  if (LOOPBACK_HOSTS.has(h) || h.endsWith('.localhost')) return true;
  return isIP(h) === 4 && h.startsWith('127.');
}

/**
 * Rough strength of a secret in bits: length times the bits per character of the
 * smallest common alphabet that holds it (hex 4, base64url 6, printable ASCII 6.5).
 * A secret with fewer than 16 different characters counts as weak whatever its length.
 */
export function secretBits(secret: string): number {
  if (new Set(secret).size < 16) return 0;
  const perChar = /^[0-9a-f]+$/i.test(secret) ? 4 : /^[A-Za-z0-9_\-+/=]+$/.test(secret) ? 6 : 6.5;
  return Math.floor(secret.length * perChar);
}

const MIN_SECRET_BITS = 256;

function configProblems(e: Env): string[] {
  const out: string[] = [];
  if (e.MAIL_MODE === 'smtp' && (!e.SMTP_URL || !e.MAIL_FROM)) out.push('MAIL_MODE=smtp needs SMTP_URL and MAIL_FROM');
  if (e.MAIL_MODE === 'memory' && e.NODE_ENV !== 'test') out.push('MAIL_MODE=memory is for tests only');
  if (e.DEMO_AS_OF && Number.isNaN(Date.parse(`${e.DEMO_AS_OF}T00:00:00Z`))) out.push('DEMO_AS_OF is not a real date');
  if (e.REFRESH_MODE === 'cron' && !e.CRON_SECRET) out.push('REFRESH_MODE=cron needs CRON_SECRET (the scheduler calls GET /v1/internal/refresh with it)');

  if (e.NODE_ENV === 'production') {
    if (e.MAIL_MODE !== 'smtp') out.push('production needs MAIL_MODE=smtp with SMTP_URL and MAIL_FROM');
    const secrets: Array<[string, string | undefined]> = [
      ['JWT_SECRET', e.JWT_SECRET],
      ['CODE_PEPPER', e.CODE_PEPPER],
      ['TRUSTED_PROXY_SECRET', e.TRUSTED_PROXY_SECRET],
      ['CRON_SECRET', e.CRON_SECRET],
    ];
    for (const [name, value] of secrets) {
      if (value !== undefined && secretBits(value) < MIN_SECRET_BITS) out.push(`${name} is too weak (use 32 random bytes, e.g. base64url of randomBytes(32))`);
    }
    const values = secrets.map(([, v]) => v).filter((v): v is string => v !== undefined);
    if (new Set(values).size !== values.length) out.push('JWT_SECRET, CODE_PEPPER, TRUSTED_PROXY_SECRET and CRON_SECRET must all differ');
    const web = safeUrl(e.WEB_BASE_URL);
    if (!web || web.protocol !== 'https:' || isLoopbackHost(web.hostname)) out.push('WEB_BASE_URL must be a public https address in production');
    for (const origin of e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)) {
      const u = safeUrl(origin);
      if (!u || u.protocol !== 'https:' || isLoopbackHost(u.hostname)) out.push(`CORS origin ${origin} must be a public https address in production`);
    }
    if (e.SEED_PASSWORD) out.push('SEED_PASSWORD must not be set in production');
    if (e.DEMO_AS_OF) out.push('DEMO_AS_OF must not be set in production');
    if (e.AUTH_EXPOSE_DEV_CODES) out.push('AUTH_EXPOSE_DEV_CODES must not be set in production');
    if (e.ALLOW_SEED) out.push('ALLOW_SEED must not be set in production');
    if (e.GOOGLE_JWKS_URL) out.push('GOOGLE_JWKS_URL must not be set in production (Google\'s own keys are used)');
  } else {
    if (!isLoopbackHost(e.HOST) && !e.ALLOW_REMOTE_DEV) out.push(`HOST=${e.HOST} is not a loopback address; outside production set ALLOW_REMOTE_DEV=true to listen on it`);
    if (e.AUTH_EXPOSE_DEV_CODES && !isLoopbackHost(e.HOST)) out.push('AUTH_EXPOSE_DEV_CODES needs a loopback HOST');
  }
  return out;
}

function safeUrl(v: string): URL | null {
  try {
    return new URL(v);
  } catch {
    return null;
  }
}

/** For tests that need to tweak configuration before the app boots. */
export function resetEnvCache(): void {
  cached = null;
}

export function isProduction(): boolean {
  return env().NODE_ENV === 'production';
}

/** devCode / devLink are returned only in development with the explicit switch (decision 3). */
export function devCodesExposed(e: Env = env()): boolean {
  return e.NODE_ENV === 'development' && e.AUTH_EXPOSE_DEV_CODES && isLoopbackHost(e.HOST);
}

export function corsOrigins(): string[] {
  return env()
    .CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function storageRoot(): string {
  const dir = env().STORAGE_DIR;
  return path.isAbsolute(dir) ? dir : path.join(API_ROOT, dir);
}

/** URL the migration and seed tools use: the owner role when configured. */
export function migrationUrl(test: boolean): string | undefined {
  const e = env();
  return test ? (e.MIGRATION_DATABASE_URL_TEST ?? e.DATABASE_URL_TEST) : (e.MIGRATION_DATABASE_URL ?? e.DATABASE_URL);
}
