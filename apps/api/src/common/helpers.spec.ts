import { ApiError } from './problem';
import { decodeCursor, encodeCursor } from './pagination';
import { isDatabaseDown } from './problem.filter';
import { textPdf } from './pdf';
import { addDays, daysBetween, isRealDate, kabulToday } from './time';

describe('keyset cursors', () => {
  it('round-trips the sort keys', () => {
    const c = encodeCursor(['2025-09-02T08:14:00.000Z', 'f3b1']);
    expect(decodeCursor(c, 2)).toEqual(['2025-09-02T08:14:00.000Z', 'f3b1']);
    expect(decodeCursor(undefined, 2)).toBeNull();
  });

  it('answers a validation problem for a tampered cursor', () => {
    expect(() => decodeCursor('not-base64-json', 2)).toThrow(ApiError);
    expect(() => decodeCursor(encodeCursor(['only-one']), 2)).toThrow(ApiError);
    expect(() => decodeCursor(Buffer.from(JSON.stringify([{ $gt: '' }, 1])).toString('base64url'), 2)).toThrow(ApiError);
  });
});

describe('Kabul dates', () => {
  it('uses Afghanistan time (UTC+4:30) for today', () => {
    expect(kabulToday(new Date('2026-11-18T19:31:00Z'))).toBe('2026-11-19');
    expect(kabulToday(new Date('2026-11-18T19:29:00Z'))).toBe('2026-11-18');
  });

  it('counts days and rejects impossible dates', () => {
    expect(daysBetween('2025-08-31', '2025-09-02')).toBe(2);
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01');
    expect(isRealDate('2025-02-30')).toBe(false);
    expect(isRealDate('2024-02-29')).toBe(true);
    expect(isRealDate('2025-9-1')).toBe(false);
  });
});

describe('receipt PDF', () => {
  it('writes a PDF with escaped text and Latin-1 only', () => {
    const pdf = textPdf([{ text: 'Receipt RL-25-004812 (Noorgal) – 450 baskets', bold: true }, { text: 'نورگل' }]).toString('latin1');
    expect(pdf.startsWith('%PDF-1.')).toBe(true);
    expect(pdf).toContain('\\(Noorgal\\)');
    expect(pdf).toContain('- 450 baskets');
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
  });
});

describe('isDatabaseDown', () => {
  it('recognises refused, dropped and shut-down database connections', () => {
    expect(isDatabaseDown(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5460'), { code: 'ECONNREFUSED' }))).toBe(true);
    expect(isDatabaseDown(new AggregateError([Object.assign(new Error('x'), { code: 'ECONNREFUSED' })]))).toBe(true);
    expect(isDatabaseDown(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isDatabaseDown(Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' }))).toBe(true);
    expect(isDatabaseDown(Object.assign(new Error('connection failure'), { code: '08006' }))).toBe(true);
  });

  it('does not hide real bugs or constraint errors', () => {
    expect(isDatabaseDown(new TypeError('x is undefined'))).toBe(false);
    expect(isDatabaseDown(Object.assign(new Error('duplicate key'), { code: '23505' }))).toBe(false);
    expect(isDatabaseDown(null)).toBe(false);
  });
});
