import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PipeTransform, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { ZodType } from 'zod';
import { Observable } from 'rxjs';
import { ACCESS_KEY, AccessPolicy, AuthedRequest } from '../auth/decorators';
import { env } from '../config/env';
import { ApiError } from './problem';
import { UUID_RE } from './ids';

/**
 * Caching (docs/API_CONTRACT.md "Caching"): public GETs without a token send
 * `Cache-Control: public, max-age=60`; Express adds the ETag and answers
 * `If-None-Match` with 304. Anything signed-in or private is `no-store`.
 */
@Injectable()
export class CacheHeadersInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<Request>();
      const res = context.switchToHttp().getResponse<Response>();
      const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_KEY, [context.getHandler(), context.getClass()]);
      const noStore = this.reflector.getAllAndOverride<boolean | undefined>(NO_STORE_KEY, [context.getHandler(), context.getClass()]);
      if (req.method === 'GET' && policy === 'public' && !noStore && !req.headers.authorization) {
        res.setHeader('Cache-Control', 'public, max-age=60');
      } else {
        res.setHeader('Cache-Control', 'no-store');
      }
      res.setHeader('Vary', 'Authorization, Origin');
    }
    return next.handle();
  }
}

export const NO_STORE_KEY = 'rl:no-store';
/** Public route whose answer must never be cached (e.g. auth responses). */
export const NoStore = () => SetMetadata(NO_STORE_KEY, true);

export interface RequestMeta {
  /** Shortened client address (IPv4 /24, IPv6 /48): what the database keeps (SEC-14). */
  ip: string | null;
  requestId: string | null;
  userAgent: string | null;
}

export const PROXY_SECRET_HEADER = 'x-rl-proxy-secret';
/** The visitor's address as the web BFF saw it, in a header no host in between rewrites. */
export const PROXY_CLIENT_HEADER = 'x-rl-client-ip';

/**
 * The client's address. The web BFF names its visitor in X-RL-Client-IP and in X-Forwarded-For;
 * either is accepted only together with the shared TRUSTED_PROXY_SECRET header (decision 5).
 * X-RL-Client-IP comes first: a host that sits between the BFF and this API (Vercel) replaces
 * X-Forwarded-For with the address of its own caller, which would give every visitor the web
 * server's address and one shared rate limit. Of X-Forwarded-For the right-most entry is used:
 * it is the one the BFF itself wrote.
 */
export function clientIp(req: Pick<Request, 'headers' | 'ip' | 'socket'>): string {
  if (fromWebServer(req)) {
    const named = namedClient(req);
    if (named) return named;
    const xff = req.headers['x-forwarded-for'];
    const last = (Array.isArray(xff) ? xff.join(',') : (xff ?? ''))
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .pop();
    if (last && isIP(last)) return last;
  }
  return req.ip ?? req.socket?.remoteAddress ?? 'unknown';
}

/** True when the request carries the web server's shared secret. */
function fromWebServer(req: Pick<Request, 'headers'>): boolean {
  const secret = env().TRUSTED_PROXY_SECRET;
  const given = req.headers[PROXY_SECRET_HEADER];
  return !!secret && typeof given === 'string' && safeEqualText(given, secret);
}

function namedClient(req: Pick<Request, 'headers'>): string | null {
  const named = req.headers[PROXY_CLIENT_HEADER];
  return typeof named === 'string' && isIP(named.trim()) ? named.trim() : null;
}

/**
 * True for the web server's own reads while it draws a page: the shared secret, and no visitor
 * named. These reads are cached by the web server for a minute and shared by every visitor, so
 * they are counted in one budget of their own (RATE_LIMIT_WEB_PER_MIN) instead of against the
 * web server's address, where a busy minute would lock every visitor out (common/rate-limit.ts).
 */
export function isWebServerRead(req: Pick<Request, 'headers'>): boolean {
  return fromWebServer(req) && namedClient(req) === null;
}

/** Compares two secrets in constant time. */
export function safeEqualText(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
}

/** IPv4 to its /24 and IPv6 to its /48, so stored rows do not pin one device (SEC-14). */
export function shortIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  if (isIP(v) === 4) {
    const p = v.split('.');
    return `${p[0]}.${p[1]}.${p[2]}.0`;
  }
  if (isIP(v) === 6) {
    const [head = '', tail] = v.split('::');
    const h = head ? head.split(':') : [];
    const t = tail ? tail.split(':') : [];
    const groups = v.includes('::') ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
    return `${groups.slice(0, 3).map((g) => g || '0').join(':')}::`;
  }
  return null;
}

export function requestMeta(req: AuthedRequest): RequestMeta {
  const ua = req.headers['user-agent'];
  return {
    ip: shortIp(clientIp(req)),
    requestId: typeof req.id === 'string' ? req.id : req.id != null ? String(req.id) : null,
    userAgent: typeof ua === 'string' ? ua.slice(0, 300) : null,
  };
}

/** Path ids: a malformed UUID cannot name a record, so it is a 404 (never a database error). */
export class UuidParam implements PipeTransform<string, string> {
  constructor(private readonly what = 'This record') {}

  transform(value: string): string {
    if (typeof value !== 'string' || !UUID_RE.test(value)) throw new ApiError('not_found', { detail: `${this.what} was not found.` });
    return value.toLowerCase();
  }
}

/** Path slugs and codes: validated the same way. */
export class PatternParam implements PipeTransform<string, string> {
  constructor(
    private readonly pattern: RegExp,
    private readonly what = 'This record',
  ) {}

  transform(value: string): string {
    if (typeof value !== 'string' || value.length > 120 || !this.pattern.test(value)) {
      throw new ApiError('not_found', { detail: `${this.what} was not found.` });
    }
    return value;
  }
}

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const PCODE_RE = /^AF\d{4}$/;
export const ITEM_CODE_RE = /^[A-Z0-9]+(-[A-Z0-9]+)*$/;

// ---------------------------------------------------------------------------
// OpenAPI metadata. Every route declares its request and response schemas
// here; src/openapi/openapi.ts reads them together with Nest's own route
// metadata, so the document always matches the routes that exist.
// ---------------------------------------------------------------------------

export interface ApiDocOptions {
  summary: string;
  tag: string;
  body?: ZodType;
  query?: ZodType;
  response?: ZodType;
  status?: number;
  /** Non-JSON responses, e.g. 'text/csv', 'application/pdf'. */
  produces?: string;
  /** multipart/form-data upload with these text fields. */
  multipart?: ZodType;
  /** Extra documented error statuses. */
  errors?: number[];
}

export const API_DOC_KEY = 'rl:api-doc';
export const ApiDoc = (opts: ApiDocOptions) => SetMetadata(API_DOC_KEY, opts);
