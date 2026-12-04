import type { NextConfig } from 'next';
import { NONCE_PATH_PREFIXES, staticCsp } from './src/lib/csp';

const isProd = process.env.NODE_ENV === 'production';

// Content Security Policy (src/lib/csp.ts). Signed-in and sign-in pages get a per-request nonce
// policy from src/proxy.ts; every other path gets the static policy here, so no response carries two.
const staticPolicyPaths = `/((?!(?:${NONCE_PATH_PREFIXES.join('|')})(?:/|$)).*)`;

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
];

const nextConfig: NextConfig = {
  // The public test build (scripts/public-preview.sh) builds into its own folder so it never
  // overwrites the development server's .next.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: false,
  // One-time link tokens stay out of the development request log (SEC-25, SEC-15).
  logging: {
    incomingRequests: { ignore: [/\/sign-in\/(reset|invitation)\b/, /\/(reset-password|accept-invitation)\b/] },
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: staticPolicyPaths, headers: [{ key: 'Content-Security-Policy', value: staticCsp(!isProd) }] },
    ];
  },
  // Paths the API writes into emails and notification links (apps/api auth.service, notify()
  // and the demo seed) that are named differently in this web app. Query strings carry over.
  async redirects() {
    return [
      { source: '/accept-invitation', destination: '/sign-in/invitation', permanent: false },
      { source: '/reset-password', destination: '/sign-in/reset', permanent: false },
      { source: '/workspace/team', destination: '/account#members', permanent: false },
      { source: '/workspace/settings', destination: '/account', permanent: false },
      { source: '/workspace/distributions/:id([0-9a-fA-F-]{36})', destination: '/workspace/ledger/:id', permanent: false },
      { source: '/workspace/entries/:id([0-9a-fA-F-]{36})', destination: '/workspace/ledger/:id', permanent: false },
      { source: '/workspace/distributions', destination: '/workspace/ledger', permanent: false },
      { source: '/coordination/registry', destination: '/coordination/organisations', permanent: false },
      // The API's account_deletion_requested notification (contract 2026-11-20, WEB-14).
      { source: '/admin/deletion-requests', destination: '/coordination/deletion-requests', permanent: false },
    ];
  },
};

export default nextConfig;
