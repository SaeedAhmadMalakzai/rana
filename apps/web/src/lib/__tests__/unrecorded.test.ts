// Accuracy pass (22 Nov 2026): with no deliveries or promises recorded, the site shows the estimated
// need only and never states a shortfall; closed emergencies read in the past tense; the epicentre is
// named by the district that contains it.
import { describe, expect, it } from 'vitest';
import { FLOW_MATCH_RULE, flowMatchNote } from '../charts';
import { mapCacheControl, mapReuseMs } from '../country-map';
import { closedOn, districtLead, epicentreText, eventSummary, gridCellClass, gridCellText, mapModes, recentClosed, recentMap, responseEnd } from '../emergency';
import { datasetUpdated, readableDates } from '../format';
import { NEED_LEGEND, emergencyLead, isUnrecorded, needFill, needStep, unrecordedLead } from '../gap';
import { featureAt, pointInGeometry, type GeoCollection } from '../geo';
import { CHART_MID, FLOOD, GRAPHITE, MAP_NONE, NEED_RAMP } from '../palette';
import { gapLine } from '../search';
import { BLANKET, CASH, FOOD, TENT, cell, row } from './fixtures';

const ITEMS = [TENT, CASH, FOOD, BLANKET];
const lookup = new Map(ITEMS.map((i) => [i.code, i]));

describe('isUnrecorded', () => {
  it('is true only when no cell has a delivery or a promise', () => {
    expect(isUnrecorded([cell('T', 100, 0, 0), cell('F', 50, 0, 0)])).toBe(true);
    expect(isUnrecorded([cell('T', 100, 0, 0), cell('F', 50, 0, 3)])).toBe(false);
    expect(isUnrecorded([cell('T', 100, 1, 0)])).toBe(false);
    expect(isUnrecorded([])).toBe(true);
  });
});

describe('need scale (grey, never the missing orange)', () => {
  it('steps a need against the largest one shown beside it', () => {
    expect(needStep(0, 100)).toBeNull();
    expect(needStep(5, 0)).toBeNull();
    expect(needStep(10, 100)).toBe(1);
    expect(needStep(25, 100)).toBe(2);
    expect(needStep(50, 100)).toBe(3);
    expect(needStep(75, 100)).toBe(4);
    expect(needStep(100, 100)).toBe(5);
  });
  it('fills from the need ramp and greys out no need', () => {
    expect(needFill(5)).toBe(NEED_RAMP[4]);
    expect(needFill(1)).toBe(NEED_RAMP[0]);
    expect(needFill(null)).toBe(MAP_NONE);
    expect(NEED_LEGEND.map(([c]) => c)).toEqual([...NEED_RAMP].reverse());
  });
});

describe('emergency lead', () => {
  const rows = [
    { item: TENT, cell: cell(TENT.code, 100, 10, 0) },
    { item: FOOD, cell: cell(FOOD.code, 100, 90, 0) },
  ];
  it('keeps the gap wording of an open emergency with entries', () => {
    const lead = emergencyLead({ day: 12, items: rows, furthestBehind: ['Noorgal'] });
    expect(lead.prefix).toBe('Twelve days in, ');
    expect(lead.strong).toBe('90 families whose homes were destroyed have neither a tent nor a promise of one');
    expect(lead.rest).toBe('Tent is the largest gap. Food is mostly covered. Noorgal is furthest behind.');
  });
  it('writes a closed emergency in the past tense, as of closing, never "days in"', () => {
    const lead = emergencyLead({ day: 448, items: rows, furthestBehind: ['Noorgal', 'Chawkay'], closed: true });
    expect(lead.prefix).toBe('when it closed, ');
    expect(lead.strong).toBe('90 families whose homes were destroyed had neither a tent nor a promise of one');
    expect(lead.rest).toBe('Tent was the largest gap. Food was mostly covered. Noorgal and Chawkay were furthest behind.');
  });
  it('gives only the estimated need when nothing is recorded', () => {
    const items = [
      { item: TENT, cell: cell(TENT.code, 6340, 0, 0) },
      { item: BLANKET, cell: cell(BLANKET.code, 34292, 0, 0) },
      { item: FOOD, cell: cell(FOOD.code, 8573, 0, 0) },
      { item: CASH, cell: cell(CASH.code, 8573, 0, 0) },
    ];
    const closed = unrecordedLead({ items, closed: true });
    expect(closed.strong).toBe('An estimated 6,340 families whose homes were destroyed needed a tent');
    expect(closed.rest).toBe('Other estimated needs: 34,292 blankets, 8,573 food baskets (1 month) and cash to 8,573 families.');
    expect(unrecordedLead({ items, closed: false }).strong).toBe('An estimated 6,340 families whose homes were destroyed need a tent');
    const words = `${closed.strong} ${closed.rest}`.toLowerCase();
    for (const banned of ['missing', 'still', 'gap', 'covered', 'behind', 'days in']) expect(words).not.toContain(banned);
  });
  it('words an unrecorded emergency without a tent need', () => {
    expect(unrecordedLead({ items: [{ item: FOOD, cell: cell(FOOD.code, 20, 0, 0) }], closed: true })).toEqual({
      strong: null,
      rest: 'Estimated needs: 20 food baskets (1 month).',
    });
    expect(unrecordedLead({ items: [], closed: true })).toEqual({ strong: null, rest: '' });
  });
});

describe('grid cells when nothing is recorded', () => {
  it('shows the need and "needed", never a share delivered', () => {
    expect(gridCellText(cell('T', 4551, 0, 0), true)).toEqual({ top: '4,551', sub: 'needed' });
    expect(gridCellText(undefined, true)).toEqual({ top: '—', sub: 'no need' });
    expect(gridCellText(cell('T', 0, 0, 0), true)).toEqual({ top: '—', sub: 'no need' });
  });
  it('uses the need classes then, and the gap classes otherwise', () => {
    expect(gridCellClass(cell('T', 4551, 0, 0), true, 4551)).toBe('n-5');
    expect(gridCellClass(cell('T', 400, 0, 0), true, 4551)).toBe('n-1');
    expect(gridCellClass(cell('T', 0, 0, 0), true, 4551)).toBe('s-none');
    expect(gridCellClass(cell('T', 100, 0, 0), false, 100)).toBe('s-m75');
  });
});

describe('map modes when nothing is recorded', () => {
  const rows = [
    row('AF1514', 'Noorgal', 4551, [cell(TENT.code, 4551, 0, 0), cell(CASH.code, 4551, 0, 0)]),
    row('AF1505', 'Chawkay', 1000, [cell(TENT.code, 900, 0, 0), cell(CASH.code, 1000, 0, 0)]),
  ];
  it('shades all items by families affected and an item by its need, in the grey ramp', () => {
    const modes = mapModes(rows, ITEMS, true);
    expect(modes.map((m) => m.id)).toEqual(['all', TENT.code, FOOD.code, CASH.code]);
    expect(modes[0]!.fills.AF1514).toBe(NEED_RAMP[4]);
    expect(modes[0]!.fills.AF1505).toBe(NEED_RAMP[1]);
    expect(modes[0]!.notes!.AF1514).toBe('4,551 families affected');
    expect(modes[1]!.notes!.AF1505).toBe('900 family tents needed');
    expect(modes[3]!.notes!.AF1514).toBe('cash to 4,551 families needed');
    expect(modes[2]!.fills.AF1514).toBeUndefined();
    const text = modes.flatMap((m) => Object.values(m.notes ?? {})).join(' ');
    expect(text).not.toMatch(/missing/i);
  });
  it('keeps the share-missing colours when entries exist', () => {
    expect(mapModes(rows, ITEMS)[0]!.notes).toBeUndefined();
  });
});

describe('closing day', () => {
  it('is the start plus the API day count for a closed emergency', () => {
    expect(closedOn({ status: 'closed' as const, startedOn: '2025-08-31', day: 181 })).toBe('2026-02-28');
    expect(closedOn({ status: 'closed' as const, startedOn: '2023-10-07', day: 206 })).toBe('2024-04-30');
    expect(closedOn({ status: 'active' as const, startedOn: '2025-08-31', day: 12 })).toBeNull();
  });
});

// Two districts: A is the square 0..1 × 0..1; B is a thin strip east of it whose centre is nearer the
// point (0.9, 0.5) than A's, although the point lies inside A. A has a hole around (0.2, 0.2).
const GEO: GeoCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { pcode: 'A1', name: 'Alpha' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]],
          [[0.1, 0.1], [0.3, 0.1], [0.3, 0.3], [0.1, 0.3], [0.1, 0.1]],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { pcode: 'B1', name: 'Beta' },
      geometry: { type: 'MultiPolygon', coordinates: [[[[1, 0], [1.2, 0], [1.2, 1], [1, 1], [1, 0]]]] },
    },
  ],
};
const ROWS = [
  { districtPcode: 'A1', districtName: 'Alpha', provinceName: 'Kunar' },
  { districtPcode: 'B1', districtName: 'Beta', provinceName: 'Kunar' },
];

describe('epicentre district (point in polygon)', () => {
  it('finds the outline that contains the point, outside holes, in polygons and multipolygons', () => {
    expect(pointInGeometry(0.9, 0.5, GEO.features[0]!.geometry)).toBe(true);
    expect(pointInGeometry(0.2, 0.2, GEO.features[0]!.geometry)).toBe(false);
    expect(pointInGeometry(1.1, 0.5, GEO.features[1]!.geometry)).toBe(true);
    expect(pointInGeometry(0.5, 0.5, null)).toBe(false);
    expect(featureAt(GEO, 1.1, 0.5)?.properties?.pcode).toBe('B1');
    expect(featureAt(GEO, 5, 5)).toBeNull();
  });
  it('names the containing district, not the nearest centre', () => {
    expect(epicentreText({ lon: 0.9, lat: 0.5 }, GEO, ROWS)).toBe('in Alpha, Kunar');
  });
  it('falls back to the nearest centre ("near") when no outline contains the point', () => {
    expect(epicentreText({ lon: 1.5, lat: 0.5 }, GEO, ROWS)).toBe('near Beta, Kunar');
    expect(epicentreText({ lon: 0.2, lat: 0.2 }, GEO, ROWS)).toBe('near Alpha, Kunar');
    expect(epicentreText(null, GEO, ROWS)).toBeNull();
    expect(epicentreText({ lon: 1, lat: 1 }, null, ROWS)).toBeNull();
  });
});

describe('open data dates', () => {
  it('says "no entries yet" for an empty or undated dataset, never 1 January 1970', () => {
    expect(datasetUpdated('1970-01-01T00:00:00.000Z', 0)).toBe('no entries yet');
    expect(datasetUpdated('1970-01-01T00:00:00.000Z', 5)).toBe('no entries yet');
    expect(datasetUpdated(null, 3)).toBe('no entries yet');
    expect(datasetUpdated('not a date', 3)).toBe('no entries yet');
    expect(datasetUpdated('2026-11-22T13:04:03.132Z', 0)).toBe('no entries yet');
    expect(datasetUpdated('2026-11-22T13:04:03.132Z', 541)).toBe('last 22 Nov 2026');
  });
  it('writes ISO dates in a source line as the site writes dates', () => {
    expect(readableDates('OCHA incident records, 2025-08-31 to 2025-09-01')).toBe('OCHA incident records, 31 Aug 2025 to 1 Sep 2025');
    expect(readableDates('OCHA incident data, 1 Sep 2025')).toBe('OCHA incident data, 1 Sep 2025');
  });
});

describe('search lines when nothing is recorded', () => {
  it('names the need, not a shortfall', () => {
    expect(gapLine({ itemCode: TENT.code, missing: 4551 }, lookup, true)).toBe('4,551 family tents needed');
    expect(gapLine({ itemCode: CASH.code, missing: 90 }, lookup, true)).toBe('cash to 90 families needed');
    expect(gapLine({ itemCode: TENT.code, missing: 4551 }, lookup)).toBe('4,551 family tents missing');
    expect(gapLine(null, lookup, true)).toBeNull();
  });
});

describe('recent emergencies on the home map', () => {
  const list = [
    { slug: 'k', title: 'Kunar–Nangarhar earthquake', hazard: 'earthquake' as const, status: 'closed' as const, startedOn: '2025-08-31', provinces: ['Kunar', 'Laghman', 'Nangarhar'] },
    { slug: 'f', title: 'Late-March floods', hazard: 'flood' as const, status: 'closed' as const, startedOn: '2026-03-26', provinces: ['Kunar', 'Kabul', 'Balkh', 'Herat', 'Ghazni'] },
    { slug: 'n', title: 'Balkh and Samangan earthquake', hazard: 'earthquake' as const, status: 'closed' as const, startedOn: '2025-11-03', provinces: ['Balkh', 'Samangan'] },
    { slug: 'h', title: 'Herat earthquakes', hazard: 'earthquake' as const, status: 'closed' as const, startedOn: '2023-10-07', provinces: ['Herat'] },
    { slug: 'a', title: 'Open one', hazard: 'flood' as const, status: 'active' as const, startedOn: '2026-11-01', provinces: ['Kabul'] },
  ];
  const codes = new Map([
    ['Kunar', 'AF15'],
    ['Laghman', 'AF07'],
    ['Nangarhar', 'AF06'],
    ['Kabul', 'AF01'],
    ['Balkh', 'AF18'],
    ['Herat', 'AF30'],
    ['Ghazni', 'AF11'],
    ['Samangan', 'AF20'],
  ]);
  it('lists the three most recent closed emergencies, newest first', () => {
    expect(recentClosed(list).map((e) => e.slug)).toEqual(['f', 'n', 'k']);
  });
  it('shades them in hazard and grey tones, the smaller emergency on top, with a legend naming each', () => {
    const map = recentMap(recentClosed(list), codes);
    expect(map.legend).toEqual([
      { colour: FLOOD, label: 'Late-March floods' },
      { colour: GRAPHITE, label: 'Balkh and Samangan earthquake' },
      { colour: CHART_MID, label: 'Kunar–Nangarhar earthquake' },
    ]);
    expect(map.fills.AF15).toBe(CHART_MID);
    expect(map.fills.AF18).toBe(GRAPHITE);
    expect(map.fills.AF01).toBe(FLOOD);
    expect(map.fills.AF30).toBe(FLOOD);
    expect(map.alt).toContain('the Late-March floods in 5 provinces');
    expect(map.alt).toContain('Where they overlap, the one with fewer provinces is shown.');
  });
});

describe('districtLead', () => {
  const coverage = () => 'barely covered';
  it('gives the families hit, the estimated need and the honest sentence when nothing is recorded', () => {
    const l = districtLead({ families: 1200, tent: cell('T', 300, 0, 0), closed: true, unrecorded: true, coverage });
    expect(l.strong).toBeNull();
    const text = `${l.before}${l.after}`;
    expect(text).toBe(
      '1,200 families here were hit. An estimated 300 families whose homes were destroyed needed a tent. Rana has no deliveries or promises recorded for this emergency, so it cannot say how much of the need was met.',
    );
    expect(text).not.toMatch(/missing|still|gap/i);
  });
  it('reads in the present while an emergency without records is open', () => {
    const l = districtLead({ families: 40, tent: cell('T', 12, 0, 0), closed: false, unrecorded: true, coverage });
    expect(`${l.before}${l.after}`).toBe(
      '40 families here were hit. An estimated 12 families whose homes were destroyed need a tent. Rana has no deliveries or promises recorded for this emergency, so it cannot say how much of the need is met.',
    );
  });
  it('keeps the gap wording for a recorded emergency that is open', () => {
    const l = districtLead({
      families: 500,
      tent: cell('T', 300, 100, 50),
      cash: cell('C', 90, 0, 0),
      food: cell('F', 10, 5, 0),
      closed: false,
      unrecorded: false,
      coverage,
    });
    expect(l.strong).toBe('150 families still have no tent and no promise of one');
    expect(l.after).toBe(', and 90 have had no cash support. Food is barely covered.');
  });
  it('reads in the past tense, as of closing, for a recorded emergency that is closed', () => {
    const l = districtLead({
      families: 500,
      tent: cell('T', 300, 100, 50),
      cash: cell('C', 90, 0, 0),
      food: cell('F', 10, 5, 0),
      closed: true,
      unrecorded: false,
      coverage,
    });
    expect(l.strong).toBe('When it closed, 150 families had no tent and no promise of one');
    expect(l.after).toBe(', and 90 had had no cash support. Food was barely covered.');
    expect(`${l.before}${l.strong}${l.after}`).not.toMatch(/still|days in/i);
  });
});

describe('flowMatchNote', () => {
  it('uses the fixed sentence when the API sends no matching rule', () => {
    expect(flowMatchNote([])).toBe(FLOW_MATCH_RULE);
    expect(flowMatchNote([{ matchedBy: null }, { matchedBy: '  ' }, {}])).toBe(FLOW_MATCH_RULE);
    expect(FLOW_MATCH_RULE).toMatch(/keywords in the flow description/);
    expect(FLOW_MATCH_RULE).toMatch(/not an official FTS attribution/);
  });
  it('writes the stored rule with the dates the way the site writes them', () => {
    expect(flowMatchNote([{ matchedBy: 'FTS description matches kunar/earthquake; dated 2025-08-31 to 2026-02-28' }])).toBe(
      'How Rana matched these flows: FTS description matches kunar/earthquake; dated 31 Aug 2025 to 28 Feb 2026. It is not an official FTS attribution.',
    );
  });
});

describe('whole-country map caching', () => {
  it('keeps the country set (live gap) for a minute, the yearly sets longer', () => {
    expect(mapCacheControl('country')).toBe('public, max-age=60, stale-while-revalidate=60');
    expect(mapCacheControl('risk')).toBe('public, max-age=300, stale-while-revalidate=3600');
    expect(mapCacheControl('displacement')).toBe('public, max-age=300, stale-while-revalidate=3600');
    expect(mapReuseMs('country')).toBe(60_000);
    expect(mapReuseMs('risk')).toBe(300_000);
  });
});

describe('dates and summary of a past disaster taken from public records', () => {
  const closed = { status: 'closed' as const, startedOn: '2025-08-31', day: 181 };
  const cell = (delivered: number, promised: number) => ({ itemCode: 'SHL-TENT-FAM', need: 100, delivered, promised, missing: 100 - delivered - promised }) as never;

  it('prints no closing date when nothing is recorded: that date is an import convention', () => {
    expect(responseEnd({ ...closed, totals: [cell(0, 0)] })).toBeNull();
    expect(responseEnd({ ...closed, totals: [] })).toBeNull();
  });

  it('prints the closing date of a response that ran in the ledger', () => {
    expect(responseEnd({ ...closed, totals: [cell(40, 10)] })).toBe('2026-02-28');
  });

  it('drops the import note from a description and keeps the rest', () => {
    expect(eventSummary('A magnitude 6.0 earthquake struck. Reported tolls differ. Imported from public records: ReliefLedger has no delivery or promise records for this emergency.')).toBe(
      'A magnitude 6.0 earthquake struck. Reported tolls differ.',
    );
    expect(eventSummary('Declared by the shelter cluster.')).toBe('Declared by the shelter cluster.');
    expect(eventSummary(null)).toBe('');
  });
});
