import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthContext, OptionalAuth, Public } from '../auth/decorators';
import { ApiDoc, PatternParam, PCODE_RE, SLUG_RE } from '../common/http';
import { ZodPipe } from '../common/validation';
import {
  Activity,
  DistrictInEmergency,
  EmergenciesQuery,
  EmergencyDetail,
  EmergencyList,
  EmergencyOrganisation,
  FundingView,
  GridQuery,
  GeoJson,
  GridResponse,
  PagedQuery,
  page,
  VillageEstimates,
  VillagesQuery,
} from '../contract/schemas';
import { EmergenciesService } from './emergencies.service';

const slugParam = new PatternParam(SLUG_RE, 'This emergency');
const pcodeParam = new PatternParam(PCODE_RE, 'This district');

@Controller('emergencies')
export class EmergenciesController {
  constructor(private readonly emergencies: EmergenciesService) {}

  @Get()
  @Public()
  @ApiDoc({ tag: 'Emergencies', summary: 'Emergencies with totals per item (drafts only for coordinators with ?status=draft)', query: EmergenciesQuery, response: EmergencyList })
  async list(@Query(new ZodPipe(EmergenciesQuery)) q: z.infer<typeof EmergenciesQuery>, @OptionalAuth() auth: AuthContext | null) {
    return { items: await this.emergencies.list(q.status, auth) };
  }

  @Get(':slug')
  @Public()
  @ApiDoc({ tag: 'Emergencies', summary: 'One emergency', response: EmergencyDetail })
  detail(@Param('slug', slugParam) slug: string, @OptionalAuth() auth: AuthContext | null) {
    return this.emergencies.detail(slug, auth);
  }

  @Get(':slug/grid')
  @Public()
  @ApiDoc({ tag: 'Emergencies', summary: 'Coverage grid: districts x grid items', query: GridQuery, response: GridResponse })
  grid(@Param('slug', slugParam) slug: string, @Query(new ZodPipe(GridQuery)) q: z.infer<typeof GridQuery>, @OptionalAuth() auth: AuthContext | null) {
    return this.emergencies.grid(slug, q.sort, q.province, auth);
  }

  @Get(':slug/districts/:pcode')
  @Public()
  @ApiDoc({ tag: 'Emergencies', summary: 'One district in an emergency: villages, organisations, records', response: DistrictInEmergency })
  district(@Param('slug', slugParam) slug: string, @Param('pcode', pcodeParam) pcode: string, @OptionalAuth() auth: AuthContext | null) {
    return this.emergencies.district(slug, pcode, auth);
  }

  @Get(':slug/villages')
  @Public()
  @ApiDoc({
    tag: 'Emergencies',
    summary: 'Village-level model estimates (people, mapped buildings, UNOSAT damaged structures) in the districts of an emergency',
    query: VillagesQuery,
    response: VillageEstimates,
  })
  villages(@Param('slug', slugParam) slug: string, @Query(new ZodPipe(VillagesQuery)) q: z.infer<typeof VillagesQuery>, @OptionalAuth() auth: AuthContext | null) {
    return this.emergencies.villages(slug, q, auth);
  }

  @Get(':slug/flood-extents.geojson')
  @Public()
  @ApiDoc({
    tag: 'Maps',
    summary: 'UNOSAT water and mudflow areas matched to a flood emergency, simplified (CC BY-SA)',
    response: GeoJson,
    produces: 'application/geo+json',
  })
  async floodExtents(@Param('slug', slugParam) slug: string, @OptionalAuth() auth: AuthContext | null, @Res({ passthrough: true }) res: Response) {
    const body = await this.emergencies.floodExtentsGeo(slug, auth);
    res.type('application/geo+json');
    return body;
  }

  @Get(':slug/activity')
  @Public()
  @ApiDoc({ tag: 'Emergencies', summary: 'Latest deliveries, pledges and verifications', query: PagedQuery, response: page(Activity) })
  activity(@Param('slug', slugParam) slug: string, @Query(new ZodPipe(PagedQuery)) q: z.infer<typeof PagedQuery>, @OptionalAuth() auth: AuthContext | null) {
    return this.emergencies.activity(slug, q.limit, q.cursor, auth);
  }

  @Get(':slug/organisations')
  @Public()
  @ApiDoc({ tag: 'Emergencies', summary: 'Who is working here', response: z.object({ items: z.array(EmergencyOrganisation) }) })
  organisations(@Param('slug', slugParam) slug: string, @OptionalAuth() auth: AuthContext | null) {
    return this.emergencies.organisations(slug, auth);
  }

  @Get(':slug/funding')
  @Public()
  @ApiDoc({ tag: 'Emergencies', summary: 'Funding: FTS flows matched to the emergency and the value of the gap', response: FundingView })
  funding(@Param('slug', slugParam) slug: string, @OptionalAuth() auth: AuthContext | null) {
    return this.emergencies.funding(slug, auth);
  }
}
