// Explore (3 Dec 2026, direction B): the maps and record views that had their own menu entries (Gap map,
// By date, Risk, Displacement, Organisations, Funding), each under the question it answers. The yearly
// chart, with its province map and table, is on the home page.
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from './explore.module.css';

export const metadata: Metadata = {
  title: 'Explore',
  description: 'Maps and records of disasters, needs, risk, people moving, organisations and funding in Afghanistan, district by district.',
  alternates: { canonical: '/explore' },
};

const VIEWS = [
  {
    href: '/#q-years',
    q: 'How many disasters hit each year, and how many people died?',
    a: 'Every year since 2012 by hazard, with people killed and homes destroyed, as a chart, a province map or a table.',
  },
  {
    href: '/map?view=country',
    q: 'Where do people need help, district by district?',
    a: 'All 457 districts on one map. Switch the measure to people in need, flood and earthquake risk, or people moving.',
  },
  {
    href: '/incidents',
    q: 'What happened on a given day, month or year?',
    a: 'Every incident, earthquake and alert record for the period you pick, with totals and a CSV of the selection.',
  },
  {
    href: '/risk',
    q: 'Which districts are most exposed to floods and earthquakes?',
    a: 'Children in flood areas, access to a hospital and a road, and the strongest shaking, for every district.',
  },
  {
    href: '/displacement',
    q: 'Where are people arriving, and where are they returning?',
    a: 'People displaced inside Afghanistan, people returning home, and returns from abroad, district by district.',
  },
  {
    href: '/organisations',
    q: 'Who works where?',
    a: 'Organisations listed by OCHA as present in each province, and those that record deliveries here.',
  },
  {
    href: '/funding',
    q: 'How much money was reported for each emergency?',
    a: 'Funding reported to OCHA’s Financial Tracking Service, by emergency, plan and organisation.',
  },
];

export default function ExplorePage() {
  return (
    <main id="main" className={styles.page}>
      <h1 className={styles.h1}>Explore</h1>
      <p className={styles.lead}>Each view answers one question from public records. Every figure names its source, and the Data page has every table as CSV.</p>
      <ul className={styles.list}>
        {VIEWS.map((v) => (
          <li key={v.href} className={styles.row}>
            <h2 className={styles.q}>
              <Link href={v.href}>{v.q}</Link>
            </h2>
            <p className={styles.a}>{v.a}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
