// MapLibre 6 loads its worker from `./maplibre-gl-worker.mjs` next to its own module. Bundled by
// Next, that path does not exist, so the worker is served here (same origin, so the CSP's
// `worker-src 'self'` covers it) and EmergencyMap points MapLibre at it with setWorkerUrl.
// Static: read once at build time from the installed package, so it always matches its version.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const dynamic = 'force-static';

export async function GET(): Promise<Response> {
  const file = path.join(process.cwd(), 'node_modules', 'maplibre-gl', 'dist', 'maplibre-gl-worker.mjs');
  const body = await readFile(file, 'utf8');
  return new Response(body, {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}
