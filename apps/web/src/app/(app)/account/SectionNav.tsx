'use client';
// W21 section pills: in-page links; the pill for the section in the URL hash is marked current.
import Link from 'next/link';
import { useSyncExternalStore } from 'react';

type Section = { id: string; label: string; href?: string };

function subscribe(cb: () => void): () => void {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function SectionNav({ sections }: { sections: Section[] }) {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => '',
  );
  const current = sections.some((s) => s.id === hash && !s.href) ? hash : sections[0]?.id;
  return (
    <nav aria-label="Settings sections" className="pill-group">
      {sections.map((s) => (
        <Link key={s.id} href={s.href ?? `#${s.id}`} className="pill pill-32" aria-current={!s.href && s.id === current ? 'true' : undefined}>
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
