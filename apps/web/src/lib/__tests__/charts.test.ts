import { describe, expect, it } from 'vitest';
import { barPct, niceTicks, shortNumber } from '../charts';
import { compactPath, projectedBox, unionViewBox } from '../geo';

describe('chart axes', () => {
  it('rounds the top up to 1, 2, 2.5 or 5 times a power of ten', () => {
    expect(niceTicks(870)).toEqual({ top: 1000, ticks: [0, 250, 500, 750, 1000] });
    expect(niceTicks(3_400_000)).toEqual({ top: 4_000_000, ticks: [0, 1_000_000, 2_000_000, 3_000_000, 4_000_000] });
    expect(niceTicks(0)).toEqual({ top: 1, ticks: [0, 1] });
  });

  it('shortens axis labels', () => {
    expect(shortNumber(1500)).toBe('1.5k');
    expect(shortNumber(2_000_000)).toBe('2m');
    expect(shortNumber(250)).toBe('250');
  });

  it('gives bar lengths as a share of the top, never more than 100', () => {
    expect(barPct(250, 1000)).toBe(25);
    expect(barPct(null, 1000)).toBe(0);
    expect(barPct(2000, 1000)).toBe(100);
  });
});

describe('compactPath', () => {
  const project = (lon: number, lat: number): [number, number] => [lon * 10, -lat * 10];

  it('draws whole pixels with relative steps and drops repeated points', () => {
    const square = { type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [1.01, 0], [1, -1], [0, -1], [0, 0]]] as [number, number][][] };
    expect(compactPath(square, project)).toBe('M0 0l10 0 0 10-10 0z');
  });

  it('drops rings that shrink below three points and keeps each polygon of a multipolygon', () => {
    const tiny = [[[0, 0], [0.01, 0], [0, 0.01], [0, 0]]] as [number, number][][];
    const big = [[[0, 0], [2, 0], [2, -2], [0, 0]]] as [number, number][][];
    expect(compactPath({ type: 'MultiPolygon', coordinates: [tiny, big] }, project)).toBe('M0 0l20 0 0 20z');
    expect(compactPath(null, project)).toBe('');
  });
});

describe('projectedBox', () => {
  const project = (lon: number, lat: number): [number, number] => [lon * 10, 0 - lat * 10 + 0];

  it('frames the outer rings in whole pixels, and boxes join with a margin', () => {
    const shape = { type: 'Polygon' as const, coordinates: [[[0.05, 0], [1.02, 0], [1, -1.04], [0.05, 0]]] as [number, number][][] };
    expect(projectedBox(shape, project)).toEqual([0, 0, 11, 11]);
    expect(projectedBox(null, project)).toEqual([0, 0, 0, 0]);
    expect(unionViewBox([[0, 0, 10, 10], [20, 5, 30, 40]], 2)).toBe('-2 -2 34 44');
    expect(unionViewBox([], 2)).toBeNull();
  });
});
