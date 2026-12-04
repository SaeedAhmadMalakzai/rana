import { Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { devCodesExposed, env } from '../config/env';
import { ApiError, conflict, invalidField, notFound } from '../common/problem';
import { RequestMeta } from '../common/http';
import { Actor, audit } from '../common/audit';
import { randomToken, slugify } from '../common/ids';
import { iso, isoOrThrow, kabulToday } from '../common/time';
import { ClaimRef, CodeRequired, GoogleJoinInput, GoogleSignInInput, GoogleSignInResult, JoinInput, JoinStarted, Session, SessionsList, TOrgRef, TUser } from '../contract/schemas';
import { coordinatorIds, notify, orgAdminIds } from '../notifications/notifications.service';
import { AuthContext, Role, SessionClient } from './decorators';
import { GoogleIdTokens } from './google';
import { Mailer, oneLine } from './mailer';
import { passwordProblem, PasswordContext } from './password-policy';
import { dummyHash, hashPassword, verifyPassword } from './passwords';
import { maskEmail, newRefreshToken, newSignInCode, openPair, pepperedHash, safeEqualHex, sealPair, signAccessToken } from './tokens';

/** docs/API_CONTRACT.md "Auth" and contract v1.1 rule 2, with the 2026-11-20 audit fixes. */
export const CODE_TTL_MINUTES = 10;
export const MAX_CODE_ATTEMPTS = 5;
/** Wrong codes counted per account across challenges (decision 4). */
export const MAX_CODE_FAILURES = 5;
export const CODE_FAILURE_WINDOW_MINUTES = 15;
export const SIGNIN_PAUSE_MINUTES = 15;
export const RESEND_AFTER_SECONDS = 60;
export const MAX_RESENDS = 5;
/** New sign-in challenges per account per hour (SEC-4). */
export const MAX_CHALLENGES_PER_HOUR = 10;
/** Absolute lifetime of a session, whatever the refreshes (SEC-14, decision 12). */
export const SESSION_MAX_DAYS = 90;
/** A rotated refresh token used again within this many seconds gets the same new pair (AND-R-2). */
export const REFRESH_GRACE_SECONDS = 60;
const RESET_TTL_MINUTES = 60;
const INVITATION_TTL_DAYS = 7;
/** An invitation can be sent again at most this many times (W-23); the database CHECK agrees. */
const MAX_INVITATION_RESENDS = 5;
/** Invitations an organisation can send per day (SEC-7). */
export const MAX_INVITATIONS_PER_DAY = 20;
/** Join applications per client address and per email per day (SEC-6). */
export const MAX_JOINS_PER_IP_PER_DAY = 10;
export const MAX_JOINS_PER_EMAIL_PER_DAY = 5;
/** How long a join whose mailbox Google proved may take to fill in (POST /auth/join/google). */
export const GOOGLE_JOIN_TTL_MINUTES = 30;

interface InvitationDbRow {
  id: string;
  email: string;
  name: string;
  job_title: string | null;
  role: 'member' | 'org_admin';
  expires_at: Date;
  created_at: Date;
  last_sent_at: Date;
  resends: number;
}

type ClientKind = SessionClient;

interface UserRow {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: Role;
  org_id: string | null;
  status: 'active' | 'disabled';
  /** Null for an account made with Google until a password is set (migration 0007). */
  password_hash: string | null;
  signin_paused_until: Date | null;
  job_title: string | null;
  created_at: Date;
  google_sub: string | null;
}

const USER_COLUMNS = 'id, email, name, phone, role, org_id, status, password_hash, signin_paused_until, job_title, created_at, google_sub';

/** How a session's sign-in was proved (refresh_tokens.auth_method). Only password_code counts for SEC-28 step-up. */
type AuthMethod = 'password_code' | 'google';

/** What a join application stores until the mailbox is proven (no password, no email). */
interface JoinPayload {
  orgName: string;
  acronym: string | null;
  orgType: string;
  registrationNo: string | null;
  website: string | null;
  contactName: string;
  provinces: string[];
  existingOrgId: string | null;
  jobTitle: string | null;
  phone: string | null;
  networks: string[];
  clusters: string[];
  publicEmail: string | null;
  /** Google joins only: the name Google sent, until the form is filled in. */
  googleName?: string | null;
}

/** Session family carried over by a refresh: same absolute end, same sign-in time and method. */
interface FamilyInfo {
  id: string;
  sessionExpiresAt: Date;
  authenticatedAt: Date;
  authMethod: AuthMethod;
}

export const toUser = (u: Omit<UserRow, 'password_hash' | 'status' | 'signin_paused_until' | 'google_sub'>): TUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  phone: u.phone,
  role: u.role,
  orgId: u.org_id,
  createdAt: isoOrThrow(u.created_at),
  jobTitle: u.job_title,
});

export async function orgRefOf(db: Queryable, orgId: string | null): Promise<TOrgRef | null> {
  if (!orgId) return null;
  return queryOne<TOrgRef>(db, `SELECT id, slug, name, acronym, type, status FROM organisations WHERE id = $1`, [orgId]);
}

const actorOf = (u: Pick<UserRow, 'id' | 'role' | 'org_id'>): Actor => ({ userId: u.id, role: u.role, orgId: u.org_id });

const pausedProblem = (until: Date): ApiError =>
  new ApiError('rate_limited', {
    detail: `Too many wrong codes. Sign-in is paused until ${until.toISOString().slice(11, 16)} UTC (${until.toISOString()}).`,
    retryAfter: Math.max(1, (until.getTime() - Date.now()) / 1000),
  });

const codeExpired = (): ApiError => new ApiError('code_invalid', { detail: 'This code has expired. Sign in again to get a new one.' });

/** A join application that can no longer be finished (expired, ended after 5 wrong codes, or already used). */
const joinEnded = (detail = 'This application has expired. Send it again to get a new code.'): ApiError =>
  new ApiError('code_invalid', { detail, errors: [{ field: 'joinId', message: 'This application can no longer be finished.' }] });

const googleJoinExpired = (): ApiError =>
  new ApiError('code_invalid', {
    detail: 'This Google sign-up has expired or was already used. Continue with Google again.',
    errors: [{ field: 'joinToken', message: 'Expired or already used.' }],
  });

const dailyJoinLimit = (): ApiError => new ApiError('rate_limited', { detail: 'Too many applications today. Try again tomorrow.', retryAfter: 3600 });

const joinLimitReached = (c: { byIp: number; byEmail: number }): boolean => c.byIp >= MAX_JOINS_PER_IP_PER_DAY || c.byEmail >= MAX_JOINS_PER_EMAIL_PER_DAY;

const googleOff = (): ApiError => new ApiError('not_found', { detail: 'Signing in with Google is not set up here.' });

const isPaused = (u: Pick<UserRow, 'signin_paused_until'>): boolean => !!u.signin_paused_until && u.signin_paused_until.getTime() > Date.now();

/** Short device label from the User-Agent, e.g. "Safari on iPhone". No fingerprinting beyond that. */
export function deviceLabel(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : null;
  const app = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /okhttp|Dalvik/i.test(ua) ? 'Android app' : /CFNetwork|Darwin/.test(ua) ? 'iOS app' : null;
  if (app && os) return `${app} on ${os}`;
  return (app ?? os ?? ua.slice(0, 60)).slice(0, 120);
}

export function clientOf(ua: string | null, explicit: ClientKind | null | undefined): ClientKind {
  if (explicit) return explicit;
  if (ua && /okhttp|Dalvik/i.test(ua)) return 'android';
  if (ua && /CFNetwork|Darwin/.test(ua) && !/Mozilla/.test(ua)) return 'ios';
  return 'web';
}

/** Links carry their token in the fragment, so it never reaches a server log or a Referer (SEC-15). */
export const resetLink = (token: string): string => `${env().WEB_BASE_URL}/sign-in/reset#token=${token}`;
export const invitationLink = (token: string): string => `${env().WEB_BASE_URL}/sign-in/invitation#token=${token}`;

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly mailer: Mailer,
    private readonly google: GoogleIdTokens,
    @InjectPinoLogger(AuthService.name) private readonly log: PinoLogger,
  ) {}

  // -------------------------------------------------------------------------
  // Two-step sign-in
  // -------------------------------------------------------------------------

  async login(email: string, password: string, meta: RequestMeta): Promise<z.infer<typeof CodeRequired>> {
    const u = await queryOne<UserRow>(this.db.pool, `SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [email]);
    // Same work and the same answer for unknown emails, wrong passwords, disabled accounts and
    // accounts made with Google that have no password yet (they sign in with Google or set one with "Forgot password").
    const hash = u?.password_hash ?? null;
    const ok = hash ? await verifyPassword(hash, password) : (await verifyPassword(await dummyHash(), password), false);
    // While sign-in is paused every password gets the same answer, so a pause does not confirm a guess (SEC-4).
    if (u && u.status === 'active' && isPaused(u)) throw pausedProblem(u.signin_paused_until!);
    if (!u || !ok || u.status !== 'active') {
      throw new ApiError('unauthenticated', { detail: 'The email or password is not right.' });
    }

    const challengeId = randomUUID();
    const code = newSignInCode();
    const allowed = await this.db.tx(async (tx) => {
      await tx.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [u.id]);
      const recent = await queryOne<{ n: number }>(tx, `SELECT count(*)::int AS n FROM auth_challenges WHERE user_id = $1 AND created_at > now() - interval '1 hour'`, [u.id]);
      if ((recent?.n ?? 0) >= MAX_CHALLENGES_PER_HOUR) return false;
      // A new challenge ends every older one (decision 4).
      await tx.query(`UPDATE auth_challenges SET dead_at = now() WHERE user_id = $1 AND consumed_at IS NULL AND dead_at IS NULL`, [u.id]);
      await tx.query(
        `INSERT INTO auth_challenges (id, user_id, code_hash, expires_at, ip, last_sent_at)
         VALUES ($1, $2, $3, now() + make_interval(mins => $4), $5::inet, now())`,
        [challengeId, u.id, pepperedHash(code, `signin:${challengeId}`), CODE_TTL_MINUTES, meta.ip],
      );
      return true;
    });
    if (!allowed) throw new ApiError('rate_limited', { detail: 'Too many sign-in attempts for this account. Try again in an hour.', retryAfter: 3600 });
    await this.sendCode(u.email, code);
    return this.codeRequired(challengeId, u.email, code);
  }

  async verify(challengeId: string, code: string, meta: RequestMeta, client: ClientKind | null | undefined, device: string | null | undefined): Promise<z.infer<typeof Session>> {
    type Outcome = { kind: 'ok'; session: z.infer<typeof Session> } | { kind: 'expired' } | { kind: 'paused'; until: Date } | { kind: 'wrong'; left: number };
    const outcome = await this.db.tx<Outcome>(async (tx) => {
      const ch = await queryOne<{
        id: string;
        user_id: string;
        code_hash: string;
        attempts: number;
        expired: boolean;
        consumed_at: Date | null;
        dead_at: Date | null;
      }>(
        tx,
        `SELECT id, user_id, code_hash, attempts, expires_at <= now() AS expired, consumed_at, dead_at
           FROM auth_challenges WHERE id = $1 FOR UPDATE`,
        [challengeId],
      );
      if (!ch || ch.expired || ch.consumed_at || ch.dead_at) return { kind: 'expired' };
      const u = await queryOne<UserRow>(tx, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 FOR UPDATE`, [ch.user_id]);
      if (!u || u.status !== 'active') return { kind: 'expired' };
      if (isPaused(u)) return { kind: 'paused', until: u.signin_paused_until! };

      if (!safeEqualHex(pepperedHash(code, `signin:${ch.id}`), ch.code_hash)) {
        const attempts = ch.attempts + 1;
        await tx.query(`INSERT INTO auth_failures (user_id) VALUES ($1)`, [u.id]);
        const f = await queryOne<{ n: number }>(
          tx,
          `SELECT count(*)::int AS n FROM auth_failures WHERE user_id = $1 AND at > now() - make_interval(mins => $2)`,
          [u.id, CODE_FAILURE_WINDOW_MINUTES],
        );
        const failures = f?.n ?? attempts;
        if (failures >= MAX_CODE_FAILURES || attempts >= MAX_CODE_ATTEMPTS) {
          // The account's sign-in pauses for 15 minutes; every open code dies with it.
          await tx.query(`UPDATE auth_challenges SET attempts = $2 WHERE id = $1`, [ch.id, attempts]);
          await tx.query(`UPDATE auth_challenges SET dead_at = now() WHERE user_id = $1 AND consumed_at IS NULL AND dead_at IS NULL`, [u.id]);
          const p = await queryOne<{ until: Date }>(
            tx,
            `UPDATE users SET signin_paused_until = now() + make_interval(mins => $2) WHERE id = $1 RETURNING signin_paused_until AS until`,
            [u.id, SIGNIN_PAUSE_MINUTES],
          );
          await audit(tx, actorOf(u), meta, 'auth.signin_paused', 'user', u.id, null, { failures, until: p!.until.toISOString() });
          return { kind: 'paused', until: p!.until };
        }
        await tx.query(`UPDATE auth_challenges SET attempts = $2 WHERE id = $1`, [ch.id, attempts]);
        return { kind: 'wrong', left: Math.max(1, Math.min(MAX_CODE_ATTEMPTS - attempts, MAX_CODE_FAILURES - failures)) };
      }

      await tx.query(`UPDATE auth_challenges SET consumed_at = now() WHERE id = $1`, [ch.id]);
      await tx.query(`UPDATE users SET last_login_at = now(), signin_paused_until = NULL WHERE id = $1`, [u.id]);
      await tx.query(`DELETE FROM auth_failures WHERE user_id = $1`, [u.id]);
      const kind = clientOf(meta.userAgent, client);
      const session = await this.createSession(tx, u, meta, kind, device?.trim() || deviceLabel(meta.userAgent));
      await audit(tx, actorOf(u), meta, 'auth.signed_in', 'user', u.id, null, { client: kind });
      return { kind: 'ok', session };
    });
    switch (outcome.kind) {
      case 'ok':
        return outcome.session;
      case 'expired':
        throw codeExpired();
      case 'paused':
        throw pausedProblem(outcome.until);
      case 'wrong':
        throw new ApiError('code_invalid', {
          detail: `The code is not right. ${outcome.left} ${outcome.left === 1 ? 'try' : 'tries'} left.`,
          errors: [{ field: 'code', message: 'The code is not right.' }],
        });
    }
  }

  async resend(challengeId: string): Promise<z.infer<typeof CodeRequired>> {
    type Outcome = { kind: 'ok'; email: string; code: string } | { kind: 'expired' } | { kind: 'paused'; until: Date } | { kind: 'wait'; seconds: number } | { kind: 'limit' };
    const outcome = await this.db.tx<Outcome>(async (tx) => {
      const ch = await queryOne<{ id: string; user_id: string; resends: number; wait: number; expired: boolean; consumed_at: Date | null; dead_at: Date | null }>(
        tx,
        `SELECT id, user_id, resends, GREATEST(0, $2 - EXTRACT(EPOCH FROM now() - last_sent_at))::int AS wait,
                expires_at <= now() AS expired, consumed_at, dead_at
           FROM auth_challenges WHERE id = $1 FOR UPDATE`,
        [challengeId, RESEND_AFTER_SECONDS],
      );
      if (!ch || ch.expired || ch.consumed_at || ch.dead_at) return { kind: 'expired' };
      const u = await queryOne<UserRow>(tx, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [ch.user_id]);
      if (!u || u.status !== 'active') return { kind: 'expired' };
      if (isPaused(u)) return { kind: 'paused', until: u.signin_paused_until! };
      if (ch.wait > 0) return { kind: 'wait', seconds: ch.wait };
      if (ch.resends >= MAX_RESENDS) return { kind: 'limit' };
      const code = newSignInCode();
      await tx.query(`UPDATE auth_challenges SET code_hash = $2, last_sent_at = now(), resends = resends + 1 WHERE id = $1`, [
        ch.id,
        pepperedHash(code, `signin:${ch.id}`),
      ]);
      return { kind: 'ok', email: u.email, code };
    });
    switch (outcome.kind) {
      case 'ok':
        await this.sendCode(outcome.email, outcome.code);
        return this.codeRequired(challengeId, outcome.email, outcome.code);
      case 'expired':
        throw codeExpired();
      case 'paused':
        throw pausedProblem(outcome.until);
      case 'wait':
        throw new ApiError('rate_limited', { detail: `You can ask for a new code in ${outcome.seconds} seconds.`, retryAfter: outcome.seconds });
      case 'limit':
        throw new ApiError('rate_limited', { detail: 'Too many codes were sent. Sign in again to start over.' });
    }
  }

  private codeRequired(challengeId: string, email: string, code: string): z.infer<typeof CodeRequired> {
    const body: z.infer<typeof CodeRequired> = { status: 'code_required', challengeId, sentTo: maskEmail(email) };
    // Only in development with the explicit switch on a loopback host (decision 3). Codes are never logged.
    if (devCodesExposed()) body.devCode = code;
    return body;
  }

  private async sendCode(email: string, code: string): Promise<void> {
    await this.mailer.send({
      to: email,
      subject: 'Your ReliefLedger sign-in code',
      text: `Your sign-in code is ${code}. It works for ${CODE_TTL_MINUTES} minutes.\nIf you did not try to sign in, change your password.`,
    });
  }

  // -------------------------------------------------------------------------
  // Sessions: rotating refresh tokens with reuse detection, 90-day absolute end
  // -------------------------------------------------------------------------

  private async createSession(
    tx: PoolClient,
    u: UserRow,
    meta: RequestMeta,
    client: ClientKind,
    device: string,
    family?: FamilyInfo,
    method: AuthMethod = 'password_code',
  ): Promise<z.infer<typeof Session>> {
    const refreshToken = newRefreshToken();
    const familyId = family?.id ?? randomUUID();
    await tx.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, ip, user_agent, client, device, session_expires_at, authenticated_at, auth_method)
       VALUES ($1, $2, $3,
               LEAST(now() + make_interval(days => $4), COALESCE($9::timestamptz, now() + make_interval(days => $10))),
               $5::inet, $6, $7, $8,
               COALESCE($9::timestamptz, now() + make_interval(days => $10)),
               COALESCE($11::timestamptz, now()), $12)`,
      [
        u.id,
        familyId,
        pepperedHash(refreshToken, 'refresh'),
        env().REFRESH_TOKEN_TTL_DAYS,
        meta.ip,
        meta.userAgent,
        client,
        device.slice(0, 120),
        family?.sessionExpiresAt ?? null,
        SESSION_MAX_DAYS,
        family?.authenticatedAt ?? null,
        family?.authMethod ?? method,
      ],
    );
    const access = await signAccessToken(u.id, u.role, u.org_id, familyId);
    return { accessToken: access.token, refreshToken, expiresIn: access.expiresIn, user: toUser(u), org: await orgRefOf(tx, u.org_id) };
  }

  async refresh(refreshToken: string, meta: RequestMeta): Promise<z.infer<typeof Session>> {
    type Outcome = { kind: 'ok'; session: z.infer<typeof Session> } | { kind: 'invalid' } | { kind: 'reused' };
    const outcome = await this.db.tx<Outcome>(async (tx) => {
      const t = await queryOne<{
        id: string;
        user_id: string;
        family_id: string;
        expired: boolean;
        rotated_at: Date | null;
        in_grace: boolean;
        successor_sealed: Buffer | null;
        revoked_at: Date | null;
        client: ClientKind | null;
        device: string | null;
        session_expires_at: Date;
        authenticated_at: Date;
        auth_method: AuthMethod;
        role: Role;
        org_id: string | null;
      }>(
        tx,
        `SELECT t.id, t.user_id, t.family_id, (t.expires_at <= now() OR t.session_expires_at <= now()) AS expired, t.rotated_at, t.revoked_at,
                (t.rotated_at > now() - make_interval(secs => $2)) AS in_grace, t.successor_sealed,
                t.client, t.device, t.session_expires_at, t.authenticated_at, t.auth_method, u.role, u.org_id
           FROM refresh_tokens t JOIN users u ON u.id = t.user_id
          WHERE t.token_hash = $1 FOR UPDATE OF t`,
        [pepperedHash(refreshToken, 'refresh'), REFRESH_GRACE_SECONDS],
      );
      if (!t || t.revoked_at || t.expired) return { kind: 'invalid' };
      if (t.rotated_at && t.in_grace && t.successor_sealed) {
        // The phone retried a refresh whose answer it lost (AND-R-2): the same new pair again, no revocation.
        const pair = openPair(refreshToken, t.id, t.successor_sealed);
        const u = pair ? await queryOne<UserRow>(tx, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [t.user_id]) : null;
        if (pair && u && u.status === 'active') {
          const expiresIn = Math.max(1, pair.accessExpiresAt - Math.floor(Date.now() / 1000));
          return { kind: 'ok', session: { accessToken: pair.accessToken, refreshToken: pair.refreshToken, expiresIn, user: toUser(u), org: await orgRefOf(tx, u.org_id) } };
        }
      }
      if (t.rotated_at) {
        // A token that was already exchanged is being used again: someone copied it. End the whole session.
        await tx.query(`UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'reuse_detected' WHERE family_id = $1 AND revoked_at IS NULL`, [t.family_id]);
        await audit(tx, { userId: t.user_id, role: t.role, orgId: t.org_id }, meta, 'auth.refresh_reuse', 'session', t.family_id, null, null);
        return { kind: 'reused' };
      }
      const u = await queryOne<UserRow>(tx, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [t.user_id]);
      if (!u || u.status !== 'active') return { kind: 'invalid' };
      const session = await this.createSession(tx, u, meta, t.client ?? 'web', t.device ?? deviceLabel(meta.userAgent), {
        id: t.family_id,
        sessionExpiresAt: t.session_expires_at,
        authenticatedAt: t.authenticated_at,
        authMethod: t.auth_method,
      });
      const sealed = sealPair(refreshToken, t.id, {
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        accessExpiresAt: Math.floor(Date.now() / 1000) + session.expiresIn,
      });
      await tx.query(
        `UPDATE refresh_tokens SET rotated_at = now(), replaced_by = (SELECT id FROM refresh_tokens WHERE token_hash = $2), successor_sealed = $3 WHERE id = $1`,
        [t.id, pepperedHash(session.refreshToken, 'refresh'), sealed],
      );
      // Seals of this session older than the grace window are of no use any more.
      await tx.query(
        `UPDATE refresh_tokens SET successor_sealed = NULL WHERE family_id = $1 AND successor_sealed IS NOT NULL AND rotated_at < now() - make_interval(secs => $2)`,
        [t.family_id, REFRESH_GRACE_SECONDS],
      );
      return { kind: 'ok', session };
    });
    if (outcome.kind === 'ok') return outcome.session;
    if (outcome.kind === 'reused') this.log.warn({ event: 'refresh_token_reuse' }, 'Refresh token reuse detected; session revoked');
    throw new ApiError('unauthenticated', { detail: 'Your session has ended. Sign in again.' });
  }

  async logout(refreshToken: string): Promise<void> {
    await this.db.pool.query(
      `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'logout'
        WHERE revoked_at IS NULL AND family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`,
      [pepperedHash(refreshToken, 'refresh')],
    );
  }

  async sessions(auth: AuthContext): Promise<z.infer<typeof SessionsList>> {
    const rows = await queryRows<{ family_id: string; client: ClientKind | null; device: string | null; place: string | null; last_used: Date }>(
      this.db.pool,
      `SELECT family_id, (array_agg(client ORDER BY created_at DESC))[1] AS client, (array_agg(device ORDER BY created_at DESC))[1] AS device,
              (array_agg(place ORDER BY created_at DESC))[1] AS place, max(created_at) AS last_used
         FROM refresh_tokens
        WHERE user_id = $1
        GROUP BY family_id
       HAVING bool_and(revoked_at IS NULL) AND max(expires_at) > now() AND min(session_expires_at) > now()
        ORDER BY max(created_at) DESC`,
      [auth.userId],
    );
    return {
      items: rows.map((r) => ({
        id: r.family_id,
        client: r.client ?? 'web',
        device: r.device ?? 'Unknown device',
        place: r.place,
        lastUsedAt: isoOrThrow(r.last_used),
        current: r.family_id === auth.sessionId,
      })),
    };
  }

  async revokeSession(auth: AuthContext, sessionId: string, meta: RequestMeta): Promise<void> {
    await this.db.tx(async (tx) => {
      const r = await tx.query(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'revoked_by_user' WHERE user_id = $1 AND family_id = $2 AND revoked_at IS NULL`,
        [auth.userId, sessionId],
      );
      if (!r.rowCount) throw notFound('This session');
      await audit(tx, auth, meta, 'auth.session_revoked', 'session', sessionId, null, null);
    });
  }

  async revokeOtherSessions(auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.db.tx(async (tx) => {
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'revoked_by_user'
          WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR family_id <> $2::uuid)`,
        [auth.userId, auth.sessionId],
      );
      await audit(tx, auth, meta, 'auth.other_sessions_revoked', 'user', auth.userId, null, null);
    });
  }

  // -------------------------------------------------------------------------
  // Joining (decisions 1 and 2): the mailbox is proven before anything is created
  // -------------------------------------------------------------------------

  /**
   * Step 1. Checks everything that does not depend on the email, then stores the
   * application and mails a 6-digit code. An email that already has an account
   * gets a notice instead of a code; the answer is the same either way (SEC-7).
   */
  async join(input: z.infer<typeof JoinInput>, meta: RequestMeta): Promise<z.infer<typeof JoinStarted>> {
    const provinces = await this.provinceNames(input.provinces);
    this.assertPassword(input.password, { email: input.email, name: input.contactName, orgName: input.orgName });
    if (input.existingOrgId) await this.assertClaimable(this.db.pool, input.existingOrgId);
    await this.assertJoinAllowance(this.db.pool, meta.ip, input.email);

    const passwordHash = await hashPassword(input.password);
    const existing = await queryOne<{ id: string }>(this.db.pool, `SELECT id FROM users WHERE email = $1`, [input.email]);
    const joinId = randomUUID();
    const code = newSignInCode();
    // For an email that already has an account no code can ever match: the stored hash is of a random value.
    const codeHash = pepperedHash(existing ? randomToken(32) : code, `join:${joinId}`);
    const payload = joinPayloadOf(input, provinces);
    await this.db.tx(async (tx) => {
      await tx.query(`UPDATE join_requests SET dead_at = now() WHERE email = $1 AND consumed_at IS NULL AND dead_at IS NULL`, [input.email]);
      await tx.query(
        `INSERT INTO join_requests (id, email, code_hash, payload, password_hash, expires_at, ip)
         VALUES ($1, $2, $3, $4::jsonb, $5, now() + make_interval(mins => $6), $7::inet)`,
        [joinId, input.email, codeHash, JSON.stringify(payload), passwordHash, CODE_TTL_MINUTES, meta.ip],
      );
    });
    await this.sendJoinMail(input.email, code, !!existing);
    return this.joinStarted(joinId, input.email, code);
  }

  /**
   * A new code for a join application (2026-11-21): allowed 60 s after the last one, at most 5
   * times. The old code stops working; the new one works for 10 minutes. The answer is the same
   * whether or not the email has an account (its owner gets the notice again, never a code), and
   * every code sent counts against the daily join limits (SEC-6, SEC-7).
   */
  async resendJoin(joinId: string, meta: RequestMeta): Promise<z.infer<typeof JoinStarted>> {
    type Outcome =
      | { kind: 'ok'; email: string; code: string; hasAccount: boolean }
      | { kind: 'ended' }
      | { kind: 'wait'; seconds: number }
      | { kind: 'limit' }
      | { kind: 'daily' };
    const outcome = await this.db.tx<Outcome>(async (tx) => {
      const jr = await queryOne<{ id: string; email: string; google_sub: string | null; resends: number; wait: number; expired: boolean; consumed_at: Date | null; dead_at: Date | null }>(
        tx,
        `SELECT id, email::text AS email, google_sub, resends, GREATEST(0, $2 - EXTRACT(EPOCH FROM now() - last_sent_at))::int AS wait,
                expires_at <= now() AS expired, consumed_at, dead_at
           FROM join_requests WHERE id = $1 FOR UPDATE`,
        [joinId, RESEND_AFTER_SECONDS],
      );
      // A Google join has no code to send again.
      if (!jr || jr.google_sub || jr.expired || jr.consumed_at || jr.dead_at) return { kind: 'ended' };
      if (jr.wait > 0) return { kind: 'wait', seconds: jr.wait };
      if (jr.resends >= MAX_RESENDS) return { kind: 'limit' };
      if (joinLimitReached(await this.joinSendsToday(tx, meta.ip, jr.email))) return { kind: 'daily' };
      const hasAccount = !!(await queryOne(tx, `SELECT 1 FROM users WHERE email = $1`, [jr.email]));
      const code = newSignInCode();
      await tx.query(
        `UPDATE join_requests SET code_hash = $2, last_sent_at = now(), resends = resends + 1, expires_at = now() + make_interval(mins => $3) WHERE id = $1`,
        [jr.id, pepperedHash(hasAccount ? randomToken(32) : code, `join:${jr.id}`), CODE_TTL_MINUTES],
      );
      return { kind: 'ok', email: jr.email, code, hasAccount };
    });
    switch (outcome.kind) {
      case 'ok':
        await this.sendJoinMail(outcome.email, outcome.code, outcome.hasAccount);
        return this.joinStarted(joinId, outcome.email, outcome.code);
      case 'ended':
        throw joinEnded();
      case 'wait':
        throw new ApiError('rate_limited', { detail: `You can ask for a new code in ${outcome.seconds} seconds.`, retryAfter: outcome.seconds });
      case 'limit':
        throw new ApiError('rate_limited', { detail: 'Too many codes were sent for this application. Send the application again to start over.' });
      case 'daily':
        throw dailyJoinLimit();
    }
  }

  /**
   * Step 2. The code proves the mailbox: the account is created as an applicant
   * (no organisation rights), with a claim a coordinator decides (decision 1).
   * Returns a session so the applicant can follow the application.
   */
  async verifyJoin(joinId: string, code: string, meta: RequestMeta, device: string | null | undefined): Promise<z.infer<typeof Session>> {
    type Outcome = { kind: 'ok'; session: z.infer<typeof Session> } | { kind: 'expired' } | { kind: 'wrong'; left: number } | { kind: 'conflict'; detail: string };
    const outcome = await this.db.tx<Outcome>(async (tx) => {
      const jr = await queryOne<{
        id: string;
        email: string;
        code_hash: string;
        payload: JoinPayload;
        password_hash: string | null;
        google_sub: string | null;
        attempts: number;
        expired: boolean;
        consumed_at: Date | null;
        dead_at: Date | null;
      }>(
        tx,
        `SELECT id, email::text AS email, code_hash, payload, password_hash, google_sub, attempts, expires_at <= now() AS expired, consumed_at, dead_at
           FROM join_requests WHERE id = $1 FOR UPDATE`,
        [joinId],
      );
      // A Google join is finished with POST /auth/join/google, never with a code.
      if (!jr || jr.google_sub || !jr.password_hash || jr.expired || jr.consumed_at || jr.dead_at) return { kind: 'expired' };
      if (!safeEqualHex(pepperedHash(code, `join:${jr.id}`), jr.code_hash)) {
        const attempts = jr.attempts + 1;
        // Explicit types: attempts is smallint, and one untyped parameter cannot be both (it was a 500).
        await tx.query(`UPDATE join_requests SET attempts = $2::int, dead_at = CASE WHEN $2::int >= $3::int THEN now() ELSE NULL END WHERE id = $1`, [jr.id, attempts, MAX_CODE_ATTEMPTS]);
        return { kind: 'wrong', left: Math.max(0, MAX_CODE_ATTEMPTS - attempts) };
      }
      await tx.query(`UPDATE join_requests SET consumed_at = now() WHERE id = $1`, [jr.id]);
      const created = await this.createApplicant(tx, {
        email: jr.email,
        payload: jr.payload,
        passwordHash: jr.password_hash,
        googleSub: null,
        meta,
        device,
        method: 'password_code',
      });
      return created.kind === 'ok' ? { kind: 'ok', session: created.session } : created;
    });
    switch (outcome.kind) {
      case 'ok':
        return outcome.session;
      case 'expired':
        throw joinEnded('This code has expired. Send the application again to get a new one.');
      case 'wrong':
        if (outcome.left === 0) {
          throw new ApiError('code_invalid', {
            detail: 'The code is not right. Send the application again to get a new code.',
            errors: [
              { field: 'code', message: 'The code is not right.' },
              { field: 'joinId', message: 'This application can no longer be finished.' },
            ],
          });
        }
        throw new ApiError('code_invalid', {
          detail: `The code is not right. ${outcome.left} ${outcome.left === 1 ? 'try' : 'tries'} left.`,
          errors: [{ field: 'code', message: 'The code is not right.' }],
        });
      case 'conflict':
        throw conflict(outcome.detail);
    }
  }

  /**
   * Creates the applicant's account (and a pending organisation for a new one), the claim for
   * coordinators, their notification, the audit row and a session. Shared by the code join and the
   * Google join. A conflict is returned, not thrown, so the caller decides whether its transaction commits.
   */
  private async createApplicant(
    tx: PoolClient,
    a: { email: string; payload: JoinPayload; passwordHash: string | null; googleSub: string | null; meta: RequestMeta; device: string | null | undefined; method: AuthMethod },
  ): Promise<{ kind: 'ok'; session: z.infer<typeof Session> } | { kind: 'conflict'; detail: string }> {
    if (await queryOne(tx, `SELECT 1 FROM users WHERE email = $1`, [a.email])) {
      return { kind: 'conflict', detail: 'An account with this email already exists. Sign in instead.' };
    }
    const p = a.payload;
    let orgId: string;
    let kind: 'new' | 'existing';
    let orgName = p.orgName;
    if (p.existingOrgId) {
      const problem = await this.claimProblem(tx, p.existingOrgId, true);
      if (problem) return { kind: 'conflict', detail: problem };
      const o = await queryOne<{ name: string }>(tx, `SELECT name FROM organisations WHERE id = $1`, [p.existingOrgId]);
      orgId = p.existingOrgId;
      orgName = o!.name;
      kind = 'existing';
    } else {
      const slug = await this.freeSlug(tx, slugify(p.orgName));
      // Not public until a coordinator approves (pending organisations are hidden, SEC-6).
      const o = await queryOne<{ id: string }>(
        tx,
        `INSERT INTO organisations (slug, name, acronym, type, status, website, registration_no, provinces, source, source_note, contact_name, public_email, networks, clusters)
         VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, 'join', $8, $9, $10, $11, $12) RETURNING id`,
        [slug, p.orgName, p.acronym, p.orgType, p.website, p.registrationNo, p.provinces, `applied ${kabulToday()}`, p.contactName, p.publicEmail, p.networks, p.clusters],
      );
      orgId = o!.id;
      kind = 'new';
    }
    const u = await queryOne<UserRow>(
      tx,
      `INSERT INTO users (email, name, phone, role, org_id, password_hash, job_title, password_changed_at, last_login_at, google_sub)
       VALUES ($1, $2, $3, 'applicant', NULL, $4, $5, CASE WHEN $4::text IS NULL THEN NULL ELSE now() END, now(), $6)
       RETURNING ${USER_COLUMNS}`,
      [a.email, p.contactName, p.phone, a.passwordHash, p.jobTitle, a.googleSub],
    );
    const claim = await queryOne<{ id: string }>(
      tx,
      `INSERT INTO org_claims (kind, org_id, user_id, proposed) VALUES ($1, $2, $3, $4::jsonb) RETURNING id`,
      [kind, orgId, u!.id, JSON.stringify(proposedOf(p))],
    );
    await notify(tx, await coordinatorIds(tx), {
      kind: 'org_applied',
      title: kind === 'new' ? `${p.orgName} asked to join` : `Someone asked to administer ${orgName}`,
      body: `${p.contactName} applied${kind === 'existing' ? ` for the listed organisation ${orgName}` : ` for ${p.orgName}`}. Check the application.`,
      link: '/coordination/organisations',
      setting: 'member_changed',
    });
    await audit(tx, actorOf(u!), a.meta, 'organisation.claimed', 'org_claim', claim!.id, null, {
      kind,
      orgId,
      orgName,
      applicant: { id: u!.id, email: a.email, name: p.contactName },
      ...(a.googleSub ? { via: 'google' } : {}),
    });
    const session = await this.createSession(tx, u!, a.meta, 'web', a.device?.trim() || deviceLabel(a.meta.userAgent), undefined, a.method);
    return { kind: 'ok', session };
  }

  // -------------------------------------------------------------------------
  // Sign in and join with Google (2026-11-21)
  // -------------------------------------------------------------------------

  /**
   * The web server sends the ID token Google gave it (OAuth code flow with PKCE) and the nonce of
   * that request. An active account with the email is signed in (its Google account is linked on
   * first use and must match later); without an account a one-time join token is returned, and the
   * join needs no emailed code because Google confirmed the mailbox (decision 2).
   */
  async googleSignIn(input: z.infer<typeof GoogleSignInInput>, meta: RequestMeta): Promise<z.infer<typeof GoogleSignInResult>> {
    if (!this.google.enabled()) throw googleOff();
    const check = await this.google.verify(input.idToken, input.nonce);
    if (!check.ok) {
      if (check.reason === 'unavailable') throw new ApiError('unavailable', { detail: 'Google could not be reached. Try again in a moment.', retryAfter: 30 });
      if (check.reason === 'unverified_email') {
        throw new ApiError('unauthenticated', {
          detail: 'Google has not confirmed this email address. Confirm it with Google, or sign in with your password.',
          errors: [{ field: 'email', message: 'Not confirmed by Google.' }],
        });
      }
      throw new ApiError('unauthenticated', { detail: 'Signing in with Google did not work. Try again.' });
    }
    const { sub, email, name } = check.identity;
    type Outcome =
      | { kind: 'signed_in'; session: z.infer<typeof Session> }
      | { kind: 'join'; joinToken: string }
      | { kind: 'inactive' }
      | { kind: 'paused'; until: Date }
      | { kind: 'other_google' }
      | { kind: 'other_account' }
      | { kind: 'daily' };
    const outcome = await this.db.tx<Outcome>(async (tx) => {
      const u = await queryOne<UserRow>(tx, `SELECT ${USER_COLUMNS} FROM users WHERE email = $1 FOR UPDATE`, [email]);
      if (u) {
        if (u.status !== 'active') return { kind: 'inactive' };
        if (u.google_sub && u.google_sub !== sub) return { kind: 'other_google' };
        if (isPaused(u)) return { kind: 'paused', until: u.signin_paused_until! };
        if (!u.google_sub) {
          if (await queryOne(tx, `SELECT 1 FROM users WHERE google_sub = $1 AND id <> $2`, [sub, u.id])) return { kind: 'other_account' };
          await tx.query(`UPDATE users SET google_sub = $2 WHERE id = $1`, [u.id, sub]);
          await audit(tx, actorOf(u), meta, 'auth.google_linked', 'user', u.id, null, null);
        }
        await tx.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [u.id]);
        const kind = clientOf(meta.userAgent, input.client);
        const session = await this.createSession(tx, { ...u, google_sub: sub }, meta, kind, input.device?.trim() || deviceLabel(meta.userAgent), undefined, 'google');
        await audit(tx, actorOf(u), meta, 'auth.signed_in', 'user', u.id, null, { client: kind, method: 'google' });
        return { kind: 'signed_in', session };
      }
      if (await queryOne(tx, `SELECT 1 FROM users WHERE google_sub = $1`, [sub])) return { kind: 'other_account' };
      if (joinLimitReached(await this.joinSendsToday(tx, meta.ip, email))) return { kind: 'daily' };
      // A new application ends the older open ones of this address, as with the code join.
      await tx.query(`UPDATE join_requests SET dead_at = now() WHERE email = $1 AND consumed_at IS NULL AND dead_at IS NULL`, [email]);
      const joinId = randomUUID();
      const secret = randomToken(32);
      const payload: Pick<JoinPayload, 'googleName'> = { googleName: name };
      await tx.query(
        `INSERT INTO join_requests (id, email, code_hash, payload, password_hash, google_sub, expires_at, ip)
         VALUES ($1, $2, $3, $4::jsonb, NULL, $5, now() + make_interval(mins => $6), $7::inet)`,
        [joinId, email, pepperedHash(secret, `google-join:${joinId}`), JSON.stringify(payload), sub, GOOGLE_JOIN_TTL_MINUTES, meta.ip],
      );
      return { kind: 'join', joinToken: `${joinId}.${secret}` };
    });
    switch (outcome.kind) {
      case 'signed_in':
        return { status: 'signed_in', session: outcome.session };
      case 'join':
        return { status: 'join_required', joinToken: outcome.joinToken, email, name, expiresIn: GOOGLE_JOIN_TTL_MINUTES * 60 };
      case 'inactive':
        throw new ApiError('forbidden', { detail: 'This account is not active. Ask your organisation administrator.' });
      case 'paused':
        throw pausedProblem(outcome.until);
      case 'other_google':
        throw conflict('This account is linked to a different Google account. Use that Google account, or sign in with your password.');
      case 'other_account':
        throw conflict('This Google account is linked to another ReliefLedger account. Sign in to that account, or with your password.');
      case 'daily':
        throw dailyJoinLimit();
    }
  }

  /**
   * Finishes a join whose mailbox Google proved: the JoinInput fields without email and password.
   * Creates the applicant (no password; Google signs them in, "Forgot password" can add one) and
   * the claim, and returns a session. The join token works once, for 30 minutes.
   */
  async joinWithGoogle(input: z.infer<typeof GoogleJoinInput>, meta: RequestMeta): Promise<z.infer<typeof Session>> {
    if (!this.google.enabled()) throw googleOff();
    const [joinId = '', secret = ''] = input.joinToken.split('.');
    const provinces = await this.provinceNames(input.provinces);
    if (input.existingOrgId) await this.assertClaimable(this.db.pool, input.existingOrgId);
    return this.db.tx(async (tx) => {
      const jr = await queryOne<{ id: string; email: string; code_hash: string; google_sub: string | null; expired: boolean; consumed_at: Date | null; dead_at: Date | null }>(
        tx,
        `SELECT id, email::text AS email, code_hash, google_sub, expires_at <= now() AS expired, consumed_at, dead_at
           FROM join_requests WHERE id = $1 FOR UPDATE`,
        [joinId],
      );
      if (!jr || !jr.google_sub || jr.expired || jr.consumed_at || jr.dead_at) throw googleJoinExpired();
      if (!safeEqualHex(pepperedHash(secret, `google-join:${jr.id}`), jr.code_hash)) throw googleJoinExpired();
      await tx.query(`UPDATE join_requests SET consumed_at = now() WHERE id = $1`, [jr.id]);
      const created = await this.createApplicant(tx, {
        email: jr.email,
        payload: joinPayloadOf({ ...input, email: jr.email }, provinces),
        passwordHash: null,
        googleSub: jr.google_sub,
        meta,
        device: input.device,
        method: 'google',
      });
      // Thrown, so the token is not used up: the person can change the form and send it again.
      if (created.kind === 'conflict') throw conflict(created.detail);
      return created.session;
    });
  }

  /** Codes sent today (applications and their resends) for a client address and for an email (SEC-6). */
  private async joinSendsToday(db: Queryable, ip: string | null, email: string): Promise<{ byIp: number; byEmail: number }> {
    const c = await queryOne<{ by_ip: number; by_email: number }>(
      db,
      `SELECT COALESCE(sum(1 + resends) FILTER (WHERE ip = $1::inet), 0)::int AS by_ip,
              COALESCE(sum(1 + resends) FILTER (WHERE email = $2), 0)::int AS by_email
         FROM join_requests WHERE created_at > now() - interval '1 day' AND (ip = $1::inet OR email = $2)`,
      [ip, email],
    );
    return { byIp: c?.by_ip ?? 0, byEmail: c?.by_email ?? 0 };
  }

  private async assertJoinAllowance(db: Queryable, ip: string | null, email: string): Promise<void> {
    if (joinLimitReached(await this.joinSendsToday(db, ip, email))) throw dailyJoinLimit();
  }

  private async provinceNames(pcodes: string[]): Promise<string[]> {
    const provinces = await queryRows<{ name: string }>(this.db.pool, `SELECT name FROM provinces WHERE pcode = ANY($1::text[]) ORDER BY name`, [pcodes]);
    if (provinces.length !== new Set(pcodes).size) throw invalidField('provinces', 'One or more provinces do not exist.');
    return provinces.map((p) => p.name);
  }

  private async sendJoinMail(email: string, code: string, hasAccount: boolean): Promise<void> {
    if (hasAccount) {
      await this.mailer.send({
        to: email,
        subject: 'Someone tried to join ReliefLedger with your email',
        text: 'An application to join ReliefLedger was made with this email, which already has an account.\nIf it was you, sign in or reset your password. Otherwise you can ignore this message.',
      });
      return;
    }
    await this.mailer.send({
      to: email,
      subject: 'Your ReliefLedger application code',
      text: `Your code is ${code}. Enter it to finish your application to ReliefLedger. It works for ${CODE_TTL_MINUTES} minutes.\nIf you did not apply, ignore this message.`,
    });
  }

  private joinStarted(joinId: string, email: string, code: string): z.infer<typeof JoinStarted> {
    const body: z.infer<typeof JoinStarted> = { status: 'code_sent', joinId, sentTo: maskEmail(email) };
    if (devCodesExposed()) body.devCode = code;
    return body;
  }

  /** 409 when a listed organisation cannot be claimed (decision 1). */
  private async assertClaimable(db: Queryable, orgId: string): Promise<void> {
    const problem = await this.claimProblem(db, orgId, false);
    if (problem) throw conflict(problem, [{ field: 'existingOrgId', message: problem }]);
  }

  private async claimProblem(db: Queryable, orgId: string, lock: boolean): Promise<string | null> {
    const o = await queryOne<{ status: string; merged_into_id: string | null; admins: number; claimed: boolean }>(
      db,
      `SELECT o.status, o.merged_into_id,
              (SELECT count(*)::int FROM users u WHERE u.org_id = o.id AND u.role = 'org_admin' AND u.status = 'active') AS admins,
              EXISTS (SELECT 1 FROM org_claims c WHERE c.org_id = o.id AND c.status = 'pending') AS claimed
         FROM organisations o WHERE o.id = $1 ${lock ? 'FOR UPDATE OF o' : ''}`,
      [orgId],
    );
    if (!o || o.merged_into_id) throw invalidField('existingOrgId', 'This organisation was not found.');
    if (o.admins > 0) return 'This organisation already has an administrator. Ask them to invite you.';
    if (o.status !== 'listed') return 'This organisation has already joined. Ask its administrator to invite you.';
    if (o.claimed) return 'Someone has already asked to administer this organisation. A coordinator is checking it.';
    return null;
  }

  private assertPassword(pw: string, ctx: PasswordContext, field = 'password'): void {
    const problem = passwordProblem(pw, ctx);
    if (problem) throw invalidField(field, problem);
  }

  private async freeSlug(tx: Queryable, base: string): Promise<string> {
    const taken = new Set(
      (await queryRows<{ slug: string }>(tx, `SELECT slug FROM organisations WHERE slug = $1 OR slug LIKE $2`, [base, `${base}-%`])).map((r) => r.slug),
    );
    if (!taken.has(base)) return base;
    for (let i = 2; i < 1000; i += 1) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
    return `${base}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
  }

  // -------------------------------------------------------------------------
  // Password reset, invitations
  // -------------------------------------------------------------------------

  async forgot(email: string, meta: RequestMeta): Promise<void> {
    const u = await queryOne<{ id: string; email: string; status: string; role: Role; org_id: string | null }>(
      this.db.pool,
      `SELECT id, email, status, role, org_id FROM users WHERE email = $1`,
      [email],
    );
    if (!u || u.status !== 'active') return;
    const token = randomToken(32);
    await this.db.tx(async (tx) => {
      await tx.query(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))`, [
        u.id,
        pepperedHash(token, 'reset'),
        RESET_TTL_MINUTES,
      ]);
      await audit(tx, actorOf(u), meta, 'auth.reset_requested', 'user', u.id, null, null);
    });
    await this.mailer.send({
      to: u.email,
      subject: 'Reset your ReliefLedger password',
      text: `Open this link to choose a new password (it works for ${RESET_TTL_MINUTES} minutes):\n${resetLink(token)}\nIf you did not ask for this, ignore this message.`,
    });
  }

  async reset(token: string, password: string, meta: RequestMeta): Promise<void> {
    const r = await queryOne<{ user_id: string; email: string; name: string; org_name: string | null }>(
      this.db.pool,
      `SELECT r.user_id, u.email::text AS email, u.name, o.name AS org_name
         FROM password_resets r JOIN users u ON u.id = r.user_id LEFT JOIN organisations o ON o.id = u.org_id
        WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > now()`,
      [pepperedHash(token, 'reset')],
    );
    if (!r) throw invalidField('token', 'This link is not valid or has expired. Ask for a new one.');
    this.assertPassword(password, { email: r.email, name: r.name, orgName: r.org_name });
    const hash = await hashPassword(password);
    const ok = await this.db.tx(async (tx) => {
      const row = await queryOne<{ id: string; user_id: string; role: Role; org_id: string | null }>(
        tx,
        `SELECT r.id, r.user_id, u.role, u.org_id FROM password_resets r JOIN users u ON u.id = r.user_id
          WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > now() FOR UPDATE OF r`,
        [pepperedHash(token, 'reset')],
      );
      if (!row) return false;
      // Every other open link of this account stops working too (SEC-15).
      await tx.query(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [row.user_id]);
      await tx.query(`UPDATE users SET password_hash = $2, password_changed_at = now(), signin_paused_until = NULL WHERE id = $1`, [row.user_id, hash]);
      await tx.query(`UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'password_reset' WHERE user_id = $1 AND revoked_at IS NULL`, [row.user_id]);
      await audit(tx, { userId: row.user_id, role: row.role, orgId: row.org_id }, meta, 'auth.password_reset', 'user', row.user_id, null, null);
      return true;
    });
    if (!ok) throw invalidField('token', 'This link is not valid or has expired. Ask for a new one.');
  }

  async acceptInvitation(token: string, password: string, name: string | null | undefined, meta: RequestMeta): Promise<{ status: 'accepted'; email: string }> {
    const preview = await queryOne<{ email: string; name: string; org_name: string }>(
      this.db.pool,
      `SELECT i.email::text AS email, i.name, o.name AS org_name FROM org_invitations i JOIN organisations o ON o.id = i.org_id
        WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()`,
      [pepperedHash(token, 'invite')],
    );
    if (preview) this.assertPassword(password, { email: preview.email, name: name?.trim() || preview.name, orgName: preview.org_name });
    const hash = await hashPassword(password);
    return this.db.tx(async (tx) => {
      const inv = await queryOne<{ id: string; org_id: string; email: string; name: string; job_title: string | null; role: 'member' | 'org_admin'; org_name: string }>(
        tx,
        `SELECT i.id, i.org_id, i.email, i.name, i.job_title, i.role, o.name AS org_name
           FROM org_invitations i JOIN organisations o ON o.id = i.org_id
          WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now() AND o.merged_into_id IS NULL
          FOR UPDATE OF i`,
        [pepperedHash(token, 'invite')],
      );
      if (!inv) throw invalidField('token', 'This invitation is not valid or has expired. Ask for a new one.');
      const exists = await queryOne<{ id: string }>(tx, `SELECT id FROM users WHERE email = $1`, [inv.email]);
      if (exists) throw conflict('An account with this email already exists. Sign in instead.');
      const u = await queryOne<{ id: string }>(
        tx,
        `INSERT INTO users (email, name, role, org_id, password_hash, job_title, password_changed_at)
         VALUES ($1, $2, $3, $4, $5, $6, now()) RETURNING id`,
        [inv.email, name?.trim() || inv.name, inv.role, inv.org_id, hash, inv.job_title],
      );
      await tx.query(`UPDATE org_invitations SET accepted_at = now(), user_id = $2 WHERE id = $1`, [inv.id, u!.id]);
      await notify(tx, await orgAdminIds(tx, inv.org_id), {
        kind: 'member_joined',
        title: oneLine(`${name?.trim() || inv.name} joined ${inv.org_name}`),
        body: 'The invitation was accepted.',
        link: '/account#members',
        setting: 'member_changed',
      });
      await audit(tx, { userId: u!.id, role: inv.role, orgId: inv.org_id }, meta, 'org.invitation_accepted', 'org_invitation', inv.id, null, { userId: u!.id, role: inv.role });
      return { status: 'accepted' as const, email: inv.email };
    });
  }

  // -------------------------------------------------------------------------
  // The signed-in user
  // -------------------------------------------------------------------------

  async me(auth: AuthContext): Promise<{ user: TUser; org: TOrgRef | null; claim: z.infer<typeof ClaimRef> | null; signIn: { password: boolean; google: boolean } }> {
    const u = await queryOne<UserRow>(this.db.pool, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [auth.userId]);
    if (!u) throw new ApiError('unauthenticated');
    const c =
      u.role === 'applicant'
        ? await queryOne<{ id: string; kind: 'new' | 'existing'; org_name: string; created_at: Date }>(
            this.db.pool,
            `SELECT c.id, c.kind, o.name AS org_name, c.created_at FROM org_claims c JOIN organisations o ON o.id = c.org_id
              WHERE c.user_id = $1 AND c.status = 'pending'`,
            [u.id],
          )
        : null;
    return {
      user: toUser(u),
      org: await orgRefOf(this.db.pool, u.org_id),
      claim: c ? { id: c.id, kind: c.kind, status: 'pending', orgName: c.org_name, createdAt: isoOrThrow(c.created_at) } : null,
      signIn: { password: u.password_hash !== null, google: u.google_sub !== null },
    };
  }

  async patchMe(auth: AuthContext, input: { name?: string; phone?: string | null; jobTitle?: string | null }): Promise<TUser> {
    const u = await queryOne<UserRow>(
      this.db.pool,
      `UPDATE users SET name = COALESCE($2, name),
                        phone = CASE WHEN $3::boolean THEN $4 ELSE phone END,
                        job_title = CASE WHEN $5::boolean THEN $6 ELSE job_title END
        WHERE id = $1 RETURNING ${USER_COLUMNS}`,
      [auth.userId, input.name ?? null, input.phone !== undefined, input.phone ?? null, input.jobTitle !== undefined, input.jobTitle ?? null],
    );
    return toUser(u!);
  }

  async changePassword(auth: AuthContext, current: string, next: string, meta: RequestMeta): Promise<void> {
    const u = await queryOne<UserRow>(this.db.pool, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [auth.userId]);
    // An account made with Google has no password to change yet: "Forgot password" sets the first one.
    if (u && !u.password_hash) throw invalidField('currentPassword', 'This account has no password yet. Set one with "Forgot password" on the sign-in page.');
    if (!u || !u.password_hash || !(await verifyPassword(u.password_hash, current))) throw invalidField('currentPassword', 'The current password is not right.');
    if (current === next) throw invalidField('newPassword', 'Choose a password you have not used here before.');
    this.assertPassword(next, { email: u.email, name: u.name, orgName: auth.orgName }, 'newPassword');
    const hash = await hashPassword(next);
    await this.db.tx(async (tx) => {
      await tx.query(`UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1`, [u.id, hash]);
      // Open reset links stop working (SEC-15).
      await tx.query(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [u.id]);
      // Other sessions end; this one stays (its next refresh gets a fresh access token).
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'password_changed'
          WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR family_id <> $2::uuid)`,
        [u.id, auth.sessionId],
      );
      await audit(tx, auth, meta, 'auth.password_changed', 'user', u.id, null, null);
    });
  }

  // -------------------------------------------------------------------------
  // Organisation invitations (org_admin of a verified organisation)
  // -------------------------------------------------------------------------

  private assertCanInvite(auth: AuthContext, verb: string): string {
    if (auth.role !== 'org_admin' || !auth.orgId) throw new ApiError('forbidden', { detail: `Only your organisation administrator can ${verb}.` });
    // Unapproved organisations cannot send platform mail (SEC-7).
    if (auth.orgStatus !== 'verified') {
      throw new ApiError('forbidden', { detail: auth.orgStatus === 'suspended' ? 'Your organisation is suspended.' : 'Your organisation is waiting for approval by a coordinator.' });
    }
    return auth.orgId;
  }

  /**
   * Always 201 with the same body, whether or not the person already has an account
   * (SEC-7). Account holders get a notice without a link instead of an invitation.
   */
  async invite(auth: AuthContext, input: { email: string; name: string; jobTitle?: string | null; role: 'member' | 'org_admin' }, meta: RequestMeta) {
    const orgId = this.assertCanInvite(auth, 'invite people');
    const token = randomToken(32);
    const { row, hasAccount } = await this.db.tx(async (tx) => {
      await tx.query(`SELECT 1 FROM organisations WHERE id = $1 FOR UPDATE`, [orgId]);
      const today = await queryOne<{ n: number }>(
        tx,
        `SELECT count(*)::int AS n FROM org_invitations WHERE org_id = $1 AND (created_at > now() - interval '1 day' OR last_sent_at > now() - interval '1 day')`,
        [orgId],
      );
      if ((today?.n ?? 0) >= MAX_INVITATIONS_PER_DAY) {
        throw new ApiError('rate_limited', { detail: `Your organisation can send ${MAX_INVITATIONS_PER_DAY} invitations a day. Try again tomorrow.`, retryAfter: 3600 });
      }
      const account = !!(await queryOne(tx, `SELECT 1 FROM users WHERE email = $1`, [input.email]));
      // An expired invitation is no longer listed; it must not block a new one.
      await tx.query(
        `UPDATE org_invitations SET revoked_at = now()
          WHERE org_id = $1 AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= now()`,
        [orgId, input.email],
      );
      const r = await queryOne<InvitationDbRow>(
        tx,
        `INSERT INTO org_invitations (org_id, email, name, job_title, role, token_hash, expires_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7), $8)
         ON CONFLICT DO NOTHING
         RETURNING id, email, name, job_title, role, expires_at, created_at, last_sent_at, resends`,
        [orgId, input.email, input.name, input.jobTitle ?? null, input.role, pepperedHash(token, 'invite'), INVITATION_TTL_DAYS, auth.userId],
      );
      if (!r) throw conflict('This person already has an open invitation.', [{ field: 'email', message: 'Already invited.' }]);
      await audit(tx, auth, meta, 'org.invitation_sent', 'org_invitation', r.id, null, { email: input.email, role: input.role });
      return { row: r, hasAccount: account };
    });
    return this.sendInvitation(auth, row, token, hasAccount);
  }

  /** org_admin sends an open invitation again (W-23): a new link, a new expiry; the old link stops working. */
  async resendInvitation(auth: AuthContext, id: string, meta: RequestMeta) {
    const orgId = this.assertCanInvite(auth, 'resend invitations');
    const token = randomToken(32);
    const { row, hasAccount } = await this.db.tx(async (tx) => {
      const inv = await queryOne<{ id: string; email: string; resends: number }>(
        tx,
        `SELECT id, email, resends FROM org_invitations WHERE id = $1 AND org_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL FOR UPDATE`,
        [id, orgId],
      );
      if (!inv) throw notFound('This invitation');
      if (inv.resends >= MAX_INVITATION_RESENDS) {
        throw conflict(`This invitation was already sent again ${MAX_INVITATION_RESENDS} times. Cancel it and invite the person again if they still need it.`);
      }
      const account = !!(await queryOne(tx, `SELECT 1 FROM users WHERE email = $1`, [inv.email]));
      const r = (await queryOne<InvitationDbRow>(
        tx,
        `UPDATE org_invitations
            SET token_hash = $2, expires_at = now() + make_interval(days => $3), last_sent_at = now(), resends = resends + 1
          WHERE id = $1
          RETURNING id, email, name, job_title, role, expires_at, created_at, last_sent_at, resends`,
        [inv.id, pepperedHash(token, 'invite'), INVITATION_TTL_DAYS],
      ))!;
      await audit(tx, auth, meta, 'org.invitation_resent', 'org_invitation', r.id, null, { resends: r.resends });
      return { row: r, hasAccount: account };
    });
    return this.sendInvitation(auth, row, token, hasAccount);
  }

  /** Mails the invitation after the transaction (no network calls inside it). */
  private async sendInvitation(auth: AuthContext, row: InvitationDbRow, token: string, hasAccount: boolean) {
    const link = invitationLink(token);
    const orgName = oneLine(auth.orgName ?? 'Your organisation');
    if (hasAccount) {
      await this.mailer.send({
        to: row.email,
        subject: `${orgName} wanted to invite you to ReliefLedger`,
        text: `${oneLine(auth.name)} tried to invite you to record aid for ${orgName} on ReliefLedger.\nThis email already has a ReliefLedger account, so the invitation cannot be accepted. If you should move to ${orgName}, contact them or coordination.`,
      });
    } else {
      await this.mailer.send({
        to: row.email,
        subject: `${orgName} invited you to ReliefLedger`,
        text: `${oneLine(auth.name)} invited you to record aid for ${orgName} on ReliefLedger.\nAccept within ${INVITATION_TTL_DAYS} days:\n${link}`,
      });
    }
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      jobTitle: row.job_title,
      role: row.role,
      expiresAt: isoOrThrow(row.expires_at),
      createdAt: isoOrThrow(row.created_at),
      lastSentAt: isoOrThrow(row.last_sent_at),
      resends: row.resends,
      ...(devCodesExposed() ? { devLink: link } : {}),
    };
  }

  async revokeInvitation(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    if (auth.role !== 'org_admin' || !auth.orgId) throw new ApiError('forbidden', { detail: 'Only your organisation administrator can cancel invitations.' });
    await this.db.tx(async (tx) => {
      const r = await tx.query(
        `UPDATE org_invitations SET revoked_at = now() WHERE id = $1 AND org_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
        [id, auth.orgId],
      );
      if (!r.rowCount) throw notFound('This invitation');
      await audit(tx, auth, meta, 'org.invitation_revoked', 'org_invitation', id, null, null);
    });
  }

  async members(auth: AuthContext) {
    const rows = await queryRows<{
      id: string;
      name: string;
      email: string;
      job_title: string | null;
      role: 'member' | 'org_admin';
      status: string;
      last_active: Date | null;
      kind: string;
      invited_at: Date | null;
      invitation_expires_at: Date | null;
    }>(
      this.db.pool,
      `SELECT u.id, u.name, u.email, u.job_title, u.role, u.status,
              GREATEST(u.last_login_at, (SELECT max(created_at) FROM refresh_tokens t WHERE t.user_id = u.id)) AS last_active, 'user' AS kind,
              NULL::timestamptz AS invited_at, NULL::timestamptz AS invitation_expires_at
         FROM users u WHERE u.org_id = $1
       UNION ALL
       SELECT i.id, i.name, i.email, i.job_title, i.role, 'invited', NULL, 'invitation', i.last_sent_at, i.expires_at
         FROM org_invitations i WHERE i.org_id = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
       ORDER BY 2`,
      [auth.orgId],
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        jobTitle: r.job_title,
        role: r.role,
        status: (r.kind === 'invitation' ? 'invited' : r.status === 'disabled' ? 'deactivated' : 'active') as 'active' | 'invited' | 'deactivated',
        lastActiveAt: iso(r.last_active),
        invitedAt: iso(r.invited_at),
        invitationExpiresAt: iso(r.invitation_expires_at),
      })),
    };
  }

  /** org_admin changes a member's role or status; the last active org_admin cannot be removed. */
  async patchMember(auth: AuthContext, memberId: string, input: { role?: 'member' | 'org_admin'; status?: 'active' | 'deactivated' }, meta: RequestMeta) {
    if (auth.role !== 'org_admin' || !auth.orgId) throw new ApiError('forbidden', { detail: 'Only your organisation administrator can change members.' });
    const orgId = auth.orgId;
    await this.db.tx(async (tx) => {
      // Lock every admin of the organisation so two requests cannot both remove "the other" admin.
      const admins = await queryRows<{ id: string }>(tx, `SELECT id FROM users WHERE org_id = $1 AND role = 'org_admin' AND status = 'active' ORDER BY id FOR UPDATE`, [orgId]);
      // The caller's role is read again under the lock, not taken from the token (DB-22).
      if (!admins.some((a) => a.id === auth.userId)) throw new ApiError('forbidden', { detail: 'Only your organisation administrator can change members.' });
      const m = await queryOne<{ id: string; role: string; status: string; name: string }>(tx, `SELECT id, role, status, name FROM users WHERE id = $1 AND org_id = $2 FOR UPDATE`, [memberId, orgId]);
      if (!m) throw notFound('This member');
      const nextRole = input.role ?? m.role;
      const nextStatus = input.status === undefined ? m.status : input.status === 'deactivated' ? 'disabled' : 'active';
      const removesAdmin = m.role === 'org_admin' && m.status === 'active' && (nextRole !== 'org_admin' || nextStatus !== 'active');
      if (removesAdmin && admins.length <= 1) {
        throw conflict('Your organisation needs at least one active administrator. Make someone else an administrator first.');
      }
      await tx.query(`UPDATE users SET role = $2, status = $3 WHERE id = $1`, [m.id, nextRole, nextStatus]);
      if (nextStatus === 'disabled') {
        await tx.query(`UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'deactivated' WHERE user_id = $1 AND revoked_at IS NULL`, [m.id]);
      }
      await notify(tx, admins.map((a) => a.id).filter((id) => id !== auth.userId), {
        kind: 'member_changed',
        title: oneLine(`${m.name}'s access changed`),
        body: `${auth.name} changed ${m.name} to ${nextRole === 'org_admin' ? 'administrator' : 'member'}${nextStatus === 'disabled' ? ' (deactivated)' : ''}.`,
        link: '/account#members',
        setting: 'member_changed',
      });
      await audit(tx, auth, meta, 'org.member_changed', 'user', m.id, { role: m.role, status: m.status }, { role: nextRole, status: nextStatus });
    });
    const list = await this.members(auth);
    return list.items.find((x) => x.id === memberId)!;
  }

  /** org_admin sets the organisation's public contact address (decision 2); never the sign-in address by default. */
  async setPublicEmail(auth: AuthContext, publicEmail: string | null, meta: RequestMeta): Promise<{ publicEmail: string | null }> {
    if (auth.role !== 'org_admin' || !auth.orgId) throw new ApiError('forbidden', { detail: 'Only your organisation administrator can change the organisation profile.' });
    const orgId = auth.orgId;
    await this.db.tx(async (tx) => {
      const before = await queryOne<{ public_email: string | null }>(tx, `SELECT public_email::text AS public_email FROM organisations WHERE id = $1 FOR UPDATE`, [orgId]);
      await tx.query(`UPDATE organisations SET public_email = $2 WHERE id = $1`, [orgId, publicEmail]);
      await audit(tx, auth, meta, 'organisation.public_email_changed', 'organisation', orgId, { publicEmail: before?.public_email ?? null }, { publicEmail });
    });
    return { publicEmail };
  }
}

/** What an application stores until the account is created (never the email or the password). */
function joinPayloadOf(
  input: Omit<z.infer<typeof JoinInput>, 'password'> | (Omit<z.infer<typeof GoogleJoinInput>, 'joinToken'> & { email: string }),
  provinces: string[],
): JoinPayload {
  return {
    orgName: oneLine(input.orgName),
    acronym: input.acronym ?? null,
    orgType: input.orgType,
    registrationNo: input.registrationNo ?? null,
    website: input.website ?? null,
    contactName: oneLine(input.contactName),
    provinces,
    existingOrgId: input.existingOrgId ?? null,
    jobTitle: input.jobTitle ?? null,
    phone: input.phone ?? null,
    networks: input.networks ?? [],
    clusters: input.clusters ?? [],
    publicEmail: input.publicEmail ?? null,
  };
}

/** The fields of an application, in the shape coordinators review. */
export function proposedOf(p: JoinPayload) {
  return {
    name: p.orgName,
    acronym: p.acronym,
    type: p.orgType,
    registrationNo: p.registrationNo,
    website: p.website,
    contactName: p.contactName,
    provinces: p.provinces,
    networks: p.networks,
    clusters: p.clusters,
    publicEmail: p.publicEmail,
  };
}
