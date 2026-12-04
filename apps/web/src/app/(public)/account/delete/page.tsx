// Account deletion (no board; text-page style of W06 and W22). The App Store and Play listings link
// here. Signed out, it explains what happens and how to start; signed in, it takes the request
// (POST /me/deletion-request). Rendered per request: it depends on the session.
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '@/components/TextPage.module.css';
import { getSession } from '@/lib/api/server';
import { DeletionForm } from './DeletionForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Delete your account',
  description: 'How staff of organisations and coordinators delete their Rana account, and what is removed and what stays.',
  alternates: { canonical: '/account/delete' },
};

const STEPS = [
  { title: 'Sign in and send the request.', body: 'It can only come from the account itself. Until it is completed, the account works as before.' },
  {
    title: 'A platform administrator completes it.',
    body: 'If you are the only admin of your organisation, another member is made admin first, so the organisation is not left without one.',
  },
  {
    title: 'Your personal details are removed.',
    body: 'Your name becomes “Former member”, your work email, phone number and job title are removed, and you are signed out on every device. A request to join that was never decided is withdrawn.',
  },
  {
    title: 'The public record stays.',
    body: 'Deliveries, promises and assessments you reported stay under your organisation’s name; they never showed your name. Evidence stays with your organisation’s entries. Past history lines, seen only by your organisation and coordinators, keep the name as it was written then.',
  },
];

export default async function DeleteAccountPage() {
  const me = await getSession();
  return (
    <>
      <main id="main" className={`page ${styles.page}`}>
        <section className={styles.intro} aria-labelledby="delete-h">
          <h1 id="delete-h" className={styles.h1}>
            Delete your account
          </h1>
          <p className={styles.lead}>
            Staff of organisations and coordinators can delete their Rana account at any time. People who receive aid have no account and
            no personal details here; see <Link href="/privacy">Privacy</Link>.
          </p>
        </section>

        <div className={styles.body}>
          <section className={styles.section} aria-labelledby="happens">
            <h2 id="happens" className="h2-22">
              What happens
            </h2>
            <ol className={styles.steps}>
              {STEPS.map((s, i) => (
                <li key={s.title}>
                  <span className={styles.stepN}>{String(i + 1).padStart(2, '0')}</span>
                  <span>
                    <span className={styles.strong}>{s.title}</span> {s.body}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          {me ? (
            <DeletionForm name={me.user.name} email={me.user.email} />
          ) : (
            <section className={styles.section} aria-labelledby="start">
              <h2 id="start" className="h2-22">
                Start the request
              </h2>
              <p className={styles.text}>Sign in with the account you want to delete. You come back to this page to confirm.</p>
              <div className={styles.actions}>
                <Link href="/sign-in?next=/account/delete" className="btn btn-primary btn-lg">
                  Sign in to continue
                </Link>
              </div>
              <p className={styles.text}>
                Forgot your password? <Link href="/sign-in/forgot">Choose a new one</Link> first. If you no longer have the email account, ask a
                coordinator or your organisation’s admin, or use the contact in the <Link href="/privacy#contact">privacy policy</Link>.
              </p>
            </section>
          )}
        </div>
      </main>
    </>
  );
}
