'use client';
// A small chart whose bars draw the first time it is reached (3 Dec 2026). The page's styles decide what
// draws, keyed on data-draw; see useDrawOnView for the states. The chart is a picture of figures written
// next to it, so it is hidden from screen readers.
import type { ReactNode } from 'react';
import { useDrawOnView } from './useDrawOnView';

export function DrawOnView({ className, children }: { className?: string; children: ReactNode }) {
  const [ref, draw] = useDrawOnView<HTMLDivElement>();
  return (
    <div ref={ref} className={className} data-draw={draw} aria-hidden="true">
      {children}
    </div>
  );
}
