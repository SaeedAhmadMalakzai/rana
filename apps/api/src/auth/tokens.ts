import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { env } from '../config/env';
import { randomToken } from '../common/ids';

export interface AccessClaims {
  sub: string;
  role: string;
  org: string | null;
  iat: number;
  /** Session (refresh-token family) the token was issued for. */
  sid: string | null;
}

const secretKey = (): Uint8Array => new TextEncoder().encode(env().JWT_SECRET);

export async function signAccessToken(
  userId: string,
  role: string,
  orgId: string | null,
  sessionId: string,
): Promise<{ token: string; expiresIn: number }> {
  const e = env();
  const token = await new SignJWT({ role, org: orgId, sid: sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuer(e.JWT_ISSUER)
    .setAudience(e.JWT_AUDIENCE)
    .setIssuedAt()
    .setJti(randomToken(12))
    .setExpirationTime(`${e.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secretKey());
  return { token, expiresIn: e.ACCESS_TOKEN_TTL_SECONDS };
}

/** Verifies signature, alg, iss, aud and exp. Returns null for any invalid token. */
export async function verifyAccessToken(token: string): Promise<AccessClaims | null> {
  const e = env();
  try {
    const { payload } = await jwtVerify(token, secretKey(), {
      algorithms: ['HS256'],
      issuer: e.JWT_ISSUER,
      audience: e.JWT_AUDIENCE,
    });
    if (typeof payload.sub !== 'string' || typeof payload.role !== 'string' || typeof payload.iat !== 'number') return null;
    return {
      sub: payload.sub,
      role: payload.role,
      org: typeof payload.org === 'string' ? payload.org : null,
      iat: payload.iat,
      sid: typeof payload.sid === 'string' ? payload.sid : null,
    };
  } catch {
    return null;
  }
}

/** HMAC with a server-side pepper: stolen database rows cannot be brute-forced offline. */
export function pepperedHash(value: string, purpose: string): string {
  return createHmac('sha256', env().CODE_PEPPER).update(`${purpose}:${value}`).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** 6-digit sign-in code, uniformly random. */
export const newSignInCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Opaque 256-bit refresh token. */
export const newRefreshToken = (): string => randomToken(32);

/**
 * The pair a rotated refresh token was exchanged for, sealed with AES-256-GCM under a
 * key derived (HKDF-SHA256) from the old token and the CODE_PEPPER. The server stores only
 * a hash of the token, so the seal opens only for whoever presents the old token again,
 * within the grace window (AND-R-2).
 */
export interface SealedPair {
  accessToken: string;
  refreshToken: string;
  /** Access-token expiry, seconds since the epoch. */
  accessExpiresAt: number;
}

const GRACE_INFO = 'relief-ledger refresh grace v1';

const graceKey = (oldToken: string, rowId: string): Buffer =>
  Buffer.from(hkdfSync('sha256', Buffer.from(oldToken, 'utf8'), Buffer.from(`${rowId}:${env().CODE_PEPPER}`, 'utf8'), GRACE_INFO, 32));

export function sealPair(oldToken: string, rowId: string, pair: SealedPair): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', graceKey(oldToken, rowId), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(pair), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** The sealed pair, or null when the token does not open it. */
export function openPair(oldToken: string, rowId: string, sealed: Buffer): SealedPair | null {
  if (sealed.length < 29) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', graceKey(oldToken, rowId), sealed.subarray(0, 12));
    decipher.setAuthTag(sealed.subarray(12, 28));
    const text = Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
    const v = JSON.parse(text) as Partial<SealedPair>;
    if (typeof v.accessToken !== 'string' || typeof v.refreshToken !== 'string' || typeof v.accessExpiresAt !== 'number') return null;
    return { accessToken: v.accessToken, refreshToken: v.refreshToken, accessExpiresAt: v.accessExpiresAt };
  } catch {
    return null;
  }
}

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const shownLocal = local.length <= 2 ? `${local[0] ?? ''}*` : `${local[0]}${'*'.repeat(Math.min(6, local.length - 2))}${local[local.length - 1]}`;
  const [host = '', ...rest] = domain.split('.');
  const shownHost = host.length <= 1 ? host : `${host[0]}${'*'.repeat(Math.min(6, host.length - 1))}`;
  return `${shownLocal}@${[shownHost, ...rest].join('.')}`;
}
