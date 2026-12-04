import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { env } from './config/env';

async function bootstrap(): Promise<void> {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, bodyParser: false });
  app.useLogger(app.get(Logger));
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(e.PORT, e.HOST);
  app.get(Logger).log(`ReliefLedger API listening on http://${e.HOST}:${e.PORT}/v1`);
}

bootstrap().catch((err: unknown) => {
  // Start-up failures (bad configuration, database down) end the process with a clear message.
  process.stderr.write(`ReliefLedger API failed to start: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
