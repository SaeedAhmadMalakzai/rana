import { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import { z, ZodError, ZodType } from 'zod';
import { ApiError, FieldError } from './problem';

/** Turns zod issues into contract field errors, e.g. `lines[0].quantity`. */
export function zodToFieldErrors(err: ZodError): FieldError[] {
  return err.issues.map((issue) => {
    let field = '';
    for (const seg of issue.path) {
      if (typeof seg === 'number') field += `[${seg}]`;
      else field += field ? `.${String(seg)}` : String(seg);
    }
    if (issue.code === 'unrecognized_keys') {
      const keys = (issue as { keys?: string[] }).keys ?? [];
      return { field: field ? `${field}.${keys[0] ?? ''}` : keys[0] ?? '', message: `Unknown field${keys.length > 1 ? 's' : ''}: ${keys.join(', ')}` };
    }
    return { field: field || '(body)', message: issue.message };
  });
}

/** C0 control characters other than tab and line breaks, and DEL: never valid in any text field (SEC-22). */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const LINE_BREAK = /[\t\r\n\u0085\u2028\u2029]/;
/** Fields that are one line of text: names, titles, codes, addresses, search terms (SEC-27). */
const SINGLE_LINE = new Set([
  'name', 'orgName', 'title', 'contactName', 'jobTitle', 'acronym', 'registrationNo', 'phone', 'email', 'publicEmail', 'fundedBy', 'q',
  'device', 'website', 'source', 'label', 'nameLocal', 'placeName', 'unit', 'code', 'itemCode', 'clusters', 'networks', 'sectors',
  'provinces', 'glide', 'usgsId', 'slug', 'cursor', 'status', 'kind', 'client',
]);
const MAX_TEXT_ERRORS = 20;

/** Field errors for strings with control characters, and line breaks in one-line fields. */
export function controlCharErrors(value: unknown, path = '', key = '', out: FieldError[] = []): FieldError[] {
  if (out.length >= MAX_TEXT_ERRORS) return out;
  if (typeof value === 'string') {
    if (CONTROL.test(value)) out.push({ field: path || '(body)', message: 'Remove control characters from this text.' });
    else if (SINGLE_LINE.has(key) && LINE_BREAK.test(value)) out.push({ field: path, message: 'Use one line of text, without line breaks or tabs.' });
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => controlCharErrors(v, `${path}[${i}]`, key, out));
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) controlCharErrors(v, path ? `${path}.${k}` : k, k, out);
  }
  return out;
}

export function parseOrThrow<S extends ZodType>(schema: S, value: unknown): z.output<S> {
  const text = controlCharErrors(value);
  if (text.length) throw new ApiError('validation', { errors: text });
  const res = schema.safeParse(value);
  if (!res.success) throw new ApiError('validation', { errors: zodToFieldErrors(res.error) });
  return res.data;
}

/** `@Body(new ZodPipe(Schema))`, `@Query(new ZodPipe(Schema))`. */
export class ZodPipe<S extends ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown, _meta: ArgumentMetadata): z.output<S> {
    return parseOrThrow(this.schema, value ?? {});
  }
}
