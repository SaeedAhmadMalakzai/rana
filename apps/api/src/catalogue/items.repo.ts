import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import type { TItem } from '../contract/schemas';
import type { NeedRule, SeasonRule } from '../gap/gap.math';

export interface ItemRow {
  code: string;
  name: string;
  short_name: string;
  icon: TItem['icon'];
  sector: string;
  unit: string;
  need_rule: NeedRule;
  need_factor: number;
  standard: string | null;
  unit_cost_usd_cents: number | null;
  in_grid: boolean;
  sort_order: number;
  status: 'draft' | 'approved';
  version: number;
  season: SeasonRule[];
}

const ITEM_COLUMNS = `code, name, short_name, icon, sector, unit, need_rule, need_factor, standard, unit_cost_usd_cents,
                      in_grid, sort_order, status, version, season`;

export function toItem(r: ItemRow): TItem {
  return {
    code: r.code,
    name: r.name,
    shortName: r.short_name,
    icon: r.icon,
    sector: r.sector,
    unit: r.unit,
    needRule: r.need_rule,
    needFactor: r.need_factor,
    standard: r.standard,
    unitCostUsdCents: r.unit_cost_usd_cents,
    inGrid: r.in_grid,
    sortOrder: r.sort_order,
    status: r.status,
    version: r.version,
    season: Array.isArray(r.season) ? r.season : [],
  };
}

export function listItems(db: Queryable, includeDrafts: boolean): Promise<ItemRow[]> {
  return queryRows<ItemRow>(
    db,
    `SELECT ${ITEM_COLUMNS} FROM items WHERE ($1::boolean OR status = 'approved') ORDER BY sort_order, code`,
    [includeDrafts],
  );
}

/** Grid columns of an emergency: approved, in the grid, not a service, and tracked by the emergency (null = all). */
export function gridItems(db: Queryable, tracked: string[] | null): Promise<ItemRow[]> {
  return queryRows<ItemRow>(
    db,
    `SELECT ${ITEM_COLUMNS} FROM items
      WHERE status = 'approved' AND in_grid AND need_rule <> 'service'
        AND ($1::text[] IS NULL OR code = ANY($1::text[]))
      ORDER BY sort_order, code`,
    [tracked],
  );
}

export function getItem(db: Queryable, code: string, forUpdate = false): Promise<ItemRow | null> {
  return queryOne<ItemRow>(db, `SELECT ${ITEM_COLUMNS} FROM items WHERE code = $1${forUpdate ? ' FOR UPDATE' : ''}`, [code]);
}
