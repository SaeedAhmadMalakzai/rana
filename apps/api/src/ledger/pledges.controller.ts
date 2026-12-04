import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, CurrentAuth, OptionalAuth, Public } from '../auth/decorators';
import { ApiDoc, requestMeta, UuidParam } from '../common/http';
import { ZodPipe } from '../common/validation';
import { page, PatchPledgeInput, PlaceInput, PlaceRef, PledgeInput, PledgePublic, PledgesQuery, PublishPledgeInput } from '../contract/schemas';
import { PledgesService } from './pledges.service';
import { PlacesService } from './places.service';

const PLEDGE = new UuidParam('This pledge');

@Controller('pledges')
export class PledgesController {
  constructor(private readonly pledges: PledgesService) {}

  @Get()
  @Public()
  @ApiDoc({ tag: 'Public', summary: 'Pledges, newest first (drafts never public); mine=true (signed in) lists your organisation including drafts', query: PledgesQuery, response: page(PledgePublic) })
  list(@OptionalAuth() auth: AuthContext | null, @Query(new ZodPipe(PledgesQuery)) q: z.infer<typeof PledgesQuery>) {
    return this.pledges.list(auth, q);
  }

  @Post()
  @Access('workspace-write')
  @ApiDoc({
    tag: 'Workspace',
    summary: 'Pledge items (one pledge per line). Idempotent on clientId. 409 when a line is more than missing + 10% unless force with reason',
    body: PledgeInput,
    response: z.object({ items: z.array(PledgePublic) }),
    status: 201,
    errors: [409],
  })
  async create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(PledgeInput)) body: z.infer<typeof PledgeInput>, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const r = await this.pledges.create(auth, body, requestMeta(req));
    res.status(r.created ? 201 : 200);
    return { items: r.items };
  }

  @Patch(':id')
  @Access('workspace-write')
  @ApiDoc({ tag: 'Workspace', summary: 'Change or withdraw your pledge (raising the quantity runs the over-need check)', body: PatchPledgeInput, response: PledgePublic, errors: [409] })
  patch(@CurrentAuth() auth: AuthContext, @Param('id', PLEDGE) id: string, @Body(new ZodPipe(PatchPledgeInput)) body: z.infer<typeof PatchPledgeInput>, @Req() req: AuthedRequest) {
    return this.pledges.patch(auth, id, body, requestMeta(req));
  }

  @Post(':id/publish')
  @HttpCode(200)
  @Access('workspace-write')
  @ApiDoc({ tag: 'Workspace', summary: 'Publish a draft pledge (runs the over-need check)', body: PublishPledgeInput, response: PledgePublic, errors: [409] })
  publish(@CurrentAuth() auth: AuthContext, @Param('id', PLEDGE) id: string, @Body(new ZodPipe(PublishPledgeInput)) body: z.infer<typeof PublishPledgeInput>, @Req() req: AuthedRequest) {
    return this.pledges.publish(auth, id, body, requestMeta(req));
  }
}

@Controller('places')
export class PlacesController {
  constructor(private readonly places: PlacesService) {}

  @Post()
  @Access('workspace-write')
  @ApiDoc({ tag: 'Workspace', summary: 'Add a village found in the field (unconfirmed until coordination confirms it); same clientId = same village (200)', body: PlaceInput, response: PlaceRef, status: 201, errors: [409] })
  async create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(PlaceInput)) body: z.infer<typeof PlaceInput>, @Res({ passthrough: true }) res: Response) {
    const r = await this.places.create(auth, body);
    res.status(r.created ? 201 : 200);
    return r.body;
  }
}
