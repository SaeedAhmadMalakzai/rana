'use client';
// W24 actions on one entry: answer a correction, edit, reply, withdraw, approve.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import type { DistributionPrivate, Problem } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { fmt } from '@/lib/format';
import styles from './detail.module.css';

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  async function run(path: string, body: unknown, method: 'POST' | 'PATCH' = 'POST'): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setProblem(null);
    setFields({});
    const res = await bff<DistributionPrivate>(path, { method, body });
    setBusy(false);
    if (!res.ok) {
      const f = problemFields(res.problem);
      setFields(f);
      setProblem(res.problem);
      return false;
    }
    router.refresh();
    return true;
  }
  return { busy, problem, fields, run };
}

type CorrectionProps = { id: string; to: number; diff: number; itemName: string; itemCode: string };

export function CorrectionPanel({ id, to, diff, itemName, itemCode }: CorrectionProps) {
  const { busy, problem, run } = useAction();
  const [mode, setMode] = useState<'none' | 'decline'>('none');
  const [reply, setReply] = useState('');
  const [accepted, setAccepted] = useState(false);
  return (
    <>
      <FormProblem problem={problem} />
      {accepted ? (
        <p role="status" className="callout">
          Accepted: the entry now says {fmt(to)}.{' '}
          {diff > 0 && (
            <Link href={`/workspace/distributions/new?item=${encodeURIComponent(itemCode)}&qty=${diff}`}>Record the other {itemName} where they went</Link>
          )}
        </p>
      ) : (
        <div className={styles.actions}>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            style={{ height: 40 }}
            disabled={busy}
            onClick={async () => {
              if (await run(`/bff/distributions/${id}/accept-correction`, {})) setAccepted(true);
            }}
          >
            {busy ? 'Saving…' : `Accept ${fmt(to)}${diff > 0 ? ' and record the rest' : ''}`}
          </button>
          <button type="button" className="btn btn-lg" style={{ height: 40, background: 'var(--paper)' }} onClick={() => setMode(mode === 'decline' ? 'none' : 'decline')} aria-expanded={mode === 'decline'}>
            Reply
          </button>
        </div>
      )}
      {mode === 'decline' && !accepted && (
        <form method="post"
          onSubmit={async (e) => {
            e.preventDefault();
            if (reply.trim().length < 2) return;
            if (await run(`/bff/distributions/${id}/decline-correction`, { reply: reply.trim() })) setMode('none');
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <Field id="decline-reply" label="Your answer to the coordinator">
            {(c) => <textarea {...c} className="textarea" rows={3} maxLength={1000} value={reply} onChange={(e) => setReply(e.target.value)} />}
          </Field>
          <div className={styles.actions}>
            <button type="submit" className="btn btn-sm" disabled={busy || reply.trim().length < 2}>
              Keep our number and send this answer
            </button>
          </div>
        </form>
      )}
    </>
  );
}

// A separate export: a server page cannot reach a property of a client component (it would be undefined).
export function ApproveEntry({ id }: { id: string }) {
  const { busy, problem, run } = useAction();
  return (
    <section className={styles.box} aria-label="Approve this entry">
      <h2 className={styles.boxH}>Waiting for your approval</h2>
      <p className={styles.boxText}>A member of your organisation sent this entry for approval. Once approved it becomes public and counts in the gap.</p>
      <FormProblem problem={problem} />
      <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => run(`/bff/distributions/${id}/approve`, {})}>
        {busy ? 'Approving…' : 'Approve and publish'}
      </button>
    </section>
  );
}

type EditProps = { id: string; lines: { itemCode: string; quantity: number; name: string }[]; households: number };

export function EditEntry({ id, lines, households }: EditProps) {
  const { busy, problem, fields, run } = useAction();
  const [qty, setQty] = useState(lines.map((l) => String(l.quantity)));
  const [hh, setHh] = useState(String(households));
  const [saved, setSaved] = useState(false);
  const changed = qty.some((q, i) => Number(q) !== lines[i]?.quantity) || Number(hh) !== households;
  return (
    <section id="edit" className={styles.box} aria-labelledby="edit-h">
      <h2 id="edit-h" className={styles.boxH}>
        Edit entry
      </h2>
      <p className={styles.boxText}>Change a number here. The ledger keeps the old value in the history as a new version.</p>
      <FormProblem problem={Object.keys(fields).length ? null : problem} />
      <form method="post"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!changed) return;
          const ok = await run(
            `/bff/distributions/${id}`,
            {
              householdsReached: Number.parseInt(hh, 10),
              reached: { families: Number.parseInt(hh, 10) },
              lines: lines.map((l, i) => ({ itemCode: l.itemCode, quantity: Number.parseInt(qty[i] ?? '0', 10) })),
            },
            'PATCH',
          );
          setSaved(ok);
        }}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, alignItems: 'end' }}
      >
        {lines.map((l, i) => (
          <Field key={l.itemCode} id={`edit-q-${i}`} label={l.name} error={fields[`lines[${i}].quantity`]}>
            {(c) => (
              <input
                {...c}
                type="number"
                min={1}
                inputMode="numeric"
                className="input input-40"
                value={qty[i]}
                onChange={(e) => setQty((q) => q.map((x, k) => (k === i ? e.target.value : x)))}
              />
            )}
          </Field>
        ))}
        <Field id="edit-hh" label="Households" error={fields.householdsReached}>
          {(c) => <input {...c} type="number" min={1} inputMode="numeric" className="input input-40" value={hh} onChange={(e) => setHh(e.target.value)} />}
        </Field>
        <button type="submit" className="btn btn-primary" disabled={busy || !changed}>
          {busy ? 'Saving…' : 'Save the change'}
        </button>
      </form>
      {saved && (
        <p role="status" className="note">
          Saved as a new version.
        </p>
      )}
    </section>
  );
}

export function ReplyForm({ id }: { id: string }) {
  const { busy, problem, run } = useAction();
  const [message, setMessage] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <section id="reply" className={styles.box} aria-labelledby="reply-h">
      <h2 id="reply-h" className={styles.boxH}>
        Reply to the cluster
      </h2>
      <FormProblem problem={problem} />
      <form method="post"
        onSubmit={async (e) => {
          e.preventDefault();
          if (message.trim().length < 2) {
            ref.current?.focus();
            return;
          }
          if (await run(`/bff/distributions/${id}/reply`, { message: message.trim() })) setMessage('');
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <Field id="reply-text" label="Message" hint="Coordinators see it. Do not write names of the people who received aid.">
          {(c) => <textarea {...c} ref={ref} className="textarea" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />}
        </Field>
        <button type="submit" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} disabled={busy}>
          {busy ? 'Sending…' : 'Send reply'}
        </button>
      </form>
    </section>
  );
}

export function WithdrawForm({ id }: { id: string }) {
  const { busy, problem, fields, run } = useAction();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  return (
    <section id="withdraw" className={styles.box} aria-labelledby="withdraw-h">
      <h2 id="withdraw-h" className={styles.boxH}>
        Withdraw this entry
      </h2>
      <p className={styles.boxText}>
        Use this only if the delivery did not happen. The entry stays in the public history, struck through, with your reason. To change a number, edit instead.
      </p>
      <FormProblem problem={Object.keys(fields).length ? null : problem} />
      <form method="post"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = reason.trim();
          if (r.length < 10 || r.length > 300) {
            setError('Write 10 to 300 characters. The reason is public.');
            return;
          }
          setError(undefined);
          if (!confirming) {
            setConfirming(true);
            return;
          }
          await run(`/bff/distributions/${id}/withdraw`, { reason: r });
          setConfirming(false);
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <Field id="withdraw-reason" label="Reason (public)" error={error ?? fields.reason}>
          {(c) => <textarea {...c} className="textarea" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        {confirming && (
          <p role="alert" className="callout callout-alert">
            The entry will stop counting in the gap and show struck through with this reason. Press again to confirm.
          </p>
        )}
        <button type="submit" className="btn btn-danger" style={{ alignSelf: 'flex-start' }} disabled={busy}>
          {busy ? 'Withdrawing…' : confirming ? 'Yes, withdraw entry' : 'Withdraw entry'}
        </button>
      </form>
    </section>
  );
}
