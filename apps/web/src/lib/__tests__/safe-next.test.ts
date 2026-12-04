import { describe, expect, it } from 'vitest';
import { safeNext } from '../safe-next';

const BASE = 'https://reliefledger.example';
const next = (v: string | null | undefined) => safeNext(v, '/workspace', BASE);

describe('safeNext (SEC-10)', () => {
  it('keeps paths on this site, with their query and hash', () => {
    expect(next('/workspace/ledger?view=promises#all')).toBe('/workspace/ledger?view=promises#all');
    expect(next('/coordination/verification')).toBe('/coordination/verification');
    expect(next('/')).toBe('/');
  });
  it('refuses another host written every way the audit tried', () => {
    for (const v of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/\r/evil.example', 'https://evil.example', 'http:evil.example', 'evil.example', '/%2F/evil.example', '/%5Cevil.example', '/%09/evil.example', '/..//evil.example', '/./..//evil.example']) {
      expect(next(v), JSON.stringify(v)).toBe('/workspace');
    }
  });
  it('refuses control characters and backslashes anywhere, and broken escapes', () => {
    expect(next('/workspace\u0000')).toBe('/workspace');
    expect(next('/workspace/\\x')).toBe('/workspace');
    expect(next('/workspace/%E0%A4%A')).toBe('/workspace');
  });
  it('falls back when there is nothing usable', () => {
    expect(next(null)).toBe('/workspace');
    expect(next(undefined)).toBe('/workspace');
    expect(next('')).toBe('/workspace');
    expect(next(`/${'a'.repeat(2001)}`)).toBe('/workspace');
    expect(safeNext('//evil.example', '/coordination/verification', BASE)).toBe('/coordination/verification');
  });
});
