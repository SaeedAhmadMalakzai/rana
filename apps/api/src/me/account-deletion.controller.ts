import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, CurrentAuth, RecentSignIn } from '../auth/decorators';
import { ApiDoc, requestMeta, UuidParam } from '../common/http';
import { ZodPipe } from '../common/validation';
import { DeletionRequest, DeletionRequestAdminRow, DeletionRequestInput, EmptyInput } from '../contract/schemas';
import { AccountDeletionService } from './account-deletion.service';

const REQUEST = new UuidParam('This deletion request');

/** A signed-in person asks for their account to be deleted (app stores require it). */
@Controller('me')
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Post('deletion-request')
  @HttpCode(202)
  @Access('authenticated')
  @ApiDoc({
    tag: 'Account',
    summary:
      'Ask for your account to be deleted. An administrator completes it: your name becomes "Former member", your sign-in address is removed and every session ends; ledger records stay with your organisation. Asking again returns the pending request',
    body: DeletionRequestInput,
    response: DeletionRequest,
    status: 202,
  })
  request(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(DeletionRequestInput)) body: z.infer<typeof DeletionRequestInput>, @Req() req: AuthedRequest) {
    return this.deletion.request(auth, body.reason, requestMeta(req));
  }

  @Get('deletion-request')
  @Access('authenticated')
  @ApiDoc({
    tag: 'Account',
    summary: 'Your latest deletion request and its status (pending, completed or cancelled). 404 when you have not asked',
    response: DeletionRequest,
    errors: [404],
  })
  latest(@CurrentAuth() auth: AuthContext) {
    return this.deletion.latest(auth);
  }
}

/** Platform administrators complete deletion requests. */
@Controller('admin/deletion-requests')
export class DeletionRequestsAdminController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Get()
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Pending account deletion requests (administrators only)', response: z.object({ items: z.array(DeletionRequestAdminRow) }), errors: [403] })
  list(@CurrentAuth() auth: AuthContext) {
    return this.deletion.listPending(auth);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({
    tag: 'Coordination',
    summary:
      'Complete a deletion (administrators only): anonymise the account, end its sessions, keep its ledger records with the organisation. 409 when it is the last administrator of its organisation',
    body: EmptyInput,
    response: DeletionRequest,
    errors: [403, 404, 409],
  })
  complete(@CurrentAuth() auth: AuthContext, @Param('id', REQUEST) id: string, @Body(new ZodPipe(EmptyInput)) _body: z.infer<typeof EmptyInput>, @Req() req: AuthedRequest) {
    return this.deletion.complete(auth, id, requestMeta(req));
  }
}
