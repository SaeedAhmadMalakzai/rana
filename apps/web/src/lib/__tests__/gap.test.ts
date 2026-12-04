import { describe, expect, it } from 'vitest';
import {
  barLabel,
  barWidths,
  cellStep,
  chipStep,
  coverageWord,
  itemListLabel,
  itemPhrase,
  missingShare,
  overallShares,
  pct,
  quantityPhrase,
  scaleStep,
  sumCells,
  unitPlural,
} from '../gap';
import { CASH, FOOD, TENT, cell } from './fixtures';

describe('gap = need − delivered − promised', () => {
  it('reads the missing share from the cell', () => {
    const c = cell('SHL-TENT-FAM', 4551, 1373, 171);
    expect(c.missing).toBe(3007);
    expect(missingShare(c)).toBeCloseTo(3007 / 4551);
    expect(missingShare(cell('X', 0, 0, 0))).toBe(0);
  });
  it('maps shares to the colour scale', () => {
    expect(scaleStep(null)).toBe('none');
    expect(scaleStep(0.1)).toBe('covered');
    expect(scaleStep(0.2)).toBe('m10');
    expect(scaleStep(0.5)).toBe('m25');
    expect(scaleStep(0.75)).toBe('m50');
    expect(scaleStep(0.9)).toBe('m75');
    expect(cellStep(undefined)).toBe('none');
    expect(cellStep(cell('X', 0, 0, 0))).toBe('none');
    expect(cellStep(cell('X', 100, 95, 0))).toBe('covered');
  });
  it('never shows "covered" on home chips', () => {
    expect(chipStep(0)).toBe('m10');
    expect(chipStep(0.3)).toBe('m25');
    expect(chipStep(0.6)).toBe('m50');
    expect(chipStep(0.8)).toBe('m75');
  });
  it('caps bar segments at the need', () => {
    expect(barWidths({ need: 200, delivered: 50, promised: 30 })).toEqual({ delivered: '25.0%', promised: '15.0%' });
    expect(barWidths({ need: 100, delivered: 120, promised: 10 })).toEqual({ delivered: '100.0%', promised: '0.0%' });
    expect(barWidths({ need: 0, delivered: 0, promised: 0 })).toEqual({ delivered: '0%', promised: '0%' });
  });
  it('describes a bar for screen readers', () => {
    expect(barLabel('Family tents', cell('T', 100, 30, 10))).toBe('Family tents: 30% delivered, 10% promised, 60 missing');
    expect(barLabel('Family tents', cell('T', 0, 0, 0))).toBe('Family tents: no need');
    expect(pct(1, 3)).toBe(33);
    expect(pct(1, 0)).toBe(0);
  });
  it('sums cells item by item', () => {
    const s = sumCells([cell('A', 100, 40, 10), cell('B', 50, 0, 0)]);
    expect(s).toMatchObject({ need: 150, delivered: 40, promised: 10, missing: 100, deliveredPct: 26, missingPct: 66 });
  });
  it('averages item percentages for overall shares (not weighted by quantity)', () => {
    const o = overallShares([cell('A', 100, 100, 0), cell('B', 10_000, 0, 0), cell('C', 0, 0, 0)]);
    expect(o).not.toBeNull();
    expect(o!.missing).toBeCloseTo(0.5);
    expect(o!.delivered).toBeCloseTo(0.5);
    expect(overallShares([cell('C', 0, 0, 0)])).toBeNull();
  });
  it('words coverage', () => {
    expect(coverageWord(cell('A', 100, 90, 0))).toBe('covered');
    expect(coverageWord(cell('A', 100, 50, 30))).toBe('mostly covered');
    expect(coverageWord(cell('A', 100, 40, 0))).toBe('half covered');
    expect(coverageWord(cell('A', 100, 10, 0))).toBe('barely covered');
    expect(coverageWord(cell('A', 0, 0, 0))).toBe('not needed');
  });
});

describe('item wording', () => {
  it('pluralises units', () => {
    expect(unitPlural('tent')).toBe('tents');
    expect(unitPlural('kit', 1)).toBe('kit');
    expect(unitPlural('box')).toBe('boxes');
    expect(unitPlural('family')).toBe('families');
  });
  it('pluralises the head noun of item names', () => {
    expect(itemPhrase(TENT, 120)).toBe('family tents');
    expect(itemPhrase(TENT, 1)).toBe('family tent');
    expect(itemPhrase(FOOD, 3)).toBe('food baskets (1 month)');
  });
  it('phrases quantities, with cash counted in families', () => {
    expect(quantityPhrase(TENT, 120)).toBe('120 family tents');
    expect(quantityPhrase(CASH, 90)).toBe('cash to 90 families');
    expect(quantityPhrase(CASH, 1)).toBe('cash to 1 family');
  });
});

describe('item list labels (W01 bars)', () => {
  it('pluralises the name and drops the bracketed detail', () => {
    expect(itemListLabel(TENT)).toBe('Family tents');
    expect(itemListLabel(FOOD)).toBe('Food baskets');
  });
  it('uses the short name for cash', () => {
    expect(itemListLabel(CASH)).toBe('Cash');
  });
});
