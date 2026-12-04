'use client';
// W15 decision: choose a level and verify, ask the organisation for more, dispute (flag) or
// reject, or propose a corrected number (the organisation accepts or declines it on W24).
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Pips } from '@/components/Pips';
import type { DistributionStatus, Problem, VerificationLevel } from '@/lib/api/types';
import { bff } from '@/lib/client';
import { DISPUTE_REASONS } from '@/lib/coordination';
import styles from './verification.module.css';

type Props = {
  entry: { id: string; reference: string; level: VerificationLevel; status: DistributionStatus; householdsReached: number };
  lines: { itemCode: string; quantity: number; name: string }[];
  allowed: Record<VerificationLevel, boolean>;
  suggested: VerificationLevel;
  nextHref: string;
};

const LEVELS: { n: VerificationLevel; name: string; needs: string }[] = [
  { n: 1, name: 'Self-reported (keep as is)', needs: '' },
  { n: 2, name: 'Photo + GPS checked', needs: 'Needs a photo with GPS inside the district.' },
  { n: 3, name: 'Signed list checked', needs: 'Needs a signed list.' },
  { n: 4, name: 'Third-party monitor confirmed', needs: '' },
];

type Mode = null | 'dispute' | 'correct';

export function DecisionPanel({ entry, lines, allowed, suggested, nextHref }: Props) {
  const router = useRouter();
  const [level, setLevel] = useState<VerificationLevel>(suggested);
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<Mode>(null);
  const [reason, setReason] = useState<string>(DISPUTE_REASONS[0]);
  const [correction, setCorrection] = useState({ itemCode: lines[0]?.itemCode ?? '', field: 'quantity' as 'quantity' | 'householdsReached', to: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function act(key: string, path: string, body: unknown, message: string) {
    setBusy(key);
    setError(null);
    const res = await bff(`/distributions/${encodeURIComponent(entry.id)}/${path}`, { method: 'POST', body });
    setBusy(null);
    if (!res.ok) {
      setError(describe(res.problem));
      return;
    }
    setDone(message);
    router.push(nextHref);
    router.refresh();
  }

  function needNote(min: number): string | null {
    const t = note.trim();
    if (t.length < min) {
      setNoteError(`Write at least ${min} characters for the organisation.`);
      document.getElementById('decision-note')?.focus();
      return null;
    }
    setNoteError(null);
    return t;
  }

  const trimmed = note.trim();
  const currentFrom =
    correction.field === 'householdsReached' ? entry.householdsReached : (lines.find((l) => l.itemCode === correction.itemCode)?.quantity ?? 0);

  return (
    <div className={styles.decision}>
      <fieldset className={styles.levels}>
        <legend className={styles.blockTitle}>Decision</legend>
        {LEVELS.map((l) => (
          <label key={l.n} className={allowed[l.n] ? styles.level : `${styles.level} ${styles.levelOff}`}>
            <input
              type="radio"
              name={`level-${entry.id}`}
              checked={level === l.n}
              disabled={!allowed[l.n] || busy !== null}
              onChange={() => setLevel(l.n)}
              aria-describedby={!allowed[l.n] && l.needs ? `needs-${l.n}` : undefined}
            />
            <Pips level={l.n} width={6} height={11} />
            <span>
              {l.name}
              {!allowed[l.n] && l.needs && (
                <span id={`needs-${l.n}`} className={styles.levelNeeds}>
                  {l.needs}
                </span>
              )}
            </span>
          </label>
        ))}
      </fieldset>

      <div className={styles.noteCol}>
        <label htmlFor="decision-note" className={styles.noteLabel}>
          Note to the organisation
        </label>
        <textarea
          id="decision-note"
          className="textarea"
          rows={3}
          maxLength={500}
          value={note}
          aria-invalid={noteError ? true : undefined}
          aria-describedby={noteError ? 'decision-note-error' : undefined}
          onChange={(e) => {
            setNote(e.target.value);
            setNoteError(null);
          }}
        />
        {noteError && (
          <span id="decision-note-error" className="error-text">
            {noteError}
          </span>
        )}
        <div className={styles.buttons}>
          <button
            type="button"
            className={`btn ${styles.btn40} ${styles.disputeBtn}`}
            aria-expanded={mode === 'dispute'}
            disabled={busy !== null}
            onClick={() => setMode(mode === 'dispute' ? null : 'dispute')}
          >
            Dispute…
          </button>
          <button
            type="button"
            className={`btn ${styles.btn40}`}
            disabled={busy !== null}
            onClick={() => {
              const q = needNote(3);
              if (q) void act('ask', 'ask', { question: q }, `Question sent for ${entry.reference}.`);
            }}
          >
            {busy === 'ask' ? 'Sending…' : 'Ask for more'}
          </button>
          <button
            type="button"
            className={`btn btn-primary ${styles.btn40}`}
            disabled={busy !== null}
            onClick={() =>
              void act(
                'verify',
                'verify',
                { level, ...(level === 4 ? { thirdPartyConfirmed: true } : {}), ...(trimmed ? { note: trimmed } : {}) },
                `${entry.reference} verified at level ${level}.`,
              )
            }
          >
            {busy === 'verify' ? 'Saving…' : `Verify at level ${level}`}
          </button>
        </div>
        <span className={styles.reasonsHint}>Dispute reasons: count differs from list · wrong place · duplicate · evidence unclear · other.</span>

        {mode === 'dispute' && (
          <div className={styles.subPanel}>
            <label htmlFor="dispute-reason" className={styles.noteLabel}>
              Reason
            </label>
            <select id="dispute-reason" className="select" value={reason} onChange={(e) => setReason(e.target.value)}>
              {DISPUTE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <p className={styles.subHint}>The reason and your note show on the public entry until the dispute is resolved.</p>
            <div className={styles.buttons}>
              <button
                type="button"
                className={`btn ${styles.btn40} ${styles.disputeBtn}`}
                disabled={busy !== null}
                onClick={() => void act('flag', 'flag', { reason: trimmed ? `${reason}. ${trimmed}` : reason }, `${entry.reference} is disputed.`)}
              >
                {busy === 'flag' ? 'Saving…' : 'Dispute the entry'}
              </button>
              <button
                type="button"
                className={`btn btn-danger ${styles.btn40}`}
                disabled={busy !== null}
                onClick={() => {
                  const r = needNote(3);
                  if (r) void act('reject', 'reject', { reason: `${reason}. ${r}` }, `${entry.reference} was rejected.`);
                }}
              >
                {busy === 'reject' ? 'Saving…' : 'Reject: not a real delivery'}
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          className={`btn btn-link ${styles.correctToggle}`}
          aria-expanded={mode === 'correct'}
          onClick={() => setMode(mode === 'correct' ? null : 'correct')}
        >
          Propose a corrected number
        </button>
        {mode === 'correct' && (
          <div className={styles.subPanel}>
            <div className={styles.correctGrid}>
              <label className={styles.field}>
                <span className={styles.noteLabel}>What</span>
                <select
                  className="select"
                  value={correction.field === 'householdsReached' ? '__hh' : correction.itemCode}
                  onChange={(e) =>
                    setCorrection((c) =>
                      e.target.value === '__hh' ? { ...c, field: 'householdsReached' } : { ...c, field: 'quantity', itemCode: e.target.value },
                    )
                  }
                >
                  {lines.map((l) => (
                    <option key={l.itemCode} value={l.itemCode}>
                      {l.name}: {l.quantity.toLocaleString('en-US')}
                    </option>
                  ))}
                  <option value="__hh">Households reached: {entry.householdsReached.toLocaleString('en-US')}</option>
                </select>
              </label>
              <label className={styles.field}>
                <span className={styles.noteLabel}>Should be</span>
                <input
                  className="input"
                  inputMode="numeric"
                  value={correction.to}
                  onChange={(e) => setCorrection((c) => ({ ...c, to: e.target.value.replace(/[^\d]/g, '') }))}
                />
              </label>
            </div>
            <p className={styles.subHint}>The note above goes with the proposal. The organisation accepts or declines it; the public entry says “being checked” meanwhile.</p>
            <button
              type="button"
              className={`btn ${styles.btn40}`}
              disabled={busy !== null}
              onClick={() => {
                const to = Number(correction.to);
                if (!Number.isInteger(to) || to < 1 || to === currentFrom) {
                  setError(`Enter a number other than ${currentFrom.toLocaleString('en-US')}.`);
                  return;
                }
                void act(
                  'correct',
                  'propose-correction',
                  { itemCode: correction.itemCode, field: correction.field, to, ...(trimmed ? { note: trimmed } : {}) },
                  `Correction proposed for ${entry.reference}.`,
                );
              }}
            >
              {busy === 'correct' ? 'Sending…' : 'Send the correction'}
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <p role="status" className={styles.done}>
          {done ?? ''}
        </p>
      </div>
    </div>
  );
}

function describe(p: Problem): string {
  if (p.errors?.length) return p.errors.map((e) => e.message).join(' ');
  return p.detail ? `${p.title}. ${p.detail}` : p.title;
}
