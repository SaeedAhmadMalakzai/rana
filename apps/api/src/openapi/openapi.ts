import { RequestMethod, Type } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { z, ZodType } from 'zod';
import { ACCESS_KEY, AccessPolicy } from '../auth/decorators';
import { API_DOC_KEY, ApiDocOptions } from '../common/http';
import { Problem } from '../contract/schemas';

export interface RouteInfo {
  method: string;
  path: string;
  handler: string;
  controller: string;
  doc: ApiDocOptions | undefined;
  policy: AccessPolicy | undefined;
  status: number;
}

const METHOD_NAMES: Partial<Record<RequestMethod, string>> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PUT]: 'put',
  [RequestMethod.PATCH]: 'patch',
  [RequestMethod.DELETE]: 'delete',
};

const joinPath = (...parts: string[]): string =>
  `/${parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')}`;

/** Every route the controllers declare, read from Nest's own metadata (the same metadata the router uses). */
export function listRoutes(controllers: Type<unknown>[], prefix = 'v1'): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const ctrl of controllers) {
    const base = (Reflect.getMetadata(PATH_METADATA, ctrl) as string | undefined) ?? '';
    const proto = ctrl.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const handler = proto[name];
      if (typeof handler !== 'function') continue;
      const methodNum = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
      if (methodNum === undefined || sub === undefined) continue;
      const method = METHOD_NAMES[methodNum] ?? 'get';
      const explicit = Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined;
      out.push({
        method,
        path: joinPath(prefix, base, sub),
        handler: name,
        controller: ctrl.name,
        doc: Reflect.getMetadata(API_DOC_KEY, handler) as ApiDocOptions | undefined,
        policy: (Reflect.getMetadata(ACCESS_KEY, handler) ?? Reflect.getMetadata(ACCESS_KEY, ctrl)) as AccessPolicy | undefined,
        status: explicit ?? (method === 'post' ? 201 : 200),
      });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

const toOpenApiPath = (p: string): string => p.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

type JsonSchema = Record<string, unknown>;

/** Converts a set of zod schemas to JSON Schema components; shared `.meta({ id })` schemas become $refs. */
function convert(entries: Map<string, ZodType>, io: 'input' | 'output'): Record<string, JsonSchema> {
  const reg = z.registry<{ id: string }>();
  const ids = new Map<ZodType, string>();
  // Shared components first (anything that carries an id in the global registry).
  const globalIds = (z.globalRegistry as unknown as { _idmap: Map<string, ZodType> })._idmap;
  for (const [id, schema] of globalIds) {
    reg.add(schema, { id });
    ids.set(schema, id);
  }
  for (const [id, schema] of entries) {
    if (ids.has(schema)) continue;
    reg.add(schema, { id });
    ids.set(schema, id);
  }
  const res = z.toJSONSchema(reg, { io, unrepresentable: 'any', uri: (id) => `#/components/schemas/${id}` });
  const out: Record<string, JsonSchema> = {};
  for (const [id, s] of Object.entries(res.schemas)) {
    const { $schema: _s, $id: _i, ...rest } = s as JsonSchema;
    out[id] = rest;
  }
  return out;
}

const ref = (id: string) => ({ $ref: `#/components/schemas/${id}` });

function idFor(schema: ZodType | undefined, fallback: string): string | undefined {
  if (!schema) return undefined;
  const meta = z.globalRegistry.get(schema) as { id?: string } | undefined;
  return meta?.id ?? fallback;
}

const opId = (r: RouteInfo): string => `${r.controller.replace(/Controller$/, '')}_${r.handler}`;

export function buildOpenApi(controllers: Type<unknown>[], version: string): Record<string, unknown> {
  const routes = listRoutes(controllers);
  const inputs = new Map<string, ZodType>();
  const outputs = new Map<string, ZodType>([['Problem', Problem]]);
  for (const r of routes) {
    if (!r.doc) continue;
    const base = opId(r);
    if (r.doc.body) inputs.set(idFor(r.doc.body, `${base}_body`)!, r.doc.body);
    if (r.doc.query) inputs.set(idFor(r.doc.query, `${base}_query`)!, r.doc.query);
    if (r.doc.multipart) inputs.set(idFor(r.doc.multipart, `${base}_form`)!, r.doc.multipart);
    if (r.doc.response) outputs.set(idFor(r.doc.response, `${base}_response`)!, r.doc.response);
  }
  const inSchemas = convert(inputs, 'input');
  const outSchemas = convert(outputs, 'output');
  // Output wins for shared ids; input-only schemas keep their request form.
  const components: Record<string, JsonSchema> = { ...inSchemas, ...outSchemas };

  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const p = toOpenApiPath(r.path);
    const pathParams = [...r.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const op: Record<string, unknown> = {
      operationId: opId(r),
      summary: r.doc?.summary ?? `${r.method.toUpperCase()} ${r.path}`,
      tags: [r.doc?.tag ?? 'Other'],
    };
    const params: unknown[] = [...pathParams];
    if (r.doc?.query) {
      const q = inSchemas[idFor(r.doc.query, `${opId(r)}_query`)!] as { properties?: Record<string, JsonSchema>; required?: string[] } | undefined;
      for (const [name, schema] of Object.entries(q?.properties ?? {})) {
        params.push({ name, in: 'query', required: (q?.required ?? []).includes(name) && !('default' in schema), schema });
      }
    }
    if (params.length) op.parameters = params;
    if (r.doc?.body) {
      op.requestBody = { required: true, content: { 'application/json': { schema: ref(idFor(r.doc.body, `${opId(r)}_body`)!) } } };
    } else if (r.doc?.multipart) {
      const form = inSchemas[idFor(r.doc.multipart, `${opId(r)}_form`)!] as { properties?: Record<string, unknown>; required?: string[] } | undefined;
      op.requestBody = {
        required: true,
        content: {
          'multipart/form-data': {
            schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, ...(form?.properties ?? {}) }, required: ['file', ...(form?.required ?? [])] },
          },
        },
      };
    }
    const status = String(r.doc?.status ?? r.status);
    const ok: Record<string, unknown> = { description: status === '204' ? 'No content' : 'OK' };
    if (status !== '204') {
      if (r.doc?.produces && r.doc.produces !== 'application/json') {
        ok.content = { [r.doc.produces]: r.doc.response ? { schema: ref(idFor(r.doc.response, `${opId(r)}_response`)!) } : { schema: { type: 'string' } } };
      } else if (r.doc?.response) {
        ok.content = { 'application/json': { schema: ref(idFor(r.doc.response, `${opId(r)}_response`)!) } };
      }
    }
    const problem = (description: string) => ({ description, content: { 'application/problem+json': { schema: ref('Problem') } } });
    const responses: Record<string, unknown> = { [status]: ok };
    if (r.doc?.body || r.doc?.query || r.doc?.multipart) responses['400'] = problem('Validation error');
    if (r.policy !== 'public') {
      responses['401'] = problem('Sign in required');
      responses['403'] = problem('Not allowed');
    }
    if (pathParams.length) responses['404'] = problem('Not found');
    for (const s of r.doc?.errors ?? []) responses[String(s)] ??= problem('See the problem code');
    responses['429'] = problem('Too many requests');
    op.responses = responses;
    if (r.policy && r.policy !== 'public') op.security = [{ bearerAuth: [] }];
    paths[p] = { ...(paths[p] ?? {}), [r.method]: op };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'ReliefLedger Afghanistan API',
      version,
      description:
        'Public ledger of disaster aid in Afghanistan. Implements docs/API_CONTRACT.md with docs/API_CONTRACT_v1.1.md. Errors are RFC 9457 problem details. Generated from the running code.',
    },
    servers: [{ url: '/' }],
    paths,
    components: {
      schemas: components,
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    },
  };
}
