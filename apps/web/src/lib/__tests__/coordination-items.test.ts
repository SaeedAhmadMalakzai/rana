import { describe, expect, it } from 'vitest';
import type { Item, QueueEntry } from '../api/types';
import { allowedLevels, entryChecks, hasWarning, queueFlag, suggestedLevel } from '../coordination';
import { changeLines, seasonRange, seasonText } from '../items';
import { BLANKET, TENT, item } from './fixtures';

const HEALTH = item('HEALTH-MOBILE', 'health', 'Mobile health team visit', 'Health', { needRule: 'service' });
const items = new Map<string, Item>([TENT, HEALTH].map((i) => [i.code, i]));

function entry(over: Partial<QueueEntry> = {}, checks: Partial<QueueEntry['checks']> = {}): QueueEntry {
  return {
    id: 'e1',
    reference: 'RL-25-004871',
    districtName: 'Noorgal',
    districtPcode: 'AF1514',
    place: { id: 'p', name: 'Mazar Dara', districtPcode: 'AF1514', lon: null, lat: null, source: 'field', confirmed: true },
    householdsReached: 120,
    lines: [{ itemCode: TENT.code, quantity: 120 }],
    hasSignedList: false,
    status: 'submitted',
    flagReason: null,
    checks: { gpsInsideDistrict: true, overNeed: false, duplicateOf: null, photoCount: 3, ...checks },
    ...over,
  } as unknown as QueueEntry;
}

describe('verification checks (W15)', () => {
  it('passes a clean entry', () => {
    const c = entryChecks(entry(), items);
    expect(c.map((x) => x.key)).toEqual(['place', 'photos', 'gap', 'duplicate', 'list']);
    expect(c.filter((x) => x.tone === 'warn')).toHaveLength(0);
    expect(queueFlag(entry(), items)).toEqual({ text: 'All checks passed', tone: 'ok' });
  });
  it('warns on GPS outside the district, over-need and duplicates', () => {
    const e = entry({}, { gpsInsideDistrict: false, overNeed: true, duplicateOf: 'other' });
    expect(hasWarning(e, items)).toBe(true);
    expect(queueFlag(e, items).text).toBe('GPS outside the district');
  });
  it('does not check the gap for services', () => {
    const e = entry({ lines: [{ itemCode: HEALTH.code, quantity: 1 }] });
    expect(entryChecks(e, items).find((x) => x.key === 'gap')!.name).toBe('Service, no gap check');
    expect(queueFlag(e, items)).toEqual({ text: 'Service, no gap check', tone: 'none' });
  });
  it('shows the dispute reason for flagged entries', () => {
    expect(queueFlag(entry({ status: 'flagged', flagReason: 'Wrong place' }), items).text).toBe('Disputed: Wrong place');
  });
  it('allows levels only as far as the evidence goes', () => {
    expect(allowedLevels(entry({}, { gpsInsideDistrict: null }))).toEqual({ 1: true, 2: false, 3: false, 4: true });
    expect(allowedLevels(entry({ hasSignedList: true }))).toEqual({ 1: true, 2: true, 3: true, 4: true });
    expect(suggestedLevel(entry({ hasSignedList: true }))).toBe(3);
    expect(suggestedLevel(entry())).toBe(2);
    expect(suggestedLevel(entry({}, { gpsInsideDistrict: false }))).toBe(1);
  });
});

describe('item catalogue (W16)', () => {
  it('words seasons', () => {
    expect(seasonRange({ from: '11-01', to: '03-31' })).toBe('Nov–Mar');
    expect(seasonText(TENT)).toBe('All year');
    expect(seasonText({ needFactor: 2, season: [{ from: '11-01', to: '03-31', needFactor: 4 }] } as unknown as Item)).toBe('Higher Nov–Mar');
    expect(seasonText({ needFactor: 0, season: [{ from: '11-01', to: '03-31', needFactor: 1 }] } as unknown as Item)).toBe('Nov–Mar only');
  });
  it('summarises proposed changes, with before values when known', () => {
    expect(changeLines({ needFactor: 6, reason: 'Sphere winter' }, BLANKET)).toEqual(['Quantity: 1 → 6']);
    expect(changeLines({ unitCostUsdCents: 1250, inGrid: false })).toEqual(['Unit cost: $12.5', 'In the grid: no']);
    expect(changeLines({ needRule: 'per_family' })).toEqual(['Counted per: Affected family']);
  });
});
