import { describe, expect, it } from 'vitest';
import { allowedOrigins, clientAddress, isBlockedPath, isMirrorPath, scrubPayload, visitorHeaders } from '../bff-policy';

describe('isBlockedPath (SEC-17)', () => {
  it('blocks the session endpoints in any letter case', () => {
    for (const p of ['auth/login', 'Auth/Login', 'AUTH/REFRESH', 'auth/Verify', 'aUtH/resend', 'auth/logout', 'auth/join/verify', 'Auth/Join/Verify', 'auth/join/resend', 'auth/google', 'Auth/Google', 'auth/join/google', 'auth/JOIN/Google']) {
      expect(isBlockedPath(p.split('/'))).toBe(true);
    }
  });

  it('blocks trailing slashes, extra segments and empty segments', () => {
    expect(isBlockedPath(['auth', 'refresh', ''])).toBe(true);
    expect(isBlockedPath(['auth', '', 'login'])).toBe(true);
    expect(isBlockedPath(['', 'auth', 'login'])).toBe(true);
    expect(isBlockedPath(['auth', 'login', 'x'])).toBe(true);
  });

  it('lets other endpoints through', () => {
    expect(isBlockedPath(['me'])).toBe(false);
    expect(isBlockedPath(['auth', 'password', 'forgot'])).toBe(false);
    expect(isBlockedPath(['auth', 'loginx'])).toBe(false);
    expect(isBlockedPath(['auth', 'join'])).toBe(false);
    expect(isBlockedPath(['auth', 'join', ''])).toBe(false);
    expect(isBlockedPath(['auth', 'googlex'])).toBe(false);
    expect(isBlockedPath(['org', 'members'])).toBe(false);
  });
});

describe('isMirrorPath (public /v1 mirror)', () => {
  it('passes public reads on', () => {
    expect(isMirrorPath(['emergencies'])).toBe(true);
    expect(isMirrorPath(['districts', 'AF1514'])).toBe(true);
    expect(isMirrorPath(['incidents.csv'])).toBe(true);
    expect(isMirrorPath(['internals'])).toBe(true);
  });

  it('never passes the internal routes on, in any letter case', () => {
    for (const first of ['internal', 'Internal', 'INTERNAL', 'iNtErNaL']) {
      expect(isMirrorPath([first, 'tick'])).toBe(false);
      expect(isMirrorPath([first])).toBe(false);
    }
  });

  it('refuses dot segments, empty segments and anything outside letters, digits, dot, underscore and hyphen', () => {
    expect(isMirrorPath(['districts', '..', 'internal'])).toBe(false);
    expect(isMirrorPath(['.', 'meta'])).toBe(false);
    expect(isMirrorPath(['districts', ''])).toBe(false);
    expect(isMirrorPath(['districts', 'AF15%2F14'])).toBe(false);
    expect(isMirrorPath(['meta?x=1'])).toBe(false);
  });
});

describe('scrubPayload (SEC-17)', () => {
  it('removes tokens at any depth and in any case', () => {
    const out = scrubPayload(
      { accessToken: 'a', RefreshToken: 'r', user: { id: 1, accesstoken: 'x' }, list: [{ refreshToken: 'y', ok: true }] },
      true,
    );
    expect(out).toEqual({ user: { id: 1 }, list: [{ ok: true }] });
  });

  it('removes dev codes and links unless the build may keep them', () => {
    const body = { status: 'pending', devCode: '123456', nested: { DevLink: 'http://x' } };
    expect(scrubPayload(body, false)).toEqual({ status: 'pending', nested: {} });
    expect(scrubPayload(body, true)).toEqual(body);
  });

  it('leaves plain values and the input unchanged', () => {
    const body = { a: 1, accessToken: 't' };
    expect(scrubPayload('text', false)).toBe('text');
    expect(scrubPayload(null, false)).toBeNull();
    scrubPayload(body, false);
    expect(body).toEqual({ a: 1, accessToken: 't' });
  });
});

describe('allowedOrigins (SEC-18)', () => {
  const base = { siteUrl: 'https://relief.example', requestOrigin: 'http://evil.example', trustedForwardedHost: null };

  it('production accepts only the configured site', () => {
    const set = allowedOrigins({ ...base, isProduction: true });
    expect([...set]).toEqual(['https://relief.example']);
  });

  it('production never accepts a plain-http site address', () => {
    const set = allowedOrigins({ ...base, siteUrl: 'http://relief.example', isProduction: true });
    expect(set.size).toBe(0);
  });

  it('development also accepts the address the server was reached on', () => {
    const set = allowedOrigins({ ...base, siteUrl: 'http://localhost:3600', requestOrigin: 'http://127.0.0.1:3600', isProduction: false });
    expect(set.has('http://localhost:3600')).toBe(true);
    expect(set.has('http://127.0.0.1:3600')).toBe(true);
  });

  it('uses a forwarded host only when it is trusted and well formed', () => {
    expect(allowedOrigins({ ...base, isProduction: true, trustedForwardedHost: 'www.relief.example' }).has('https://www.relief.example')).toBe(true);
    expect(allowedOrigins({ ...base, isProduction: true, trustedForwardedHost: 'evil.example/x' }).size).toBe(1);
    expect(allowedOrigins({ ...base, isProduction: true, trustedForwardedHost: 'a.example@evil.example' }).size).toBe(1);
  });
});

describe('clientAddress (decision 5)', () => {
  it('takes the last address a trusted proxy added', () => {
    expect(clientAddress('198.51.100.7, 203.0.113.9', { trustProxy: true, isProduction: true })).toBe('203.0.113.9');
    expect(clientAddress('2001:db8::1', { trustProxy: true, isProduction: true })).toBe('2001:db8::1');
  });

  it('ignores the header in production without a trusted proxy', () => {
    expect(clientAddress('203.0.113.9', { trustProxy: false, isProduction: true })).toBeNull();
  });

  it('passes on the recorded address in development', () => {
    expect(clientAddress('::1', { trustProxy: false, isProduction: false })).toBe('::1');
  });

  it('rejects values that are not addresses', () => {
    expect(clientAddress(null, { trustProxy: true, isProduction: true })).toBeNull();
    expect(clientAddress('evil\r\nx-admin: 1', { trustProxy: true, isProduction: true })).toBeNull();
    expect(clientAddress('unknown', { trustProxy: true, isProduction: true })).toBeNull();
    expect(clientAddress('1'.repeat(65), { trustProxy: true, isProduction: true })).toBeNull();
  });
});

describe('visitorHeaders', () => {
  const opts = { trustProxy: true, isProduction: true, secret: 's'.repeat(40), secretHeader: 'x-rl-proxy-secret', clientHeader: 'x-rl-client-ip' };

  it('names the visitor twice and sends the shared secret with it', () => {
    expect(visitorHeaders('198.51.100.7, 203.0.113.9', opts)).toEqual({
      'x-forwarded-for': '203.0.113.9',
      'x-rl-client-ip': '203.0.113.9',
      'x-rl-proxy-secret': opts.secret,
    });
  });

  it('sends nothing, and so no secret, when there is no trustworthy address or no secret', () => {
    expect(visitorHeaders(null, opts)).toEqual({});
    expect(visitorHeaders('not an address', opts)).toEqual({});
    expect(visitorHeaders('203.0.113.9', { ...opts, trustProxy: false })).toEqual({});
    expect(visitorHeaders('203.0.113.9', { ...opts, secret: '' })).toEqual({});
  });
});
