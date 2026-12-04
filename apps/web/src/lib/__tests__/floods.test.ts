import { describe, expect, it } from 'vitest';
import { FLOOD_KIND_LABEL, fmtKm2 } from '../floods';

describe('fmtKm2', () => {
  it('keeps two decimals for small areas and fewer as they grow', () => {
    expect(fmtKm2(0.88)).toBe('0.88');
    expect(fmtKm2(3.206)).toBe('3.21');
    expect(fmtKm2(18.022)).toBe('18.0');
    expect(fmtKm2(58.48)).toBe('58.5');
    expect(fmtKm2(1072.363)).toBe('1,072');
  });

  it('names both kinds of layer', () => {
    expect(FLOOD_KIND_LABEL.flood).toBe('Flood water');
    expect(FLOOD_KIND_LABEL.mudflow).toBe('Mudflow');
  });
});
