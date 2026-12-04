import { riskIndicators, sharePct } from './risk.repo';

describe('risk shares', () => {
  it('rounds to one decimal and needs a denominator', () => {
    expect(sharePct(1, 3)).toBe(33.3);
    expect(sharePct(2, 3)).toBe(66.7);
    expect(sharePct(0, 10)).toBe(0);
    expect(sharePct(5, 0)).toBeNull();
    expect(sharePct(null, 10)).toBeNull();
    expect(sharePct(5, null)).toBeNull();
  });
});

describe('riskIndicators', () => {
  const base = { fc: null, ch: null, rn: null, rp: null, ph: null, hp: null, fkm: null, mmi: null };

  it('works shares out from the moved counts', () => {
    const i = riskIndicators({ ...base, fc: '250.00', ch: '1000.00', rn: '30.00', rp: '120.00', ph: '500.00', hp: '2000.00', fkm: '12.34', mmi: '7.58' });
    expect(i.floodChildren).toEqual({ people: 250, suppressed: false, sharePct: 25 });
    expect(i.ruralAccessPct).toBe(25);
    expect(i.hospitalHourPct).toBe(25);
    expect(i.floodedKm2).toBe(12.34);
    expect(i.shakingMmi).toBe(7.58);
  });

  it('holds back 1 to 4 children and their share, but keeps a reported zero', () => {
    expect(riskIndicators({ ...base, fc: '3.00', ch: '1000.00' }).floodChildren).toEqual({ people: null, suppressed: true, sharePct: null });
    expect(riskIndicators({ ...base, fc: '0.00', ch: '1000.00' }).floodChildren).toEqual({ people: 0, suppressed: false, sharePct: 0 });
  });

  it("shows a hospital share above HeiGIT's own population as 100", () => {
    expect(riskIndicators({ ...base, ph: '733166.00', hp: '700583.00' }).hospitalHourPct).toBe(100);
  });

  it('leaves every measure empty when the district has no figures', () => {
    expect(riskIndicators(base)).toEqual({
      floodChildren: { people: null, suppressed: false, sharePct: null },
      ruralAccessPct: null,
      hospitalHourPct: null,
      floodedKm2: null,
      shakingMmi: null,
    });
  });
});
