// Labels and grouping for the context blocks from public data (needs, facilities, 3W, UNOSAT).
import type { DamageCounts, DistrictNeeds, EmergencyDetail, NeedsSector, OrgPresence } from './api/types';
import { isUnrecorded } from './gap';

const QUARTER_MONTHS = ['Jan–Mar', 'Apr–Jun', 'Jul–Sep', 'Oct–Dec'];

/** "2026Q2" → "Apr–Jun 2026". Anything else is returned as it came. */
export function quarterLabel(q: string | null | undefined): string {
  const m = /^(\d{4})Q([1-4])$/.exec(q ?? '');
  return m ? `${QUARTER_MONTHS[Number(m[2]) - 1]} ${m[1]}` : (q ?? '');
}

const SEVERITY = ['none or minimal', 'stressed', 'severe', 'extreme', 'catastrophic'];

/** JIAF severity phase: 4 → "Phase 4, extreme". */
export function severityLabel(n: number | null | undefined): string {
  if (!n || n < 1 || n > 5) return '—';
  return `Phase ${n}, ${SEVERITY[n - 1]}`;
}

/** Phases 4 and 5 are drawn in the alert text colour. */
export const isSevere = (n: number | null | undefined): boolean => (n ?? 0) >= 4;

export const NEEDS_SECTOR_LABEL: Record<NeedsSector, string> = {
  cccm: 'Camps and sites',
  education: 'Education',
  food_security: 'Food security',
  health: 'Health',
  nutrition: 'Nutrition',
  protection: 'Protection',
  shelter: 'Shelter',
  wash: 'Water, sanitation and hygiene',
};

/** How a pre-2026 figure became this district's, or null when nothing changed. */
export function needsBasisNote(needs: Pick<DistrictNeeds, 'basis' | 'sourcePcodes'>): string | null {
  const codes = needs.sourcePcodes.join(' and ');
  if (needs.basis === 'split') return `Figure for pre-2026 district ${codes}, shared out by 2027 population.`;
  if (needs.basis === 'merged') return `Pre-2026 districts ${codes} added up.`;
  return null;
}

/** People in need as a share of the population, rounded down; null without both figures. */
export function needShare(peopleInNeed: number | null | undefined, population: number | null | undefined): number | null {
  if (!peopleInNeed || !population || population <= 0) return null;
  return Math.min(100, Math.floor((100 * peopleInNeed) / population));
}

export interface ProvincePresence {
  province: string;
  districts: { pcode: string; name: string; sectors: string[]; lastQuarter: string; shared: boolean }[];
  sectors: string[];
  lastQuarter: string;
}

/** 3W presence grouped by province (A–Z), districts A–Z inside each. */
export function presenceByProvince(districts: OrgPresence['districts']): ProvincePresence[] {
  const by = new Map<string, ProvincePresence>();
  for (const d of districts) {
    const p = by.get(d.provinceName) ?? { province: d.provinceName, districts: [], sectors: [], lastQuarter: d.lastQuarter };
    p.districts.push({ pcode: d.pcode, name: d.name, sectors: d.sectors, lastQuarter: d.lastQuarter, shared: d.shared });
    p.sectors = [...new Set([...p.sectors, ...d.sectors])].sort();
    if (d.lastQuarter > p.lastQuarter) p.lastQuarter = d.lastQuarter;
    by.set(d.provinceName, p);
  }
  return [...by.values()]
    .map((p) => ({ ...p, districts: [...p.districts].sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.province.localeCompare(b.province));
}

export const damageTotal = (c: DamageCounts): number => c.destroyed + c.severe + c.moderate + c.possible + c.damaged;

/** Nothing delivered or promised in the ledger for this emergency (lib/gap isUnrecorded). */
export function ledgerIsEmpty(e: Pick<EmergencyDetail, 'totals'>): boolean {
  return isUnrecorded(e.totals);
}
