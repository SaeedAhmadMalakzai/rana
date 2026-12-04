import type { Queryable } from '../db/pool';
import type { AuthContext } from '../auth/decorators';
import type { RequestMeta } from './http';

/**
 * Append-only audit trail (actor, action, entity, before, after, at, ip).
 * Written in the same transaction as the change it records.
 */
/** Who did it: the signed-in caller, or the account an anonymous step acted on (sign-in, reset, join). */
export type Actor = Pick<AuthContext, 'userId' | 'role' | 'orgId'>;

export async function audit(
  db: Queryable,
  auth: Actor | null,
  meta: RequestMeta,
  action: string,
  entity: string,
  entityId: string | null,
  before: unknown,
  after: unknown,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (actor_user_id, actor_role, actor_org_id, action, entity, entity_id, before, after, ip, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::inet, $10)`,
    [
      auth?.userId ?? null,
      auth?.role ?? null,
      auth?.orgId ?? null,
      action,
      entity,
      entityId,
      before === undefined || before === null ? null : JSON.stringify(before),
      after === undefined || after === null ? null : JSON.stringify(after),
      meta.ip && /^[0-9a-fA-F:.]+$/.test(meta.ip) ? meta.ip : null,
      meta.requestId,
    ],
  );
}
