// Turns ledger activity into the sentence parts used by the feeds (W01, W02, W04).
import type { Activity, ItemIconKind } from './api/types';
import { fmtDayMonth } from './format';
import { evidenceTag, evidenceWords, linesPhrase, wherePhrase, type ItemLookup, type TagTone } from './labels';

export interface FeedEntry {
  key: string;
  at: string;
  /** Public deliveries are placed at their Kabul day only (decision 7): show the day, never a time. */
  dayOnly: boolean;
  icon: ItemIconKind;
  org: string;
  orgSlug: string;
  verb: string;
  what: string;
  where: string;
  /** Lower-case evidence for the home feed. */
  evidence: string;
  tag: { label: string; tone: TagTone };
}

export function describeActivity(a: Activity, items: ItemLookup): FeedEntry {
  if (a.kind === 'distribution') {
    const d = a.distribution;
    const first = d.lines[0];
    const tag = evidenceTag(d);
    return {
      key: `d-${d.id}`,
      at: a.at,
      dayOnly: true,
      icon: (first && items.get(first.itemCode)?.icon) || 'kit',
      org: d.org.name,
      orgSlug: d.org.slug,
      verb: 'delivered',
      what: linesPhrase(d.lines, items),
      where: wherePhrase(d),
      evidence: d.status === 'flagged' ? 'disputed' : evidenceWords(d.level),
      tag,
    };
  }
  if (a.kind === 'pledge') {
    const p = a.pledge;
    const due = p.expectedBy ? ` by ${fmtDayMonth(p.expectedBy)}` : '';
    return {
      key: `p-${p.id}`,
      at: a.at,
      dayOnly: false,
      icon: items.get(p.itemCode)?.icon ?? 'kit',
      org: p.org.name,
      orgSlug: p.org.slug,
      verb: 'promised',
      what: `${linesPhrase([{ itemCode: p.itemCode, quantity: p.quantity }], items)}${due}`,
      where: wherePhrase(p),
      evidence: 'promise',
      tag: { label: 'Promise', tone: 'promise' },
    };
  }
  return {
    key: `v-${a.distributionId}-${a.at}`,
    at: a.at,
    dayOnly: false,
    icon: 'kit',
    org: a.org.name,
    orgSlug: a.org.slug,
    verb: 'had entry',
    what: a.reference,
    where: '',
    evidence: `verified at level ${a.level}`,
    tag: { label: `Verified L${a.level}`, tone: a.level === 4 ? 'l4' : 'blue' },
  };
}
