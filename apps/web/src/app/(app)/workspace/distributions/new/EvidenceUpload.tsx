'use client';
// W10 evidence: photos and a scanned signed list, uploaded as soon as they are chosen.
import { useState } from 'react';
import styles from '@/components/workspace/form.module.css';
import { bff, newClientId } from '@/lib/client';

export type UploadedFile = {
  key: string;
  name: string;
  size: number;
  ext: string;
  kind: 'photo' | 'signed_list';
  state: 'uploading' | 'done' | 'error';
  id?: string;
  gpsInsideDistrict?: boolean | null;
  error?: string;
};

/** Used when the API does not say (GET /meta maxUploadMb); the most any deployment accepts. */
export const DEFAULT_MAX_UPLOAD_MB = 8;
// HEIC is refused by the API since 2026-11-20 (send JPEG).
const ACCEPT = ['image/jpeg', 'image/png', 'application/pdf'];
const MAX_PHOTOS = 6;

function sizeText(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

type Props = {
  files: UploadedFile[];
  onChange: (update: (f: UploadedFile[]) => UploadedFile[]) => void;
  /** Largest file this deployment's API accepts, in MB. */
  maxMb?: number;
};

export function EvidenceUpload({ files, onChange, maxMb = DEFAULT_MAX_UPLOAD_MB }: Props) {
  const [drag, setDrag] = useState(false);
  const maxBytes = maxMb * 1024 * 1024;

  async function upload(list: FileList | null) {
    if (!list) return;
    for (const file of Array.from(list)) {
      const key = newClientId();
      const ext = (file.name.split('.').pop() ?? '').toUpperCase().slice(0, 4);
      const kind: UploadedFile['kind'] = file.type === 'application/pdf' ? 'signed_list' : 'photo';
      const base: UploadedFile = { key, name: file.name, size: file.size, ext, kind, state: 'uploading' };
      if (/\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type)) {
        onChange((f) => [...f, { ...base, state: 'error', error: 'HEIC is not taken. Save the photo as JPG first' }]);
        continue;
      }
      if (!ACCEPT.includes(file.type) && !/\.(jpe?g|png|pdf)$/i.test(file.name)) {
        onChange((f) => [...f, { ...base, state: 'error', error: 'Only JPG, PNG or PDF' }]);
        continue;
      }
      if (file.size > maxBytes) {
        onChange((f) => [...f, { ...base, state: 'error', error: `Larger than ${maxMb} MB` }]);
        continue;
      }
      onChange((f) => [...f, base]);
      const form = new FormData();
      form.set('file', file);
      form.set('kind', kind);
      form.set('clientId', key);
      const res = await bff<{ id: string; kind: UploadedFile['kind']; gpsInsideDistrict: boolean | null }>('/bff/uploads', { form });
      onChange((f) =>
        f.map((x) =>
          x.key !== key
            ? x
            : res.ok
              ? { ...x, state: 'done', id: res.data.id, kind: res.data.kind, gpsInsideDistrict: res.data.gpsInsideDistrict }
              : { ...x, state: 'error', error: res.problem.detail ?? res.problem.title },
        ),
      );
    }
  }

  const photos = files.filter((f) => f.kind === 'photo' && f.state !== 'error').length;
  return (
    <>
      <label
        className={`${styles.drop} ${drag ? styles.dropActive : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void upload(e.dataTransfer.files);
        }}
      >
        <input type="file" multiple accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" onChange={(e) => void upload(e.target.files)} />
        <span className={styles.dropTitle}>Drop photos or a scanned distribution list here, or choose files</span>
        <span className={styles.dropHint}>
          JPG, PNG or PDF, up to {maxMb} MB each. A PDF counts as the signed list. Photos and lists are never public; only cluster coordinators can open them.
        </span>
      </label>
      {photos > MAX_PHOTOS && <p className="error-text">Up to {MAX_PHOTOS} photos per entry. Remove {photos - MAX_PHOTOS}.</p>}
      {files.length > 0 && (
        <ul className={styles.files} aria-live="polite">
          {files.map((f) => (
            <li key={f.key}>
              <span className={styles.ext} aria-hidden="true">
                {f.ext || 'FILE'}
              </span>
              <span className={styles.fileName}>
                <span>{f.name}</span>
                <span className={styles.fileMeta}>
                  {sizeText(f.size)}
                  {f.state === 'uploading' ? ' · uploading…' : f.state === 'error' ? ` · ${f.error}` : ''}
                </span>
              </span>
              <span className={`${styles.pillTag} ${f.state === 'error' ? styles.pillAlert : f.kind === 'signed_list' ? styles.pillBlue : ''}`}>
                {f.state === 'error'
                  ? 'Not uploaded'
                  : f.kind === 'signed_list'
                    ? 'Signed list'
                    : f.gpsInsideDistrict === true
                      ? 'GPS inside district'
                      : f.gpsInsideDistrict === false
                        ? 'GPS outside district'
                        : f.state === 'uploading'
                          ? 'Photo'
                          : 'No GPS in photo'}
              </span>
              <span style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-xs" onClick={() => onChange((all) => all.filter((x) => x.key !== f.key))} aria-label={`Remove ${f.name}`}>
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
