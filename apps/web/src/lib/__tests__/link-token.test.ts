import { describe, expect, it } from 'vitest';
import { tokenFromLink } from '../link-token';

describe('tokenFromLink (SEC-15)', () => {
  it('reads the token from the fragment first', () => {
    expect(tokenFromLink('#token=abc123', null)).toBe('abc123');
    expect(tokenFromLink('#token=from-hash', 'from-query')).toBe('from-hash');
  });

  it('falls back to the query string of older links', () => {
    expect(tokenFromLink('', 'from-query')).toBe('from-query');
    expect(tokenFromLink('#other=1', 'from-query')).toBe('from-query');
  });

  it('returns null without a usable token', () => {
    expect(tokenFromLink('', null)).toBeNull();
    expect(tokenFromLink('#token=', '  ')).toBeNull();
    expect(tokenFromLink(`#token=${'a'.repeat(513)}`, null)).toBeNull();
  });
});
