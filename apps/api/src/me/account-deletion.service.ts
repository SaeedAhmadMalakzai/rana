import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext } from '../auth/decorators';
import { hashPassword } from '../auth/passwords';
import { audit } from '../common/audit';
import { RequestMeta } from '../common/http';
import { sha256Hex } from '../common/ids';
import { ApiError, conflict, notFound } from '../common/problem';
import { iso, isoOrThrow } from '../common/time';
import { DeletionRequest, DeletionRequestAdminRow } from '../contract/schemas';
import { notify } from '../notifications/notifications.service';

type Request = z.infer<typeof DeletionRequest>;
type AdminRow = z.infer<typeof DeletionRequestAdminRow>;

/** What a deleted account is called wherever its name was shown. */
export const FORMER_MEMBER = 'Former member';

/** A sign-in address nobody can own: reserved .invalid domain, unique per account. */
export const deletedEmail = (userId: string): string => `former-${sha256Hex(`deleted:${userId}`).slice(0, 24)}@deleted.invalid`;

interface RequestRow {
  id: string;
  status: Request['status'];
  created_at: Date;
  completed_at: Date | null;
}

const toRequest = (r: RequestRow): Request => ({
  id: r.id,
  status: r.status,
  requestedAt: isoOrThrow(r.created_at),
  createdAt: isoOrThrow(r.created_at),
  completedAt: iso(r.completed_at),
});

/**
 * Account deletion (app stores require it). A member asks; a platform administrator
 * completes it. The account is anonymised rather than removed: its name becomes
 * "Former member", its sign-in address a placeholder, every session ends, and
 * personal data (phone, job title, notifications) is removed. Ledger records stay
 * with the organisation because the public record must remain; history rows that
 * cannot be rewritten (audit log, record and pledge events) keep the name as written.
 */
@Injectable()
export class AccountDeletionService {
  constructor(private readonly db: DbService) {}

  /** POST /me/deletion-request: idempotent while a request is pending. */
  async request(auth: AuthContext, reason: string | null | undefined, meta: RequestMeta): Promise<Request> {
    const row = await this.db.tx(async (tx) => {
      const pending = await queryOne<RequestRow>(tx, `SELECT id, status, created_at, completed_at FROM deletion_requests WHERE user_id = $1 AND status = 'pending' FOR UPDATE`, [auth.userId]);
      if (pending) return pending;
      const r = await queryOne<RequestRow>(
        tx,
        `INSERT INTO deletion_requests (user_id, reason) VALUES ($1, $2)
         ON CONFLICT (user_id) WHERE status = 'pending' DO NOTHING
         RETURNING id, status, created_at, completed_at`,
        [auth.userId, reason ?? null],
      );
      if (!r) return (await queryOne<RequestRow>(tx, `SELECT id, status, created_at, completed_at FROM deletion_requests WHERE user_id = $1 AND status = 'pending'`, [auth.userId]))!;
      await audit(tx, auth, meta, 'account.deletion_requested', 'user', auth.userId, null, { requestId: r.id, reason: reason ?? null });
      const admins = await queryRows<{ id: string }>(tx, `SELECT id FROM users WHERE role = 'admin' AND status = 'active'`);
      await notify(
        tx,
        admins.map((a) => a.id),
        {
          kind: 'account_deletion_requested',
          title: `${auth.name} asked to delete their account`,
          body: reason ? `Reason: ${reason}` : 'No reason given.',
          link: `/admin/deletion-requests?r=${r.id}`,
        },
      );
      return r;
    });
    return toRequest(row);
  }

  /** GET /me/deletion-request: the signed-in person's latest request, so the apps can show its status. */
  async latest(auth: AuthContext): Promise<Request> {
    const r = await queryOne<RequestRow>(
      this.db.pool,
      `SELECT id, status, created_at, completed_at FROM deletion_requests WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [auth.userId],
    );
    if (!r) throw new ApiError('not_found', { detail: 'You have not asked for your account to be deleted.' });
    return toRequest(r);
  }

  /** GET /admin/deletion-requests: pending requests, oldest first. */
  async listPending(auth: AuthContext): Promise<{ items: AdminRow[] }> {
    assertAdmin(auth);
    const rows = await queryRows<RequestRow & { user_id: string; reason: string | null; name: string; email: string; role: string; org_id: string | null; org_name: string | null }>(
      this.db.pool,
      `SELECT r.id, r.status, r.created_at, r.completed_at, r.reason, u.id AS user_id, u.name, u.email::text AS email, u.role, u.org_id, o.name AS org_name
         FROM deletion_requests r JOIN users u ON u.id = r.user_id LEFT JOIN organisations o ON o.id = u.org_id
        WHERE r.status = 'pending' ORDER BY r.created_at, r.id LIMIT 200`,
    );
    return {
      items: rows.map((r) => ({
        ...toRequest(r),
        reason: r.reason,
        user: { id: r.user_id, name: r.name, email: r.email, role: r.role, orgId: r.org_id, orgName: r.org_name },
      })),
    };
  }

  /** POST /admin/deletion-requests/{id}/complete */
  async complete(auth: AuthContext, id: string, meta: RequestMeta): Promise<Request> {
    assertAdmin(auth);
    // Hashing is slow on purpose; it is done before the transaction.
    const unusableHash = await hashPassword(randomBytes(32).toString('base64url'));
    const row = await this.db.tx(async (tx) => {
      const r = await queryOne<RequestRow & { user_id: string }>(tx, `SELECT id, status, created_at, completed_at, user_id FROM deletion_requests WHERE id = $1 FOR UPDATE`, [id]);
      if (!r) throw notFound('This deletion request');
      if (r.status === 'completed') return r;
      const u = await queryOne<{ id: string; role: string; org_id: string | null; status: string }>(tx, `SELECT id, role, org_id, status FROM users WHERE id = $1 FOR UPDATE`, [r.user_id]);
      if (!u) throw notFound('This account');
      if (u.id === auth.userId) throw new ApiError('forbidden', { detail: 'Another administrator must complete the deletion of your own account.' });
      if (u.role === 'org_admin' && u.org_id) {
        // Lock the organisation's administrators so two deletions cannot leave it without one.
        const admins = await queryRows<{ id: string }>(tx, `SELECT id FROM users WHERE org_id = $1 AND role = 'org_admin' AND status = 'active' ORDER BY id FOR UPDATE`, [u.org_id]);
        if (u.status === 'active' && !admins.some((a) => a.id !== u.id)) {
          throw conflict('This person is the only administrator of their organisation. Make another member administrator first, then complete the deletion.', [
            { field: 'userId', message: 'Last administrator.' },
          ]);
        }
      }
      if (u.role === 'applicant') {
        // An application nobody decided goes with the account (an organisation created only for it too).
        const claims = await queryRows<{ org_id: string; kind: string }>(tx, `DELETE FROM org_claims WHERE user_id = $1 AND status = 'pending' RETURNING org_id, kind`, [u.id]);
        for (const c of claims) {
          if (c.kind === 'new') {
            await tx.query(`DELETE FROM organisations o WHERE o.id = $1 AND o.status = 'pending' AND NOT EXISTS (SELECT 1 FROM users x WHERE x.org_id = o.id)`, [c.org_id]);
          }
        }
      }
      await tx.query(
        `UPDATE users SET name = $2, email = $3, phone = NULL, job_title = NULL, password_hash = $4, google_sub = NULL, status = 'disabled', deleted_at = now(),
                role = CASE WHEN role = 'org_admin' THEN 'member' ELSE role END, signin_paused_until = NULL
          WHERE id = $1`,
        [u.id, FORMER_MEMBER, deletedEmail(u.id), unusableHash],
      );
      await tx.query(`UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'account_deleted' WHERE user_id = $1 AND revoked_at IS NULL`, [u.id]);
      // Name copies on records that can change; history rows keep what was written.
      await tx.query(`UPDATE distributions SET recorded_by_name = $2 WHERE recorded_by = $1`, [u.id, FORMER_MEMBER]);
      await tx.query(`UPDATE assessments SET created_by_name = $2 WHERE created_by = $1`, [u.id, FORMER_MEMBER]);
      await tx.query(`UPDATE assessments SET edited_by_name = $2 WHERE edited_by = $1`, [u.id, FORMER_MEMBER]);
      await tx.query(`UPDATE assessment_requests SET requested_by_name = $2 WHERE requested_by = $1`, [u.id, FORMER_MEMBER]);
      for (const table of ['auth_challenges', 'password_resets', 'auth_failures', 'notifications', 'user_notification_settings', 'idempotency_keys']) {
        await tx.query(`DELETE FROM ${table} WHERE user_id = $1`, [u.id]);
      }
      const done = await queryOne<RequestRow & { user_id: string }>(
        tx,
        `UPDATE deletion_requests SET status = 'completed', completed_at = now(), completed_by = $2 WHERE id = $1 RETURNING id, status, created_at, completed_at, user_id`,
        [id, auth.userId],
      );
      await audit(tx, auth, meta, 'account.deleted', 'user', u.id, { role: u.role, orgId: u.org_id }, { requestId: id });
      return done!;
    });
    return toRequest(row);
  }
}

function assertAdmin(auth: AuthContext): void {
  if (auth.role !== 'admin') throw new ApiError('forbidden', { detail: 'Only a platform administrator can do this.' });
}
