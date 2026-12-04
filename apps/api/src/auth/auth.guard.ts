import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DbService } from '../db/db.service';
import { ApiError } from '../common/problem';
import {
  ACCESS_KEY,
  AccessPolicy,
  AuthContext,
  AuthedRequest,
  isCoordinator,
  isOrgMember,
  OrgStatus,
  RECENT_SIGN_IN_KEY,
  assertRecentSignIn,
  Role,
  SessionClient,
} from './decorators';
import { verifyAccessToken } from './tokens';

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  org_id: string | null;
  status: string;
  password_changed_at: Date | null;
  org_status: OrgStatus | null;
  org_name: string | null;
  org_type: string | null;
  session_alive: boolean;
  authenticated_at: Date | null;
  auth_method: 'password_code' | 'google' | null;
  client: SessionClient | null;
}

/**
 * Global guard. Reads the bearer token (if any), loads the user and their
 * organisation fresh on every request (so suspensions and role changes apply
 * at once), then enforces the route's access policy. Routes without a policy
 * are denied.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_KEY, [context.getHandler(), context.getClass()]);
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    const token = typeof header === 'string' && /^Bearer [A-Za-z0-9._~+/=-]+$/.test(header) ? header.slice(7) : null;

    if (token) req.auth = (await this.resolve(token)) ?? undefined;

    const allowed = this.checkPolicy(policy, req, !!token);
    const recent = this.reflector.getAllAndOverride<boolean | undefined>(RECENT_SIGN_IN_KEY, [context.getHandler(), context.getClass()]);
    // Only callers who may use the route are asked to sign in again.
    if (allowed && recent) assertRecentSignIn(req.auth);
    return allowed;
  }

  private checkPolicy(policy: AccessPolicy | undefined, req: AuthedRequest, hadToken: boolean): boolean {
    const token = hadToken;
    switch (policy) {
      case 'public':
        return true;
      case 'authenticated':
        return this.requireAuth(req, !!token);
      case 'workspace-read':
        this.requireAuth(req, !!token);
        if (isOrgMember(req.auth) || isCoordinator(req.auth)) return true;
        throw new ApiError('forbidden', { detail: 'This part of the workspace is for organisation members.' });
      case 'workspace-write':
        this.requireAuth(req, !!token);
        if (!isOrgMember(req.auth)) throw new ApiError('forbidden', { detail: 'Only members of an organisation can record pledges and deliveries.' });
        if (req.auth!.orgStatus !== 'verified') {
          throw new ApiError('forbidden', {
            detail: req.auth!.orgStatus === 'pending' ? 'Your organisation is waiting for approval by a coordinator.' : 'Your organisation is suspended.',
          });
        }
        return true;
      case 'org-member':
        this.requireAuth(req, !!token);
        if (isOrgMember(req.auth)) return true;
        throw new ApiError('forbidden', { detail: 'This page is for members of an organisation.' });
      case 'coordination':
        this.requireAuth(req, !!token);
        if (isCoordinator(req.auth)) return true;
        throw new ApiError('forbidden', { detail: 'Only coordinators can do this.' });
      default:
        // Deny by default: every route must declare its access policy.
        throw new ApiError('forbidden');
    }
  }

  private requireAuth(req: AuthedRequest, hadToken: boolean): true {
    if (!req.auth) {
      throw new ApiError('unauthenticated', { detail: hadToken ? 'Your session has expired. Sign in again.' : 'Sign in to continue.' });
    }
    return true;
  }

  private async resolve(token: string): Promise<AuthContext | null> {
    const claims = await verifyAccessToken(token);
    if (!claims) return null;
    // Every access token belongs to a session (refresh-token family). The session must be
    // open and inside its absolute lifetime (SEC-14).
    if (!claims.sid) return null;
    const u = await this.db.one<UserRow>(
      `SELECT u.id, u.name, u.email, u.role, u.org_id, u.status, u.password_changed_at,
              o.status AS org_status, o.name AS org_name, o.type AS org_type,
              s.family_id IS NOT NULL AS session_alive, s.authenticated_at, s.auth_method, s.client
         FROM users u
         LEFT JOIN organisations o ON o.id = u.org_id
         LEFT JOIN LATERAL (
                SELECT t.family_id, t.authenticated_at, t.auth_method, t.client
                  FROM refresh_tokens t
                 WHERE t.family_id = $2::uuid AND t.user_id = u.id AND t.revoked_at IS NULL
                   AND t.expires_at > now() AND t.session_expires_at > now()
                 ORDER BY t.created_at DESC
                 LIMIT 1) s ON true
        WHERE u.id = $1`,
      [claims.sub, claims.sid],
    );
    if (!u || u.status !== 'active') return null;
    // Signing out or revoking a session ends its access tokens at once.
    if (!u.session_alive) return null;
    // Tokens issued before a password change are no longer accepted.
    if (u.password_changed_at && claims.iat < Math.floor(u.password_changed_at.getTime() / 1000)) return null;
    return {
      userId: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      orgId: u.org_id,
      orgStatus: u.org_status,
      orgName: u.org_name,
      orgType: u.org_type,
      sessionId: claims.sid,
      // Only a sign-in with password and emailed code counts as recent for coordinator decisions
      // (SEC-28); a Google sign-in can complete without the person typing anything (2026-11-21).
      authenticatedAt: u.auth_method === 'google' ? null : u.authenticated_at,
      client: u.client,
    };
  }
}
