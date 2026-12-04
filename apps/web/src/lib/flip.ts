// FLIP reorder (22 Nov 2026, later): rows that change place after a sort slide from where they were.
// First (positions before), Last (positions after), Invert (offset), Play (animate the offset to 0).
// Pure parts, unit tested; components/motion/useFlip.ts measures and plays.

/** Vertical offsets that put each row back where it was; rows that did not move, or are new, are left out. */
export function flipOffsets(before: Map<string, number>, after: Map<string, number>, minPx = 1): Map<string, number> {
  const out = new Map<string, number>();
  for (const [key, top] of after) {
    const was = before.get(key);
    if (was === undefined) continue;
    const dy = was - top;
    if (Math.abs(dy) >= minPx) out.set(key, dy);
  }
  return out;
}

/** Stagger for the n-th moving row, capped so the last one still ends within `maxMs`. */
export function flipDelay(index: number, count: number, maxMs = 160): number {
  if (count <= 1) return 0;
  return Math.round((Math.min(index, count - 1) * maxMs) / (count - 1));
}

/** Grid rows sorted by the gap of one item (most missing first), ties by families; null keeps the given order. */
export function sortByItemGap<T extends { families: number; districtName: string; cells: { itemCode: string; need: number; missing: number }[] }>(
  rows: T[],
  itemCode: string | null,
  dir: 'desc' | 'asc' = 'desc',
): T[] {
  if (!itemCode) return rows;
  const sign = dir === 'desc' ? -1 : 1;
  const missing = (r: T) => {
    const c = r.cells.find((x) => x.itemCode === itemCode);
    return c && c.need > 0 ? c.missing : null;
  };
  return [...rows].sort((a, b) => {
    const x = missing(a);
    const y = missing(b);
    if (x === null && y === null) return b.families - a.families || a.districtName.localeCompare(b.districtName);
    if (x === null) return 1;
    if (y === null) return -1;
    return sign * (x - y) || b.families - a.families || a.districtName.localeCompare(b.districtName);
  });
}
