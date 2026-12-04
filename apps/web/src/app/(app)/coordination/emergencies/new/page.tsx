// W13 · Declare an emergency (design/canvas/W13-DeclareEmergency.dc.html): hazard-feed
// suggestion, what happened, where (map + district list), first damage figures, tracked items.
import type { Metadata } from 'next';
import { authedGetOptional, publicGet, publicGetOptional } from '@/lib/api/server';
import type { HazardSuggestion, Item, OrgRef, Paged } from '@/lib/api/types';
import { distanceKm, projectFeatures, type GeoCollection } from '@/lib/geo';
import { DeclareForm, type DistrictOption, type MapData } from './DeclareForm';

export const metadata: Metadata = { title: 'Declare an emergency' };

type AdminDistrict = {
  pcode: string;
  name: string;
  provincePcode: string;
  provinceName: string;
  population: number;
  households: number | null;
  centreLon: number | null;
  centreLat: number | null;
};

/** Provinces drawn on the map: those with a district centre within this distance of the epicentre. */
const MAP_RADIUS_KM = 140;
const MAP_WIDTH = 640;

export default async function DeclarePage() {
  const [suggestions, districts, leads, items] = await Promise.all([
    authedGetOptional<HazardSuggestion[] | { items: HazardSuggestion[] }>('/hazard-feed/suggestions'),
    publicGet<{ items: AdminDistrict[] }>('/admin/districts'),
    publicGetOptional<Paged<OrgRef>>('/organisations?type=coordination&limit=50'),
    publicGet<{ items: Item[] }>('/items'),
  ]);
  const list = Array.isArray(suggestions) ? suggestions : (suggestions?.items ?? []);
  const alert = [...list].sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;

  const options: DistrictOption[] = districts.items
    .map((d) => ({
      pcode: d.pcode,
      name: d.name,
      province: d.provinceName,
      provincePcode: d.provincePcode,
      population: d.population,
      lon: d.centreLon,
      lat: d.centreLat,
    }))
    .sort((a, b) => a.province.localeCompare(b.province) || a.name.localeCompare(b.name));

  let map: MapData | null = null;
  if (alert) {
    const near = new Set(
      options
        .filter((d) => d.lon != null && d.lat != null && distanceKm({ lon: d.lon, lat: d.lat }, alert) <= MAP_RADIUS_KM)
        .map((d) => d.provincePcode),
    );
    const geos = await Promise.all([...near].map((p) => publicGetOptional<GeoCollection>(`/geo/districts.geojson?province=${encodeURIComponent(p)}`)));
    const features = geos.flatMap((g) => g?.features ?? []);
    if (features.length) {
      const p = projectFeatures({ type: 'FeatureCollection', features }, MAP_WIDTH);
      const [ex, ey] = p.project(alert.lon, alert.lat);
      map = {
        width: p.width,
        height: p.height,
        shapes: p.shapes.map((s) => ({ id: s.id, d: s.d, name: s.name })),
        epicentre: { x: ex, y: ey },
      };
    }
  }

  return (
    <DeclareForm
      alert={alert}
      districts={options}
      leads={(leads?.items ?? []).map((o) => ({ id: o.id, name: o.name }))}
      items={items.items.filter((i) => i.status !== 'draft')}
      map={map}
    />
  );
}
