import { describe, expect, it } from 'vitest';
import { PUBLIC_LINKS, activeSection } from '../nav';

describe('main menu', () => {
  it('has the four sections of direction B (3 Dec 2026)', () => {
    expect(PUBLIC_LINKS.map((l) => l.href)).toEqual(['/emergencies', '/places', '/explore', '/data']);
    expect(PUBLIC_LINKS.map((l) => l.label)).toEqual(['Emergencies', 'Places', 'Explore', 'Data']);
  });

  it('puts the maps and the records by date under Explore', () => {
    expect(activeSection('/explore')).toBe('explore');
    expect(activeSection('/map')).toBe('explore');
    expect(activeSection('/incidents')).toBe('explore');
    expect(activeSection('/risk/AF0101')).toBe('explore');
    expect(activeSection('/displacement/AF2401')).toBe('explore');
  });

  it('puts district pages under Places, and organisations and funding under Emergencies', () => {
    expect(activeSection('/places')).toBe('places');
    expect(activeSection('/districts/AF0101')).toBe('places');
    expect(activeSection('/emergencies/kunar')).toBe('emergencies');
    expect(activeSection('/organisations/hkrc')).toBe('emergencies');
    expect(activeSection('/funding')).toBe('emergencies');
    expect(activeSection('/data')).toBe('data');
  });

  it('marks no section on the home page and does not match on a shared prefix', () => {
    expect(activeSection('/')).toBe('');
    expect(activeSection('/riskier')).toBe('');
    expect(activeSection('/database')).toBe('');
    expect(activeSection('/privacy')).toBe('');
  });
});
