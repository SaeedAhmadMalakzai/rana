import type { NestExpressApplication } from '@nestjs/platform-express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createApp, http, KUNAR } from './helpers';

/**
 * The demo emergency must reproduce design/sample_data.txt exactly: every
 * district's figures and every cell (need / delivered / promised / missing
 * and the delivered %), the totals, and the emergency figures.
 * No other e2e test writes to this emergency.
 */
const SAMPLE = path.resolve(__dirname, '..', '..', '..', 'design', 'sample_data.txt');
const ITEM_CODES: Record<string, string> = {
  tent: 'SHL-TENT-FAM',
  esk: 'SHL-ESK',
  food: 'FOOD-BASKET-1M',
  hyg: 'WASH-HYG-KIT',
  blanket: 'NFI-BLANKET',
  cash: 'CASH-MPC',
};

interface ExpectedCell { need: number; delivered: number; promised: number; missing: number; deliveredPct: number }
interface ExpectedRow {
  pcode: string;
  name: string;
  province: string;
  population: number;
  killed: number;
  injured: number;
  families: number;
  people: number;
  destroyed: number;
  damaged: number;
  cells: Record<string, ExpectedCell>;
}

function parseSample(): { rows: ExpectedRow[]; totals: Record<string, number[]>; figures: Record<string, number> } {
  const lines = readFileSync(SAMPLE, 'utf8').split('\n').filter((l) => l.trim());
  const totalsLine = lines.find((l) => l.startsWith('TOTALS'))!;
  const totals = JSON.parse(totalsLine.slice(totalsLine.indexOf('{'))) as Record<string, number[]>;
  const figLine = lines.find((l) => l.startsWith('killed'))!;
  const figures: Record<string, number> = {};
  for (const m of figLine.matchAll(/([a-z_]+) (\d+)/g)) figures[m[1]!] = Number(m[2]);
  const rows: ExpectedRow[] = [];
  for (const line of lines.filter((l) => /^AF\d{4}/.test(l))) {
    const [left, right] = line.split('||') as [string, string];
    const m = /^(AF\d{4})\s+(.+?)\s+(\S+)\s+pop\s+(\d+)\s+k\s+(\d+)\s+inj\s+(\d+)\s+fam\s+(\d+)\s+ppl\s+(\d+)\s+dest\s+(\d+)\s+dam\s+(\d+)/.exec(left.trim());
    if (!m) throw new Error(`Cannot read sample line: ${line}`);
    const cells: Record<string, ExpectedCell> = {};
    for (const part of right.split('|').map((p) => p.trim())) {
      const [key, value] = part.split(':') as [string, string];
      const code = ITEM_CODES[key]!;
      if (value === '-') {
        cells[code] = { need: 0, delivered: 0, promised: 0, missing: 0, deliveredPct: 0 };
        continue;
      }
      const v = /^(\d+)\/(\d+)\/(\d+)\/(\d+)\((\d+)%\)$/.exec(value);
      if (!v) throw new Error(`Cannot read cell ${part}`);
      cells[code] = { need: Number(v[1]), delivered: Number(v[2]), promised: Number(v[3]), missing: Number(v[4]), deliveredPct: Number(v[5]) };
    }
    rows.push({
      pcode: m[1]!,
      name: m[2]!,
      province: m[3]!,
      population: Number(m[4]),
      killed: Number(m[5]),
      injured: Number(m[6]),
      families: Number(m[7]),
      people: Number(m[8]),
      destroyed: Number(m[9]),
      damaged: Number(m[10]),
      cells,
    });
  }
  return { rows, totals, figures };
}

describe('demo emergency grid equals design/sample_data.txt', () => {
  let app: NestExpressApplication;
  const sample = parseSample();

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('reads 17 districts from the sample', () => {
    expect(sample.rows).toHaveLength(17);
  });

  it('matches every district row and cell of the grid', async () => {
    const res = await http(app).get(`/v1/emergencies/${KUNAR}/grid`);
    expect(res.status).toBe(200);
    const codes = (res.body.items as { code: string }[]).map((i) => i.code);
    expect(codes).toEqual(Object.values(ITEM_CODES));
    const rows = res.body.rows as {
      districtPcode: string;
      districtName: string;
      provinceName: string;
      families: number;
      homesDestroyed: number;
      homesDamaged: number;
      cells: (ExpectedCell & { itemCode: string })[];
    }[];
    expect(rows.map((r) => r.districtPcode).sort()).toEqual(sample.rows.map((r) => r.pcode).sort());
    for (const exp of sample.rows) {
      const row = rows.find((r) => r.districtPcode === exp.pcode)!;
      expect({ pcode: row.districtPcode, name: row.districtName, province: row.provinceName, families: row.families, destroyed: row.homesDestroyed, damaged: row.homesDamaged }).toEqual({
        pcode: exp.pcode,
        name: exp.name,
        province: exp.province,
        families: exp.families,
        destroyed: exp.destroyed,
        damaged: exp.damaged,
      });
      for (const c of row.cells) {
        // The sample rounds percentages to the nearest whole number; the contract
        // ("Conventions" and Cell) says floor(100 * delivered / need), so the API
        // keeps the floor and the counts must match the sample exactly.
        const { deliveredPct: samplePct, ...counts } = exp.cells[c.itemCode]!;
        const floorPct = c.need > 0 ? Math.floor((100 * c.delivered) / c.need) : 0;
        expect({ district: exp.pcode, item: c.itemCode, need: c.need, delivered: c.delivered, promised: c.promised, missing: c.missing, deliveredPct: c.deliveredPct }).toEqual({
          district: exp.pcode,
          item: c.itemCode,
          ...counts,
          deliveredPct: floorPct,
        });
        expect(Math.abs(samplePct - (100 * c.delivered) / (c.need || 1))).toBeLessThanOrEqual(c.need > 0 ? 0.5 : 100);
      }
    }
  });

  it('matches the totals per item', async () => {
    const res = await http(app).get(`/v1/emergencies/${KUNAR}/grid`);
    for (const [key, [need, delivered, promised, missing]] of Object.entries(sample.totals)) {
      const t = (res.body.totals as (ExpectedCell & { itemCode: string })[]).find((c) => c.itemCode === ITEM_CODES[key])!;
      expect({ item: key, need: t.need, delivered: t.delivered, promised: t.promised, missing: t.missing }).toEqual({ item: key, need, delivered, promised, missing });
    }
  });

  it('matches the emergency figures', async () => {
    const res = await http(app).get(`/v1/emergencies/${KUNAR}`);
    expect(res.status).toBe(200);
    expect(res.body.figures).toMatchObject({
      killed: sample.figures.killed,
      injured: sample.figures.injured,
      families: sample.figures.families,
      people: sample.figures.people,
      homesDestroyed: sample.figures.destroyed,
      homesDamaged: sample.figures.damaged,
    });
  });

  it('matches each district page: casualties, people and population', async () => {
    let population = 0;
    for (const exp of sample.rows) {
      const res = await http(app).get(`/v1/emergencies/${KUNAR}/districts/${exp.pcode}`);
      expect(res.status).toBe(200);
      const f = res.body.figures as Record<string, number>;
      expect({
        pcode: exp.pcode,
        killed: f.killed,
        injured: f.injured,
        families: f.families,
        people: f.people,
        homesDestroyed: f.homesDestroyed,
        homesDamaged: f.homesDamaged,
        population: res.body.district.population,
      }).toEqual({
        pcode: exp.pcode,
        killed: exp.killed,
        injured: exp.injured,
        families: exp.families,
        people: exp.people,
        homesDestroyed: exp.destroyed,
        homesDamaged: exp.damaged,
        population: exp.population,
      });
      population += res.body.district.population as number;
    }
    expect(population).toBe(sample.figures.pop_of_districts);
  });
});
