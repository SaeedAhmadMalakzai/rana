import { areaNeed, makeCell, meanPct, needFor, pct, pledgeRemaining, sumCells, weightedMissingPct } from './gap.math';

const fig = { families: 4551, people: 31857, homesDestroyed: 4551, homesDamaged: 0 };

describe('needFor', () => {
  it('applies each need rule with its factor', () => {
    expect(needFor(fig, 'per_family', 1)).toBe(4551);
    expect(needFor(fig, 'per_family', 4)).toBe(18204); // blankets, 4 per family
    expect(needFor(fig, 'per_person', 2)).toBe(63714);
    expect(needFor(fig, 'per_destroyed_home', 1)).toBe(4551);
    expect(needFor(fig, 'per_damaged_home', 1)).toBe(0);
    expect(needFor({ ...fig, homesDestroyed: 10 }, 'per_destroyed_home_person', 1)).toBe(70);
  });

  it('never counts need for services', () => {
    expect(needFor(fig, 'service', 5)).toBe(0);
  });

  it('treats negative or fractional input as safe whole numbers', () => {
    expect(needFor({ ...fig, families: -3 }, 'per_family', 1)).toBe(0);
    expect(needFor({ ...fig, families: 10.9 }, 'per_family', 1)).toBe(10);
  });
});

describe('areaNeed', () => {
  it('is never below the sum of the places in the area', () => {
    const district = { families: 100, people: 700, homesDestroyed: 50, homesDamaged: 10 };
    const places = [
      { families: 80, people: 560, homesDestroyed: 40, homesDamaged: 0 },
      { families: 40, people: 280, homesDestroyed: 20, homesDamaged: 0 },
    ];
    expect(areaNeed(district, places, 'per_family', 1)).toBe(120);
    expect(areaNeed(district, places, 'per_damaged_home', 1)).toBe(10);
    expect(areaNeed(district, [], 'per_family', 1)).toBe(100);
  });
});

describe('pledgeRemaining', () => {
  it('is quantity minus delivered against the pledge, floored at zero', () => {
    expect(pledgeRemaining(200, 120)).toBe(80);
    expect(pledgeRemaining(200, 0)).toBe(200);
    expect(pledgeRemaining(200, 260)).toBe(0);
  });
});

describe('makeCell', () => {
  it('reproduces the Noorgal tent cell from the design', () => {
    expect(makeCell('SHL-TENT-FAM', 4551, 1373, 171)).toEqual({
      itemCode: 'SHL-TENT-FAM',
      need: 4551,
      delivered: 1373,
      promised: 171,
      missing: 3007,
      deliveredPct: 30,
      missingPct: 66,
    });
  });

  it('floors missing at zero when delivered and promised exceed need', () => {
    const c = makeCell('X', 100, 90, 40);
    expect(c.missing).toBe(0);
    expect(c.deliveredPct).toBe(90);
    expect(c.missingPct).toBe(0);
  });

  it('returns zero percentages when there is no need', () => {
    expect(makeCell('SHL-ESK', 0, 0, 0)).toMatchObject({ need: 0, missing: 0, deliveredPct: 0, missingPct: 0 });
  });

  it('caps percentages at 100 when more was delivered than needed', () => {
    expect(makeCell('X', 10, 25, 0).deliveredPct).toBe(100);
  });
});

describe('pct', () => {
  it('rounds down', () => {
    expect(pct(2, 3)).toBe(66);
    expect(pct(1, 0)).toBe(0);
  });
});

describe('sumCells', () => {
  it('sums each area missing so a surplus in one area does not hide a gap in another', () => {
    const a = [makeCell('T', 100, 150, 0)]; // surplus of 50, missing 0
    const b = [makeCell('T', 100, 20, 0)]; // missing 80
    const [total] = sumCells(['T'], [a, b]);
    expect(total).toEqual({ itemCode: 'T', need: 200, delivered: 170, promised: 0, missing: 80, deliveredPct: 85, missingPct: 40 });
  });

  it('keeps item order and fills absent items with zeros', () => {
    const totals = sumCells(['A', 'B'], [[makeCell('B', 10, 5, 0)]]);
    expect(totals.map((c) => c.itemCode)).toEqual(['A', 'B']);
    expect(totals[0]).toMatchObject({ need: 0, missing: 0 });
  });
});

describe('weightedMissingPct', () => {
  it('weights by need', () => {
    expect(weightedMissingPct([makeCell('A', 100, 0, 0), makeCell('B', 300, 300, 0)])).toBe(25);
    expect(weightedMissingPct([])).toBe(0);
  });
});

describe('meanPct (contract v1.1 overall %)', () => {
  it('averages per-item percentages over items with need', () => {
    const cells = [makeCell('A', 100, 0, 0), makeCell('B', 300, 300, 0), makeCell('C', 0, 0, 0)];
    // A is 100% missing, B is 0% missing; C has no need and is left out.
    expect(meanPct(cells, 'missingPct')).toBe(50);
    expect(meanPct(cells, 'deliveredPct')).toBe(50);
  });

  it('rounds down and is 0 when nothing has need', () => {
    expect(meanPct([makeCell('A', 3, 1, 0), makeCell('B', 3, 0, 0)], 'deliveredPct')).toBe(16);
    expect(meanPct([makeCell('A', 0, 0, 0)], 'missingPct')).toBe(0);
  });

  it('gives Noorgal 58% missing and 37% delivered, as on the design boards', () => {
    const noorgal = [
      makeCell('tent', 4551, 1373, 171),
      makeCell('esk', 0, 0, 0),
      makeCell('food', 4551, 2555, 609),
      makeCell('hyg', 4551, 1859, 65),
      makeCell('blanket', 18204, 9669, 170),
      makeCell('cash', 4551, 315, 79),
    ];
    expect(meanPct(noorgal, 'missingPct')).toBe(58);
    expect(meanPct(noorgal, 'deliveredPct')).toBe(37);
  });
});
