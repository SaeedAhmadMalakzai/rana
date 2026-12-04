// W11 · Bulk upload (design/canvas/W11-BulkUpload.dc.html).
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '@/components/workspace/form.module.css';
import { publicGet } from '@/lib/api/server';
import type { EmergencySummary, Item } from '@/lib/api/types';
import { BulkUpload } from './BulkUpload';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Bulk upload' };

export default async function BulkUploadPage({ searchParams }: { searchParams: Promise<{ emergency?: string }> }) {
  const sp = firstValues(await searchParams);
  const [items, active] = await Promise.all([
    publicGet<{ items: Item[] }>('/items'),
    publicGet<{ items: EmergencySummary[] }>('/emergencies?status=active'),
  ]);
  return (
    <>
      <div className={styles.headText}>
        <div className={styles.crumbs}>
          <Link href="/workspace">Workspace</Link> / Bulk upload
        </div>
        <h1 className={styles.h1}>Bulk upload</h1>
        <p className={styles.lead} style={{ maxWidth: 760 }}>
          Upload many distributions at once from your own spreadsheet. Nothing is published until every row passes the checks and you press Import.
        </p>
      </div>
      <BulkUpload
        items={items.items.map((i) => ({ code: i.code, name: i.name, icon: i.icon }))}
        emergencies={active.items.map((e) => ({ slug: e.slug, title: e.title }))}
        initialEmergency={sp.emergency}
      />
    </>
  );
}
