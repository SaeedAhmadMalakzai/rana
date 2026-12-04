// W16 catalogue helpers: season wording, need-rule names and change summaries. Pure; unit tested.
import type { Item, NeedRule } from './api/types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const NEED_RULE_LABEL: Record<NeedRule, string> = {
  per_family: 'Affected family',
  per_person: 'Person affected',
  per_destroyed_home: 'Family whose home was destroyed',
  per_damaged_home: 'Family with a damaged home',
  per_destroyed_home_person: 'Person in a destroyed home',
  service: 'Service (not counted as a gap)',
};

function month(mmdd: string): string {
  const m = Number(mmdd.slice(0, 2));
  return MONTHS[m - 1] ?? mmdd;
}

/** "Jan–Mar" from { from: '01-01', to: '03-31' }. */
export function seasonRange(s: { from: string; to: string }): string {
  return `${month(s.from)}–${month(s.to)}`;
}

/** "All year", "Nov–Mar only" (zero outside the season) or "Higher Nov–Mar". */
export function seasonText(item: Pick<Item, 'needFactor' | 'season'>): string {
  const s = item.season?.[0];
  if (!s) return 'All year';
  if (item.needFactor === 0) return `${seasonRange(s)} only`;
  return s.needFactor > item.needFactor ? `Higher ${seasonRange(s)}` : `Lower ${seasonRange(s)}`;
}

const FIELD_LABEL: Record<string, string> = {
  name: 'Name',
  shortName: 'Short name',
  needRule: 'Counted per',
  needFactor: 'Quantity',
  standard: 'Standard',
  unitCostUsdCents: 'Unit cost',
  inGrid: 'In the grid',
  sortOrder: 'Order',
  status: 'Status',
  season: 'Season',
};

function seasonValue(v: unknown[]): string {
  if (v.length === 0) return 'all year';
  return v
    .map((s) => {
      if (!s || typeof s !== 'object' || !('from' in s) || !('to' in s)) return '';
      const r = s as { from: string; to: string; needFactor?: unknown };
      return `${seasonRange(r)}: ${String(r.needFactor ?? '')}`;
    })
    .filter(Boolean)
    .join('; ');
}

function valueText(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'none';
  if (field === 'needRule' && typeof v === 'string') return NEED_RULE_LABEL[v as NeedRule] ?? v;
  if (field === 'unitCostUsdCents' && typeof v === 'number') return `$${(v / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (field === 'inGrid' && typeof v === 'boolean') return v ? 'yes' : 'no';
  if (field === 'season' && Array.isArray(v)) return seasonValue(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** One line per changed field: "Quantity: 6". `before` adds "4 → 6" when the old value is known. */
export function changeLines(changes: Record<string, unknown>, before?: Partial<Item>): string[] {
  return Object.entries(changes)
    .filter(([k]) => k !== 'reason')
    .map(([k, v]) => {
      const label = FIELD_LABEL[k] ?? k;
      const old = before ? (before as Record<string, unknown>)[k] : undefined;
      return old !== undefined ? `${label}: ${valueText(k, old)} → ${valueText(k, v)}` : `${label}: ${valueText(k, v)}`;
    });
}
