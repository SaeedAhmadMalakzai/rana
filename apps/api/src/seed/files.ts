import { readFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { unzipSync } from 'fflate';
import { API_ROOT } from '../config/env';

/** Repository root (apps/api/../..). Source data is read from here, never written. */
export const REPO_ROOT = path.resolve(API_ROOT, '..', '..');
export const dataPath = (...p: string[]): string => path.join(REPO_ROOT, 'data', ...p);

/** Reads a CSV with a header row into plain string records. Source files are treated as untrusted data. */
export function readCsv(file: string): Record<string, string>[] {
  const text = readFileSync(file, 'utf8');
  return parse(text, { columns: true, bom: true, skip_empty_lines: true, relax_column_count: false, trim: false }) as Record<string, string>[];
}

/** Extracts named members of a zip archive into memory (nothing is written to disk). */
export function readZipMembers(zipFile: string, names: string[]): Record<string, string> {
  const wanted = new Set(names);
  const files = unzipSync(readFileSync(zipFile), { filter: (f) => wanted.has(f.name) });
  const out: Record<string, string> = {};
  for (const n of names) {
    const buf = files[n];
    if (!buf) throw new Error(`${n} not found in ${path.basename(zipFile)}`);
    out[n] = new TextDecoder().decode(buf);
  }
  return out;
}

export const int = (v: string | undefined): number => {
  const n = Number.parseFloat((v ?? '').trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

/** A whole number that keeps its sign (FTS corrections are negative amounts, DB-8); 0 when empty. */
export const signedInt = (v: string | undefined): number => {
  const n = Number.parseFloat((v ?? '').trim());
  return Number.isFinite(n) ? Math.round(n) : 0;
};

export const intOrNull = (v: string | undefined): number | null => {
  const s = (v ?? '').trim();
  if (!s) return null;
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? Math.round(n) : null;
};

export const numOrNull = (v: string | undefined): number | null => {
  const s = (v ?? '').trim();
  if (!s) return null;
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : null;
};

export const textOrNull = (v: string | undefined): string | null => {
  const s = (v ?? '').trim();
  return s ? s : null;
};

// ---------------------------------------------------------------------------
// Placeholder evidence files for seeded records (the real photos and signed
// lists do not exist; seeded uploads point at these clearly labelled files).
// ---------------------------------------------------------------------------

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

/** A valid grey PNG with a darker diagonal band, used as "demo photo". */
export function placeholderPng(width = 320, height = 200): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const band = Math.abs(x - y * 1.6) < 18;
      const v = band ? 0x9a : 0xe4;
      raw[row + 1 + x * 3] = v;
      raw[row + 2 + x * 3] = v;
      raw[row + 3 + x * 3] = band ? 0xaa : 0xe6;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A one-page PDF that says it is a placeholder for a signed list. */
export function placeholderPdf(): Buffer {
  const text = 'ReliefLedger demo data: placeholder for a signed distribution list. No names.';
  const content = `BT /F1 12 Tf 50 750 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
