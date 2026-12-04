import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import { ApiDoc, requestMeta, UuidParam } from '../common/http';
import { ZodPipe } from '../common/validation';
import { AssessmentRequest, AssessmentRequestInput, AssessmentRequestsQuery, EmptyInput, page } from '../contract/schemas';
import { AssessmentRequestsService } from './assessment-requests.service';

const REQUEST = new UuidParam('This request');

/** A coordinator asks an organisation for a rapid assessment (contract issue I-14). */
@Controller('assessment-requests')
export class AssessmentRequestsController {
  constructor(private readonly requests: AssessmentRequestsService) {}

  @Post()
  @Access('coordination')
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Ask an organisation for a rapid assessment of a district or village; its members are notified. An open request for the same area is returned (200) instead of a second one',
    body: AssessmentRequestInput,
    response: AssessmentRequest,
    status: 201,
    errors: [409],
  })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodPipe(AssessmentRequestInput)) body: z.infer<typeof AssessmentRequestInput>,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.requests.create(auth, body, requestMeta(req));
    res.status(r.created ? 201 : 200);
    return r.body;
  }

  @Get()
  @Access('workspace-read')
  @ApiDoc({
    tag: 'Workspace',
    summary: 'Assessment requests, newest first (status=open by default); organisations see their own, coordinators all',
    query: AssessmentRequestsQuery,
    response: page(AssessmentRequest),
  })
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(AssessmentRequestsQuery)) q: z.infer<typeof AssessmentRequestsQuery>) {
    return this.requests.list(auth, q);
  }

  @Get(':id')
  @Access('workspace-read')
  @ApiDoc({ tag: 'Workspace', summary: 'One assessment request (own organisation or coordinator)', response: AssessmentRequest })
  get(@CurrentAuth() auth: AuthContext, @Param('id', REQUEST) id: string) {
    return this.requests.get(auth, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Withdraw an open request (409 when already answered); the organisation is told', body: EmptyInput, response: AssessmentRequest, errors: [409] })
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', REQUEST) id: string, @Body(new ZodPipe(EmptyInput)) _body: z.infer<typeof EmptyInput>, @Req() req: AuthedRequest) {
    return this.requests.cancel(auth, id, requestMeta(req));
  }
}
