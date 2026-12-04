// Account access pages (W07, W20): the slim header with "Back to the public site".
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Mark } from '@/components/Mark';
import { PilotBar } from '@/components/PilotBar';
import { Wordmark } from '@/components/Wordmark';
import styles from './auth.module.css';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Rendered per request so each page carries the nonce of its own content security policy (SEC-19).
  await connection();
  return (
    <div className={styles.shell}>
      <PilotBar />
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brand}>
            <Mark size={26} />
            <Wordmark />
          </Link>
          <Link href="/" className={styles.back}>
            Back to the public site
          </Link>
        </div>
      </header>
      {children}
    </div>
  );
}
