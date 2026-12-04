import { canonicalProvinceKey, DistrictMatcher, normName, similarity } from './names';

describe('name matching', () => {
  const matcher = new DistrictMatcher([
    { pcode: 'AF1514', provincePcode: 'AF15', name: 'Noorgal', namePre2026: 'Nurgal' },
    { pcode: 'AF1505', provincePcode: 'AF15', name: 'Sarkani', namePre2026: 'Sar Kani' },
    { pcode: 'AF1513', provincePcode: 'AF15', name: 'Chapa Darah', namePre2026: 'Chapa Dara' },
    { pcode: 'AF1401', provincePcode: 'AF14', name: 'Khost', namePre2026: 'Khost (Matun)' },
  ]);

  it('normalises names to letters only', () => {
    expect(normName('Dara-e-Nur')).toBe('daraenur');
    expect(normName('  Sar Kani ')).toBe('sarkani');
  });

  it('maps province spellings to COD-AB', () => {
    expect(canonicalProvinceKey('Hirat')).toBe('herat');
    expect(canonicalProvinceKey('Wardak')).toBe('maidanwardak');
    expect(canonicalProvinceKey('TAKAHr')).toBe('takhar');
  });

  it('matches old and new district names', () => {
    expect(matcher.match('AF15', 'Nurgal')).toEqual({ pcode: 'AF1514', method: 'exact' });
    expect(matcher.match('AF15', 'Sar Kani')).toEqual({ pcode: 'AF1505', method: 'exact' });
    expect(matcher.match('AF15', 'Chapa Dara')?.pcode).toBe('AF1513');
  });

  it('matches a name inside parentheses', () => {
    expect(matcher.match('AF14', 'Khost (Matun)')?.pcode).toBe('AF1401');
  });

  it('does not guess when nothing is close', () => {
    expect(matcher.match('AF15', 'Kabul')).toBeNull();
    expect(matcher.match('AF99', 'Nurgal')).toBeNull();
  });

  it('gives a split district\'s old name to the part that kept the old code, whatever the read order', () => {
    const qaisar = { pcode: 'AF2907', provincePcode: 'AF29', name: 'Qaisar', namePre2026: 'Qaysar', pcodePre2026: 'AF2907' };
    const chehel = { pcode: 'AF2917', provincePcode: 'AF29', name: 'Chehel Gazi', namePre2026: 'Qaysar', pcodePre2026: 'AF2907' };
    expect(new DistrictMatcher([chehel, qaisar]).match('AF29', 'Qaysar')).toEqual({ pcode: 'AF2907', method: 'exact' });
    expect(new DistrictMatcher([qaisar, chehel]).match('AF29', 'Qaysar')).toEqual({ pcode: 'AF2907', method: 'exact' });
    expect(new DistrictMatcher([chehel, qaisar]).match('AF29', 'Chehel Gazi')?.pcode).toBe('AF2917');
  });

  it('scores similarity between 0 and 1', () => {
    expect(similarity('abc', 'abc')).toBe(1);
    expect(similarity('abc', 'xyz')).toBe(0);
  });
});
