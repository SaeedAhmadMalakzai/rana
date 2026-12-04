// W10 · Report a distribution (design/canvas/W10-ReportDistribution.dc.html).
import type { Metadata } from 'next';
import { authedGet, authedGetOptional, getMeta, publicGet, referenceNow } from '@/lib/api/server';
import type { EmergencySummary, GridResponse, Item, Me, Paged, PledgePublic } from '@/lib/api/types';
import { kabulToday } from '@/lib/format';
import { isOrgAdmin } from '@/lib/roles';
import { DistributionForm } from './DistributionForm';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Report a distribution' };

type Search = { emergency?: string; pledge?: string; item?: string; qty?: string };

export default async function ReportPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const [me, list, itemsRes, meta] = await Promise.all([
    authedGet<Me>('/me'),
    publicGet<{ items: EmergencySummary[] }>('/emergencies'),
    publicGet<{ items: Item[] }>('/items'),
    getMeta(),
  ]);
  const open = list.items.filter((e) => e.status !== 'closed');
  const pledges = await authedGetOptional<Paged<PledgePublic>>('/pledges?mine=true&status=open&limit=200');
  const fromPledge = pledges?.items.find((p) => p.id === sp.pledge) ?? null;
  const emergency = open.find((e) => e.slug === sp.emergency) ?? open[0] ?? null;
  if (!emergency) {
    return <p className="note">There is no active emergency to report against.</p>;
  }
  const grid = await publicGet<GridResponse>(`/emergencies/${encodeURIComponent(emergency.slug)}/grid`);
  const districts = new Set(grid.rows.map((r) => r.districtPcode));
  // The latest date an entry may carry: today on the application clock (the demo day with demo data).
  const today = kabulToday(referenceNow(meta));
  return (
    <DistributionForm
      key={emergency.slug}
      emergency={{ slug: emergency.slug, title: emergency.title, startedOn: emergency.startedOn }}
      emergencies={open.map((e) => ({ slug: e.slug, title: e.title }))}
      districts={grid.rows.map((r) => ({ pcode: r.districtPcode, name: r.districtName, provinceName: r.provinceName }))}
      items={itemsRes.items.filter((i) => i.status === 'approved' || i.inGrid)}
      pledges={(pledges?.items ?? []).filter((p) => districts.has(p.districtPcode))}
      fromPledge={fromPledge && districts.has(fromPledge.districtPcode) ? fromPledge : null}
      initialLine={sp.item && itemsRes.items.some((i) => i.code === sp.item) ? { itemCode: sp.item, qty: /^\d{1,7}$/.test(sp.qty ?? '') ? (sp.qty as string) : '' } : null}
      org={me.org ? { id: me.org.id, name: me.org.name } : null}
      canApproveOwn={isOrgAdmin(me)}
      today={today}
      defaultDate={today}
      maxUploadMb={meta?.maxUploadMb}
    />
  );
}
