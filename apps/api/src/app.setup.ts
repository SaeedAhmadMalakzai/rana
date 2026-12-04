import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { corsOrigins, env } from './config/env';
import { ApiError } from './common/problem';

export const JSON_BODY_LIMIT = '1mb';

/** Shared by main.ts and the e2e tests, so tests run the same HTTP stack. */
export function configureApp(app: NestExpressApplication): void {
  const e = env();
  app.set('trust proxy', e.TRUST_PROXY ? 1 : false);
  app.disable('x-powered-by');
  app.use(helmet());
  const allowed = new Set(corsOrigins());
  app.enableCors({
    origin: (origin, cb) => cb(null, !origin || allowed.has(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'If-None-Match', 'X-Request-Id'],
    exposedHeaders: ['ETag', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'Retry-After', 'X-Request-Id', 'Content-Disposition'],
    maxAge: 600,
  });
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT, strict: true });
  // Body parser errors happen before Nest's filters; answer them as problem details too.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!err || res.headersSent) return next(err);
    const type = (err as { type?: string }).type;
    const problem =
      type === 'entity.too.large'
        ? new ApiError('payload_too_large', { detail: `The request body is larger than ${JSON_BODY_LIMIT}.` })
        : type === 'entity.parse.failed'
          ? new ApiError('validation', { detail: 'The request body is not valid JSON.' })
          : type === 'encoding.unsupported' || type === 'charset.unsupported'
            ? new ApiError('validation', { detail: 'Send the body as UTF-8 JSON.' })
            : null;
    if (!problem) return next(err);
    res
      .status(problem.status)
      .type('application/problem+json')
      .setHeader('Cache-Control', 'no-store')
      .send(JSON.stringify({ ...problem.toProblem(), instance: req.originalUrl.split('?')[0] }));
  });
  app.setGlobalPrefix('v1');
}
