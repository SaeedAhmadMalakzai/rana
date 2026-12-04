import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { strToU8, zipSync } from 'fflate';
import { MAX_SHEET_BYTES, SHEET_TASK, SheetError, type SheetReply } from './sheet-parse';

export {
  cleanCell,
  columnIndex,
  decodeXml,
  excelSerialToDate,
  isZip,
  MAX_COLUMNS,
  MAX_SHEET_BYTES,
  MAX_SHEET_ROWS,
  parseSheet,
  readCsv,
  readXlsx,
  SheetError,
  XLSX_UNCOMPRESSED_BUDGET,
} from './sheet-parse';

/**
 * Reads the bulk-import file (CSV or XLSX) into rows of text cells (SEC-3).
 * Parsing (sheet-parse.ts) runs in a worker thread with a time limit and
 * resourceLimits, so a hostile file can neither block the API's event loop nor
 * exhaust its memory. One file per organisation at a time, and at most
 * MAX_PARALLEL_SHEETS files in the whole process (a few more may wait).
 */

export const SHEET_PARSE_TIMEOUT_MS = 5_000;
export const MAX_PARALLEL_SHEETS = 2;
const MAX_WAITING_SHEETS = 8;
const WORKER_LIMITS = { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, codeRangeSizeMb: 16, stackSizeMb: 4 };

/** The file is fine but cannot be read right now (answered with 429). */
export class SheetBusyError extends Error {}

// From TypeScript source (tests) the worker loads through tsx; the built API runs dist/ledger/sheet.worker.js.
const FROM_SOURCE = __filename.endsWith('.ts');
const WORKER_FILE = path.join(__dirname, `sheet.worker${FROM_SOURCE ? '.ts' : '.js'}`);
const workerExecArgv = (): string[] => (FROM_SOURCE ? ['--import', pathToFileURL(require.resolve('tsx')).href] : []);

const busyOwners = new Set<string>();
let running = 0;
const waiting: (() => void)[] = [];

async function takeSlot(): Promise<void> {
  if (running < MAX_PARALLEL_SHEETS) {
    running += 1;
    return;
  }
  if (waiting.length >= MAX_WAITING_SHEETS) throw new SheetBusyError('Many files are being checked right now. Try again in a minute.');
  // The slot is handed over by giveSlot (running stays the same).
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function giveSlot(): void {
  const next = waiting.shift();
  if (next) next();
  else running -= 1;
}

/**
 * Parses an uploaded sheet off the event loop. `owner` (the organisation) may have
 * one file in progress at a time. Throws SheetError for a file that is refused and
 * SheetBusyError when the owner or the process is busy.
 */
export async function readSheet(buf: Buffer, owner: string, timeoutMs = SHEET_PARSE_TIMEOUT_MS): Promise<string[][]> {
  if (!buf.length) throw new SheetError('The file is empty.');
  if (buf.length > MAX_SHEET_BYTES) throw new SheetError('The file is larger than 2 MB.');
  if (busyOwners.has(owner)) throw new SheetBusyError('A file from your organisation is still being checked. Wait for it to finish, then try again.');
  busyOwners.add(owner);
  try {
    await takeSlot();
    try {
      return await parseInWorker(buf, timeoutMs);
    } finally {
      giveSlot();
    }
  } finally {
    busyOwners.delete(owner);
  }
}

function parseInWorker(buf: Buffer, timeoutMs: number): Promise<string[][]> {
  return new Promise<string[][]>((resolve, reject) => {
    // workerData is copied into the worker; the request's buffer is never transferred or shared.
    const worker = new Worker(WORKER_FILE, {
      workerData: { task: SHEET_TASK, bytes: new Uint8Array(buf) },
      execArgv: workerExecArgv(),
      resourceLimits: WORKER_LIMITS,
    });
    let settled = false;
    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
      void worker.terminate();
    };
    const timer = setTimeout(
      () => settle(() => reject(new SheetError('Reading this file took too long. Save it as CSV, or split it into smaller files.'))),
      timeoutMs,
    );
    worker.once('message', (reply: SheetReply) => settle(() => (reply.ok ? resolve(reply.rows) : reject(new SheetError(reply.message)))));
    worker.once('error', (err: Error & { code?: string }) =>
      settle(() =>
        reject(
          err.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? new SheetError('Reading this file needs too much memory. Save it as CSV, or split it into smaller files.')
            : new Error(`Sheet worker failed (${err.code ?? 'error'})`),
        ),
      ),
    );
    worker.once('exit', (code) => settle(() => reject(new Error(`Sheet worker exited without a reply (${code})`))));
  });
}

// ---------------------------------------------------------------------------
// Writing: the bulk-import template as an Excel workbook (contract issue W-22)
// ---------------------------------------------------------------------------

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
/** Cell styles in the workbook below: 1 = bold header, 2 = text (so Excel keeps codes and dates as typed). */
const STYLE_HEADER = 1;
const STYLE_TEXT = 2;
const TEMPLATE_COLUMN_WIDTH = 20;

const escapeXml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

export function columnName(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * A one-sheet XLSX workbook: the first row is a bold header, numbers are
 * number cells, everything else is text. Inline strings only (no formulas).
 */
export function writeXlsx(sheetName: string, rows: (string | number)[][]): Buffer {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const sheetRows = rows
    .map((row, ri) => {
      const cells = row
        .map((value, ci) => {
          const ref = `${columnName(ci)}${ri + 1}`;
          if (typeof value === 'number' && ri > 0) return `<c r="${ref}"><v>${value}</v></c>`;
          const style = ri === 0 ? STYLE_HEADER : STYLE_TEXT;
          return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${escapeXml(String(value))}</t></is></c>`;
        })
        .join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    })
    .join('');
  const files: Record<string, string> = {
    '[Content_Types].xml':
      `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
    '_rels/.rels': `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">` +
      `<Relationship Id="rId1" Type="${NS_REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="${NS_REL}/styles" Target="styles.xml"/>` +
      '</Relationships>',
    'xl/styles.xml':
      `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}">` +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>' +
      '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>',
    'xl/worksheets/sheet1.xml':
      `${XML_HEAD}<worksheet xmlns="${NS_MAIN}">` +
      `<cols><col min="1" max="${cols}" width="${TEMPLATE_COLUMN_WIDTH}" customWidth="1"/></cols>` +
      `<sheetData>${sheetRows}</sheetData></worksheet>`,
  };
  const zipped = zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])), { level: 6, mtime: new Date('2026-01-01T00:00:00Z') });
  return Buffer.from(zipped);
}
