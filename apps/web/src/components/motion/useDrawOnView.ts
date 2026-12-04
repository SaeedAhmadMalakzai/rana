'use client';
// Draws a chart the first time it scrolls into view (3 Dec 2026).
//
// 'idle'  as the server sent it: everything shows. It stays so without scripts, for anyone who has turned
//         motion off, and for a chart that is already on screen when the page wakes up (hiding it then
//         would make it blink).
// 'wait'  off screen: the bars are held at zero, out of sight, until the chart is reached.
// 'go'    reached: the bars draw once. Figures printed beside the bars are never hidden or animated.
// 'still' was on screen at the first look: left as it is.
//
// The element can come and go (a tab switch); a chart left waiting is watched again when it returns.
import { useEffect, useState } from 'react';

export type DrawState = 'idle' | 'wait' | 'go' | 'still';

/** How much of the chart must be on screen before it draws. */
const SHARE_IN_VIEW = 0.3;
/** A tall chart on a short screen draws once this many pixels of it show, whatever the share. */
const PX_IN_VIEW = 180;

export function useDrawOnView<T extends Element>(): [(el: T | null) => void, DrawState] {
  const [el, setEl] = useState<T | null>(null);
  const [state, setState] = useState<DrawState>('idle');

  useEffect(() => {
    if (!el || state === 'go' || state === 'still') return;
    if (typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        if (!e) return;
        if (state === 'idle') {
          setState(e.isIntersecting ? 'still' : 'wait');
          return;
        }
        if (e.isIntersecting && (e.intersectionRatio >= SHARE_IN_VIEW || e.intersectionRect.height >= PX_IN_VIEW)) {
          setState('go');
        }
      },
      { threshold: [0, 0.1, 0.2, SHARE_IN_VIEW, 0.5] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [el, state]);

  return [setEl, state];
}
