// Shown when an API call for the page fails (W22 500 state). Quotes the API request id when known.
import Link from 'next/link';
import type { Problem } from '@/lib/api/types';
import { SystemState } from './SystemState';
import styles from './States.module.css';

interface UnavailableProps {
  problem?: Problem;
  title?: string;
}

export function Unavailable({ problem, title }: UnavailableProps) {
  const status = problem?.status ?? 503;
  const unreachable = status === 503 || problem?.code === 'unavailable';
  const heading = title ?? (unreachable ? 'The ledger is not reachable right now' : 'Something broke on our side');
  return (
    <SystemState
      code={status}
      title={heading}
      actions={
        <>
          <Link href="" className="btn btn-primary" prefetch={false}>
            Try again
          </Link>
          <Link href="/data#method" className="btn">
            Service status
          </Link>
        </>
      }
    >
      Nothing you entered is lost. Drafts stay in this browser. Try again in a minute
      {problem?.requestId ? (
        <>
          ; if it keeps happening, tell us with this code: <span className={`mono ${styles.ref}`}>{problem.requestId}</span>.
        </>
      ) : (
        '.'
      )}
    </SystemState>
  );
}
