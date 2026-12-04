import type { Cell, GridRow, Item } from '../api/types';

export function cell(itemCode: string, need: number, delivered: number, promised: number): Cell {
  const missing = Math.max(0, need - delivered - promised);
  return {
    itemCode,
    need,
    delivered,
    promised,
    missing,
    deliveredPct: need ? Math.floor((100 * delivered) / need) : 0,
    missingPct: need ? Math.floor((100 * missing) / need) : 0,
  };
}

export function item(code: string, icon: string, name: string, shortName: string, extra: Partial<Item> = {}): Item {
  return {
    code,
    icon,
    name,
    shortName,
    unit: 'item',
    needRule: 'per_destroyed_home',
    needFactor: 1,
    season: [],
    inGrid: true,
    status: 'approved',
    ...extra,
  } as unknown as Item;
}

export const TENT = item('SHL-TENT-FAM', 'tent', 'Family tent', 'Tent', { unit: 'tent' });
export const FOOD = item('FOOD-BASKET-1M', 'food', 'Food basket (1 month)', 'Food', { unit: 'basket', needRule: 'per_family' });
export const CASH = item('CASH-MPC', 'cash', 'Multi-purpose cash', 'Cash', { unit: 'family', needRule: 'per_family' });
export const BLANKET = item('NFI-BLANKET', 'blanket', 'Blanket', 'Blanket', { unit: 'blanket', needRule: 'per_person' });

export function row(pcode: string, name: string, families: number, cells: Cell[]): GridRow {
  return {
    districtPcode: pcode,
    districtName: name,
    provinceName: 'Kunar',
    families,
    homesDestroyed: families,
    homesDamaged: 0,
    cells,
    missingPct: 0,
    orgCount: 1,
  };
}
