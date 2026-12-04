'use client';
// W19 client pieces: links that mark a notification read, "Mark all as read",
// and the email preferences (saved on change; no save button on the board).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { bff } from '@/lib/client';
import type { NotificationFrequency, NotificationKind, NotificationSettings } from '@/lib/api/types';
import { SETTING_ROWS } from '@/lib/notifications';
import styles from './notifications.module.css';

type ReadLinkProps = { id: string; href: string; unread: boolean; className?: string; children: React.ReactNode };

/** Opening an unread notification marks it read; navigation does not wait for the call. */
export function ReadLink({ id, href, unread, className, children }: ReadLinkProps) {
  return (
    <Link
      href={href}
      className={className}
      onClick={() => {
        if (unread) void bff('/notifications/read', { method: 'POST', body: { ids: [id] } });
      }}
    >
      {children}
    </Link>
  );
}

export function MarkAllRead({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    const res = await bff('/notifications/read', { method: 'POST', body: { all: true } });
    setBusy(false);
    if (!res.ok) {
      setError(res.problem.detail ?? res.problem.title);
      return;
    }
    router.refresh();
  }
  return (
    <>
      <button type="button" className={`btn btn-sm ${styles.markAll}`} disabled={disabled || busy} onClick={run}>
        {busy ? 'Marking…' : 'Mark all as read'}
      </button>
      {error && (
        <p role="alert" className={styles.inlineError}>
          {error}
        </p>
      )}
    </>
  );
}

const CHOICES: { value: NotificationFrequency; label: string }[] = [
  { value: 'immediate', label: 'Right away' },
  { value: 'daily', label: 'Daily summary' },
  { value: 'off', label: 'Off' },
];

export function EmailSettings({ email, initial }: { email: string; initial: NotificationSettings | null }) {
  const [settings, setSettings] = useState<NotificationSettings | null>(initial);
  const [status, setStatus] = useState<{ tone: 'ok' | 'error' | 'busy'; text: string } | null>(null);

  async function choose(key: NotificationKind, value: NotificationFrequency) {
    if (!settings || settings[key] === value) return;
    const previous = settings;
    const next = { ...settings, [key]: value };
    setSettings(next);
    setStatus({ tone: 'busy', text: 'Saving…' });
    const res = await bff<NotificationSettings>('/me/notification-settings', { method: 'PUT', body: next });
    if (!res.ok) {
      setSettings(previous);
      setStatus({ tone: 'error', text: res.problem.code === 'unavailable' ? 'Not saved: no connection' : 'Not saved. Try again.' });
      return;
    }
    setSettings(res.data ?? next);
    setStatus({ tone: 'ok', text: 'Saved' });
  }

  return (
    <>
      <div className={styles.asideHead}>
        <h2 id="pref-h" className={styles.asideTitle}>
          Email me
        </h2>
        <span role="status" className={status?.tone === 'error' ? styles.statusError : styles.status}>
          {status?.text ?? ''}
        </span>
      </div>
      <p className={styles.asideNote}>
        To <bdi>{email}</bdi>. On the phone app, the same items arrive as push notifications.
      </p>
      {settings ? (
        SETTING_ROWS.map((row) => (
          <fieldset key={row.key} className={styles.pref}>
            <legend className={styles.prefLabel}>{row.label}</legend>
            <div className={styles.choices}>
              {CHOICES.map((c) => (
                <label key={c.value} className={styles.choice}>
                  <input
                    type="radio"
                    className={styles.radio}
                    name={`pref-${row.key}`}
                    value={c.value}
                    checked={settings[row.key] === c.value}
                    disabled={status?.tone === 'busy'}
                    onChange={() => void choose(row.key, c.value)}
                  />
                  {c.label}
                </label>
              ))}
            </div>
          </fieldset>
        ))
      ) : (
        <p className={styles.asideNote}>Your email choices could not be loaded. Reload the page to try again.</p>
      )}
      <p className={styles.always}>Sign-in codes and password emails are always sent.</p>
    </>
  );
}
