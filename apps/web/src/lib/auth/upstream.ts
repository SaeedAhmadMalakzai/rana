// Calls from the session route handlers to the API's /auth endpoints.
import type { NextRequest } from 'next/server';
import { readProblem, unreachableProblem } from '../api/problem';
import type { Problem } from '../api/types';
import { forwardedHeaders } from '../bff';
import { API_TIMEOUT_MS, API_URL } from '../config';

export type Upstream<T> = { ok: true; status: number; data: T } | { ok: false; problem: Problem };

export async function postAuth<T>(req: NextRequest, path: string, body: unknown): Promise<Upstream<T>> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...forwardedHeaders(req) },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, problem: await readProblem(res) };
    const data = res.status === 204 ? (null as T) : ((await res.json()) as T);
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, problem: unreachableProblem() };
  }
}
