import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import { ApiDoc, requestMeta, UuidParam } from '../common/http';
import { ZodPipe } from '../common/validation';
import { AcceptAssessmentInput, AcceptAssessmentResponse, Assessment, AssessmentInput, AssessmentsQuery, page, PatchAssessmentInput, SendBackInput } from '../contract/schemas';
import { AssessmentsService } from './assessments.service';

const ASSESSMENT = new UuidParam('This assessment');

@Controller('assessments')
export class AssessmentsController {
  constructor(private readonly assessments: AssessmentsService) {}

  @Post()
  @Access('workspace-write')
  @ApiDoc({
    tag: 'Workspace',
    summary: 'Send a field assessment (district or village, optional village list); idempotent on clientId',
    body: AssessmentInput,
    response: Assessment,
    status: 201,
    errors: [409],
  })
  async create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(AssessmentInput)) body: z.infer<typeof AssessmentInput>, @Res({ passthrough: true }) res: Response) {
    const r = await this.assessments.create(auth, body);
    res.status(r.created ? 201 : 200);
    return r.body;
  }

  @Get()
  @Access('workspace-read')
  @ApiDoc({ tag: 'Coordination', summary: 'Assessments with a need preview (coordinators see all; organisations see their own)', query: AssessmentsQuery, response: page(Assessment) })
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(AssessmentsQuery)) q: z.infer<typeof AssessmentsQuery>) {
    return this.assessments.list(auth, q);
  }

  @Get(':id')
  @Access('workspace-read')
  @ApiDoc({ tag: 'Coordination', summary: 'One assessment (own organisation or coordinator)', response: Assessment })
  get(@CurrentAuth() auth: AuthContext, @Param('id', ASSESSMENT) id: string) {
    return this.assessments.get(auth, id);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Accept: the district (or village) figures are replaced and the need is recomputed; an optional note goes to the organisation',
    body: AcceptAssessmentInput,
    response: AcceptAssessmentResponse,
    errors: [409],
  })
  accept(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ASSESSMENT) id: string,
    @Body(new ZodPipe(AcceptAssessmentInput)) body: z.infer<typeof AcceptAssessmentInput>,
    @Req() req: AuthedRequest,
  ) {
    return this.assessments.accept(auth, id, body.note || null, requestMeta(req));
  }

  @Patch(':id')
  @Access('coordination')
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Correct figures before accepting; each change is kept in edits (old and new value) and the organisation is told',
    body: PatchAssessmentInput,
    response: Assessment,
    errors: [409],
  })
  patch(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ASSESSMENT) id: string,
    @Body(new ZodPipe(PatchAssessmentInput)) body: z.infer<typeof PatchAssessmentInput>,
    @Req() req: AuthedRequest,
  ) {
    return this.assessments.patch(auth, id, body, requestMeta(req));
  }

  @Post(':id/send-back')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Send the assessment back to the organisation with questions', body: SendBackInput, response: Assessment, errors: [409] })
  sendBack(@CurrentAuth() auth: AuthContext, @Param('id', ASSESSMENT) id: string, @Body(new ZodPipe(SendBackInput)) body: z.infer<typeof SendBackInput>, @Req() req: AuthedRequest) {
    return this.assessments.sendBack(auth, id, body.questions, requestMeta(req));
  }
}
