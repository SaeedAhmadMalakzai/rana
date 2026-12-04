'use client';
// Shared by W20 #reset and the invitation page: new password, typed twice.
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import type { Problem } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { acceptInvitationSchema, resetSchema, zodFieldErrors } from '@/lib/schemas';
import styles from '../../auth.module.css';
import { PasswordRules } from '../PasswordRules';

export function NewPasswordForm({ mode, token }: { mode: 'reset' | 'invitation'; token: string }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const parsed =
      mode === 'reset'
        ? resetSchema.safeParse({ token, password, confirm })
        : acceptInvitationSchema.safeParse({ token, password, confirm, name: name.trim() || undefined });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(null);
      setAttempt((n) => n + 1);
      return;
    }
    setBusy(true);
    setErrors({});
    setProblem(null);
    const body = mode === 'reset' ? { token, password } : { token, password, ...(name.trim() ? { name: name.trim() } : {}) };
    const res = await bff(mode === 'reset' ? '/bff/auth/reset' : '/bff/auth/accept-invitation', { body });
    if (res.ok) {
      router.replace(mode === 'reset' ? '/sign-in?notice=reset' : '/sign-in?notice=invited');
      return;
    }
    setBusy(false);
    const fields = problemFields(res.problem);
    if (fields.token) {
      setProblem({ ...res.problem, title: 'This link has expired or was already used', detail: 'Ask for a new one.' });
    } else {
      setErrors(fields);
      setProblem(Object.keys(fields).length ? null : res.problem);
    }
    setAttempt((n) => n + 1);
  }

  return (
    <form method="post" ref={formRef} onSubmit={onSubmit} noValidate className={styles.stack} style={{ gap: 22 }}>
      <FormProblem problem={problem} />
      {mode === 'invitation' && (
        <Field id="np-name" label="Your name" error={errors.name}>
          {(c) => <input {...c} className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      )}
      <Field id="np-password" label="New password" error={errors.password} hint={mode === 'invitation' ? 'At least 12 characters. A short sentence works well.' : undefined}>
        {(c) => <input {...c} type="password" className="input" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
      </Field>
      <Field id="np-confirm" label="Type it again" error={errors.confirm}>
        {(c) => <input {...c} type="password" className="input" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
      </Field>
      <PasswordRules password={password} confirm={confirm} className={styles.rules} />
      <button type="submit" className="btn btn-primary btn-lg" style={{ alignSelf: 'flex-start' }} disabled={busy} aria-busy={busy || undefined}>
        {busy ? 'Saving…' : mode === 'reset' ? 'Save and sign in' : 'Create my account'}
      </button>
    </form>
  );
}
