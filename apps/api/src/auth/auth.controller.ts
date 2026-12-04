import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, AuthRateLimit, CurrentAuth, permissionsFor, Public } from './decorators';
import { ApiDoc, NoStore, requestMeta, UuidParam } from '../common/http';
import { ZodPipe } from '../common/validation';
import {
  AcceptInvitationInput,
  ChangePasswordInput,
  CodeRequired,
  EmptyInput,
  ForgotInput,
  GoogleJoinInput,
  GoogleSignInInput,
  GoogleSignInResult,
  Invitation,
  InvitationInput,
  JoinInput,
  JoinResendInput,
  JoinStarted,
  JoinVerifyInput,
  LoginInput,
  OrgProfileInput,
  MeResponse,
  NotificationSettings,
  NotificationsReadInput,
  NotificationsResponse,
  OrgMember,
  PatchMeInput,
  PatchMemberInput,
  RefreshInput,
  ResendInput,
  ResetInput,
  Session,
  SessionsList,
  User,
  VerifyCodeInput,
} from '../contract/schemas';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({ tag: 'Auth', summary: 'Step 1: email and password; a 6-digit code is sent by email', body: LoginInput, response: CodeRequired, errors: [401, 429] })
  login(@Body(new ZodPipe(LoginInput)) body: z.infer<typeof LoginInput>, @Req() req: AuthedRequest) {
    return this.auth.login(body.email, body.password, requestMeta(req));
  }

  @Post('verify')
  @HttpCode(200)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({ tag: 'Auth', summary: 'Step 2: the code; returns the session. 5 wrong codes pause sign-in for 15 minutes (429)', body: VerifyCodeInput, response: Session, errors: [401, 429] })
  verify(@Body(new ZodPipe(VerifyCodeInput)) body: z.infer<typeof VerifyCodeInput>, @Req() req: AuthedRequest) {
    return this.auth.verify(body.challengeId, body.code, requestMeta(req), body.client, body.device);
  }

  @Post('resend')
  @HttpCode(200)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({ tag: 'Auth', summary: 'Send a new code (allowed 60 s after the last one)', body: ResendInput, response: CodeRequired, errors: [401, 429] })
  resend(@Body(new ZodPipe(ResendInput)) body: z.infer<typeof ResendInput>) {
    return this.auth.resend(body.challengeId);
  }

  @Post('refresh')
  @HttpCode(200)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({ tag: 'Auth', summary: 'Rotate the refresh token; reusing an old one ends the session', body: RefreshInput, response: Session, errors: [401] })
  refresh(@Body(new ZodPipe(RefreshInput)) body: z.infer<typeof RefreshInput>, @Req() req: AuthedRequest) {
    return this.auth.refresh(body.refreshToken, requestMeta(req));
  }

  @Post('logout')
  @HttpCode(204)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({ tag: 'Auth', summary: 'End the session of this refresh token', body: RefreshInput, status: 204 })
  async logout(@Body(new ZodPipe(RefreshInput)) body: z.infer<typeof RefreshInput>) {
    await this.auth.logout(body.refreshToken);
  }

  @Post('join')
  @HttpCode(202)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({
    tag: 'Auth',
    summary: 'Apply to join, step 1: mails a 6-digit code. Nothing is created yet; the answer is the same whether or not the email has an account',
    body: JoinInput,
    response: JoinStarted,
    status: 202,
    errors: [400, 409, 429],
  })
  join(@Body(new ZodPipe(JoinInput)) body: z.infer<typeof JoinInput>, @Req() req: AuthedRequest) {
    return this.auth.join(body, requestMeta(req));
  }

  @Post('join/verify')
  @HttpCode(201)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({
    tag: 'Auth',
    summary: 'Apply to join, step 2: the code. Creates the account as an applicant (no organisation rights) and a claim for coordinators; returns a session',
    body: JoinVerifyInput,
    response: Session,
    status: 201,
    errors: [401, 409],
  })
  verifyJoin(@Body(new ZodPipe(JoinVerifyInput)) body: z.infer<typeof JoinVerifyInput>, @Req() req: AuthedRequest) {
    return this.auth.verifyJoin(body.joinId, body.code, requestMeta(req), body.device);
  }

  @Post('join/resend')
  @HttpCode(202)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({
    tag: 'Auth',
    summary:
      'Apply to join: send a new code, 60 s after the last one and at most 5 times. The old code stops working; the new one works for 10 minutes. Same answer whether or not the email has an account',
    body: JoinResendInput,
    response: JoinStarted,
    status: 202,
    errors: [401, 429],
  })
  resendJoin(@Body(new ZodPipe(JoinResendInput)) body: z.infer<typeof JoinResendInput>, @Req() req: AuthedRequest) {
    return this.auth.resendJoin(body.joinId, requestMeta(req));
  }

  @Post('google')
  @HttpCode(200)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({
    tag: 'Auth',
    summary:
      'Sign in with Google: the ID token from Google\'s token endpoint and the nonce of the request. Signs in the active account with that email (linking the Google account on first use), or returns a one-time join token when there is none. 404 when Google sign-in is not set up',
    body: GoogleSignInInput,
    response: GoogleSignInResult,
    errors: [401, 403, 404, 409, 429, 503],
  })
  googleSignIn(@Body(new ZodPipe(GoogleSignInInput)) body: z.infer<typeof GoogleSignInInput>, @Req() req: AuthedRequest) {
    return this.auth.googleSignIn(body, requestMeta(req));
  }

  @Post('join/google')
  @HttpCode(201)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({
    tag: 'Auth',
    summary:
      'Apply to join with the mailbox Google proved: the join form without email and password, plus the join token. Creates the applicant (no password) and a claim; returns a session. No emailed code',
    body: GoogleJoinInput,
    response: Session,
    status: 201,
    errors: [400, 401, 404, 409],
  })
  joinWithGoogle(@Body(new ZodPipe(GoogleJoinInput)) body: z.infer<typeof GoogleJoinInput>, @Req() req: AuthedRequest) {
    return this.auth.joinWithGoogle(body, requestMeta(req));
  }

  @Post('forgot')
  @HttpCode(202)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({ tag: 'Auth', summary: 'Send a password reset link (always 202)', body: ForgotInput, status: 202 })
  async forgot(@Body(new ZodPipe(ForgotInput)) body: z.infer<typeof ForgotInput>, @Req() req: AuthedRequest) {
    await this.auth.forgot(body.email, requestMeta(req));
    return { status: 'accepted' };
  }

  @Post('reset')
  @HttpCode(204)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({ tag: 'Auth', summary: 'Choose a new password with the emailed token; ends every session', body: ResetInput, status: 204 })
  async reset(@Body(new ZodPipe(ResetInput)) body: z.infer<typeof ResetInput>, @Req() req: AuthedRequest) {
    await this.auth.reset(body.token, body.password, requestMeta(req));
  }

  @Post('accept-invitation')
  @HttpCode(201)
  @Public()
  @NoStore()
  @AuthRateLimit()
  @ApiDoc({ tag: 'Auth', summary: 'Accept an invitation to an organisation and set a password', body: AcceptInvitationInput, response: z.object({ status: z.literal('accepted'), email: z.string() }), status: 201 })
  acceptInvitation(@Body(new ZodPipe(AcceptInvitationInput)) body: z.infer<typeof AcceptInvitationInput>, @Req() req: AuthedRequest) {
    return this.auth.acceptInvitation(body.token, body.password, body.name, requestMeta(req));
  }
}

@Controller('me')
export class MeController {
  constructor(
    private readonly auth: AuthService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'The signed-in user, organisation and permissions', response: MeResponse })
  async me(@CurrentAuth() auth: AuthContext) {
    const { user, org, claim, signIn } = await this.auth.me(auth);
    return { user, org, permissions: permissionsFor(auth), claim, signIn };
  }

  @Patch()
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'Change name, phone or job title', body: PatchMeInput, response: User })
  patch(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(PatchMeInput)) body: z.infer<typeof PatchMeInput>) {
    return this.auth.patchMe(auth, body);
  }

  @Post('password')
  @HttpCode(204)
  @Access('authenticated')
  @AuthRateLimit()
  @ApiDoc({ tag: 'Me', summary: 'Change password (other sessions end)', body: ChangePasswordInput, status: 204 })
  async password(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(ChangePasswordInput)) body: z.infer<typeof ChangePasswordInput>, @Req() req: AuthedRequest) {
    await this.auth.changePassword(auth, body.currentPassword, body.newPassword, requestMeta(req));
  }

  @Get('sessions')
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'Signed-in devices', response: SessionsList })
  sessions(@CurrentAuth() auth: AuthContext) {
    return this.auth.sessions(auth);
  }

  @Post('sessions/revoke-others')
  @HttpCode(204)
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'Sign out everywhere else', status: 204 })
  async revokeOthers(@CurrentAuth() auth: AuthContext, @Req() req: AuthedRequest) {
    await this.auth.revokeOtherSessions(auth, requestMeta(req));
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'Sign out one device', status: 204 })
  async revoke(@CurrentAuth() auth: AuthContext, @Param('id', new UuidParam('This session')) id: string, @Req() req: AuthedRequest) {
    await this.auth.revokeSession(auth, id, requestMeta(req));
  }

  @Get('notification-settings')
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'Notification settings', response: NotificationSettings })
  settings(@CurrentAuth() auth: AuthContext) {
    return this.notifications.settings(auth.userId);
  }

  @Put('notification-settings')
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'Save notification settings', body: NotificationSettings, response: NotificationSettings })
  saveSettings(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(NotificationSettings)) body: z.infer<typeof NotificationSettings>) {
    return this.notifications.saveSettings(auth.userId, body);
  }
}

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'Latest notifications (100)', response: NotificationsResponse })
  list(@CurrentAuth() auth: AuthContext) {
    return this.notifications.list(auth.userId);
  }

  @Post('read')
  @HttpCode(204)
  @Access('authenticated')
  @ApiDoc({ tag: 'Me', summary: 'Mark notifications read: { ids } or { all: true }', body: NotificationsReadInput, status: 204 })
  async read(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(NotificationsReadInput)) body: z.infer<typeof NotificationsReadInput>) {
    await this.notifications.markRead(auth.userId, body);
  }
}

@Controller('org')
export class OrgTeamController {
  constructor(private readonly auth: AuthService) {}

  @Get('members')
  @Access('org-member')
  @ApiDoc({ tag: 'Organisation team', summary: 'People in my organisation, with open invitations', response: z.object({ items: z.array(OrgMember) }) })
  members(@CurrentAuth() auth: AuthContext) {
    return this.auth.members(auth);
  }

  @Patch('members/:id')
  @Access('org-member')
  @ApiDoc({ tag: 'Organisation team', summary: 'Change a member role or status (org_admin; 409 for the last administrator)', body: PatchMemberInput, response: OrgMember, errors: [403, 409] })
  patchMember(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new UuidParam('This member')) id: string,
    @Body(new ZodPipe(PatchMemberInput)) body: z.infer<typeof PatchMemberInput>,
    @Req() req: AuthedRequest,
  ) {
    return this.auth.patchMember(auth, id, body, requestMeta(req));
  }

  @Post('invitations')
  @HttpCode(201)
  @Access('org-member')
  @ApiDoc({
    tag: 'Organisation team',
    summary: 'Invite a person (org_admin of a verified organisation, 20 a day). Always 201: an existing account holder gets a notice instead of a link',
    body: InvitationInput,
    response: Invitation,
    status: 201,
    errors: [403, 409, 429],
  })
  invite(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(InvitationInput)) body: z.infer<typeof InvitationInput>, @Req() req: AuthedRequest) {
    return this.auth.invite(auth, body, requestMeta(req));
  }

  @Post('invitations/:id/resend')
  @HttpCode(200)
  @Access('org-member')
  @ApiDoc({
    tag: 'Organisation team',
    summary: 'Send an open invitation again (org_admin): a new link and a new 7-day expiry; the old link stops working; at most 5 times (then 409)',
    body: EmptyInput,
    response: Invitation,
    errors: [403, 409],
  })
  resendInvitation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new UuidParam('This invitation')) id: string,
    @Body(new ZodPipe(EmptyInput)) _body: z.infer<typeof EmptyInput>,
    @Req() req: AuthedRequest,
  ) {
    return this.auth.resendInvitation(auth, id, requestMeta(req));
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  @Access('org-member')
  @ApiDoc({ tag: 'Organisation team', summary: 'Cancel an invitation (org_admin)', status: 204 })
  async revokeInvitation(@CurrentAuth() auth: AuthContext, @Param('id', new UuidParam('This invitation')) id: string, @Req() req: AuthedRequest) {
    await this.auth.revokeInvitation(auth, id, requestMeta(req));
  }

  @Patch('profile')
  @Access('org-member')
  @ApiDoc({
    tag: 'Organisation team',
    summary: 'Set the public contact address of the organisation (org_admin); null removes it',
    body: OrgProfileInput,
    response: OrgProfileInput,
    errors: [403],
  })
  profile(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(OrgProfileInput)) body: z.infer<typeof OrgProfileInput>, @Req() req: AuthedRequest) {
    return this.auth.setPublicEmail(auth, body.publicEmail, requestMeta(req));
  }
}
