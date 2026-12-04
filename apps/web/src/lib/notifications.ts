// W19 notification helpers: kind labels, day groups and safe links. Pure; unit tested.
import type { Notification, NotificationKind } from './api/types';
import { capitalise, fmtDayMonth, fmtTime, kabulToday } from './format';

export type Stripe = 'm75' | 'cobalt' | 'm50' | 'missing' | 'slate';

export type KindView = { label: string; stripe: Stripe; action: string | null };

/** Label, stripe colour and row action for a notification (W19). Unknown kinds fall back to a plain label. */
export function kindView(n: Pick<Notification, 'kind' | 'title' | 'link'>): KindView {
  switch (n.kind) {
    case 'correction_requested':
      return { label: 'Needs your answer', stripe: 'm75', action: 'Answer' };
    case 'level_changed':
      return { label: 'Checked', stripe: 'cobalt', action: null };
    case 'gap_changed':
      return { label: 'Gap changed', stripe: 'm50', action: n.link?.includes('/districts/') ? 'See the village' : null };
    case 'pledge_due':
      return { label: /\b(late|overdue)\b/i.test(n.title) ? 'Promise late' : 'Promise due', stripe: 'missing', action: 'Update promise' };
    // Kinds added with the audit fixes (contract 2026-11-20: pledges expire; evidence after sending; account deletion).
    case 'pledge_overdue':
      return { label: 'Promise late', stripe: 'missing', action: 'Update promise' };
    case 'pledge_expired':
      return { label: 'Promise expired', stripe: 'slate', action: null };
    case 'evidence_added':
      return { label: 'Evidence added', stripe: 'cobalt', action: 'Open the entry' };
    case 'account_deletion_requested':
      return { label: 'Account deletion', stripe: 'slate', action: 'Open the request' };
    case 'member_changed':
    case 'member_joined':
      return { label: 'Team', stripe: 'slate', action: null };
    case 'org_applied':
      return { label: 'Registration', stripe: 'slate', action: null };
    case 'account':
      return { label: 'Account', stripe: 'slate', action: null };
    // Kinds added on 2026-11-20 (contract rows A-3/I-3, I-14, W-26).
    case 'place_merge_disputed':
      return { label: 'Village questioned', stripe: 'm75', action: 'Open the entry' };
    case 'assessment_requested':
      return { label: 'Assessment asked for', stripe: 'cobalt', action: null };
    case 'assessment_edited':
      return { label: 'Assessment edited', stripe: 'slate', action: null };
    default:
      return { label: capitalise(n.kind.replace(/_/g, ' ')), stripe: 'slate', action: null };
  }
}

/** A correction request the user has not opened yet. */
export function needsAnswer(n: Pick<Notification, 'kind' | 'read'>): boolean {
  return n.kind === 'correction_requested' && !n.read;
}

/** Only same-site paths are followed; anything else (absolute URLs, `//host`, `javascript:`) is dropped. */
export function safeLink(link: string | null | undefined): string | null {
  if (!link || !link.startsWith('/') || link.startsWith('//') || link.includes('\\')) return null;
  return link;
}

export type DayGroup = { key: 'today' | 'yesterday' | 'earlier'; title: string; items: Notification[] };

function shiftDay(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "Today, 12 Sep", "Yesterday, 11 Sep" and "Earlier", in Kabul days, newest first; empty groups are left out. */
export function groupByDay(items: Notification[], now: string | Date): DayGroup[] {
  const today = kabulToday(now);
  const yesterday = shiftDay(today, -1);
  const sorted = [...items].sort((a, b) => b.at.localeCompare(a.at));
  const dayOf = (n: Notification) => kabulToday(n.at);
  const groups: DayGroup[] = [
    { key: 'today', title: `Today, ${fmtDayMonth(today)}`, items: sorted.filter((n) => dayOf(n) === today) },
    { key: 'yesterday', title: `Yesterday, ${fmtDayMonth(yesterday)}`, items: sorted.filter((n) => dayOf(n) === yesterday) },
    { key: 'earlier', title: 'Earlier', items: sorted.filter((n) => dayOf(n) !== today && dayOf(n) !== yesterday) },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** Time shown on a row: "09:40" today and yesterday, "2 Sep" for older ones. */
export function rowTime(n: Pick<Notification, 'at'>, group: DayGroup['key']): string {
  return group === 'earlier' ? fmtDayMonth(n.at) : fmtTime(n.at);
}

export const SETTING_ROWS: { key: NotificationKind; label: string }[] = [
  { key: 'correction_requested', label: 'A coordinator asks me to correct an entry' },
  { key: 'pledge_due', label: 'My promise is due or late' },
  { key: 'level_changed', label: 'An entry reaches a new proof level' },
  { key: 'gap_changed', label: 'A gap changes where we work' },
  { key: 'member_changed', label: 'Someone joins or leaves my organisation' },
];
