// Accept an invitation from an organisation admin (W21 invite → email link). Same layout as W20 #reset.
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '../../auth.module.css';
import { LinkTokenForm } from '../reset/LinkTokenForm';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Accept your invitation' };

export default async function InvitationPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = firstValues(await searchParams);
  return (
    <main id="main" className={styles.panel}>
      <div className={styles.intro}>
        <span className="eyebrow">INVITATION</span>
        <h1 className={styles.h1Panel}>Set up your account</h1>
        <p className={styles.lead}>Your organisation invited you to Rana. Choose a password; every sign-in also asks for a code we email you.</p>
      </div>
      <LinkTokenForm
        mode="invitation"
        queryToken={token ?? null}
        missing={
          <p role="alert" className={styles.alert}>
            This link is not complete. Open the link from the email again, or ask your organisation admin to send a new invitation. <Link href="/sign-in">Sign in</Link>
          </p>
        }
      />
    </main>
  );
}
