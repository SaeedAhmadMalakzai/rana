'use client';
// W12 promise actions: publish a draft, move the date, withdraw.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FormProblem } from '@/components/forms/FormProblem';
import type { PledgeStatus, Problem } from '@/lib/api/types';
import { bff } from '@/lib/client';
import { problemErrorMessage } from '@/lib/problems';

export function PledgeActions({ id, status, expectedBy, today }: { id: string; status: PledgeStatus; expectedBy: string | null; today: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [date, setDate] = useState(expectedBy ?? '');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  async function run(path: string, method: 'POST' | 'PATCH', body: unknown) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const res = await bff(path, { method, body });
    setBusy(false);
    if (!res.ok) {
      // A 409 says why the promise cannot change (errors[].reason, 2026-11-20); show that sentence.
      const why = res.problem.errors?.find((e) => e.reason);
      setProblem(why ? { ...res.problem, detail: problemErrorMessage(why) } : res.problem);
    } else router.refresh();
  }

  if (status !== 'open' && status !== 'draft') return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <FormProblem problem={problem} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {status === 'draft' && (
          <button type="button" className="btn btn-primary btn-sm" style={{ height: 38 }} disabled={busy} onClick={() => run(`/bff/pledges/${id}/publish`, 'POST', {})}>
            Publish promise
          </button>
        )}
        {status === 'open' && (
          <Link href={`/workspace/distributions/new?pledge=${id}`} className="btn btn-primary btn-sm" style={{ height: 38 }}>
            Report delivery
          </Link>
        )}
        <button type="button" className="btn btn-sm btn-danger" style={{ height: 38 }} disabled={busy} onClick={() => setConfirmWithdraw(true)}>
          Withdraw
        </button>
      </div>
      <form method="post"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (date) void run(`/bff/pledges/${id}`, 'PATCH', { expectedBy: date });
        }}
      >
        <label className="field" style={{ flex: '1 1 160px' }}>
          Deliver by
          <input type="date" className="input input-38" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-sm" style={{ height: 38 }} disabled={busy || !date || date === expectedBy}>
          Move the date
        </button>
      </form>
      {confirmWithdraw && (
        <div role="alertdialog" aria-label="Withdraw this promise" className="callout callout-alert">
          <p>Withdraw this promise? Others will see the gap as open again.</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => run(`/bff/pledges/${id}`, 'PATCH', { status: 'withdrawn' })}>
              Yes, withdraw
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setConfirmWithdraw(false)}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
