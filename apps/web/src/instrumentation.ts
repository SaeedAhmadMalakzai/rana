// Runs once when the server starts (Next.js instrumentation). A production server with unsafe
// settings stops here instead of serving pages (SEC-18).
import { BFF_SECRET, COOKIE_SECURE, IS_PRODUCTION, SITE_URL } from './lib/config';
import { checkStartup } from './lib/startup-checks';

export function register(): void {
  const { errors, warnings } = checkStartup({
    isProduction: IS_PRODUCTION,
    cookieSecure: COOKIE_SECURE,
    siteUrl: SITE_URL,
    hasProxySecret: BFF_SECRET !== '',
    googleHalfSet: !process.env.GOOGLE_CLIENT_ID?.trim() !== !process.env.GOOGLE_CLIENT_SECRET?.trim(),
  });
  for (const w of warnings) console.warn(`[relief-ledger web] ${w}`);
  if (errors.length) throw new Error(`[relief-ledger web] refusing to start: ${errors.join(' ')}`);
}
