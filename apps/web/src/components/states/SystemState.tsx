// 404 / 500 / 503 page body (W22): large grey code, title, one line of help, two actions.
import styles from './States.module.css';

export function SystemState({
  code,
  title,
  children,
  actions,
  embedded = false,
}: {
  code: string | number;
  title: string;
  children: React.ReactNode;
  actions: React.ReactNode;
  /** Inside a layout that already renders <main> (the signed-in shell). */
  embedded?: boolean;
}) {
  const Tag = embedded ? 'div' : 'main';
  return (
    <Tag id={embedded ? undefined : 'main'} className={`${styles.state} ${embedded ? styles.embedded : ''}`}>
      <span className={`mono ${styles.code}`} aria-hidden="true">
        {code}
      </span>
      <h1 className={styles.title}>
        <span className="sr-only">Error {code}: </span>
        {title}
      </h1>
      <p className={styles.body}>{children}</p>
      <div className={styles.actions}>{actions}</div>
    </Tag>
  );
}
