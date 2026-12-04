import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthContext, OptionalAuth, Public } from '../auth/decorators';
import { ApiDoc, PatternParam, PCODE_RE, SLUG_RE } from '../common/http';
import { ZodPipe } from '../common/validation';
import {
  ContextDistricts,
  DisplacementDistrict,
  DisplacementDistricts,
  DisplacementDistrictsQuery,
  DisplacementOverview,
  DistrictProfile,
  DistrictsQuery,
  DistrictsResponse,
  GeoDistrictsQuery,
  GeoJson,
  IncidentsSummary,
  IncidentsSummaryQuery,
  ItemsResponse,
  Meta,
  OrganisationsQuery,
  OrgListRow,
  OrgProfile,
  page,
  PlaceRef,
  PlacesQuery,
  ProvincesResponse,
  RiskDistrict,
  RiskDistricts,
  RiskDistrictsQuery,
  RiskOverview,
  SearchQuery,
  SearchResponse,
} from '../contract/schemas';
import { OrganisationsService } from '../organisations/organisations.service';
import { ReferenceService } from './reference.service';

@Controller()
export class ReferenceController {
  constructor(
    private readonly ref: ReferenceService,
    private readonly orgs: OrganisationsService,
  ) {}

  @Get('meta')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Demo flag, data date and API version', response: Meta })
  meta() {
    return this.ref.meta();
  }

  @Get('items')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Item catalogue (approved items; coordinators also see drafts)', response: ItemsResponse })
  items(@OptionalAuth() auth: AuthContext | null) {
    return this.ref.items(auth);
  }

  @Get('search')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Header search: emergencies, districts, villages, organisations (8 each)', query: SearchQuery, response: SearchResponse })
  search(@Query(new ZodPipe(SearchQuery)) q: z.infer<typeof SearchQuery>, @OptionalAuth() auth: AuthContext | null) {
    return this.ref.search(q.q, auth);
  }

  @Get('admin/provinces')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Provinces', response: ProvincesResponse })
  provinces() {
    return this.ref.provinces();
  }

  @Get('admin/districts')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Districts with population, households and centre', query: DistrictsQuery, response: DistrictsResponse })
  districts(@Query(new ZodPipe(DistrictsQuery)) q: z.infer<typeof DistrictsQuery>) {
    return this.ref.districts(q.province);
  }

  @Get('districts/:pcode')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'District profile: baseline, emergencies and past disasters', response: DistrictProfile })
  district(@Param('pcode', new PatternParam(PCODE_RE, 'This district')) pcode: string) {
    return this.ref.districtProfile(pcode);
  }

  @Get('displacement')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Displacement: IDMC national series, IOM border crossings and national sums of IOM district rounds', response: DisplacementOverview })
  displacement() {
    return this.ref.displacementOverview();
  }

  @Get('displacement/districts')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Districts ranked by displacement in the newest IOM district round', query: DisplacementDistrictsQuery, response: DisplacementDistricts })
  displacementDistricts(@Query(new ZodPipe(DisplacementDistrictsQuery)) q: z.infer<typeof DisplacementDistrictsQuery>) {
    return this.ref.displacementDistricts(q);
  }

  @Get('displacement/districts/:pcode')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Every IOM displacement round for one district', response: DisplacementDistrict })
  displacementDistrict(@Param('pcode', new PatternParam(PCODE_RE, 'This district')) pcode: string) {
    return this.ref.displacementDistrict(pcode);
  }

  @Get('risk')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Risk: INFORM national score, country shares and the hazard sources used and not used', response: RiskOverview })
  risk() {
    return this.ref.riskOverview();
  }

  @Get('risk/districts')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Districts ranked by one hazard or access measure (HeiGIT, CLIMADA)', query: RiskDistrictsQuery, response: RiskDistricts })
  riskDistricts(@Query(new ZodPipe(RiskDistrictsQuery)) q: z.infer<typeof RiskDistrictsQuery>) {
    return this.ref.riskDistricts(q);
  }

  @Get('risk/districts/:pcode')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Hazard and access measures for one district, with the country shares and INFORM', response: RiskDistrict })
  riskDistrict(@Param('pcode', new PatternParam(PCODE_RE, 'This district')) pcode: string) {
    return this.ref.riskDistrict(pcode);
  }

  @Get('context/districts')
  @Public()
  @ApiDoc({
    tag: 'Reference',
    summary: 'Every district with its context figures: people in need, hazard and access, displacement (for the country map and district tables)',
    response: ContextDistricts,
  })
  contextDistricts() {
    return this.ref.contextDistricts();
  }

  @Get('places')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: "Villages in a district (confirmed, plus the caller's own unconfirmed ones)", query: PlacesQuery, response: z.object({ items: z.array(PlaceRef) }) })
  places(@Query(new ZodPipe(PlacesQuery)) q: z.infer<typeof PlacesQuery>, @OptionalAuth() auth: AuthContext | null) {
    return this.ref.places(q.district, q.q, auth);
  }

  @Get('geo/districts.geojson')
  @Public()
  @ApiDoc({ tag: 'Maps', summary: 'Simplified district boundaries (by emergency or province)', query: GeoDistrictsQuery, response: GeoJson, produces: 'application/geo+json' })
  async districtsGeo(
    @Query(new ZodPipe(GeoDistrictsQuery)) q: z.infer<typeof GeoDistrictsQuery>,
    @OptionalAuth() auth: AuthContext | null,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = await this.ref.districtsGeo(q.emergency, q.province, auth, q.detail);
    res.type('application/geo+json');
    return body;
  }

  @Get('geo/country.geojson')
  @Public()
  @ApiDoc({ tag: 'Maps', summary: 'Simplified province outlines', response: GeoJson, produces: 'application/geo+json' })
  async countryGeo(@Res({ passthrough: true }) res: Response) {
    const body = await this.ref.countryGeo();
    res.type('application/geo+json');
    return body;
  }

  @Get('incidents/summary')
  @Public()
  @ApiDoc({ tag: 'Reference', summary: 'Disasters recorded per year by hazard (OCHA incidents)', query: IncidentsSummaryQuery, response: IncidentsSummary })
  incidentsSummary(@Query(new ZodPipe(IncidentsSummaryQuery)) q: z.infer<typeof IncidentsSummaryQuery>) {
    return this.ref.incidentsSummary(q.from);
  }

  @Get('organisations')
  @Public()
  @ApiDoc({ tag: 'Organisations', summary: 'Organisations (OCHA 3W list and members)', query: OrganisationsQuery, response: page(OrgListRow) })
  organisations(@Query(new ZodPipe(OrganisationsQuery)) q: z.infer<typeof OrganisationsQuery>) {
    return this.orgs.list(q);
  }

  @Get('organisations/:slug')
  @Public()
  @ApiDoc({ tag: 'Organisations', summary: 'Organisation profile', response: OrgProfile })
  organisation(@Param('slug', new PatternParam(SLUG_RE, 'This organisation')) slug: string) {
    return this.orgs.profile(slug);
  }
}
