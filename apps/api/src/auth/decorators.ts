import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../common/problem';

/** applicant: signed up and proved the mailbox, waiting for a coordinator; no organisation rights (decision 1). */
export type Role = 'member' | 'org_admin' | 'coordinator' | 'admin' | 'applicant';
export type SessionClient = 'web' | 'ios' | 'android';
export type OrgStatus = 'listed' | 'pending' | 'verified' | 'suspended';

export interface AuthContext {
  userId: string;
  name: string;
  email: string;
  role: Role;
  orgId: string | null;
  orgStatus: OrgStatus | null;
  orgName: string | null;
  orgType: string | null;
  /** Refresh-token family of this session (from the access token). */
  sessionId: string | null;
  /** When this session last proved password + code (step-up, SEC-28). */
  authenticatedAt: Date | null;
  /** Client type recorded when the session was created (never taken from a request body). */
  client: SessionClient | null;
}

export type AuthedRequest = Request & { auth?: AuthContext; id?: string };

export const ACCESS_KEY = 'rl:access';

/**
 * Access policy per route (checked by AuthGuard; deny by default):
 * - public: anyone; a valid token is still read (some public lists include the caller's own records)
 * - authenticated: any signed-in user
 * - workspace-read: member/org_admin of any org status, plus coordinator/admin
 * - workspace-write: member/org_admin whose organisation is verified
 * - org-member: member/org_admin of any org status (own organisation pages)
 * - coordination: coordinator or admin
 */
export type AccessPolicy = 'public' | 'authenticated' | 'workspace-read' | 'workspace-write' | 'org-member' | 'coordination';

export const Access = (policy: AccessPolicy) => SetMetadata(ACCESS_KEY, policy);
export const Public = () => Access('public');

export const AUTH_RATE_LIMIT_KEY = 'rl:auth-rate-limit';
/** Marks sign-in endpoints: they use the stricter "auth" rate limit (per IP + email). */
export const AuthRateLimit = () => SetMetadata(AUTH_RATE_LIMIT_KEY, true);

export const RECENT_SIGN_IN_KEY = 'rl:recent-sign-in';
/** Minutes after signing in during which coordinator actions marked @RecentSignIn are allowed (SEC-28). */
export const RECENT_SIGN_IN_MINUTES = 15;
/** The caller must have signed in (password + code) within the last 15 minutes; otherwise 403 reauth_required. */
export const RecentSignIn = () => SetMetadata(RECENT_SIGN_IN_KEY, true);

/** Step-up for coordinator actions (SEC-28): the session must have proved password + code recently. */
export function assertRecentSignIn(auth: Pick<AuthContext, 'authenticatedAt'> | undefined, now = Date.now()): void {
  const at = auth?.authenticatedAt;
  if (!at || now - at.getTime() > RECENT_SIGN_IN_MINUTES * 60_000) {
    throw new ApiError('reauth_required', {
      detail: `For this action, sign in again (password and code). It is allowed for ${RECENT_SIGN_IN_MINUTES} minutes after signing in.`,
    });
  }
}

export const CurrentAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.auth) throw new ApiError('unauthenticated');
  return req.auth;
});

export const OptionalAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext | null => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().auth ?? null;
});

export const isCoordinator = (a: AuthContext | null | undefined): boolean => a?.role === 'coordinator' || a?.role === 'admin';
export const isOrgMember = (a: AuthContext | null | undefined): boolean => a?.role === 'member' || a?.role === 'org_admin';

export function permissionsFor(a: AuthContext): string[] {
  if (a.role === 'applicant') return [];
  if (a.role === 'admin' || a.role === 'coordinator') {
    const p = [
      'coordination:read',
      'emergency:write',
      'figures:write',
      'assessment:review',
      'verification:write',
      'item:write',
      'registry:write',
      'upload:read',
      'distribution:read:all',
    ];
    if (a.role === 'admin') p.push('admin');
    return p;
  }
  if (a.orgStatus !== 'verified') return ['workspace:read'];
  const p = ['workspace:read', 'pledge:write', 'distribution:write', 'upload:write', 'place:write', 'assessment:write', 'bulk:write'];
  if (a.role === 'org_admin') p.push('org:manage');
  return p;
}
