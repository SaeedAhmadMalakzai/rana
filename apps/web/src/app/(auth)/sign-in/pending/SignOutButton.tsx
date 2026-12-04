'use client';
// Sign out from the waiting page: an applicant has no workspace, so no organisation menu to do it from.
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch('/bff/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      router.replace('/');
      router.refresh();
    }
  }

  return (
    <button type="button" className="btn btn-lg" onClick={signOut} disabled={busy} aria-busy={busy || undefined}>
      {busy ? 'Signing out…' : 'Sign out'}
    </button>
  );
}
