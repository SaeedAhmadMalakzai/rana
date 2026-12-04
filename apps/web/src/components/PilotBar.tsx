// Says once, on every public page, that this is the pilot (29 Nov 2026, owner request). One short line
// since 3 Dec 2026 (audit: it took three lines above the logo on a phone).
import Link from 'next/link';
import styles from './PilotBar.module.css';

export function PilotBar() {
  return (
    <aside className={styles.bar} aria-label="About this version">
      <p className={styles.inner}>
        Pilot. Public records only<span className={styles.long}>, and every figure names its source</span>.{' '}
        <Link href="/data#sources">
          Sources<span className={styles.long}> and dates</span>
        </Link>
      </p>
    </aside>
  );
}
