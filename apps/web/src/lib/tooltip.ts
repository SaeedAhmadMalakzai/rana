// Where a chart's tip goes (22 Nov 2026, later): above its anchor when there is room, else below,
// centred on the anchor and kept inside the chart box. Pure, unit tested; the hook in
// components/charts/useTip.ts measures and calls it.

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface TipPlace {
  left: number;
  top: number;
  /** True when the tip sits under its anchor (no room above). */
  below: boolean;
}

/** Space between the anchor and the tip, in CSS pixels. */
export const TIP_GAP = 8;
/** Space kept between the tip and the edges of the box. */
export const TIP_EDGE = 4;

/**
 * The tip's top-left corner, relative to the box the anchor is measured in.
 * `bounds` is that box's size; a tip wider than the box is pinned to its start edge.
 */
export function placeTip(anchor: Box, tip: Size, bounds: Size, gap = TIP_GAP): TipPlace {
  const centre = anchor.left + anchor.width / 2;
  const maxLeft = Math.max(TIP_EDGE, bounds.width - tip.width - TIP_EDGE);
  const left = Math.round(Math.min(maxLeft, Math.max(TIP_EDGE, centre - tip.width / 2)));
  const above = anchor.top - gap - tip.height;
  // Above when it fits inside the box; otherwise below, unless below runs out further than above.
  const belowTop = anchor.top + anchor.height + gap;
  const fitsAbove = above >= 0;
  const fitsBelow = belowTop + tip.height <= bounds.height;
  const below = !fitsAbove && (fitsBelow || belowTop + tip.height - bounds.height < -above);
  return { left, top: Math.round(below ? belowTop : above), below };
}

/** A box relative to a container box (both from getBoundingClientRect). */
export function relativeBox(el: Box, container: Pick<Box, 'left' | 'top'>): Box {
  return { left: el.left - container.left, top: el.top - container.top, width: el.width, height: el.height };
}
