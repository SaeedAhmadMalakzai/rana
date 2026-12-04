// Public site header, direction B (3 Dec 2026): Rana's symbol and name, four sections, search, and
// "For organisations" as a text link. Search works without JavaScript; with it, suggestions open from
// two letters (W18).
import Link from 'next/link';
import { HeaderSearch } from './HeaderSearch';
import { Mark } from './Mark';
import { PhoneMenu } from './PhoneMenu';
import { PublicNav } from './PublicNav';
import { Wordmark } from './Wordmark';
import styles from './PublicHeader.module.css';

export function PublicHeader() {
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link href="/" className={styles.brand} aria-label="Rana, home">
          <Mark size={28} animate />
          <Wordmark />
        </Link>
        <PublicNav />
        <HeaderSearch />
        <Link href="/sign-in" className={styles.signIn}>
          For organisations
        </Link>
        <PhoneMenu />
      </div>
    </header>
  );
}
