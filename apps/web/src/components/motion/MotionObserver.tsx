'use client';
// Gentle reveal on scroll (22 Nov 2026). A section that is below the screen when the page opens
// fades up as it scrolls in, and its bars grow, its rows fade in one after another, its coverage
// cells fill in a wave, its lines draw and its rings fill (later pass). Whatever is
// on screen at first stays as it is, so nothing that can already be read moves.
//
// It runs on the Web Animations API (element.animate) and never changes an attribute or a class:
// sections streamed in later (Suspense) are not hydrated yet when they arrive, and React must find
// them exactly as the server sent them. Without JavaScript, or with "reduce motion", nothing runs.
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { INK, PAPER } from '@/lib/palette';

const SELECTOR = 'main .section, main [data-reveal]';
/** Starts a little before the section reaches the screen, so its first pixels never flash. */
const ROOT_MARGIN = '0px 0px 40px 0px';
const EASE = 'cubic-bezier(0.22, 0.8, 0.3, 1)';
/** Rows that fade in one after another; the rest come with the last of them. */
const STAGGERED_ROWS = 15;

function reveal(el: Element): void {
  el.animate(
    [
      { opacity: 0, transform: 'translateY(14px)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 560, easing: EASE },
  );
  for (const bar of el.querySelectorAll('.grow-x')) {
    bar.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 720, delay: 120, easing: EASE, fill: 'backwards' });
  }
  for (const bar of el.querySelectorAll('.grow-y')) {
    bar.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: 720, delay: 120, easing: EASE, fill: 'backwards' });
  }
  // Coverage cells fill in a wave from paper (ink text, so every number reads throughout).
  for (const cell of el.querySelectorAll<HTMLElement>('[data-wave]')) {
    const w = Number(cell.style.getPropertyValue('--w')) || 0;
    cell.animate([{ backgroundColor: PAPER, color: INK, offset: 0 }], { duration: 520, delay: 120 + w * 24, easing: EASE, fill: 'backwards' });
  }
  // Lines draw in from their start (a wipe); rings fill from empty (pathLength 100).
  for (const line of el.querySelectorAll('[data-draw]')) {
    line.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 900, delay: 120, easing: EASE, fill: 'backwards' });
  }
  for (const arc of el.querySelectorAll('[data-arc]')) {
    arc.animate([{ strokeDashoffset: 100, offset: 0 }], { duration: 900, delay: 120, easing: EASE, fill: 'backwards' });
  }
  for (const list of el.querySelectorAll('.fade-rows')) {
    Array.from(list.children).forEach((row, i) => {
      row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, delay: 80 + Math.min(i, STAGGERED_ROWS) * 28, easing: EASE, fill: 'backwards' });
    });
  }
}

export function MotionObserver() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || typeof window.matchMedia !== 'function' || !('animate' in Element.prototype)) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduce.matches) return;
    const watched = new WeakSet<Element>();
    /** Sections already reported once: the first report tells whether the section was on screen. */
    const placed = new WeakSet<Element>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const el = e.target;
          if (!placed.has(el)) {
            placed.add(el);
            // On screen (or above it) when first seen: never animated.
            if (e.isIntersecting || e.boundingClientRect.top < 0) io.unobserve(el);
            continue;
          }
          if (!e.isIntersecting) continue;
          io.unobserve(el);
          if (!reduce.matches) reveal(el);
        }
      },
      { rootMargin: ROOT_MARGIN },
    );
    const scan = () => {
      for (const el of document.querySelectorAll(SELECTOR)) {
        if (watched.has(el)) continue;
        watched.add(el);
        // A section inside another one comes in with it.
        if (el.parentElement?.closest(SELECTOR)) continue;
        io.observe(el);
      }
    };
    let frame = 0;
    const later = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        scan();
      });
    };
    scan();
    // Streamed sections (Suspense) and client-side page changes add sections later.
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [pathname]);

  return null;
}
