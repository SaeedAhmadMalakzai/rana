'use client';
// One tooltip pattern for every chart, grid and bar list (22 Nov 2026, later).
//
// - Mouse or pen: pointing at a mark shows its tip; the tip stays while the pointer moves onto it
//   (WCAG 1.4.13 "hoverable"), and hides a moment after the pointer leaves both.
// - Keyboard: focusing a mark shows its tip; Escape hides it without moving focus ("dismissible").
// - Touch: a tap shows the tip, a second tap on the same mark or a tap elsewhere hides it.
// - The tip is placed above its mark, or below when there is no room, and kept inside the chart
//   box (lib/tooltip.ts); a mark can name its point with data-tip-anchor (a column's bar top).
//   It is drawn only after it is measured, so it never jumps.
// - The tip has role="tooltip"; a mark that has no figures in its own label points at it with
//   aria-describedby (tipId) while it is shown.
//
// A mark carries `data-tip={key}` and spreads `marks` (the same handlers for every mark, so
// nothing that reads a ref runs while rendering); the component draws <TipBox> when `active`.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { placeTip, relativeBox, type TipPlace } from '@/lib/tooltip';
import styles from './Charts.module.css';

/** Time the tip waits after the pointer leaves, so it can be reached. */
const HIDE_DELAY_MS = 140;

type MarkEl = HTMLElement | SVGElement;

export interface TipMarkHandlers {
  onPointerEnter: (e: React.PointerEvent<MarkEl>) => void;
  onPointerLeave: (e: React.PointerEvent<MarkEl>) => void;
  onPointerDown: (e: React.PointerEvent<MarkEl>) => void;
  onClick: (e: React.MouseEvent<MarkEl>) => void;
  onFocus: (e: React.FocusEvent<MarkEl>) => void;
  onBlur: () => void;
}

export interface TipEvents {
  onPointerEnter: () => void;
  onPointerLeave: (e: React.PointerEvent<HTMLDivElement>) => void;
}

export interface Tip {
  /** Key of the mark whose tip is shown, or null. */
  active: string | null;
  /** Id of the tip element, for aria-describedby. */
  tipId: string;
  place: TipPlace | null;
  /** The box the tip is placed in (position: relative). */
  boxRef: React.RefObject<HTMLDivElement | null>;
  tipRef: React.RefObject<HTMLDivElement | null>;
  /** Handlers for every mark; the mark names itself with data-tip. */
  marks: TipMarkHandlers;
  /** Handlers for the tip itself (it stays while pointed at). */
  tipEvents: TipEvents;
  /** Shows the tip of a mark from code. */
  show: (key: string, el: Element) => void;
  hide: () => void;
}

const keyOf = (el: Element): string | null => el.getAttribute('data-tip');

export function useTip(): Tip {
  const tipId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<Element | null>(null);
  const activeRef = useRef<string | null>(null);
  const hideTimer = useRef<number>(0);
  const pointerType = useRef<string>('mouse');
  const pinned = useRef(false);
  const [active, setActive] = useState<string | null>(null);
  const [place, setPlace] = useState<TipPlace | null>(null);

  const cancelHide = useCallback(() => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = 0;
  }, []);

  const hide = useCallback(() => {
    cancelHide();
    pinned.current = false;
    anchorRef.current = null;
    activeRef.current = null;
    setActive(null);
    setPlace(null);
  }, [cancelHide]);

  const show = useCallback(
    (key: string, el: Element) => {
      cancelHide();
      anchorRef.current = el;
      activeRef.current = key;
      setActive(key);
    },
    [cancelHide],
  );

  const hideSoon = useCallback(() => {
    cancelHide();
    hideTimer.current = window.setTimeout(hide, HIDE_DELAY_MS);
  }, [cancelHide, hide]);

  // Measure after the tip's content is drawn, then place it.
  useLayoutEffect(() => {
    if (!active) return;
    const box = boxRef.current;
    const tip = tipRef.current;
    const a = anchorRef.current;
    if (!box || !tip || !a) return;
    const b = box.getBoundingClientRect();
    // A mark may name the point the tip belongs to (a column's bar top): a line at that element's top.
    const point = a.querySelector('[data-tip-anchor]');
    const r = (point ?? a).getBoundingClientRect();
    const at = point ? { left: r.left, top: r.top, width: r.width, height: 0 } : r;
    const next = placeTip(relativeBox(at, b), { width: tip.offsetWidth, height: tip.offsetHeight }, { width: b.width, height: b.height });
    setPlace((p) => (p && p.left === next.left && p.top === next.top && p.below === next.below ? p : next));
  }, [active]);

  // Escape hides; a tap or click outside the box hides; a resize hides (the place would be stale).
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hide();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) hide();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', hide);
    };
  }, [active, hide]);

  useEffect(() => cancelHide, [cancelHide]);

  // A key press means the next focus comes from the keyboard, also on a touch screen after a tap.
  useEffect(() => {
    const onKey = () => {
      pointerType.current = 'keyboard';
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const marks = useMemo<TipMarkHandlers>(
    () => ({
      onPointerEnter: (e) => {
        pointerType.current = e.pointerType;
        const key = keyOf(e.currentTarget);
        if (e.pointerType === 'touch' || !key) return;
        show(key, e.currentTarget);
      },
      onPointerLeave: (e) => {
        if (e.pointerType === 'touch' || pinned.current) return;
        hideSoon();
      },
      onPointerDown: (e) => {
        pointerType.current = e.pointerType;
      },
      onClick: (e) => {
        const key = keyOf(e.currentTarget);
        if (pointerType.current !== 'touch' || !key) return;
        if (activeRef.current === key && pinned.current) {
          hide();
          return;
        }
        pinned.current = true;
        show(key, e.currentTarget);
      },
      onFocus: (e) => {
        const key = keyOf(e.currentTarget);
        if (pointerType.current === 'touch' || !key) return;
        show(key, e.currentTarget);
      },
      onBlur: () => {
        if (!pinned.current) hideSoon();
      },
    }),
    [show, hide, hideSoon],
  );

  const tipEvents = useMemo<TipEvents>(
    () => ({
      onPointerEnter: cancelHide,
      onPointerLeave: (e) => {
        if (e.pointerType !== 'touch' && !pinned.current) hideSoon();
      },
    }),
    [cancelHide, hideSoon],
  );

  return { active, tipId, place, boxRef, tipRef, marks, tipEvents, show, hide };
}

interface TipBoxProps {
  ref: Ref<HTMLDivElement>;
  id: string;
  place: TipPlace | null;
  events: TipEvents;
  children: ReactNode;
}

/** The tip element; drawn hidden until it is measured and placed. */
export function TipBox({ ref, id, place, events, children }: TipBoxProps) {
  const style: CSSProperties = place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' };
  return (
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className={`${styles.tipBox}${place?.below ? ` ${styles.tipBelow}` : ''}`}
      style={style}
      onPointerEnter={events.onPointerEnter}
      onPointerLeave={events.onPointerLeave}
    >
      {children}
    </div>
  );
}

/** Arrow keys move focus between the marks of one chart (one tab stop per chart). */
export function rovingKey(e: React.KeyboardEvent, index: number, count: number, axis: 'x' | 'y' | 'both' = 'x'): number | null {
  const prev = axis === 'y' ? ['ArrowUp'] : axis === 'x' ? ['ArrowLeft'] : ['ArrowLeft', 'ArrowUp'];
  const next = axis === 'y' ? ['ArrowDown'] : axis === 'x' ? ['ArrowRight'] : ['ArrowRight', 'ArrowDown'];
  const rtl = typeof document !== 'undefined' && document.dir === 'rtl' && axis !== 'y';
  let to: number | null = null;
  if (prev.includes(e.key)) to = rtl ? index + 1 : index - 1;
  else if (next.includes(e.key)) to = rtl ? index - 1 : index + 1;
  else if (e.key === 'Home') to = 0;
  else if (e.key === 'End') to = count - 1;
  if (to === null) return null;
  e.preventDefault();
  return Math.max(0, Math.min(count - 1, to));
}
