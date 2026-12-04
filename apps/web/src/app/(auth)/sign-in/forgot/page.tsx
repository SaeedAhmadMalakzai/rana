// W20 #forgot · Reset your password.
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '../../auth.module.css';
import { ForgotForm } from './ForgotForm';

export const metadata: Metadata = { title: 'Reset your password' };

export default function ForgotPage() {
  return (
    <main id="main" className={styles.panel}>
      <div className={styles.intro}>
        <span className="eyebrow">ACCOUNT</span>
        <h1 className={styles.h1Panel}>Reset your password</h1>
        <p className={styles.lead}>Enter your work email. If it has an account, we send a link that works for one hour.</p>
      </div>
      <ForgotForm />
      <Link href="/sign-in" style={{ fontSize: 14 }}>
        Back to sign in
      </Link>
    </main>
  );
}
