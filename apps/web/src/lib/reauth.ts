// SEC-28 step-up (contract 2026-11-20, `403 reauth_required`): coordinator decisions need a sign-in
// within the last 15 minutes. The signed-in shell mounts a dialog that registers itself here; the
// browser-side `bff()` asks it to sign the person in again and then repeats the request once.

type Handler = () => Promise<boolean>;

let handler: Handler | null = null;
let pending: Promise<boolean> | null = null;

/** Called by the dialog when it mounts (and with null when it unmounts). */
export function setReauthHandler(next: Handler | null): void {
  handler = next;
}

/**
 * Resolves true once the person has signed in again, false when they cancel or when no dialog is
 * mounted (public pages). Requests that fail together share one dialog.
 */
export function requestReauth(): Promise<boolean> {
  if (!handler) return Promise.resolve(false);
  if (!pending) {
    pending = handler().finally(() => {
      pending = null;
    });
  }
  return pending;
}

/** True for the problem that asks for a fresh sign-in. */
export function needsReauth(problem: { status: number; code: string } | null | undefined): boolean {
  return problem?.status === 403 && problem.code === 'reauth_required';
}
