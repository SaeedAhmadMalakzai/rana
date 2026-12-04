'use client';
// Row action menu (W17, W21): a 32px button that opens a list of actions. Dangerous actions ask
// for a second press; Escape and a click outside close it and focus returns to the button.
import { useEffect, useRef, useState } from 'react';
import type { Problem } from '@/lib/api/types';
import m from './RowMenu.module.css';

export type MenuAction = { key: string; label: string; danger?: boolean; run: () => Promise<Problem | null> };

export function RowMenu({ name, label, actions, note, onError }: { name: string; label?: string; actions: MenuAction[]; note?: string | null; onError: (e: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function choose(a: MenuAction) {
    if (a.danger && confirming !== a.key) {
      setConfirming(a.key);
      return;
    }
    setBusy(a.key);
    onError(null);
    const problem = await a.run();
    setBusy(null);
    setConfirming(null);
    if (problem) onError(problem.detail ?? problem.title);
    else setOpen(false);
  }

  return (
    <div ref={wrapRef} className={m.menuWrap}>
      <button
        ref={buttonRef}
        type="button"
        className={m.menuButton}
        aria-expanded={open}
        aria-label={label ?? `Actions for ${name}`}
        onClick={() => {
          setOpen((o) => !o);
          setConfirming(null);
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="3" cy="8" r="1.5" fill="currentColor" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" />
          <circle cx="13" cy="8" r="1.5" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className={m.menu}>
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              className={a.danger ? `${m.menuItem} ${m.menuDanger}` : m.menuItem}
              disabled={busy !== null}
              onClick={() => void choose(a)}
            >
              {busy === a.key ? 'Working…' : confirming === a.key ? `${a.label}: press again to confirm` : a.label}
            </button>
          ))}
          {note && <p className={m.menuNote}>{note}</p>}
        </div>
      )}
    </div>
  );
}

