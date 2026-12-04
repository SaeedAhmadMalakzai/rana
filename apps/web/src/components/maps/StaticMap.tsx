// Server-rendered map drawn from the API's GeoJSON: no tiles, no JavaScript.
import { compactPath, projectFeatures, type GeoCollection } from '@/lib/geo';
import { MAP_NONE } from '@/lib/palette';

export interface MapLabel {
  id: string;
  text: string;
}

interface StaticMapProps {
  geo: GeoCollection;
  /** Fill colour per feature id; features without one get `noneFill`. */
  fills: Record<string, string>;
  noneFill?: string;
  width?: number;
  edge?: string;
  edgeWidth?: number;
  labels?: MapLabel[];
  epicentre?: { lon: number; lat: number } | null;
  /** Ids of features the frame should fit (defaults to all). */
  fitIds?: string[];
  /** Feature id to outline in ink (locator maps). */
  highlightId?: string;
  idKey?: string;
  alt: string;
  className?: string;
  /** Whole-pixel relative paths (lib/geo compactPath): about a third of the bytes, for country-scale maps (22 Nov 2026, later). */
  compact?: boolean;
}

export function StaticMap({
  geo,
  fills,
  noneFill = MAP_NONE,
  width = 720,
  edge = '#FFFFFF',
  edgeWidth = 1.2,
  labels = [],
  epicentre,
  fitIds,
  highlightId,
  idKey = 'pcode',
  alt,
  className,
  compact = false,
}: StaticMapProps) {
  const fitTo = fitIds?.length
    ? geo.features.filter((f) => fitIds.includes(String(f.properties?.[idKey] ?? '')))
    : undefined;
  const p = projectFeatures(geo, width, { fitTo, idKey });
  const epi = epicentre ? p.project(epicentre.lon, epicentre.lat) : null;
  if (compact) {
    const d = new Map(geo.features.map((f) => [String(f.properties?.[idKey] ?? ''), compactPath(f.geometry, p.project)]));
    for (const s of p.shapes) s.d = d.get(s.id) || s.d;
  }
  const byId = new Map(p.shapes.map((s) => [s.id, s]));
  const highlight = highlightId ? byId.get(highlightId) : undefined;
  return (
    <svg
      viewBox={`0 0 ${p.width} ${p.height}`}
      width="100%"
      role="img"
      aria-label={alt}
      className={className}
      style={{ display: 'block', height: 'auto' }}
      preserveAspectRatio="xMidYMid meet"
    >
      <rect width="100%" height="100%" fill="#FFFFFF" />
      {p.shapes.map((s) => (
        <path key={s.id || s.d.slice(0, 24)} d={s.d} fill={fills[s.id] ?? noneFill} stroke={edge} strokeWidth={edgeWidth} strokeLinejoin="round" />
      ))}
      {highlight && <path d={highlight.d} fill="none" stroke="#0F1217" strokeWidth={2} strokeLinejoin="round" />}
      {epi && (
        <g aria-hidden="true">
          <circle cx={epi[0]} cy={epi[1]} r={14} fill="none" stroke="#0F1217" strokeWidth={1.5} strokeDasharray="3 3" />
          <circle cx={epi[0]} cy={epi[1]} r={4.5} fill="#0F1217" />
        </g>
      )}
      {labels.map((l) => {
        const s = byId.get(l.id);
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
            style={{ fontFamily: 'var(--font-sans)' }}
            aria-hidden="true"
          >
            {l.text}
          </text>
        );
      })}
    </svg>
  );
}
