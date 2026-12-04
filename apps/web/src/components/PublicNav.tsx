'use client';
// Main navigation links; marks the current section.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PUBLIC_LINKS, activeSection } from '@/lib/nav';
import styles from './PublicHeader.module.css';

export function PublicNav() {
  const active = activeSection(usePathname() ?? '/');
  return (
    <nav aria-label="Main" className={styles.nav}>
      {PUBLIC_LINKS.map((l) => (
        <Link
          key={l.id}
          href={l.href}
          className={styles.link}
          aria-current={l.id === active ? 'page' : undefined}
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
