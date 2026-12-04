'use client';
// W21 client forms: profile, password, signed-in devices. Members live in MembersSection.tsx.
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import type { DeviceSession, Problem, User } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { fmtDayTime } from '@/lib/format';
import { passwordChangeSchema, profileSchema, publicEmailSchema, validationProblem, zodFieldErrors } from '@/lib/schemas';
import styles from './account.module.css';

function blankToNull(v: string | undefined): string | null {
  const t = (v ?? '').trim();
  return t ? t : null;
}

export function ProfileForm({ user }: { user: User }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState({ name: user.name, jobTitle: user.jobTitle ?? '', phone: user.phone ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  function set(key: keyof typeof values, v: string) {
    setValues((s) => ({ ...s, [key]: v }));
    setSaved(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const parsed = profileSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(validationProblem(parsed.error));
      setAttempt((a) => a + 1);
      return;
    }
    setBusy(true);
    setProblem(null);
    const res = await bff<User>('/me', {
      method: 'PATCH',
      body: { name: parsed.data.name, jobTitle: blankToNull(parsed.data.jobTitle), phone: blankToNull(parsed.data.phone) },
    });
    setBusy(false);
    if (!res.ok) {
      setErrors(problemFields(res.problem));
      setProblem(res.problem);
      setAttempt((a) => a + 1);
      return;
    }
    setErrors({});
    setSaved(true);
    router.refresh();
  }

  return (
    <form method="post" ref={formRef} className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.grid2}>
        <Field id="pf-name" label="Full name" error={errors.name}>
          {(c) => <input {...c} className="input" autoComplete="name" value={values.name} onChange={(e) => set('name', e.target.value)} />}
        </Field>
        <Field id="pf-job" label="Job title" error={errors.jobTitle}>
          {(c) => (
            <input {...c} className="input" autoComplete="organization-title" value={values.jobTitle} onChange={(e) => set('jobTitle', e.target.value)} />
          )}
        </Field>
        <Field id="pf-email" label="Work email" hint="Ask an organisation admin to change it.">
          {(c) => <input {...c} className={`input ${styles.readOnly}`} value={user.email} readOnly />}
        </Field>
        <Field id="pf-phone" label="Mobile number (optional)" hint="Coordinators may call about an entry. Never public." error={errors.phone}>
          {(c) => (
            <input
              {...c}
              className="input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
              value={values.phone}
              onChange={(e) => set('phone', e.target.value)}
            />
          )}
        </Field>
      </div>
      <FormProblem problem={problem && !problem.errors?.length ? problem : null} />
      <div className={styles.actions}>
        <button type="submit" className={`btn btn-primary btn-lg ${styles.h40}`} disabled={busy}>
          {busy ? 'Saving…' : 'Save profile'}
        </button>
        <span role="status" className={styles.saved}>
          {saved ? 'Saved' : ''}
        </span>
      </div>
    </form>
  );
}

export function PasswordForm({ userEmail }: { userEmail: string }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const empty = { currentPassword: '', newPassword: '', confirm: '' };
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  function set(key: keyof typeof values, v: string) {
    setValues((s) => ({ ...s, [key]: v }));
    setDone(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const parsed = passwordChangeSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(null);
      setAttempt((a) => a + 1);
      return;
    }
    setBusy(true);
    setProblem(null);
    const res = await bff<void>('/me/password', {
      method: 'POST',
      body: { currentPassword: parsed.data.currentPassword, newPassword: parsed.data.newPassword },
    });
    setBusy(false);
    if (!res.ok) {
      setErrors(problemFields(res.problem));
      setProblem(res.problem.errors?.length ? null : res.problem);
      setAttempt((a) => a + 1);
      return;
    }
    setErrors({});
    setValues(empty);
    setDone(true);
    router.refresh();
  }

  return (
    <form method="post" ref={formRef} className={styles.form} onSubmit={submit} noValidate>
      {/* Lets password managers file the new password under the right account. */}
      <input type="text" name="username" autoComplete="username" value={userEmail} readOnly hidden />
      <div className={styles.grid3}>
        <Field id="pw-current" label="Current password" error={errors.currentPassword}>
          {(c) => (
            <input
              {...c}
              className="input"
              type="password"
              autoComplete="current-password"
              value={values.currentPassword}
              onChange={(e) => set('currentPassword', e.target.value)}
            />
          )}
        </Field>
        <Field id="pw-new" label="New password" hint="At least 12 characters." error={errors.newPassword}>
          {(c) => (
            <input
              {...c}
              className="input"
              type="password"
              autoComplete="new-password"
              value={values.newPassword}
              onChange={(e) => set('newPassword', e.target.value)}
            />
          )}
        </Field>
        <Field id="pw-confirm" label="Type it again" error={errors.confirm}>
          {(c) => (
            <input
              {...c}
              className="input"
              type="password"
              autoComplete="new-password"
              value={values.confirm}
              onChange={(e) => set('confirm', e.target.value)}
            />
          )}
        </Field>
      </div>
      <FormProblem problem={problem} />
      <div className={styles.actions}>
        <button type="submit" className={`btn btn-lg ${styles.h40}`} disabled={busy}>
          {busy ? 'Changing…' : 'Change password'}
        </button>
        <span role="status" className={styles.saved}>
          {done ? 'Password changed. Your other devices were signed out.' : ''}
        </span>
      </div>
    </form>
  );
}

const CLIENT_NAME: Record<DeviceSession['client'], string> = { web: 'Browser', ios: 'iPhone app', android: 'Android app' };

function sessionMeta(s: DeviceSession): string {
  const when = s.current ? 'now' : `last used ${fmtDayTime(s.lastUsedAt).replace(/ (\d\d:\d\d)$/, ', $1')}`;
  return [s.place, when].filter(Boolean).join(' · ');
}

/** Devices shown before "Show all": the board draws three; a busy account can have dozens. */
const SESSIONS_SHOWN = 5;

export function Sessions({ items }: { items: DeviceSession[] | null }) {
  const router = useRouter();
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  async function run(key: string, path: string, method: 'DELETE' | 'POST', done: string) {
    setBusy(key);
    setError(null);
    const res = await bff<void>(path, { method });
    setBusy(null);
    if (!res.ok) {
      setError(res.problem.detail ?? res.problem.title);
      return;
    }
    setMessage(done);
    router.refresh();
  }

  if (!items) {
    return <p className={styles.muted}>The list of signed-in devices could not be loaded.</p>;
  }
  const others = items.filter((s) => !s.current);
  // This device first, then the most recently used.
  const ordered = [...items.filter((s) => s.current), ...[...others].sort((a, b) => (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? ''))];
  const shown = showAll ? ordered : ordered.slice(0, SESSIONS_SHOWN);
  const hidden = ordered.length - shown.length;
  return (
    <div className={styles.sessions}>
      <h3 className={styles.listTitle}>Where you are signed in</h3>
      <ul className={styles.sessionList} id="session-list">
        {shown.map((s) => (
          <li key={s.id} className={styles.sessionRow}>
            <span className={styles.sessionText}>
              <span className={styles.sessionName}>{s.device || CLIENT_NAME[s.client]}</span>
              <span className={styles.sessionMeta}>{sessionMeta(s)}</span>
            </span>
            {s.current ? (
              <span className={styles.thisBrowser}>{s.client === 'web' ? 'This browser' : 'This device'}</span>
            ) : (
              <button
                type="button"
                className={`btn btn-sm ${styles.signOut}`}
                disabled={busy !== null}
                onClick={() => void run(s.id, `/me/sessions/${encodeURIComponent(s.id)}`, 'DELETE', `Signed out of ${s.device || CLIENT_NAME[s.client]}.`)}
              >
                {busy === s.id ? 'Signing out…' : 'Sign out'}
                <span className="sr-only"> of {s.device || CLIENT_NAME[s.client]}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {(hidden > 0 || showAll) && ordered.length > SESSIONS_SHOWN && (
        <div>
          <button type="button" className="btn btn-link" aria-expanded={showAll} aria-controls="session-list" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer' : `Show all ${ordered.length} devices`}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p role="status" className={styles.saved}>
        {message}
      </p>
      <div>
        <button
          type="button"
          className={`btn btn-lg ${styles.h40} ${styles.dangerText}`}
          disabled={busy !== null || others.length === 0}
          onClick={() => void run('others', '/me/sessions/revoke-others', 'POST', 'Signed out everywhere else.')}
        >
          {busy === 'others' ? 'Signing out…' : 'Sign out everywhere else'}
        </button>
      </div>
    </div>
  );
}

/**
 * W21, organisation admins: the address shown on the organisation's public page (decision 2:
 * a separate field, never anyone's sign-in address). `PATCH /org/profile { publicEmail }`.
 */
export function PublicEmailForm({ initial, orgName }: { initial: string; orgName: string }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [value, setValue] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const parsed = publicEmailSchema.safeParse({ publicEmail: value.trim() });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(null);
      setAttempt((a) => a + 1);
      return;
    }
    setBusy(true);
    setProblem(null);
    const res = await bff<{ publicEmail: string | null }>('/org/profile', { method: 'PATCH', body: { publicEmail: parsed.data.publicEmail || null } });
    setBusy(false);
    if (!res.ok) {
      const fields = problemFields(res.problem);
      setErrors(fields);
      setProblem(Object.keys(fields).length ? null : res.problem);
      setAttempt((a) => a + 1);
      return;
    }
    setErrors({});
    setValue(res.data.publicEmail ?? '');
    setSaved(true);
    router.refresh();
  }

  return (
    <form method="post" ref={formRef} className={styles.form} onSubmit={submit} noValidate aria-label={`Public contact of ${orgName}`}>
      <Field
        id="org-public-email"
        label="Public contact email (optional)"
        hint="Shown on the organisation’s public page. Use a shared address, not anyone’s sign-in email."
        error={errors.publicEmail}
      >
        {(c) => (
          <input
            {...c}
            type="email"
            className="input"
            autoComplete="off"
            dir="ltr"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setSaved(false);
            }}
          />
        )}
      </Field>
      <FormProblem problem={problem} />
      <div className={styles.actions}>
        <button type="submit" className={`btn btn-primary btn-lg ${styles.h40}`} disabled={busy}>
          {busy ? 'Saving…' : 'Save contact'}
        </button>
        <span role="status" className={styles.saved}>
          {saved ? 'Saved' : ''}
        </span>
      </div>
    </form>
  );
}
