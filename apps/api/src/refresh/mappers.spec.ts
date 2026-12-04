import { assertSourceUrl, parseJson, SourceFetchError } from './fetch';
import { ftsRow } from './fts';
import { gdacsRows } from './gdacs';
import { hdxPackage, incidentFileProblem, incidentFilesToLoad } from './hdx';
import { checkEveryMinutes, REFRESH_JOBS, SOURCES } from './sources';
import { upsertChanged } from './types';
import { usgsRows } from './usgs';

describe('assertSourceUrl', () => {
  it('accepts https addresses on the publishers hosts', () => {
    expect(assertSourceUrl('https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson').hostname).toBe('earthquake.usgs.gov');
    expect(assertSourceUrl('https://data.humdata.org/dataset/x/resource/y/download/z.csv').hostname).toBe('data.humdata.org');
  });

  it('refuses other hosts, plain http, credentials and text that is not a URL', () => {
    for (const bad of ['https://example.org/x', 'http://api.hpc.tools/v1/public/fts/flow', 'https://user:pw@www.gdacs.org/', 'https://data.humdata.org.evil.example/x', 'file:///etc/passwd', 'not a url']) {
      expect(() => assertSourceUrl(bad)).toThrow(SourceFetchError);
    }
  });

  it('reports a reply that is not JSON as a failed check', () => {
    expect(() => parseJson(Buffer.from('<html>busy</html>'), 'USGS')).toThrow(SourceFetchError);
  });
});

describe('usgsRows', () => {
  const feature = {
    id: 'us6000ue7s',
    properties: { time: 1795906900538, mag: 4.24, magType: 'mb', place: '53 km E of Khorugh, Tajikistan', alert: null, felt: 3, mmi: 2.1, url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us6000ue7s' },
    geometry: { type: 'Point', coordinates: [72.1539, 37.4692, 199.577] },
  };

  it('maps a feature to an earthquakes row with the magnitude to one decimal', () => {
    expect(usgsRows({ features: [feature] })).toEqual([
      ['us6000ue7s', new Date(1795906900538).toISOString(), 4.2, 'mb', '53 km E of Khorugh, Tajikistan', 37.4692, 72.1539, 199.577, null, 3, 2.1, 'https://earthquake.usgs.gov/earthquakes/eventpage/us6000ue7s'],
    ]);
  });

  it('skips features without an id, time, magnitude or position, and keeps one row per id', () => {
    const broken = [
      { ...feature, id: undefined },
      { ...feature, id: 'a', properties: { ...feature.properties, mag: null } },
      { ...feature, id: 'b', properties: { ...feature.properties, time: 'yesterday' } },
      { ...feature, id: 'c', geometry: { type: 'Point', coordinates: [720, 37] } },
      'text',
      null,
    ];
    expect(usgsRows({ features: [...broken, feature, feature] })).toHaveLength(1);
    expect(usgsRows({})).toEqual([]);
    expect(usgsRows('nonsense')).toEqual([]);
  });

  it('drops a link that does not point at USGS', () => {
    const row = usgsRows({ features: [{ ...feature, properties: { ...feature.properties, url: 'https://evil.example/x' } }] })[0]!;
    expect(row[11]).toBeNull();
  });
});

describe('gdacsRows', () => {
  const feature = {
    geometry: { type: 'Point', coordinates: [63.9466, 32.1032] },
    properties: {
      eventtype: 'FL', eventid: 1103815, name: 'Flood in Afghanistan', glide: 'FL-2026-000047-AFG', alertlevel: 'Orange', fromdate: '2026-03-25T01:00:00', todate: '2026-04-14T01:00:00',
      severitydata: { severitytext: 'Magnitude 0' }, url: { report: 'https://www.gdacs.org/report.aspx?eventid=1103815&episodeid=1&eventtype=FL' },
    },
  };

  it('maps a feature to a gdacs_events row with UTC instants', () => {
    expect(gdacsRows([feature])).toEqual([
      ['FL-1103815', 'FL', 'Flood in Afghanistan', 'FL-2026-000047-AFG', 'Orange', '2026-03-25T01:00:00.000Z', '2026-04-14T01:00:00.000Z', 63.9466, 32.1032, 'Magnitude 0',
        'https://www.gdacs.org/report.aspx?eventid=1103815&episodeid=1&eventtype=FL'],
    ]);
  });

  it('skips features without a point, a type, an id or a start time', () => {
    const p = feature.properties;
    expect(gdacsRows([{ ...feature, geometry: { type: 'Polygon', coordinates: [] } }, { ...feature, properties: { ...p, eventtype: '' } }, { ...feature, properties: { ...p, fromdate: 'soon' } }, 7])).toEqual([]);
  });
});

describe('ftsRow', () => {
  const flow = {
    id: 345678, versionId: 2, date: '2026-11-20T00:00:00Z', status: 'paid', flowType: 'Standard', boundary: 'incoming', amountUSD: 1500000.4, originalAmount: 1400000, originalCurrency: 'EUR',
    description: 'Winterisation support\nfor Herat',
    sourceObjects: [{ type: 'Organization', name: 'Germany, Government of', organizationTypes: ['Government'] }, { type: 'Location', name: 'Germany' }],
    destinationObjects: [
      { type: 'Organization', name: 'World Food Programme', organizationTypes: ['UN agency'] },
      { type: 'GlobalCluster', name: 'Food Security' },
      { type: 'GlobalCluster', name: 'Nutrition' },
      { type: 'Plan', name: 'Afghanistan Humanitarian Response Plan 2026' },
    ],
  };

  it('maps a flow to a funding_flows row with whole dollars', () => {
    expect(ftsRow(flow, 2026)).toEqual([
      '345678', 2, '2026-11-20', 'paid', 'Standard', 'incoming', 1500000, 1400000, 'EUR', 'Germany, Government of', 'Government', 'World Food Programme', 'UN agency',
      ['Food Security', 'Nutrition'], 'Afghanistan Humanitarian Response Plan 2026', null, 'Winterisation support for Herat', 'fts_flows_afg_2026.json',
    ]);
  });

  it('keeps a negative correction as a negative amount and names missing parties Unknown', () => {
    const row = ftsRow({ id: 'c1', amountUSD: -250.2 }, 2025)!;
    expect(row[6]).toBe(-250);
    expect([row[3], row[9], row[11], row[2]]).toEqual(['unknown', 'Unknown', 'Unknown', null]);
  });

  it('gives null for a flow without an id', () => {
    expect(ftsRow({ amountUSD: 5 }, 2026)).toBeNull();
    expect(ftsRow('text', 2026)).toBeNull();
  });
});

describe('HDX incident files', () => {
  const res = (file: string, modified: string, format = 'CSV') => ({ name: file, format, last_modified: modified, url: `https://data.humdata.org/dataset/d/resource/r/download/${file}` });
  const may = 'afghanistan-natural-disaster-incidents-from-january-to-may-2026.csv';
  const august = 'afghanistan-natural-disaster-incidents-from-january-to-august-2026.csv';
  const y2025 = 'afghanistan-natural-disaster-incidents-from-january-to-december-2025.csv';
  const pkg = hdxPackage({
    success: true,
    result: {
      last_modified: '2026-09-07T05:21:45.331965',
      resources: [res(august.replace('august', 'August'), '2026-09-07T05:21:45.331965'), res(august.replace('.csv', '.xlsx'), '2026-09-07T05:21:43', 'XLSX'), res(may, '2026-05-17T06:55:26'), res(y2025, '2026-01-25T05:21:52'), { url: 'not a url' }],
    },
  });

  it('reads the dataset date as UTC and lower-cases file names', () => {
    expect(pkg.modified).toBe('2026-09-07T05:21:45.331Z');
    expect(pkg.resources.map((r) => r.file)).toContain(august);
  });

  it('refuses a reply that is not a successful listing', () => {
    expect(() => hdxPackage({ success: false })).toThrow(SourceFetchError);
  });

  it('loads the newest CSV per year that is not stored yet', () => {
    expect(incidentFilesToLoad(pkg.resources, [may, y2025], { [y2025]: '2026-01-25T05:21:52.000Z' }).map((r) => r.file)).toEqual([august]);
  });

  it('loads a stored file again when the publisher re-published it, and nothing when all is as last seen', () => {
    const seen = { [august]: '2026-09-07T05:21:45.331Z', [y2025]: '2026-01-25T05:21:52.000Z' };
    expect(incidentFilesToLoad(pkg.resources, [august, y2025], seen)).toEqual([]);
    expect(incidentFilesToLoad(pkg.resources, [august, y2025], { ...seen, [y2025]: '2025-12-01T00:00:00.000Z' }).map((r) => r.file)).toEqual([y2025]);
  });

  it('never loads a file that a longer stored one already replaces', () => {
    const older = { resources: pkg.resources.filter((r) => r.file !== august) };
    expect(incidentFilesToLoad(older.resources, [august, y2025], { [y2025]: '2026-01-25T05:21:52.000Z' })).toEqual([]);
  });
});

describe('incidentFileProblem', () => {
  const NOV = 'afghanistan-natural-disaster-incidents-from-january-to-november-2026.csv';
  const dates = (n: number, year = 2026): string[] => Array.from({ length: n }, (_, i) => `${year}-0${(i % 9) + 1}-10`);

  it('lets a file through that has at least half the rows held for its year, whatever name those came under', () => {
    expect(incidentFileProblem(NOV, dates(520), 496)).toBeNull();
    expect(incidentFileProblem(NOV, dates(248), 496)).toBeNull();
    expect(incidentFileProblem(NOV, dates(12), 0)).toBeNull();
  });

  it('refuses a cut-short file for a year we already hold', () => {
    expect(incidentFileProblem(NOV, dates(20), 496)).toContain('20 rows where we hold 496 for 2026; not loaded');
  });

  it('refuses a file whose rows are mostly dated in other years, and one with no dated rows', () => {
    expect(incidentFileProblem(NOV, [...dates(10), ...dates(40, 2019)], 0)).toContain('40 of 50 rows dated outside 2026; not loaded');
    expect(incidentFileProblem(NOV, [], 0)).toContain('no readable incident rows');
  });
});

describe('source registry', () => {
  it('gives every source a unique id and every automatic source a job', () => {
    expect(new Set(SOURCES.map((s) => s.id)).size).toBe(SOURCES.length);
    for (const s of SOURCES.filter((x) => x.mode === 'automatic')) expect(REFRESH_JOBS.some((j) => j.id === s.id)).toBe(true);
  });

  it('states the check interval the jobs really use', () => {
    const of = (id: string) => checkEveryMinutes(SOURCES.find((s) => s.id === id)!);
    expect(of('usgs-earthquakes')).toBe(60);
    expect(of('ocha-incidents')).toBe(1440);
    expect(of('hdx:cod-ab-afg')).toBe(1440);
    expect(of('unosat-products')).toBeNull();
  });

  it('names a download date for every watched or fixed source', () => {
    for (const s of SOURCES.filter((x) => x.mode !== 'automatic')) expect(s.loadedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('upsertChanged', () => {
  it('rewrites a row only when a value differs', () => {
    expect(upsertChanged('t', ['id', 'a', 'b'], 'id')).toBe('ON CONFLICT (id) DO UPDATE SET a = EXCLUDED.a, b = EXCLUDED.b WHERE (t.a, t.b) IS DISTINCT FROM (EXCLUDED.a, EXCLUDED.b)');
  });
});
