import { describe, expect, it } from 'vitest';
import { flipDelay, flipOffsets, sortByItemGap } from '../flip';
import { TIP_EDGE, TIP_GAP, placeTip, relativeBox } from '../tooltip';

describe('tip placement', () => {
  const bounds = { width: 400, height: 300 };
  const tip = { width: 120, height: 60 };

  it('centres the tip above its mark when there is room', () => {
    const anchor = { left: 190, top: 150, width: 20, height: 20 };
    expect(placeTip(anchor, tip, bounds)).toEqual({ left: 140, top: 150 - TIP_GAP - 60, below: false });
  });

  it('goes below when there is no room above', () => {
    const anchor = { left: 190, top: 20, width: 20, height: 20 };
    expect(placeTip(anchor, tip, bounds)).toEqual({ left: 140, top: 20 + 20 + TIP_GAP, below: true });
  });

  it('stays inside the box at both edges', () => {
    expect(placeTip({ left: 0, top: 150, width: 10, height: 10 }, tip, bounds).left).toBe(TIP_EDGE);
    expect(placeTip({ left: 395, top: 150, width: 5, height: 10 }, tip, bounds).left).toBe(400 - 120 - TIP_EDGE);
    // Wider than the box: pinned to the start edge.
    expect(placeTip({ left: 50, top: 150, width: 10, height: 10 }, { width: 500, height: 40 }, bounds).left).toBe(TIP_EDGE);
  });

  it('stays above when below would run out further', () => {
    const anchor = { left: 190, top: 50, width: 20, height: 230 };
    expect(placeTip(anchor, tip, bounds).below).toBe(false);
  });

  it('measures a mark against its box', () => {
    expect(relativeBox({ left: 110, top: 220, width: 5, height: 6 }, { left: 100, top: 200 })).toEqual({ left: 10, top: 20, width: 5, height: 6 });
  });
});

describe('FLIP reorder', () => {
  it('offsets only rows that moved and were there before', () => {
    const before = new Map([
      ['a', 0],
      ['b', 40],
      ['c', 80],
    ]);
    const after = new Map([
      ['b', 0],
      ['a', 40],
      ['c', 80],
      ['d', 120],
    ]);
    expect([...flipOffsets(before, after)]).toEqual([
      ['b', 40],
      ['a', -40],
    ]);
  });

  it('staggers moving rows within the cap', () => {
    expect(flipDelay(0, 5)).toBe(0);
    expect(flipDelay(4, 5)).toBe(160);
    expect(flipDelay(2, 5)).toBe(80);
    expect(flipDelay(9, 5)).toBe(160);
    expect(flipDelay(0, 1)).toBe(0);
  });
});

describe('sorting the grid by one item', () => {
  const row = (name: string, families: number, need: number, missing: number) => ({
    districtName: name,
    families,
    cells: [{ itemCode: 'TENT', need, missing }],
  });
  const rows = [row('Asadabad', 100, 50, 10), row('Chawkay', 300, 0, 0), row('Nurgal', 200, 80, 60), row('Dara-e-Pech', 150, 80, 60)];

  it('puts the largest gap first, ties by families, rows without need last', () => {
    expect(sortByItemGap(rows, 'TENT').map((r) => r.districtName)).toEqual(['Nurgal', 'Dara-e-Pech', 'Asadabad', 'Chawkay']);
    expect(sortByItemGap(rows, 'TENT', 'asc').map((r) => r.districtName)).toEqual(['Asadabad', 'Nurgal', 'Dara-e-Pech', 'Chawkay']);
  });

  it('keeps the given order without an item', () => {
    expect(sortByItemGap(rows, null)).toBe(rows);
  });

  it('reads well when nothing is delivered: every gap equals the need', () => {
    const empty = [row('A', 10, 5, 5), row('B', 20, 9, 9)];
    expect(sortByItemGap(empty, 'TENT').map((r) => r.districtName)).toEqual(['B', 'A']);
  });
});
