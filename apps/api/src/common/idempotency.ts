import type { Request } from 'express';
import type { Queryable } from '../db/pool';
import { queryOne } from '../db/pool';
import { requestHash } from './ids';
import { ApiError, invalidField } from './problem';

/**
 * Keys of retried writes (AND-R-10). A phone that lost the answer to a correction
 * decision, a reply or an edit sends the same request again with the same key:
 * the write is not done twice and the answer is the record as it is now.
 * The key is the body's `clientId` or the `Idempotency-Key` header; it belongs to
 * the signed-in user. The same key with a different request is a 409.
 */

export const IDEMPOTENCY_HEADER = 'idempotency-key';
const KEY_RE = /^[A-Za-z0-9._:-]{8,200}$/;
/** Keys are kept this long (the job runner deletes older ones). */
export const IDEMPOTENCY_KEEP_DAYS = 30;

export interface IdempotencyKey {
  key: string;
  scope: string;
  hash: string;
}

/** The key of this request, or null when the client sent none. */
export function idempotencyKey(req: Pick<Request, 'headers'>, bodyClientId: string | null | undefined, scope: string, body: unknown): IdempotencyKey | null {
  const raw = req.headers[IDEMPOTENCY_HEADER];
  const header = typeof raw === 'string' ? raw.trim() : undefined;
  if (header !== undefined && !KEY_RE.test(header)) throw invalidField('Idempotency-Key', 'Use 8 to 200 letters, digits or the characters . _ : -');
  if (header && bodyClientId && header !== bodyClientId) throw invalidField('clientId', 'clientId and the Idempotency-Key header differ.');
  const key = bodyClientId ?? header;
  if (!key) return null;
  return { key, scope, hash: requestHash({ scope, body }) };
}

const reused = (): ApiError =>
  new ApiError('client_id_reused', {
    detail: 'This key was already used for a different request. Make a new key for a new request.',
    errors: [{ field: 'clientId', message: 'Already used for a different request.' }],
  });

/** True when this exact request was already done with this key. Throws 409 when the key did something else. */
export async function alreadyDone(db: Queryable, userId: string, k: IdempotencyKey | null): Promise<boolean> {
  if (!k) return false;
  const row = await queryOne<{ scope: string; request_hash: string }>(db, `SELECT scope, request_hash FROM idempotency_keys WHERE user_id = $1 AND key = $2`, [userId, k.key]);
  if (!row) return false;
  if (row.scope !== k.scope || row.request_hash !== k.hash) throw reused();
  return true;
}

/**
 * Inside the write's transaction, before the change: records the key. A twin request
 * in flight waits on the key's row and then sees that the first one did the work.
 */
export async function claimKey(tx: Queryable, userId: string, k: IdempotencyKey | null): Promise<boolean> {
  if (!k) return false;
  const r = await tx.query(
    `INSERT INTO idempotency_keys (user_id, key, scope, request_hash) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, key) DO NOTHING`,
    [userId, k.key, k.scope, k.hash],
  );
  if (r.rowCount === 1) return false;
  return alreadyDone(tx, userId, k);
}
