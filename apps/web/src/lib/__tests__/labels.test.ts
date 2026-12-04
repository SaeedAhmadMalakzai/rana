import { describe, expect, it } from 'vitest';
import { invitedLabel } from '../labels';

describe('invitedLabel (W21 invited rows)', () => {
  const now = '2026-11-20T10:00:00.000Z';
  it('counts whole days since the link was last sent', () => {
    expect(invitedLabel('2026-11-18T09:00:00.000Z', '2026-11-25T09:00:00.000Z', now)).toBe('Invited · 2 days');
    expect(invitedLabel('2026-11-19T09:00:00.000Z', '2026-11-26T09:00:00.000Z', now)).toBe('Invited · 1 day');
    expect(invitedLabel('2026-11-20T08:00:00.000Z', '2026-11-27T08:00:00.000Z', now)).toBe('Invited · today');
  });
  it('says when the link has run out', () => {
    expect(invitedLabel('2026-11-10T09:00:00.000Z', '2026-11-17T09:00:00.000Z', now)).toBe('Invitation expired');
  });
  it('falls back to "Invited" without dates', () => {
    expect(invitedLabel(null, null, now)).toBe('Invited');
    expect(invitedLabel(undefined, undefined, now)).toBe('Invited');
  });
});
