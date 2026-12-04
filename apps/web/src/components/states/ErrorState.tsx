'use client';
// 500 state for error boundaries (W22). The reference is Next's error digest, which matches the
// server log line for the failure; client-side failures have none.
import Link from 'next/link';
import { useEffect } from 'react';
import { SystemState } from './SystemState';
import styles from './States.module.css';

export function ErrorState({ error, reset, embedded = false }: { error: Error & { digest?: string }; reset: () => void; embedded?: boolean }) {
  useEffect(() => {
    console.error('page error', error.digest ?? error.message);
  }, [error]);
  const ref = error.digest && /^[A-Za-z0-9-]{1,64}$/.test(error.digest) ? error.digest : null;
  return (
    <SystemState
      embedded={embedded}
      code={500}
      title="Something broke on our side"
      actions={
        <>
          <button type="button" className="btn btn-primary" onClick={() => reset()}>
            Try again
          </button>
          <Link href="/data#method" className="btn">
            Service status
          </Link>
        </>
      }
    >
      Nothing you entered is lost. Drafts stay in this browser. Try again in a minute
      {ref ? (
        <>
          ; if it keeps happening, tell us with this code: <span className={`mono ${styles.ref}`}>err-{ref}</span>.
        </>
      ) : (
        '.'
      )}
    </SystemState>
  );
}
