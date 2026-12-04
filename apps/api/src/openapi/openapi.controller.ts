import { Controller, Get } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { Public } from '../auth/decorators';
import { ApiDoc } from '../common/http';
import { API_ROOT } from '../config/env';
import { CONTROLLERS } from '../app.controllers';
import { buildOpenApi } from './openapi';

const version = (): string => {
  try {
    return (JSON.parse(readFileSync(path.join(API_ROOT, 'package.json'), 'utf8')) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
};

@Controller()
export class OpenApiController {
  private cached: Record<string, unknown> | null = null;

  @Get('openapi.json')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'This OpenAPI 3.1 document (generated from the running code)', response: z.record(z.string(), z.unknown()) })
  document() {
    this.cached ??= buildOpenApi([...CONTROLLERS, OpenApiController], version());
    return this.cached;
  }
}
