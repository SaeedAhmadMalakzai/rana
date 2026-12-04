import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, CurrentAuth, OptionalAuth, Public, RecentSignIn } from '../auth/decorators';
import { ApiDoc, ITEM_CODE_RE, PatternParam, PCODE_RE, requestMeta, SLUG_RE, UuidParam } from '../common/http';
import { ZodPipe } from '../common/validation';
import {
  ApproveClaimInput,
  EmergencyInput,
  EmergencySummary,
  FiguresInput,
  GridRow,
  HazardSuggestion,
  Item,
  ItemChange,
  ItemChangeInput,
  ItemChangesQuery,
  ItemHistory,
  ItemInput,
  MergeOrgInput,
  NoteInput,
  OrgClaim,
  OrgDuplicatePair,
  OrgInvitationInput,
  OrgRef,
  page,
  PatchEmergencyInput,
  PatchItemInput,
  RegistryQuery,
  RegistryRow,
  RejectClaimInput,
  RejectOrgInput,
} from '../contract/schemas';
import { ClaimsService } from './claims.service';
import { EmergencyAdminService } from './emergency-admin.service';
import { ItemsAdminService } from './items-admin.service';
import { RegistryAction, RegistryService } from './registry.service';

const SLUG = new PatternParam(SLUG_RE, 'This emergency');
const PCODE = new PatternParam(PCODE_RE, 'This district');
const ITEM = new PatternParam(ITEM_CODE_RE, 'This item');
const ORG = new UuidParam('This organisation');

@Controller('emergencies')
export class EmergencyAdminController {
  constructor(private readonly admin: EmergencyAdminService) {}

  @Post()
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({ tag: 'Coordination', summary: 'Declare an emergency (status draft keeps it private)', body: EmergencyInput, response: EmergencySummary, status: 201, errors: [409] })
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(EmergencyInput)) body: z.infer<typeof EmergencyInput>, @Req() req: AuthedRequest) {
    return this.admin.create(auth, body, requestMeta(req));
  }

  @Patch(':slug')
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Change an emergency, its districts or its status (draft → active → recovery → closed; closed can reopen)', body: PatchEmergencyInput, response: EmergencySummary, errors: [409] })
  patch(@CurrentAuth() auth: AuthContext, @Param('slug', SLUG) slug: string, @Body(new ZodPipe(PatchEmergencyInput)) body: z.infer<typeof PatchEmergencyInput>, @Req() req: AuthedRequest) {
    return this.admin.patch(auth, slug, body, requestMeta(req));
  }

  @Put(':slug/districts/:pcode/figures')
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Set the official figures of a district; the need is recomputed', body: FiguresInput, response: GridRow, errors: [409] })
  figures(
    @CurrentAuth() auth: AuthContext,
    @Param('slug', SLUG) slug: string,
    @Param('pcode', PCODE) pcode: string,
    @Body(new ZodPipe(FiguresInput)) body: z.infer<typeof FiguresInput>,
    @Req() req: AuthedRequest,
  ) {
    return this.admin.putFigures(auth, slug, pcode, body, requestMeta(req));
  }
}

@Controller('hazard-feed')
export class HazardFeedController {
  constructor(private readonly admin: EmergencyAdminService) {}

  @Get('suggestions')
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Recent USGS M4.5+ earthquakes and GDACS alerts from the stored feeds that are not declared yet', response: z.array(HazardSuggestion) })
  suggestions() {
    return this.admin.hazardSuggestions();
  }
}

@Controller('items')
export class ItemsAdminController {
  constructor(private readonly items: ItemsAdminService) {}

  @Post()
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Add a catalogue item (as a draft; another coordinator approves it)', body: ItemInput, response: Item, status: 201, errors: [409] })
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(ItemInput)) body: z.infer<typeof ItemInput>, @Req() req: AuthedRequest) {
    return this.items.create(auth, body, requestMeta(req));
  }

  @Patch(':code')
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Edit a draft item (approved items change only through a proposal: 409)', body: PatchItemInput, response: Item, errors: [409] })
  patch(@CurrentAuth() auth: AuthContext, @Param('code', ITEM) code: string, @Body(new ZodPipe(PatchItemInput)) body: z.infer<typeof PatchItemInput>, @Req() req: AuthedRequest) {
    return this.items.patch(auth, code, body, requestMeta(req));
  }

  @Post(':code/changes')
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Propose a change to an approved item; another coordinator approves or rejects it', body: ItemChangeInput, response: ItemChange, status: 201, errors: [409] })
  propose(@CurrentAuth() auth: AuthContext, @Param('code', ITEM) code: string, @Body(new ZodPipe(ItemChangeInput)) body: z.infer<typeof ItemChangeInput>, @Req() req: AuthedRequest) {
    return this.items.propose(auth, code, body, requestMeta(req));
  }

  @Get(':code/changes')
  @Access('coordination')
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Proposed changes to an item, newest first (status=proposed by default; approved, rejected or all), at most 100',
    query: ItemChangesQuery,
    response: z.object({ items: z.array(ItemChange) }),
  })
  changes(@Param('code', ITEM) code: string, @Query(new ZodPipe(ItemChangesQuery)) q: z.infer<typeof ItemChangesQuery>) {
    return this.items.changesOf(code, q.status);
  }

  @Get(':code/history')
  @Public()
  @ApiDoc({ tag: 'Public', summary: 'Versions of a catalogue item: who changed what, when and why (open proposals for coordinators)', response: ItemHistory })
  history(@OptionalAuth() auth: AuthContext | null, @Param('code', ITEM) code: string) {
    return this.items.historyOf(auth, code);
  }
}

@Controller('item-changes')
export class ItemChangesController {
  constructor(private readonly items: ItemsAdminService) {}

  @Post(':id/approve')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({ tag: 'Coordination', summary: 'Approve a proposed item change (not your own); the item version goes up', body: NoteInput, response: ItemChange, errors: [409] })
  approve(@CurrentAuth() auth: AuthContext, @Param('id', new UuidParam('This proposal')) id: string, @Body(new ZodPipe(NoteInput)) body: z.infer<typeof NoteInput>, @Req() req: AuthedRequest) {
    return this.items.decide(auth, id, true, body.note, requestMeta(req));
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({ tag: 'Coordination', summary: 'Reject a proposed item change (not your own)', body: NoteInput, response: ItemChange, errors: [409] })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', new UuidParam('This proposal')) id: string, @Body(new ZodPipe(NoteInput)) body: z.infer<typeof NoteInput>, @Req() req: AuthedRequest) {
    return this.items.decide(auth, id, false, body.note, requestMeta(req));
  }
}

@Controller('registry')
export class RegistryController {
  constructor(private readonly registry: RegistryService) {}

  @Get()
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Organisation registry with members, activity and reporting quality', query: RegistryQuery, response: page(RegistryRow) })
  list(@Query(new ZodPipe(RegistryQuery)) q: z.infer<typeof RegistryQuery>) {
    return this.registry.list(q);
  }

  @Get('duplicates')
  @Access('coordination')
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Organisations that look like the same one (similar names or the same acronym), for merging; at most 50 pairs',
    response: z.object({ items: z.array(OrgDuplicatePair) }),
  })
  duplicates() {
    return this.registry.duplicates();
  }
}

@Controller('organisations')
export class OrganisationAdminController {
  constructor(private readonly registry: RegistryService) {}

  @Post('invitations')
  @Access('coordination')
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Invite an organisation to join (email with a join link; devLink outside production)',
    body: OrgInvitationInput,
    response: z.object({ id: z.uuid(), orgName: z.string(), email: z.string(), createdAt: z.string(), devLink: z.string().optional() }),
    status: 201,
  })
  invite(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(OrgInvitationInput)) body: z.infer<typeof OrgInvitationInput>, @Req() req: AuthedRequest) {
    return this.registry.invite(auth, body, requestMeta(req));
  }

  private status(auth: AuthContext, id: string, action: RegistryAction, note: string | null | undefined, req: AuthedRequest) {
    return this.registry.changeStatus(auth, id, action, note, requestMeta(req));
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({ tag: 'Coordination', summary: 'Verify an organisation (pending or listed → verified)', body: NoteInput, response: OrgRef, errors: [409] })
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ORG) id: string, @Body(new ZodPipe(NoteInput)) body: z.infer<typeof NoteInput>, @Req() req: AuthedRequest) {
    return this.status(auth, id, 'approve', body.note, req);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({ tag: 'Coordination', summary: 'Suspend a verified organisation (its members can no longer record)', body: NoteInput, response: OrgRef, errors: [409] })
  suspend(@CurrentAuth() auth: AuthContext, @Param('id', ORG) id: string, @Body(new ZodPipe(NoteInput)) body: z.infer<typeof NoteInput>, @Req() req: AuthedRequest) {
    return this.status(auth, id, 'suspend', body.note, req);
  }

  @Post(':id/reinstate')
  @HttpCode(200)
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Reinstate a suspended organisation', body: NoteInput, response: OrgRef, errors: [409] })
  reinstate(@CurrentAuth() auth: AuthContext, @Param('id', ORG) id: string, @Body(new ZodPipe(NoteInput)) body: z.infer<typeof NoteInput>, @Req() req: AuthedRequest) {
    return this.status(auth, id, 'reinstate', body.note, req);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({ tag: 'Coordination', summary: 'Reject an application (pending → listed); the applicant is notified', body: RejectOrgInput, response: OrgRef, errors: [409] })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ORG) id: string, @Body(new ZodPipe(RejectOrgInput)) body: z.infer<typeof RejectOrgInput>, @Req() req: AuthedRequest) {
    return this.status(auth, id, 'reject', body.reason, req);
  }

  @Post(':id/merge')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({ tag: 'Coordination', summary: 'Administrator: merge a duplicate spelling into another organisation (kept as an alias)', body: MergeOrgInput, response: OrgRef, errors: [409] })
  merge(@CurrentAuth() auth: AuthContext, @Param('id', ORG) id: string, @Body(new ZodPipe(MergeOrgInput)) body: z.infer<typeof MergeOrgInput>, @Req() req: AuthedRequest) {
    return this.registry.merge(auth, id, body.intoId, requestMeta(req));
  }
}

/** Applications to join or to administer a listed organisation (decision 1). */
@Controller('claims')
export class ClaimsController {
  constructor(private readonly claims: ClaimsService) {}

  @Get()
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'Pending applications: the applicant, what they propose and the registry record side by side', response: z.object({ items: z.array(OrgClaim) }) })
  list() {
    return this.claims.list();
  }

  @Get(':id')
  @Access('coordination')
  @ApiDoc({ tag: 'Coordination', summary: 'One pending application', response: OrgClaim, errors: [404] })
  get(@Param('id', new UuidParam('This application')) id: string) {
    return this.claims.get(id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({
    tag: 'Coordination',
    summary: 'Approve: the applicant becomes the organisation administrator; for a listed organisation only acceptedFields are copied',
    body: ApproveClaimInput,
    response: z.object({ orgId: z.uuid() }),
    errors: [403, 404, 409],
  })
  approve(@CurrentAuth() auth: AuthContext, @Param('id', new UuidParam('This application')) id: string, @Body(new ZodPipe(ApproveClaimInput)) body: z.infer<typeof ApproveClaimInput>, @Req() req: AuthedRequest) {
    return this.claims.approve(auth, id, body, requestMeta(req));
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Access('coordination')
  @RecentSignIn()
  @ApiDoc({
    tag: 'Coordination',
    summary: "Reject: the applicant's account is deleted (and an organisation created only for the application); the reason is emailed",
    body: RejectClaimInput,
    response: z.object({ orgId: z.uuid(), orgDeleted: z.boolean() }),
    errors: [403, 404],
  })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', new UuidParam('This application')) id: string, @Body(new ZodPipe(RejectClaimInput)) body: z.infer<typeof RejectClaimInput>, @Req() req: AuthedRequest) {
    return this.claims.reject(auth, id, body.reason, requestMeta(req));
  }
}
