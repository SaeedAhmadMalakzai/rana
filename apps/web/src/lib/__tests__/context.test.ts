import { describe, expect, it } from 'vitest';
import { damageTotal, isSevere, ledgerIsEmpty, needShare, needsBasisNote, presenceByProvince, quarterLabel, severityLabel } from '../context';

describe('context labels', () => {
  it('names quarters by their months', () => {
    expect(quarterLabel('2026Q2')).toBe('Apr–Jun 2026');
    expect(quarterLabel('2024Q1')).toBe('Jan–Mar 2024');
    expect(quarterLabel('2024-Q1')).toBe('2024-Q1');
    expect(quarterLabel(null)).toBe('');
  });

  it('names severity phases and marks 4 and 5', () => {
    expect(severityLabel(4)).toBe('Phase 4, extreme');
    expect(severityLabel(1)).toBe('Phase 1, none or minimal');
    expect(severityLabel(null)).toBe('—');
    expect(severityLabel(6)).toBe('—');
    expect(isSevere(4)).toBe(true);
    expect(isSevere(3)).toBe(false);
  });

  it('says how a pre-2026 figure was moved', () => {
    expect(needsBasisNote({ basis: 'same', sourcePcodes: ['AF1215'] })).toBeNull();
    expect(needsBasisNote({ basis: 'split', sourcePcodes: ['AF2109'] })).toBe('Figure for pre-2026 district AF2109, shared out by 2027 population.');
    expect(needsBasisNote({ basis: 'merged', sourcePcodes: ['AF2113', 'AF2116'] })).toBe('Pre-2026 districts AF2113 and AF2116 added up.');
  });

  it('gives the share of people in need, never above 100', () => {
    expect(needShare(32770, 233128)).toBe(14);
    expect(needShare(500, 400)).toBe(100);
    expect(needShare(null, 100)).toBeNull();
    expect(needShare(10, 0)).toBeNull();
  });
});

describe('3W presence by province', () => {
  it('groups districts, joins sectors and keeps the latest quarter', () => {
    const groups = presenceByProvince([
      { pcode: 'AF1502', name: 'Sarkani', provinceName: 'Kunar', sectors: ['WASH'], firstQuarter: '2024Q1', lastQuarter: '2025Q4', shared: false },
      { pcode: 'AF0601', name: 'Jalalabad', provinceName: 'Nangarhar', sectors: ['Health'], firstQuarter: '2024Q1', lastQuarter: '2026Q2', shared: false },
      { pcode: 'AF1501', name: 'Asadabad', provinceName: 'Kunar', sectors: ['Health', 'WASH'], firstQuarter: '2024Q2', lastQuarter: '2026Q1', shared: true },
    ]);
    expect(groups.map((g) => g.province)).toEqual(['Kunar', 'Nangarhar']);
    expect(groups[0]).toMatchObject({ sectors: ['Health', 'WASH'], lastQuarter: '2026Q1' });
    expect(groups[0]!.districts.map((d) => d.name)).toEqual(['Asadabad', 'Sarkani']);
  });
});

describe('emergency ledger', () => {
  const cell = (delivered: number, promised: number) => ({ itemCode: 'SHL-TENT-FAM', need: 10, delivered, promised, missing: 10 - delivered - promised, deliveredPct: 0 });

  it('is empty for a real emergency with nothing delivered or promised', () => {
    expect(ledgerIsEmpty({ totals: [cell(0, 0)] as never })).toBe(true);
    expect(ledgerIsEmpty({ totals: [cell(2, 0)] as never })).toBe(false);
  });

  it('reads only the figures: the site shows real data only, so no demo flag changes it (22 Nov 2026)', () => {
    expect(ledgerIsEmpty({ totals: [] })).toBe(true);
    expect(ledgerIsEmpty({ demo: true, totals: [cell(0, 0)] } as never)).toBe(true);
  });

  it('adds up damage classes', () => {
    expect(damageTotal({ destroyed: 1, severe: 2, moderate: 3, possible: 4, damaged: 5 })).toBe(15);
  });
});
