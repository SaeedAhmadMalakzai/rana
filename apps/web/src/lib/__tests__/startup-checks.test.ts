import { describe, expect, it } from 'vitest';
import { checkStartup } from '../startup-checks';

const PROD = { isProduction: true, cookieSecure: true, siteUrl: 'https://relief.example', hasProxySecret: true };

describe('checkStartup (SEC-18)', () => {
  it('accepts a production server with https and secure cookies', () => {
    expect(checkStartup(PROD)).toEqual({ errors: [], warnings: [] });
  });

  it('refuses insecure cookies in production', () => {
    expect(checkStartup({ ...PROD, cookieSecure: false }).errors).toHaveLength(1);
  });

  it('refuses a plain-http or broken site address in production', () => {
    expect(checkStartup({ ...PROD, siteUrl: 'http://relief.example' }).errors).toHaveLength(1);
    expect(checkStartup({ ...PROD, siteUrl: 'relief.example' }).errors).toHaveLength(1);
  });

  it('warns when the proxy secret is missing', () => {
    expect(checkStartup({ ...PROD, hasProxySecret: false }).warnings).toHaveLength(1);
  });

  it('warns, in production and in development, when only half of the Google sign-in settings are set', () => {
    expect(checkStartup({ ...PROD, googleHalfSet: true }).warnings).toEqual([expect.stringMatching(/GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/)]);
    expect(checkStartup({ isProduction: false, cookieSecure: false, siteUrl: 'http://localhost:3600', hasProxySecret: false, googleHalfSet: true }).warnings).toHaveLength(1);
    expect(checkStartup({ ...PROD, googleHalfSet: false })).toEqual({ errors: [], warnings: [] });
  });

  it('checks nothing else in development', () => {
    expect(checkStartup({ isProduction: false, cookieSecure: false, siteUrl: 'http://192.168.1.31:3600', hasProxySecret: false })).toEqual({ errors: [], warnings: [] });
  });
});
