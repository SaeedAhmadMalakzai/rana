import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { ApiError, Problem, ProblemCode } from './problem';
import { zodToFieldErrors } from './validation';

const STATUS_TO_CODE: Record<number, ProblemCode> = {
  400: 'validation',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  405: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  415: 'validation',
  422: 'validation',
  429: 'rate_limited',
};

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND', 'EPIPE']);
/** SQLSTATEs that mean the database is down or refusing connections (class 08, shutdowns, too many connections). */
const DB_DOWN_SQLSTATE = /^(08...|57P01|57P02|57P03|53300)$/;
const DB_DOWN_MESSAGE = /Connection terminated|timeout exceeded when trying to connect|Connection ended unexpectedly/;
const RETRY_WHEN_DOWN_SECONDS = 30;

/** True when the error means the database cannot be reached (not a bug in the request). */
export function isDatabaseDown(err: unknown): boolean {
  if (err instanceof AggregateError) return err.errors.some(isDatabaseDown);
  const e = err as { code?: unknown; message?: unknown } | null;
  if (!e || typeof e !== 'object') return false;
  if (typeof e.code === 'string' && (NETWORK_CODES.has(e.code) || DB_DOWN_SQLSTATE.test(e.code))) return true;
  return typeof e.message === 'string' && DB_DOWN_MESSAGE.test(e.message);
}

/** Maps every error to application/problem+json. Never leaks stack traces or SQL. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly log = new Logger('ProblemFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const instance = req.originalUrl?.split('?')[0];
    const problem = this.toProblem(exception, req);
    if (problem.code === 'unavailable') {
      this.log.error({ reqId: (req as unknown as { id?: string }).id, cause: (exception as { code?: string }).code ?? null }, 'Database unavailable');
    } else if (problem.status >= 500) {
      this.log.error({ err: exception, reqId: (req as unknown as { id?: string }).id }, 'Unhandled error');
    }
    if (res.headersSent) return;
    if (exception instanceof ApiError && exception.retryAfter !== undefined) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(exception.retryAfter))));
    } else if (problem.code === 'unavailable') {
      res.setHeader('Retry-After', String(RETRY_WHEN_DOWN_SECONDS));
    }
    res
      .status(problem.status)
      .type('application/problem+json')
      .setHeader('Cache-Control', 'no-store')
      .send(JSON.stringify({ ...problem, instance }));
  }

  private toProblem(exception: unknown, req: Request): Problem {
    if (exception instanceof ApiError) return exception.toProblem();
    if (exception instanceof ZodError) {
      return new ApiError('validation', { errors: zodToFieldErrors(exception) }).toProblem();
    }
    if (exception instanceof ThrottlerException) {
      return new ApiError('rate_limited', { detail: 'Too many requests. Wait a minute and try again.' }).toProblem();
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = STATUS_TO_CODE[status] ?? (status >= 500 ? 'internal' : 'validation');
      let detail: string | undefined;
      if (status === 404) detail = `No route for ${req.method} ${req.originalUrl?.split('?')[0]}.`;
      else if (status === 413) detail = 'The file or request body is larger than allowed.';
      else if (status < 500) {
        const body = exception.getResponse();
        const msg = typeof body === 'string' ? body : (body as { message?: unknown }).message;
        detail = Array.isArray(msg) ? msg.join('; ') : typeof msg === 'string' ? msg : undefined;
      }
      return new ApiError(code, { detail, status }).toProblem();
    }
    const pg = exception as { code?: string };
    if (pg && typeof pg.code === 'string') {
      // Postgres constraint errors that slipped past service validation.
      if (pg.code === '23505') return new ApiError('conflict', { detail: 'A record with these values already exists.' }).toProblem();
      if (pg.code === '23503') return new ApiError('conflict', { detail: 'A referenced record does not exist or is still in use.' }).toProblem();
      if (pg.code === '23514' || pg.code === '22P02' || pg.code === '22003' || pg.code === '22007' || pg.code === '22008') {
        return new ApiError('validation', { detail: 'One or more values are out of range or malformed.' }).toProblem();
      }
    }
    if (isDatabaseDown(exception)) {
      return new ApiError('unavailable', { detail: 'The database cannot be reached right now. Try again in a minute.' }).toProblem();
    }
    return new ApiError('internal').toProblem();
  }
}
