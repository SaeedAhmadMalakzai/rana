// Warms the routes the flows use. On a freshly started `next dev` the first request to a route
// compiles it, and the compile can hot-reload pages that are already open in the browser.
const ROUTES = [
  '/',
  '/emergencies/kunar-nangarhar-earthquake-2025',
  '/emergencies/kunar-nangarhar-earthquake-2025/districts/AF1514',
  '/districts/AF1514',
  '/search?q=noor',
  '/data',
  '/sign-in',
  '/this-page-does-not-exist',
  '/districts/AF9999',
];

export default async function globalSetup(): Promise<void> {
  const base = process.env.E2E_BASE_URL ?? 'http://localhost:3600';
  for (const route of ROUTES) {
    await fetch(base + route, { redirect: 'manual' }).catch(() => undefined);
  }
}
