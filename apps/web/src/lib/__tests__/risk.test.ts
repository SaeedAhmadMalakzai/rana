import { describe, expect, it } from 'vitest';
import { floodedText, informClass, mmiText, pctText, riskBasisNote, RISK_SORTS } from '../risk';

describe('risk wording', () => {
  it('names the INFORM classes', () => {
    expect(informClass(5)).toBe('very high');
    expect(informClass(1)).toBe('very low');
    expect(informClass(9)).toBe('unknown');
  });

  it('formats shares, areas and shaking, with a dash when missing', () => {
    expect(pctText(7.5)).toBe('7.5%');
    expect(pctText(null)).toBe('—');
    expect(floodedText(0)).toBe('none seen');
    expect(floodedText(3.456)).toBe('3.5');
    expect(floodedText(1234.4)).toBe('1,234');
    expect(floodedText(null)).toBe('—');
    expect(mmiText(7.58)).toBe('7.6');
    expect(mmiText(null)).toBe('—');
  });

  it("says how HeiGIT's district became this one", () => {
    expect(riskBasisNote('split', ['AF0101'])).toMatch(/share of its district AF0101/);
    expect(riskBasisNote('merged', ['AF0101', 'AF0102'])).toMatch(/AF0101, AF0102 added up/);
    expect(riskBasisNote(null, [])).toMatch(/No HeiGIT figures/);
  });

  it('offers every sort the API accepts, once', () => {
    expect(new Set(RISK_SORTS.map((s) => s.id)).size).toBe(6);
  });
});
