'use client';
// SEC-28 step-up for coordinator decisions (no board; W20's password and code steps in a modal).
// When the API answers 403 reauth_required, `bff()` opens this dialog through src/lib/reauth.ts: the
// person enters their password, then the emailed code, and the decision is sent again. Cancel or Escape
// leaves the decision undone and the screen shows the API's message.
import { useEffect, useRef, useState } from 'react';
import { CODE_LENGTH, CodeDigits, EMPTY_CODE } from '@/app/(auth)/sign-in/CodeDigits';
import type { LoginChallenge, Problem } from '@/lib/api/types';
import { bff } from '@/lib/client';
import { setReauthHandler } from '@/lib/reauth';
import styles from './ReauthDialog.module.css';

type Step = 'password' | 'code';

function message(p: Problem): string {
  return p.detail ? `${p.title}. ${p.detail}` : p.title;
}

/** WAIT_MS: how long focus waits for the control that opened the dialog to be enabled again. */
const WAIT_MS = 10_000;

/**
 * Focus goes back to the control that opened the dialog. That control is usually disabled while
 * its request is repeated, so wait until it is enabled again (or give up after WAIT_MS).
 */
function restoreFocus(el: HTMLElement | null): void {
  if (!el?.isConnected) return;
  const disabled = () => el instanceof HTMLButtonElement && el.disabled;
  if (!disabled()) {
    el.focus();
    return;
  }
  const observer = new MutationObserver(() => {
    if (disabled()) return;
    observer.disconnect();
    if (!document.activeElement || document.activeElement === document.body) el.focus();
  });
  observer.observe(el, { attributes: true, attributeFilter: ['disabled'] });
  window.setTimeout(() => observer.disconnect(), WAIT_MS);
}

export function ReauthDialog({ email }: { email: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  // The control that sent the decision is disabled while it waits, which moves focus to the page;
  // remember the last focused control outside the dialog so focus can go back to it.
  const lastFocused = useRef<HTMLElement | null>(null);
  const [step, setStep] = useState<Step>('password');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null);
  const [digits, setDigits] = useState<string[]>([...EMPTY_CODE]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setReauthHandler(
      () =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          const active = document.activeElement;
          returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : lastFocused.current;
          setStep('password');
          setPassword('');
          setChallenge(null);
          setDigits([...EMPTY_CODE]);
          setError(null);
          setBusy(false);
          dialog.current?.showModal();
          requestAnimationFrame(() => passwordInput.current?.focus());
        }),
    );
    const remember = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && !dialog.current?.contains(e.target)) lastFocused.current = e.target;
    };
    document.addEventListener('focusin', remember);
    return () => {
      setReauthHandler(null);
      document.removeEventListener('focusin', remember);
    };
  }, []);

  function finish(ok: boolean) {
    const resolve = resolver.current;
    resolver.current = null;
    if (dialog.current?.open) dialog.current.close();
    restoreFocus(returnFocus.current);
    resolve?.(ok);
  }

  async function sendPassword(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!password) {
      setError('Enter your password.');
      passwordInput.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const res = await bff<LoginChallenge>('/bff/auth/login', { body: { email, password } });
    setBusy(false);
    if (!res.ok) {
      setError(message(res.problem));
      passwordInput.current?.focus();
      return;
    }
    setPassword('');
    setChallenge(res.data);
    setDigits([...EMPTY_CODE]);
    setStep('code');
  }

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !challenge) return;
    const code = digits.join('');
    if (code.length !== CODE_LENGTH) {
      setError('Enter the 6-digit code.');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await bff<unknown>('/bff/auth/verify', { body: { challengeId: challenge.challengeId, code } });
    setBusy(false);
    if (!res.ok) {
      setError(message(res.problem));
      setDigits([...EMPTY_CODE]);
      return;
    }
    finish(true);
  }

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="reauth-h"
      aria-describedby="reauth-text"
      onClose={() => {
        if (resolver.current) finish(false);
      }}
    >
      <h2 id="reauth-h" className={styles.title}>
        Confirm it is you
      </h2>
      <p id="reauth-text" className={styles.text}>
        Decisions like this one need a sign-in within the last 15 minutes. {step === 'password' ? 'Enter your password; we then email you a code.' : null}
      </p>
      {step === 'password' ? (
        <form method="post" onSubmit={sendPassword} noValidate className={styles.form}>
          <p className={styles.who}>
            Signed in as <bdi>{email}</bdi>
          </p>
          <div className={styles.field}>
            <label htmlFor="reauth-password" className={styles.label}>
              Password
            </label>
            <input
              ref={passwordInput}
              id="reauth-password"
              type="password"
              className="input"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'reauth-error' : undefined}
              disabled={busy}
            />
          </div>
          {error && (
            <p id="reauth-error" role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.actions}>
            <button type="button" className="btn" onClick={() => finish(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy || undefined}>
              {busy ? 'Checking…' : 'Continue'}
            </button>
          </div>
        </form>
      ) : (
        <form method="post" onSubmit={sendCode} noValidate className={styles.form}>
          <p className={styles.who}>
            We sent a 6-digit code to <bdi>{challenge?.sentTo}</bdi>.
          </p>
          <CodeDigits
            digits={digits}
            onChange={setDigits}
            invalid={!!error}
            disabled={busy}
            describedBy={error ? 'reauth-error' : undefined}
            focusKey={challenge?.challengeId ?? ''}
          />
          {challenge?.devCode && (
            <p className={styles.devNote} data-testid="reauth-dev-code">
              Development only: the code is <span className="mono">{challenge.devCode}</span>
            </p>
          )}
          {error && (
            <p id="reauth-error" role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.actions}>
            <button type="button" className="btn" onClick={() => finish(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy || undefined}>
              {busy ? 'Checking…' : 'Confirm and continue'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
