// Settings a production server must not start with (SEC-18). Pure, so it can be unit tested;
// src/instrumentation.ts runs it once when the server starts with the values the server uses.

export interface StartupSettings {
  isProduction: boolean;
  /** COOKIE_SECURE as configured (src/lib/config.ts). */
  cookieSecure: boolean;
  /** The site address the origin check uses (NEXT_PUBLIC_SITE_URL, fixed at build time). */
  siteUrl: string;
  /** Whether TRUSTED_PROXY_SECRET is set. */
  hasProxySecret: boolean;
  /** Sign in with Google needs both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET; true when only one is set. */
  googleHalfSet?: boolean;
}

export interface StartupReport {
  /** Reasons to refuse to start. */
  errors: string[];
  /** Settings that work but weaken something. */
  warnings: string[];
}

export function checkStartup(s: StartupSettings): StartupReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (s.googleHalfSet) warnings.push('Only one of GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET is set: the "Continue with Google" buttons stay hidden.');
  if (!s.isProduction) return { errors, warnings };
  if (!s.cookieSecure) errors.push('COOKIE_SECURE=false is for plain-http testing in development only.');
  let protocol = '';
  try {
    protocol = new URL(s.siteUrl).protocol;
  } catch {
    // reported below
  }
  if (protocol !== 'https:') errors.push('NEXT_PUBLIC_SITE_URL must be the https address of the site (it is fixed when the app is built).');
  if (!s.hasProxySecret) {
    warnings.push('TRUSTED_PROXY_SECRET is not set: the API cannot tell visitors apart and all of them share one rate limit.');
  }
  return { errors, warnings };
}
