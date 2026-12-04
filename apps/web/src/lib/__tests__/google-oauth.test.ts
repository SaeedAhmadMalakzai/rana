import { describe, expect, it, vi } from 'vitest';
import type { Me } from '../api/types';
import {
  afterSignInPath,
  authorizeUrl,
  CALLBACK_PATH,
  decodeFlow,
  decodeJoin,
  encodeFlow,
  encodeJoin,
  exchangeCode,
  GOOGLE_AUTH_URL,
  GOOGLE_TOKEN_URL,
  isAuthCode,
  isGoogleNoticeKey,
  newFlow,
  noticeForProblem,
  pkceChallenge,
  sameState,
  type GoogleSettings,
} from '../auth/google-oauth';

const SETTINGS: GoogleSettings = {
  clientId: 'client-123.apps.googleusercontent.com',
  clientSecret: 'test-secret-not-real',
  redirectUri: `https://reliefledger.example${CALLBACK_PATH}`,
  authUrl: GOOGLE_AUTH_URL,
  tokenUrl: GOOGLE_TOKEN_URL,
};
const JOIN_TOKEN = '0f1e2d3c-4b5a-4968-8776-655443322110.abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';

describe('Sign in with Google: PKCE, state and the authorization request', () => {
  it('derives the S256 challenge of RFC 7636 appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('makes a fresh 43-character state, verifier and nonce for every attempt', () => {
    const a = newFlow({ next: null, keep: false });
    const b = newFlow({ next: null, keep: false });
    for (const v of [a.state, a.verifier, a.nonce]) expect(v).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set([a.state, a.verifier, a.nonce, b.state, b.verifier, b.nonce]).size).toBe(6);
  });

  it('asks Google for a code with PKCE, state, nonce, the openid email profile scopes and the account chooser', () => {
    const flow = newFlow({ next: '/workspace', keep: true });
    const url = new URL(authorizeUrl(flow, SETTINGS));
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_AUTH_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: SETTINGS.clientId,
      redirect_uri: 'https://reliefledger.example/bff/auth/google/callback',
      response_type: 'code',
      scope: 'openid email profile',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: pkceChallenge(flow.verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    // The verifier itself never leaves the server.
    expect(url.toString()).not.toContain(flow.verifier);
  });

  it('compares the returned state in constant time and refuses a missing one', () => {
    const { state } = newFlow({ next: null, keep: false });
    expect(sameState(state, state)).toBe(true);
    expect(sameState(`${state.slice(0, -1)}x`, state)).toBe(state.endsWith('x'));
    expect(sameState(state.slice(1), state)).toBe(false);
    expect(sameState(null, state)).toBe(false);
  });

  it('accepts authorization codes as Google writes them and nothing else', () => {
    expect(isAuthCode('4/0AeanS0Z-abc_DEF.123')).toBe(true);
    expect(isAuthCode(null)).toBe(false);
    expect(isAuthCode('')).toBe(false);
    expect(isAuthCode('has space')).toBe(false);
    expect(isAuthCode('x'.repeat(2049))).toBe(false);
  });
});

describe('Sign in with Google: cookies', () => {
  it('round-trips the flow cookie and refuses a changed or broken one', () => {
    const flow = newFlow({ next: '/workspace/ledger?view=promises', keep: true });
    expect(decodeFlow(encodeFlow(flow))).toEqual(flow);
    expect(decodeFlow(encodeFlow({ ...flow, next: null, keep: false }))).toEqual({ ...flow, next: null, keep: false });
    expect(decodeFlow(undefined)).toBeNull();
    expect(decodeFlow('not base64 json!')).toBeNull();
    expect(decodeFlow(Buffer.from('[1,2]').toString('base64url'))).toBeNull();
    expect(decodeFlow(encodeFlow({ ...flow, state: 'short' }))).toBeNull();
    expect(decodeFlow(encodeFlow({ ...flow, next: 'https://evil.example/' }))).toBeNull();
  });

  it('round-trips the join cookie and drops a bad token, email or name', () => {
    const join = { token: JOIN_TOKEN, email: 'applicant@example.org', name: 'Field Applicant' };
    expect(decodeJoin(encodeJoin(join))).toEqual(join);
    expect(decodeJoin(encodeJoin({ ...join, name: null }))).toEqual({ ...join, name: null });
    expect(decodeJoin(encodeJoin({ ...join, name: 'x'.repeat(121) }))).toEqual({ ...join, name: null });
    expect(decodeJoin(encodeJoin({ ...join, token: 'not-a-join-token' }))).toBeNull();
    expect(decodeJoin(encodeJoin({ ...join, email: 'no-at-sign' }))).toBeNull();
    expect(decodeJoin('')).toBeNull();
  });
});

describe('Sign in with Google: the token exchange', () => {
  const ID_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';
  const reply = (status: number, body: unknown) =>
    vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

  it('sends the code, the PKCE verifier, the client secret and the same redirect address, and returns the ID token', async () => {
    const f = reply(200, { id_token: ID_TOKEN, access_token: 'ignored' });
    await expect(exchangeCode(SETTINGS, '4/abc', 'v'.repeat(43), f)).resolves.toEqual({ ok: true, idToken: ID_TOKEN });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(GOOGLE_TOKEN_URL);
    expect(init?.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({
      grant_type: 'authorization_code',
      code: '4/abc',
      code_verifier: 'v'.repeat(43),
      client_id: SETTINGS.clientId,
      client_secret: SETTINGS.clientSecret,
      redirect_uri: SETTINGS.redirectUri,
    });
  });

  it('reports a refused code as failed and an outage as unavailable', async () => {
    await expect(exchangeCode(SETTINGS, 'c', 'v', reply(400, { error: 'invalid_grant' }))).resolves.toEqual({ ok: false, reason: 'failed' });
    await expect(exchangeCode(SETTINGS, 'c', 'v', reply(503, {}))).resolves.toEqual({ ok: false, reason: 'unavailable' });
    await expect(exchangeCode(SETTINGS, 'c', 'v', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed')))).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
    });
    await expect(exchangeCode(SETTINGS, 'c', 'v', reply(200, { id_token: 'not a jwt' }))).resolves.toEqual({ ok: false, reason: 'failed' });
    await expect(exchangeCode(SETTINGS, 'c', 'v', reply(200, {}))).resolves.toEqual({ ok: false, reason: 'failed' });
  });
});

describe('Sign in with Google: where people go', () => {
  const me = (role: Me['user']['role'], orgStatus: 'approved' | 'pending' | null): Pick<Me, 'user' | 'org'> =>
    ({
      user: { id: 'u', email: 'a@example.org', name: 'A', phone: null, role, orgId: orgStatus ? 'o' : null, createdAt: '' },
      org: orgStatus ? { id: 'o', slug: 'o', name: 'O', acronym: null, type: 'national_ngo', status: orgStatus } : null,
    }) as Pick<Me, 'user' | 'org'>;

  it('sends applicants and pending organisations to the pending page, others to next or their start page', () => {
    expect(afterSignInPath(me('applicant', null), '/workspace/ledger')).toBe('/sign-in/pending');
    expect(afterSignInPath(me('org_admin', 'pending'), null)).toBe('/sign-in/pending');
    expect(afterSignInPath(me('member', 'approved'), '/workspace/ledger')).toBe('/workspace/ledger');
    expect(afterSignInPath(me('member', 'approved'), null)).toBe('/workspace');
    expect(afterSignInPath(me('coordinator', null), null)).toBe('/coordination/verification');
  });

  it('turns API refusals into a fixed notice key; the address never carries the API text', () => {
    expect(noticeForProblem({ status: 401, errors: [{ field: 'email' }] })).toBe('unverified');
    expect(noticeForProblem({ status: 401 })).toBe('failed');
    expect(noticeForProblem({ status: 403 })).toBe('inactive');
    expect(noticeForProblem({ status: 409 })).toBe('linked');
    expect(noticeForProblem({ status: 429 })).toBe('busy');
    expect(noticeForProblem({ status: 404 })).toBe('off');
    expect(noticeForProblem({ status: 503 })).toBe('unavailable');
    expect(noticeForProblem({ status: 400 })).toBe('failed');
    expect(isGoogleNoticeKey('cancelled')).toBe(true);
    expect(isGoogleNoticeKey('join')).toBe(false);
    expect(isGoogleNoticeKey('__proto__')).toBe(false);
    expect(isGoogleNoticeKey(undefined)).toBe(false);
  });
});
