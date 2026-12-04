'use client';
// Phone header (W23, below 760 px): a search link and a menu with the four sections and
// "For organisations". Escape or choosing a link closes it; focus returns to the button.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, useState } from 'react';
import { PUBLIC_LINKS, activeSection } from '@/lib/nav';
import styles from './PublicHeader.module.css';

export function PhoneMenu() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const active = activeSection(usePathname() ?? '/');

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  }

  return (
    <div
      className={styles.phoneActions}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          close(true);
        }
      }}
    >
      <Link href="/search" aria-label="Search" className={styles.phoneIcon}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13ZM15.5 15.5 20 20" />
        </svg>
      </Link>
      <button
        ref={button}
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls="phone-menu"
        className={styles.phoneIcon}
        onClick={() => setOpen((o) => !o)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>
      <nav id="phone-menu" aria-label="Main" className={styles.phoneMenu} hidden={!open}>
        <ul>
          {PUBLIC_LINKS.map((l) => (
            <li key={l.id}>
              <Link href={l.href} aria-current={l.id === active ? 'page' : undefined} onClick={() => close(false)}>
                {l.label}
              </Link>
            </li>
          ))}
          <li className={styles.phoneMenuSignIn}>
            <Link href="/sign-in" onClick={() => close(false)}>
              For organisations
            </Link>
          </li>
        </ul>
      </nav>
    </div>
  );
}
