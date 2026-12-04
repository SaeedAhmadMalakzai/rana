import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as P from '../palette';

// The CSS tokens on :root and src/lib/palette.ts are one colour set (22 Nov 2026): they must not drift.
const css = readFileSync(fileURLToPath(new URL('../../app/globals.css', import.meta.url)), 'utf8');
const token = (name: string): string => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
  if (!m) throw new Error(`no --${name} in globals.css`);
  return m[1]!.toUpperCase();
};

/** WCAG relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe('palette', () => {
  it('matches the CSS tokens', () => {
    expect(token('cobalt')).toBe(P.DELIVERED);
    expect(token('cobalt-dark')).toBe(P.DELIVERED_DARK);
    expect(token('cobalt-light')).toBe(P.DELIVERED_LIGHT);
    expect(token('covered')).toBe(P.COVERED);
    expect(token('missing')).toBe(P.MISSING);
    expect([token('m10'), token('m25'), token('m50'), token('m75')]).toEqual([P.M10, P.M25, P.M50, P.M75]);
    expect(token('orange-text')).toBe(P.ORANGE_TEXT);
    expect(token('flood')).toBe(P.FLOOD);
    expect([1, 2, 3, 4, 5].map((i) => token(`risk-${i}`))).toEqual([...P.RISK_RAMP]);
    expect([1, 2, 3, 4, 5].map((i) => token(`displacement-${i}`))).toEqual([...P.DISPLACEMENT_RAMP]);
    expect([1, 2, 3, 4, 5].map((i) => token(`need-${i}`))).toEqual([...P.NEED_RAMP]);
    expect(css).toContain(`repeating-linear-gradient(135deg, ${P.DELIVERED.toLowerCase()} 0 1.5px, ${P.PROMISED_PALE.toLowerCase()} 1.5px 4px)`);
  });

  it('keeps text at 4.5:1 and data marks at 3:1 against white (WCAG 2.2 AA)', () => {
    expect(contrast(P.ORANGE_TEXT, P.PAPER)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(P.DELIVERED, P.PAPER)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(P.DELIVERED_DARK, P.COVERED)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(P.PAPER, P.M75)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(P.INK, P.M50)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(P.MISSING, P.PAPER)).toBeGreaterThanOrEqual(3);
    expect(contrast(P.FLOOD, P.PAPER)).toBeGreaterThanOrEqual(3);
  });

  it('makes every map scale darker step by step, so the steps differ without colour', () => {
    for (const ramp of [P.GAP_RAMP, P.RISK_RAMP, P.DISPLACEMENT_RAMP, P.NEED_RAMP]) {
      const l = ramp.map(luminance);
      // The gap scale's first two steps (covered blue, 10–25 % orange) differ by hue at equal lightness.
      const from = ramp === P.GAP_RAMP ? 1 : 0;
      for (let i = from + 1; i < l.length; i++) expect(l[i]!).toBeLessThan(l[i - 1]!);
    }
  });
});
