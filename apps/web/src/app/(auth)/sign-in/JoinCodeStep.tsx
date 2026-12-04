'use client';
// W07 "Ask to join", step 2 (decision 2): the 6-digit code mailed to the work email. Nothing is
// created until the code is right; then the account and the request exist and the applicant follows
// it on W20 #pending. Laid out like the W20 code step, inside the join column, with the same
// "Send a new code" countdown (2026-11-21). A code works for 10 minutes after it was sent; after that,
// or once the application is used up, only "Start again" (the filled-in form) helps.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { JoinStarted, OrgRef, User } from '@/lib/api/types';
import { bff } from '@/lib/client';
import styles from '../auth.module.css';
import { CodeDigits, EMPTY_CODE } from './CodeDigits';

const CODE_MINUTES = 10;
/** Same wait as the sign-in code step and the API's cooldown. */
const RESEND_AFTER_S = 60;
const EXPIRED = 'This code has expired. Start again to get a new one; your answers are kept.';

type Started = JoinStarted & { at: number };

type Props = {
  started: Started;
  /** A new code was sent for the same application. */
  onResent: (s: Started) => void;
  /** Back to the filled-in form, to correct it or to get a new code. */
  onRestart: () => void;
};

const linkButton = { padding: 0, border: 0, background: 'none', color: 'var(--cobalt)', cursor: 'pointer' } as const;

export function JoinCodeStep({ started, onResent, onRestart }: Props) {
  const router = useRouter();
  const [digits, setDigits] = useState<string[]>([...EMPTY_CODE]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The API said this application can no longer be finished (used, expired or too many wrong codes).
  const [ended, setEnded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const expired = now - started.at >= CODE_MINUTES * 60_000;
  const over = ended || expired;
  const message = expired && !ended ? EXPIRED : error;

  useEffect(() => {
    if (message) errorRef.current?.focus();
  }, [message]);

  const wait = Math.max(0, RESEND_AFTER_S - Math.floor((now - started.at) / 1000));
  const sentAt = new Date(started.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || over) return;
    const code = digits.join('');
    if (!/^\d{6}$/.test(code)) {
      setError('Enter all 6 digits of the code.');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await bff<{ user: User; org: OrgRef | null }>('/bff/auth/join/verify', { body: { joinId: started.joinId, code } });
    if (res.ok) {
      const q = new URLSearchParams({ at: new Date().toISOString() });
      router.replace(`/sign-in/pending?${q.toString()}`);
      router.refresh();
      return;
    }
    setBusy(false);
    setDigits([...EMPTY_CODE]);
    const p = res.problem;
    if (p.errors?.some((f) => f.field === 'joinId')) {
      setEnded(true);
      setError(p.detail ?? 'This application can no longer be finished. Start again.');
    } else if (p.status === 429 || p.code === 'rate_limited') {
      setError(p.detail ? `Requests are paused. ${p.detail}` : 'Too many tries. Wait a little and send the request again.');
    } else if (p.code === 'code_invalid') {
      // The API words it: tries left, or that the code expired and the request must be sent again.
      setError(p.detail ?? 'That code is not right.');
    } else {
      setError(`${p.title}.${p.detail ? ` ${p.detail}` : ''}`);
    }
  }

  async function resend() {
    if (wait > 0 || busy || over) return;
    setBusy(true);
    const res = await bff<JoinStarted>('/bff/auth/join/resend', { body: { joinId: started.joinId } });
    setBusy(false);
    if (res.ok) {
      setError(null);
      setDigits([...EMPTY_CODE]);
      onResent({ ...res.data, at: Date.now() });
      return;
    }
    const p = res.problem;
    if (p.errors?.some((f) => f.field === 'joinId')) setEnded(true);
    setError(`${p.title}.${p.detail ? ` ${p.detail}` : ''}`);
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className={`${styles.stack} ${styles.joinCode}`} style={{ gap: 22 }} aria-labelledby="join-code-h">
      <div className={styles.intro}>
        <span className="eyebrow">ASK TO JOIN · STEP 2 OF 2</span>
        <h2 id="join-code-h" className={styles.h2}>
          Enter the code we emailed
        </h2>
        <p className={styles.joinLead}>
          Sent to <bdi>{started.sentTo}</bdi> at {sentAt}. It works for {CODE_MINUTES} minutes. The request reaches a cluster coordinator once the
          code is right.
        </p>
      </div>
      {started.devCode && (
        <p className={styles.devNote} data-testid="join-dev-code">
          Development only: the code is <span className="mono">{started.devCode}</span>
        </p>
      )}
      <CodeDigits
        digits={digits}
        onChange={setDigits}
        invalid={!!message}
        disabled={over}
        describedBy={message ? 'join-code-error' : undefined}
        focusKey={started.joinId}
      />
      <div className={styles.actions}>
        {over ? (
          <button type="button" className="btn btn-primary btn-lg" onClick={onRestart}>
            Start again
          </button>
        ) : (
          <>
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy} aria-busy={busy || undefined}>
              {busy ? 'Checking…' : 'Send request to join'}
            </button>
            <span className={styles.resend} aria-live="polite">
              No email?{' '}
              {wait > 0 ? (
                <>
                  Send a new code in {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}
                </>
              ) : (
                <button type="button" className="btn-link" style={linkButton} onClick={resend}>
                  Send a new code
                </button>
              )}
            </span>
          </>
        )}
      </div>
      {message && (
        <p role="alert" id="join-code-error" ref={errorRef} tabIndex={-1} className={styles.alert}>
          {message}
        </p>
      )}
      <button type="button" className="btn-link" onClick={onRestart} style={{ ...linkButton, alignSelf: 'flex-start', fontSize: 14 }}>
        Change the details or get a new code
      </button>
    </form>
  );
}
