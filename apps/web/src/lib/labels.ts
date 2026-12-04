// Display labels for contract enums and the tag style each state uses (Foundations · Status tags).
import type { DistributionPublic, Hazard, Item, OrgType, PledgePublic } from './api/types';
import { fmt, fmtDayMonth } from './format';
import { quantityPhrase } from './gap';

export const HAZARD_LABEL: Record<Hazard, string> = {
  earthquake: 'Earthquake',
  flood: 'Flood',
  avalanche: 'Avalanche',
  landslide: 'Landslide',
  extreme_cold: 'Extreme cold',
  storm: 'Storm',
  drought: 'Drought',
  fire: 'Fire',
  extreme_heat: 'Extreme heat',
  pest: 'Pest',
  other: 'Other',
};

export const ORG_TYPE_LABEL: Record<OrgType, string> = {
  national_ngo: 'National NGO',
  international_ngo: 'International NGO',
  un_agency: 'UN agency',
  red_cross_red_crescent: 'Red Cross / Red Crescent',
  government: 'Government body',
  private_sector: 'Private sector',
  coordination: 'Coordination',
};

/** Order used in the join form (design/NEW_SCREENS.md rule 7). */
export const JOIN_ORG_TYPES: OrgType[] = [
  'national_ngo',
  'international_ngo',
  'un_agency',
  'red_cross_red_crescent',
  'government',
  'private_sector',
];

export type TagTone = 'blue' | 'promise' | 'alert' | 'grey' | 'outline' | 'l1' | 'l2' | 'l4' | 'needed';

export function tagClass(tone: TagTone, small = false): string {
  return `tag tag-${tone}${small ? ' tag-sm' : ''}`;
}

/** Evidence label for a public distribution (W02 feed tags). */
export function evidenceTag(d: Pick<DistributionPublic, 'level' | 'status'>): { label: string; tone: TagTone } {
  if (d.status === 'flagged') return { label: 'Disputed', tone: 'alert' };
  if (d.status === 'rejected') return { label: 'Rejected', tone: 'alert' };
  switch (d.level) {
    case 4:
      return { label: 'Third-party checked', tone: 'blue' };
    case 3:
      return { label: 'Signed list', tone: 'blue' };
    case 2:
      return { label: 'Photo + GPS', tone: 'blue' };
    default:
      return { label: 'Self-reported', tone: 'grey' };
  }
}

/** Lower-case evidence words for the home feed ("photo + GPS"). */
export function evidenceWords(level: number): string {
  return ['self-reported', 'self-reported', 'photo + GPS', 'signed list', 'third-party check'][level] ?? 'self-reported';
}

/** Status tag in "Our ledger" (W12). */
export function ledgerStatusTag(d: Pick<DistributionPublic, 'level' | 'status'>): { label: string; tone: TagTone } {
  switch (d.status) {
    case 'submitted':
      return { label: 'Submitted', tone: 'outline' };
    case 'flagged':
      return { label: 'Disputed', tone: 'alert' };
    case 'rejected':
      return { label: 'Rejected', tone: 'alert' };
    case 'pending_approval':
      return { label: 'Draft', tone: 'grey' };
    case 'withdrawn':
      return { label: 'Withdrawn', tone: 'grey' };
    default:
      if (d.level === 4) return { label: 'Verified L4', tone: 'l4' };
      if (d.level === 3) return { label: 'Verified L3', tone: 'blue' };
      if (d.level === 2) return { label: 'Verified L2', tone: 'l2' };
      return { label: 'Verified L1', tone: 'l1' };
  }
}

export function pledgeStatusTag(p: Pick<PledgePublic, 'status' | 'expectedBy'>, today: string): { label: string; tone: TagTone } {
  if (p.status === 'fulfilled') return { label: 'Delivered', tone: 'blue' };
  if (p.status === 'withdrawn') return { label: 'Withdrawn', tone: 'grey' };
  if (p.status === 'expired') return { label: 'Promise overdue', tone: 'alert' };
  if (p.expectedBy && p.expectedBy < today) return { label: 'Promise overdue', tone: 'alert' };
  return { label: p.expectedBy ? `Promise · due ${fmtDayMonth(p.expectedBy)}` : 'Promise', tone: 'promise' };
}

export type ItemLookup = Map<string, Item>;

export function itemMap(items: Item[]): ItemLookup {
  return new Map(items.map((i) => [i.code, i]));
}

/** "120 family tents and 480 blankets" for a distribution's lines. */
export function linesPhrase(lines: { itemCode: string; quantity: number }[], items: ItemLookup): string {
  const parts = lines.map((l) => {
    const item = items.get(l.itemCode);
    return item ? quantityPhrase(item, l.quantity) : `${fmt(l.quantity)} × ${l.itemCode}`;
  });
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** "Mazar Dara, Noorgal" or "Noorgal". */
export function wherePhrase(x: { place: { name: string } | null; districtName: string }): string {
  return x.place ? `${x.place.name}, ${x.districtName}` : x.districtName;
}

/** How the need for an item is counted, in words ("1 per family whose home was destroyed"). */
export function ruleText(item: Pick<Item, 'needRule' | 'needFactor' | 'icon'>): string {
  const f = item.needFactor;
  switch (item.needRule) {
    case 'per_family':
      return item.icon === 'cash' ? `${f} transfer per affected family` : `${f} per affected family`;
    case 'per_person':
      return `${f} per person affected`;
    case 'per_destroyed_home':
      return `${f} per family whose home was destroyed`;
    case 'per_damaged_home':
      return `${f} per family with a damaged home`;
    case 'per_destroyed_home_person':
      return `${f} per person whose home was destroyed`;
    default:
      return 'Service, not counted in the grid';
  }
}

/** Status pill text and tone for an emergency ("Active response · day 12"). */
export function emergencyStatusLabel(status: string, day: number): { label: string; tone: 'active' | 'recovery' | 'closed' } {
  if (status === 'active') return { label: `Active response · day ${day}`, tone: 'active' };
  if (status === 'recovery') return { label: `Recovery · day ${day}`, tone: 'recovery' };
  return { label: 'Closed', tone: 'closed' };
}

/** Who the need counts, for "Need: families whose home was destroyed". */
export function needWho(item: Pick<Item, 'needRule' | 'needFactor'>): string {
  const per = item.needFactor > 1 ? `${item.needFactor} per ` : '';
  switch (item.needRule) {
    case 'per_family':
      return per ? `${per}affected family` : 'affected families';
    case 'per_person':
      return per ? `${per}person affected` : 'people affected';
    case 'per_destroyed_home':
      return per ? `${per}family whose home was destroyed` : 'families whose home was destroyed';
    case 'per_damaged_home':
      return per ? `${per}family with a damaged home` : 'families with a damaged home';
    case 'per_destroyed_home_person':
      return per ? `${per}person whose home was destroyed` : 'people whose home was destroyed';
    default:
      return 'service';
  }
}

/**
 * A promise's reference: the API's `reference` ("PL-25-000418", W-20) when given; otherwise a short
 * form made from the id, for older API builds.
 */
export function pledgeRef(id: string, reference?: string | null): string {
  if (reference) return reference;
  return `PL-${id.replace(/-/g, '').slice(-6).toUpperCase()}`;
}

const DAY_MS = 86_400_000;

/**
 * W21 status of an invited row: "Invited · 2 days" (since it was last sent), or "Invitation expired"
 * once the 7-day link has run out (W-23). Without dates (older API builds) just "Invited".
 */
export function invitedLabel(invitedAt: string | null | undefined, expiresAt: string | null | undefined, nowIso: string): string {
  const now = Date.parse(nowIso);
  if (expiresAt && Date.parse(expiresAt) <= now) return 'Invitation expired';
  if (!invitedAt) return 'Invited';
  const days = Math.max(0, Math.floor((now - Date.parse(invitedAt)) / DAY_MS));
  return days === 0 ? 'Invited · today' : `Invited · ${days} ${days === 1 ? 'day' : 'days'}`;
}
