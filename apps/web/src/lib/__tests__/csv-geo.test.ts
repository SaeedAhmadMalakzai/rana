import { describe, expect, it } from 'vitest';
import { columnForField, parseCsv, toCsv } from '../csv';
import { distanceKm, parseGps } from '../geo';

describe('csv', () => {
  it('parses quotes, escaped quotes, CRLF, a BOM and skips blank lines', () => {
    const text = '﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n1,\n';
    expect(parseCsv(text)).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['1', ''],
    ]);
  });
  it('round-trips through toCsv', () => {
    const rows = [['place_name', 'note'], ['Mazar Dara', 'line 1\nline 2'], ['Wadir', 'a "quoted" word, here']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
  it('quotes every cell so a ; or tab can never split one (SEC-20)', () => {
    const csv = toCsv([['x;=1+1', 'x\t=1+1', '=SUM(A1)', '', 'plain']]);
    expect(csv).toBe('"x;=1+1","x\t=1+1","=SUM(A1)","","plain"\r\n');
    expect(parseCsv(csv)).toEqual([['x;=1+1', 'x\t=1+1', '=SUM(A1)', '', 'plain']]);
  });
  it('maps API error fields to template columns', () => {
    expect(columnForField('lines[0].quantity')).toBe('quantity');
    expect(columnForField('placeId')).toBe('place_name');
    expect(columnForField('deliveredOn')).toBe('delivered_on');
    expect(columnForField('districtPcode')).toBe('district_pcode');
  });
});

describe('geo', () => {
  it('measures great-circle distance', () => {
    // Asadabad to Jalalabad is about 80 km in a straight line
    const d = distanceKm({ lat: 34.8722, lon: 71.1503 }, { lat: 34.4342, lon: 70.4479 });
    expect(d).toBeGreaterThan(75);
    expect(d).toBeLessThan(85);
    expect(distanceKm({ lat: 34, lon: 70 }, { lat: 34, lon: 70 })).toBe(0);
  });
  it('parses typed GPS with accuracy', () => {
    expect(parseGps('34.7342, 70.7618 ±12 m')).toEqual({ lat: 34.7342, lon: 70.7618, accuracyM: 12 });
    expect(parseGps('34.7342,70.7618 · ±8')).toEqual({ lat: 34.7342, lon: 70.7618, accuracyM: 8 });
  });
  it('rejects text that is not a position', () => {
    expect(parseGps('Noorgal')).toBeNull();
    expect(parseGps('95.0, 70.0 ±5 m')).toBeNull();
    expect(parseGps('34.7, 70.7')).toBeNull();
  });
});
