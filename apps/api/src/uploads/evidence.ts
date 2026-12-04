import { inflateSync } from 'node:zlib';
import sharp from 'sharp';
import { invalidField } from '../common/problem';

/**
 * Evidence files are cleaned before they are stored (decision 6, SEC-8, SEC-21).
 * - Photos: the header is read first and images over 40 megapixels are refused
 *   before any pixel is decoded. The stored copy is re-encoded (long edge at most
 *   2,560 px, orientation applied) and carries no metadata at all: no EXIF, GPS,
 *   camera serial, owner name or XMP. Position and time are read from the
 *   original first and kept in the database.
 * - PDFs (signed lists only): refused when they carry scripts, automatic actions,
 *   launch actions, forms that send data, or embedded files, also inside
 *   compressed streams and behind #xx-escaped names.
 */

export const MAX_IMAGE_PIXELS = 40_000_000;
export const MAX_IMAGE_EDGE = 2560;
const JPEG_QUALITY = 85;

// Decoded images are not kept in memory between uploads.
sharp.cache(false);

export interface CleanImage {
  data: Buffer;
  width: number;
  height: number;
}

/** Re-encodes a JPEG or PNG without metadata. Throws a 400 problem for unreadable or oversized images. */
export async function cleanImage(buf: Buffer, mime: 'image/jpeg' | 'image/png'): Promise<CleanImage> {
  const opts = { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' as const };
  let width = 0;
  let height = 0;
  try {
    const meta = await sharp(buf, { ...opts, limitInputPixels: false }).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
  } catch {
    throw invalidField('file', 'This image could not be read. Take or export the photo again.');
  }
  if (!width || !height) throw invalidField('file', 'This image could not be read. Take or export the photo again.');
  if (width * height > MAX_IMAGE_PIXELS) {
    throw invalidField('file', `This image is too large (${Math.round((width * height) / 1e6)} megapixels; at most 40). Send a smaller photo.`);
  }
  try {
    const pipeline = sharp(buf, opts).rotate().resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: 'inside', withoutEnlargement: true });
    const encoded = mime === 'image/png' ? pipeline.png({ compressionLevel: 9 }) : pipeline.jpeg({ quality: JPEG_QUALITY, mozjpeg: true });
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    throw invalidField('file', 'This image could not be read. Take or export the photo again.');
  }
}

/** PDF names that run something or carry another file. Compared after #xx escapes are decoded. */
const ACTIVE_NAMES = new Set([
  'JavaScript',
  'JS',
  'OpenAction',
  'AA',
  'Launch',
  'EmbeddedFile',
  'EmbeddedFiles',
  'RichMedia',
  'XFA',
  'SubmitForm',
  'ImportData',
  'GoToE',
]);

/** Inflated bytes scanned per PDF, in total. A file that needs more is refused (compression bomb). */
const PDF_INFLATE_BUDGET = 32 * 1024 * 1024;
const NAME_TOKEN = /\/((?:[A-Za-z0-9_.+-]|#[0-9A-Fa-f]{2})+)/g;

function activeNameIn(text: string): string | null {
  NAME_TOKEN.lastIndex = 0;
  for (let m = NAME_TOKEN.exec(text); m; m = NAME_TOKEN.exec(text)) {
    const name = m[1]!.includes('#') ? m[1]!.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16))) : m[1]!;
    if (ACTIVE_NAMES.has(name)) return name;
  }
  return null;
}

/** The first active-content name found in a PDF (raw text and inflated streams), or null. */
export function pdfActiveContent(buf: Buffer): string | null {
  const text = buf.toString('latin1');
  const direct = activeNameIn(text);
  if (direct) return direct;
  let budget = PDF_INFLATE_BUDGET;
  let from = 0;
  for (;;) {
    const start = text.indexOf('stream', from);
    if (start < 0) break;
    // "endstream" also contains "stream": skip it.
    if (start >= 3 && text.startsWith('end', start - 3)) {
      from = start + 6;
      continue;
    }
    let body = start + 6;
    if (text[body] === '\r') body += 1;
    if (text[body] === '\n') body += 1;
    const end = text.indexOf('endstream', body);
    if (end < 0) break;
    from = end + 9;
    if (end - body < 2) continue;
    let inflated: Buffer;
    try {
      inflated = inflateSync(buf.subarray(body, end), { maxOutputLength: budget });
    } catch (err) {
      if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) return 'compressed content too large to check';
      continue; // not a Flate stream (images, plain text): the raw scan above covered it
    }
    budget -= inflated.length;
    const hidden = activeNameIn(inflated.toString('latin1'));
    if (hidden) return hidden;
    if (budget <= 0) return 'compressed content too large to check';
  }
  return null;
}
