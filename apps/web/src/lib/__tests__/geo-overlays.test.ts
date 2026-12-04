import { describe, expect, it } from 'vitest';
import { VILLAGE_RING_MAX, VILLAGE_RING_MIN, villageRings, type MapOverlay } from '../geo';
import { FLOOD_COLOUR } from '../floods';

const project = (lon: number, lat: number): [number, number] => [(lon - 60) * 10, (40 - lat) * 10];
const base = { id: 'villages', label: 'Villages', colour: '#0F1217', description: 'Rings: villages.' };
const features = (o: MapOverlay): unknown[] => (typeof o.geojson === 'string' ? [] : o.geojson.features);

describe('villageRings', () => {
  it('sizes rings by the square root of the share of the largest village', () => {
    const o = villageRings(
      [
        { lon: 70.12, lat: 34.56, people: 400 },
        { lon: 70.2, lat: 34.6, people: 100 },
      ],
      project,
      base,
    );
    expect(o.kind).toBe('points');
    expect(o.svg[0]!.r).toBe(VILLAGE_RING_MAX);
    // sqrt(100 / 400) = 0.5 → halfway between the smallest and the largest ring.
    expect(o.svg[1]!.r).toBeCloseTo((VILLAGE_RING_MIN + VILLAGE_RING_MAX) / 2, 1);
    expect(o.svg[0]).toMatchObject({ x: 101.2, y: 54.4 });
  });

  it('leaves out points without a position and gives unknown estimates the smallest ring', () => {
    const o = villageRings(
      [
        { lon: null, lat: null, people: 900 },
        { lon: 70, lat: 35, people: null },
        { lon: 71, lat: 35, people: 50 },
      ],
      project,
      base,
    );
    expect(o.svg).toHaveLength(2);
    expect(features(o)).toHaveLength(2);
    expect(o.svg[0]!.r).toBe(VILLAGE_RING_MIN);
    expect(o.svg[1]!.r).toBe(VILLAGE_RING_MAX);
  });

  it('keeps the lon/lat it was given for MapLibre, with the ring size as a property', () => {
    const o = villageRings([{ lon: 70.12, lat: 34.56, people: 10 }], project, base);
    expect(features(o)[0]).toEqual({
      type: 'Feature',
      properties: { r: VILLAGE_RING_MAX },
      geometry: { type: 'Point', coordinates: [70.12, 34.56] },
    });
    expect(o.description).toBe('Rings: villages.');
  });

  it('draws nothing for an empty list', () => {
    const o = villageRings([], project, base);
    expect(o.svg).toEqual([]);
    expect(features(o)).toEqual([]);
  });
});

describe('areaOverlay', () => {
  it('projects every ring of a polygon, holes included, and leaves the outlines to the URL', async () => {
    const { areaOverlay, projectPath } = await import('../geo');
    const square: [number, number][] = [
      [70, 35],
      [70.1, 35],
      [70.1, 35.1],
      [70, 35],
    ];
    const hole: [number, number][] = [
      [70.02, 35.02],
      [70.08, 35.02],
      [70.08, 35.08],
      [70.02, 35.02],
    ];
    const o = areaOverlay(
      {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [square, hole] } },
          { type: 'Feature', properties: {}, geometry: null },
        ],
      },
      project,
      '/bff/emergencies/x/flood-extents.geojson',
      { id: 'floods', label: 'Flood areas', colour: FLOOD_COLOUR, description: 'Cyan: flood water.' },
    );
    expect(o.kind).toBe('areas');
    expect(o.geojson).toBe('/bff/emergencies/x/flood-extents.geojson');
    expect(o.svg).toHaveLength(1);
    expect(o.svg[0]!.d).toBe('M100.0 50.0L101.0 50.0L101.0 49.0ZM100.2 49.8L100.8 49.8L100.8 49.2Z');
    expect(projectPath(null, project)).toBe('');
  });

  it('skips points closer than half a pixel and drops rings too small to see', async () => {
    const { projectPath } = await import('../geo');
    const tiny: [number, number][] = [
      [70, 35],
      [70.001, 35],
      [70.001, 35.001],
      [70, 35],
    ];
    expect(projectPath({ type: 'Polygon', coordinates: [tiny] }, project)).toBe('');
    const dup: [number, number][] = [
      [70, 35],
      [70.001, 35],
      [70.1, 35],
      [70.1, 35.1],
      [70, 35],
    ];
    expect(projectPath({ type: 'MultiPolygon', coordinates: [[dup]] }, project)).toBe('M100.0 50.0L101.0 50.0L101.0 49.0Z');
  });
});
