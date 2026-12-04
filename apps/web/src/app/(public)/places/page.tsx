// Places (3 Dec 2026, direction B): every province with what happened there since 2012 and the people in
// need, and every district under it, each opening its district page. Found by search or by the list.
import type { Metadata } from 'next';
import Link from 'next/link';
import { Unavailable } from '@/components/states/Unavailable';
import { publicGet, publicGetOptional } from '@/lib/api/server';
import type { ContextDistricts, IncidentsStats } from '@/lib/api/types';
import { fmt } from '@/lib/format';
import { provinceValues, topProvinces } from '@/lib/home';
import { safeLoad } from '@/lib/load';
import { OpenFromHash } from './OpenFromHash';
import styles from './places.module.css';

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Places',
  description: 'Every province and district of Afghanistan: disasters recorded since 2012, people killed, homes destroyed and people in need.',
  alternates: { canonical: '/places' },
};

const FROM_YEAR = 2012;

export default async function PlacesPage() {
  const loaded = await safeLoad(async () => {
    const [stats, context] = await Promise.all([
      publicGet<IncidentsStats>(`/incidents/stats?from=${FROM_YEAR}-01-01&bucket=year`),
      publicGetOptional<ContextDistricts>('/context/districts'),
    ]);
    return { stats, context };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { stats, context } = loaded.data;
  const districts = context?.items ?? [];
  const provinces = provinceValues(stats.byProvince, districts);
  const top = topProvinces(stats.byProvince, FROM_YEAR, 3);
  const byProvince = new Map<string, typeof districts>();
  for (const d of districts) byProvince.set(d.provincePcode, [...(byProvince.get(d.provincePcode) ?? []), d]);
  const needsYear = context?.needsYear ?? null;

  return (
    <main id="main" className={styles.page}>
      <h1 className={styles.h1}>Places</h1>
      <p className={styles.lead}>
        {fmt(provinces.length)} provinces and {fmt(districts.length)} districts. {top.sentence} Open a province to see its districts, or
        search for a district or village.
      </p>
      <form action="/search" method="get" role="search" className={styles.search}>
        <label htmlFor="places-q" className="sr-only">
          District, village or organisation
        </label>
        <input id="places-q" type="search" name="q" placeholder="District, village or organisation" className={styles.input} maxLength={60} />
        <button type="submit" className={styles.submit}>
          Search
        </button>
      </form>

      <div className={styles.head} aria-hidden="true">
        <span>Province</span>
        <span>Disasters since {FROM_YEAR}</span>
        <span>People killed</span>
        <span>Homes destroyed</span>
        <span>{needsYear ? `People in need, ${needsYear}` : 'People in need'}</span>
      </div>
      <OpenFromHash />
      {provinces.map((p) => {
        const list = (byProvince.get(p.pcode) ?? []).sort((a, b) => a.name.localeCompare(b.name));
        return (
          <details key={p.pcode} id={p.pcode} className={styles.province}>
            <summary className={styles.summary}>
              <span className={styles.name}>{p.name}</span>
              <span className={styles.cell}>
                <span className={styles.cellLabel}>Disasters since {FROM_YEAR} </span>
                {fmt(p.incidents)}
              </span>
              <span className={styles.cell}>
                <span className={styles.cellLabel}>People killed </span>
                {fmt(p.killed)}
              </span>
              <span className={styles.cell}>
                <span className={styles.cellLabel}>Homes destroyed </span>
                {fmt(p.homes)}
              </span>
              <span className={styles.cell}>
                <span className={styles.cellLabel}>People in need </span>
                {p.peopleInNeed === null ? 'no figure' : fmt(p.peopleInNeed)}
              </span>
            </summary>
            <ul className={styles.districts}>
              {list.map((d) => (
                <li key={d.pcode}>
                  <Link href={`/districts/${d.pcode}`}>{d.name}</Link>
                  <span className={styles.districtFacts}>
                    {d.population ? `${fmt(d.population)} people` : 'population not known'}
                    {d.needs?.peopleInNeed ? `, ${fmt(d.needs.peopleInNeed)} in need` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
      <p className={styles.note}>
        Disasters, deaths and homes: OCHA Afghanistan incident records, counted as recorded. People in need: Humanitarian Needs Overview
        {needsYear ? ` ${needsYear}` : ''} (JIAF), added up from the province’s districts. Population: OCHA COD-PS. The two come from
        different sources and years, so a district can show more people in need than people living there.
      </p>
    </main>
  );
}
