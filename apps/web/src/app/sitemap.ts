import type { MetadataRoute } from 'next';
import { publicGetOptional } from '@/lib/api/server';
import type { EmergencySummary, GridResponse, OrgListRow, Paged } from '@/lib/api/types';
import { SITE_URL } from '@/lib/config';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const fixed = ['', '/emergencies', '/map', '/incidents', '/risk', '/displacement', '/organisations', '/funding', '/data', '/privacy'].map((p) => ({
    url: `${SITE_URL}${p}`,
    changeFrequency: 'hourly' as const,
  }));
  const [emergencies, orgs] = await Promise.all([
    publicGetOptional<{ items: EmergencySummary[] }>('/emergencies'),
    publicGetOptional<Paged<OrgListRow>>('/organisations?status=verified&limit=200'),
  ]);
  const out: MetadataRoute.Sitemap = [...fixed];
  for (const e of emergencies?.items ?? []) {
    out.push({ url: `${SITE_URL}/emergencies/${e.slug}`, lastModified: e.updatedAt, changeFrequency: 'hourly' });
    const grid = await publicGetOptional<GridResponse>(`/emergencies/${e.slug}/grid`);
    for (const row of grid?.rows ?? []) {
      out.push({ url: `${SITE_URL}/emergencies/${e.slug}/districts/${row.districtPcode}`, changeFrequency: 'hourly' });
    }
  }
  for (const o of orgs?.items ?? []) out.push({ url: `${SITE_URL}/organisations/${o.slug}`, changeFrequency: 'daily' });
  return out;
}
