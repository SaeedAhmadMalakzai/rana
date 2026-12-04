// District profile outside an emergency (W03 parts; the design has no separate board for it).
import type { Metadata } from 'next';
import Link from 'next/link';
import { Baseline, PastDisasters, baselineRows } from '@/components/district/DistrictParts';
import { DistrictPresenceSection, FacilitiesColumn, NeedsColumn } from '@/components/context/ContextParts';
import { DisplacementDistrictSection } from '@/components/context/Displacement';
import { OnThisPage, type PageSection } from '@/components/layout/OnThisPage';
import { RiskDistrictSection } from '@/components/context/Risk';
import styles from '@/components/district/District.module.css';
import { Unavailable } from '@/components/states/Unavailable';
import { getMeta, publicGetOptional, publicGetOr404, referenceNow } from '@/lib/api/server';
import type { DisplacementDistrict, DistrictProfile, RiskDistrict } from '@/lib/api/types';
import { dayNumber, fmt, fmtDate } from '@/lib/format';
import { emergencyStatusLabel } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import { regionLabel } from '@/lib/regions';

export const revalidate = 60;

type Params = { pcode: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { pcode } = await params;
  const d = await publicGetOptional<DistrictProfile>(`/districts/${encodeURIComponent(pcode)}`);
  if (!d) return { title: 'District' };
  return {
    title: `${d.name} district`,
    description: `Population, past disasters and current emergencies in ${d.name}, ${d.provinceName}.`,
    alternates: { canonical: `/districts/${d.pcode}` },
  };
}

export default async function DistrictProfilePage({ params }: { params: Promise<Params> }) {
  const { pcode } = await params;
  const loaded = await safeLoad(async () => {
    const [d, meta, displacement, risk] = await Promise.all([
      publicGetOr404<DistrictProfile>(`/districts/${encodeURIComponent(pcode)}`),
      getMeta(),
      publicGetOptional<DisplacementDistrict>(`/displacement/districts/${encodeURIComponent(pcode)}`),
      publicGetOptional<RiskDistrict>(`/risk/districts/${encodeURIComponent(pcode)}`),
    ]);
    return { d, meta, displacement, risk };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { d, meta, displacement, risk } = loaded.data;
  const now = referenceNow(meta);
  const region = regionLabel([d.pcode]);
  const sections: PageSection[] = [
    { id: 'baseline', label: 'Baseline and emergencies' },
    ...(d.needs || d.facilities ? [{ id: 'needs', label: 'Needs and facilities' }] : []),
    ...(d.presence ? [{ id: 'presence', label: 'Organisations' }] : []),
    ...(displacement && displacement.rounds.length > 0 ? [{ id: 'displacement', label: 'Displacement' }] : []),
    ...(risk ? [{ id: 'risk', label: 'Hazard and risk' }] : []),
    ...(d.incidentHistory.length || d.incidents?.length ? [{ id: 'past', label: 'Past disasters' }] : []),
  ];

  return (
    <main id="main" className="page">
      <section className={styles.head}>
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/">Gap map</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{d.name}</span>
        </nav>
        <div className={styles.titleBlock}>
          <h1 className={styles.h1}>{d.name} district</h1>
          <p className={styles.subtitle}>
            {d.provinceName} province{region ? ` · ${region}` : ''} · <span className="mono">{d.pcode}</span>
            {d.nameLocal ? (
              <>
                {' · '}
                <bdi dir="rtl">{d.nameLocal}</bdi>
              </>
            ) : null}
          </p>
        </div>
      </section>

      <OnThisPage sections={sections} />

      <section className={styles.pair} id="baseline">
        <Baseline title="Baseline" rows={baselineRows(d)} />
        <div className={styles.col}>
          <div className={styles.colHead}>
            <h2 className="h2-22">Emergencies here</h2>
          </div>
          {d.emergencies.length === 0 ? (
            <p className="caption">No emergency in the ledger affects {d.name} right now.</p>
          ) : (
            <ul className={styles.emList}>
              {d.emergencies.map((e) => (
                <li key={e.slug}>
                  <Link href={`/emergencies/${e.slug}/districts/${d.pcode}`} className={styles.orgName}>
                    {e.title}
                  </Link>
                  <span className={styles.orgWhat}>
                    {emergencyStatusLabel(e.status, dayNumber(e.startedOn, now)).label} · since {fmtDate(e.startedOn)} ·{' '}
                    {fmt(e.figures.families)} families across {fmt(e.districtCount)} districts
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {(d.needs || d.facilities) && (
        <section className={styles.pair} id="needs" aria-label="Needs and facilities">
          {d.needs && <NeedsColumn needs={d.needs} population={d.population} />}
          {d.facilities && <FacilitiesColumn facilities={d.facilities} />}
        </section>
      )}

      {d.presence && <DistrictPresenceSection presence={d.presence} name={d.name} />}

      {displacement && displacement.rounds.length > 0 && <DisplacementDistrictSection data={displacement} compact />}

      {risk && <RiskDistrictSection data={risk} compact />}

      <PastDisasters name={d.name} history={d.incidentHistory} incidents={d.incidents} />

      <footer className="page-footer">
        <span>
          Baseline: OCHA COD-PS. History: OCHA incident records. Boundaries: OCHA COD-AB 2026.
          {d.needs ? ' Needs: JIAF 2026.' : ''}
          {d.facilities ? ' Facilities: OpenStreetMap.' : ''}
          {d.presence ? ' Presence: OCHA 3W.' : ''}
          {displacement && displacement.rounds.length > 0 ? ' Displacement: IOM DTM.' : ''}
          {risk ? ' Risk: HeiGIT, CLIMADA, INFORM.' : ''}
        </span>
      </footer>
    </main>
  );
}
