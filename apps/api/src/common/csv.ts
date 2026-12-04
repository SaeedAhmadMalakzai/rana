/**
 * CSV output with formula-injection protection (SEC-20).
 * - Every text cell is quoted, so a separator inside it (comma, semicolon, tab)
 *   never splits it, whatever list separator the spreadsheet program uses.
 * - A text cell whose first non-blank character is = + - @, or that starts with a
 *   tab, carriage return or line feed, gets a leading apostrophe so spreadsheet
 *   programs show it as text instead of running it.
 * Numbers and booleans are written bare and are never prefixed.
 */
const DANGEROUS_START = /^[\t\r\n]|^\s*[=+\-@]/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  let s = Array.isArray(value) ? value.join('; ') : value instanceof Date ? value.toISOString() : String(value);
  if (DANGEROUS_START.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const lines = [columns.map(csvCell).join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
