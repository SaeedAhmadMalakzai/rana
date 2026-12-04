// The colour set (22 Nov 2026, brighter palette). One source for TypeScript; the same values are the
// CSS tokens on :root in src/app/globals.css (a unit test keeps the two equal).
//
// Meanings, each with its own hue family so they never read as each other:
//   missing aid  = orange (the gap scale below),
//   delivered    = blue, promised = the same blue hatched,
//   flood areas  = water cyan,
//   risk         = magenta scale, displacement = jade scale, people in need = ink scale.
// Checked with WCAG contrast and simulated deuteranopia, protanopia and tritanopia: every scale gets
// darker step by step, so its steps stay apart without colour; risk and displacement fall on the
// blue or neutral side for red-green colour blindness, away from the orange of missing aid.

export const INK = '#0F1217';
export const PAPER = '#FFFFFF';
export const GRAPHITE = '#4B525C';
export const SLATE = '#646B75';
export const RULE = '#E4E6EA';
export const CHART_MID = '#8A9099';
export const CHART_LIGHT = '#C9CDD3';
export const TAG_GREY = '#F0F1F4';

/** Delivered: solid blue (5.2:1 on white). */
export const DELIVERED = '#2E5BFF';
export const DELIVERED_DARK = '#1A3BC7';
export const DELIVERED_LIGHT = '#A3B6FF';
/** Promised: the delivered blue hatched over this pale blue. */
export const PROMISED_PALE = '#CBD6FF';
/** "Covered" step of the gap scale (10 % missing or less). */
export const COVERED = '#DCE5FF';

/** Missing: vivid orange (3.1:1 on white, for the bars). */
export const MISSING = '#FF5A1F';
export const M10 = '#FFE2D1';
export const M25 = '#FFAE80';
export const M50 = '#FF6E2E';
export const M75 = '#CF3608';
/** Orange text on white or wash (4.9:1 or more). */
export const ORANGE_TEXT = '#C43C0A';

/** UNOSAT flood and mudflow areas: water cyan (3.4:1 on white). */
export const FLOOD = '#0096C7';

/** Areas without a value on the emergency maps (not affected, no need for the item). */
export const MAP_NONE = '#EEF0F3';

/** Five steps, lightest first, for the whole-country map. */
export type Ramp = readonly [string, string, string, string, string];

/** Hazard and access (HeiGIT, CLIMADA): magenta. */
export const RISK_RAMP: Ramp = ['#FCE8F6', '#F5B3E1', '#E066C0', '#B5208F', '#6C0F5A'];
/** Displacement (IOM): jade. */
export const DISPLACEMENT_RAMP: Ramp = ['#E6F7F0', '#9CDDC6', '#47BB96', '#12886A', '#0A5541'];
/** People in need (JIAF): ink, so need never reads as missing aid or as a hazard. */
export const NEED_RAMP: Ramp = ['#E8EBF0', '#C4C9D1', '#8F96A1', '#565E6B', '#1E2430'];
/** The gap scale on maps, lightest first: covered, then 10–25 %, 25–50 %, 50–75 %, over 75 % missing. */
export const GAP_RAMP: Ramp = [COVERED, M10, M25, M50, M75];

