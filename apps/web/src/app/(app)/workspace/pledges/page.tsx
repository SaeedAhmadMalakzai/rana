// W09 · Promise items (design/canvas/W09-Pledge.dc.html).
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '@/components/workspace/form.module.css';
import { authedGet, getMeta, publicGet, publicGetOptional, referenceNow } from '@/lib/api/server';
import type { EmergencySummary, FundingView, GridResponse, Item, Me } from '@/lib/api/types';
import { kabulToday } from '@/lib/format';
import { PledgeForm } from './PledgeForm';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Promise items' };

type Search = { emergency?: string; district?: string; item?: string };

export default async function PledgePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const [me, list, itemsRes, meta] = await Promise.all([
    authedGet<Me>('/me'),
    publicGet<{ items: EmergencySummary[] }>('/emergencies'),
    publicGet<{ items: Item[] }>('/items'),
    getMeta(),
  ]);
  const open = list.items.filter((e) => e.status !== 'closed');
  const emergency = open.find((e) => e.slug === sp.emergency) ?? open[0] ?? null;
  const [grid, funding] = emergency
    ? await Promise.all([
        publicGet<GridResponse>(`/emergencies/${encodeURIComponent(emergency.slug)}/grid`),
        publicGetOptional<FundingView>(`/emergencies/${encodeURIComponent(emergency.slug)}/funding`),
      ])
    : [null, null];
  const orgName = me.org?.name ?? '';
  const grants = (funding?.flows ?? [])
    .filter((f) => orgName && f.recipient.toLowerCase().includes(orgName.toLowerCase()))
    .map((f) => `${f.donor} · ${f.id}`);

  return (
    <>
      <div className={styles.headText}>
        <div className={styles.crumbs}>
          <Link href="/workspace">Workspace</Link> / Promises / New
        </div>
        <h1 className={styles.h1}>Promise items</h1>
        <p className={styles.lead}>
          A promise tells everyone what you will deliver and when, so nobody else sends the same thing to the same families. It shows on the public page as
          hatched blue until you report the delivery.
        </p>
      </div>
      {emergency && grid ? (
        <PledgeForm
          key={emergency.slug}
          emergencies={open.map((e) => ({ slug: e.slug, label: e.glide ? `${e.title} · ${e.glide}` : e.title }))}
          emergency={emergency.slug}
          grid={grid}
          items={itemsRes.items.filter((i) => i.inGrid)}
          orgId={me.org?.id ?? ''}
          orgName={orgName}
          grants={grants}
          today={kabulToday(referenceNow(meta))}
          initialDistrict={sp.district}
          initialItem={sp.item}
        />
      ) : (
        <p className="note">There is no active emergency to promise items for.</p>
      )}
    </>
  );
}
