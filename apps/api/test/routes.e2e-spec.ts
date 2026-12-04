import type { NestExpressApplication } from '@nestjs/platform-express';
import { CONTROLLERS } from '../src/app.controllers';
import { OpenApiController } from '../src/openapi/openapi.controller';
import { listRoutes, RouteInfo } from '../src/openapi/openapi';
import { bearer, createApp, http, KUNAR, Session, signIn, USERS, uuid } from './helpers';

/**
 * Every route: declares an access policy and an OpenAPI description, appears
 * in /v1/openapi.json, and the guard refuses the wrong callers before any
 * handler runs (anonymous → 401, member → 403 on coordination routes,
 * coordinator → 403 on routes for organisation members).
 */
const ROUTES = listRoutes([...CONTROLLERS, OpenApiController]);

const PARAMS: Record<string, string> = { slug: KUNAR, pcode: 'AF1514', code: 'SHL-TENT-FAM', file: 'grid.csv' };
const concrete = (r: RouteInfo): string => r.path.replace(/:([A-Za-z0-9_]+)/g, (_m, name: string) => PARAMS[name] ?? uuid());

async function call(app: NestExpressApplication, r: RouteInfo, session?: Session) {
  const req = http(app)[r.method as 'get' | 'post' | 'put' | 'patch' | 'delete'](concrete(r));
  if (session) req.set(bearer(session));
  return r.method === 'get' || r.method === 'delete' ? req : req.send({});
}

describe('routes, access policies and the OpenAPI document', () => {
  let app: NestExpressApplication;
  let member: Session;
  let coordinator: Session;

  beforeAll(async () => {
    app = await createApp();
    [member, coordinator] = await Promise.all([signIn(app, USERS.hamid), signIn(app, USERS.omid)]);
  });

  afterAll(async () => {
    await app.close();
  });

  it('finds the routes', () => {
    expect(ROUTES.length).toBeGreaterThan(90);
  });

  it('gives every route an access policy and a description', () => {
    expect(ROUTES.filter((r) => !r.policy).map((r) => `${r.method} ${r.path}`)).toEqual([]);
    expect(ROUTES.filter((r) => !r.doc).map((r) => `${r.method} ${r.path}`)).toEqual([]);
  });

  it('lists every route in /v1/openapi.json', async () => {
    const res = await http(app).get('/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\.1/);
    const paths = res.body.paths as Record<string, Record<string, unknown>>;
    const missing = ROUTES.filter((r) => !paths[r.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}')]?.[r.method]).map((r) => `${r.method} ${r.path}`);
    expect(missing).toEqual([]);
    const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);
    const documented = Object.values(paths).reduce((n, ops) => n + Object.keys(ops).filter((k) => METHODS.has(k)).length, 0);
    expect(documented).toBe(ROUTES.length);
  });

  it('refuses anonymous callers on every route that is not public (401)', async () => {
    const wrong: string[] = [];
    for (const r of ROUTES.filter((x) => x.policy !== 'public')) {
      const res = await call(app, r);
      if (res.status !== 401 || res.body.code !== 'unauthenticated') wrong.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('refuses organisation members on coordination routes (403)', async () => {
    const wrong: string[] = [];
    for (const r of ROUTES.filter((x) => x.policy === 'coordination')) {
      const res = await call(app, r, member);
      if (res.status !== 403) wrong.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('refuses coordinators on routes that record or manage an organisation (403)', async () => {
    const wrong: string[] = [];
    for (const r of ROUTES.filter((x) => x.policy === 'workspace-write' || x.policy === 'org-member')) {
      const res = await call(app, r, coordinator);
      if (res.status !== 403) wrong.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('answers unknown routes with a problem document', async () => {
    const res = await http(app).get('/v1/no-such-route');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
  });

  it('sends security headers and caches public GETs only', async () => {
    const pub = await http(app).get('/v1/items');
    expect(pub.headers['x-content-type-options']).toBe('nosniff');
    expect(pub.headers['cache-control']).toBe('public, max-age=60');
    expect(pub.headers.etag).toBeDefined();
    const signedIn = await http(app).get('/v1/items').set(bearer(member));
    expect(signedIn.headers['cache-control']).toBe('no-store');
  });

  it('allows the web origin and refuses others in CORS', async () => {
    const ok = await http(app).options('/v1/items').set('Origin', 'http://localhost:3600').set('Access-Control-Request-Method', 'GET');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3600');
    const other = await http(app).options('/v1/items').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });
});
