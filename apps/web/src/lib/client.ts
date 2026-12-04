'use client';
// Browser-side calls to the BFF (/bff/...). Tokens never reach this code; the
// BFF attaches them from httpOnly cookies. Every failure comes back as a Problem.
import type { Problem } from './api/types';
import { problemErrorMessage } from './problems';
import { needsReauth, requestReauth } from './reauth';

export type BffResult<T> = { ok: true; status: number; data: T } | { ok: false; problem: Problem };

const OFFLINE: Problem = {
  type: 'https://relief-ledger.example/problems/unavailable',
  title: 'No connection',
  status: 0,
  code: 'unavailable',
  detail: 'Check the connection and try again. Nothing you entered has been lost.',
};

export async function bff<T>(
  path: string,
  init: { method?: string; body?: unknown; form?: FormData; signal?: AbortSignal; afterReauth?: boolean } = {},
): Promise<BffResult<T>> {
  const method = init.method ?? (init.body !== undefined || init.form ? 'POST' : 'GET');
  const headers: Record<string, string> = { accept: 'application/json' };
  let body: BodyInit | undefined;
  if (init.form) body = init.form;
  else if (init.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  let res: Response;
  try {
    res = await fetch(path.startsWith('/bff/') ? path : `/bff${path}`, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: init.signal,
    });
  } catch {
    return { ok: false, problem: OFFLINE };
  }
  if (res.status === 204) return { ok: true, status: 204, data: undefined as T };
  const type = res.headers.get('content-type') ?? '';
  const json = type.includes('json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const p = json as Partial<Problem> | null;
    const problem: Problem = {
      type: p?.type ?? 'about:blank',
      title: p?.title ?? 'Something went wrong',
      status: res.status,
      code: p?.code ?? (res.status === 401 ? 'unauthenticated' : 'server_error'),
      detail: p?.detail,
      errors: p?.errors,
      ...(p?.duplicateOf ? { duplicateOf: p.duplicateOf } : {}),
      ...(p?.existing ? { existing: p.existing } : {}),
    };
    // SEC-28: sign in again in the dialog, then send the same request once more.
    if (needsReauth(problem) && !init.afterReauth && (await requestReauth())) return bff<T>(path, { ...init, afterReauth: true });
    return { ok: false, problem };
  }
  return { ok: true, status: res.status, data: json as T };
}

/** One UUID per form, made once when the form opens (idempotent writes). */
export function newClientId(): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  // Fallback for older browsers without randomUUID: RFC 4122 v4 from getRandomValues.
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Field errors from a problem, keyed by contract field path. */
export function problemFields(problem: Problem | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of problem?.errors ?? []) if (!out[e.field]) out[e.field] = problemErrorMessage(e);
  return out;
}
