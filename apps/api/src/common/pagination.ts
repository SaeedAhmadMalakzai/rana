import { z } from 'zod';
import { ApiError } from './problem';

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

export const limitSchema = z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT);
export const cursorSchema = z.string().max(500).optional();

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Opaque keyset cursor: base64url(JSON array of the last row's sort keys). */
export function encodeCursor(keys: (string | number)[]): string {
  return Buffer.from(JSON.stringify(keys), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined, arity: number): (string | number)[] | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      parsed.length === arity &&
      parsed.every((v) => (typeof v === 'string' && v.length <= 200) || (typeof v === 'number' && Number.isFinite(v)))
    ) {
      return parsed as (string | number)[];
    }
  } catch {
    // fall through to the validation error below
  }
  throw new ApiError('validation', { errors: [{ field: 'cursor', message: 'The cursor is not valid. Start again without it.' }] });
}

/** Fetch limit+1 rows, then call this to build the page. */
export function toPage<R, T>(rows: R[], limit: number, map: (r: R) => T, keysOf: (r: R) => (string | number)[]): Page<T> {
  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  const last = slice[slice.length - 1];
  return { items: slice.map(map), nextCursor: hasMore && last ? encodeCursor(keysOf(last)) : null };
}

/**
 * Keyset timestamps travel as text with microseconds (DB-2). A JS Date keeps only
 * milliseconds, so rows sharing a microsecond timestamp would be skipped.
 * `tsKey('p.created_at')` is the SQL for the cursor value of a timestamptz column.
 */
export const tsKey = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The (timestamp, id) pair of a decoded cursor, checked so a crafted cursor is a 400, never a database error. */
export function timeIdCursor(c: (string | number)[] | null): [string, string] | null {
  if (!c) return null;
  const [t, id] = c;
  if (typeof t !== 'string' || !CURSOR_TS.test(t) || typeof id !== 'string' || !UUID_RE.test(id)) {
    throw new ApiError('validation', { errors: [{ field: 'cursor', message: 'The cursor is not valid. Start again without it.' }] });
  }
  return [t, id];
}
