'use client';
// FLIP reorder (22 Nov 2026, later): after a sort, every row that changed place slides from where it
// was (transform only, so nothing around it moves). Rows carry data-flip="<key>". With "reduce
// motion" the rows simply appear in their new order. A sort during a running slide first cancels the
// slides it started, so rows are measured where the layout puts them, not part-way (review item 7).
import { useLayoutEffect, useRef } from 'react';
import { flipDelay, flipOffsets } from '@/lib/flip';

const DURATION_MS = 420;
const EASE = 'cubic-bezier(0.22, 0.8, 0.3, 1)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Plays a FLIP whenever `order` (the row keys, joined) changes. */
export function useFlip(ref: React.RefObject<HTMLElement | null>, order: string): void {
  const last = useRef<Map<string, number>>(new Map());
  const running = useRef<Animation[]>([]);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    for (const a of running.current) a.cancel();
    running.current = [];
    const base = box.getBoundingClientRect().top;
    const rows = Array.from(box.querySelectorAll<HTMLElement>('[data-flip]'));
    const now = new Map<string, number>();
    for (const el of rows) now.set(el.dataset.flip ?? '', el.getBoundingClientRect().top - base);
    if (last.current.size && !prefersReducedMotion() && 'animate' in Element.prototype) {
      const offsets = flipOffsets(last.current, now);
      let i = 0;
      for (const el of rows) {
        const dy = offsets.get(el.dataset.flip ?? '');
        if (!dy) continue;
        running.current.push(
          el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
            duration: DURATION_MS,
            delay: flipDelay(i++, offsets.size),
            easing: EASE,
            fill: 'backwards',
          }),
        );
      }
    }
    last.current = now;
  }, [ref, order]);
}
