// Content Security Policy (SEC-19). No third-party origins: fonts are self-hosted, maps draw from our
// own GeoJSON (no tile servers), and the API is only reached server-side. MapLibre needs blob:
// workers. Inline style attributes (computed bar widths) need 'unsafe-inline' for styles; a nonce
// is never put in style-src because browsers then ignore 'unsafe-inline' there.
//
// Two policies:
// - Signed-in pages and the sign-in pages render per request, so src/proxy.ts gives each response a
//   fresh nonce: only scripts carrying it (and what they load, 'strict-dynamic') run.
// - Public pages are cached and shared, so they cannot carry a per-request nonce. They keep a static
//   policy that allows Next's inline bootstrap scripts; they have no session and no forms that sign in.

/** Paths that get the nonce policy from the proxy. next.config.ts gives every other path the static one. */
export const NONCE_PATH_PREFIXES = ['workspace', 'coordination', 'account', 'notifications', 'sign-in'] as const;

const COMMON = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
];

/** React reconstructs server error stacks with eval in development only. */
function evalSource(isDev: boolean): string {
  return isDev ? " 'unsafe-eval'" : '';
}

/** The policy for cacheable public pages. */
export function staticCsp(isDev: boolean): string {
  return [`script-src 'self' 'unsafe-inline'${evalSource(isDev)}`, ...COMMON].join('; ');
}

/** The policy for one response of a per-request page. */
export function nonceCsp(nonce: string, isDev: boolean): string {
  return [`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${evalSource(isDev)}`, ...COMMON].join('; ');
}

/** A fresh, unguessable nonce (128 bits, base64). */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
