'use client';
// W02 map: server-projected SVG first (works without JavaScript and on slow phones),
// then MapLibre GL (no tile servers) once the map scrolls into view, for zoom and district links.
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { GeoCollection, MapOverlay } from '@/lib/geo';
import { lonLatCentroids } from '@/lib/geo';
import styles from './EmergencyMap.module.css';

export interface MapShape {
  id: string;
  d: string;
  centroid: [number, number];
  name: string;
}

export interface MapMode {
  id: string;
  label: string;
  /** Fill per district pcode for this mode. */
  fills: Record<string, string>;
  /** Share missing per district for the hover text, 0–100; also marks the districts that can be opened. */
  shares: Record<string, number>;
  /** Hover text after the name instead of "N% missing" (the estimated need when nothing is recorded). */
  notes?: Record<string, string>;
}

interface EmergencyMapProps {
  slug: string;
  width: number;
  height: number;
  shapes: MapShape[];
  labels: { id: string; text: string }[];
  epicentre: { x: number; y: number; lon: number; lat: number } | null;
  modes: MapMode[];
  noneFill: string;
  alt: string;
  /** Pcodes the view should frame. */
  fitIds: string[];
  /** Where a click on a district goes; `{pcode}` is replaced. Defaults to the district page. */
  linkTemplate?: string;
  /** District drawn with an ink outline (the selected one on the gap map). */
  selectedId?: string;
  /** Taller frame for the full gap map. */
  className?: string;
  /** Layers over the districts, each with an on/off toggle; all start on. */
  overlays?: MapOverlay[];
}

type MapLibreMap = import('maplibre-gl').Map;
/** Served by src/app/vendor/maplibre-gl-worker.mjs/route.ts (MapLibre's own lookup 404s once bundled). */
const MAPLIBRE_WORKER_URL = '/vendor/maplibre-gl-worker.mjs';
type GeoJSONSourceSpecification = import('maplibre-gl').GeoJSONSourceSpecification;

export function EmergencyMap(props: EmergencyMapProps) {
  const { slug, width, height, shapes, labels, epicentre, modes, noneFill, alt, fitIds, linkTemplate, selectedId, className } = props;
  const overlays = props.overlays ?? [];
  const [modeId, setModeId] = useState(modes[0]?.id ?? 'all');
  const [hidden, setHidden] = useState<string[]>([]);
  const shownOverlays = overlays.filter((o) => !hidden.includes(o.id));
  const fullAlt = [alt, ...shownOverlays.map((o) => o.description)].join(' ');
  const [glReady, setGlReady] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const router = useRouter();
  const mode = modes.find((m) => m.id === modeId) ?? modes[0];
  const modeRef = useRef(mode);
  const linkRef = useRef(linkTemplate);
  const altRef = useRef(fullAlt);
  const overlaysRef = useRef(overlays);
  const hiddenRef = useRef(hidden);

  // Load MapLibre only when the map is on screen.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let cancelled = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        void (async () => {
          try {
            const [ml, res] = await Promise.all([
              import('maplibre-gl'),
              fetch(`/bff/geo/districts.geojson?emergency=${encodeURIComponent(slug)}`),
            ]);
            if (!res.ok || cancelled || !glRef.current) return;
            const geo = (await res.json()) as GeoCollection;
            const centroids = lonLatCentroids(geo);
            const lib = (ml as unknown as { default?: typeof ml }).default ?? ml;
            if (!lib.getWorkerUrl()) lib.setWorkerUrl(MAPLIBRE_WORKER_URL);
            const map = new lib.Map({
              container: glRef.current,
              attributionControl: false,
              style: {
                version: 8,
                sources: { d: { type: 'geojson', data: geo as unknown as GeoJSONSourceSpecification['data'], promoteId: 'pcode' } },
                layers: [
                  { id: 'bg', type: 'background', paint: { 'background-color': '#FFFFFF' } },
                  { id: 'fill', type: 'fill', source: 'd', paint: { 'fill-color': noneFill } },
                  { id: 'edge', type: 'line', source: 'd', paint: { 'line-color': '#FFFFFF', 'line-width': 1.2 } },
                  {
                    id: 'selected',
                    type: 'line',
                    source: 'd',
                    filter: ['==', ['get', 'pcode'], selectedId ?? ''],
                    paint: { 'line-color': '#0F1217', 'line-width': 2.5 },
                  },
                  {
                    id: 'hover',
                    type: 'line',
                    source: 'd',
                    paint: {
                      'line-color': '#0F1217',
                      'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 2, 0],
                    },
                  },
                ],
              },
              dragRotate: false,
              pitchWithRotate: false,
              touchPitch: false,
              fadeDuration: 0,
            });
            map.touchZoomRotate.disableRotation();
            map.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right');
            const framed = geo.features.filter((f) => fitIds.includes(String(f.properties?.pcode ?? '')));
            const { bbox } = await import('@/lib/geo');
            const [x0, y0, x1, y1] = bbox(framed.length ? framed : geo.features);
            map.fitBounds(
              [
                [x0, y0],
                [x1, y1],
              ],
              { padding: 12, animate: false },
            );
            for (const l of labels) {
              const c = centroids[l.id];
              if (!c) continue;
              const el = document.createElement('span');
              el.className = styles.glLabel ?? '';
              el.textContent = l.text;
              el.setAttribute('aria-hidden', 'true');
              new lib.Marker({ element: el }).setLngLat(c).addTo(map);
            }
            if (epicentre) {
              const el = document.createElement('span');
              el.className = styles.glEpicentre ?? '';
              el.setAttribute('aria-hidden', 'true');
              new lib.Marker({ element: el }).setLngLat([epicentre.lon, epicentre.lat]).addTo(map);
            }
            let hovered: string | number | undefined;
            const popup = new lib.Popup({ closeButton: false, closeOnClick: false, offset: 8, className: styles.glPopup });
            map.on('mousemove', 'fill', (e) => {
              const f = e.features?.[0];
              if (!f) return;
              if (hovered !== undefined) map.setFeatureState({ source: 'd', id: hovered }, { hover: false });
              hovered = f.id;
              if (hovered !== undefined) map.setFeatureState({ source: 'd', id: hovered }, { hover: true });
              map.getCanvas().style.cursor = 'pointer';
              const pcode = String(f.properties?.pcode ?? '');
              const share = modeRef.current?.shares[pcode];
              const note = modeRef.current?.notes?.[pcode] ?? (share === undefined ? 'not affected' : `${share}% missing`);
              popup
                .setLngLat(e.lngLat)
                .setText(`${String(f.properties?.name ?? pcode)} · ${note}`)
                .addTo(map);
            });
            map.on('mouseleave', 'fill', () => {
              if (hovered !== undefined) map.setFeatureState({ source: 'd', id: hovered }, { hover: false });
              hovered = undefined;
              map.getCanvas().style.cursor = '';
              popup.remove();
            });
            map.on('click', 'fill', (e) => {
              const pcode = String(e.features?.[0]?.properties?.pcode ?? '');
              if (pcode && modeRef.current?.shares[pcode] !== undefined) {
                router.push(
                  linkRef.current
                    ? linkRef.current.replace('{pcode}', encodeURIComponent(pcode))
                    : `/emergencies/${slug}/districts/${pcode}`,
                );
              }
            });
            map.on('load', () => {
              if (cancelled) return;
              mapRef.current = map;
              applyFills(map, modeRef.current, noneFill);
              addOverlays(map, overlaysRef.current, hiddenRef.current);
              // MapLibre's canvas is the focusable region (arrow keys pan, +/- zoom); it carries the
              // description. The container stays a plain div: a role="img" around focusable
              // controls would hide them from assistive tech (nested-interactive).
              map.getCanvas().setAttribute('aria-label', altRef.current);
              setGlReady(true);
            });
          } catch {
            // The SVG stays; the map still reads correctly without MapLibre.
          }
        })();
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // The map is created once per page; mode changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  useEffect(() => {
    linkRef.current = linkTemplate;
    const map = mapRef.current;
    if (map?.getLayer('selected')) map.setFilter('selected', ['==', ['get', 'pcode'], selectedId ?? '']);
  }, [linkTemplate, selectedId]);

  useEffect(() => {
    modeRef.current = mode;
    if (mapRef.current && mode) applyFills(mapRef.current, mode, noneFill);
  }, [mode, noneFill]);

  useEffect(() => {
    altRef.current = fullAlt;
    mapRef.current?.getCanvas().setAttribute('aria-label', fullAlt);
  }, [fullAlt]);

  useEffect(() => {
    hiddenRef.current = hidden;
    const map = mapRef.current;
    if (!map) return;
    for (const o of overlaysRef.current) {
      for (const layer of overlayLayerIds(o)) {
        if (map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', hidden.includes(o.id) ? 'none' : 'visible');
      }
    }
  }, [hidden]);

  return (
    <div className={`${styles.wrap}${className ? ` ${className}` : ''}`}>
      {modes.length > 1 && (
        <div role="group" aria-label="Item shown on map" className="pill-group">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              className="pill"
              aria-pressed={m.id === modeId}
              onClick={() => setModeId(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
      )}
      {overlays.length > 0 && (
        <div role="group" aria-label="Layers on the map" className="pill-group">
          {overlays.map((o) => (
            <button
              key={o.id}
              type="button"
              className="pill"
              aria-pressed={!hidden.includes(o.id)}
              onClick={() => setHidden((h) => (h.includes(o.id) ? h.filter((x) => x !== o.id) : [...h, o.id]))}
            >
              <span
                aria-hidden="true"
                className={o.kind === 'points' ? styles.keyRing : styles.keyArea}
                style={o.kind === 'points' ? { borderColor: o.colour } : { borderColor: o.colour, background: o.colour }}
              />
              {o.label}
            </button>
          ))}
        </div>
      )}
      <div ref={containerRef} className={styles.frame} style={{ aspectRatio: `${width} / ${height}` }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${fullAlt}${mode && mode.id !== 'all' ? ` Showing ${mode.label.toLowerCase()}.` : ''}`}
          className={styles.svg}
          aria-hidden={glReady ? true : undefined}
          style={{ visibility: glReady ? 'hidden' : 'visible' }}
        >
          <rect width="100%" height="100%" fill="#FFFFFF" />
          {shapes.map((s) => (
            <path key={s.id} d={s.d} fill={mode?.fills[s.id] ?? noneFill} stroke="#FFFFFF" strokeWidth={1.2} strokeLinejoin="round" />
          ))}
          {shownOverlays
            .filter((o) => o.kind === 'areas')
            .map((o) => (
              <g key={o.id} aria-hidden="true">
                {o.svg.map((a, i) => (
                  <path key={i} d={a.d} fill={o.colour} fillOpacity={0.55} fillRule="evenodd" stroke={o.colour} strokeWidth={0.8} />
                ))}
              </g>
            ))}
          {selectedId && shapes.find((s) => s.id === selectedId) && (
            <path d={shapes.find((s) => s.id === selectedId)?.d} fill="none" stroke="#0F1217" strokeWidth={2.5} strokeLinejoin="round" />
          )}
          {epicentre && (
            <g aria-hidden="true">
              <circle cx={epicentre.x} cy={epicentre.y} r={14} fill="none" stroke="#0F1217" strokeWidth={1.5} strokeDasharray="3 3" />
              <circle cx={epicentre.x} cy={epicentre.y} r={4.5} fill="#0F1217" />
            </g>
          )}
          {shownOverlays
            .filter((o) => o.kind === 'points')
            .map((o) => (
              <g key={o.id} aria-hidden="true">
                {o.svg.map((pt, i) => (
                  <circle key={i} cx={pt.x} cy={pt.y} r={pt.r} fill="#FFFFFF" fillOpacity={0.85} stroke={o.colour} strokeWidth={1.4} />
                ))}
              </g>
            ))}
          {labels.map((l) => {
            const s = shapes.find((x) => x.id === l.id);
            if (!s) return null;
            return (
              <text
                key={l.id}
                x={s.centroid[0]}
                y={s.centroid[1]}
                textAnchor="middle"
                fontSize={11}
                fontWeight={600}
                fill="#0F1217"
                stroke="#FFFFFF"
                strokeWidth={3}
                paintOrder="stroke"
                aria-hidden="true"
                style={{ fontFamily: 'var(--font-sans)' }}
              >
                {l.text}
              </text>
            );
          })}
        </svg>
        <div ref={glRef} className={styles.gl} />
      </div>
    </div>
  );
}

function overlayLayerIds(o: MapOverlay): string[] {
  return o.kind === 'areas' ? [`ov-${o.id}-fill`, `ov-${o.id}-line`] : [`ov-${o.id}-ring`];
}

/** Overlay layers go under the district outlines' hover line, above the fills. */
function addOverlays(map: MapLibreMap, overlays: MapOverlay[], hidden: string[]): void {
  for (const o of overlays) {
    const source = `ov-${o.id}`;
    if (map.getSource(source)) continue;
    map.addSource(source, { type: 'geojson', data: o.geojson as unknown as GeoJSONSourceSpecification['data'] });
    const visibility = hidden.includes(o.id) ? 'none' : 'visible';
    if (o.kind === 'areas') {
      map.addLayer({ id: `ov-${o.id}-fill`, type: 'fill', source, layout: { visibility }, paint: { 'fill-color': o.colour, 'fill-opacity': 0.55 } }, 'edge');
      map.addLayer({ id: `ov-${o.id}-line`, type: 'line', source, layout: { visibility }, paint: { 'line-color': o.colour, 'line-width': 0.8 } }, 'edge');
    } else {
      map.addLayer({
        id: `ov-${o.id}-ring`,
        type: 'circle',
        source,
        layout: { visibility },
        paint: {
          'circle-radius': ['coalesce', ['get', 'r'], 3],
          'circle-color': '#FFFFFF',
          'circle-opacity': 0.85,
          'circle-stroke-color': o.colour,
          'circle-stroke-width': 1.4,
        },
      });
    }
  }
}

function applyFills(map: MapLibreMap, mode: MapMode | undefined, noneFill: string): void {
  if (!mode || !map.getLayer('fill')) return;
  const entries = Object.entries(mode.fills);
  if (!entries.length) {
    map.setPaintProperty('fill', 'fill-color', noneFill);
    return;
  }
  const expr: unknown[] = ['match', ['get', 'pcode']];
  for (const [pcode, colour] of entries) expr.push(pcode, colour);
  expr.push(noneFill);
  map.setPaintProperty('fill', 'fill-color', expr as never);
}
