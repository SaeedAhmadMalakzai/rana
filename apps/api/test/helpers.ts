import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Response } from 'supertest';
import { Pool } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { Mailer } from '../src/auth/mailer';
import { env } from '../src/config/env';

/** Seeded accounts (see src/seed/demo.ts). They all share SEED_PASSWORD. */
export const USERS = {
  farida: 'farida.noori@hkrc.example', // org_admin, HKRC (verified)
  hamid: 'hamid.safi@hkrc.example', // member, HKRC
  laila: 'laila.hashimi@northlight.example', // member, Northlight (another organisation)
  nasrin: 'nasrin.ahmadzai@sheltercluster-east.example', // coordinator
  omid: 'omid.rahmani@sheltercluster-east.example', // coordinator
  admin: 'admin@relief-ledger.example', // admin
} as const;

export const KUNAR = 'kunar-nangarhar-earthquake-2025';
/** Write tests use the floods emergency so the Kunar grid stays exactly as seeded. */
export const FLOODS = 'eastern-flash-floods-2025';

export const seedPassword = (): string => env().SEED_PASSWORD ?? 'test-password-0123456789';

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; role: string };
  org: { id: string; acronym: string | null } | null;
}

export async function createApp(): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
  configureApp(app);
  await app.init();
  return app;
}

export const http = (app: NestExpressApplication) => request(app.getHttpServer());

/** The newest message to an address (MAIL_MODE=memory in tests). */
export function lastMail(app: NestExpressApplication, email: string): { subject: string; text: string } {
  const m = app.get(Mailer).lastTo(email);
  if (!m) throw new Error(`no mail to ${email}`);
  return m;
}

/** The 6-digit code in the newest message to an address. Codes are never in responses outside development. */
export function lastCode(app: NestExpressApplication, email: string): string {
  const code = /\b(\d{6})\b/.exec(lastMail(app, email).text)?.[1];
  if (!code) throw new Error(`no code in the last mail to ${email}`);
  return code;
}

/** The link in the newest message to an address (invitations, password resets). */
export function lastLink(app: NestExpressApplication, email: string): string {
  const link = /https?:\/\/\S+/.exec(lastMail(app, email).text)?.[0];
  if (!link) throw new Error(`no link in the last mail to ${email}`);
  return link;
}

/** The token of an invitation or reset link: it travels in the fragment, never in the query (kept out of logs). */
export function tokenFromLink(link: string): string {
  const u = new URL(link);
  expect(u.searchParams.get('token')).toBeNull();
  const token = new URLSearchParams(u.hash.slice(1)).get('token');
  if (!token) throw new Error('no token in the link');
  return token;
}

export async function startSignIn(app: NestExpressApplication, email: string, password = seedPassword()): Promise<{ challengeId: string; devCode: string }> {
  const res = await http(app).post('/v1/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  expect(res.body.devCode).toBeUndefined();
  return { challengeId: res.body.challengeId as string, devCode: lastCode(app, email) };
}

export async function signIn(app: NestExpressApplication, email: string, client: 'web' | 'ios' | 'android' = 'web'): Promise<Session> {
  const { challengeId, devCode } = await startSignIn(app, email);
  const res = await http(app).post('/v1/auth/verify').send({ challengeId, code: devCode, client });
  if (res.status !== 200) throw new Error(`verify ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Session;
}

export const bearer = (s: Session): Record<string, string> => ({ Authorization: `Bearer ${s.accessToken}` });

/** Direct database access for assertions the API does not expose (test database only). */
export function testPool(): Pool {
  const url = env().DATABASE_URL_TEST;
  if (!url) throw new Error('DATABASE_URL_TEST is not set');
  return new Pool({ connectionString: url, max: 2 });
}

export const uuid = (): string => randomUUID();

export function expectProblem(res: Response, status: number, code?: string): void {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
  if (code) expect(res.body.code).toBe(code);
  // Problem details never carry internals.
  expect(JSON.stringify(res.body)).not.toMatch(/stack|SELECT |INSERT |node_modules/);
}

/** A 1x1 PNG (valid magic bytes) for upload tests. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
