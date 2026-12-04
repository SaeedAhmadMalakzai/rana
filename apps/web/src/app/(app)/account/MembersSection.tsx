'use client';
// W21 members: the table everyone sees, and for organisation admins the row menu
// (role, deactivate, invitations) and the invite form.
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import { RowMenu, type MenuAction } from '@/components/workspace/RowMenu';
import type { OrgMember, Problem } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { invitedLabel } from '@/lib/labels';
import { ROLE_LABEL, initials } from '@/lib/roles';
import { inviteSchema, validationProblem, zodFieldErrors } from '@/lib/schemas';
import styles from './account.module.css';

type Props = { members: OrgMember[]; meId: string; isAdmin: boolean; isDev: boolean; now: string };


function avatarClass(m: OrgMember, meId: string): string {
  if (m.status !== 'active') return `${styles.avatar} ${styles.avatarMuted}`;
  if (m.id === meId) return `${styles.avatar} ${styles.avatarYou}`;
  if (m.role === 'org_admin') return `${styles.avatar} ${styles.avatarAdmin}`;
  return `${styles.avatar} ${styles.avatarMember}`;
}

function statusTag(m: OrgMember, now: string) {
  if (m.status === 'invited') {
    return <span className={`tag tag-sm tag-grey ${styles.statusTag}`}>{invitedLabel(m.invitedAt, m.invitationExpiresAt, now)}</span>;
  }
  if (m.status === 'deactivated') return <span className={`tag tag-sm tag-grey ${styles.statusTag}`}>Deactivated</span>;
  return <span className={`tag tag-sm tag-blue ${styles.statusTag}`}>Active</span>;
}

export function MembersSection({ members, meId, isAdmin, isDev, now }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const activeAdmins = members.filter((m) => m.role === 'org_admin' && m.status === 'active');

  async function patch(m: OrgMember, body: { role?: 'member' | 'org_admin'; status?: 'active' | 'deactivated' }, done: string) {
    const res = await bff<OrgMember>(`/org/members/${encodeURIComponent(m.id)}`, { method: 'PATCH', body });
    if (!res.ok) return res.problem;
    setMessage(done);
    router.refresh();
    return null;
  }

  async function cancelInvitation(m: OrgMember, done: string) {
    const res = await bff<void>(`/org/invitations/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
    if (!res.ok) return res.problem;
    setMessage(done);
    router.refresh();
    return null;
  }

  /** A new link with a new 7-day expiry; the old link stops working (W-23; at most 5 resends, then 409). */
  async function resendInvitation(m: OrgMember) {
    const sent = await bff<unknown>(`/org/invitations/${encodeURIComponent(m.id)}/resend`, { method: 'POST', body: {} });
    if (!sent.ok) return sent.problem;
    setMessage(`A new invitation was sent to ${m.email}. The old link no longer works.`);
    router.refresh();
    return null;
  }

  function actionsFor(m: OrgMember): MenuAction[] {
    if (m.status === 'invited') {
      return [
        { key: 'resend', label: 'Resend invitation', run: () => resendInvitation(m) },
        { key: 'cancel', label: 'Cancel invitation', danger: true, run: () => cancelInvitation(m, `The invitation for ${m.email} was cancelled.`) },
      ];
    }
    if (m.status === 'deactivated') {
      return [{ key: 'reactivate', label: 'Reactivate', run: () => patch(m, { status: 'active' }, `${m.name} can sign in again.`) }];
    }
    const lastAdmin = m.role === 'org_admin' && activeAdmins.length <= 1;
    const out: MenuAction[] = [];
    if (m.role === 'org_admin') {
      if (!lastAdmin) out.push({ key: 'member', label: 'Make member', run: () => patch(m, { role: 'member' }, `${m.name} is now a member.`) });
    } else {
      out.push({ key: 'admin', label: 'Make organisation admin', run: () => patch(m, { role: 'org_admin' }, `${m.name} is now an organisation admin.`) });
    }
    if (m.id !== meId && !lastAdmin) {
      out.push({ key: 'deactivate', label: 'Deactivate', danger: true, run: () => patch(m, { status: 'deactivated' }, `${m.name} can no longer sign in. Their entries stay.`) });
    }
    return out;
  }

  return (
    <div className={styles.membersBody}>
      {!isAdmin && (
        <div role="note" className={styles.note}>
          You are a member. Only an organisation admin can invite people or change access.
          {activeAdmins[0] ? ` Ask ${activeAdmins[0].name}.` : ''}
        </div>
      )}
      <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Members, scrolls sideways">
        <table className={styles.members}>
          <caption className="sr-only">Members</caption>
          <thead>
            <tr className={`${styles.memberGrid} ${styles.memberHead}`}>
              <td aria-hidden="true" />
              <th scope="col">Name</th>
              <th scope="col">Job title</th>
              <th scope="col">Access</th>
              <th scope="col">Status</th>
              <td>{isAdmin && <span className="sr-only">Actions</span>}</td>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const actions = isAdmin ? actionsFor(m) : [];
              const lastAdmin = isAdmin && m.role === 'org_admin' && m.status === 'active' && activeAdmins.length <= 1;
              return (
                <tr key={m.id} className={`${styles.memberGrid} ${styles.memberRow}`}>
                  <td>
                    <span className={avatarClass(m, meId)} aria-hidden="true">
                      {m.status === 'invited' ? '—' : initials(m.name)}
                    </span>
                  </td>
                  <th scope="row" className={styles.nameCell}>
                    <span className={styles.memberName}>
                      {m.name}
                      {m.id === meId && <span className={styles.you}> (you)</span>}
                    </span>
                    <span className={styles.memberEmail}>
                      <bdi>{m.email}</bdi>
                    </span>
                  </th>
                  <td className={styles.jobCell}>{m.jobTitle ?? ''}</td>
                  <td className={styles.accessCell}>{ROLE_LABEL[m.role]}</td>
                  <td>{statusTag(m, now)}</td>
                  <td>
                    {actions.length > 0 || lastAdmin ? (
                      <RowMenu name={m.name} actions={actions} note={lastAdmin ? 'The last organisation admin cannot be made a member or deactivated.' : null} onError={setError} />
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p role="status" className={styles.saved}>
        {message}
      </p>
      {isAdmin && <InviteForm isDev={isDev} />}
    </div>
  );
}

function InviteForm({ isDev }: { isDev: boolean }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const empty = { email: '', name: '', jobTitle: '', role: 'member' };
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ email: string; devLink?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  function set(key: keyof typeof values, v: string) {
    setValues((s) => ({ ...s, [key]: v }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const parsed = inviteSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(validationProblem(parsed.error));
      setAttempt((a) => a + 1);
      return;
    }
    setBusy(true);
    setProblem(null);
    setSent(null);
    const res = await bff<{ email: string; devLink?: string }>('/org/invitations', {
      method: 'POST',
      body: { ...parsed.data, jobTitle: parsed.data.jobTitle?.trim() || null },
    });
    setBusy(false);
    if (!res.ok) {
      setErrors(problemFields(res.problem));
      setProblem(res.problem);
      setAttempt((a) => a + 1);
      return;
    }
    setErrors({});
    setValues(empty);
    setSent({ email: res.data.email, devLink: res.data.devLink });
    router.refresh();
  }

  return (
    <form method="post" ref={formRef} className={styles.invite} onSubmit={submit} noValidate aria-labelledby="invite-h">
      <h3 id="invite-h" className={styles.listTitle}>
        Invite someone
      </h3>
      <div className={styles.inviteGrid}>
        <Field id="inv-email" label="Work email" error={errors.email}>
          {(c) => (
            <input
              {...c}
              className="input"
              type="email"
              autoComplete="off"
              dir="ltr"
              placeholder="name@organisation.org"
              value={values.email}
              onChange={(e) => set('email', e.target.value)}
            />
          )}
        </Field>
        <Field id="inv-name" label="Full name" error={errors.name}>
          {(c) => <input {...c} className="input" autoComplete="off" value={values.name} onChange={(e) => set('name', e.target.value)} />}
        </Field>
        <Field id="inv-job" label="Job title" error={errors.jobTitle}>
          {(c) => <input {...c} className="input" autoComplete="off" value={values.jobTitle} onChange={(e) => set('jobTitle', e.target.value)} />}
        </Field>
        <Field id="inv-role" label="Access" error={errors.role}>
          {(c) => (
            <select {...c} className="select" value={values.role} onChange={(e) => set('role', e.target.value)}>
              <option value="member">Member</option>
              <option value="org_admin">Organisation admin</option>
            </select>
          )}
        </Field>
      </div>
      <FormProblem problem={problem && !problem.errors?.length ? problem : null} />
      <div className={styles.inviteActions}>
        <button type="submit" className={`btn btn-primary btn-lg ${styles.h40}`} disabled={busy}>
          {busy ? 'Sending…' : 'Send invitation'}
        </button>
        <span className={styles.hint}>The link works for 7 days.</span>
      </div>
      <p role="status" className={styles.saved}>
        {sent ? `Invitation sent to ${sent.email}.` : ''}
      </p>
      {isDev && sent?.devLink && /^https?:\/\//.test(sent.devLink) && (
        <p className={styles.devNote} data-testid="dev-invite-link">
          Development only: <a href={sent.devLink}>open the invitation link</a>
        </p>
      )}
    </form>
  );
}
