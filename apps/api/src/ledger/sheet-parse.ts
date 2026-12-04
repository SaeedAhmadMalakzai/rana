import { inflateRawSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';

/**
 * Parses the bulk-import file (CSV or XLSX) into rows of text cells (SEC-3).
 * Pure and synchronous: it runs inside a worker thread (sheet.worker.ts) with a
 * time and memory limit, never on the API's event loop.
 * - XLSX is unzipped in two passes: the workbook and its relationships first, then
 *   only the worksheet they point to and the shared strings. All parts together
 *   may hold at most XLSX_UNCOMPRESSED_BUDGET bytes, a part may not inflate beyond
 *   the size its zip entry declares, and extreme compression ratios are refused.
 * - XML is read with a linear scanner (indexOf from the current position, stop at
 *   the first missing closing tag); no regular expression walks the XML.
 * - Formulas are never evaluated (only cached values are read), external
 *   references are never followed, and control characters are removed from cells.
 */

export const MAX_SHEET_BYTES = 2 * 1024 * 1024;
export const MAX_SHEET_ROWS = 5000;
export const MAX_COLUMNS = 40;
/** Uncompressed bytes read from one XLSX file, all parts together. */
export const XLSX_UNCOMPRESSED_BUDGET = 20 * 1024 * 1024;
/** A part larger than RATIO_GRACE_BYTES that inflates more than this many times its packed size is refused. */
export const MAX_COMPRESSION_RATIO = 200;
const RATIO_GRACE_BYTES = 1024 * 1024;
const MAX_SHARED_STRINGS = 1_000_000;

export class SheetError extends Error {}

/** Message contract between sheet.ts and sheet.worker.ts. */
export const SHEET_TASK = 'relief-ledger-sheet';
export type SheetReply = { ok: true; rows: string[][] } | { ok: false; message: string };

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const TOO_BIG = 'The workbook is too large or too tightly compressed to read safely. Save it as CSV, or split it into smaller files.';
const UNREADABLE_ZIP = 'The XLSX file could not be opened.';

export function isZip(buf: Buffer): boolean {
  return buf.length >= 4 && ZIP_MAGIC.every((b, i) => buf[i] === b);
}

/** C0 and C1 control characters and Unicode line/paragraph separators: never part of a cell value. */
const CELL_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

export function cleanCell(value: string): string {
  return value.replace(CELL_CONTROL, ' ').trim();
}

/** The whole file as rows of cleaned text cells; empty rows are dropped. Throws SheetError for files it refuses. */
export function parseSheet(buf: Buffer): string[][] {
  if (!buf.length) throw new SheetError('The file is empty.');
  if (buf.length > MAX_SHEET_BYTES) throw new SheetError('The file is larger than 2 MB.');
  const rows = isZip(buf) ? readXlsx(buf) : readCsv(buf);
  return rows.map((r) => r.map(cleanCell)).filter((r) => r.some((c) => c !== ''));
}

export function readCsv(buf: Buffer): string[][] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw new SheetError('Save the file as CSV with UTF-8 encoding.');
  }
  if (text.includes('\u0000')) throw new SheetError('This does not look like a CSV file.');
  try {
    const records = parse(text, { bom: true, relax_column_count: true, skip_empty_lines: true, trim: true, max_record_size: 20_000 }) as string[][];
    return records.map((r) => r.slice(0, MAX_COLUMNS).map((c) => String(c)));
  } catch {
    throw new SheetError('The CSV could not be read. Check the quotes and commas.');
  }
}

// ---------------------------------------------------------------------------
// XML helpers (linear)
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,8}|#[0-9]{1,10}|[a-z]{2,4});/g, (m, e: string) => {
    if (e.startsWith('#x')) return safeChar(parseInt(e.slice(2), 16), m);
    if (e.startsWith('#')) return safeChar(parseInt(e.slice(1), 10), m);
    return ENTITIES[e] ?? m;
  });
}

function safeChar(code: number, fallback: string): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback;
}

const isNameEnd = (ch: number): boolean => ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d || ch === 0x3e || ch === 0x2f; // space, tab, LF, CR, '>', '/'
const isSpace = (ch: number): boolean => ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d;

/** Position of the next `<name` start tag at or after `from` (not `<names…`), or -1. */
function nextTag(xml: string, name: string, from: number): number {
  const open = `<${name}`;
  for (let i = xml.indexOf(open, from); i >= 0; i = xml.indexOf(open, i + open.length)) {
    if (isNameEnd(xml.charCodeAt(i + open.length))) return i;
  }
  return -1;
}

interface Element {
  /** Attribute text of the start tag. */
  attrs: string;
  /** Text between the start and end tag ('' for `<x/>`). */
  body: string;
  /** Position just after the element. */
  end: number;
}

/**
 * The element starting at `start` (as found by nextTag), or null when its start tag
 * or closing tag is missing: the caller stops there instead of scanning again.
 */
function elementAt(xml: string, name: string, start: number): Element | null {
  const tagEnd = xml.indexOf('>', start);
  if (tagEnd < 0) return null;
  const nameEnd = start + name.length + 1;
  if (xml.charCodeAt(tagEnd - 1) === 0x2f) return { attrs: xml.slice(nameEnd, tagEnd - 1), body: '', end: tagEnd + 1 };
  const close = xml.indexOf(`</${name}>`, tagEnd + 1);
  if (close < 0) return null;
  return { attrs: xml.slice(nameEnd, tagEnd), body: xml.slice(tagEnd + 1, close), end: close + name.length + 3 };
}

/** Calls `fn` for each `<name>` element in order; stops at the first one that is not closed. */
function eachElement(xml: string, name: string, fn: (e: Element) => boolean | void): void {
  let pos = 0;
  for (;;) {
    const start = nextTag(xml, name, pos);
    if (start < 0) return;
    const el = elementAt(xml, name, start);
    if (!el) return;
    if (fn(el) === false) return;
    pos = el.end;
  }
}

/** Value of attribute `name` in a start tag's attribute text (`name="v"` or `name='v'`). */
export function attrOf(attrs: string, name: string): string | undefined {
  for (let i = attrs.indexOf(name); i >= 0; i = attrs.indexOf(name, i + name.length)) {
    if (i > 0 && !isSpace(attrs.charCodeAt(i - 1))) continue;
    let j = i + name.length;
    while (isSpace(attrs.charCodeAt(j))) j += 1;
    if (attrs[j] !== '=') continue;
    j += 1;
    while (isSpace(attrs.charCodeAt(j))) j += 1;
    const quote = attrs[j];
    if (quote !== '"' && quote !== "'") continue;
    const close = attrs.indexOf(quote, j + 1);
    return close < 0 ? undefined : attrs.slice(j + 1, close);
  }
  return undefined;
}

/** Removes `<rPh>` phonetic runs (reading aids, not part of the value). */
function withoutPhonetic(xml: string): string {
  if (!xml.includes('<rPh')) return xml;
  let out = '';
  let pos = 0;
  for (;;) {
    const start = nextTag(xml, 'rPh', pos);
    if (start < 0) break;
    out += xml.slice(pos, start);
    const el = elementAt(xml, 'rPh', start);
    if (!el) return out;
    pos = el.end;
  }
  return out + xml.slice(pos);
}

/** Text of a rich-text or inline-string body: every `<t>` joined. */
function textOf(xml: string): string {
  let out = '';
  eachElement(withoutPhonetic(xml), 't', (t) => {
    out += decodeXml(t.body);
  });
  return out;
}

/** Column letters of a cell reference ("BC12" → 54, zero-based); -1 when there are none. */
export function columnIndex(ref: string): number {
  let n = 0;
  let i = 0;
  for (; i < ref.length && i < 4; i += 1) {
    const c = ref.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

/** Excel stores dates as days since 1899-12-30. */
export function excelSerialToDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Zip (central directory only; inflate with a hard output limit)
// ---------------------------------------------------------------------------

interface ZipEntry {
  flags: number;
  method: number;
  packedSize: number;
  size: number;
  localOffset: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const EOCD_SIZE = 22;
const MAX_ZIP_COMMENT = 0xffff;

function zipEntries(buf: Buffer): Map<string, ZipEntry> {
  let eocd = -1;
  const lowest = Math.max(0, buf.length - EOCD_SIZE - MAX_ZIP_COMMENT);
  for (let i = buf.length - EOCD_SIZE; i >= lowest; i -= 1) {
    if (buf.readUInt32LE(i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new SheetError(UNREADABLE_ZIP);
  const count = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  // Zip64 and split archives are not needed for a 2 MB workbook.
  if (count === 0xffff || dirOffset === 0xffffffff || dirOffset + dirSize > eocd) throw new SheetError(UNREADABLE_ZIP);
  const entries = new Map<string, ZipEntry>();
  let p = dirOffset;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== SIG_CENTRAL) throw new SheetError(UNREADABLE_ZIP);
    const flags = buf.readUInt16LE(p + 8);
    const nameLength = buf.readUInt16LE(p + 28);
    const next = p + 46 + nameLength + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (next > eocd) throw new SheetError(UNREADABLE_ZIP);
    const name = buf.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLength);
    // Two entries with one name could be read differently by Excel and by us.
    if (entries.has(name)) throw new SheetError(UNREADABLE_ZIP);
    entries.set(name, {
      flags,
      method: buf.readUInt16LE(p + 10),
      packedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      localOffset: buf.readUInt32LE(p + 42),
    });
    p = next;
  }
  return entries;
}

/** Inflates one entry; never produces more than its declared size, nor more than the budget left. */
function readEntry(buf: Buffer, e: ZipEntry, budget: { left: number }): string {
  if (e.flags & 0x1) throw new SheetError('This workbook is protected with a password. Save it without one.');
  if (e.size > budget.left) throw new SheetError(TOO_BIG);
  if (e.size > RATIO_GRACE_BYTES && e.size > e.packedSize * MAX_COMPRESSION_RATIO) throw new SheetError(TOO_BIG);
  const h = e.localOffset;
  if (h + 30 > buf.length || buf.readUInt32LE(h) !== SIG_LOCAL) throw new SheetError(UNREADABLE_ZIP);
  const start = h + 30 + buf.readUInt16LE(h + 26) + buf.readUInt16LE(h + 28);
  const end = start + e.packedSize;
  if (end > buf.length) throw new SheetError(UNREADABLE_ZIP);
  const packed = buf.subarray(start, end);
  let data: Buffer;
  if (e.method === 0) {
    if (e.packedSize !== e.size) throw new SheetError(UNREADABLE_ZIP);
    data = packed;
  } else if (e.method === 8) {
    try {
      // Stops as soon as the output passes the declared size (a lying header cannot inflate more).
      data = inflateRawSync(packed, { maxOutputLength: Math.max(1, e.size) });
    } catch {
      throw new SheetError(UNREADABLE_ZIP);
    }
  } else {
    throw new SheetError(UNREADABLE_ZIP);
  }
  budget.left -= data.length;
  return data.toString('utf8');
}

const WORKBOOK = 'xl/workbook.xml';
const WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels';
const SHARED_STRINGS = 'xl/sharedStrings.xml';
const DEFAULT_SHEET = 'xl/worksheets/sheet1.xml';
const SHEET_PATH = /^worksheets\/sheet\d{1,4}\.xml$/;

/** The path of the first worksheet, from the workbook and its relationships. */
function firstSheetPath(workbook: string, rels: string): string {
  const first = nextTag(workbook, 'sheet', 0);
  const id = first < 0 ? undefined : attrOf(elementAt(workbook, 'sheet', first)?.attrs ?? '', 'r:id');
  if (!id) return DEFAULT_SHEET;
  let target: string | undefined;
  eachElement(rels, 'Relationship', (r) => {
    if (attrOf(r.attrs, 'Id') !== id) return true;
    target = attrOf(r.attrs, 'Target');
    return false;
  });
  const relative = target?.replace(/^\/?xl\//, '').replace(/^\//, '');
  return relative && SHEET_PATH.test(relative) ? `xl/${relative}` : DEFAULT_SHEET;
}

function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  eachElement(xml, 'si', (si) => {
    if (out.length >= MAX_SHARED_STRINGS) throw new SheetError(TOO_BIG);
    out.push(textOf(si.body));
  });
  return out;
}

/** The first worksheet of an XLSX workbook as rows of text cells (at most MAX_SHEET_ROWS + 2 non-empty rows). */
export function readXlsx(buf: Buffer): string[][] {
  const entries = zipEntries(buf);
  const budget = { left: XLSX_UNCOMPRESSED_BUDGET };
  // Pass 1: the workbook and its relationships only.
  const wbEntry = entries.get(WORKBOOK);
  if (!wbEntry) throw new SheetError('This is not an XLSX workbook.');
  const workbook = readEntry(buf, wbEntry, budget);
  const relsEntry = entries.get(WORKBOOK_RELS);
  const rels = relsEntry ? readEntry(buf, relsEntry, budget) : '';
  // Pass 2: the one worksheet they point to, and the shared strings.
  const sheetEntry = entries.get(firstSheetPath(workbook, rels));
  if (!sheetEntry) throw new SheetError('The first worksheet is missing.');
  const sharedEntry = entries.get(SHARED_STRINGS);
  if (sharedEntry && sharedEntry.size + sheetEntry.size > budget.left) throw new SheetError(TOO_BIG);
  const sheet = readEntry(buf, sheetEntry, budget);
  const shared = sharedEntry ? sharedStrings(readEntry(buf, sharedEntry, budget)) : [];

  const rows: string[][] = [];
  let filled = 0;
  eachElement(sheet, 'row', (rowEl) => {
    const row: string[] = [];
    let next = 0;
    eachElement(rowEl.body, 'c', (c) => {
      const ref = attrOf(c.attrs, 'r');
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      if (col < 0 || col >= MAX_COLUMNS) return true;
      const type = attrOf(c.attrs, 't');
      const vStart = nextTag(c.body, 'v', 0);
      const v = vStart < 0 ? undefined : elementAt(c.body, 'v', vStart)?.body;
      let value = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = textOf(c.body);
      else if (v !== undefined) value = decodeXml(v); // numbers, booleans, cached formula results (formulas are never evaluated)
      while (row.length < col) row.push('');
      row[col] = cleanCell(value);
      return true;
    });
    rows.push(row);
    if (row.some((cell) => cell !== '')) filled += 1;
    // One row past the limit is enough for the caller to report "too many rows".
    return filled <= MAX_SHEET_ROWS + 1;
  });
  return rows;
}
