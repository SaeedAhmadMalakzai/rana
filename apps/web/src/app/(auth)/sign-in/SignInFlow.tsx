'use client';
// W07 sign-in (password) then W20 #code (6-digit code). One submission per click;
// the button stays disabled while a request is in flight.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import type { LoginChallenge, OrgRef, Problem, User } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { waitsForApproval } from '@/lib/roles';
import { loginSchema, zodFieldErrors } from '@/lib/schemas';
import styles from '../auth.module.css';
import { CodeDigits, EMPTY_CODE } from './CodeDigits';
import { GoogleButton, OrDivider } from './GoogleButton';

const RESEND_AFTER_S = 60;
const MAX_TRIES = 5;

type Props = {
  next: string | null;
  expired: boolean;
  notice?: string;
  join: ReactNode;
  /** "Continue with Google" is shown (the server has the Google client settings). */
  googleEnabled?: boolean;
  /** Why a Google sign-in came back here (/sign-in?google=…), already worded by the server. */
  googleNotice?: string;
};

const NOTICES: Record<string, string> = {
  reset: 'Your password is changed. Sign in with the new one.',
  invited: 'Your account is ready. Sign in to continue.',
};

export function SignInFlow({ next, expired, notice, join, googleEnabled = false, googleNotice }: Props) {
  const [challenge, setChallenge] = useState<(LoginChallenge & { at: number }) | null>(null);
  const [keep, setKeep] = useState(false);

  if (challenge) {
    return (
      <main id="main" className={styles.panel}>
        <CodeStep challenge={challenge} keep={keep} next={next} onChallenge={setChallenge} onRestart={() => setChallenge(null)} />
      </main>
    );
  }
  return (
    <main id="main" className={styles.main}>
      <PasswordStep
        expired={expired}
        notice={notice ? NOTICES[notice] : undefined}
        googleNotice={googleNotice}
        googleEnabled={googleEnabled}
        next={next}
        keep={keep}
        onKeep={setKeep}
        onChallenge={(c) => setChallenge({ ...c, at: Date.now() })}
      />
      {join}
    </main>
  );
}

function PasswordStep({
  expired,
  notice,
  googleNotice,
  googleEnabled,
  next,
  keep,
  onKeep,
  onChallenge,
}: {
  expired: boolean;
  notice?: string;
  googleNotice?: string;
  googleEnabled: boolean;
  next: string | null;
  keep: boolean;
  onKeep: (v: boolean) => void;
  onChallenge: (c: LoginChallenge) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fd = new FormData(e.currentTarget);
    const parsed = loginSchema.safeParse({ email: String(fd.get('email') ?? '').trim(), password: String(fd.get('password') ?? ''), keep });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(null);
      setAttempt((n) => n + 1);
      return;
    }
    setBusy(true);
    setErrors({});
    setProblem(null);
    const res = await bff<LoginChallenge>('/bff/auth/login', { body: parsed.data });
    setBusy(false);
    if (res.ok) {
      onChallenge(res.data);
      return;
    }
    const fields = problemFields(res.problem);
    setErrors(fields);
    setProblem(
      res.problem.code === 'unauthenticated'
        ? {
            ...res.problem,
            title: 'That email and password do not match',
            // An account made with Google has no password until one is set with "Forgot password".
            detail: googleEnabled
              ? 'Check both and try again. If you joined with Google, use Continue with Google, or set a password with Forgot password.'
              : 'Check both and try again.',
          }
        : Object.keys(fields).length
          ? null
          : res.problem,
    );
    setAttempt((n) => n + 1);
  }

  return (
    <section aria-labelledby="signin-h" className={styles.signIn}>
      <div className={styles.intro}>
        <span className="eyebrow">FOR ORGANISATIONS</span>
        <h1 id="signin-h" className={styles.h1}>
          Sign in
        </h1>
        <p className={styles.lead}>Report distributions, promise items and see where the gaps are. The public site needs no account.</p>
      </div>
      {notice && (
        <p role="status" className="callout">
          {notice}
        </p>
      )}
      {expired && (
        <p role="status" className="callout">
          Your session ended. Sign in again to carry on.
        </p>
      )}
      {googleNotice && (
        <p role="status" className="callout" data-testid="google-notice">
          {googleNotice}
        </p>
      )}
      <form method="post" ref={formRef} className={styles.stack} onSubmit={onSubmit} noValidate>
        <FormProblem problem={problem} />
        <Field id="login-email" label="Work email" error={errors.email}>
          {(c) => <input {...c} name="email" type="email" autoComplete="username" required className="input" />}
        </Field>
        <Field id="login-password" label="Password" error={errors.password}>
          {(c) => <input {...c} name="password" type="password" autoComplete="current-password" required className="input" />}
        </Field>
        <div className={styles.row}>
          <label className={styles.keep}>
            <input type="checkbox" className="checkbox" checked={keep} onChange={(e) => onKeep(e.target.checked)} /> Keep me signed in on this
            computer
          </label>
          <Link href="/sign-in/forgot">Forgot password</Link>
        </div>
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy} aria-busy={busy || undefined}>
          {busy ? 'Checking…' : 'Continue'}
        </button>
      </form>
      {googleEnabled && (
        <>
          <OrDivider />
          <GoogleButton next={next} keep={keep} block />
        </>
      )}
      <p className={styles.after}>
        {googleEnabled
          ? 'After your password we email a 6-digit code to the same address. Every password sign-in uses both; with Google, your Google account confirms it is you.'
          : 'After your password we email a 6-digit code to the same address. Every sign-in uses both.'}
      </p>
    </section>
  );
}

function CodeStep({
  challenge,
  keep,
  next,
  onChallenge,
  onRestart,
}: {
  challenge: LoginChallenge & { at: number };
  keep: boolean;
  next: string | null;
  onChallenge: (c: LoginChallenge & { at: number }) => void;
  onRestart: () => void;
}) {
  const router = useRouter();
  const [digits, setDigits] = useState<string[]>([...EMPTY_CODE]);
  const [trust, setTrust] = useState(keep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [tries, setTries] = useState(MAX_TRIES);
  const [now, setNow] = useState(() => Date.now());
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const wait = Math.max(0, RESEND_AFTER_S - Math.floor((now - challenge.at) / 1000));
  const sentAt = new Date(challenge.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || paused) return;
    const code = digits.join('');
    if (!/^\d{6}$/.test(code)) {
      setError('Enter all 6 digits of the code.');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await bff<{ user: User; org: OrgRef | null }>('/bff/auth/verify', { body: { challengeId: challenge.challengeId, code, keep: trust } });
    if (res.ok) {
      const { user, org } = res.data;
      const coordinator = user.role === 'coordinator' || user.role === 'admin';
      const dest = waitsForApproval({ user, org }) ? '/sign-in/pending' : next ?? (coordinator ? '/coordination/verification' : '/workspace');
      router.replace(dest);
      router.refresh();
      return;
    }
    setBusy(false);
    const p = res.problem;
    if (p.code === 'rate_limited' || p.status === 429) {
      setPaused(true);
      setError(p.detail ? `Sign-in is paused. ${p.detail}` : 'Too many wrong codes. Sign-in is paused for 15 minutes.');
    } else if (p.code === 'code_invalid') {
      const left = tries - 1;
      setTries(left);
      setDigits([...EMPTY_CODE]);
      setError(
        left > 0
          ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`
          : 'That code is not right. Sign-in is paused for 15 minutes.',
      );
      if (left <= 0) setPaused(true);
    } else if (p.status === 404 || p.code === 'not_found' || p.status === 410) {
      setError('This code has expired. Send a new code or start again.');
    } else {
      setError(`${p.title}.${p.detail ? ` ${p.detail}` : ''}`);
    }
  }

  async function resend() {
    if (wait > 0 || busy) return;
    setBusy(true);
    const res = await bff<LoginChallenge>('/bff/auth/resend', { body: { challengeId: challenge.challengeId } });
    setBusy(false);
    if (res.ok) {
      setError(null);
      setTries(MAX_TRIES);
      setDigits([...EMPTY_CODE]);
      onChallenge({ ...res.data, at: Date.now() });
    } else {
      setError(`${res.problem.title}.${res.problem.detail ? ` ${res.problem.detail}` : ''}`);
    }
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className={styles.stack} style={{ gap: 22 }}>
      <div className={styles.intro}>
        <span className="eyebrow">STEP 2 OF 2</span>
        <h1 className={styles.h1Panel}>Enter the code we emailed</h1>
        <p className={styles.lead}>
          Sent to <bdi>{challenge.sentTo}</bdi> at {sentAt}. It works for 10 minutes.
        </p>
      </div>
      {challenge.devCode && (
        <p className={styles.devNote} data-testid="dev-code">
          Development only: the code is <span className="mono">{challenge.devCode}</span>
        </p>
      )}
      <CodeDigits
        digits={digits}
        onChange={setDigits}
        invalid={!!error}
        disabled={paused}
        describedBy={error ? 'code-error' : undefined}
        focusKey={challenge.challengeId}
      />
      <label className={styles.trust}>
        <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} /> Trust this computer for 30 days
      </label>
      <div className={styles.actions}>
        <button type="submit" className="btn btn-primary btn-lg" disabled={busy || paused} aria-busy={busy || undefined}>
          {busy ? 'Checking…' : 'Sign in'}
        </button>
        <span className={styles.resend} aria-live="polite">
          No email?{' '}
          {wait > 0 ? (
            <>
              Send a new code in {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}
            </>
          ) : (
            <button type="button" className="btn-link" style={{ padding: 0, border: 0, background: 'none', color: 'var(--cobalt)', cursor: 'pointer' }} onClick={resend}>
              Send a new code
            </button>
          )}
        </span>
      </div>
      {error && (
        <p role="alert" id="code-error" ref={errorRef} tabIndex={-1} className={styles.alert}>
          {error}
        </p>
      )}
      <button type="button" className="btn-link" onClick={onRestart} style={{ alignSelf: 'flex-start', padding: 0, border: 0, background: 'none', color: 'var(--cobalt)', cursor: 'pointer', fontSize: 14 }}>
        Use a different email
      </button>
    </form>
  );
}
