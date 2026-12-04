import type { Pool } from 'pg';
import type { Fetcher } from './fetch';

/** What a source's refresh is given: the database, a way to call the publisher, the clock and a log line. */
export interface RefreshContext {
  pool: Pool;
  fetch: Fetcher;
  now: Date;
  log: (msg: string) => void;
  /** What the last successful check of this source recorded (empty the first time). */
  previous: Record<string, unknown>;
}

/** What one check of a source did. */
export interface RefreshOutcome {
  /** Stored rows added, changed or removed. Zero means the publisher had nothing new. */
  changed: number;
  /** The publisher's own last-modified stamp, when it gives one (ISO 8601). */
  sourceModifiedAt?: string | null;
  /** Small facts about the check, kept for the next one and for operators. */
  detail: Record<string, unknown>;
}

/** `ON CONFLICT` clause that rewrites a row only when a value differs, so the row count is the number of real changes. */
export function upsertChanged(table: string, columns: readonly string[], key: string): string {
  const rest = columns.filter((c) => c !== key);
  return (
    `ON CONFLICT (${key}) DO UPDATE SET ${rest.map((c) => `${c} = EXCLUDED.${c}`).join(', ')} ` +
    `WHERE (${rest.map((c) => `${table}.${c}`).join(', ')}) IS DISTINCT FROM (${rest.map((c) => `EXCLUDED.${c}`).join(', ')})`
  );
}

export const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
