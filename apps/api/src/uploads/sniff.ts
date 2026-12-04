import exifr from 'exifr';

export type EvidenceMime = 'image/jpeg' | 'image/png' | 'image/heic' | 'application/pdf';

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

/** The real file type from its first bytes; the client's Content-Type and file name are ignored. */
export function sniffMime(buf: Buffer): EvidenceMime | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp' && HEIF_BRANDS.has(buf.subarray(8, 12).toString('latin1'))) return 'image/heic';
  return null;
}

export const extensionOf = (mime: EvidenceMime): string =>
  ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'application/pdf': 'pdf' })[mime];

export interface PhotoMeta {
  lon: number | null;
  lat: number | null;
  takenAt: Date | null;
}

/** GPS and capture time from EXIF. Broken or missing EXIF is not an error: the photo just has no GPS. */
export async function readPhotoMeta(buf: Buffer): Promise<PhotoMeta> {
  const out: PhotoMeta = { lon: null, lat: null, takenAt: null };
  try {
    const gps = (await exifr.gps(buf)) as { latitude?: number; longitude?: number } | undefined;
    if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude) && Math.abs(gps.latitude!) <= 90 && Math.abs(gps.longitude!) <= 180) {
      out.lat = gps.latitude!;
      out.lon = gps.longitude!;
    }
  } catch {
    // no usable GPS block
  }
  try {
    const tags = (await exifr.parse(buf, { pick: ['DateTimeOriginal', 'CreateDate'] })) as { DateTimeOriginal?: Date; CreateDate?: Date } | undefined;
    const t = tags?.DateTimeOriginal ?? tags?.CreateDate;
    if (t instanceof Date && !Number.isNaN(t.getTime())) out.takenAt = t;
  } catch {
    // no usable date
  }
  return out;
}
