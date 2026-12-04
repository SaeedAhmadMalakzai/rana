// Public footer, direction B (3 Dec 2026): Rana's name and what it means, the sources, the newest record
// held from each source that is loaded automatically (GET /sources, since 29 Nov 2026), and the links,
// Privacy and account deletion included (the phone apps' store listings need both addresses).
import Link from 'next/link';
import { getSources } from '@/lib/api/server';
import { fmtDate } from '@/lib/format';
import { sourceById } from '@/lib/freshness';
import { Mark } from './Mark';
import { Wordmark } from './Wordmark';
import styles from './SiteFooter.module.css';

const DATED = [
  { id: 'ocha-incidents', label: 'incidents' },
  { id: 'usgs-earthquakes', label: 'earthquakes' },
  { id: 'fts-funding', label: 'funding' },
];

const LINKS = [
  { href: '/data', label: 'Data and API' },
  { href: '/data#sources', label: 'Sources and dates' },
  { href: '/data#method', label: 'How figures are counted' },
  { href: '/data#corrections', label: 'Corrections' },
  { href: '/sign-in', label: 'For organisations' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/account/delete', label: 'Delete an account' },
];

export async function SiteFooter() {
  const sources = await getSources();
  const dated = DATED.flatMap((d) => {
    const through = sourceById(sources, d.id)?.dataThrough;
    // A date is kept on one line: "1 Dec 2026", never "1" and "Dec 2026" on two.
    return through ? [`${d.label} to ${fmtDate(through).replace(/ /g, '\u00A0')}`] : [];
  });
  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <div className={styles.about}>
          <span className={styles.brand}>
            <Mark size={22} />
            <Wordmark compact />
          </span>
          <p>
            Pashto for “light”. Afghanistan disaster and aid data, a pilot built only on public records: OCHA, USGS, GDACS, IOM
            DTM, IDMC, HeiGIT, CLIMADA and FTS. Deliveries and promises are reported by organisations.
          </p>
          {dated.length > 0 && <p>Newest records: {dated.join(', ')}.</p>}
        </div>
        <nav aria-label="Footer" className={styles.links}>
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href}>
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
