'use client';
// Opens the province named in the address (/places#AF15), from the home page map's "Open Kunar" link
// or a shared link, and scrolls to it. Without JavaScript the list still works by hand.
import { useEffect } from 'react';

function openFromHash() {
  const id = decodeURIComponent(window.location.hash.slice(1));
  if (!/^AF\d{2}$/.test(id)) return;
  const el = document.getElementById(id);
  if (el instanceof HTMLDetailsElement) {
    el.open = true;
    el.scrollIntoView({ block: 'start' });
  }
}

export function OpenFromHash() {
  useEffect(() => {
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
  }, []);
  return null;
}
