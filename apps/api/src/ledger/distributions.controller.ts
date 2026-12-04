import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import { ApiDoc, requestMeta, UuidParam } from '../common/http';
import { idempotencyKey } from '../common/idempotency';
import { ZodPipe } from '../common/validation';
import {
  AddEvidenceInput,
  AskInput,
  CorrectionDecisionInput,
  DistributionInput,
  DistributionPrivate,
  DistributionsQuery,
  EmptyInput,
  page,
  PatchDistributionInput,
  ProposeCorrectionInput,
  QueueCounts,
  QueueEntry,
  QueueQuery,
  ReasonInput,
  ReplyInput,
  VerifyDistributionInput,
  WithdrawInput,
} from '../contract/schemas';
import { DistributionsService } from './distributions.service';

const RECORD = new UuidParam('This record');

@Controller('distributions')
export class DistributionsController {
  constructor(private readonly distributions: DistributionsService) {}

  @Get()
  @Access('workspace-read')
  @ApiDoc({ tag: 'Workspace', summary: "Your organisation's entries, newest first (coordinators see all)", query: DistributionsQuery, response: page(DistributionPrivate) })
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(DistributionsQuery)) q: z.infer<typeof DistributionsQuery>) {
    return this.distributions.list(auth, q);
  }

  @Get(':id')
  @Access('workspace-read')
  @ApiDoc({ tag: 'Workspace', summary: 'One entry with its history (own organisation or coordinator)', response: DistributionPrivate })
  get(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string) {
    return this.distributions.get(auth, id);
  }

  @Post()
  @Access('workspace-write')
  @ApiDoc({
    tag: 'Workspace',
    summary: 'Record a delivery. Idempotent on clientId: the same request again returns 200 with the same record',
    body: DistributionInput,
    response: DistributionPrivate,
    status: 201,
    errors: [409],
  })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodPipe(DistributionInput)) body: z.infer<typeof DistributionInput>,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.distributions.create(auth, body, requestMeta(req));
    res.status(r.created ? 201 : 200);
    return r.body;
  }

  @Patch(':id')
  @Access('workspace-write')
  @ApiDoc({
    tag: 'Workspace',
    summary:
      'Edit an entry while it is pending approval, submitted or flagged; send version to avoid overwriting a newer change. A retry with the same clientId (or Idempotency-Key header) returns the entry instead of editing twice',
    body: PatchDistributionInput,
    response: DistributionPrivate,
    errors: [409],
  })
  patch(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(PatchDistributionInput)) body: z.infer<typeof PatchDistributionInput>, @Req() req: AuthedRequest) {
    const { clientId, ...change } = body;
    return this.distributions.patch(auth, id, body, requestMeta(req), idempotencyKey(req, clientId, `distribution.patch:${id}`, change));
  }

  @Post(':id/evidence')
  @HttpCode(200)
  @Access('workspace-write')
  @ApiDoc({
    tag: 'Workspace',
    summary:
      'Add photos or a signed list to your own entry, also after it is verified or the emergency closed. Files already on the entry are skipped; the level only goes up; coordination is notified',
    body: AddEvidenceInput,
    response: DistributionPrivate,
    errors: [404, 409],
  })
  addEvidence(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(AddEvidenceInput)) body: z.infer<typeof AddEvidenceInput>, @Req() req: AuthedRequest) {
    return this.distributions.addEvidence(auth, id, body, requestMeta(req));
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @Access('workspace-write')
  @ApiDoc({ tag: 'Workspace', summary: 'Withdraw an entry; the public row stays, struck through, with this public reason', body: WithdrawInput, response: DistributionPrivate, errors: [409] })
  withdraw(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(WithdrawInput)) body: z.infer<typeof WithdrawInput>, @Req() req: AuthedRequest) {
    return this.distributions.withdraw(auth, id, body.reason, requestMeta(req));
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Access('workspace-write')
  @ApiDoc({ tag: 'Workspace', summary: 'Organisation administrator approves an entry waiting for approval (it becomes submitted and public)', body: EmptyInput, response: DistributionPrivate, errors: [409] })
  approve(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(EmptyInput)) _body: z.infer<typeof EmptyInput>, @Req() req: AuthedRequest) {
    return this.distributions.approve(auth, id, requestMeta(req));
  }

  @Post(':id/accept-correction')
  @HttpCode(200)
  @Access('workspace-write')
  @ApiDoc({ tag: 'Workspace', summary: "Accept coordination's proposed correction (applies it, version + 1)", body: CorrectionDecisionInput, response: DistributionPrivate, errors: [409] })
  acceptCorrection(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(CorrectionDecisionInput)) body: z.infer<typeof CorrectionDecisionInput>, @Req() req: AuthedRequest) {
    const key = idempotencyKey(req, body.clientId, `distribution.accept-correction:${id}`, { reply: body.reply ?? null });
    return this.distributions.decideCorrection(auth, id, true, body.reply, requestMeta(req), key);
  }

  @Post(':id/decline-correction')
  @HttpCode(200)
  @Access('workspace-write')
  @ApiDoc({ tag: 'Workspace', summary: "Decline coordination's proposed correction, optionally with a reply", body: CorrectionDecisionInput, response: DistributionPrivate, errors: [409] })
  declineCorrection(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(CorrectionDecisionInput)) body: z.infer<typeof CorrectionDecisionInput>, @Req() req: AuthedRequest) {
    const key = idempotencyKey(req, body.clientId, `distribution.decline-correction:${id}`, { reply: body.reply ?? null });
    return this.distributions.decideCorrection(auth, id, false, body.reply, requestMeta(req), key);
  }

  @Post(':id/reply')
  @HttpCode(200)
  @Access('workspace-read')
  @ApiDoc({ tag: 'Workspace', summary: 'Reply in the thread of an entry (own organisation or coordinator)', body: ReplyInput, response: DistributionPrivate })
  reply(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(ReplyInput)) body: z.infer<typeof ReplyInput>, @Req() req: AuthedRequest) {
    return this.distributions.reply(auth, id, body.message, idempotencyKey(req, body.clientId, `distribution.reply:${id}`, { message: body.message }));
  }

  @Get(':id/receipt.pdf')
  @Access('workspace-read')
  @ApiDoc({ tag: 'Workspace', summary: 'PDF receipt of an entry (no beneficiary data)', produces: 'application/pdf' })
  async receipt(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Res() res: Response) {
    const r = await this.distributions.receipt(auth, id);
    res
      .status(200)
      .type('application/pdf')
      .setHeader('Cache-Control', 'private, no-store')
      .setHeader('Content-Disposition', `attachment; filename="${r.reference}.pdf"`)
      .send(r.pdf);
  }

  // Coordination ------------------------------------------------------------

  @Post(':id/propose-correction')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Propose a correction to a quantity or the families reached; the organisation is notified', body: ProposeCorrectionInput, response: DistributionPrivate, errors: [409] })
  proposeCorrection(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(ProposeCorrectionInput)) body: z.infer<typeof ProposeCorrectionInput>, @Req() req: AuthedRequest) {
    return this.distributions.proposeCorrection(auth, id, body, requestMeta(req));
  }

  @Post(':id/verify')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Verify an entry; level may lower the computed level or set 4 (third-party confirmed); raising to 2-3 without evidence is 409',
    body: VerifyDistributionInput,
    response: DistributionPrivate,
    errors: [409],
  })
  verify(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(VerifyDistributionInput)) body: z.infer<typeof VerifyDistributionInput>, @Req() req: AuthedRequest) {
    return this.distributions.verify(auth, id, body, requestMeta(req));
  }

  @Post(':id/flag')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Flag an entry for checking (it still counts)', body: ReasonInput, response: DistributionPrivate, errors: [409] })
  flag(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(ReasonInput)) body: z.infer<typeof ReasonInput>, @Req() req: AuthedRequest) {
    return this.distributions.flag(auth, id, body.reason, requestMeta(req));
  }

  @Post(':id/ask')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Ask the organisation a question: the entry becomes flagged with the question as flagReason', body: AskInput, response: DistributionPrivate, errors: [409] })
  ask(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(AskInput)) body: z.infer<typeof AskInput>, @Req() req: AuthedRequest) {
    return this.distributions.flag(auth, id, body.question, requestMeta(req), 'asked');
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Reject an entry (it stops counting)', body: ReasonInput, response: DistributionPrivate, errors: [409] })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', RECORD) id: string, @Body(new ZodPipe(ReasonInput)) body: z.infer<typeof ReasonInput>, @Req() req: AuthedRequest) {
    return this.distributions.reject(auth, id, body.reason, requestMeta(req));
  }
}

@Controller('verification')
export class VerificationController {
  constructor(private readonly distributions: DistributionsService) {}

  @Get('queue')
  @Access('coordination')
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Entries waiting for verification, oldest first, with automatic checks and counts',
    query: QueueQuery,
    response: z.object({ items: z.array(QueueEntry), nextCursor: z.string().nullable(), counts: QueueCounts }),
  })
  queue(@Query(new ZodPipe(QueueQuery)) q: z.infer<typeof QueueQuery>) {
    return this.distributions.queue(q);
  }
}
