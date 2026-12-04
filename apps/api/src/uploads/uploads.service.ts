import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { audit } from '../common/audit';
import { RequestMeta } from '../common/http';
import { ApiError, conflict, invalidField, notFound } from '../common/problem';
import { sha256Hex } from '../common/ids';
import { env } from '../config/env';
import { UploadFields, UploadResult } from '../contract/schemas';
import { gpsInsideDistrict } from '../ledger/geo';
import { cleanImage, pdfActiveContent } from './evidence';
import { extensionOf, readPhotoMeta, sniffMime } from './sniff';
import { FILE_STORAGE, FileStorage } from './storage';

/** The most any deployment accepts (the multipart parser stops here). */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** What this deployment accepts: MAX_UPLOAD_MB, never above MAX_UPLOAD_BYTES. GET /meta reports it as maxUploadMb. */
export function maxUploadBytes(): number {
  return Math.min(env().MAX_UPLOAD_MB * 1024 * 1024, MAX_UPLOAD_BYTES);
}
/** Per organisation and rolling 24 hours (SEC-21). */
export const DAILY_UPLOAD_FILES = 300;
export const DAILY_UPLOAD_BYTES = 1024 * 1024 * 1024;
/** Uploads never attached to a record are deleted after this many days (decision 6, job runner). */
export const UNATTACHED_UPLOAD_DAYS = 7;
/** Record statuses whose evidence coordination may open (decision 6, SEC-12). */
const COORDINATOR_READABLE = ['submitted', 'flagged', 'verified', 'rejected'];

export interface IncomingFile {
  buffer: Buffer;
  size: number;
}

type Result = z.infer<typeof UploadResult>;
type GpsSource = 'exif' | 'device' | 'client';

interface UploadRow {
  id: string;
  kind: 'photo' | 'signed_list';
  sha256: string;
  gps_inside_district: boolean | null;
  gps_source: GpsSource | null;
}

const toResult = (r: UploadRow): Result => ({ id: r.id, kind: r.kind, gpsInsideDistrict: r.gps_inside_district, gpsSource: r.gps_source });

@Injectable()
export class UploadsService {
  constructor(
    private readonly db: DbService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  async create(auth: AuthContext, file: IncomingFile | undefined, fields: z.infer<typeof UploadFields>): Promise<{ created: boolean; body: Result }> {
    if (!file || !file.buffer?.length) throw invalidField('file', 'Attach a file.');
    if (file.size > maxUploadBytes()) throw new ApiError('payload_too_large', { detail: `Files can be at most ${env().MAX_UPLOAD_MB} MB.` });
    const mime = sniffMime(file.buffer);
    if (!mime) throw invalidField('file', 'Only JPEG or PNG photos and PDF signed lists are accepted.');
    // HEIC cannot be re-encoded here, so its metadata could not be removed (decision 6).
    if (mime === 'image/heic') throw invalidField('file', 'HEIC photos are not accepted. Send the photo as JPEG.');
    if (fields.kind === 'photo' && mime === 'application/pdf') throw invalidField('file', 'A photo must be a JPEG or PNG image.');
    if ((fields.lon === undefined) !== (fields.lat === undefined)) throw invalidField('lon', 'Give both lon and lat, or neither.');
    // 'device' (the app's own camera fix) is accepted only from the phone apps (decision 8).
    if (fields.gpsSource === 'device' && auth.client !== 'ios' && auth.client !== 'android') {
      throw invalidField('gpsSource', "gpsSource 'device' is accepted only from the ReliefLedger phone apps.");
    }
    if (fields.gpsSource && fields.lon === undefined) throw invalidField('gpsSource', 'gpsSource needs lon and lat.');
    const sha = sha256Hex(file.buffer);
    const orgId = auth.orgId!;

    const existing = await this.findByClientId(orgId, fields.clientId);
    if (existing) {
      if (existing.sha256 !== sha || existing.kind !== fields.kind) throw conflict('This clientId was already used for a different file.', [{ field: 'clientId', message: 'Already used.' }]);
      return { created: false, body: toResult(existing) };
    }
    await this.assertQuota(orgId, file.size);

    if (fields.districtPcode && !(await queryOne(this.db.pool, 'SELECT 1 FROM districts WHERE pcode = $1', [fields.districtPcode]))) {
      throw invalidField('districtPcode', 'This district does not exist.');
    }

    // Position and time come from the original; the stored copy carries no metadata.
    let stored: Buffer;
    let width: number | null = null;
    let height: number | null = null;
    let meta = { lon: null as number | null, lat: null as number | null, takenAt: null as Date | null };
    if (mime === 'application/pdf') {
      const active = pdfActiveContent(file.buffer);
      if (active) throw invalidField('file', 'This PDF contains scripts, automatic actions or attached files. Scan or print the signed list to a plain PDF.');
      stored = file.buffer;
    } else {
      meta = await readPhotoMeta(file.buffer);
      const clean = await cleanImage(file.buffer, mime);
      stored = clean.data;
      width = clean.width;
      height = clean.height;
    }
    const fromExif = meta.lon !== null && meta.lat !== null;
    const lon = fromExif ? meta.lon : (fields.lon ?? null);
    const lat = fromExif ? meta.lat : (fields.lat ?? null);
    const gpsSource: GpsSource | null = lon === null ? null : fromExif ? 'exif' : fields.gpsSource === 'device' ? 'device' : 'client';
    const takenAt = meta.takenAt ?? (fields.takenAt ? new Date(fields.takenAt) : null);
    const inside = lon !== null && lat !== null && fields.districtPcode ? await gpsInsideDistrict(this.db.pool, fields.districtPcode, lon, lat) : null;

    const id = randomUUID();
    const key = `uploads/${orgId}/${id}.${extensionOf(mime)}`;
    await this.storage.put(key, stored);
    try {
      // sha256 is the hash of the file as sent (same clientId + same file = a retry); size_bytes is what is stored.
      await this.db.pool.query(
        `INSERT INTO uploads (id, org_id, kind, client_id, storage_key, mime, size_bytes, sha256, gps_lon, gps_lat, gps_source, taken_at,
                              district_pcode, gps_inside_district, created_by, width, height)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [id, orgId, fields.kind, fields.clientId, key, mime, stored.length, sha, lon, lat, gpsSource, takenAt, fields.districtPcode ?? null, inside, auth.userId, width, height],
      );
    } catch (err) {
      await this.storage.remove(key).catch(() => undefined);
      if ((err as { code?: string }).code === '23505') {
        // Two identical uploads raced; the other one won. Answer like a retry.
        const again = await this.findByClientId(orgId, fields.clientId);
        if (again && again.sha256 === sha) return { created: false, body: toResult(again) };
        throw conflict('This clientId was already used for a different file.', [{ field: 'clientId', message: 'Already used.' }]);
      }
      throw err;
    }
    return { created: true, body: { id, kind: fields.kind, gpsInsideDistrict: inside, gpsSource } };
  }

  /** At most DAILY_UPLOAD_FILES files and DAILY_UPLOAD_BYTES per organisation in 24 hours (SEC-21). */
  private async assertQuota(orgId: string, size: number): Promise<void> {
    const q = await queryOne<{ n: number; bytes: number }>(
      this.db.pool,
      `SELECT count(*)::int AS n, COALESCE(sum(size_bytes), 0)::bigint AS bytes FROM uploads WHERE org_id = $1 AND created_at > now() - interval '24 hours'`,
      [orgId],
    );
    if ((q?.n ?? 0) >= DAILY_UPLOAD_FILES || (q?.bytes ?? 0) + size > DAILY_UPLOAD_BYTES) {
      throw new ApiError('rate_limited', {
        detail: `Your organisation uploaded ${q?.n ?? 0} files in the last 24 hours, the most allowed. Try again later or ask coordination.`,
        retryAfter: 3600,
      });
    }
  }

  private findByClientId(orgId: string, clientId: string) {
    return queryOne<UploadRow>(this.db.pool, `SELECT id, kind, sha256, gps_inside_district, gps_source FROM uploads WHERE org_id = $1 AND client_id = $2`, [orgId, clientId]);
  }

  /**
   * Evidence files are never public. The owning organisation reads its own; coordination
   * reads evidence of records in its queue or decided (not drafts, not loose uploads:
   * decision 6, SEC-12). Every download is written to the audit log.
   */
  async read(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ mime: string; data: Buffer; filename: string }> {
    const u = await queryOne<{ org_id: string; mime: string; storage_key: string; kind: string; distribution_id: string | null; assessment_id: string | null; d_status: string | null }>(
      this.db.pool,
      `SELECT u.org_id, u.mime, u.storage_key, u.kind, u.distribution_id, u.assessment_id, d.status AS d_status
         FROM uploads u LEFT JOIN distributions d ON d.id = u.distribution_id
        WHERE u.id = $1`,
      [id],
    );
    if (!u) throw notFound('This file');
    const own = auth.orgId !== null && auth.orgId === u.org_id;
    const coordination = !own && isCoordinator(auth) && (u.assessment_id !== null || (u.d_status !== null && COORDINATOR_READABLE.includes(u.d_status)));
    if (!own && !coordination) throw notFound('This file');
    const data = await this.storage.read(u.storage_key).catch(() => {
      throw notFound('This file');
    });
    await audit(this.db.pool, auth, meta, 'upload.download', 'upload', id, null, {
      kind: u.kind,
      distributionId: u.distribution_id,
      assessmentId: u.assessment_id,
      as: own ? 'organisation' : 'coordination',
    });
    const ext = u.mime === 'application/pdf' ? 'pdf' : u.mime === 'image/png' ? 'png' : u.mime === 'image/heic' ? 'heic' : 'jpg';
    return { mime: u.mime, data, filename: `${u.kind}-${id}.${ext}` };
  }

  /** Job runner: removes uploads never attached to a record after UNATTACHED_UPLOAD_DAYS (decision 6). */
  async purgeUnattached(limit = 500): Promise<number> {
    const rows = await queryRows<{ id: string; storage_key: string }>(
      this.db.pool,
      `DELETE FROM uploads WHERE id IN (
         SELECT id FROM uploads WHERE distribution_id IS NULL AND assessment_id IS NULL
            AND created_at < now() - make_interval(days => $1)
            AND NOT EXISTS (SELECT 1 FROM distributions d WHERE d.signed_list_upload_id = uploads.id)
          ORDER BY created_at LIMIT $2)
       RETURNING id, storage_key`,
      [UNATTACHED_UPLOAD_DAYS, limit],
    );
    // Files go after the rows are gone (a file without a row is unreachable; a row without a file would 404).
    for (const r of rows) await this.storage.remove(r.storage_key).catch(() => undefined);
    return rows.length;
  }
}
