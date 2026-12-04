import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { env } from './config/env';
import { CONTROLLERS } from './app.controllers';
import { AuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { Mailer } from './auth/mailer';
import { GoogleIdTokens } from './auth/google';
import { CacheHeadersInterceptor } from './common/http';
import { ProblemFilter } from './common/problem.filter';
import { RateLimitGuard, rateLimitOptions } from './common/rate-limit';
import { DbService } from './db/db.service';
import { EmergenciesService } from './emergencies/emergencies.service';
import { GapService } from './gap/gap.service';
import { NotificationsService } from './notifications/notifications.service';
import { OpenApiController } from './openapi/openapi.controller';
import { OrganisationsService } from './organisations/organisations.service';
import { ReferenceService } from './public/reference.service';
import { PROVIDERS } from './app.providers';

const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: env().LOG_LEVEL,
        // Never log credentials: bearer tokens and cookies are removed; bodies are not logged at all.
        redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'], remove: true },
        genReqId: (req: IncomingMessage, res: ServerResponse) => {
          const incoming = req.headers['x-request-id'];
          const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
          res.setHeader('X-Request-Id', id);
          return id;
        },
        customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
        serializers: {
          // No client address and no query string in routine lines (SEC-14): the path is enough to trace a request by its id.
          req: (req: { id?: string; method?: string; url?: string }) => ({ id: req.id, method: req.method, url: req.url?.split('?')[0] }),
          res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
        },
      },
    }),
    ThrottlerModule.forRoot(rateLimitOptions()),
  ],
  controllers: [...CONTROLLERS, OpenApiController],
  providers: [
    DbService,
    GapService,
    Mailer,
    GoogleIdTokens,
    AuthService,
    NotificationsService,
    EmergenciesService,
    ReferenceService,
    OrganisationsService,
    ...PROVIDERS,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: CacheHeadersInterceptor },
    { provide: APP_FILTER, useClass: ProblemFilter },
  ],
})
export class AppModule {}
