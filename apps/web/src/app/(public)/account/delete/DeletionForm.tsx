'use client';
// The signed-in part of /account/delete: an optional reason and a confirmation, then the request
// (POST /me/deletion-request, 202). A platform administrator completes it; until then the account
// keeps working, so the session is kept. Asking again answers the request already open.
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import styles from '@/components/TextPage.module.css';
import type { DeletionRequest, Problem } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { fmtDayTime } from '@/lib/format';
import { deletionRequestSchema, zodFieldErrors } from '@/lib/schemas';

const REASON_MAX = 1000;

const NOT_YET: Problem = {
  type: 'about:blank',
  title: 'Deletion requests cannot be taken online yet',
  status: 404,
  code: 'not_found',
  detail: 'Nothing was sent. Ask a coordinator or your organisation’s admin, or use the contact in the privacy policy.',
};

export function RequestedNote({ request }: { request: DeletionRequest }) {
  if (request.status === 'completed') {
    return (
      <p className="callout" role="status">
        <strong>This account was deleted{request.completedAt ? ` ${fmtDayTime(request.completedAt)}` : ''}.</strong>
      </p>
    );
  }
  return (
    <p className="callout" role="status">
      <strong>Deletion requested {fmtDayTime(request.createdAt)}.</strong> A platform administrator completes it and you are then signed out on every
      device. Until then you can still sign in.
    </p>
  );
}

export function DeletionForm({ name, email }: { name: string; email: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState<DeletionRequest | null>(null);
  useFocusFirstError(formRef, attempt);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fd = new FormData(e.currentTarget);
    const parsed = deletionRequestSchema.safeParse({
      confirm: fd.get('confirm') === 'on',
      reason: String(fd.get('reason') ?? '').trim() || undefined,
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(null);
      setAttempt((n) => n + 1);
      return;
    }
    setBusy(true);
    setErrors({});
    setProblem(null);
    // The confirmation stays in the browser; the API takes only the reason.
    const body = parsed.data.reason ? { reason: parsed.data.reason } : {};
    const res = await bff<DeletionRequest>('/bff/me/deletion-request', { body });
    if (res.ok && (res.data?.status === 'pending' || res.data?.status === 'completed')) {
      setDone(res.data);
      return;
    }
    setBusy(false);
    if (res.ok) {
      setProblem({ type: 'about:blank', title: 'The request was not recorded', status: 500, code: 'internal', detail: 'Try again in a moment.' });
    } else if (res.problem.status === 404) {
      setProblem(NOT_YET);
    } else {
      const fields = problemFields(res.problem);
      setErrors(fields);
      setProblem(Object.keys(fields).length ? null : res.problem);
    }
    setAttempt((n) => n + 1);
  }

  if (done) return <RequestedNote request={done} />;

  return (
    <form method="post" ref={formRef} onSubmit={onSubmit} noValidate className={styles.form} aria-labelledby="request-h">
      <h2 id="request-h" className="h2-22">
        Request deletion
      </h2>
      <p className={styles.who}>
        Signed in as <bdi>{name}</bdi> (<bdi>{email}</bdi>)
      </p>
      <FormProblem problem={problem} />
      <Field id="del-reason" label="Why are you leaving? (optional)" error={errors.reason} hint="Only the platform administrators see it.">
        {(c) => <textarea {...c} name="reason" className="textarea" rows={3} maxLength={REASON_MAX} />}
      </Field>
      <div>
        <label className="check-row">
          <input
            type="checkbox"
            name="confirm"
            className="checkbox"
            aria-invalid={errors.confirm ? true : undefined}
            aria-describedby={errors.confirm ? 'del-confirm-error' : undefined}
          />
          <span>I want this account deleted. I understand it cannot be undone once an administrator completes it.</span>
        </label>
        {errors.confirm && (
          <span id="del-confirm-error" className="error-text">
            {errors.confirm}
          </span>
        )}
      </div>
      <div className={styles.actions}>
        <button type="submit" className="btn btn-danger btn-lg" disabled={busy} aria-busy={busy || undefined}>
          {busy ? 'Sending…' : 'Delete my account'}
        </button>
      </div>
    </form>
  );
}
