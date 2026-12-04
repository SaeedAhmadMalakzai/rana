'use client';
// Offline notice for signed-in pages (W22). Appears when the browser reports no connection;
// "Retry now" reloads the page data once the connection is back.
import { useRouter } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import { fmtTime } from '@/lib/format';
import styles from './States.module.css';

function subscribe(cb: () => void): () => void {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

export function OfflineBar({ loadedAt }: { loadedAt: string }) {
  const router = useRouter();
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  return (
    <div role="status" aria-live="polite">
      {online ? null : (
        <div className={styles.offline}>
          <div className={styles.offlineInner}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.5-2.8M19 13a10 10 0 0 0-2.6-1.9M2 9.5a15 15 0 0 1 4.6-2.9M22 9.5A15 15 0 0 0 11 5.1M12 20h.01" />
            </svg>
            <span className={styles.offlineText}>
              <strong>You are offline.</strong> Figures are from {fmtTime(loadedAt)}. Distribution drafts stay in this browser; send them
              when the connection is back.
            </span>
            <button type="button" className={styles.offlineRetry} onClick={() => router.refresh()}>
              Retry now
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
