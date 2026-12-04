// Small RFC 4180 CSV reader/writer for the bulk upload screen (W11). Pure; unit tested.

/** Parse CSV text into rows of cells. Handles quotes, escaped quotes, CRLF and a BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/**
 * Every cell is quoted, so no separator a spreadsheet might use (`;`, tab) can split a cell and
 * start a formula in the second half (SEC-20). No apostrophe is added: this writer only rebuilds the
 * user's own edited rows to send back to the API's importer (W11), which would keep the apostrophe
 * as part of the value. Files people download come from the API, which applies the formula guard.
 */
function escapeCell(v: string): string {
  return `"${v.replace(/"/g, '""')}"`;
}

/** Rows of cells → CSV text with CRLF line ends. */
export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map(escapeCell).join(',')).join('\r\n') + '\r\n';
}

/** The bulk template's columns (API contract). */
export const BULK_COLUMNS = ['delivered_on', 'district_pcode', 'place_name', 'item_code', 'quantity', 'households_reached', 'pledge_id', 'note'] as const;
export type BulkColumn = (typeof BULK_COLUMNS)[number];

/** Map an API error field ("lines[0].quantity", "placeId", "quantity") to a template column. */
export function columnForField(field: string): BulkColumn | null {
  const f = field.toLowerCase();
  if (f.includes('deliveredon') || f.includes('delivered_on') || f === 'date') return 'delivered_on';
  if (f.includes('districtpcode') || f.includes('district')) return 'district_pcode';
  if (f.includes('place')) return 'place_name';
  if (f.includes('itemcode') || f.includes('item_code') || f === 'item') return 'item_code';
  if (f.includes('quantity') || f === 'qty') return 'quantity';
  if (f.includes('household') || f.includes('reached')) return 'households_reached';
  if (f.includes('pledge')) return 'pledge_id';
  if (f.includes('note')) return 'note';
  return null;
}
