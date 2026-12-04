'use client';
// W17 client actions: approve or reject a request, invite an organisation, suspend or reinstate.
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { RowMenu } from '@/components/workspace/RowMenu';
import type { ClaimField, OrgStatus, Problem } from '@/lib/api/types';
import type { ClaimChange } from '@/lib/claims';
import { bff, problemFields } from '@/lib/client';
import styles from './registry.module.css';

function describe(p: Problem): string {
  if (p.errors?.length) return p.errors.map((e) => e.message).join(' ');
  return p.detail ? `${p.title}. ${p.detail}` : p.title;
}

export function RequestActions({ id, name, hasHistory }: { id: string; name: string; hasHistory: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<null | 'reject'>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');

  async function post(key: string, path: string, body: unknown, message: string) {
    setBusy(key);
    setError(null);
    const res = await bff(`/organisations/${encodeURIComponent(id)}/${path}`, { method: 'POST', body });
    setBusy(null);
    if (!res.ok) {
      setError(describe(res.problem));
      return;
    }
    setDone(message);
    router.refresh();
  }

  return (
    <div className={styles.requestActions}>
      <div className={styles.buttons}>
        <button type="button" className="btn btn-sm" aria-expanded={mode === 'reject'} disabled={busy !== null} onClick={() => setMode(mode ? null : 'reject')}>
          Reject
        </button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy !== null} onClick={() => void post('approve', 'approve', {}, `${name} is approved.`)}>
          {busy === 'approve' ? 'Approving…' : hasHistory ? 'Approve and link history' : 'Approve'}
        </button>
      </div>
      {mode === 'reject' && (
        <div className={styles.rejectBox}>
          <label htmlFor={`reject-${id}`} className={styles.smallLabel}>
            Reason (sent to the applicant)
          </label>
          <textarea id={`reject-${id}`} className="textarea" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={busy !== null || reason.trim().length < 3}
            onClick={() => void post('reject', 'reject', { reason: reason.trim() }, `${name} was rejected.`)}
          >
            {busy === 'reject' ? 'Rejecting…' : 'Reject the request'}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p role="status" className={styles.done}>
        {done}
      </p>
    </div>
  );
}

/**
 * W17 actions on an application (`/claims/{id}`, decision 1). A new organisation is approved as it was
 * proposed. For a claim of a listed organisation the coordinator ticks the proposed values to copy into
 * the record; nothing is copied unless ticked. Both decisions need a recent sign-in (SEC-28).
 */
export function ClaimActions({ id, name, kind, changes }: { id: string; name: string; kind: 'new' | 'existing'; changes: ClaimChange[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<null | 'reject'>(null);
  const [reason, setReason] = useState('');
  const [accepted, setAccepted] = useState<ClaimField[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');

  async function post(key: 'approve' | 'reject', body: unknown, message: string) {
    if (busy) return;
    setBusy(key);
    setError(null);
    const res = await bff(`/claims/${encodeURIComponent(id)}/${key}`, { method: 'POST', body });
    setBusy(null);
    if (!res.ok) {
      setError(describe(res.problem));
      return;
    }
    setDone(message);
    router.refresh();
  }

  function toggle(field: ClaimField, on: boolean) {
    setAccepted((list) => (on ? [...list, field] : list.filter((f) => f !== field)));
  }

  const approveLabel = kind === 'existing' ? 'Approve and link history' : 'Approve';
  return (
    <div className={styles.requestActions}>
      {kind === 'existing' && changes.length > 0 && (
        <fieldset className={styles.claimFields}>
          <legend className={styles.smallLabel}>Copy into the record (optional)</legend>
          {changes.map((c) => (
            <label key={c.field} className={`check-row ${styles.claimField}`}>
              <input
                type="checkbox"
                className="checkbox"
                checked={accepted.includes(c.field)}
                onChange={(e) => toggle(c.field, e.target.checked)}
                disabled={busy !== null}
              />
              <span>
                {c.label}: <bdi>{c.proposed}</bdi>
                <span className={styles.requestMeta}> (now {c.current ? <bdi>{c.current}</bdi> : 'empty'})</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <div className={styles.buttons}>
        <button type="button" className="btn btn-sm" aria-expanded={mode === 'reject'} disabled={busy !== null} onClick={() => setMode(mode ? null : 'reject')}>
          Reject
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy !== null}
          onClick={() => void post('approve', kind === 'existing' ? { acceptedFields: accepted } : {}, `${name} is approved.`)}
        >
          {busy === 'approve' ? 'Approving…' : approveLabel}
        </button>
      </div>
      {mode === 'reject' && (
        <div className={styles.rejectBox}>
          <label htmlFor={`reject-${id}`} className={styles.smallLabel}>
            Reason (sent to the applicant)
          </label>
          <textarea id={`reject-${id}`} className="textarea" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={busy !== null || reason.trim().length < 3}
            onClick={() => void post('reject', { reason: reason.trim() }, `${name} was rejected.`)}
          >
            {busy === 'reject' ? 'Rejecting…' : 'Reject the request'}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p role="status" className={styles.done}>
        {done}
      </p>
    </div>
  );
}

export function InviteOrganisation() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({ orgName: '', email: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const next: Record<string, string> = {};
    if (values.orgName.trim().length < 2) next.orgName = 'Enter the organisation name';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) next.email = 'Enter a work email';
    setErrors(next);
    if (Object.keys(next).length) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const res = await bff('/organisations/invitations', { method: 'POST', body: { orgName: values.orgName.trim(), email: values.email.trim() } });
    setBusy(false);
    if (!res.ok) {
      setErrors(problemFields(res.problem));
      setProblem(res.problem.errors?.length ? null : describe(res.problem));
      return;
    }
    setMessage(`Invitation sent to ${values.email.trim()}.`);
    setValues({ orgName: '', email: '' });
    router.refresh();
  }

  return (
    <div className={styles.inviteWrap}>
      <button type="button" className={`btn btn-primary ${styles.btn40}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Invite an organisation
      </button>
      {open && (
        <form method="post" ref={formRef} className={styles.inviteForm} onSubmit={submit} noValidate>
          <Field id="io-name" label="Organisation" error={errors.orgName}>
            {(c) => <input {...c} className="input input-40" value={values.orgName} onChange={(e) => setValues((v) => ({ ...v, orgName: e.target.value }))} />}
          </Field>
          <Field id="io-email" label="Work email" error={errors.email}>
            {(c) => (
              <input
                {...c}
                className="input input-40"
                type="email"
                dir="ltr"
                value={values.email}
                onChange={(e) => setValues((v) => ({ ...v, email: e.target.value }))}
              />
            )}
          </Field>
          <button type="submit" className={`btn btn-primary ${styles.btn40}`} disabled={busy}>
            {busy ? 'Sending…' : 'Send invitation'}
          </button>
          {problem && (
            <p role="alert" className={styles.error}>
              {problem}
            </p>
          )}
        </form>
      )}
      <p role="status" className={styles.done}>
        {message}
      </p>
    </div>
  );
}

export function OrgRowMenu({ id, name, status }: { id: string; name: string; status: OrgStatus }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  async function post(path: string) {
    const res = await bff(`/organisations/${encodeURIComponent(id)}/${path}`, { method: 'POST', body: {} });
    if (!res.ok) return res.problem;
    router.refresh();
    return null;
  }
  const actions =
    status === 'suspended'
      ? [{ key: 'reinstate', label: 'Reinstate', run: () => post('reinstate') }]
      : [{ key: 'suspend', label: 'Suspend', danger: true, run: () => post('suspend') }];
  return (
    <>
      <RowMenu name={name} label={`Actions for ${name}`} actions={actions} note={status === 'suspended' ? null : 'A suspended organisation cannot add entries. Its past entries stay public.'} onError={setError} />
      {error && (
        <span role="alert" className={styles.error}>
          {error}
        </span>
      )}
    </>
  );
}
