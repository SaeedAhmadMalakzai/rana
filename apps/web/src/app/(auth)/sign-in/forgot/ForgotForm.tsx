'use client';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import type { Problem } from '@/lib/api/types';
import { bff } from '@/lib/client';
import { forgotSchema, zodFieldErrors } from '@/lib/schemas';
import styles from '../../auth.module.css';
import { DELIVERED_DARK } from '@/lib/palette';

export function ForgotForm() {
  const ref = useRef<HTMLInputElement>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
    const parsed = forgotSchema.safeParse({ email });
    if (!parsed.success) {
      setError(zodFieldErrors(parsed.error).email);
      ref.current?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    setProblem(null);
    const res = await bff('/bff/auth/forgot', { body: parsed.data });
    setBusy(false);
    // 202 always, whether or not the email has an account.
    if (res.ok) setSentTo(parsed.data.email);
    else setProblem(res.problem);
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className={styles.stack} style={{ gap: 22 }}>
      <FormProblem problem={problem} />
      <Field id="forgot-email" label="Work email" error={error}>
        {(c) => <input {...c} ref={ref} name="email" type="email" autoComplete="username" className="input" readOnly={!!sentTo} />}
      </Field>
      {sentTo ? (
        <div role="status" className={styles.status}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={DELIVERED_DARK} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3.5 6.5h17v11h-17zM3.5 6.5l8.5 6.5 8.5-6.5" />
          </svg>
          <span>
            If <bdi>{sentTo}</bdi> has an account, the link is on its way. Check spam if it has not arrived in 5 minutes.
          </span>
        </div>
      ) : (
        <button type="submit" className="btn btn-primary btn-lg" style={{ alignSelf: 'flex-start' }} disabled={busy} aria-busy={busy || undefined}>
          {busy ? 'Sending…' : 'Email me a link'}
        </button>
      )}
    </form>
  );
}
