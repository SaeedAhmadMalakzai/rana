'use client';
// The organisation block at the top of the side menu: opens Account settings and Sign out.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import styles from './Workspace.module.css';

export function OrgMenu({ orgMono, orgName, orgRole }: { orgMono: string; orgName: string; orgRole: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch('/bff/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      router.replace('/');
      router.refresh();
    }
  }

  return (
    <div ref={wrap} className={styles.orgWrap}>
      <button ref={button} type="button" className={styles.orgButton} aria-expanded={open} aria-controls="org-menu" onClick={() => setOpen((v) => !v)}>
        <span className={styles.orgMono} aria-hidden="true">
          {orgMono}
        </span>
        <span className={styles.orgText}>
          <span className={styles.orgName}>{orgName}</span>
          <span className={styles.orgRole}>{orgRole}</span>
        </span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m7 10 5-5 5 5M7 14l5 5 5-5" />
        </svg>
      </button>
      {open && (
        <div id="org-menu" className={styles.orgMenu}>
          <Link href="/account" onClick={() => setOpen(false)}>
            Account settings
          </Link>
          <button type="button" onClick={signOut} disabled={busy}>
            {busy ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      )}
    </div>
  );
}
