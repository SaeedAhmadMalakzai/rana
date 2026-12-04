// Words for distribution history entries (W12 aside, W24 history, W15).
import type { HistoryEntry } from './api/types';
import { fmt } from './format';

const ACTION_TEXT: Record<string, string> = {
  submitted: 'submitted the entry',
  pending_approval: 'sent the entry to a manager to approve',
  approved: 'approved the entry for the ledger',
  edited: 'corrected the entry',
  verified: 'verified the entry',
  flagged: 'marked the entry disputed',
  asked: 'asked a question',
  rejected: 'rejected the entry',
  level_changed: 'changed the verification level',
  withdrawn: 'withdrew the entry',
  correction_proposed: 'proposed a correction',
  correction_accepted: 'accepted the correction',
  correction_declined: 'declined the correction',
  replied: 'replied',
};

export function historyText(h: Pick<HistoryEntry, 'action' | 'note'>): string {
  const base = ACTION_TEXT[h.action] ?? h.action.replace(/_/g, ' ');
  return h.note ? `${base}: ${h.note}` : `${base}.`;
}

export type HistoryTone = 'alert' | 'blue' | 'ink';

export function historyTone(action: string): HistoryTone {
  if (['flagged', 'rejected', 'withdrawn', 'asked', 'correction_proposed'].includes(action)) return 'alert';
  if (['verified', 'level_changed', 'approved', 'correction_accepted'].includes(action)) return 'blue';
  return 'ink';
}

const FIELD_WORDS: Record<string, string> = {
  householdsReached: 'households',
  quantity: '',
  deliveredOn: '',
};

/** "95 households → 90 households" for a change; strings shown as they are. */
export function changeText(c: { field: string; from: unknown; to: unknown }): { from: string; to: string } {
  const word = FIELD_WORDS[c.field] ?? c.field.replace(/([A-Z])/g, ' $1').toLowerCase();
  const show = (v: unknown) => {
    const s = typeof v === 'number' ? fmt(v) : v === null || v === undefined ? '—' : String(v);
    return word ? `${s} ${word}` : s;
  };
  return { from: show(c.from), to: show(c.to) };
}
