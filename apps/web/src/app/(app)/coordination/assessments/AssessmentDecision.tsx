'use client';
// W14 review buttons: accept (Need is recomputed from the assessment) or send back with questions.
import { useRouter } from 'next/navigation';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { bff } from '@/lib/client';
import styles from './assessments.module.css';

const NOTE_MAX = 1000;

// The public reviewer note sits in the side column (as drawn) and goes with "Accept" (W-25).
const NoteContext = createContext<{ note: string; setNote: (v: string) => void } | null>(null);

export function ReviewNoteProvider({ children }: { children: ReactNode }) {
  const [note, setNote] = useState('');
  return <NoteContext.Provider value={{ note, setNote }}>{children}</NoteContext.Provider>;
}

export function ReviewerNoteField({ id, className, labelClassName }: { id: string; className?: string; labelClassName?: string }) {
  const ctx = useContext(NoteContext);
  if (!ctx) return null;
  return (
    <div className={className}>
      <label htmlFor={`note-${id}`} className={labelClassName}>
        Reviewer note (public)
      </label>
      <textarea
        id={`note-${id}`}
        className="textarea"
        rows={3}
        maxLength={NOTE_MAX}
        aria-describedby={`note-${id}-hint`}
        value={ctx.note}
        onChange={(e) => ctx.setNote(e.target.value)}
      />
      <span id={`note-${id}-hint`} className="caption">
        Optional. Sent with Accept, shown with the assessment and to the team that sent it.
      </span>
    </div>
  );
}

export function AssessmentDecision({ id, area }: { id: string; area: string }) {
  const router = useRouter();
  const note = useContext(NoteContext)?.note.trim() ?? '';
  const [sendBack, setSendBack] = useState(false);
  const [questions, setQuestions] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');

  async function post(key: string, path: string, body: unknown, message: string) {
    setBusy(key);
    setError(null);
    const res = await bff(`/assessments/${encodeURIComponent(id)}/${path}`, { method: 'POST', body });
    setBusy(null);
    if (!res.ok) {
      const p = res.problem;
      setError(p.errors?.length ? p.errors.map((e) => e.message).join(' ') : p.detail ? `${p.title}. ${p.detail}` : p.title);
      return;
    }
    setDone(message);
    setSendBack(false);
    router.refresh();
  }

  return (
    <div className={styles.decision}>
      <div className={styles.buttons}>
        <button type="button" className={`btn ${styles.btn40}`} aria-expanded={sendBack} disabled={busy !== null} onClick={() => setSendBack((s) => !s)}>
          Send back with questions
        </button>
        <button
          type="button"
          className={`btn btn-primary ${styles.btn40}`}
          disabled={busy !== null}
          onClick={() => void post('accept', 'accept', note ? { note } : {}, `Need in ${area} now uses this assessment.`)}
        >
          {busy === 'accept' ? 'Accepting…' : 'Accept and update Need'}
        </button>
      </div>
      {sendBack && (
        <div className={styles.sendBack}>
          <label htmlFor={`q-${id}`} className={styles.smallLabel}>
            Questions for the team
          </label>
          <textarea id={`q-${id}`} className="textarea" rows={3} maxLength={NOTE_MAX} value={questions} onChange={(e) => setQuestions(e.target.value)} />
          <button
            type="button"
            className={`btn ${styles.btn40}`}
            disabled={busy !== null || questions.trim().length < 3}
            onClick={() => void post('send', 'send-back', { questions: questions.trim() }, 'Sent back to the team.')}
          >
            {busy === 'send' ? 'Sending…' : 'Send back'}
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
