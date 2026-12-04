import { afterEach, describe, expect, it, vi } from 'vitest';
import { bff } from '../client';
import { needsReauth, requestReauth, setReauthHandler } from '../reauth';

const REAUTH = { type: 'about:blank', title: 'Sign in again to confirm this action', status: 403, code: 'reauth_required', detail: 'For this action, sign in again.' };

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/problem+json' } });
}

afterEach(() => {
  setReauthHandler(null);
  vi.unstubAllGlobals();
});

describe('requestReauth (SEC-28)', () => {
  it('answers false when no dialog is mounted', async () => {
    expect(await requestReauth()).toBe(false);
  });

  it('opens one dialog for requests that fail together', async () => {
    const handler = vi.fn(() => Promise.resolve(true));
    setReauthHandler(handler);
    expect(await Promise.all([requestReauth(), requestReauth()])).toEqual([true, true]);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('recognises only the 403 reauth_required problem', () => {
    expect(needsReauth(REAUTH)).toBe(true);
    expect(needsReauth({ status: 403, code: 'forbidden' })).toBe(false);
    expect(needsReauth(null)).toBe(false);
  });
});

describe('bff after reauth_required', () => {
  it('sends the same request again once the person has signed in again', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(403, REAUTH)).mockResolvedValueOnce(answer(200, { id: 'org-1', status: 'verified' }));
    vi.stubGlobal('fetch', fetchMock);
    setReauthHandler(() => Promise.resolve(true));
    const res = await bff<{ status: string }>('/claims/abc/approve', { body: { acceptedFields: ['name'] } });
    expect(res).toEqual({ ok: true, status: 200, data: { id: 'org-1', status: 'verified' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/bff/claims/abc/approve');
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ acceptedFields: ['name'] }));
  });

  it('returns the problem when the person cancels, and never asks twice for one action', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(answer(403, REAUTH)));
    vi.stubGlobal('fetch', fetchMock);
    setReauthHandler(() => Promise.resolve(false));
    const cancelled = await bff('/organisations/x/approve', { body: {} });
    expect(cancelled.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const handler = vi.fn(() => Promise.resolve(true));
    setReauthHandler(handler);
    const again = await bff('/organisations/x/approve', { body: {} });
    expect(again.ok).toBe(false);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
