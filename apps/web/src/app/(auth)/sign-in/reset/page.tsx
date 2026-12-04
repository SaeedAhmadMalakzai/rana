// W20 #reset · Choose a new password (from the email link).
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '../../auth.module.css';
import { LinkTokenForm } from './LinkTokenForm';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Choose a new password' };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = firstValues(await searchParams);
  return (
    <main id="main" className={styles.panel}>
      <div className={styles.intro}>
        <span className="eyebrow">ACCOUNT</span>
        <h1 className={styles.h1Panel}>Choose a new password</h1>
        <p className={styles.lead}>Every other session is signed out when you save.</p>
      </div>
      <LinkTokenForm
        mode="reset"
        queryToken={token ?? null}
        missing={
          <p role="alert" className={styles.alert}>
            This link is not complete. Open the link from the email again, or <Link href="/sign-in/forgot">ask for a new one</Link>.
          </p>
        }
      />
    </main>
  );
}
