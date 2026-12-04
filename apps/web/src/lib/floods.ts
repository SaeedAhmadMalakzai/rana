// UNOSAT flood and mudflow areas on the emergency page (2026-11-21).
import { FLOOD } from './palette';

/** Water cyan: not orange (missing), blue (delivered) or the promised hatch (palette.ts). */
export const FLOOD_COLOUR = FLOOD;

export const FLOOD_KIND_LABEL: Record<'flood' | 'mudflow', string> = {
  flood: 'Flood water',
  mudflow: 'Mudflow',
};

const KM2 = [
  { below: 10, digits: 2 },
  { below: 100, digits: 1 },
  { below: Infinity, digits: 0 },
] as const;

/** Square kilometres with fewer decimals as the area grows: 0.88, 18.0, 1,072. */
export function fmtKm2(km2: number): string {
  const { digits } = KM2.find((k) => Math.abs(km2) < k.below)!;
  return new Intl.NumberFormat('en', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(km2);
}
