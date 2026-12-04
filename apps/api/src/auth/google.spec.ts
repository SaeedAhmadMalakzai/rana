import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK, type JWTPayload } from 'jose';
import { verifyGoogleIdToken } from './google';

/** Google ID-token checks against a local key set (no network). */
describe('verifyGoogleIdToken', () => {
  const AUD = 'client-123.apps.googleusercontent.com';
  const NONCE = 'n0nce-abcdefghijklmnopqrstuvwxyz';
  let googleKey: CryptoKey;
  let otherKey: CryptoKey;
  let jwks: { keys: JWK[] };

  beforeAll(async () => {
    const g = await generateKeyPair('RS256', { extractable: true });
    const o = await generateKeyPair('RS256', { extractable: true });
    googleKey = g.privateKey;
    otherKey = o.privateKey;
    jwks = { keys: [{ ...(await exportJWK(g.publicKey)), kid: 'google-1', alg: 'RS256', use: 'sig' }] };
  });

  const claims = (over: JWTPayload = {}): JWTPayload => ({
    iss: 'https://accounts.google.com',
    aud: AUD,
    sub: '110169484474386276334',
    email: 'Applicant@Example.org',
    email_verified: true,
    name: 'Field\nApplicant',
    nonce: NONCE,
    ...over,
  });

  async function token(over: JWTPayload = {}, opts: { key?: CryptoKey; kid?: string; exp?: string | number; iat?: number } = {}): Promise<string> {
    const jwt = new SignJWT(claims(over)).setProtectedHeader({ alg: 'RS256', kid: opts.kid ?? 'google-1', typ: 'JWT' }).setExpirationTime(opts.exp ?? '1h');
    if (opts.iat !== undefined) jwt.setIssuedAt(opts.iat);
    else jwt.setIssuedAt();
    return jwt.sign(opts.key ?? googleKey);
  }

  const check = (idToken: string, nonce = NONCE, audience = [AUD]) => verifyGoogleIdToken(idToken, { keys: createLocalJWKSet(jwks), audience, nonce });

  it('accepts a token Google signed for this client and returns the lower-cased email and a one-line name', async () => {
    await expect(check(await token())).resolves.toEqual({
      ok: true,
      identity: { sub: '110169484474386276334', email: 'applicant@example.org', name: 'Field Applicant' },
    });
  });

  it('accepts the short issuer spelling and the string "true" for email_verified', async () => {
    const r = await check(await token({ iss: 'accounts.google.com', email_verified: 'true' }));
    expect(r.ok).toBe(true);
  });

  it('refuses a token for another client, another issuer, or signed by another key', async () => {
    await expect(check(await token({ aud: 'someone-else.apps.googleusercontent.com' }))).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check(await token({ iss: 'https://evil.example' }))).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check(await token({}, { key: otherKey }))).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check(await token({}, { kid: 'unknown-key' }))).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses an expired token and one issued in the future (beyond 60 seconds)', async () => {
    const now = Math.floor(Date.now() / 1000);
    await expect(check(await token({}, { exp: now - 120, iat: now - 3720 }))).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check(await token({}, { exp: now + 7200, iat: now + 600 }))).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses a token without the nonce of this sign-in, or with another one', async () => {
    await expect(check(await token({ nonce: undefined }))).resolves.toEqual({ ok: false, reason: 'nonce' });
    await expect(check(await token(), 'another-nonce-0123456789abcdef')).resolves.toEqual({ ok: false, reason: 'nonce' });
  });

  it('refuses an email Google has not confirmed', async () => {
    await expect(check(await token({ email_verified: false }))).resolves.toEqual({ ok: false, reason: 'unverified_email' });
    await expect(check(await token({ email_verified: undefined }))).resolves.toEqual({ ok: false, reason: 'unverified_email' });
  });

  it('refuses a token without an email or sub, and one with several audiences but another azp', async () => {
    await expect(check(await token({ email: undefined }))).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check(await token({ sub: undefined }))).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check(await token({ aud: [AUD, 'other'], azp: 'other' }))).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check(await token({ aud: [AUD, 'other'], azp: AUD }))).resolves.toMatchObject({ ok: true });
  });

  it('refuses unsigned and HMAC tokens, garbage, and any token when no client id is configured', async () => {
    const parts = (await token()).split('.');
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${parts[1]}.`;
    await expect(check(none)).resolves.toEqual({ ok: false, reason: 'invalid' });
    const hs = await new SignJWT(claims()).setProtectedHeader({ alg: 'HS256', kid: 'google-1' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode('x'.repeat(32)));
    await expect(check(hs)).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check('not-a-token')).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(check(await token(), NONCE, [])).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('reports unreachable keys as unavailable, so the caller can say "try again"', async () => {
    const failing = () => Promise.reject(new TypeError('fetch failed'));
    await expect(verifyGoogleIdToken(await token(), { keys: failing, audience: [AUD], nonce: NONCE })).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });
});
