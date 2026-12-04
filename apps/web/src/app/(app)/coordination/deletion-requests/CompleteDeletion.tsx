'use client';
// Completes one deletion request after a second click (it cannot be undone). The API asks for a recent
// sign-in (SEC-28); the shell's dialog handles that and the request is sent again.
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { DeletionRequest, Problem } from '@/lib/api/types';
import { bff } from '@/lib/client';
import styles from '../organisations/registry.module.css';

function describe(p: Problem): string {
  if (p.errors?.length) return p.errors.map((e) => e.message).join(' ');
  return p.detail ? `${p.title}. ${p.detail}` : p.title;
}

export function CompleteDeletion({ id, name, own }: { id: string; name: string; own: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');

  async function complete() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await bff<DeletionRequest>(`/admin/deletion-requests/${encodeURIComponent(id)}/complete`, { method: 'POST', body: {} });
    setBusy(false);
    if (!res.ok) {
      setError(describe(res.problem));
      return;
    }
    setConfirming(false);
    setDone(`${name}’s account is deleted.`);
    router.refresh();
  }

  if (own) return <p className={styles.requestMeta}>Your own request: another administrator completes it.</p>;

  return (
    <div className={styles.requestActions}>
      <div className={styles.buttons}>
        {confirming ? (
          <>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy} aria-busy={busy || undefined} onClick={() => void complete()}>
              {busy ? 'Deleting…' : 'Delete the account for good'}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-sm btn-danger" disabled={busy || !!done} onClick={() => setConfirming(true)}>
            Complete deletion
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p role="status" className={styles.done}>
        {done}
      </p>
    </div>
  );
}
