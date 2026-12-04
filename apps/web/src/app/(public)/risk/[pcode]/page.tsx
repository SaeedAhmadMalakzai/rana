// Risk in one district (design/NEW_SCREENS.md "Risk", 2026-11-21): every hazard and access measure,
// the country shares, INFORM for the country, how HeiGIT's district became this one, and the sources.
import type { Metadata } from 'next';
import Link from 'next/link';
import { RiskDistrictSection } from '@/components/context/Risk';
import styles from '@/components/district/District.module.css';
import { Unavailable } from '@/components/states/Unavailable';
import { publicGetOptional, publicGetOr404 } from '@/lib/api/server';
import type { RiskDistrict } from '@/lib/api/types';
import { fmt } from '@/lib/format';
import { safeLoad } from '@/lib/load';

export const revalidate = 300;

type Params = { pcode: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { pcode } = await params;
  const d = await publicGetOptional<RiskDistrict>(`/risk/districts/${encodeURIComponent(pcode)}`);
  if (!d) return { title: 'Risk' };
  return {
    title: `Risk in ${d.district.name}`,
    description: `Floods, earthquakes and distance to roads and hospitals in ${d.district.name}, ${d.district.provinceName}: HeiGIT and CLIMADA figures with sources.`,
    alternates: { canonical: `/risk/${d.district.pcode}` },
  };
}

export default async function RiskDistrictPage({ params }: { params: Promise<Params> }) {
  const { pcode } = await params;
  const loaded = await safeLoad(() => publicGetOr404<RiskDistrict>(`/risk/districts/${encodeURIComponent(pcode)}`));
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const data = loaded.data;
  const d = data.district;

  return (
    <main id="main" className="page">
      <section className={styles.head}>
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/risk">Risk</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{d.name}</span>
        </nav>
        <div className={styles.titleBlock}>
          <h1 className={styles.h1}>Risk in {d.name}</h1>
          <p className={styles.subtitle}>
            {d.provinceName} province · <span className="mono">{d.pcode}</span>
            {d.population ? ` · ${fmt(d.population)} people (2027 estimate)` : ''} ·{' '}
            <Link href={`/districts/${d.pcode}`}>District profile</Link>
          </p>
        </div>
      </section>
      <RiskDistrictSection data={data} compact={false} />
    </main>
  );
}
