// Displacement in one district (design/NEW_SCREENS.md "Displacement", 2026-11-21): every IOM round,
// how IOM's district became this one, and the sources. Never added to the ledger figures.
import type { Metadata } from 'next';
import Link from 'next/link';
import { DisplacementDistrictSection } from '@/components/context/Displacement';
import styles from '@/components/district/District.module.css';
import { Unavailable } from '@/components/states/Unavailable';
import { publicGetOptional, publicGetOr404 } from '@/lib/api/server';
import type { DisplacementDistrict } from '@/lib/api/types';
import { fmt } from '@/lib/format';
import { safeLoad } from '@/lib/load';

export const revalidate = 300;

type Params = { pcode: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { pcode } = await params;
  const d = await publicGetOptional<DisplacementDistrict>(`/displacement/districts/${encodeURIComponent(pcode)}`);
  if (!d) return { title: 'Displacement' };
  return {
    title: `Displacement in ${d.district.name}`,
    description: `IOM DTM displacement figures for ${d.district.name}, ${d.district.provinceName}: people displaced, returned home and back from abroad, by year.`,
    alternates: { canonical: `/displacement/${d.district.pcode}` },
  };
}

export default async function DisplacementDistrictPage({ params }: { params: Promise<Params> }) {
  const { pcode } = await params;
  const loaded = await safeLoad(() => publicGetOr404<DisplacementDistrict>(`/displacement/districts/${encodeURIComponent(pcode)}`));
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const data = loaded.data;
  const d = data.district;

  return (
    <main id="main" className="page">
      <section className={styles.head}>
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/displacement">Displacement</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{d.name}</span>
        </nav>
        <div className={styles.titleBlock}>
          <h1 className={styles.h1}>Displacement in {d.name}</h1>
          <p className={styles.subtitle}>
            {d.provinceName} province · <span className="mono">{d.pcode}</span>
            {d.population ? ` · ${fmt(d.population)} people (2027 estimate)` : ''} ·{' '}
            <Link href={`/districts/${d.pcode}`}>District profile</Link>
          </p>
        </div>
      </section>
      <DisplacementDistrictSection data={data} compact={false} />
    </main>
  );
}
