'use client';
// "Continue with Google" (2026-11-21), shown only when the server has GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET. W07's outlined button in Google's neutral colours with Google's G mark drawn
// inline: no Google script runs on the page. A plain link, not a fetch: the BFF starts the OAuth flow
// and the browser goes to Google and comes back to /bff/auth/google/callback.
import { useEffect, useState } from 'react';
import styles from '../auth.module.css';

type Props = {
  /** Where to go after signing in (already checked by safeNext on the server). */
  next?: string | null;
  /** "Keep me signed in on this computer". */
  keep?: boolean;
  /** Full width, as on the sign-in column. */
  block?: boolean;
};

export function GoogleButton({ next = null, keep = false, block = false }: Props) {
  const [leaving, setLeaving] = useState(false);
  // Coming back with the browser's Back button shows the page from its cache: make the button usable again.
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => {
      if (e.persisted) setLeaving(false);
    };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  const q = new URLSearchParams();
  if (next) q.set('next', next);
  if (keep) q.set('keep', '1');
  const query = q.toString();

  return (
    <a
      href={`/bff/auth/google/start${query ? `?${query}` : ''}`}
      className={`btn btn-lg ${block ? 'btn-block ' : ''}${styles.google}`}
      rel="nofollow"
      aria-busy={leaving || undefined}
      onClick={(e) => {
        // One trip to Google per click; a second click on a slow connection would start a second attempt.
        if (leaving) e.preventDefault();
        else setLeaving(true);
      }}
    >
      <GoogleMark />
      {leaving ? 'Opening Google…' : 'Continue with Google'}
    </a>
  );
}

/** The divider between the password form and the Google button. */
export function OrDivider() {
  return <p className={styles.or}>or</p>;
}

/** Google's "G" mark (from Google's sign-in branding guidelines), decorative. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
