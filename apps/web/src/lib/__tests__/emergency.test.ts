import { describe, expect, it } from 'vitest';
import { furthestBehind, gridCellText, itemParam, mapLabelIds, mapModes, pickItem, pluralShort, underFamilies } from '../emergency';
import { BLANKET, CASH, FOOD, TENT, cell, item, row } from './fixtures';

const ITEMS = [TENT, CASH, FOOD, BLANKET];

describe('grid cells', () => {
  it('shows the missing number and the share delivered', () => {
    expect(gridCellText(cell('T', 4551, 1373, 171))).toEqual({ top: '3,007', sub: '30% delivered' });
  });
  it('says Covered when nothing is missing and dashes when there is no need', () => {
    expect(gridCellText(cell('T', 143, 119, 24))).toEqual({ top: 'Covered', sub: '83% delivered' });
    expect(gridCellText(undefined)).toEqual({ top: '—', sub: 'no need' });
  });
});

describe('districts furthest behind', () => {
  it('names the two worst districts holding at least 5% of families, largest first', () => {
    const rows = [
      row('A', 'Noorgal', 4551, [cell('T', 100, 10, 0)]),
      row('B', 'Chawkay', 1863, [cell('T', 100, 50, 0)]),
      row('C', 'Dara-e-Nur', 998, [cell('T', 100, 5, 0)]),
      row('D', 'Tiny', 10, [cell('T', 100, 0, 0)]),
    ];
    expect(furthestBehind(rows, 7422)).toEqual(['Noorgal', 'Dara-e-Nur']);
    expect(furthestBehind(rows, 0)).toEqual([]);
  });
});

describe('map', () => {
  it('builds an all-items mode plus tent, food and cash modes', () => {
    const rows = [row('AF1514', 'Noorgal', 4551, [cell(TENT.code, 100, 10, 0), cell(CASH.code, 100, 100, 0)])];
    const modes = mapModes(rows, ITEMS);
    expect(modes.map((m) => m.id)).toEqual(['all', TENT.code, FOOD.code, CASH.code]);
    expect(modes[0]!.shares.AF1514).toBe(45);
    expect(modes[1]!.shares.AF1514).toBe(90);
    expect(modes[2]!.shares.AF1514).toBeUndefined();
  });
  it('labels districts with 60+ families and provincial centres', () => {
    const rows = [row('AF1514', 'Noorgal', 4551, []), row('AF1501', 'Asadabad', 5, []), row('AF1509', 'Small', 20, [])];
    expect(mapLabelIds(rows)).toEqual(['AF1514', 'AF1501']);
  });
  it('rounds the hidden-district family cap up to a multiple of 5', () => {
    expect(underFamilies([row('X', 'x', 23, []), row('Y', 'y', 9, [])])).toBe(25);
    expect(underFamilies([])).toBe(5);
  });
});

describe('phone grid item (W23 ?item=)', () => {
  it('uses the icon when unique, else the code', () => {
    const kitA = item('SHL-ESK', 'kit', 'Shelter repair kit', 'Repair kit');
    const kitB = item('WASH-HYG-KIT', 'kit', 'Hygiene kit', 'Hygiene');
    const items = [TENT, kitA, kitB];
    expect(itemParam(items, TENT)).toBe('tent');
    expect(itemParam(items, kitA)).toBe('SHL-ESK');
  });
  it('picks the item named in the URL, case-insensitively, or the first', () => {
    expect(pickItem(ITEMS, 'cash')).toBe(CASH);
    expect(pickItem(ITEMS, 'food-basket-1m')).toBe(FOOD);
    expect(pickItem(ITEMS, 'nonsense')).toBe(TENT);
    expect(pickItem(ITEMS, undefined)).toBe(TENT);
    expect(pickItem([], 'tent')).toBeUndefined();
  });
  it('labels chips in the plural except for uncountable items', () => {
    expect(pluralShort(TENT)).toBe('Tents');
    expect(pluralShort(CASH)).toBe('Cash');
    expect(pluralShort(FOOD)).toBe('Food');
  });
});
