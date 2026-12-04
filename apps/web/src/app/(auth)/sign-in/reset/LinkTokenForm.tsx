'use client';
// Reads the one-time token of a reset or invitation link and takes it out of the address bar, so it
// does not stay in the history, in bookmarks or in a Referer header (SEC-15). Links put the token in
// the fragment (#token=…), which never reaches a server or its logs; older links with ?token= work too.
import { useEffect, useRef, useState } from 'react';
import { tokenFromLink } from '@/lib/link-token';
import { NewPasswordForm } from './NewPasswordForm';

interface Props {
  mode: 'reset' | 'invitation';
  /** A token the server saw in the query string (older links). */
  queryToken: string | null;
  /** Shown when the link carries no token. */
  missing: React.ReactNode;
}

export function LinkTokenForm({ mode, queryToken, missing }: Props) {
  // undefined until the fragment has been read in the browser.
  const [token, setToken] = useState<string | null | undefined>(queryToken ?? undefined);

  // Read once: the address is cleared below, so a second run (React's development double run of
  // effects) would find nothing.
  const read = useRef(false);

  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const found = tokenFromLink(window.location.hash, queryToken);
    if (window.location.hash || window.location.search) window.history.replaceState(null, '', window.location.pathname);
    // The fragment exists only in the browser, after mount.
    setToken(found);
  }, [queryToken]);

  if (token === undefined) return null;
  if (!token) return <>{missing}</>;
  return <NewPasswordForm mode={mode} token={token} />;
}
