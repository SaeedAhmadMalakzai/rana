import { readFileSync } from 'node:fs';
import path from 'node:path';
import { makeCell, needFor } from '../gap/gap.math';
import { buildDemoPlan, COUNTED, planTotals } from './demo-plan';
import { DEMO_DISTRICTS, GRID_ITEM_SETTINGS, ITEM_BY_KEY, GridKey } from './targets';

/** Parses design/sample_data.txt independently of targets.ts. */
function readSample(): Map<string, Record<string, [number, number, number, number]>> {
  const text = readFileSync(path.resolve(__dirname, '../../../../design/sample_data.txt'), 'utf8');
  const out = new Map<string, Record<string, [number, number, number, number]>>();
  for (const line of text.split('\n')) {
    const m = /^(AF\d{4}) .*\|\| (.*)$/.exec(line.trim());
    if (!m) continue;
    const cells: Record<string, [number, number, number, number]> = {};
    for (const part of m[2]!.split('|')) {
      const [key, val] = part.trim().split(':') as [string, string];
      if (val === '-') cells[key] = [0, 0, 0, 0];
      else {
        const n = /^(\d+)\/(\d+)\/(\d+)\/(\d+)/.exec(val)!;
        cells[key] = [Number(n[1]), Number(n[2]), Number(n[3]), Number(n[4])];
      }
    }
    out.set(m[1]!, cells);
  }
  return out;
}

describe('demo plan', () => {
  const plan = buildDemoPlan();
  const sample = readSample();

  it('covers the 17 districts of the sample', () => {
    expect(sample.size).toBe(17);
    expect(DEMO_DISTRICTS.map((d) => d.pcode).sort()).toEqual([...sample.keys()].sort());
  });

  it('reproduces need, delivered, promised and missing for every district and item', () => {
    for (const d of DEMO_DISTRICTS) {
      for (const key of Object.keys(ITEM_BY_KEY) as GridKey[]) {
        const item = ITEM_BY_KEY[key];
        const s = GRID_ITEM_SETTINGS[item]!;
        const need = needFor(d.figures, s.needRule as Parameters<typeof needFor>[1], s.needFactor);
        const t = planTotals(plan, d.pcode, item);
        const cell = makeCell(item, need, t.delivered, t.promised);
        expect([d.pcode, key, cell.need, cell.delivered, cell.promised, cell.missing]).toEqual([d.pcode, key, ...sample.get(d.pcode)![key]!]);
      }
    }
  });

  it('matches the Noorgal village table (NEW_SCREENS decision 5)', () => {
    const villages = plan.places.filter((p) => p.district === 'AF1514');
    const covered = (place: string, item: string): number => {
      let n = 0;
      const against = new Map<string, number>();
      for (const d of plan.distributions) {
        if (!COUNTED.has(d.status)) continue;
        for (const l of d.lines) {
          if (l.pledge) against.set(l.pledge, (against.get(l.pledge) ?? 0) + l.quantity);
          if (d.place === place && l.item === item) n += l.quantity;
        }
      }
      for (const p of plan.pledges) if (p.status === 'open' && p.place === place && p.item === item) n += Math.max(0, p.quantity - (against.get(p.key) ?? 0));
      return n;
    };
    const named = ['Noorgal centre', 'Sayedergad', 'Wetran', 'Mazar Dara', 'Wadir', 'Shalatak', 'Kandi'];
    const expected: Record<string, [number, number, number]> = {
      'Noorgal centre': [1180, 520, 210],
      Sayedergad: [760, 560, 260],
      Wetran: [610, 540, 250],
      'Mazar Dara': [540, 300, 150],
      Wadir: [310, 285, 140],
      Shalatak: [240, 220, 95],
      Kandi: [85, 62, 30],
    };
    let small = [0, 0, 0];
    for (const v of villages) {
      const fam = v.families!;
      const tents = fam - covered(v.key, 'SHL-TENT-FAM');
      const food = fam - covered(v.key, 'FOOD-BASKET-1M');
      expect(tents).toBeGreaterThanOrEqual(0);
      expect(food).toBeGreaterThanOrEqual(0);
      if (named.includes(v.name)) expect([v.name, fam, tents, food]).toEqual([v.name, ...expected[v.name]!]);
      else small = [small[0]! + fam, small[1]! + tents, small[2]! + food];
    }
    expect(small).toEqual([826, 520, 252]);
    expect(villages.find((v) => v.name === 'Mazar Dara')?.code).toBe('AF1514-0012');
  });

  it('splits Noorgal tents by organisation as decided (HKRC 1,073 + 80, GSP 300 + 91)', () => {
    const byOrg = (org: string): [number, number] => {
      const sub = { pledges: plan.pledges.filter((p) => p.org === org), distributions: plan.distributions.filter((d) => d.org === org) };
      const t = planTotals(sub, 'AF1514', 'SHL-TENT-FAM');
      return [t.delivered, t.promised];
    };
    expect(byOrg('hkrc')).toEqual([1073, 80]);
    expect(byOrg('gsp')).toEqual([300, 91]);
  });

  it('keeps references unique and in the RL-25-NNNNNN format, with the story records present', () => {
    const refs = plan.distributions.map((d) => d.reference);
    expect(new Set(refs).size).toBe(refs.length);
    for (const r of refs) expect(r).toMatch(/^RL-25-\d{6}$/);
    const story = plan.distributions.find((d) => d.reference === 'RL-25-004812')!;
    expect(story.lines[0]).toMatchObject({ item: 'FOOD-BASKET-1M', quantity: 450 });
    expect(story.status).toBe('flagged');
  });

  it('keeps every seeded level consistent with its evidence', () => {
    for (const d of plan.distributions) {
      if (d.level === 4) expect(d.thirdParty && d.status === 'verified').toBe(true);
      if (d.level === 3) expect(d.signedList).toBe(true);
      if (d.level === 2) expect(d.photos.includes('inside')).toBe(true);
      expect(d.households).toBeGreaterThan(0);
      for (const l of d.lines) expect(l.quantity).toBeGreaterThan(0);
    }
  });

  it('is deterministic', () => {
    expect(JSON.stringify(buildDemoPlan())).toBe(JSON.stringify(plan));
  });
});
