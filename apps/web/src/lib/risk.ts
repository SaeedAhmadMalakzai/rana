// Labels and wording for the hazard and risk context (HeiGIT, CLIMADA, INFORM), 2026-11-21.
// Risk is kept apart from events and the ledger figures: never the gap colours (tables in ink, the
// whole-country map in the magenta risk scale since 22 Nov 2026).
import type { DisplacementBasis, RiskSort } from './api/types';
import { fmt } from './format';

export const RISK_SORTS: { id: RiskSort; label: string }[] = [
  { id: 'flood_children', label: 'Children in flood areas' },
  { id: 'flood_share', label: 'Share of children in flood areas' },
  { id: 'flooded_area', label: 'Area flooded 2000–2018' },
  { id: 'shaking', label: 'Strongest past shaking' },
  { id: 'rural_access', label: 'Lowest rural road access' },
  { id: 'hospital_access', label: 'Lowest hospital access' },
];

/** INFORM classes, 1 to 5. */
const INFORM_CLASS = ['', 'very low', 'low', 'medium', 'high', 'very high'];

export function informClass(n: number): string {
  return INFORM_CLASS[n] ?? 'unknown';
}

/** "12.5%", or "—" when there is no figure. */
export function pctText(p: number | null): string {
  return p === null ? '—' : `${p.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

/** Flooded area: whole km² from 10 up, one decimal below, "none seen" for 0, "—" when missing. */
export function floodedText(km2: number | null): string {
  if (km2 === null) return '—';
  if (km2 === 0) return 'none seen';
  return km2 >= 10 ? fmt(Math.round(km2)) : km2.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** Modified Mercalli intensity as published (two decimals at most), "—" when missing. */
export function mmiText(mmi: number | null): string {
  return mmi === null ? '—' : mmi.toLocaleString('en', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
}

/** How HeiGIT's district became this one. */
export function riskBasisNote(basis: DisplacementBasis | null, sourcePcodes: string[]): string {
  const codes = sourcePcodes.join(', ');
  if (basis === 'split') return `HeiGIT figures: a share of its district ${codes}, which is now split, shared by 2027 population.`;
  if (basis === 'merged') return `HeiGIT figures: its districts ${codes} added up.`;
  if (basis === 'same') return `HeiGIT figures: its district ${codes}.`;
  return 'No HeiGIT figures for this district.';
}
