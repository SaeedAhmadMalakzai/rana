import { describe, expect, it } from 'vitest';
import { firstValues } from '../search-params';

describe('firstValues', () => {
  it('keeps a single value as it is', () => {
    expect(firstValues({ q: 'care', page: '2' })).toEqual({ q: 'care', page: '2' });
  });

  it('takes the first of a repeated parameter', () => {
    const raw = { q: ['a', 'b'], sort: 'name' } as unknown as { q?: string; sort?: string };
    const sp = firstValues(raw);
    expect(sp).toEqual({ q: 'a', sort: 'name' });
    // The case that used to fail the page: a string method on what was a list.
    expect(sp.q?.trim()).toBe('a');
  });

  it('treats an empty list and a missing value as not given', () => {
    const raw = { q: [], district: undefined } as unknown as { q?: string; district?: string };
    expect(firstValues(raw)).toEqual({ q: undefined, district: undefined });
  });

  it('does not change the object it was given', () => {
    const raw = { q: ['a', 'b'] } as unknown as { q?: string };
    firstValues(raw);
    expect(raw.q).toEqual(['a', 'b']);
  });
});
