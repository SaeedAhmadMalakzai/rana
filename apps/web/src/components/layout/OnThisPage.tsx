'use client';
// "On this page" (22 Nov 2026, later): the sections of a long page as plain anchor links under its
// title, in the order they appear. Works without JavaScript; with it, the section being read is
// marked (aria-current="location"). Sections listed here carry the same id.
import { useEffect, useState } from 'react';

export interface PageSection {
  id: string;
  label: string;
}

export function OnThisPage({ sections }: { sections: PageSection[] }) {
  const [current, setCurrent] = useState<string | null>(null);
  const ids = sections.map((s) => s.id).join('|');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const els = ids
      .split('|')
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => !!el);
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const first = els.find((el) => seen.get(el.id));
        if (first) setCurrent(first.id);
      },
      // The band a little below the top of the screen, where a reader's eye is.
      { rootMargin: '-15% 0px -60% 0px' },
    );
    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, [ids]);

  if (sections.length < 2) return null;
  return (
    <nav aria-label="On this page" className="on-page">
      <span className="on-page-title" aria-hidden="true">
        ON THIS PAGE
      </span>
      <ul>
        {sections.map((s) => (
          <li key={s.id}>
            <a href={`#${s.id}`} aria-current={current === s.id ? 'location' : undefined}>
              {s.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
