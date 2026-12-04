import { Controller, Get, Headers, Query } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/decorators';
import { ApiDoc, NoStore, safeEqualText } from '../common/http';
import { ApiError, notFound } from '../common/problem';
import { ZodPipe } from '../common/validation';
import { env } from '../config/env';
import { RefreshQuery, RefreshRun, SchedulerRun, SourcesResponse } from '../contract/schemas';
import { JobsService } from '../jobs/jobs.service';
import { RefreshService, RUN_BUDGET_MS } from './refresh.service';

@Controller()
export class RefreshController {
  constructor(
    private readonly refresh: RefreshService,
    private readonly jobs: JobsService,
  ) {}

  @Get('sources')
  @Public()
  @ApiDoc({ tag: 'Open data', summary: 'Every data source: publisher, how often it is checked, when it was last checked and the date of the newest record', response: SourcesResponse })
  sources() {
    return this.refresh.sources();
  }

  /**
   * For a scheduler (Vercel Cron sends `Authorization: Bearer $CRON_SECRET`). Runs the sources that are due.
   * Without CRON_SECRET configured the route does not exist.
   */
  @Get('internal/refresh')
  @Public()
  @NoStore()
  @ApiDoc({ tag: 'Operations', summary: 'Run the automatic source refresh (scheduler only; needs the cron secret)', query: RefreshQuery, response: RefreshRun })
  run(@Headers('authorization') authorization: string | undefined, @Query(new ZodPipe(RefreshQuery)) q: z.infer<typeof RefreshQuery>) {
    assertScheduler(authorization);
    return this.refresh.runDue({ force: q.force, only: q.source });
  }

  /**
   * One scheduler call for a host with no long-running process (serverless): the background jobs
   * (pledge expiry, reminders, digests, clean-up) and then the sources that are due. Both are safe
   * to call again at any time. The jobs go first because they are quick and the sources may use
   * most of the time a request is allowed.
   */
  @Get('internal/tick')
  @Public()
  @NoStore()
  @ApiDoc({ tag: 'Operations', summary: 'Run the background jobs and the automatic source refresh (scheduler only; needs the cron secret)', response: SchedulerRun })
  async tick(@Headers('authorization') authorization: string | undefined) {
    assertScheduler(authorization);
    // The time the jobs take counts toward the same limit as the sources.
    const deadline = Date.now() + RUN_BUDGET_MS;
    const jobs = await this.jobs.tick();
    const refresh = await this.refresh.runDue({ deadline });
    return { jobs, refresh };
  }
}

/** Only the scheduler, which sends the cron secret, may call these routes. Without CRON_SECRET they do not exist. */
function assertScheduler(authorization: string | undefined): void {
  const secret = env().CRON_SECRET;
  if (!secret) throw notFound('This page');
  const given = /^Bearer (.+)$/.exec(authorization ?? '')?.[1];
  if (!given || !safeEqualText(given, secret)) throw new ApiError('unauthenticated', { detail: 'This route is for the scheduler.' });
}
