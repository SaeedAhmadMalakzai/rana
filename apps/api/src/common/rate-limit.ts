import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerGuard, ThrottlerModuleOptions } from '@nestjs/throttler';
import type { ThrottlerRequest } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AUTH_RATE_LIMIT_KEY } from '../auth/decorators';
import { verifyAccessToken } from '../auth/tokens';
import { env } from '../config/env';
import { clientIp, isWebServerRead } from './http';
import { sha256Hex } from './ids';

const reflector = new Reflector();
const isAuthRoute = (ctx: ExecutionContext): boolean =>
  reflector.getAllAndOverride<boolean>(AUTH_RATE_LIMIT_KEY, [ctx.getHandler(), ctx.getClass()]) === true;

const ipOf = (req: Request): string => clientIp(req);
/** A read the web server makes for itself while drawing a page (common/http.ts isWebServerRead). */
const isPageRead = (ctx: ExecutionContext): boolean => isWebServerRead(ctx.switchToHttp().getRequest<Request>());

/** The identity a sign-in request is about: email, challenge, refresh token or link token. */
function authSubject(r: Request): string {
  const body = (r.body ?? {}) as Record<string, unknown>;
  return typeof body.email === 'string'
    ? `e:${body.email.trim().toLowerCase()}`
    : typeof body.challengeId === 'string'
      ? `c:${body.challengeId}`
      : typeof body.joinId === 'string'
        ? `j:${body.joinId}`
        : typeof body.joinToken === 'string'
          ? `jt:${sha256Hex(body.joinToken).slice(0, 24)}`
          : typeof body.refreshToken === 'string'
            ? `r:${sha256Hex(body.refreshToken).slice(0, 24)}`
            : typeof body.token === 'string'
              ? `t:${sha256Hex(body.token).slice(0, 24)}`
              : `ip:${ipOf(r)}`;
}

/** Sign-in endpoints, per account (email, challenge, token), whatever address it comes from. */
const authSubjectTracker = (req: Record<string, unknown>): string => authSubject(req as unknown as Request);

/** Sign-in endpoints, per client address, whatever account is tried (SEC-5). */
const authIpTracker = (req: Record<string, unknown>): string => `ip:${ipOf(req as unknown as Request)}`;

/**
 * Everything else: per signed-in user when the bearer token verifies, otherwise per
 * client address. A made-up or expired token falls back to the address bucket (SEC-5).
 */
async function defaultTracker(req: Record<string, unknown>): Promise<string> {
  const r = req as unknown as Request;
  const auth = r.headers?.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    // A token that does not verify is counted against the address.
    const claims = await verifyAccessToken(auth.slice(7).trim());
    if (claims) return `u:${claims.sub}`;
  }
  return `ip:${ipOf(r)}`;
}

export function rateLimitOptions(): ThrottlerModuleOptions {
  return {
    throttlers: [
      // Limits are read on each request so tests can lower them.
      { name: 'auth', ttl: 60_000, limit: () => env().RATE_LIMIT_AUTH_PER_MIN, skipIf: (ctx) => !isAuthRoute(ctx), getTracker: authSubjectTracker },
      { name: 'auth-ip', ttl: 60_000, limit: () => env().RATE_LIMIT_AUTH_IP_PER_MIN, skipIf: (ctx) => !isAuthRoute(ctx), getTracker: authIpTracker },
      { name: 'default', ttl: 60_000, limit: () => env().RATE_LIMIT_DEFAULT_PER_MIN, skipIf: (ctx) => isAuthRoute(ctx) || isPageRead(ctx), getTracker: defaultTracker },
      // The web server's page reads share one budget of their own; a visitor's calls through it stay per visitor.
      { name: 'web', ttl: 60_000, limit: () => env().RATE_LIMIT_WEB_PER_MIN, skipIf: (ctx) => isAuthRoute(ctx) || !isPageRead(ctx), getTracker: () => 'web' },
    ],
  };
}

interface LimitState {
  limit: number;
  remaining: number;
  reset: number;
}

/**
 * Same counting as ThrottlerGuard, but sends the standard RateLimit-* and Retry-After
 * headers. With several limits on one route the headers describe the tightest one.
 */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected override async handleRequest(props: ThrottlerRequest): Promise<boolean> {
    const { context, limit, ttl, throttler, blockDuration, getTracker, generateKey } = props;
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const name = throttler.name ?? 'default';
    const tracker = await getTracker(req as unknown as Record<string, unknown>, context);
    const key = generateKey(context, tracker, name);
    const r = await this.storageService.increment(key, ttl, limit, blockDuration, name);
    if (r.isBlocked) {
      const wait = String(Math.max(1, r.timeToBlockExpire));
      res.setHeader('Retry-After', wait);
      res.setHeader('RateLimit-Limit', String(limit));
      res.setHeader('RateLimit-Remaining', '0');
      res.setHeader('RateLimit-Reset', wait);
      throw new ThrottlerException();
    }
    const state: LimitState = { limit, remaining: Math.max(0, limit - r.totalHits), reset: Math.max(0, r.timeToExpire) };
    const locals = res.locals as { rateLimit?: LimitState };
    if (!locals.rateLimit || state.remaining < locals.rateLimit.remaining) {
      locals.rateLimit = state;
      res.setHeader('RateLimit-Limit', String(state.limit));
      res.setHeader('RateLimit-Remaining', String(state.remaining));
      res.setHeader('RateLimit-Reset', String(state.reset));
    }
    return true;
  }
}
