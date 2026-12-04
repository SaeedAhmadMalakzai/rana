import type { Problem } from './types';

/** An API failure carried as RFC 9457 problem details. */
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem.detail ?? problem.title);
    this.name = 'ApiError';
    this.status = problem.status;
    this.problem = problem;
  }
}

function isProblem(value: unknown): value is Problem {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Problem).status === 'number' &&
    typeof (value as Problem).title === 'string'
  );
}

/** Read a failed response into a Problem, even when the body is not problem+json. */
export async function readProblem(res: Response): Promise<Problem> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const requestId = safeRequestId(res.headers.get('x-request-id'));
  if (isProblem(body)) {
    return { ...body, code: body.code ?? codeForStatus(res.status), ...(requestId ? { requestId } : {}) };
  }
  return {
    type: 'about:blank',
    title: res.statusText || 'Request failed',
    status: res.status,
    code: codeForStatus(res.status),
    ...(requestId ? { requestId } : {}),
  };
}

/** Request ids are shown to people and quoted back; accept only short plain tokens. */
export function safeRequestId(v: string | null): string | null {
  return v && /^[A-Za-z0-9-]{4,64}$/.test(v) ? v : null;
}

export function codeForStatus(status: number): string {
  switch (status) {
    case 400:
    case 422:
      return 'validation';
    case 401:
      return 'unauthenticated';
    case 403:
      return 'forbidden';
    case 404:
      return 'not_found';
    case 409:
      return 'conflict';
    case 413:
      return 'payload_too_large';
    case 429:
      return 'rate_limited';
    default:
      return 'server_error';
  }
}

/** A problem for when the API cannot be reached at all. */
export function unreachableProblem(): Problem {
  return {
    type: 'https://relief-ledger.example/problems/unavailable',
    title: 'The ledger is not reachable right now',
    status: 503,
    code: 'unavailable',
    detail: 'Please try again in a minute. Nothing you entered has been lost.',
  };
}

/** Field errors keyed by field path ("lines[0].quantity"). */
export function fieldErrors(problem: Problem | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of problem?.errors ?? []) {
    if (!out[e.field]) out[e.field] = e.message;
  }
  return out;
}
