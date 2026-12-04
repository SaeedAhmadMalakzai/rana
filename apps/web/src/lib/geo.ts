// GeoJSON → SVG paths for the static maps (server-rendered, no JavaScript sent).
// Equirectangular projection scaled by cos(latitude), as used for the design's map images.

export type Position = [number, number];
type Ring = Position[];
type PolygonCoords = Ring[];

export interface GeoFeature {
  type: 'Feature';
  properties: Record<string, unknown> | null;
  geometry:
    | { type: 'Polygon'; coordinates: PolygonCoords }
    | { type: 'MultiPolygon'; coordinates: PolygonCoords[] }
    | null;
}

export interface GeoCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

export interface ProjectedShape {
  id: string;
  name: string;
  provincePcode: string | null;
  d: string;
  centroid: [number, number];
}

export interface Projection {
  width: number;
  height: number;
  shapes: ProjectedShape[];
  project: (lon: number, lat: number) => [number, number];
}

function polygonsOf(f: GeoFeature): PolygonCoords[] {
  if (!f.geometry) return [];
  return f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
}

/** Bounding box [minLon, minLat, maxLon, maxLat] of a set of features. */
export function bbox(features: GeoFeature[]): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const f of features) {
    for (const poly of polygonsOf(f)) {
      for (const ring of poly) {
        for (const [x, y] of ring) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }
  return [minX, minY, maxX, maxY];
}

function ringArea(ring: [number, number][]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j]![0] + ring[i]![0]) * (ring[j]![1] - ring[i]![1]);
  }
  return a / 2;
}

function ringCentroid(ring: [number, number][]): [number, number] {
  let x = 0;
  let y = 0;
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const p = ring[j]!;
    const q = ring[i]!;
    const f = p[0] * q[1] - q[0] * p[1];
    x += (p[0] + q[0]) * f;
    y += (p[1] + q[1]) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = ring.length || 1;
    return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n];
  }
  return [x / (3 * a), y / (3 * a)];
}

/**
 * Project features into a box of the given width. Height follows the aspect of the area.
 * `fitTo` lets the frame follow a subset (e.g. the affected provinces) while drawing all.
 */
export function projectFeatures(
  collection: GeoCollection,
  width: number,
  opts: { padding?: number; fitTo?: GeoFeature[]; idKey?: string } = {},
): Projection {
  const padding = opts.padding ?? 12;
  const idKey = opts.idKey ?? 'pcode';
  const frame = opts.fitTo && opts.fitTo.length ? opts.fitTo : collection.features;
  const [minLon, minLat, maxLon, maxLat] = bbox(frame);
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const spanX = Math.max(1e-6, (maxLon - minLon) * k);
  const spanY = Math.max(1e-6, maxLat - minLat);
  const s = (width - 2 * padding) / spanX;
  const height = Math.round(spanY * s + 2 * padding);
  const project = (lon: number, lat: number): [number, number] => [
    padding + (lon - minLon) * k * s,
    padding + (maxLat - lat) * s,
  ];

  const shapes: ProjectedShape[] = [];
  for (const f of collection.features) {
    const polys = polygonsOf(f);
    if (!polys.length) continue;
    let d = '';
    let best: { area: number; ring: [number, number][] } | null = null;
    for (const poly of polys) {
      poly.forEach((ring, ri) => {
        const pts = ring.map(([lon, lat]) => project(lon, lat));
        if (pts.length < 3) return;
        d += `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
        if (ri === 0) {
          const area = Math.abs(ringArea(pts));
          if (!best || area > best.area) best = { area, ring: pts };
        }
      });
    }
    const props = f.properties ?? {};
    const centroid = best ? ringCentroid((best as { ring: [number, number][] }).ring) : ([0, 0] as [number, number]);
    shapes.push({
      id: String(props[idKey] ?? ''),
      name: String(props.name ?? ''),
      provincePcode: props.provincePcode ? String(props.provincePcode) : null,
      d,
      centroid,
    });
  }
  return { width, height, shapes, project };
}

/** Label points in lon/lat: centroid of each feature's largest outer ring. */
export function lonLatCentroids(collection: GeoCollection, idKey = 'pcode'): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const f of collection.features) {
    let best: { area: number; ring: [number, number][] } | null = null;
    for (const poly of polygonsOf(f)) {
      const outer = poly[0];
      if (!outer || outer.length < 3) continue;
      const ring = outer.map(([x, y]) => [x, y] as [number, number]);
      const area = Math.abs(ringArea(ring));
      if (!best || area > best.area) best = { area, ring };
    }
    const id = String(f.properties?.[idKey] ?? '');
    if (best && id) out[id] = ringCentroid(best.ring);
  }
  return out;
}

/** Ray casting: is the point inside this ring (lon/lat, closed or not)? Points on the edge may go either way. */
function inRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Is the point inside the geometry: inside an outer ring and outside that polygon's holes. */
export function pointInGeometry(lon: number, lat: number, geometry: GeoFeature['geometry']): boolean {
  if (!geometry) return false;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.some((poly) => {
    const [outer, ...holes] = poly;
    return !!outer && outer.length >= 3 && inRing(lon, lat, outer) && !holes.some((h) => h.length >= 3 && inRing(lon, lat, h));
  });
}

/** The first feature whose outline contains the point, or null. */
export function featureAt(collection: GeoCollection, lon: number, lat: number): GeoFeature | null {
  return collection.features.find((f) => pointInGeometry(lon, lat, f.geometry)) ?? null;
}

/** Great-circle distance in kilometres (haversine). */
export function distanceKm(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "34.7342, 70.7618 ±12 m" → { lat, lon, accuracyM }; null when it does not parse. */
export function parseGps(text: string): { lat: number; lon: number; accuracyM: number } | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*(?:·\s*)?±\s*(\d{1,5}(?:\.\d+)?)\s*m?\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  const accuracyM = Number(m[3]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, accuracyM };
}

/**
 * A layer drawn over the districts on the emergency map (2026-11-21): village estimates as rings,
 * UNOSAT flood areas as shapes. Each has a toggle, is drawn in the SVG first paint and in
 * MapLibre, and adds its own sentence to the map's text alternative; the page also lists the
 * same data in a table.
 */
export interface MapOverlay {
  id: string;
  /** Toggle label, e.g. "Villages". */
  label: string;
  kind: 'points' | 'areas';
  /** Lon/lat features for MapLibre: Points with an `r` property (pixels), or Polygons; or the URL MapLibre fetches them from. */
  geojson: { type: 'FeatureCollection'; features: unknown[] } | string;
  /** The same features projected for the SVG. */
  svg: { d?: string; x?: number; y?: number; r?: number }[];
  colour: string;
  /** Added to the text alternative while the layer is shown. */
  description: string;
}

/** Ring sizes for village points, in pixels: the smallest and the largest. */
export const VILLAGE_RING_MIN = 2.5;
export const VILLAGE_RING_MAX = 9;

/**
 * Village points as rings whose area follows the estimated people (square root of the share of
 * the largest). Points without a position are left out; a village without an estimate gets the
 * smallest ring. Positions are the rounded public ones (2 decimals).
 */
export function villageRings(
  points: { lon: number | null; lat: number | null; people: number | null }[],
  project: (lon: number, lat: number) => [number, number],
  base: Pick<MapOverlay, 'id' | 'label' | 'colour' | 'description'>,
): MapOverlay {
  const placed = points.filter((p): p is { lon: number; lat: number; people: number | null } => p.lon !== null && p.lat !== null);
  const most = Math.max(0, ...placed.map((p) => p.people ?? 0));
  const radius = (people: number | null) =>
    most > 0 && people ? VILLAGE_RING_MIN + (VILLAGE_RING_MAX - VILLAGE_RING_MIN) * Math.sqrt(people / most) : VILLAGE_RING_MIN;
  const rounded = (n: number) => Math.round(n * 10) / 10;
  return {
    ...base,
    kind: 'points',
    geojson: {
      type: 'FeatureCollection',
      features: placed.map((p) => ({
        type: 'Feature',
        properties: { r: rounded(radius(p.people)) },
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      })),
    },
    svg: placed.map((p) => {
      const [x, y] = project(p.lon, p.lat);
      return { x: rounded(x), y: rounded(y), r: rounded(radius(p.people)) };
    }),
  };
}

/** Smallest step between two drawn points of an outline, in SVG pixels: finer detail cannot be seen. */
export const PATH_MIN_STEP = 0.5;

/**
 * SVG path of a Polygon or MultiPolygon through a projection (1 decimal, as the district shapes).
 * A point closer than PATH_MIN_STEP to the last one drawn is skipped, and a ring left with fewer
 * than 3 points is dropped: at country scale a detailed outline shrinks to what can be seen.
 */
export function projectPath(geometry: GeoFeature['geometry'], project: (lon: number, lat: number) => [number, number]): string {
  if (!geometry) return '';
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let d = '';
  for (const poly of polys) {
    for (const ring of poly) {
      const pts: [number, number][] = [];
      for (const [lon, lat] of ring) {
        const p = project(lon, lat);
        const last = pts[pts.length - 1];
        if (last && Math.abs(p[0] - last[0]) < PATH_MIN_STEP && Math.abs(p[1] - last[1]) < PATH_MIN_STEP) continue;
        pts.push(p);
      }
      const first = pts[0];
      const end = pts[pts.length - 1];
      if (pts.length > 1 && first && end && Math.abs(first[0] - end[0]) < PATH_MIN_STEP && Math.abs(first[1] - end[1]) < PATH_MIN_STEP) pts.pop();
      if (pts.length < 3) continue;
      d += `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
    }
  }
  return d;
}

/**
 * Areas (flood water, mudflow) as an overlay: the SVG gets projected paths, MapLibre fetches the
 * same outlines from `url` (so the page does not carry them twice).
 */
export function areaOverlay(
  collection: GeoCollection,
  project: (lon: number, lat: number) => [number, number],
  url: string,
  base: Pick<MapOverlay, 'id' | 'label' | 'colour' | 'description'>,
): MapOverlay {
  return {
    ...base,
    kind: 'areas',
    geojson: url,
    svg: collection.features.map((f) => ({ d: projectPath(f.geometry, project) })).filter((a) => a.d !== ''),
  };
}

/**
 * A compact SVG path for the whole-country map (2026-11-22): whole pixels and relative steps
 * ("M433 248l-1-2 0-1 3 0…z"), repeated points dropped, rings left with fewer than 3 points dropped.
 * About a third of `projectPath`'s size for the 457 districts, so the first paint stays light.
 */
export function compactPath(geometry: GeoFeature['geometry'], project: (lon: number, lat: number) => [number, number]): string {
  if (!geometry) return '';
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let d = '';
  for (const poly of polys) {
    for (const ring of poly) {
      const pts: [number, number][] = [];
      for (const [lon, lat] of ring) {
        const [x, y] = project(lon, lat);
        const p: [number, number] = [Math.round(x), Math.round(y)];
        const last = pts[pts.length - 1];
        if (last && last[0] === p[0] && last[1] === p[1]) continue;
        pts.push(p);
      }
      const first = pts[0];
      const end = pts[pts.length - 1];
      if (pts.length > 1 && first && end && first[0] === end[0] && first[1] === end[1]) pts.pop();
      if (pts.length < 3) continue;
      let steps = '';
      for (let i = 1; i < pts.length; i++) {
        const dx = pts[i]![0] - pts[i - 1]![0];
        const dy = pts[i]![1] - pts[i - 1]![1];
        // A minus sign separates numbers by itself; otherwise a space does.
        steps += `${i === 1 || dx < 0 ? '' : ' '}${dx}${dy < 0 ? '' : ' '}${dy}`;
      }
      d += `M${pts[0]![0]} ${pts[0]![1]}l${steps}z`;
    }
  }
  return d;
}

/** Pixel box [x0, y0, x1, y1] of a geometry through a projection, in whole pixels (for framing a province in the SVG). */
export function projectedBox(geometry: GeoFeature['geometry'], project: (lon: number, lat: number) => [number, number]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  if (geometry) {
    const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const poly of polys) {
      for (const [lon, lat] of poly[0] ?? []) {
        const [x, y] = project(lon, lat);
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  if (!Number.isFinite(x0)) return [0, 0, 0, 0];
  return [Math.floor(x0), Math.floor(y0), Math.ceil(x1), Math.ceil(y1)];
}

/** The box around several boxes, with a margin, as an SVG viewBox string; null for none. */
export function unionViewBox(boxes: [number, number, number, number][], margin: number): string | null {
  if (!boxes.length) return null;
  const x0 = Math.min(...boxes.map((b) => b[0])) - margin;
  const y0 = Math.min(...boxes.map((b) => b[1])) - margin;
  const x1 = Math.max(...boxes.map((b) => b[2])) + margin;
  const y1 = Math.max(...boxes.map((b) => b[3])) + margin;
  return `${x0} ${y0} ${x1 - x0} ${y1 - y0}`;
}
