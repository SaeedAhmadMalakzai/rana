// Loading skeletons (W22): sized like the content they stand for, shown after 300 ms, no spinner.
import styles from './States.module.css';

const GRID_ROWS = 6;
const GRID_COLS = 6;
const LIST_WIDTHS = ['62%', '48%', '70%', '55%'];

function Bar({ width, height }: { width: string | number; height?: number }) {
  return <span className={styles.bar} style={{ width, height }} />;
}

export function GridSkeleton({ label = 'Loading the coverage grid' }: { label?: string }) {
  return (
    <div className={styles.skeleton} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">
        <div className={`${styles.gridRow} ${styles.gridHead}`}>
          <Bar width="40%" />
          {Array.from({ length: GRID_COLS }, (_, i) => (
            <Bar key={i} width="50%" />
          ))}
        </div>
        {Array.from({ length: GRID_ROWS }, (_, r) => (
          <div key={r} className={styles.gridRow}>
            <Bar width="70%" />
            {Array.from({ length: GRID_COLS }, (_, i) => (
              <span key={i} className={styles.gridCell} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ListSkeleton({ label = 'Loading entries', rows = LIST_WIDTHS.length }: { label?: string; rows?: number }) {
  return (
    <div className={styles.skeleton} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className={styles.listRow}>
            <Bar width={48} />
            <span className={styles.listText}>
              <Bar width={LIST_WIDTHS[i % LIST_WIDTHS.length] ?? '60%'} />
              <Bar width="30%" height={10} />
            </span>
            <Bar width={64} height={22} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Page-level fallback: a title bar above a grid or a list. */
export function PageSkeleton({ kind, label, embedded = false }: { kind: 'grid' | 'list'; label?: string; embedded?: boolean }) {
  const body = (
    <>
      <div className={styles.skeleton} aria-hidden="true">
        <span className={styles.titleBar} style={{ display: 'block' }} />
      </div>
      {kind === 'grid' ? <GridSkeleton label={label} /> : <ListSkeleton label={label} />}
    </>
  );
  // The signed-in shell already renders <main>.
  if (embedded) return <div className={styles.embeddedStack}>{body}</div>;
  return (
    <main id="main" className="page">
      {body}
    </main>
  );
}
