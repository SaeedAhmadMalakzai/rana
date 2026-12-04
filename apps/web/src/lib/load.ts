import { ApiError } from './api/problem';
import type { Problem } from './api/types';

export type Loaded<T> = { ok: true; data: T } | { ok: false; problem: Problem };

/**
 * Run a page's data loading. API failures (unreachable or 5xx) become a value the page
 * renders as the "unavailable" state; not-found, redirects and other errors propagate.
 */
export async function safeLoad<T>(fn: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof ApiError && (e.status >= 500 || e.problem.code === 'unavailable')) {
      return { ok: false, problem: e.problem };
    }
    throw e;
  }
}
