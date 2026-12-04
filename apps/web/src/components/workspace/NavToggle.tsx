'use client';
// Phone width: the side menu folds behind a "Menu" button.
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import styles from './Workspace.module.css';

export function NavToggle() {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => {
    document.documentElement.toggleAttribute('data-menu-open', open);
  }, [open]);
  // Close after navigating.
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    setOpen(false);
  }
  return (
    <button type="button" className={styles.menuButton} aria-expanded={open} aria-controls="workspace-menu" onClick={() => setOpen((v) => !v)}>
      {open ? 'Close' : 'Menu'}
    </button>
  );
}
