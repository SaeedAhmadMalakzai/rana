'use client';
// W07 "Ask to join". Step 1 mails a code to the work email; step 2 (JoinCodeStep) checks it, and only
// then does the API create the account and the request for a coordinator (decisions 1, 2).
// After "Continue with Google" found no account (2026-11-21) the same form is shown with the email
// Google confirmed, locked, and without a password: no code is needed, and sending it creates the
// account and the request at once.
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { MultiCheck } from '@/components/forms/MultiCheck';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import type { JoinStarted, Problem } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { JOIN_ORG_TYPES, ORG_TYPE_LABEL } from '@/lib/labels';
import { CLUSTERS, JOB_TITLES, NETWORKS, googleJoinSchema, joinSchema, zodFieldErrors } from '@/lib/schemas';
import styles from '../auth.module.css';
import { GoogleButton } from './GoogleButton';
import { JoinCodeStep } from './JoinCodeStep';

type Props = {
  provinces: { pcode: string; name: string }[];
  /** "Continue with Google" is shown (the server has the Google client settings). */
  googleEnabled?: boolean;
  /** The email (and name) Google confirmed, when Google sign-in found no account; null otherwise. */
  google?: { email: string; name: string | null } | null;
};

export function JoinForm({ provinces, googleEnabled = false, google = null }: Props) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [prov, setProv] = useState<string[]>([]);
  const [clusters, setClusters] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [existing, setExisting] = useState<{ id: string; name: string } | null>(null);
  // Set once the code is mailed. The form stays mounted (hidden) so "Change the details" keeps every answer.
  const [started, setStarted] = useState<(JoinStarted & { at: number }) | null>(null);
  useFocusFirstError(formRef, attempt);

  // "Already found in OCHA 3W lists": match the typed name against listed organisations.
  async function lookup(name: string) {
    const q = name.trim();
    if (q.length < 3) return setExisting(null);
    try {
      const res = await fetch(`/v1/organisations?status=listed&limit=5&q=${encodeURIComponent(q)}`, { headers: { accept: 'application/json' } });
      if (!res.ok) return;
      const data = (await res.json()) as { items: { id: string; name: string; acronym: string | null; provinces: string[] }[] };
      const lower = q.toLowerCase();
      const hit = data.items.find((o) => o.name.toLowerCase() === lower || o.acronym?.toLowerCase() === lower);
      if (!hit) return setExisting(null);
      setExisting({ id: hit.id, name: hit.name });
      if (!prov.length) {
        const byName = new Map(provinces.map((p) => [p.name.toLowerCase(), p.pcode]));
        setProv(hit.provinces.map((n) => byName.get(n.toLowerCase())).filter((x): x is string => !!x));
      }
    } catch {
      // Prefill is a convenience; the form works without it.
    }
  }

  async function forgetGoogle() {
    if (busy) return;
    setBusy(true);
    await bff<void>('/bff/auth/google/forget', { body: {} });
    setBusy(false);
    setErrors({});
    setProblem(null);
    // The page reads the cookie again and shows the form with an email and a password.
    router.refresh();
  }

  /** Google confirmed the email: the account and the request are created now, with no code and no password. */
  async function submitWithGoogle(input: Record<string, unknown>) {
    const parsed = googleJoinSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(null);
      setAttempt((n) => n + 1);
      return;
    }
    setBusy(true);
    setErrors({});
    setProblem(null);
    const res = await bff<{ user: unknown }>('/bff/auth/join/google', { body: parsed.data });
    if (res.ok) {
      const q = new URLSearchParams({ at: new Date().toISOString() });
      router.replace(`/sign-in/pending?${q.toString()}`);
      router.refresh();
      return;
    }
    setBusy(false);
    const p = res.problem;
    if (p.errors?.some((f) => f.field === 'joinToken')) {
      // The Google confirmation lapsed (30 minutes) or was used: the form asks for an email and a password again.
      setProblem({ ...p, title: 'The Google sign-in has expired', detail: 'Continue with Google again, or enter your email and choose a password.' });
      setAttempt((n) => n + 1);
      router.refresh();
      return;
    }
    const fields = problemFields(p);
    setErrors(fields);
    setProblem(Object.keys(fields).length ? null : p);
    setAttempt((n) => n + 1);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fd = new FormData(e.currentTarget);
    const s = (k: string) => String(fd.get(k) ?? '').trim();
    const network = s('network');
    const input = {
      orgName: s('orgName'),
      orgType: s('orgType'),
      registrationNo: s('registrationNo') || undefined,
      contactName: s('contactName'),
      jobTitle: s('jobTitle') || undefined,
      email: s('email'),
      phone: s('phone') || undefined,
      password: String(fd.get('password') ?? ''),
      provinces: prov,
      networks: network ? [network] : [],
      clusters,
      existingOrgId: existing?.id,
      consent: fd.get('consent') === 'on',
    };
    if (google) {
      await submitWithGoogle(input);
      return;
    }
    const parsed = joinSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setProblem(null);
      setAttempt((n) => n + 1);
      return;
    }
    setBusy(true);
    setErrors({});
    setProblem(null);
    const body = Object.fromEntries(Object.entries(parsed.data).filter(([k]) => k !== 'consent')) as Omit<typeof parsed.data, 'consent'>;
    const res = await bff<JoinStarted>('/bff/auth/join', { body });
    setBusy(false);
    if (res.ok && res.data?.status === 'code_sent') {
      setStarted({ ...res.data, at: Date.now() });
      return;
    }
    if (res.ok) {
      setProblem({ type: 'about:blank', title: 'The request was not sent', status: 500, code: 'internal', detail: 'Try again in a moment.' });
      setAttempt((n) => n + 1);
      return;
    }
    const fields = problemFields(res.problem);
    setErrors(fields);
    setProblem(Object.keys(fields).length ? null : res.problem);
    setAttempt((n) => n + 1);
  }

  return (
    <section id="join" aria-labelledby={started ? 'join-code-h' : 'join-h'} className={styles.join}>
      {started && <JoinCodeStep started={started} onResent={setStarted} onRestart={() => setStarted(null)} />}
      <div className={styles.intro} hidden={!!started}>
        <h2 id="join-h" className={styles.h2}>
          Your organisation is not on Rana yet?
        </h2>
        <p className={styles.joinLead}>
          Ask to join. A cluster coordinator checks the registration within two working days. Until then you can draft entries, but nothing is published.
        </p>
      </div>
      {google ? (
        <p role="status" className="callout" data-testid="google-join-notice">
          Google confirmed <bdi>{google.email}</bdi>. Fill in your organisation and send the request; no emailed code is needed. You can set a
          password later with Forgot password.
        </p>
      ) : (
        googleEnabled &&
        !started && (
          <div className={styles.googleJoin}>
            <GoogleButton />
            <span className={styles.submitNote}>Google confirms your email, so you need no password and no emailed code.</span>
          </div>
        )
      )}
      <form method="post" ref={formRef} onSubmit={onSubmit} noValidate className={styles.stack} style={{ gap: 24 }} hidden={!!started}>
        <FormProblem problem={problem} />
        <div className={styles.grid}>
          <Field id="j-org" label="Organisation name (as registered)" error={errors.orgName} className={styles.span2}>
            {(c) => (
              <input
                {...c}
                name="orgName"
                className="input"
                placeholder="e.g. Spin Ghar Community Foundation"
                autoComplete="organization"
                onBlur={(e) => void lookup(e.target.value)}
              />
            )}
          </Field>
          {existing && (
            <p role="status" className={`callout ${styles.span2}`}>
              Found in the OCHA 3W lists as <strong>{existing.name}</strong>. We filled in its provinces; your request joins that record.
            </p>
          )}
          <Field id="j-type" label="Type" error={errors.orgType}>
            {(c) => (
              <select {...c} name="orgType" className="select" defaultValue="national_ngo">
                {JOIN_ORG_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {ORG_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field id="j-reg" label="Registration number" error={errors.registrationNo}>
            {(c) => <input {...c} name="registrationNo" className={`input ${styles.mono}`} placeholder="Ministry of Economy NGO number" />}
          </Field>
          <Field id="j-net" label="Network membership (optional)" error={errors.networks}>
            {(c) => (
              <select {...c} name="network" className="select" defaultValue="">
                {NETWORKS.map((n) => (
                  <option key={n.label} value={n.value}>
                    {n.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="field">
            <span id="j-clusters-label">Clusters you work in</span>
            <MultiCheck
              id="j-clusters"
              name="clusters"
              options={CLUSTERS.map((c) => ({ value: c, label: c }))}
              value={clusters}
              onChange={setClusters}
              placeholder="Choose clusters"
              describedBy="j-clusters-label"
            />
          </div>
          <Field id="j-name" label="Your name" error={errors.contactName}>
            {(c) => <input {...c} name="contactName" className="input" autoComplete="name" defaultValue={google?.name ?? undefined} />}
          </Field>
          <Field id="j-role" label="Your role" error={errors.jobTitle}>
            {(c) => (
              <select {...c} name="jobTitle" className="select" defaultValue={JOB_TITLES[0].value}>
                {JOB_TITLES.map((j) => (
                  <option key={j.value} value={j.value}>
                    {j.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {google ? (
            <Field id="j-email" label="Work email" error={errors.email} hint="Confirmed by Google.">
              {(c) => <input {...c} key="google" name="email" type="email" className="input" value={google.email} readOnly />}
            </Field>
          ) : (
            <Field id="j-email" label="Work email" error={errors.email}>
              {(c) => <input {...c} key="typed" name="email" type="email" className="input" placeholder="name@organisation.org" autoComplete="email" />}
            </Field>
          )}
          <Field id="j-phone" label="Mobile number" error={errors.phone}>
            {(c) => <input {...c} name="phone" type="tel" className="input" placeholder="+93" autoComplete="tel" />}
          </Field>
          {google ? (
            <div className="field">
              <span>Sign-in</span>
              <span className={styles.submitNote}>
                With Google.{' '}
                <button type="button" className="btn-link" onClick={forgetGoogle} disabled={busy} style={{ padding: 0, border: 0, background: 'none', color: 'var(--cobalt)', cursor: 'pointer', fontSize: 13 }}>
                  Use a different email
                </button>
              </span>
            </div>
          ) : (
            <Field id="j-password" label="Choose a password" error={errors.password} hint="At least 12 characters. A short sentence works well.">
              {(c) => <input {...c} name="password" type="password" className="input" autoComplete="new-password" />}
            </Field>
          )}
          <div className="field">
            <span id="j-prov-label">Provinces you work in</span>
            <MultiCheck
              id="j-prov"
              name="provinces"
              options={provinces.map((p) => ({ value: p.pcode, label: p.name }))}
              value={prov}
              onChange={setProv}
              placeholder="Choose provinces"
              invalid={!!errors.provinces}
              describedBy={errors.provinces ? 'j-prov-error' : 'j-prov-label'}
            />
            {errors.provinces && (
              <span id="j-prov-error" className="error-text">
                {errors.provinces}
              </span>
            )}
          </div>
        </div>
        <div>
          <label className={`check-row ${styles.consent}`}>
            <input
              type="checkbox"
              name="consent"
              className="checkbox"
              aria-invalid={errors.consent ? true : undefined}
              aria-describedby={errors.consent ? 'j-consent-error' : undefined}
            />
            <span>
              Everything we report (items, quantities, places, dates) will be public. We will never upload names, phone numbers, ID numbers or photos of
              faces of the people who receive aid.
            </span>
          </label>
          {errors.consent && (
            <span id="j-consent-error" className="error-text">
              {errors.consent}
            </span>
          )}
        </div>
        <div className={styles.submitRow}>
          <button type="submit" className="btn btn-primary btn-lg" disabled={busy} aria-busy={busy || undefined}>
            {busy ? 'Sending…' : 'Send request to join'}
          </button>
          <span className={styles.submitNote}>Already found in OCHA 3W lists: we pre-fill your sectors and provinces.</span>
        </div>
      </form>
    </section>
  );
}
