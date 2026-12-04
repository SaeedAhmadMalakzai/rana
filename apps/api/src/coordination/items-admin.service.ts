import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { assertRecentSignIn, AuthContext, isCoordinator } from '../auth/decorators';
import { ApiError, conflict, FieldError, notFound } from '../common/problem';
import { RequestMeta } from '../common/http';
import { audit } from '../common/audit';
import { iso, isoOrThrow } from '../common/time';
import { getItem, ItemRow, toItem } from '../catalogue/items.repo';
import { ItemChange, ItemChangeInput, ItemHistory, ItemInput, PatchItemInput, TItem } from '../contract/schemas';
import { coordinatorIds, notify } from '../notifications/notifications.service';
import { throwIfErrors } from '../ledger/ledger.repo';

type Change = z.infer<typeof ItemChange>;

/** Proposals listed per item; an item has a handful at most. */
const MAX_CHANGES = 100;
type Fields = Partial<Omit<z.infer<typeof ItemInput>, 'code' | 'icon' | 'sector' | 'unit'>>;

/** API field → column. Only these fields can change after creation. */
const COLUMNS: Record<string, string> = {
  name: 'name',
  shortName: 'short_name',
  needRule: 'need_rule',
  needFactor: 'need_factor',
  standard: 'standard',
  unitCostUsdCents: 'unit_cost_usd_cents',
  inGrid: 'in_grid',
  sortOrder: 'sort_order',
  status: 'status',
  season: 'season',
};

interface ChangeRow {
  id: string;
  item_code: string;
  changes: Record<string, unknown>;
  reason: string;
  status: Change['status'];
  proposed_by: string;
  proposer_name: string;
  decided_by: string | null;
  decider_name: string | null;
  decision_note: string | null;
  created_at: Date;
  decided_at: Date | null;
}

const CHANGE_SQL = `
  SELECT c.id, c.item_code, c.changes, c.reason, c.status, c.proposed_by, pu.name AS proposer_name, c.decided_by, du.name AS decider_name,
         c.decision_note, c.created_at, c.decided_at
    FROM item_changes c
    JOIN users pu ON pu.id = c.proposed_by
    LEFT JOIN users du ON du.id = c.decided_by`;

const toChange = (r: ChangeRow): Change => ({
  id: r.id,
  itemCode: r.item_code,
  changes: r.changes,
  reason: r.reason,
  status: r.status,
  proposedBy: { id: r.proposed_by, name: r.proposer_name },
  decidedBy: r.decided_by ? { id: r.decided_by, name: r.decider_name ?? '' } : null,
  decisionNote: r.decision_note,
  createdAt: isoOrThrow(r.created_at),
  decidedAt: iso(r.decided_at),
});

/** The item as it would be after the change, checked against the catalogue rules. */
function checkMerged(item: ItemRow, f: Fields): FieldError[] {
  const needRule = f.needRule ?? item.need_rule;
  const needFactor = f.needFactor ?? item.need_factor;
  const inGrid = f.inGrid ?? item.in_grid;
  const status = f.status ?? item.status;
  const errors: FieldError[] = [];
  if (needRule !== 'service' && needFactor <= 0) errors.push({ field: 'needFactor', message: 'Give a need factor above 0 (or use the service rule).' });
  if (inGrid && status !== 'approved') errors.push({ field: 'inGrid', message: 'Only approved items can be in the grid.' });
  if (inGrid && needRule === 'service') errors.push({ field: 'inGrid', message: 'Service items are never in the grid.' });
  return errors;
}

@Injectable()
export class ItemsAdminService {
  constructor(private readonly db: DbService) {}

  private async history(db: Queryable, auth: AuthContext, item: ItemRow, version: number, changes: Record<string, unknown>, reason: string | null, label?: string): Promise<void> {
    await db.query(
      `INSERT INTO item_history (item_code, version, by_user_id, by_label, changes, reason) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [item.code, version, auth.userId, label ?? auth.name, JSON.stringify(changes), reason],
    );
  }

  /** Applies changed fields, bumps the version and writes history, all in the caller's transaction. */
  /**
   * Writes changed fields and one history row. `by` records who wrote the definition and who
   * approved it; the database refuses an approver who is also the last editor (DB-9).
   */
  private async apply(
    tx: Queryable,
    auth: AuthContext,
    item: ItemRow,
    fields: Fields,
    reason: string | null,
    label: string | undefined,
    by: { lastEditedBy?: string; approvedBy?: string },
  ): Promise<Record<string, { from: unknown; to: unknown }>> {
    const diff: Record<string, { from: unknown; to: unknown }> = {};
    const current = toItem(item) as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined || !Object.hasOwn(COLUMNS, k)) continue;
      const from = current[k] ?? null;
      if (JSON.stringify(from) !== JSON.stringify(v ?? null)) diff[k] = { from, to: v ?? null };
    }
    if (!Object.keys(diff).length) return diff;
    const sets: string[] = [];
    const values: unknown[] = [item.code];
    for (const [k, d] of Object.entries(diff)) {
      values.push(k === 'season' ? JSON.stringify(d.to ?? []) : d.to);
      sets.push(`${COLUMNS[k]} = $${values.length}${k === 'season' ? '::jsonb' : ''}`);
    }
    if (by.lastEditedBy) {
      values.push(by.lastEditedBy);
      sets.push(`last_edited_by = $${values.length}`);
    }
    if (by.approvedBy) {
      values.push(by.approvedBy);
      sets.push(`approved_by = $${values.length}`);
    }
    const r = await queryOne<{ version: number }>(tx, `UPDATE items SET ${sets.join(', ')}, version = version + 1 WHERE code = $1 RETURNING version`, values);
    await this.history(tx, auth, item, r!.version, diff, reason, label);
    return diff;
  }

  async create(auth: AuthContext, input: z.infer<typeof ItemInput>, meta: RequestMeta): Promise<TItem> {
    if (input.status === 'approved') {
      throw new ApiError('validation', { detail: 'New items start as drafts; another coordinator approves them.', errors: [{ field: 'status', message: 'Use draft.' }] });
    }
    const errors: FieldError[] = [];
    if (input.inGrid) errors.push({ field: 'inGrid', message: 'Only approved items can be in the grid.' });
    if (input.needRule !== 'service' && input.needFactor <= 0) errors.push({ field: 'needFactor', message: 'Give a need factor above 0 (or use the service rule).' });
    throwIfErrors(errors);
    await this.db.tx(async (tx) => {
      const r = await queryOne<{ code: string }>(
        tx,
        `INSERT INTO items (code, name, short_name, icon, sector, unit, need_rule, need_factor, standard, unit_cost_usd_cents, in_grid, sort_order, status, season, last_edited_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false, $11, 'draft', $12::jsonb, $13)
         ON CONFLICT (code) DO NOTHING RETURNING code`,
        [input.code, input.name, input.shortName, input.icon, input.sector, input.unit, input.needRule, input.needFactor, input.standard ?? null,
          input.unitCostUsdCents ?? null, input.sortOrder ?? 100, JSON.stringify(input.season ?? []), auth.userId],
      );
      if (!r) throw conflict('An item with this code already exists.', [{ field: 'code', message: 'Already used.' }]);
      const item = (await getItem(tx, input.code))!;
      await this.history(tx, auth, item, 1, { created: { from: null, to: toItem(item) } }, 'Created');
      await audit(tx, auth, meta, 'item.create', 'item', input.code, null, input);
    });
    return toItem((await getItem(this.db.pool, input.code))!);
  }

  /** Drafts are edited directly; approving a draft needs a coordinator other than its creator. Approved items change only through a proposal. */
  async patch(auth: AuthContext, code: string, input: z.infer<typeof PatchItemInput>, meta: RequestMeta): Promise<TItem> {
    await this.db.tx(async (tx) => {
      const item = await getItem(tx, code, true);
      if (!item) throw notFound('This item');
      if (item.status === 'approved') {
        throw conflict('Approved items change only through a proposal that another coordinator approves (POST /v1/items/{code}/changes).');
      }
      const approving = input.status === 'approved';
      if (approving) {
        assertRecentSignIn(auth);
        // Approval is its own step, by someone who neither created nor last edited the draft (DB-9).
        const other = Object.entries(input).filter(([k, v]) => k !== 'status' && v !== undefined);
        if (other.length) {
          throw new ApiError('validation', {
            detail: 'Approve in a separate step, without other changes.',
            errors: other.map(([k]) => ({ field: k, message: 'Save this change first; another coordinator then approves.' })),
          });
        }
        const editors = await queryRows<{ by_user_id: string | null }>(
          tx,
          `(SELECT by_user_id FROM item_history WHERE item_code = $1 ORDER BY version LIMIT 1)
           UNION ALL (SELECT by_user_id FROM item_history WHERE item_code = $1 ORDER BY version DESC LIMIT 1)
           UNION ALL (SELECT last_edited_by FROM items WHERE code = $1)`,
          [code],
        );
        if (editors.some((r) => r.by_user_id === auth.userId)) {
          throw new ApiError('forbidden', { detail: 'Another coordinator must approve an item you created or last changed.' });
        }
      }
      throwIfErrors(checkMerged(item, input));
      await this.apply(tx, auth, item, input, approving ? 'Approved' : null, undefined, approving ? { approvedBy: auth.userId } : { lastEditedBy: auth.userId });
      await audit(tx, auth, meta, 'item.update', 'item', code, toItem(item), input);
    });
    return toItem((await getItem(this.db.pool, code))!);
  }

  async propose(auth: AuthContext, code: string, input: z.infer<typeof ItemChangeInput>, meta: RequestMeta): Promise<Change> {
    const { reason, ...fields } = input;
    const id = await this.db.tx(async (tx) => {
      const item = await getItem(tx, code);
      if (!item) throw notFound('This item');
      if (item.status !== 'approved') throw conflict('This item is a draft; edit it directly with PATCH /v1/items/{code}.');
      throwIfErrors(checkMerged(item, fields));
      const r = await queryOne<{ id: string }>(
        tx,
        `INSERT INTO item_changes (item_code, changes, reason, proposed_by) VALUES ($1, $2::jsonb, $3, $4) RETURNING id`,
        [code, JSON.stringify(fields), reason, auth.userId],
      );
      await notify(tx, (await coordinatorIds(tx)).filter((u) => u !== auth.userId), {
        kind: 'item_change_proposed',
        title: `${auth.name} proposes a change to ${item.name}`,
        body: reason,
        link: `/coordination/items?item=${encodeURIComponent(code)}`,
      });
      await audit(tx, auth, meta, 'item.propose_change', 'item', code, null, input);
      return r!.id;
    });
    return toChange((await queryOne<ChangeRow>(this.db.pool, `${CHANGE_SQL} WHERE c.id = $1`, [id]))!);
  }

  async decide(auth: AuthContext, id: string, approve: boolean, note: string | null | undefined, meta: RequestMeta): Promise<Change> {
    await this.db.tx(async (tx) => {
      const c = await queryOne<ChangeRow>(tx, `${CHANGE_SQL} WHERE c.id = $1 FOR UPDATE OF c`, [id]);
      if (!c) throw notFound('This proposal');
      if (c.status !== 'proposed') throw conflict(`This proposal was already ${c.status}.`);
      if (c.proposed_by === auth.userId) throw new ApiError('forbidden', { detail: 'Another coordinator must decide on your proposal.' });
      if (approve) {
        const item = await getItem(tx, c.item_code, true);
        if (!item) throw notFound('This item');
        const fields = c.changes as Fields;
        throwIfErrors(checkMerged(item, fields));
        await this.apply(tx, auth, item, fields, c.reason, `${c.proposer_name} (approved by ${auth.name})`, { lastEditedBy: c.proposed_by, approvedBy: auth.userId });
      }
      await tx.query(`UPDATE item_changes SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1`, [id, approve ? 'approved' : 'rejected', auth.userId, note ?? null]);
      await notify(tx, [c.proposed_by], {
        kind: approve ? 'item_change_approved' : 'item_change_rejected',
        title: `Your change to ${c.item_code} was ${approve ? 'approved' : 'rejected'}`,
        body: note ?? (approve ? 'The catalogue was updated.' : 'No reason given.'),
        link: `/coordination/items?item=${encodeURIComponent(c.item_code)}`,
      });
      await audit(tx, auth, meta, approve ? 'item.approve_change' : 'item.reject_change', 'item_change', id, { status: 'proposed' }, { status: approve ? 'approved' : 'rejected', note });
    });
    return toChange((await queryOne<ChangeRow>(this.db.pool, `${CHANGE_SQL} WHERE c.id = $1`, [id]))!);
  }

  /** Proposals for one item (coordinators): open ones by default, newest first. */
  async changesOf(code: string, status: Change['status'] | 'all'): Promise<{ items: Change[] }> {
    if (!(await getItem(this.db.pool, code))) throw notFound('This item');
    const rows = await queryRows<ChangeRow>(
      this.db.pool,
      `${CHANGE_SQL} WHERE c.item_code = $1 AND ($2::text = 'all' OR c.status = $2) ORDER BY c.created_at DESC, c.id DESC LIMIT ${MAX_CHANGES}`,
      [code, status],
    );
    return { items: rows.map(toChange) };
  }

  /** Public version history; open proposals only for coordinators. */
  async historyOf(auth: AuthContext | null, code: string): Promise<z.infer<typeof ItemHistory>> {
    const item = await getItem(this.db.pool, code);
    if (!item || (item.status === 'draft' && !isCoordinator(auth))) throw notFound('This item');
    const [versions, proposals] = await Promise.all([
      queryRows<{ version: number; at: Date; by_label: string; changes: Record<string, unknown>; reason: string | null }>(
        this.db.pool,
        `SELECT version, at, by_label, changes, reason FROM item_history WHERE item_code = $1 ORDER BY version DESC`,
        [code],
      ),
      isCoordinator(auth) ? queryRows<ChangeRow>(this.db.pool, `${CHANGE_SQL} WHERE c.item_code = $1 ORDER BY c.created_at DESC`, [code]) : Promise.resolve([] as ChangeRow[]),
    ]);
    return {
      item: { code: item.code, version: item.version },
      items: versions.map((v) => ({ version: v.version, at: isoOrThrow(v.at), by: v.by_label, changes: v.changes, reason: v.reason })),
      proposals: proposals.map(toChange),
    };
  }
}
