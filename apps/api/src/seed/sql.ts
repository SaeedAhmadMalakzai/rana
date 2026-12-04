import type { PoolClient } from 'pg';

const MAX_PARAMS = 60_000;

/**
 * Multi-row INSERT with bound parameters. Table, column and conflict clauses
 * are code constants (never user input); every value is a parameter.
 */
export async function insertRows(
  client: PoolClient,
  table: string,
  columns: readonly string[],
  rows: readonly unknown[][],
  conflict = '',
  casts: Record<string, string> = {},
): Promise<number> {
  if (!rows.length) return 0;
  const perBatch = Math.max(1, Math.floor(MAX_PARAMS / columns.length));
  let affected = 0;
  for (let start = 0; start < rows.length; start += perBatch) {
    const batch = rows.slice(start, start + perBatch);
    const params: unknown[] = [];
    const tuples = batch.map((row) => {
      if (row.length !== columns.length) throw new Error(`insertRows(${table}): row has ${row.length} values, expected ${columns.length}`);
      const ph = row.map((v, i) => {
        params.push(v);
        const cast = casts[columns[i]!];
        return cast ? `$${params.length}::${cast}` : `$${params.length}`;
      });
      return `(${ph.join(',')})`;
    });
    const res = await client.query(`INSERT INTO ${table} (${columns.join(',')}) VALUES ${tuples.join(',')} ${conflict}`, params);
    affected += res.rowCount ?? 0;
  }
  return affected;
}

/** `col = EXCLUDED.col` for every column except the key columns. */
export const updateAllExcept = (columns: readonly string[], keys: readonly string[]): string =>
  columns
    .filter((c) => !keys.includes(c))
    .map((c) => `${c} = EXCLUDED.${c}`)
    .join(', ');
