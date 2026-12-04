import { z } from 'zod';

/**
 * Shapes from docs/API_CONTRACT.md, written once as zod schemas.
 * - Request schemas validate every body and query at the boundary (unknown body fields are rejected).
 * - Response schemas document the API in /v1/openapi.json and are checked in the e2e tests.
 * Schemas with `.meta({ id })` become reusable components in the OpenAPI document.
 */

// ---------------------------------------------------------------------------
// Primitives and enums
// ---------------------------------------------------------------------------

export const Pcode = z.string().regex(/^AF\d{4}$/, 'District P-code like AF1514');
export const ProvincePcode = z.string().regex(/^AF\d{2}$/, 'Province P-code like AF15');
export const IsoDate = z.iso.date();
export const IsoDateTime = z.iso.datetime({ offset: true });
export const Uuid = z.uuid();
export const Slug = z.string().min(1).max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase-words-with-hyphens');
export const ItemCode = z.string().min(1).max(40).regex(/^[A-Z0-9]+(-[A-Z0-9]+)*$/, 'Item code like SHL-TENT-FAM');
const count = z.number().int().min(0).max(100_000_000);
const quantity = z.number().int().min(1).max(10_000_000);

export const Hazard = z
  .enum(['earthquake', 'flood', 'avalanche', 'landslide', 'extreme_cold', 'storm', 'drought', 'fire', 'extreme_heat', 'pest', 'other'])
  .meta({ id: 'Hazard' });
export const EmergencyStatus = z.enum(['draft', 'active', 'recovery', 'closed']).meta({ id: 'EmergencyStatus', description: 'draft is visible to coordinators only (contract v1.1)' });
export const OrgType = z
  .enum(['national_ngo', 'international_ngo', 'un_agency', 'red_cross_red_crescent', 'government', 'private_sector', 'coordination'])
  .meta({ id: 'OrgType' });
export const OrgStatus = z.enum(['listed', 'pending', 'verified', 'suspended']).meta({ id: 'OrgStatus' });
export const Role = z.enum(['member', 'org_admin', 'coordinator', 'admin', 'applicant']).meta({ id: 'Role' });
export const PledgeStatus = z.enum(['draft', 'open', 'fulfilled', 'withdrawn', 'expired']).meta({ id: 'PledgeStatus', description: 'draft: only the owning organisation sees it; only open counts as promised' });
export const DistributionStatus = z
  .enum(['pending_approval', 'submitted', 'verified', 'flagged', 'rejected', 'withdrawn'])
  .meta({ id: 'DistributionStatus', description: 'Counted in the gap: submitted, verified, flagged. pending_approval is not public.' });
export const VerificationLevel = z
  .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
  .meta({ id: 'VerificationLevel', description: '1 self-reported, 2 photo with GPS, 3 signed list, 4 third-party confirmed' });
export const ItemIcon = z
  .enum(['tent', 'kit', 'food', 'hygiene', 'blanket', 'cash', 'winter', 'water', 'health', 'heat'])
  .meta({ id: 'ItemIcon' });
export const NeedRule = z
  .enum(['per_family', 'per_person', 'per_destroyed_home', 'per_damaged_home', 'per_destroyed_home_person', 'service'])
  .meta({ id: 'NeedRule' });

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

export const Problem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    instance: z.string().optional(),
    code: z.string(),
    errors: z
      .array(
        z.object({
          field: z.string(),
          message: z.string(),
          duplicateOf: z
            .object({ id: z.string(), reference: z.string() })
            .optional()
            .describe('409 duplicate: the entry already in the ledger (own organisation only)'),
          reference: z.string().optional(),
          itemCode: z.string().optional(),
          quantity: z.number().int().optional(),
          placeName: z.string().nullable().optional(),
          deliveredOn: z.string().optional(),
          recordedAt: z.string().optional(),
          recordedBy: z.string().optional(),
          recordedVia: z.string().nullable().optional(),
          status: z.string().optional(),
          mergedInto: z
            .object({
              id: z.string(),
              name: z.string(),
              code: z.string().nullable(),
              mergedBy: z.string().nullable().describe('Name of the person who merged the village; null when not recorded'),
              mergedAt: z.string().nullable().describe('When the village was merged (ISO timestamp); null when not recorded'),
            })
            .optional()
            .describe('409 merged village: use this one'),
          closedAt: z.string().nullable().optional().describe('409 closed emergency: when it was closed'),
          closedOn: z.string().nullable().optional().describe('409 closed emergency: the closing day in Kabul (YYYY-MM-DD)'),
          reason: z
            .enum(['withdrawn', 'expired', 'fulfilled', 'draft', 'other_org'])
            .optional()
            .describe('409 pledge: why the pledge cannot take this delivery or change'),
          withdrawnBy: z.string().nullable().optional().describe('409 withdrawn pledge: name of the person who withdrew it; null when not recorded'),
          withdrawnAt: z.string().nullable().optional().describe('409 withdrawn pledge: when it was withdrawn (ISO timestamp)'),
        }),
      )
      .optional(),
    duplicateOf: z
      .object({ id: z.string(), reference: z.string() })
      .optional()
      .describe('409 duplicate: the first entry already in the ledger (each errors[] item names its own)'),
    existing: z
      .object({ id: z.string(), reference: z.string() })
      .optional()
      .describe('409 client_id_reused: the record this clientId already created (2026-11-20, AND-R-1)'),
  })
  .meta({ id: 'Problem' });

export const Item = z
  .object({
    code: ItemCode,
    name: z.string(),
    shortName: z.string(),
    icon: ItemIcon,
    sector: z.string(),
    unit: z.string(),
    needRule: NeedRule,
    needFactor: z.number().int(),
    standard: z.string().nullable(),
    unitCostUsdCents: z.number().int().nullable(),
    inGrid: z.boolean(),
    sortOrder: z.number().int(),
    status: z.enum(['draft', 'approved']),
    version: z.number().int(),
    season: z.array(z.object({ from: z.string(), to: z.string(), needFactor: z.number().int() })),
  })
  .meta({ id: 'Item' });

export const Cell = z
  .object({
    itemCode: z.string(),
    need: count,
    delivered: count,
    promised: count,
    missing: count,
    deliveredPct: z.number().int().min(0).max(100),
    missingPct: z.number().int().min(0).max(100),
  })
  .meta({ id: 'Cell' });

/** A village cell: missing is capped so the villages of a district never add up to more than its missing (A-14). */
export const PlaceCell = Cell.extend({
  coveredInDistrict: count.describe(
    'Part of this village gap covered by aid recorded for the district without a village (or surplus at another village); missing is already reduced by it',
  ),
}).meta({ id: 'PlaceCell' });

export const PlaceRef = z
  .object({
    id: Uuid,
    name: z.string(),
    districtPcode: Pcode,
    lon: z.number().nullable(),
    lat: z.number().nullable(),
    source: z.enum(['osm', 'gazetteer', 'field']),
    confirmed: z.boolean(),
    code: z.string().nullable(),
  })
  .meta({ id: 'PlaceRef' });

export const OrgRef = z
  .object({
    id: Uuid,
    slug: z.string(),
    name: z.string(),
    acronym: z.string().nullable(),
    type: OrgType,
    status: OrgStatus,
  })
  .meta({ id: 'OrgRef' });

export const Figures = z
  .object({ killed: count, injured: count, families: count, people: count, homesDestroyed: count, homesDamaged: count })
  .meta({ id: 'Figures' });

export const EmergencySummary = z
  .object({
    id: Uuid,
    slug: z.string(),
    title: z.string(),
    hazard: Hazard,
    status: EmergencyStatus,
    glide: z.string().nullable(),
    usgsId: z.string().nullable(),
    startedOn: IsoDate,
    provinces: z.array(z.string()),
    districtCount: z.number().int(),
    figures: Figures,
    totals: z.array(Cell),
    orgCount: z.number().int(),
    updatedAt: IsoDateTime,
    epicentre: z.object({ lon: z.number(), lat: z.number() }).nullable(),
    topGaps: z.array(z.object({ itemCode: z.string(), missing: count, missingPct: z.number().int() })),
    day: z.number().int(),
    magnitude: z.number().nullable(),
  })
  .meta({ id: 'EmergencySummary' });

// ---------------------------------------------------------------------------
// Context from public sources (2026-11-21): needs, OSM facilities, 3W presence and
// UNOSAT damage. Every block carries its source and date. Optional on the wire: a client
// must work when they are absent (an older API, or reference data not loaded yet).
// ---------------------------------------------------------------------------

const Quarter = z.string().regex(/^\d{4}Q[1-4]$/, 'Quarter like 2026Q2');
const Severity = z.number().int().min(1).max(5);

export const DamageCounts = z
  .object({
    destroyed: count,
    severe: count,
    moderate: count,
    possible: count,
    damaged: count.describe('Damaged, degree not given (UNOSAT 2024 and 2025 analyses)'),
  })
  .meta({ id: 'DamageCounts' });

export const SatelliteDamage = z
  .object({
    analysis: z.string().describe('UNOSAT layer name; one analysis = one satellite image of one area'),
    area: z.string(),
    sensor: z.string(),
    imageOn: IsoDate,
    eventCode: z.string(),
    totals: DamageCounts,
    districts: z.array(DamageCounts.extend({ pcode: Pcode, name: z.string() })),
    source: z.string(),
    sourceUrl: z.string().nullable(),
  })
  .meta({ id: 'SatelliteDamage' });

export const DistrictNeeds = z
  .object({
    year: z.number().int(),
    peopleInNeed: count.nullable(),
    severity: Severity.nullable().describe('Intersectoral severity phase 1–5 (JIAF): 3 severe, 4 extreme, 5 catastrophic'),
    sectors: z.array(
      z.object({
        sector: z.enum(['cccm', 'education', 'food_security', 'health', 'nutrition', 'protection', 'shelter', 'wash']),
        peopleInNeed: count.nullable(),
        severity: Severity.nullable(),
      }),
    ),
    basis: z
      .enum(['same', 'split', 'merged'])
      .describe('same: one pre-2026 district; split: the pre-2026 figure shared by 2027 population; merged: several pre-2026 districts added up'),
    sourcePcodes: z.array(z.string()).describe('The pre-2026 district codes the source reports'),
    source: z.string(),
    publishedOn: IsoDate,
  })
  .meta({ id: 'DistrictNeeds' });

export const DistrictFacilities = z
  .object({
    health: z.object({ hospital: count, clinic: count, pharmacy: count, other: count }),
    education: z.object({ school: count, higher: count }),
    source: z.string(),
    snapshotOn: IsoDate,
    note: z.string(),
  })
  .meta({ id: 'DistrictFacilities' });

export const DistrictPresence = z
  .object({
    organisations: z.array(
      z.object({
        org: OrgRef,
        sectors: z.array(z.string()),
        firstQuarter: Quarter,
        lastQuarter: Quarter,
        shared: z.boolean().describe('Reported for a pre-2026 district that is now split: the organisation may work in only part of it'),
      }),
    ),
    total: z.number().int(),
    latestQuarter: Quarter.nullable().describe('The latest quarter in the 3W data'),
    source: z.string(),
  })
  .meta({ id: 'DistrictPresence' });

export const OrgPresence = z
  .object({
    districts: z.array(
      z.object({
        pcode: Pcode,
        name: z.string(),
        provinceName: z.string(),
        sectors: z.array(z.string()),
        firstQuarter: Quarter,
        lastQuarter: Quarter,
        shared: z.boolean(),
      }),
    ),
    provinceCount: z.number().int(),
    lastQuarter: Quarter.nullable(),
    latestQuarter: Quarter.nullable().describe('The latest quarter in the 3W data'),
    source: z.string(),
  })
  .meta({ id: 'OrgPresence' });

// ---------------------------------------------------------------------------
// Village-level model estimates (2026-11-21). A model, never a count: every answer carries
// its method and sources. Village points follow the public rule (2 decimals, confirmed only).
// ---------------------------------------------------------------------------

export const DataSource = z
  .object({ name: z.string(), year: z.number().int(), licence: z.string(), url: z.string().nullable() })
  .meta({ id: 'DataSource' });

export const VillageEstimate = z
  .object({
    place: PlaceRef,
    districtPcode: Pcode,
    districtName: z.string(),
    people: count.nullable().describe('Model estimate of people living in the area; null when under 5 (peopleSuppressed) or when the grid has nobody in the district'),
    peopleSuppressed: z.boolean().describe('True when the estimate is under 5 and is not published'),
    shareOfDistrictPct: z.number().int().min(0).max(100).nullable().describe("This area's share of the district population estimate, rounded down"),
    buildings: count.describe('Buildings mapped in OpenStreetMap in the area (not a full count)'),
    areaKm2: z.number().min(0),
    damage: z
      .object({ structures: count, destroyed: count, analysis: z.string(), imageOn: IsoDate })
      .nullable()
      .describe('UNOSAT damaged structures in the area: the matched analysis that counted the most here (analyses of one area overlap and are never added up); null when none'),
  })
  .meta({ id: 'VillageEstimate' });

export const VillageEstimates = z
  .object({
    items: z.array(VillageEstimate),
    nextCursor: z.string().nullable(),
    summary: z.object({
      villages: z.number().int().describe('Mapped places with an estimate in the districts asked for'),
      districts: z.number().int().describe('Districts with at least one mapped place'),
      districtsWithoutPlaces: z.number().int().describe('Districts of the emergency with no mapped place: no village estimate there'),
      people: count.describe('Sum of the village estimates (equals the population of the districts with places)'),
      buildings: count,
      populationYear: z.number().int(),
      damageAnalyses: z.array(z.string()).describe('UNOSAT analyses counted per village'),
    }),
    method: z.string(),
    sources: z.array(DataSource),
  })
  .meta({ id: 'VillageEstimates' });

// Displacement (2026-11-21): IOM DTM and IDMC figures, on their own geography and method.
// Context only: never added to the need, delivered or promised figures.
export const DisplacementCategory = z
  .enum(['idp_arrivals', 'idp_departures', 'idp_returns', 'returns_from_abroad', 'out_migrants'])
  .describe(
    'idp_arrivals: displaced people who arrived; idp_departures: people who fled the place; idp_returns: displaced people who came home; ' +
      'returns_from_abroad: people who came back from another country; out_migrants: people who moved abroad',
  );

export const DisplacementDataset = z
  .object({
    key: z.string(),
    name: z.string(),
    publisher: z.string(),
    geography: z.enum(['district', 'national', 'border_crossing']),
    collectedFrom: IsoDate,
    collectedTo: IsoDate,
    periodLabel: z.string(),
    method: z.string(),
    licence: z.string(),
    url: z.string().nullable(),
  })
  .meta({ id: 'DisplacementDataset' });

const DisplacementFigure = z.object({
  people: count.nullable().describe('null when not published: 1 to 4 people (small counts), or no figure'),
  suppressed: z.boolean().describe('true when the figure is 1 to 4 people and is not published'),
});

export const DisplacementDistrict = z
  .object({
    district: z.object({ pcode: Pcode, name: z.string(), provinceName: z.string(), population: count.nullable() }),
    rounds: z.array(
      z.object({
        dataset: z.string(),
        basis: z
          .enum(['same', 'split', 'merged'])
          .describe("same: one of IOM's districts; split: IOM's figure shared by 2027 population; merged: several of IOM's districts added up"),
        sourcePcodes: z.array(z.string()).describe("IOM's district codes (pre-2026 list)"),
        figures: z.array(DisplacementFigure.extend({ category: DisplacementCategory, period: z.string().describe("'total', a year, or a span such as 2012-2018") })),
      }),
    ),
    datasets: z.array(DisplacementDataset),
    note: z.string(),
  })
  .meta({ id: 'DisplacementDistrict' });

const DisplacementPair = z.object({ latest: DisplacementFigure, total: DisplacementFigure });

export const DisplacementDistricts = z
  .object({
    items: z.array(
      z.object({
        pcode: Pcode,
        name: z.string(),
        provinceName: z.string(),
        population: count.nullable(),
        basis: z.enum(['same', 'split', 'merged']),
        idpArrivals: DisplacementPair,
        idpReturns: DisplacementPair,
        returnsFromAbroad: DisplacementPair,
      }),
    ),
    nextCursor: z.string().nullable(),
    dataset: DisplacementDataset,
    firstYear: z.number().int(),
    latestYear: z.number().int(),
    sort: z.enum(['idp_arrivals', 'idp_returns', 'returns_from_abroad']),
    districts: z.number().int().describe('Districts with figures (in the province, when one is asked for)'),
    totals: z.object({ idpArrivals: z.object({ latest: count, total: count }), idpReturns: z.object({ latest: count, total: count }), returnsFromAbroad: z.object({ latest: count, total: count }) }),
    note: z.string(),
  })
  .meta({ id: 'DisplacementDistricts' });

export const DisplacementOverview = z
  .object({
    datasets: z.array(DisplacementDataset),
    idmc: z.array(z.object({ year: z.number().int(), newConflict: count.nullable(), stockConflict: count.nullable(), newDisaster: count.nullable() })),
    idmcByHazard: z.array(z.object({ year: z.number().int(), hazard: z.string(), people: count })),
    borderCrossings: z.object({
      years: z.array(z.object({ year: z.number().int(), inflow: count, outflow: count, months: z.number().int() })),
      points: z.array(z.object({ point: z.string(), inflow: count, outflow: count })),
    }),
    districtRounds: z
      .array(z.object({ dataset: z.string(), category: DisplacementCategory, period: z.string(), people: count, districts: z.number().int() }))
      .describe('National sums of the district figures, per round, category and period'),
    note: z.string(),
  })
  .meta({ id: 'DisplacementOverview' });

export const RiskDataset = z
  .object({
    key: z.string(),
    name: z.string(),
    publisher: z.string(),
    geography: z.enum(['district', 'national']),
    periodLabel: z.string(),
    method: z.string(),
    licence: z.string(),
    url: z.string().nullable(),
  })
  .meta({ id: 'RiskDataset' });

const RiskIndicators = z.object({
  floodChildren: z
    .object({
      people: count.nullable().describe('null when not published: 1 to 4 children (small counts), or no figure'),
      suppressed: z.boolean(),
      sharePct: z.number().nullable().describe("Share of the district's children under 15, one decimal; null when the count is not published"),
    })
    .describe('Children under 15 living where a 1-in-100-year flood would be at least 30 cm deep (HeiGIT)'),
  ruralAccessPct: z.number().nullable().describe('Rural people within 2 km of an all-season road, % (HeiGIT, Rural Access Index)'),
  hospitalHourPct: z.number().nullable().describe('People within one hour of a hospital, % (HeiGIT)'),
  floodedKm2: z.number().nullable().describe('Area seen flooded at least once in 2000-2018, km² (CLIMADA)'),
  shakingMmi: z.number().nullable().describe('Strongest modelled shaking of past earthquakes 1905-2017 inside the district, MMI (CLIMADA)'),
});

const RiskNational = z
  .object({
    riskClass: z.number().int().describe('INFORM class, 1 very low to 5 very high'),
    globalRank: z.number().int(),
    overallRisk: z.number(),
    hazardExposure: z.number(),
    vulnerability: z.number(),
    lackOfCopingCapacity: z.number(),
    referenceFrom: IsoDate,
    referenceTo: IsoDate,
  })
  .nullable()
  .describe('INFORM Risk for the whole country: national only, never spread over districts');

const RiskBasis = z
  .enum(['same', 'split', 'merged'])
  .describe("HeiGIT figures: same: one of HeiGIT's districts; split: shared by 2027 population; merged: several added up");

export const RiskDistricts = z
  .object({
    items: z.array(
      RiskIndicators.extend({ pcode: Pcode, name: z.string(), provinceName: z.string(), population: count.nullable(), basis: RiskBasis.nullable() }),
    ),
    nextCursor: z.string().nullable(),
    sort: z.enum(['flood_children', 'flood_share', 'flooded_area', 'shaking', 'rural_access', 'hospital_access']),
    districts: z.number().int().describe('Districts listed (in the province, when one is asked for)'),
    totals: z.object({ floodChildren: count, floodSharePct: z.number().nullable(), floodedKm2: z.number() }),
    note: z.string(),
  })
  .meta({ id: 'RiskDistricts' });

export const RiskDistrict = z
  .object({
    district: z.object({ pcode: Pcode, name: z.string(), provinceName: z.string(), population: count.nullable() }),
    indicators: RiskIndicators,
    basis: RiskBasis.nullable(),
    sourcePcodes: z.array(z.string()).describe("HeiGIT's district codes (pre-2026 list)"),
    countryShares: z
      .object({ floodChildrenPct: z.number().nullable(), ruralAccessPct: z.number().nullable(), hospitalHourPct: z.number().nullable() })
      .describe('The same shares for the whole country, for comparison'),
    national: RiskNational,
    datasets: z.array(RiskDataset),
    note: z.string(),
  })
  .meta({ id: 'RiskDistrict' });

export const RiskOverview = z
  .object({
    national: RiskNational,
    countryShares: z.object({ floodChildrenPct: z.number().nullable(), ruralAccessPct: z.number().nullable(), hospitalHourPct: z.number().nullable() }),
    floodedKm2: z.number(),
    districts: z.object({ total: z.number().int(), withFloods: z.number().int(), shakingAtLeast8: z.number().int() }),
    datasets: z.array(RiskDataset),
    notLoaded: z.array(z.object({ name: z.string(), reason: z.string() })).describe('Hazard sources looked at and not shown, with the reason'),
    note: z.string(),
  })
  .meta({ id: 'RiskOverview' });

// Every district with its context figures in one answer (2026-11-22): the whole-country map and the
// district tables on the risk and displacement pages. Same values as the rankings; context only.
export const ContextDistricts = z
  .object({
    items: z.array(
      z.object({
        pcode: Pcode,
        name: z.string(),
        provincePcode: ProvincePcode,
        provinceName: z.string(),
        population: count.nullable(),
        needs: z
          .object({
            year: z.number().int(),
            peopleInNeed: count.nullable(),
            severity: z.number().int().min(1).max(5).nullable().describe('JIAF severity phase, 1 to 5'),
          })
          .nullable()
          .describe('People in need, all sectors, in the newest Humanitarian Needs Overview (JIAF); null when the district has no figure'),
        risk: RiskIndicators.extend({ basis: RiskBasis.nullable() }).nullable(),
        displacement: z
          .object({
            basis: z.enum(['same', 'split', 'merged']),
            idpArrivals: DisplacementPair,
            idpReturns: DisplacementPair,
            returnsFromAbroad: DisplacementPair,
          })
          .nullable()
          .describe('Newest IOM district round: the newest year and the whole period; null when the round has no figure for the district'),
      }),
    ),
    needsYear: z.number().int().nullable(),
    displacement: z
      .object({ key: z.string(), name: z.string(), firstYear: z.number().int(), latestYear: z.number().int() })
      .nullable()
      .describe('The IOM round the displacement figures come from'),
    note: z.string(),
  })
  .meta({ id: 'ContextDistricts' });

export const FloodExtent = z
  .object({
    layer: z.string(),
    kind: z.enum(['flood', 'mudflow']),
    place: z.string(),
    sensor: z.string(),
    imageOn: IsoDate,
    areaKm2: z.number().describe('Measured on the full UNOSAT outline'),
    analysedKm2: z.number().nullable().describe('The area the same image covered (UNOSAT analysis extent), when published'),
    districts: z.array(z.object({ pcode: Pcode, name: z.string() })),
    eventCode: z.string(),
    source: z.string(),
    licence: z.string(),
    url: z.string().nullable(),
  })
  .meta({ id: 'FloodExtent' });

export const EmergencyDetail = EmergencySummary.extend({
  description: z.string(),
  sources: z.array(z.object({ label: z.string(), url: z.string() })),
  declaredBy: OrgRef.nullable(),
  leadOrg: OrgRef.nullable(),
  damageSource: z.string().nullable(),
  trackedItems: z.array(z.string()).nullable(),
  demo: z.boolean(),
  satelliteDamage: z
    .array(SatelliteDamage)
    .optional()
    .describe('UNOSAT building-damage analyses for this event (same hazard, image within 30 days of the start, a district in common). Analyses of one area on different days overlap: do not add them up'),
  floodExtents: z
    .array(FloodExtent)
    .optional()
    .describe('UNOSAT water and mudflow areas for this event, matched like satelliteDamage. Outlines: GET /emergencies/{slug}/flood-extents.geojson'),
}).meta({ id: 'EmergencyDetail' });

export const GridRow = z
  .object({
    districtPcode: Pcode,
    districtName: z.string(),
    provinceName: z.string(),
    families: count,
    homesDestroyed: count,
    homesDamaged: count,
    cells: z.array(Cell),
    missingPct: z.number().int().min(0).max(100),
    deliveredPct: z.number().int().min(0).max(100),
    orgCount: z.number().int(),
  })
  .meta({ id: 'GridRow' });

export const GridResponse = z
  .object({ items: z.array(Item), rows: z.array(GridRow), totals: z.array(Cell) })
  .meta({ id: 'GridResponse' });

export const DistributionLine = z.object({ itemCode: z.string(), quantity: quantity });

/** People reached (totals only, never names). */
export const Reached = z
  .object({
    families: z.number().int(),
    women: z.number().int().nullable(),
    men: z.number().int().nullable(),
    girls: z.number().int().nullable(),
    boys: z.number().int().nullable(),
    femaleHeadedFamilies: z.number().int().nullable(),
    peopleWithDisabilities: z.number().int().nullable(),
  })
  .meta({ id: 'Reached' });

export const DistributionPublic = z
  .object({
    id: Uuid,
    reference: z.string(),
    org: OrgRef,
    districtPcode: Pcode,
    districtName: z.string(),
    place: PlaceRef.nullable(),
    deliveredOn: IsoDate,
    householdsReached: z.number().int(),
    lines: z.array(DistributionLine),
    level: VerificationLevel,
    status: DistributionStatus,
    hasPhoto: z.boolean(),
    hasSignedList: z.boolean(),
    recordedAt: IsoDateTime,
    reached: Reached,
    withdrawnReason: z.string().nullable(),
    beingChecked: z.boolean(),
  })
  .meta({ id: 'DistributionPublic' });

export const HistoryEntry = z.object({
  at: IsoDateTime,
  action: z.enum([
    'submitted', 'edited', 'verified', 'flagged', 'rejected', 'level_changed', 'withdrawn', 'sent_for_approval', 'approved',
    'correction_proposed', 'correction_accepted', 'correction_declined', 'replied', 'asked', 'evidence_added',
  ]),
  by: z.string(),
  note: z.string().nullable(),
  changes: z.array(z.object({ field: z.string(), from: z.unknown(), to: z.unknown() })),
});

export const ProposedCorrection = z.object({
  id: Uuid,
  itemCode: z.string(),
  field: z.enum(['quantity', 'householdsReached']),
  from: z.number().int(),
  to: z.number().int(),
  by: z.string(),
  note: z.string().nullable(),
  at: IsoDateTime,
});

export const Gps = z.object({ lon: z.number(), lat: z.number(), accuracyM: z.number() }).meta({ id: 'Gps' });

export const DistributionPrivate = DistributionPublic.extend({
  clientId: Uuid,
  emergencySlug: z.string(),
  note: z.string().nullable(),
  photoUploadIds: z.array(Uuid),
  signedListUploadId: Uuid.nullable(),
  gps: Gps.nullable(),
  recordedBy: z.object({ id: Uuid.nullable(), name: z.string() }),
  history: z.array(HistoryEntry),
  flagReason: z.string().nullable(),
  linePledges: z.array(z.object({ itemCode: z.string(), quantity: quantity, pledgeId: Uuid.nullable() })),
  version: z.number().int(),
  proposedCorrection: ProposedCorrection.nullable(),
  replies: z.array(z.object({ at: IsoDateTime, by: z.string(), org: z.string(), message: z.string() })),
  recordedOffline: z.boolean(),
  recordedVia: z.enum(['web', 'ios', 'android', 'bulk']).nullable(),
  publicAt: IsoDateTime.nullable().describe('When the entry became public: received, or approved by the organisation manager; null while pending approval'),
  photos: z.array(
    z.object({ id: Uuid, gpsInsideDistrict: z.boolean().nullable(), takenAt: IsoDateTime.nullable(), gpsSource: z.enum(['exif', 'device', 'client']).nullable() }),
  ),
  receivedAt: IsoDateTime.describe('When the server received the entry'),
  clockSkew: z
    .boolean()
    .describe('The device clock was more than 5 minutes ahead of the server when the entry was sent; recordedAt was set to receivedAt'),
  deviceRecordedAt: IsoDateTime.nullable().describe('The time the device sent, kept only when it was later than receivedAt (recordedAt was then set to receivedAt)'),
}).meta({ id: 'DistributionPrivate' });

export const QueueEntry = DistributionPrivate.extend({
  checks: z.object({
    gpsInsideDistrict: z.boolean().nullable(),
    gpsSource: z.enum(['exif', 'device', 'client']).nullable().describe('Source of the strongest photo position: exif and device count for level 2, client is self-reported'),
    overNeed: z.boolean(),
    duplicateOf: Uuid.nullable(),
    photoCount: z.number().int(),
    clockSkew: z.boolean().describe('The device clock was more than 5 minutes ahead: recordedAt is the receive time, deviceRecordedAt what the device said'),
  }),
}).meta({ id: 'QueueEntry' });

export const PledgePublic = z
  .object({
    id: Uuid,
    reference: z.string().describe('PL-YY-NNNNNN'),
    org: OrgRef,
    emergencySlug: z.string(),
    districtPcode: Pcode,
    districtName: z.string(),
    place: PlaceRef.nullable(),
    itemCode: z.string(),
    quantity: quantity,
    remaining: count,
    expectedBy: IsoDate.nullable(),
    status: PledgeStatus,
    createdAt: IsoDateTime,
    fundedBy: z.string().nullable(),
    publicNote: z.string().nullable(),
    delivered: count,
    withdrawnReason: z.string().nullable().describe('Public reason given when the promise was withdrawn'),
  })
  .meta({ id: 'PledgePublic' });

export const Activity = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('distribution'), at: IsoDateTime, distribution: DistributionPublic }),
    z.object({ kind: z.literal('pledge'), at: IsoDateTime, pledge: PledgePublic }),
    z.object({ kind: z.literal('verification'), at: IsoDateTime, distributionId: Uuid, reference: z.string(), level: VerificationLevel, org: OrgRef }),
  ])
  .meta({ id: 'Activity' });

export const ItemAmount = z.object({ itemCode: z.string(), delivered: count, promised: count });

export const DistrictInEmergency = z
  .object({
    emergency: z.object({ slug: z.string(), title: z.string() }),
    district: z.object({
      pcode: Pcode,
      name: z.string(),
      nameLocal: z.string(),
      provinceName: z.string(),
      population: z.number().int(),
      households: z.number().int().nullable(),
    }),
    figures: Figures,
    cells: z.array(Cell),
    missingPct: z.number().int(),
    deliveredPct: z.number().int(),
    places: z.array(
      PlaceRef.extend({
        cells: z.array(PlaceCell),
        lastDeliveryOn: IsoDate.nullable(),
        lastDelivery: z.object({ on: IsoDate, itemCode: z.string(), quantity: count }).nullable(),
        families: count,
        missingPct: z.number().int(),
        deliveredPct: z.number().int(),
        access: z.string().nullable(),
      }),
    ),
    organisations: z.array(
      OrgRef.extend({ delivered: count, pledgedOpen: count, items: z.array(z.string()), householdsReached: count, byItem: z.array(ItemAmount) }),
    ),
    distributions: z.array(DistributionPublic),
    pledges: z.array(PledgePublic),
    reachedTotals: Reached.describe(
      'People reached in the district over counted deliveries. Group counts are published only here, as district totals, and are null when under 5 or not reported',
    ),
  })
  .meta({ id: 'DistrictInEmergency' });

export const LevelMix = z
  .object({ 1: z.number().int(), 2: z.number().int(), 3: z.number().int(), 4: z.number().int() })
  .meta({ id: 'LevelMix', description: 'Counted distributions per verification level' });

export const EmergencyOrganisation = OrgRef.extend({
  delivered: z.array(Cell),
  pledgedOpen: count,
  distributions: z.number().int(),
  familiesReached: count,
  districts: z.array(z.string()),
  levelMix: LevelMix,
  typicalLevel: VerificationLevel.nullable(),
  lastEntryAt: IsoDateTime.nullable(),
}).meta({ id: 'EmergencyOrganisation' });

export const IncidentYear = z.object({ year: z.number().int(), hazard: Hazard, count: z.number().int(), deaths: count, housesDestroyed: count });
export const IncidentRecord = z.object({
  date: IsoDate,
  hazard: Hazard,
  killed: count,
  injured: count,
  families: count,
  homesDestroyed: count,
  homesDamaged: count,
});

export const DistrictProfile = z
  .object({
    pcode: Pcode,
    name: z.string(),
    nameLocal: z.string(),
    provinceName: z.string(),
    provincePcode: ProvincePcode,
    population: z.number().int(),
    households: z.number().int().nullable(),
    femaleHeadedHouseholds: z.number().int().nullable(),
    emergencies: z.array(EmergencySummary),
    incidentHistory: z.array(IncidentYear),
    baseline: z.object({
      childrenUnder18: z.number().int().nullable(),
      women18to59: z.number().int().nullable(),
      men18to59: z.number().int().nullable(),
      people60plus: z.number().int().nullable(),
      householdsOldBoundary: z.number().int().nullable(),
      femaleHeadedHouseholds: z.number().int().nullable(),
      peopleWithDisabilities: z.number().int().nullable(),
      childrenUnder5: z.number().int().nullable(),
    }),
    baselineSources: z.record(z.string(), z.object({ source: z.string(), year: z.number().int(), note: z.string().nullable() })),
    incidents: z.array(IncidentRecord),
    centre: z.object({ lon: z.number(), lat: z.number() }).nullable(),
    needs: DistrictNeeds.nullable().optional().describe('People in need and severity (Humanitarian Needs 2026, JIAF); null when the source has no figure'),
    facilities: DistrictFacilities.nullable().optional().describe('Health facilities and schools mapped in OpenStreetMap; null when not loaded'),
    presence: DistrictPresence.nullable().optional().describe('Organisations that reported operational presence here (OCHA 3W, 2024 on); null when not loaded'),
  })
  .meta({ id: 'DistrictProfile' });

export const OrgListRow = OrgRef.extend({
  provinces: z.array(z.string()),
  sectors: z.array(z.string()),
  lastYear: z.number().int().nullable(),
}).meta({ id: 'OrgListRow' });

export const OrgProfile = OrgRef.extend({
  website: z.string().nullable(),
  registrationNo: z.string().nullable(),
  hqProvince: z.string().nullable(),
  joinedAt: IsoDateTime.nullable(),
  provinces: z.array(z.string()),
  sectors: z.array(z.string()),
  emergencies: z.array(
    z.object({
      slug: z.string(),
      title: z.string(),
      delivered: z.array(Cell),
      pledgedOpen: count,
      distributions: z.number().int(),
      levelMix: z.object({ 1: z.number().int(), 2: z.number().int(), 3: z.number().int(), 4: z.number().int() }),
      householdsReached: count,
    }),
  ),
  recent: z.array(DistributionPublic),
  funding: z.object({ receivedUsd: z.number().int(), flows: z.number().int() }),
  firstYear: z.number().int().nullable(),
  lastYear: z.number().int().nullable(),
  familiesReached: count,
  familiesReachedByDay: z.array(z.object({ date: IsoDate, families: count })),
  promises: z.object({
    open: z.array(PledgePublic),
    past: z.array(PledgePublic.extend({ fulfilledOn: IsoDate.nullable(), onTime: z.boolean().nullable() })),
  }),
  onTimeRate: z.number().int().nullable(),
  corrections: z.number().int(),
  contactEmail: z.string().nullable(),
  foundedYear: z.number().int().nullable(),
  districts: z.array(z.object({ pcode: Pcode, name: z.string(), familiesReached: count })),
  presence: OrgPresence.nullable().optional().describe('Districts and sectors where the organisation reported operational presence (OCHA 3W, 2024 on); null when it reported none'),
}).meta({ id: 'OrgProfile' });

export const FundingFlow = z.object({
  id: z.string(),
  date: IsoDate.nullable(),
  donor: z.string(),
  recipient: z.string(),
  amountUsd: z.number().int(),
  status: z.string(),
  sectors: z.array(z.string()),
  boundary: z
    .string()
    .nullable()
    .describe("FTS boundary: 'incoming' (into Afghanistan) is counted in fundedUsd; 'internal' moves money already counted, so it is listed but not added"),
});

export const FundingView = z
  .object({
    emergency: z.object({ slug: z.string(), title: z.string() }),
    requiredUsd: z.number().int().nullable(),
    fundedUsd: z.number().int(),
    byItem: z.array(
      z.object({
        itemCode: z.string(),
        missing: count,
        unitCostUsdCents: z.number().int().nullable(),
        missingValueUsd: z.number().int().nullable(),
        promisedValueUsd: z.number().int().nullable(),
      }),
    ),
    flows: z.array(FundingFlow),
    donors: z.array(z.object({ donor: z.string(), amountUsd: z.number().int() })),
    countryByYear: z.array(z.object({ year: z.number().int(), fundedUsd: z.number().int(), flows: z.number().int() })),
  })
  .meta({ id: 'FundingView' });

export const Meta = z
  .object({
    demoData: z.boolean(),
    dataAsOf: IsoDateTime,
    version: z.string(),
    asOf: IsoDate.describe("The application's today in Kabul (YYYY-MM-DD). In demo mode it is the pinned demo date; show 'today', 'overdue', 'due soon' and day N against it"),
    demoClock: z.boolean().describe('True when asOf is pinned to a demo date rather than the real date'),
    maxUploadMb: z.number().int().describe('Largest evidence file this deployment accepts, in MB (8 unless the host allows less)'),
  })
  .meta({ id: 'Meta' });

export const User = z
  .object({
    id: Uuid,
    email: z.string(),
    name: z.string(),
    phone: z.string().nullable(),
    role: Role,
    orgId: Uuid.nullable(),
    createdAt: IsoDateTime,
    jobTitle: z.string().nullable(),
  })
  .meta({ id: 'User' });

export const Session = z
  .object({ accessToken: z.string(), refreshToken: z.string(), expiresIn: z.number().int(), user: User, org: OrgRef.nullable() })
  .meta({ id: 'Session' });

export const CodeRequired = z
  .object({ status: z.literal('code_required'), challengeId: Uuid, sentTo: z.string(), devCode: z.string().optional() })
  .meta({ id: 'CodeRequired' });

/** The applicant's own pending claim (decision 1). */
export const ClaimRef = z
  .object({
    id: Uuid,
    kind: z.enum(['new', 'existing']).describe('new: a new organisation; existing: a listed organisation the applicant asked to administer'),
    status: z.literal('pending'),
    orgName: z.string(),
    createdAt: IsoDateTime,
  })
  .meta({ id: 'ClaimRef' });

export const MeResponse = z
  .object({
    user: User,
    org: OrgRef.nullable(),
    permissions: z.array(z.string()),
    claim: ClaimRef.nullable().describe('Role applicant: the application a coordinator has not decided yet'),
    signIn: z
      .object({
        password: z.boolean().describe('The account has a password (accounts made with Google have none until one is set with "Forgot password")'),
        google: z.boolean().describe('A Google account is linked'),
      })
      .describe('How this account can sign in (added 2026-11-21)'),
  })
  .meta({ id: 'Me' });

export const JoinStarted = z
  .object({
    status: z.literal('code_sent'),
    joinId: Uuid,
    sentTo: z.string(),
    devCode: z.string().optional().describe('Development only, with AUTH_EXPOSE_DEV_CODES=true'),
  })
  .meta({ id: 'JoinStarted' });

/** `POST /auth/google` (2026-11-21): a session, or the start of a join whose mailbox Google proved. */
export const GoogleSignInResult = z
  .discriminatedUnion('status', [
    z.object({ status: z.literal('signed_in'), session: Session }),
    z.object({
      status: z.literal('join_required'),
      joinToken: z.string().describe('One-time token for POST /auth/join/google; keep it server-side (the web keeps it in an httpOnly cookie)'),
      email: z.string().describe('The address Google confirmed; the account will have it'),
      name: z.string().nullable().describe('The name Google sent, to prefill the form'),
      expiresIn: z.number().int().describe('Seconds until joinToken expires'),
    }),
  ])
  .meta({ id: 'GoogleSignInResult' });

/** Fields of an application a coordinator can accept into the organisation record. */
export const ClaimField = z.enum(['name', 'acronym', 'type', 'registrationNo', 'website', 'contactName', 'provinces', 'networks', 'clusters', 'publicEmail']);

export const OrgClaim = z
  .object({
    id: Uuid,
    kind: z.enum(['new', 'existing']),
    status: z.literal('pending'),
    createdAt: IsoDateTime,
    applicant: z.object({ id: Uuid, name: z.string(), email: z.string(), jobTitle: z.string().nullable(), phone: z.string().nullable() }),
    proposed: z.object({
      name: z.string(),
      acronym: z.string().nullable(),
      type: z.string(),
      registrationNo: z.string().nullable(),
      website: z.string().nullable(),
      contactName: z.string(),
      provinces: z.array(z.string()),
      networks: z.array(z.string()),
      clusters: z.array(z.string()),
      publicEmail: z.string().nullable(),
    }),
    registry: z
      .object({
        id: Uuid,
        slug: z.string(),
        name: z.string(),
        acronym: z.string().nullable(),
        type: z.string(),
        status: z.string(),
        registrationNo: z.string().nullable(),
        website: z.string().nullable(),
        contactName: z.string().nullable(),
        provinces: z.array(z.string()),
        networks: z.array(z.string()),
        clusters: z.array(z.string()),
        publicEmail: z.string().nullable(),
      })
      .describe('The organisation record as it is now (for a new organisation: the pending record created from the application)'),
  })
  .meta({ id: 'OrgClaim' });

export const ItemsResponse = z.object({ items: z.array(Item) });
export const EmergencyList = z.object({ items: z.array(EmergencySummary) });
export const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });

const TopGap = z.object({ itemCode: z.string(), missing: count }).nullable();
export const SearchResponse = z.object({
  emergencies: z.array(EmergencySummary),
  districts: z.array(
    z.object({ pcode: Pcode, name: z.string(), provinceName: z.string(), families: count, topGap: TopGap, emergencySlug: z.string().nullable() }),
  ),
  places: z.array(PlaceRef.extend({ families: count, topGap: TopGap, districtName: z.string(), emergencySlug: z.string().nullable() })),
  organisations: z.array(OrgRef),
});

export const ProvincesResponse = z.object({ items: z.array(z.object({ pcode: ProvincePcode, name: z.string(), nameLocal: z.string() })) });
export const DistrictsResponse = z.object({
  items: z.array(
    z.object({
      pcode: Pcode,
      name: z.string(),
      nameLocal: z.string(),
      provincePcode: ProvincePcode,
      provinceName: z.string(),
      population: z.number().int(),
      households: z.number().int().nullable(),
      centreLon: z.number().nullable(),
      centreLat: z.number().nullable(),
    }),
  ),
});

export const GeoJson = z
  .object({ type: z.literal('FeatureCollection'), features: z.array(z.object({ type: z.literal('Feature'), properties: z.record(z.string(), z.unknown()), geometry: z.unknown() })) })
  .meta({ id: 'FeatureCollection' });

export const ExportsList = z.object({
  items: z.array(
    z.object({
      dataset: z.string(),
      title: z.string(),
      description: z.string(),
      formats: z.array(z.enum(['csv', 'json', 'geojson'])),
      rows: z.number().int(),
      updatedAt: IsoDateTime,
      licence: z.string(),
      source: z.string(),
      url: z.string(),
    }),
  ),
});

export const AssessmentRequestStatus = z.enum(['open', 'done', 'cancelled']).meta({ id: 'AssessmentRequestStatus' });
export const AssessmentRequest = z
  .object({
    id: Uuid,
    emergencySlug: z.string(),
    districtPcode: Pcode,
    districtName: z.string(),
    place: PlaceRef.nullable(),
    org: OrgRef,
    note: z.string().nullable(),
    dueOn: IsoDate.nullable(),
    status: AssessmentRequestStatus,
    requestedBy: z.object({ name: z.string(), org: OrgRef.nullable() }),
    requestedAt: IsoDateTime,
    assessmentId: Uuid.nullable(),
    doneAt: IsoDateTime.nullable(),
  })
  .meta({ id: 'AssessmentRequest' });

export const WorkspaceSummary = z
  .object({
    org: OrgRef,
    emergency: z.object({ slug: z.string(), title: z.string(), status: EmergencyStatus }).nullable(),
    emergencies: z.array(z.object({ slug: z.string(), title: z.string(), status: EmergencyStatus })),
    delivered: z.array(Cell),
    pledgedOpen: z.array(Cell),
    toVerify: z.number().int(),
    flagged: z.number().int(),
    drafts: z.number().int(),
    recent: z.array(DistributionPublic),
    gapsNearYou: z.array(z.object({ districtPcode: Pcode, districtName: z.string(), itemCode: z.string(), missing: count })),
    householdsReached: count,
    entries: z.number().int(),
    openPledges: z.object({ count: z.number().int(), quantity: count, remaining: count }),
    feedback: z.array(
      z.object({
        distributionId: Uuid,
        reference: z.string(),
        kind: z.enum(['verified', 'flagged', 'correction', 'question', 'rejected']),
        note: z.string().nullable(),
        at: IsoDateTime,
        by: z.string(),
      }),
    ),
    promisesDue: z.array(PledgePublic),
    assessmentRequests: z.array(AssessmentRequest).describe('Open requests for a rapid assessment, oldest first'),
  })
  .meta({ id: 'WorkspaceSummary' });

export const UploadResult = z.object({
  id: Uuid,
  kind: z.enum(['photo', 'signed_list']),
  gpsInsideDistrict: z.boolean().nullable(),
  gpsSource: z.enum(['exif', 'device', 'client']).nullable().describe('Where the position came from; only exif and device count for level 2'),
});

export const AssessmentStatus = z.enum(['in_review', 'accepted', 'sent_back']).meta({ id: 'AssessmentStatus' });

export const Assessment = z
  .object({
    id: Uuid,
    clientId: Uuid,
    emergencySlug: z.string(),
    districtPcode: Pcode,
    districtName: z.string(),
    place: PlaceRef.nullable(),
    org: OrgRef,
    assessedOn: IsoDate,
    families: count,
    people: count.nullable(),
    homesDestroyed: count,
    homesDamaged: count,
    killed: count.nullable(),
    injured: count.nullable(),
    priorityNeeds: z.array(z.string()),
    note: z.string().nullable(),
    gps: Gps.nullable(),
    status: AssessmentStatus,
    submittedAt: IsoDateTime,
    decidedAt: IsoDateTime.nullable(),
    current: Figures,
    method: z.enum(['observed', 'elder_or_shura', 'phone', 'walk_through']).nullable(),
    access: z.enum(['truck', 'small_car', 'on_foot', 'cut_off']).nullable(),
    confidence: z.enum(['low', 'medium', 'high']).nullable(),
    familiesChange: z.number().int(),
    reviewerNote: z.string().nullable(),
    villages: z.array(
      z.object({ place: PlaceRef.nullable(), name: z.string(), families: count, homesDestroyed: count, homesDamaged: count }),
    ),
    needPreview: z.array(z.object({ itemCode: z.string(), before: count, after: count })),
    familiesBefore: count.nullable(),
    familiesWithoutShelter: count.nullable(),
    photos: z.array(z.object({ id: Uuid, gpsInsideDistrict: z.boolean().nullable(), takenAt: IsoDateTime.nullable() })),
    requestId: Uuid.nullable(),
    editedBy: z.string().nullable(),
    editedAt: IsoDateTime.nullable(),
    edits: z.array(z.object({ field: z.string(), from: z.unknown(), to: z.unknown(), at: IsoDateTime, by: z.string() })),
  })
  .meta({ id: 'AssessmentRow' });

export const AcceptAssessmentResponse = z.object({ assessment: Assessment, row: GridRow });

export const BulkValidateResponse = z.object({
  uploadId: Uuid,
  rows: z.number().int(),
  valid: z.number().int(),
  errors: z.array(z.object({ row: z.number().int(), field: z.string(), message: z.string() })),
  preview: z.array(z.record(z.string(), z.unknown())),
});
export const BulkCommitResponse = z.object({
  created: z.number().int(),
  skippedDuplicates: z.number().int(),
  // DB-23 (2026-11-20): which file rows became records, which were skipped as duplicates, and which failed at commit.
  createdRows: z.array(z.number().int()),
  skippedRows: z.array(z.number().int()),
  failedRows: z.array(z.object({ row: z.number().int(), message: z.string() })),
});

export const RegistryRow = OrgRef.extend({
  members: z.number().int(),
  joinedAt: IsoDateTime.nullable(),
  lastActivityAt: IsoDateTime.nullable(),
  provinces: z.array(z.string()),
  sectors: z.array(z.string()),
  registrationNo: z.string().nullable(),
  website: z.string().nullable(),
  contactName: z.string().nullable(),
  appliedAt: IsoDateTime,
  reportingQualityPct: z.number().int().nullable(),
  aliases: z.array(z.string()),
  contactEmail: z.string().nullable(),
  networks: z.array(z.string()),
  clusters: z.array(z.string()),
  statusNote: z.string().nullable(),
}).meta({ id: 'RegistryRow' });

export const NotificationsResponse = z.object({
  items: z.array(
    z.object({ id: Uuid, at: IsoDateTime, kind: z.string(), title: z.string(), body: z.string(), link: z.string().nullable(), read: z.boolean() }),
  ),
});

export const SyncResponse = z
  .object({
    meta: Meta,
    items: z.array(Item),
    emergency: EmergencySummary,
    districts: z.array(GridRow),
    places: z.array(PlaceRef),
    removedPlaceIds: z.array(Uuid),
    myPledges: z.array(PledgePublic),
    placeFigures: z
      .array(
        z.object({
          placeId: Uuid,
          districtPcode: Pcode,
          families: count,
          figures: Figures.nullable(),
          cells: z.array(PlaceCell),
          missingPct: z.number().int(),
          deliveredPct: z.number().int(),
        }),
      )
      .describe('Per-village figures and cells (villages with figures or deliveries); own promises are in myPledges'),
    assessmentRequests: z.array(AssessmentRequest).describe('Open requests for the organisation in this emergency (empty for coordinators)'),
    serverTime: IsoDateTime,
  })
  .meta({ id: 'SyncResponse' });

// ---------------------------------------------------------------------------
// Request bodies (unknown fields rejected) and queries
// ---------------------------------------------------------------------------

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const password = z.string().min(12, 'Use at least 12 characters').max(200);
const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);
const GpsInput = z.strictObject({ lon, lat, accuracyM: z.number().min(0).max(100_000) });
const NewPlaceInput = z
  .strictObject({ name: z.string().trim().min(1).max(120), lon: lon.nullish(), lat: lat.nullish() })
  .refine((p) => (p.lon == null) === (p.lat == null), { message: 'Give both lon and lat, or neither', path: ['lon'] });

export const LoginInput = z.strictObject({ email, password: z.string().min(1).max(200) });
export const ClientKind = z.enum(['web', 'ios', 'android']);
export const VerifyCodeInput = z.strictObject({
  challengeId: Uuid,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  client: ClientKind.nullish(),
  device: z.string().trim().max(120).nullish(),
});
export const ResendInput = z.strictObject({ challengeId: Uuid });
export const RefreshInput = z.strictObject({ refreshToken: z.string().min(20).max(200) });
export const JoinInput = z.strictObject({
  orgName: z.string().trim().min(2).max(200),
  acronym: z.string().trim().max(40).nullish(),
  orgType: OrgType.exclude(['coordination']),
  registrationNo: z.string().trim().max(80).nullish(),
  website: z.url({ protocol: /^https?$/ }).max(300).nullish(),
  contactName: z.string().trim().min(2).max(120),
  email,
  password,
  provinces: z.array(ProvincePcode).min(1).max(34),
  existingOrgId: Uuid.nullish(),
  jobTitle: z.string().trim().max(120).nullish(),
  phone: z.string().trim().max(40).nullish(),
  networks: z.array(z.enum(['ACBAR', 'ANCB', 'AWN', 'other'])).max(4).nullish(),
  clusters: z.array(z.string().trim().min(1).max(80)).max(20).nullish(),
  publicEmail: email.nullish().describe('Public contact address of the organisation (optional; never the sign-in address)'),
});
export const JoinResendInput = z.strictObject({ joinId: Uuid });
export const GoogleSignInInput = z.strictObject({
  idToken: z
    .string()
    .max(4096)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, 'Not an ID token'),
  nonce: z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/, 'Not a nonce').describe('The nonce sent with the authorization request'),
  client: ClientKind.nullish(),
  device: z.string().trim().max(120).nullish(),
});
export const JoinVerifyInput = z.strictObject({
  joinId: Uuid,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  device: z.string().trim().max(120).nullish(),
});
/** Join with the mailbox Google proved: the JoinInput fields without email and password, plus the token. */
export const GoogleJoinInput = JoinInput.omit({ email: true, password: true }).extend({
  joinToken: z.string().min(40).max(200).regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{20,}$/, 'Not a join token'),
  device: z.string().trim().max(120).nullish(),
});
export const ApproveClaimInput = z.strictObject({
  acceptedFields: z.array(ClaimField).max(10).nullish().describe('Existing organisations: the proposed fields to copy into the record (default none)'),
  note: z.string().trim().max(500).nullish(),
});
export const RejectClaimInput = z.strictObject({ reason: z.string().trim().min(3).max(500) });
export const OrgProfileInput = z.strictObject({ publicEmail: email.nullable() }).meta({ id: 'OrgProfile' });
export const ForgotInput = z.strictObject({ email });
export const ResetInput = z.strictObject({ token: z.string().min(20).max(200), password });
export const PatchMeInput = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().max(40).nullish(),
    jobTitle: z.string().trim().max(120).nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export const ChangePasswordInput = z.strictObject({ currentPassword: z.string().min(1).max(200), newPassword: password });

export const PledgeInput = z.strictObject({
  clientId: Uuid,
  emergencySlug: Slug,
  districtPcode: Pcode,
  placeId: Uuid.nullish(),
  lines: z.array(z.strictObject({ itemCode: ItemCode, quantity, placeId: Uuid.nullish() })).min(1).max(20),
  expectedBy: IsoDate.nullish(),
  force: z.boolean().nullish(),
  reason: z.string().trim().min(3).max(500).nullish(),
  fundedBy: z.string().trim().max(200).nullish(),
  publicNote: z.string().trim().max(300).nullish(),
  status: z.enum(['draft', 'open']).nullish(),
});
export const PatchPledgeInput = z
  .strictObject({
    quantity: quantity.optional(),
    expectedBy: IsoDate.nullish(),
    status: z.literal('withdrawn').optional(),
    force: z.boolean().nullish(),
    reason: z.string().trim().min(3).max(500).nullish(),
    fundedBy: z.string().trim().max(200).nullish(),
    publicNote: z.string().trim().max(300).nullish(),
  })
  .refine(
    (v) => v.quantity !== undefined || v.expectedBy !== undefined || v.status !== undefined || v.fundedBy !== undefined || v.publicNote !== undefined,
    { message: 'Nothing to change' },
  );
export const PublishPledgeInput = z.strictObject({ force: z.boolean().nullish(), reason: z.string().trim().min(3).max(500).nullish() });

const DistributionLineInput = z.strictObject({ itemCode: ItemCode, quantity, pledgeId: Uuid.nullish() });
const people = z.number().int().min(0).max(10_000_000).nullish();
const ReachedInput = z.strictObject({
  families: z.number().int().min(1).max(1_000_000),
  women: people,
  men: people,
  girls: people,
  boys: people,
  femaleHeadedFamilies: people,
  peopleWithDisabilities: people,
});

const distributionFields = {
  clientId: Uuid,
  emergencySlug: Slug,
  districtPcode: Pcode,
  placeId: Uuid.nullish(),
  newPlace: NewPlaceInput.nullish(),
  deliveredOn: IsoDate,
  householdsReached: z.number().int().min(1).max(1_000_000),
  lines: z.array(DistributionLineInput).min(1).max(10),
  photoUploadIds: z.array(Uuid).max(6).nullish(),
  signedListUploadId: Uuid.nullish(),
  gps: GpsInput.nullish(),
  note: z.string().max(500).nullish(),
  recordedOffline: z.boolean().nullish(),
  recordedAt: IsoDateTime.nullish(),
  confirmDuplicate: z.boolean().nullish(),
  reached: ReachedInput.nullish(),
  submitForApproval: z.boolean().nullish(),
  recordedVia: z.enum(['web', 'ios', 'android']).nullish(),
  confirmDistinctPlace: z
    .boolean()
    .nullish()
    .describe('"They are different villages": keep the entry at placeId even though coordination merged that village; coordinators are told'),
};

export const DistributionInput = z
  .strictObject({ ...distributionFields, householdsReached: distributionFields.householdsReached.optional() })
  .refine((v) => !(v.placeId && v.newPlace), { message: 'Give placeId or newPlace, not both', path: ['newPlace'] })
  .refine((v) => v.householdsReached !== undefined || v.reached != null, { message: 'Give householdsReached or reached.families', path: ['householdsReached'] })
  .refine((v) => v.householdsReached === undefined || v.reached == null || v.reached.families === v.householdsReached, {
    message: 'householdsReached must equal reached.families',
    path: ['reached', 'families'],
  })
  .meta({ id: 'DistributionInput' });

export const PatchDistributionInput = z
  .strictObject({
    clientId: Uuid.optional().describe('Send the same value when you retry; the edit is made once (or use the Idempotency-Key header)'),
    districtPcode: Pcode.optional(),
    placeId: Uuid.nullish(),
    newPlace: NewPlaceInput.nullish(),
    deliveredOn: IsoDate.optional(),
    householdsReached: z.number().int().min(1).max(1_000_000).optional(),
    lines: z.array(DistributionLineInput).min(1).max(10).optional(),
    photoUploadIds: z.array(Uuid).max(6).nullish(),
    signedListUploadId: Uuid.nullish(),
    gps: GpsInput.nullish(),
    note: z.string().max(500).nullish(),
    confirmDuplicate: z.boolean().nullish(),
    confirmDistinctPlace: z.boolean().nullish(),
    reached: ReachedInput.nullish(),
    version: z.number().int().min(1).optional(),
  })
  .refine((v) => !(v.placeId && v.newPlace), { message: 'Give placeId or newPlace, not both', path: ['newPlace'] })
  .refine((v) => v.householdsReached === undefined || v.reached == null || v.reached.families === v.householdsReached, {
    message: 'householdsReached must equal reached.families',
    path: ['reached', 'families'],
  });

export const PlaceInput = z
  .strictObject({ clientId: Uuid, districtPcode: Pcode, name: z.string().trim().min(1).max(120), lon: lon.nullish(), lat: lat.nullish() })
  .refine((p) => (p.lon == null) === (p.lat == null), { message: 'Give both lon and lat, or neither', path: ['lon'] });

export const AssessmentInput = z
  .strictObject({
    clientId: Uuid,
    emergencySlug: Slug,
    districtPcode: Pcode,
    placeId: Uuid.nullish(),
    newPlace: NewPlaceInput.nullish(),
    assessedOn: IsoDate,
    families: count,
    people: count.nullish(),
    homesDestroyed: count,
    homesDamaged: count,
    killed: count.nullish(),
    injured: count.nullish(),
    priorityNeeds: z.array(ItemCode).max(13),
    note: z.string().max(1000).nullish(),
    gps: GpsInput.nullish(),
    access: z.enum(['truck', 'small_car', 'on_foot', 'cut_off']).nullish(),
    method: z.enum(['observed', 'elder_or_shura', 'phone', 'walk_through']).nullish(),
    confidence: z.enum(['low', 'medium', 'high']).nullish(),
    villages: z
      .array(
        z
          .strictObject({ placeId: Uuid.nullish(), newPlace: NewPlaceInput.nullish(), families: count, homesDestroyed: count, homesDamaged: count })
          .refine((v) => !!v.placeId !== !!v.newPlace, { message: 'Give placeId or newPlace', path: ['placeId'] }),
      )
      .max(50)
      .nullish(),
    familiesBefore: count.nullish(),
    familiesWithoutShelter: count.nullish(),
    photoUploadIds: z.array(Uuid).max(10).nullish(),
    requestId: Uuid.nullish(),
  })
  .refine((v) => !(v.placeId && v.newPlace), { message: 'Give placeId or newPlace, not both', path: ['newPlace'] })
  .refine((v) => v.familiesWithoutShelter == null || v.familiesWithoutShelter <= v.families, {
    message: 'Families without shelter cannot be more than the affected families.',
    path: ['familiesWithoutShelter'],
  });

/** Coordinator corrections before accepting (W-26); villages: figures of villages already listed. */
export const PatchAssessmentInput = z
  .strictObject({
    families: count.optional(),
    people: count.nullish(),
    homesDestroyed: count.optional(),
    homesDamaged: count.optional(),
    killed: count.nullish(),
    injured: count.nullish(),
    familiesBefore: count.nullish(),
    familiesWithoutShelter: count.nullish(),
    priorityNeeds: z.array(ItemCode).max(13).optional(),
    access: z.enum(['truck', 'small_car', 'on_foot', 'cut_off']).nullish(),
    method: z.enum(['observed', 'elder_or_shura', 'phone', 'walk_through']).nullish(),
    confidence: z.enum(['low', 'medium', 'high']).nullish(),
    villages: z
      .array(z.strictObject({ placeId: Uuid, families: count, homesDestroyed: count, homesDamaged: count }))
      .max(50)
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export const AcceptAssessmentInput = z.strictObject({ note: z.string().trim().max(1000).nullish() });
export const AssessmentRequestInput = z.strictObject({
  emergencySlug: Slug,
  districtPcode: Pcode,
  placeId: Uuid.nullish(),
  orgId: Uuid,
  note: z.string().trim().max(500).nullish(),
  dueOn: IsoDate.nullish(),
});

const FiguresInputShape = { killed: count, injured: count, families: count, people: count, homesDestroyed: count, homesDamaged: count };
export const FiguresInput = z.strictObject({ ...FiguresInputShape, source: z.string().trim().min(2).max(300) });

const emergencyFields = {
  title: z.string().trim().min(3).max(160),
  hazard: Hazard,
  startedOn: IsoDate,
  glide: z.string().trim().max(40).nullish(),
  usgsId: z.string().trim().max(40).nullish(),
  description: z.string().max(5000),
  districtPcodes: z.array(Pcode).min(1).max(120),
  epicentre: z.strictObject({ lon, lat }).nullish(),
  figures: z.strictObject(FiguresInputShape).nullish(),
  magnitude: z.number().min(0).max(10).nullish(),
  leadOrgId: Uuid.nullish(),
  damageSource: z.string().trim().max(300).nullish(),
  trackedItems: z.array(ItemCode).min(1).max(20).nullish(),
};
export const EmergencyInput = z.strictObject({ ...emergencyFields, status: z.enum(['draft', 'active']).nullish() });
export const PatchEmergencyInput = z
  .strictObject({
    title: emergencyFields.title.optional(),
    hazard: Hazard.optional(),
    startedOn: IsoDate.optional(),
    glide: emergencyFields.glide,
    usgsId: emergencyFields.usgsId,
    description: emergencyFields.description.optional(),
    districtPcodes: emergencyFields.districtPcodes.optional(),
    epicentre: emergencyFields.epicentre,
    figures: emergencyFields.figures,
    status: EmergencyStatus.optional(),
    magnitude: emergencyFields.magnitude,
    leadOrgId: emergencyFields.leadOrgId,
    damageSource: emergencyFields.damageSource,
    trackedItems: emergencyFields.trackedItems,
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });

export const VerifyDistributionInput = z.strictObject({
  thirdPartyConfirmed: z.boolean().nullish(),
  note: z.string().trim().max(500).nullish(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullish(),
});
export const WithdrawInput = z.strictObject({ reason: z.string().trim().min(10, 'Use at least 10 characters').max(300) });
export const ProposeCorrectionInput = z.strictObject({
  itemCode: ItemCode,
  field: z.enum(['quantity', 'householdsReached']),
  to: z.number().int().min(1).max(10_000_000),
  note: z.string().trim().max(500).nullish(),
});
/** Optional key of a retried write (AND-R-10); the Idempotency-Key header works the same. */
const RetryKey = Uuid.optional().describe('Send the same value when you retry; the change is made once (or use the Idempotency-Key header)');
export const CorrectionDecisionInput = z.strictObject({ reply: z.string().trim().min(1).max(1000).nullish(), clientId: RetryKey });
export const ReplyInput = z.strictObject({ message: z.string().trim().min(1).max(1000), clientId: RetryKey });
/** AND-R-9: evidence added to an entry after it was recorded (also when verified or the emergency is closed). */
export const AddEvidenceInput = z
  .strictObject({
    photoUploadIds: z.array(Uuid).max(6).optional(),
    signedListUploadId: Uuid.optional(),
  })
  .refine((v) => (v.photoUploadIds?.length ?? 0) > 0 || !!v.signedListUploadId, { message: 'Name at least one photo or a signed list.', path: ['photoUploadIds'] })
  .meta({ id: 'AddEvidenceInput' });
export const AskInput = z.strictObject({ question: z.string().trim().min(3).max(500) });
export const SendBackInput = z.strictObject({ questions: z.string().trim().min(3).max(1000) });
export const EmptyInput = z.strictObject({});

// Account deletion (2026-11-20; app stores require it)
export const DeletionRequestInput = z.strictObject({ reason: z.string().trim().min(1).max(1000).nullish() });
export const DeletionRequest = z
  .object({
    id: Uuid,
    status: z.enum(['pending', 'completed', 'cancelled']).describe('cancelled is reserved: no route sets it yet'),
    requestedAt: IsoDateTime,
    createdAt: IsoDateTime.describe('Same as requestedAt (kept for clients built before 2026-11-20)'),
    completedAt: IsoDateTime.nullable(),
  })
  .meta({ id: 'DeletionRequest' });
export const DeletionRequestAdminRow = DeletionRequest.extend({
  reason: z.string().nullable(),
  user: z.object({ id: Uuid, name: z.string(), email: z.string(), role: z.string(), orgId: Uuid.nullable(), orgName: z.string().nullable() }),
}).meta({ id: 'DeletionRequestAdminRow' });
export const ReasonInput = z.strictObject({ reason: z.string().trim().min(3).max(500) });
export const NoteInput = z.strictObject({ note: z.string().trim().max(500).nullish() });

const MonthDay = z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/, 'MM-DD');
const SeasonRule = z.strictObject({ from: MonthDay, to: MonthDay, needFactor: z.number().int().min(0).max(1000) });
const itemFields = {
  code: ItemCode,
  name: z.string().trim().min(1).max(120),
  shortName: z.string().trim().min(1).max(40),
  icon: ItemIcon,
  sector: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(40),
  needRule: NeedRule,
  needFactor: z.number().int().min(0).max(1000),
  standard: z.string().trim().max(300).nullish(),
  unitCostUsdCents: z.number().int().min(0).max(100_000_000).nullish(),
  inGrid: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  status: z.enum(['draft', 'approved']).optional(),
  season: z.array(SeasonRule).max(4).optional(),
};
export const ItemInput = z.strictObject(itemFields);
export const PatchItemInput = z
  .strictObject({
    name: itemFields.name.optional(),
    shortName: itemFields.shortName.optional(),
    needRule: NeedRule.optional(),
    needFactor: itemFields.needFactor.optional(),
    standard: itemFields.standard,
    unitCostUsdCents: itemFields.unitCostUsdCents,
    inGrid: z.boolean().optional(),
    status: z.enum(['draft', 'approved']).optional(),
    sortOrder: itemFields.sortOrder,
    season: itemFields.season,
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export const ItemChangeInput = z
  .strictObject({
    name: itemFields.name.optional(),
    shortName: itemFields.shortName.optional(),
    needRule: NeedRule.optional(),
    needFactor: itemFields.needFactor.optional(),
    standard: itemFields.standard,
    unitCostUsdCents: itemFields.unitCostUsdCents,
    inGrid: z.boolean().optional(),
    sortOrder: itemFields.sortOrder,
    season: itemFields.season,
    reason: z.string().trim().min(3).max(500),
  })
  .refine((v) => Object.keys(v).filter((k) => k !== 'reason').length > 0, { message: 'Nothing to change' });
export const ItemChange = z
  .object({
    id: Uuid,
    itemCode: z.string(),
    changes: z.record(z.string(), z.unknown()),
    reason: z.string(),
    status: z.enum(['proposed', 'approved', 'rejected']),
    proposedBy: z.object({ id: Uuid, name: z.string() }),
    decidedBy: z.object({ id: Uuid, name: z.string() }).nullable(),
    decisionNote: z.string().nullable(),
    createdAt: IsoDateTime,
    decidedAt: IsoDateTime.nullable(),
  })
  .meta({ id: 'ItemChange' });
export const ItemHistory = z.object({
  item: z.object({ code: z.string(), version: z.number().int() }),
  items: z.array(
    z.object({ version: z.number().int(), at: IsoDateTime, by: z.string(), changes: z.record(z.string(), z.unknown()), reason: z.string().nullable() }),
  ),
  proposals: z.array(ItemChange),
});
export const ItemChangesQuery = z.object({ status: z.enum(['proposed', 'approved', 'rejected', 'all']).default('proposed') });
export const OrgDuplicatePair = z
  .object({
    a: OrgRef.extend({ records: z.number().int().describe('members + distributions + pledges + assessments') }),
    b: OrgRef.extend({ records: z.number().int() }),
    similarityPct: z.number().int(),
    sameAcronym: z.boolean(),
  })
  .meta({ id: 'OrgDuplicatePair' });

export const NotificationsReadInput = z.union([
  z.strictObject({ ids: z.array(Uuid).min(1).max(200) }),
  z.strictObject({ all: z.literal(true) }),
]);
export const BulkCommitInput = z.strictObject({ uploadId: Uuid, readyOnly: z.boolean().nullish() });
export const NotificationChoice = z.enum(['immediate', 'daily', 'off']);
export const NotificationSettings = z
  .strictObject({
    correction_requested: NotificationChoice,
    pledge_due: NotificationChoice,
    level_changed: NotificationChoice,
    gap_changed: NotificationChoice,
    member_changed: NotificationChoice,
  })
  .meta({ id: 'NotificationSettings' });
export const InvitationInput = z.strictObject({
  email,
  name: z.string().trim().min(1).max(120),
  jobTitle: z.string().trim().max(120).nullish(),
  role: z.enum(['member', 'org_admin']),
});
export const AcceptInvitationInput = z.strictObject({ token: z.string().min(20).max(200), password, name: z.string().trim().min(1).max(120).nullish() });
export const PatchMemberInput = z
  .strictObject({ role: z.enum(['member', 'org_admin']).optional(), status: z.enum(['active', 'deactivated']).optional() })
  .refine((v) => v.role !== undefined || v.status !== undefined, { message: 'Nothing to change' });
export const RejectOrgInput = z.strictObject({ reason: z.string().trim().min(3).max(500) });
export const MergeOrgInput = z.strictObject({ intoId: Uuid });
export const OrgInvitationInput = z.strictObject({ orgName: z.string().trim().min(2).max(200), email });

export const OrgMember = z
  .object({
    id: Uuid,
    name: z.string(),
    email: z.string(),
    jobTitle: z.string().nullable(),
    role: z.enum(['member', 'org_admin']),
    status: z.enum(['active', 'invited', 'deactivated']),
    lastActiveAt: IsoDateTime.nullable(),
    invitedAt: IsoDateTime.nullable().describe('Invited rows: when the invitation was last sent'),
    invitationExpiresAt: IsoDateTime.nullable(),
  })
  .meta({ id: 'OrgMember' });
export const Invitation = z
  .object({
    id: Uuid,
    email: z.string(),
    name: z.string(),
    jobTitle: z.string().nullable(),
    role: z.enum(['member', 'org_admin']),
    expiresAt: IsoDateTime,
    createdAt: IsoDateTime,
    lastSentAt: IsoDateTime,
    resends: z.number().int(),
    devLink: z.string().optional(),
  })
  .meta({ id: 'Invitation' });
export const SessionsList = z.object({
  items: z.array(
    z.object({
      id: Uuid,
      client: ClientKind,
      device: z.string(),
      place: z.string().nullable(),
      lastUsedAt: IsoDateTime,
      current: z.boolean(),
    }),
  ),
});
export const IncidentsSummary = z.object({
  years: z.array(
    z.object({
      year: z.number().int(),
      flood: z.number().int(),
      earthquake: z.number().int(),
      avalanche: z.number().int(),
      landslide: z.number().int(),
      other: z.number().int(),
      killed: z.number().int(),
    }),
  ),
  incidents: z.number().int(),
  killed: z.number().int(),
  from: IsoDate.nullable(),
  to: IsoDate.nullable(),
});
export const IncidentRow = z
  .object({
    id: z.string(),
    date: IsoDate,
    hazard: Hazard,
    provincePcode: ProvincePcode.nullable(),
    provinceName: z.string().nullable(),
    districtPcode: Pcode.nullable(),
    districtName: z.string().nullable(),
    killed: count,
    injured: count,
    families: count,
    people: count,
    homesDestroyed: count,
    homesDamaged: count,
    source: z.string(),
  })
  .meta({ id: 'IncidentRow' });
const incidentCounts = {
  incidents: count,
  killed: count,
  injured: count,
  families: count,
  people: count,
  homesDestroyed: count,
  homesDamaged: count,
};
export const IncidentsStats = z
  .object({
    range: z.object({ from: IsoDate.nullable(), to: IsoDate.nullable() }).describe('The period asked for, after combining year, month, date, from and to'),
    recorded: z.object({ from: IsoDate.nullable(), to: IsoDate.nullable() }).describe('First and last incident date inside the selection'),
    coverage: z.object({ from: IsoDate.nullable(), to: IsoDate.nullable(), incidents: count }).describe('First and last incident date in the whole record'),
    totals: z.object({ ...incidentCounts, districts: count, provinces: count }),
    bucket: z.enum(['year', 'month', 'day']),
    buckets: z.array(z.object({ key: z.string().describe('YYYY, YYYY-MM or YYYY-MM-DD'), ...incidentCounts })),
    byHazard: z.array(z.object({ hazard: Hazard, ...incidentCounts })),
    byProvince: z.array(z.object({ pcode: ProvincePcode.nullable(), name: z.string().nullable(), ...incidentCounts })),
    source: z.string(),
  })
  .meta({ id: 'IncidentsStats' });
export const EarthquakeRow = z
  .object({
    id: z.string(),
    time: IsoDateTime.describe('UTC instant'),
    localDate: IsoDate.describe('The Afghanistan date of the event'),
    magnitude: z.number(),
    magType: z.string().nullable(),
    place: z.string().nullable(),
    lat: z.number(),
    lon: z.number(),
    depthKm: z.number().nullable(),
    alert: z.string().nullable().describe('USGS PAGER alert level, when one was issued'),
    feltReports: z.number().int().nullable(),
    url: z.string().nullable(),
    source: z.string(),
  })
  .meta({ id: 'EarthquakeRow' });
export const AlertRow = z
  .object({
    id: z.string(),
    type: z.string().describe('GDACS event type: EQ, FL, DR, TC, VO or WF'),
    name: z.string(),
    alertLevel: z.string().nullable(),
    from: IsoDateTime,
    to: IsoDateTime.nullable(),
    glide: z.string().nullable(),
    severity: z.string().nullable(),
    lat: z.number(),
    lon: z.number(),
    url: z.string().nullable(),
    source: z.string(),
  })
  .meta({ id: 'AlertRow' });
export const SourceStatus = z
  .object({
    id: z.string(),
    title: z.string(),
    publisher: z.string(),
    what: z.string(),
    licence: z.string(),
    url: z.string(),
    mode: z.enum(['automatic', 'watched', 'fixed']).describe('automatic: loaded on a schedule. watched: the publisher\'s date is checked daily and a new edition is loaded by hand. fixed: does not change'),
    publisherUpdates: z.string().describe('How often the publisher itself updates'),
    checkEveryMinutes: z.number().int().nullable().describe('How often this service asks the publisher'),
    lastCheckedAt: IsoDateTime.nullable(),
    lastChangedAt: IsoDateTime.nullable().describe('Last time a check changed what is stored (automatic) or found a new publisher date (watched)'),
    status: z.enum(['ok', 'error', 'never']).describe('Result of the last check. error: the publisher could not be read; the stored data is unchanged'),
    publisherUpdatedAt: IsoDateTime.nullable().describe("The publisher's own last-modified stamp, where it gives one"),
    loadedOn: IsoDate.nullable().describe('Download date of our copy (watched and fixed sources)'),
    newerPublished: z.boolean().nullable().describe('Watched sources: the publisher changed the dataset after our copy was taken'),
    records: count.nullable(),
    dataFrom: IsoDate.nullable(),
    dataThrough: IsoDate.nullable().describe('Date of the newest record we hold'),
  })
  .meta({ id: 'SourceStatus' });
export const SourcesResponse = z
  .object({
    asOf: IsoDateTime,
    refresh: z.enum(['timer', 'cron', 'off']).describe('How the automatic refresh is driven on this instance'),
    due: z.boolean().describe('True when at least one source is past its check time'),
    sources: z.array(SourceStatus),
  })
  .meta({ id: 'SourcesResponse' });
export const HazardSuggestion = z.object({
  source: z.enum(['usgs', 'gdacs']),
  id: z.string(),
  title: z.string(),
  at: IsoDateTime,
  magnitude: z.number().nullable(),
  lon: z.number(),
  lat: z.number(),
  glide: z.string().nullable(),
  url: z.string().nullable(),
});
export const QueueCounts = z.object({ submitted: z.number().int(), flagged: z.number().int(), doneToday: z.number().int() });

const qbool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');
const limit = z.coerce.number().int().min(1).max(200).default(50);
const cursor = z.string().max(500).optional();

export const EmergenciesQuery = z.object({ status: EmergencyStatus.optional() });
export const GridQuery = z.object({ sort: z.enum(['missing', 'name', 'need']).default('missing'), province: ProvincePcode.optional() });
export const PagedQuery = z.object({ limit, cursor });
export const VillagesQuery = z.object({ district: Pcode.optional(), limit, cursor });
export const DisplacementDistrictsQuery = z.object({
  sort: z.enum(['idp_arrivals', 'idp_returns', 'returns_from_abroad']).default('returns_from_abroad'),
  province: ProvincePcode.optional(),
  limit,
  cursor,
});
export const RiskDistrictsQuery = z.object({
  sort: z.enum(['flood_children', 'flood_share', 'flooded_area', 'shaking', 'rural_access', 'hospital_access']).default('flood_children'),
  province: ProvincePcode.optional(),
  limit,
  cursor,
});
export const OrganisationsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  type: OrgType.optional(),
  status: OrgStatus.optional(),
  limit,
  cursor,
});
export const SearchQuery = z.object({ q: z.string().trim().min(2, 'Type at least 2 characters').max(100) });
export const DistrictsQuery = z.object({ province: ProvincePcode.optional() });
export const PlacesQuery = z.object({ district: Pcode, q: z.string().trim().max(100).optional() });
export const GeoDistrictsQuery = z.object({
  emergency: Slug.optional(),
  province: ProvincePcode.optional(),
  detail: z.enum(['low']).optional().describe('low: lighter outlines (about 1 km tolerance, 3 decimals) for the whole-country map'),
});
export const ExportQuery = z.object({ emergency: Slug.optional(), mine: qbool.optional() });
export const IncidentsSummaryQuery = z.object({ from: z.coerce.number().int().min(1990).max(2100).default(2012) });
/**
 * Choosing records by date. Every key is optional and they narrow each other:
 * `date` is one day, `month` one calendar month, `year` one calendar year,
 * `from` and `to` an inclusive range. Dates are Afghanistan dates.
 */
const period = {
  year: z.coerce.number().int().min(1990).max(2100).optional().describe('One calendar year, e.g. 2026'),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month like 2026-03').optional().describe('One calendar month, YYYY-MM'),
  date: IsoDate.optional().describe('One day, YYYY-MM-DD'),
  from: IsoDate.optional().describe('First day of a range, inclusive'),
  to: IsoDate.optional().describe('Last day of a range, inclusive'),
};
export const IncidentsQuery = z.object({
  district: Pcode.optional(),
  province: ProvincePcode.optional(),
  hazard: Hazard.optional(),
  ...period,
  major: qbool.optional(),
  limit,
  cursor,
});
export const IncidentsStatsQuery = z.object({
  district: Pcode.optional(),
  province: ProvincePcode.optional(),
  hazard: Hazard.optional(),
  ...period,
  major: qbool.optional(),
  bucket: z.enum(['year', 'month', 'day']).optional().describe('How to group the counts. Left out: by day for up to two months, by month for up to three years, else by year'),
});
export const IncidentsCsvQuery = IncidentsStatsQuery.omit({ bucket: true });
export const EarthquakesQuery = z.object({
  ...period,
  minMagnitude: z.coerce.number().min(0).max(10).default(4).describe('Smallest magnitude listed (the catalogue holds 3 and above)'),
  limit,
  cursor,
});
export const AlertsQuery = z.object({ ...period, limit, cursor });
export const RefreshRun = z.object({
  ran: z.array(z.object({ source: z.string(), ok: z.boolean(), changed: z.number().int() })),
  skipped: z.array(z.string()).describe('Sources not due, or being refreshed by another instance'),
});
/** GET /internal/tick: what one scheduler call did. `jobs` is null when another instance was running them. */
export const SchedulerRun = z.object({
  jobs: z.record(z.string(), z.record(z.string(), z.union([z.number(), z.string()]))).nullable(),
  refresh: RefreshRun,
});
export const RefreshQuery = z.object({
  source: z.string().regex(/^[a-z0-9-]{1,60}$/).optional().describe('Only this source'),
  force: qbool.optional().describe('Run even when the source is not due'),
});
export const WorkspaceQuery = z.object({ emergency: Slug.optional() });
export const PledgesQuery = z.object({ emergency: Slug.optional(), status: PledgeStatus.optional(), mine: qbool.optional(), limit, cursor });
export const DistributionsQuery = z.object({
  emergency: Slug.optional(),
  status: DistributionStatus.optional(),
  mine: qbool.optional(),
  limit,
  cursor,
});
export const AssessmentsQuery = z.object({
  emergency: Slug.optional(),
  district: Pcode.optional(),
  status: z.enum(['in_review', 'accepted', 'sent_back']).optional(),
  limit,
  cursor,
});
export const QueueQuery = z.object({
  emergency: Slug.optional(),
  status: z.enum(['submitted', 'flagged']).optional(),
  level: z.coerce.number().int().min(1).max(4).optional(),
  limit,
  cursor,
});
export const RegistryQuery = z.object({ status: OrgStatus.optional(), q: z.string().trim().max(100).optional(), limit, cursor });
export const AssessmentRequestsQuery = z.object({
  emergency: Slug.optional(),
  status: z.enum(['open', 'done', 'cancelled', 'all']).default('open'),
  limit,
  cursor,
});
export const SyncQuery = z.object({ emergency: Slug, since: IsoDateTime.optional() });
export const SyncChangesQuery = z.object({ emergency: Slug, since: IsoDateTime });
export const BulkValidateFields = z.object({ emergencySlug: Slug.optional(), emergency: Slug.optional() });
export const GpsSource = z
  .enum(['exif', 'device', 'client'])
  .meta({ id: 'GpsSource', description: "exif: from the photo; device: the phone app's own camera fix; client: typed or sent by another client (self-reported, never level 2)" });

export const UploadFields = z.object({
  kind: z.enum(['photo', 'signed_list']),
  clientId: Uuid,
  lon: z.coerce.number().min(-180).max(180).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  gpsSource: z.enum(['device', 'client']).optional(),
  takenAt: IsoDateTime.optional(),
  districtPcode: Pcode.optional(),
});

export type TItem = z.infer<typeof Item>;
export type TCell = z.infer<typeof Cell>;
export type TPlaceRef = z.infer<typeof PlaceRef>;
export type TOrgRef = z.infer<typeof OrgRef>;
export type TFigures = z.infer<typeof Figures>;
export type TEmergencySummary = z.infer<typeof EmergencySummary>;
export type TGridRow = z.infer<typeof GridRow>;
export type TDistributionPublic = z.infer<typeof DistributionPublic>;
export type TDistributionPrivate = z.infer<typeof DistributionPrivate>;
export type TPledgePublic = z.infer<typeof PledgePublic>;
export type TUser = z.infer<typeof User>;
export type TDistributionInput = z.infer<typeof DistributionInput>;
export type TPatchDistributionInput = z.infer<typeof PatchDistributionInput>;
export type TPledgeInput = z.infer<typeof PledgeInput>;
export type TAssessment = z.infer<typeof Assessment>;
