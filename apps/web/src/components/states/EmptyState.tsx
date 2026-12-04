// Empty states (W22): a quiet line icon, one sentence of what is happening, one next step.
import Link from 'next/link';
import styles from './States.module.css';

const ICONS = {
  none: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17ZM8 12h8',
  tray: 'M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5V20h-17zM3.5 13.5 6 6h12l2.5 7.5',
  ledger: 'M5 4.5h14v15H5zM8.5 9h7M8.5 12.5h7M8.5 16h4',
  checked: 'M12 3.5 19.5 6v5.5c0 4.5-3.2 8-7.5 9-4.3-1-7.5-4.5-7.5-9V6L12 3.5ZM9 12l2 2 4-4',
} as const;

export function EmptyState({
  icon,
  title,
  children,
  action,
  headingLevel = 2,
}: {
  icon: keyof typeof ICONS;
  title: string;
  children: React.ReactNode;
  action?: { href: string; label: string };
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className={styles.empty}>
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#8D939C" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={ICONS[icon]} />
      </svg>
      <H className={styles.emptyTitle}>{title}</H>
      <p className={styles.emptyBody}>{children}</p>
      {action && (
        <Link href={action.href} className={`btn ${styles.emptyAction}`}>
          {action.label}
        </Link>
      )}
    </div>
  );
}
