import { describe, expect, it } from 'vitest';
import type { Notification } from '../api/types';
import { groupByDay, kindView, needsAnswer, rowTime, safeLink } from '../notifications';

function note(id: string, at: string, kind = 'level_changed', extra: Partial<Notification> = {}): Notification {
  return { id, at, kind, title: 'Title', body: '', link: null, read: false, ...extra };
}

describe('kindView', () => {
  it('labels each kind with its stripe and action', () => {
    expect(kindView(note('1', '', 'correction_requested'))).toEqual({ label: 'Needs your answer', stripe: 'm75', action: 'Answer' });
    expect(kindView(note('1', '', 'level_changed'))).toEqual({ label: 'Checked', stripe: 'cobalt', action: null });
    expect(kindView(note('1', '', 'gap_changed', { link: '/emergencies/x/districts/AF1514' })).action).toBe('See the village');
    expect(kindView(note('1', '', 'gap_changed')).action).toBeNull();
    expect(kindView(note('1', '', 'pledge_due', { title: 'Your promise is late' })).label).toBe('Promise late');
    expect(kindView(note('1', '', 'pledge_due', { title: 'Due tomorrow' })).label).toBe('Promise due');
    expect(kindView(note('1', '', 'member_joined')).label).toBe('Team');
  });
  it('labels the kinds added on 2026-11-20', () => {
    expect(kindView(note('1', '', 'place_merge_disputed'))).toEqual({ label: 'Village questioned', stripe: 'm75', action: 'Open the entry' });
    expect(kindView(note('1', '', 'assessment_requested')).label).toBe('Assessment asked for');
    expect(kindView(note('1', '', 'assessment_edited')).label).toBe('Assessment edited');
  });
  it('labels the kinds added with the audit fixes', () => {
    expect(kindView(note('1', '', 'pledge_overdue'))).toEqual({ label: 'Promise late', stripe: 'missing', action: 'Update promise' });
    expect(kindView(note('1', '', 'pledge_due', { title: 'Pledge PL-25-000409 is overdue' })).label).toBe('Promise late');
    expect(kindView(note('1', '', 'pledge_expired'))).toEqual({ label: 'Promise expired', stripe: 'slate', action: null });
    expect(kindView(note('1', '', 'evidence_added')).action).toBe('Open the entry');
    expect(kindView(note('1', '', 'account_deletion_requested')).action).toBe('Open the request');
  });
  it('falls back to a readable label for unknown kinds', () => {
    expect(kindView(note('1', '', 'something_new'))).toEqual({ label: 'Something new', stripe: 'slate', action: null });
  });
  it('needs an answer only for unread correction requests', () => {
    expect(needsAnswer(note('1', '', 'correction_requested'))).toBe(true);
    expect(needsAnswer(note('1', '', 'correction_requested', { read: true }))).toBe(false);
    expect(needsAnswer(note('1', '', 'level_changed'))).toBe(false);
  });
});

describe('safeLink', () => {
  it('keeps same-site paths only', () => {
    expect(safeLink('/workspace/ledger/abc')).toBe('/workspace/ledger/abc');
    expect(safeLink('https://evil.example/')).toBeNull();
    expect(safeLink('//evil.example/')).toBeNull();
    expect(safeLink('/\\evil.example')).toBeNull();
    expect(safeLink('javascript:alert(1)')).toBeNull();
    expect(safeLink(null)).toBeNull();
  });
});

describe('groupByDay', () => {
  const now = '2025-09-12T09:50:00Z'; // 14:20 in Kabul
  it('groups by Kabul day, newest first, and drops empty groups', () => {
    const items = [
      note('a', '2025-09-12T05:10:00Z'),
      note('b', '2025-09-11T20:00:00Z'), // 00:30 on 12 Sep in Kabul
      note('c', '2025-09-11T10:00:00Z'),
      note('d', '2025-09-02T10:00:00Z'),
    ];
    const g = groupByDay(items, now);
    expect(g.map((x) => x.title)).toEqual(['Today, 12 Sep', 'Yesterday, 11 Sep', 'Earlier']);
    expect(g[0]!.items.map((n) => n.id)).toEqual(['a', 'b']);
    expect(g[1]!.items.map((n) => n.id)).toEqual(['c']);
    expect(groupByDay([note('d', '2025-09-02T10:00:00Z')], now).map((x) => x.key)).toEqual(['earlier']);
  });
  it('shows a time today and a date for older rows', () => {
    expect(rowTime(note('a', '2025-09-12T05:10:00Z'), 'today')).toBe('09:40');
    expect(rowTime(note('d', '2025-09-02T10:00:00Z'), 'earlier')).toBe('2 Sep');
  });
});
