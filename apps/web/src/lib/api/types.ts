// Types for the ReliefLedger API contract v1 (docs/API_CONTRACT.md) with the v1.1 additions
// (docs/API_CONTRACT_v1.1.md wins where they differ).
// Keep in step with the contract; report mismatches in docs/CONTRACT_ISSUES.md.

export type Hazard =
  | 'earthquake'
  | 'flood'
  | 'avalanche'
  | 'landslide'
  | 'extreme_cold'
  | 'storm'
  | 'drought'
  | 'fire'
  | 'extreme_heat'
  | 'pest'
  | 'other';
export type EmergencyStatus = 'active' | 'recovery' | 'closed';
export type OrgType =
  | 'national_ngo'
  | 'international_ngo'
  | 'un_agency'
  | 'red_cross_red_crescent'
  | 'government'
  | 'private_sector'
  | 'coordination';
export type OrgStatus = 'listed' | 'pending' | 'verified' | 'suspended';
/** `applicant`: joined by email code, waiting for a coordinator to decide the claim (decisions 1, 2). */
export type Role = 'member' | 'org_admin' | 'coordinator' | 'admin' | 'applicant';
export type PledgeStatus = 'draft' | 'open' | 'fulfilled' | 'withdrawn' | 'expired';
export type DistributionStatus = 'pending_approval' | 'submitted' | 'verified' | 'flagged' | 'rejected' | 'withdrawn';
export type LevelMix = { 1: number; 2: number; 3: number; 4: number };
export type VerificationLevel = 1 | 2 | 3 | 4;
export type ItemIconKind =
  | 'tent'
  | 'kit'
  | 'food'
  | 'hygiene'
  | 'blanket'
  | 'cash'
  | 'winter'
  | 'water'
  | 'health'
  | 'heat';
export type NeedRule =
  | 'per_family'
  | 'per_person'
  | 'per_destroyed_home'
  | 'per_damaged_home'
  | 'per_destroyed_home_person'
  | 'service';

export interface Meta {
  demoData: boolean;
  dataAsOf: string;
  /** The application's today in Kabul (YYYY-MM-DD, decision 10); the pinned demo date when `demoClock`. */
  asOf?: string | null;
  /** True when `asOf` is pinned to a demo date. */
  demoClock?: boolean;
  version: string;
  /** Largest evidence file this deployment accepts, in MB (8 unless the host allows less). */
  maxUploadMb?: number;
}

export interface Item {
  code: string;
  name: string;
  shortName: string;
  icon: ItemIconKind;
  sector: string;
  unit: string;
  needRule: NeedRule;
  needFactor: number;
  standard: string | null;
  unitCostUsdCents: number | null;
  inGrid: boolean;
  sortOrder: number;
  status: 'draft' | 'approved';
  version?: number;
  season?: { from: string; to: string; needFactor: number }[];
}

export interface Cell {
  itemCode: string;
  need: number;
  delivered: number;
  promised: number;
  missing: number;
  deliveredPct: number;
  missingPct: number;
}

export interface PlaceRef {
  id: string;
  name: string;
  districtPcode: string;
  lon: number | null;
  lat: number | null;
  source: 'osm' | 'gazetteer' | 'field';
  confirmed: boolean;
  /** v1.1: village code such as AF1514-0012; null until the OCHA gazetteer arrives. */
  code?: string | null;
}

export interface OrgRef {
  id: string;
  slug: string;
  name: string;
  acronym: string | null;
  type: OrgType;
  status: OrgStatus;
}

export interface Figures {
  killed: number;
  injured: number;
  families: number;
  people: number;
  homesDestroyed: number;
  homesDamaged: number;
}

export interface EmergencySummary {
  id: string;
  slug: string;
  title: string;
  hazard: Hazard;
  status: EmergencyStatus;
  glide: string | null;
  usgsId: string | null;
  startedOn: string;
  provinces: string[];
  districtCount: number;
  figures: Figures;
  totals: Cell[];
  orgCount: number;
  updatedAt: string;
  epicentre: { lon: number; lat: number } | null;
  /** v1.1 */
  topGaps?: { itemCode: string; missing: number; missingPct: number }[];
  day?: number;
  magnitude?: number | null;
}

export interface EmergencyDetail extends EmergencySummary {
  description: string;
  sources: { label: string; url: string }[];
  declaredBy: OrgRef | null;
  /** True when the emergency's ledger is demo data. */
  demo?: boolean;
  damageSource?: string | null;
  /** 2026-11-21: UNOSAT analyses for this event; analyses of one area on different days overlap. */
  satelliteDamage?: SatelliteDamage[];
  /** 2026-11-21: UNOSAT water and mudflow areas; outlines at /emergencies/{slug}/flood-extents.geojson. */
  floodExtents?: FloodExtent[];
}

/** One UNOSAT layer: water or mudflow seen on one satellite image (2026-11-21). CC BY-SA. */
export interface FloodExtent {
  layer: string;
  kind: 'flood' | 'mudflow';
  place: string;
  sensor: string;
  imageOn: string;
  /** Measured on the full UNOSAT outline. */
  areaKm2: number;
  /** The area the same image covered, when UNOSAT published it. */
  analysedKm2: number | null;
  districts: { pcode: string; name: string }[];
  eventCode: string;
  source: string;
  licence: string;
  url: string | null;
}

// Context from public sources (2026-11-21). Every block is optional: an older API does not send it.

export interface DamageCounts {
  destroyed: number;
  severe: number;
  moderate: number;
  possible: number;
  /** Damaged, degree not given. */
  damaged: number;
}

export interface SatelliteDamage {
  analysis: string;
  area: string;
  sensor: string;
  imageOn: string;
  eventCode: string;
  totals: DamageCounts;
  districts: (DamageCounts & { pcode: string; name: string })[];
  source: string;
  sourceUrl: string | null;
}

export type NeedsSector = 'cccm' | 'education' | 'food_security' | 'health' | 'nutrition' | 'protection' | 'shelter' | 'wash';

export interface DistrictNeeds {
  year: number;
  peopleInNeed: number | null;
  severity: number | null;
  sectors: { sector: NeedsSector; peopleInNeed: number | null; severity: number | null }[];
  basis: 'same' | 'split' | 'merged';
  sourcePcodes: string[];
  source: string;
  publishedOn: string;
}

export interface DistrictFacilities {
  health: { hospital: number; clinic: number; pharmacy: number; other: number };
  education: { school: number; higher: number };
  source: string;
  snapshotOn: string;
  note: string;
}

export interface DistrictPresence {
  organisations: { org: OrgRef; sectors: string[]; firstQuarter: string; lastQuarter: string; shared: boolean }[];
  total: number;
  latestQuarter: string | null;
  source: string;
}

export interface OrgPresence {
  districts: { pcode: string; name: string; provinceName: string; sectors: string[]; firstQuarter: string; lastQuarter: string; shared: boolean }[];
  provinceCount: number;
  lastQuarter: string | null;
  latestQuarter: string | null;
  source: string;
}

/** 2026-11-21: a named public source with its year and licence. */
export interface DataSource {
  name: string;
  year: number;
  licence: string;
  url: string | null;
}

/** 2026-11-21: village-level model estimate (`GET /emergencies/{slug}/villages`). Never a count. */
export interface VillageEstimate {
  place: PlaceRef;
  districtPcode: string;
  districtName: string;
  /** Null when under 5 (peopleSuppressed) or when the grid has nobody in the district. */
  people: number | null;
  peopleSuppressed: boolean;
  shareOfDistrictPct: number | null;
  /** Buildings mapped in OpenStreetMap in the area (not a full count). */
  buildings: number;
  areaKm2: number;
  /** The matched UNOSAT analysis that counted the most here; analyses overlap and are never added up. */
  damage: { structures: number; destroyed: number; analysis: string; imageOn: string } | null;
}

export interface VillageEstimates {
  items: VillageEstimate[];
  nextCursor: string | null;
  summary: {
    villages: number;
    districts: number;
    districtsWithoutPlaces: number;
    people: number;
    buildings: number;
    populationYear: number;
    damageAnalyses: string[];
  };
  method: string;
  sources: DataSource[];
}

// Displacement (IOM DTM, IDMC), 2026-11-21: own geography and method, never added to the ledger figures.
export type DisplacementCategory = 'idp_arrivals' | 'idp_departures' | 'idp_returns' | 'returns_from_abroad' | 'out_migrants';
export type DisplacementBasis = 'same' | 'split' | 'merged';

export interface DisplacementDataset {
  key: string;
  name: string;
  publisher: string;
  geography: 'district' | 'national' | 'border_crossing';
  collectedFrom: string;
  collectedTo: string;
  periodLabel: string;
  method: string;
  licence: string;
  url: string | null;
}

/** people is null when not published (1 to 4 people: suppressed) or when there is no figure. */
export interface DisplacementFigure {
  people: number | null;
  suppressed: boolean;
}

export interface DisplacementRound {
  dataset: string;
  basis: DisplacementBasis;
  sourcePcodes: string[];
  figures: (DisplacementFigure & { category: DisplacementCategory; period: string })[];
}

export interface DisplacementDistrict {
  district: { pcode: string; name: string; provinceName: string; population: number | null };
  rounds: DisplacementRound[];
  datasets: DisplacementDataset[];
  note: string;
}

export type DisplacementSort = 'idp_arrivals' | 'idp_returns' | 'returns_from_abroad';

export interface DisplacementPair {
  latest: DisplacementFigure;
  total: DisplacementFigure;
}

export interface DisplacementDistricts {
  items: {
    pcode: string;
    name: string;
    provinceName: string;
    population: number | null;
    basis: DisplacementBasis;
    idpArrivals: DisplacementPair;
    idpReturns: DisplacementPair;
    returnsFromAbroad: DisplacementPair;
  }[];
  nextCursor: string | null;
  dataset: DisplacementDataset;
  firstYear: number;
  latestYear: number;
  sort: DisplacementSort;
  districts: number;
  totals: Record<'idpArrivals' | 'idpReturns' | 'returnsFromAbroad', { latest: number; total: number }>;
  note: string;
}

export interface DisplacementOverview {
  datasets: DisplacementDataset[];
  idmc: { year: number; newConflict: number | null; stockConflict: number | null; newDisaster: number | null }[];
  idmcByHazard: { year: number; hazard: string; people: number }[];
  borderCrossings: {
    years: { year: number; inflow: number; outflow: number; months: number }[];
    points: { point: string; inflow: number; outflow: number }[];
  };
  districtRounds: { dataset: string; category: DisplacementCategory; period: string; people: number; districts: number }[];
  note: string;
}

// Hazard and risk context (HeiGIT, CLIMADA, INFORM), 2026-11-21: kept apart from events and the ledger.
export type RiskSort = 'flood_children' | 'flood_share' | 'flooded_area' | 'shaking' | 'rural_access' | 'hospital_access';

export interface RiskDataset {
  key: string;
  name: string;
  publisher: string;
  geography: 'district' | 'national';
  periodLabel: string;
  method: string;
  licence: string;
  url: string | null;
}

export interface RiskIndicators {
  /** Children under 15 where a 1-in-100-year flood is at least 30 cm deep (HeiGIT). */
  floodChildren: DisplacementFigure & { sharePct: number | null };
  ruralAccessPct: number | null;
  hospitalHourPct: number | null;
  floodedKm2: number | null;
  shakingMmi: number | null;
}

/** INFORM Risk for the whole country: national only. */
export interface RiskNational {
  riskClass: number;
  globalRank: number;
  overallRisk: number;
  hazardExposure: number;
  vulnerability: number;
  lackOfCopingCapacity: number;
  referenceFrom: string;
  referenceTo: string;
}

export interface RiskCountryShares {
  floodChildrenPct: number | null;
  ruralAccessPct: number | null;
  hospitalHourPct: number | null;
}

export interface RiskDistricts {
  items: (RiskIndicators & { pcode: string; name: string; provinceName: string; population: number | null; basis: DisplacementBasis | null })[];
  nextCursor: string | null;
  sort: RiskSort;
  districts: number;
  totals: { floodChildren: number; floodSharePct: number | null; floodedKm2: number };
  note: string;
}

export interface RiskDistrict {
  district: { pcode: string; name: string; provinceName: string; population: number | null };
  indicators: RiskIndicators;
  basis: DisplacementBasis | null;
  sourcePcodes: string[];
  countryShares: RiskCountryShares;
  national: RiskNational | null;
  datasets: RiskDataset[];
  note: string;
}

export interface RiskOverview {
  national: RiskNational | null;
  countryShares: RiskCountryShares;
  floodedKm2: number;
  districts: { total: number; withFloods: number; shakingAtLeast8: number };
  datasets: RiskDataset[];
  notLoaded: { name: string; reason: string }[];
  note: string;
}

/** 2026-11-22: every district with its context figures (`GET /context/districts`), for the country map and district tables. */
export interface ContextDistrict {
  pcode: string;
  name: string;
  provincePcode: string;
  provinceName: string;
  population: number | null;
  needs: { year: number; peopleInNeed: number | null; severity: number | null } | null;
  risk: (RiskIndicators & { basis: DisplacementBasis | null }) | null;
  displacement: { basis: DisplacementBasis; idpArrivals: DisplacementPair; idpReturns: DisplacementPair; returnsFromAbroad: DisplacementPair } | null;
}

export interface ContextDistricts {
  items: ContextDistrict[];
  needsYear: number | null;
  displacement: { key: string; name: string; firstYear: number; latestYear: number } | null;
  note: string;
}

export interface GridRow {
  districtPcode: string;
  districtName: string;
  provinceName: string;
  families: number;
  homesDestroyed: number;
  homesDamaged: number;
  cells: Cell[];
  /** Mean of the per-item percentages over items with need (v1.1 rule 1). */
  missingPct: number;
  deliveredPct?: number;
  orgCount: number;
}

export interface GridResponse {
  items: Item[];
  rows: GridRow[];
  totals: Cell[];
}

export interface DistributionPublic {
  id: string;
  reference: string;
  org: OrgRef;
  districtPcode: string;
  districtName: string;
  place: PlaceRef | null;
  deliveredOn: string;
  householdsReached: number;
  lines: { itemCode: string; quantity: number }[];
  level: VerificationLevel;
  status: DistributionStatus;
  hasPhoto: boolean;
  hasSignedList: boolean;
  recordedAt: string;
  /** v1.1: totals only, never names. */
  reached?: Reached | null;
  /** v1.1: public reason when the organisation withdrew the entry. */
  withdrawnReason?: string | null;
  /** API (served): a correction or question is open, so the public page says "being checked". */
  beingChecked?: boolean;
}

export interface PledgePublic {
  id: string;
  /** "PL-25-000418", set by the database (W-20). */
  reference?: string;
  org: OrgRef;
  districtPcode: string;
  districtName: string;
  place: PlaceRef | null;
  itemCode: string;
  quantity: number;
  remaining: number;
  expectedBy: string | null;
  status: PledgeStatus;
  createdAt: string;
  /** API (served) extras */
  emergencySlug?: string;
  fundedBy?: string | null;
  publicNote?: string | null;
  delivered?: number;
}

export interface DistrictInEmergency {
  emergency: { slug: string; title: string };
  district: {
    pcode: string;
    name: string;
    nameLocal: string;
    provinceName: string;
    population: number;
    households: number | null;
  };
  figures: Figures;
  cells: Cell[];
  places: (PlaceRef & {
    cells: Cell[];
    lastDeliveryOn: string | null;
    missingPct?: number;
    deliveredPct?: number;
    access?: string | null;
  })[];
  organisations: (OrgRef & { delivered: number; pledgedOpen: number; items: string[] })[];
  distributions: DistributionPublic[];
  pledges: PledgePublic[];
}

export type Activity =
  | { kind: 'distribution'; at: string; distribution: DistributionPublic }
  | { kind: 'pledge'; at: string; pledge: PledgePublic }
  | {
      kind: 'verification';
      at: string;
      distributionId: string;
      reference: string;
      level: VerificationLevel;
      org: OrgRef;
    };

export interface Paged<T> {
  items: T[];
  nextCursor: string | null;
}

export interface EmergencyOrg extends OrgRef {
  delivered: Cell[];
  pledgedOpen: number;
  distributions: number;
  /** v1.1 */
  familiesReached?: number;
  districts?: string[];
  levelMix?: LevelMix;
  typicalLevel?: VerificationLevel | null;
  lastEntryAt?: string | null;
}

export interface FundingView {
  emergency: { slug: string; title: string };
  requiredUsd: number | null;
  fundedUsd: number;
  byItem: {
    itemCode: string;
    missing: number;
    unitCostUsdCents: number | null;
    missingValueUsd: number | null;
    /** v1.1: open pledges × unit cost ("ready to deliver"). */
    promisedValueUsd?: number | null;
  }[];
  flows: {
    id: string;
    date: string;
    donor: string;
    recipient: string;
    amountUsd: number;
    status: string;
    sectors: string[];
    /** FTS boundary: "incoming" flows make up `fundedUsd`; "internal" ones move money already counted. */
    boundary?: string;
    /** How ReliefLedger tied the flow to the emergency, when the API sends it (not sent as of 22 Nov 2026). */
    matchedBy?: string | null;
  }[];
  donors: { donor: string; amountUsd: number }[];
  /** v1.1: all FTS flows for Afghanistan, 2021–2026. */
  countryByYear?: { year: number; fundedUsd: number; flows: number }[];
}

export interface DistrictProfile {
  pcode: string;
  name: string;
  nameLocal: string;
  provinceName: string;
  population: number;
  households: number | null;
  femaleHeadedHouseholds: number | null;
  /** v1.1 */
  baseline?: {
    childrenUnder18: number | null;
    women18to59: number | null;
    men18to59: number | null;
    people60plus: number | null;
    householdsOldBoundary: number | null;
    femaleHeadedHouseholds: number | null;
    peopleWithDisabilities: number | null;
    childrenUnder5: number | null;
  };
  baselineSources?: Record<string, { source: string; year: number | null } | string>;
  incidents?: Incident[];
  emergencies: EmergencySummary[];
  incidentHistory: {
    year: number;
    hazard: Hazard;
    count: number;
    deaths: number;
    housesDestroyed: number;
  }[];
  /** 2026-11-21 */
  needs?: DistrictNeeds | null;
  facilities?: DistrictFacilities | null;
  presence?: DistrictPresence | null;
}

export interface Incident {
  date: string;
  hazard: Hazard;
  killed: number;
  injured: number;
  families: number;
  homesDestroyed: number;
  homesDamaged: number;
  districtPcode?: string;
  districtName?: string;
  provinceName?: string;
}

export interface IncidentSummary {
  years: { year: number; flood: number; earthquake: number; avalanche: number; landslide: number; other: number; killed: number }[];
  incidents: number;
  killed: number;
  from: string;
  to: string;
}

/** One incident record with its place (GET /incidents, 29 Nov 2026). */
export interface IncidentRecord {
  id: string;
  date: string;
  hazard: Hazard;
  provincePcode: string | null;
  provinceName: string | null;
  districtPcode: string | null;
  districtName: string | null;
  killed: number;
  injured: number;
  families: number;
  people: number;
  homesDestroyed: number;
  homesDamaged: number;
  source: string;
}

export interface IncidentCounts {
  incidents: number;
  killed: number;
  injured: number;
  families: number;
  people: number;
  homesDestroyed: number;
  homesDamaged: number;
}

export type DateBucket = 'year' | 'month' | 'day';

/** Totals and counts per day, month or year for a selection of incident records (GET /incidents/stats). */
export interface IncidentsStats {
  /** The period asked for; null ends when no period was given. */
  range: { from: string | null; to: string | null };
  /** First and last incident date inside the selection. */
  recorded: { from: string | null; to: string | null };
  /** First and last incident date in the whole record. */
  coverage: { from: string | null; to: string | null; incidents: number };
  totals: IncidentCounts & { districts: number; provinces: number };
  bucket: DateBucket;
  /** Only periods with at least one incident; `key` is YYYY, YYYY-MM or YYYY-MM-DD. */
  buckets: (IncidentCounts & { key: string })[];
  byHazard: (IncidentCounts & { hazard: Hazard })[];
  byProvince: (IncidentCounts & { pcode: string | null; name: string | null })[];
  source: string;
}

/** One earthquake from the USGS catalogue (GET /earthquakes). */
export interface EarthquakeRecord {
  id: string;
  /** UTC instant. */
  time: string;
  /** The Afghanistan date of the event. */
  localDate: string;
  magnitude: number;
  magType: string | null;
  place: string | null;
  lat: number;
  lon: number;
  depthKm: number | null;
  alert: string | null;
  feltReports: number | null;
  url: string | null;
  source: string;
}

/** One GDACS alert (GET /alerts). */
export interface AlertRecord {
  id: string;
  /** GDACS event type: EQ, FL, DR, TC, VO or WF. */
  type: string;
  name: string;
  alertLevel: string | null;
  from: string;
  to: string | null;
  glide: string | null;
  severity: string | null;
  lat: number;
  lon: number;
  url: string | null;
  source: string;
}

/**
 * One external source and how fresh our copy is (GET /sources).
 * automatic: loaded on a schedule. watched: the publisher's date is checked daily and a new edition
 * is loaded by hand. fixed: does not change.
 */
export interface SourceStatus {
  id: string;
  title: string;
  publisher: string;
  what: string;
  licence: string;
  url: string;
  mode: 'automatic' | 'watched' | 'fixed';
  publisherUpdates: string;
  checkEveryMinutes: number | null;
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
  status: 'ok' | 'error' | 'never';
  publisherUpdatedAt: string | null;
  loadedOn: string | null;
  newerPublished: boolean | null;
  records: number | null;
  dataFrom: string | null;
  dataThrough: string | null;
}

export interface SourcesResponse {
  asOf: string;
  refresh: 'timer' | 'cron' | 'off';
  /** True when at least one source is past its check time. */
  due: boolean;
  sources: SourceStatus[];
}

export interface OrgListRow extends OrgRef {
  provinces: string[];
  sectors: string[];
  lastYear: number | null;
}

export interface OrgProfile extends OrgRef {
  website: string | null;
  registrationNo: string | null;
  hqProvince: string | null;
  joinedAt: string | null;
  provinces: string[];
  sectors: string[];
  emergencies: {
    slug: string;
    title: string;
    delivered: Cell[];
    pledgedOpen: number;
    distributions: number;
    levelMix: { 1: number; 2: number; 3: number; 4: number };
  }[];
  recent: DistributionPublic[];
  funding: { receivedUsd: number; flows: number };
  /** v1.1 */
  familiesReached?: number;
  familiesReachedByDay?: { date: string; families: number }[];
  promises?: {
    open: PledgePublic[];
    past: (PledgePublic & { fulfilledOn: string | null; onTime: boolean | null })[];
  };
  onTimeRate?: number | null;
  corrections?: number;
  /** The organisation's public address (its `publicEmail`, else one from reference data); never a sign-in address. */
  contactEmail?: string | null;
  foundedYear?: number | null;
  districts?: { pcode: string; name: string; familiesReached: number }[];
  /** 2026-11-21: OCHA 3W operational presence. */
  presence?: OrgPresence | null;
}

export interface SearchHitFigures {
  families?: number;
  topGap?: { itemCode: string; missing: number } | null;
}

export interface SearchResults {
  emergencies: EmergencySummary[];
  districts: ({ pcode: string; name: string; provinceName: string } & SearchHitFigures)[];
  places: (PlaceRef & SearchHitFigures & { districtName?: string; provinceName?: string })[];
  organisations: OrgRef[];
}

export interface Province {
  pcode: string;
  name: string;
  nameLocal: string;
}

export interface AdminDistrict {
  pcode: string;
  name: string;
  nameLocal: string;
  provincePcode: string;
  provinceName: string;
  population: number;
  households: number | null;
  centreLon: number;
  centreLat: number;
}

export interface ExportDataset {
  dataset: string;
  title: string;
  description: string;
  formats: ('csv' | 'json' | 'geojson')[];
  /** v1.1 */
  source?: string;
  rows: number;
  updatedAt: string;
  licence: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: Role;
  orgId: string | null;
  createdAt: string;
  /** v1.1 */
  jobTitle?: string | null;
}

export interface Me {
  user: User;
  org: OrgRef | null;
  permissions: string[];
  /** Role applicant: the application a coordinator has not decided yet (decision 1). */
  claim?: ClaimRef | null;
  /** How the account can sign in (contract 2026-11-21): an account made with Google may have no password yet. */
  signIn?: { password: boolean; google: boolean };
}

/** An applicant's own pending claim on a new or a listed organisation. */
export interface ClaimRef {
  id: string;
  kind: 'new' | 'existing';
  status: 'pending';
  orgName: string;
  createdAt: string;
}

/** Fields of an application a coordinator can accept into a listed organisation's record (decision 1). */
export type ClaimField = 'name' | 'acronym' | 'type' | 'registrationNo' | 'website' | 'contactName' | 'provinces' | 'networks' | 'clusters' | 'publicEmail';

interface ClaimOrgFields {
  name: string;
  acronym: string | null;
  type: OrgType;
  registrationNo: string | null;
  website: string | null;
  provinces: string[];
  networks: string[];
  clusters: string[];
  publicEmail: string | null;
}

/** `GET /claims` item (coordinators): the applicant, what they propose and the registry record as it is now. */
export interface OrgClaim {
  id: string;
  kind: 'new' | 'existing';
  status: 'pending';
  createdAt: string;
  applicant: { id: string; name: string; email: string; jobTitle: string | null; phone: string | null };
  proposed: ClaimOrgFields & { contactName: string };
  registry: ClaimOrgFields & { id: string; slug: string; status: OrgStatus; contactName: string | null };
}

/** `GET /admin/deletion-requests` item (platform administrators). */
export interface DeletionRequestAdminRow {
  id: string;
  status: 'pending' | 'completed';
  createdAt: string;
  completedAt: string | null;
  reason: string | null;
  user: { id: string; name: string; email: string; role: string; orgId: string | null; orgName: string | null };
}

/** `POST /distributions/bulk/commit` (contract 2026-11-20): each group of rows is recorded on its own. */
export interface BulkCommitResult {
  created: number;
  skippedDuplicates: number;
  createdRows?: number[];
  skippedRows?: number[];
  /** Sheet rows that could not be recorded; the other groups were kept. */
  failedRows?: { row: number; message: string }[];
}

/** `POST /me/deletion-request` (202): the account's own deletion request; an administrator completes it. */
export interface DeletionRequest {
  id: string;
  status: 'pending' | 'completed';
  createdAt: string;
  completedAt: string | null;
}

/** `POST /auth/join` step 1 (decision 2): a code was mailed; nothing is created yet. */
export interface JoinStarted {
  status: 'code_sent';
  joinId: string;
  sentTo: string;
  devCode?: string;
}

export interface LoginChallenge {
  status: 'code_required';
  challengeId: string;
  sentTo: string;
  devCode?: string;
}

/** `POST /auth/google` (contract 2026-11-21): signed in, or Google confirmed an email that has no account yet. */
export type GoogleSignInResult =
  | { status: 'signed_in'; session: Session }
  | { status: 'join_required'; joinToken: string; email: string; name: string | null; expiresIn: number };

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
  org: OrgRef | null;
}

export interface WorkspaceSummary {
  org: OrgRef;
  emergencies: { slug: string; title: string; status: EmergencyStatus }[];
  delivered: Cell[];
  pledgedOpen: Cell[];
  toVerify: number;
  flagged: number;
  drafts: number;
  recent: DistributionPublic[];
  gapsNearYou: { districtPcode: string; districtName: string; itemCode: string; missing: number }[];
  /** v1.1 */
  feedback?: {
    distributionId: string;
    reference: string;
    kind: 'verified' | 'flagged' | 'correction' | 'question' | 'rejected';
    note: string | null;
    at: string;
    by: string;
  }[];
  promisesDue?: PledgePublic[];
}

export interface HistoryEntry {
  at: string;
  action: string;
  by: string;
  note: string | null;
  /** v1.1 */
  changes?: { field: string; from: unknown; to: unknown }[];
}

export interface Reached {
  families: number;
  women?: number;
  men?: number;
  girls?: number;
  boys?: number;
  femaleHeadedFamilies?: number;
  peopleWithDisabilities?: number;
}

export interface ProposedCorrection {
  id: string;
  itemCode: string;
  field: 'quantity' | 'householdsReached';
  from: number;
  to: number;
  by: string;
  note: string | null;
  at: string;
}

export interface DistributionPrivate extends DistributionPublic {
  clientId: string;
  note: string | null;
  photoUploadIds: string[];
  signedListUploadId: string | null;
  gps: { lon: number; lat: number; accuracyM: number } | null;
  recordedBy: { id: string; name: string };
  history: HistoryEntry[];
  flagReason: string | null;
  /** v1.1 */
  version?: number;
  proposedCorrection?: ProposedCorrection | null;
  withdrawnReason?: string | null;
  replies?: { at: string; by: string; org: string; message: string }[];
  /** API (served) extras */
  emergencySlug?: string;
  linePledges?: { itemCode: string; quantity: number; pledgeId: string | null }[];
  recordedOffline?: boolean;
  recordedVia?: 'web' | 'ios' | 'android' | 'bulk' | null;
  photos?: { id: string; gpsInsideDistrict: boolean | null; takenAt: string | null }[];
}

export interface QueueEntry extends DistributionPrivate {
  checks: {
    gpsInsideDistrict: boolean | null;
    overNeed: boolean;
    duplicateOf: string | null;
    photoCount: number;
  };
}

export interface DistributionInput {
  clientId: string;
  emergencySlug: string;
  districtPcode: string;
  placeId?: string;
  newPlace?: { name: string; lon?: number; lat?: number };
  deliveredOn: string;
  householdsReached: number;
  lines: { itemCode: string; quantity: number; pledgeId?: string }[];
  photoUploadIds?: string[];
  signedListUploadId?: string;
  gps?: { lon: number; lat: number; accuracyM: number };
  note?: string;
  recordedOffline?: boolean;
  recordedAt?: string;
  confirmDuplicate?: boolean;
  /** The village sent is a different one from the village coordination merged it into (2026-11-20). */
  confirmDistinctPlace?: boolean;
  /** v1.1 */
  reached?: Reached;
  submitForApproval?: boolean;
}

export interface BulkValidateResult {
  uploadId: string;
  rows: number;
  valid: number;
  errors: { row: number; field: string; message: string; suggestion?: string | null }[];
  preview: DistributionInput[];
}

export type AssessmentAccess = 'truck' | 'small_car' | 'on_foot' | 'cut_off';
export type AssessmentMethod = 'observed' | 'elder_or_shura' | 'phone' | 'walk_through';

/** v1.1 AssessmentRow (GET /assessments), as served by apps/api contract/schemas.ts. */
export interface Assessment {
  id: string;
  clientId?: string;
  emergencySlug: string;
  districtPcode: string;
  districtName: string;
  place: PlaceRef | null;
  org: OrgRef;
  method: AssessmentMethod | null;
  access: AssessmentAccess | null;
  confidence: 'low' | 'medium' | 'high' | null;
  assessedOn: string;
  submittedAt: string;
  decidedAt?: string | null;
  families: number;
  people?: number | null;
  homesDestroyed: number;
  homesDamaged: number;
  killed?: number | null;
  injured?: number | null;
  familiesChange: number;
  /** Families without shelter tonight, some of `families`; null when not counted (2026-11-20). */
  familiesWithoutShelter?: number | null;
  priorityNeeds: string[];
  note?: string | null;
  status: 'in_review' | 'accepted' | 'sent_back';
  reviewerNote: string | null;
  current?: Figures;
  villages: { place: PlaceRef | null; name: string; families: number; homesDestroyed: number; homesDamaged: number }[];
  needPreview: { itemCode: string; before: number; after: number }[];
}

/** GET /registry/duplicates (W-24): two organisations whose names look like one. */
export interface RegistryDuplicateSide {
  id: string;
  slug: string;
  name: string;
  acronym: string | null;
  type: OrgType;
  status: OrgStatus;
  /** Members + distributions + pledges + assessments. */
  records: number;
}
export interface RegistryDuplicatePair {
  a: RegistryDuplicateSide;
  b: RegistryDuplicateSide;
  similarityPct: number;
  sameAcronym: boolean;
}

export interface RegistryRow extends OrgRef {
  members: number;
  joinedAt: string | null;
  lastActivityAt: string | null;
  provinces: string[];
  sectors: string[];
  registrationNo: string | null;
  website: string | null;
  contactName: string | null;
  contactEmail: string | null;
  appliedAt: string;
  /** v1.1 */
  reportingQualityPct: number | null;
  aliases: string[];
  networks: string[];
  clusters: string[];
  statusNote: string | null;
}

export interface Notification {
  id: string;
  at: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
}

/** Why a promise cannot be used or changed (409 `errors[].reason`, contract 2026-11-20). */
export type PledgeConflictReason = 'withdrawn' | 'expired' | 'fulfilled' | 'draft' | 'other_org';

export interface ProblemError {
  field: string;
  message: string;
  /** 409 duplicate: the entry already in the ledger that this line matches. */
  duplicateOf?: { id: string; reference: string };
  /** 409 on a promise that is not open. */
  reason?: PledgeConflictReason | string;
  /** 409 closed emergency: the timestamp and the closing day in Kabul (YYYY-MM-DD). */
  closedAt?: string;
  closedOn?: string;
  /** 409 merged village: the village coordination merged it into. */
  mergedInto?: { id: string; name: string; code: string | null };
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  code: string;
  errors?: ProblemError[];
  /** 409 duplicate: the first entry matched. */
  duplicateOf?: { id: string; reference: string };
  /** 409 client_id_reused: the entry this form's clientId already made (contract 2026-11-20). */
  existing?: { id: string; reference: string };
  /** The API's X-Request-Id for this failure (W22 500 state shows it). */
  requestId?: string;
}

/** v1.1 workspace and account shapes. */
export interface OrgMember {
  id: string;
  name: string;
  email: string;
  jobTitle: string | null;
  role: Role;
  status: 'active' | 'invited' | 'deactivated';
  lastActiveAt: string | null;
  /** Invited rows: when the link was last sent and when it stops working (W-23); null for people. */
  invitedAt?: string | null;
  invitationExpiresAt?: string | null;
}

export interface DeviceSession {
  id: string;
  client: 'web' | 'ios' | 'android';
  device: string;
  place: string | null;
  lastUsedAt: string;
  current: boolean;
}

export type NotificationKind = 'correction_requested' | 'pledge_due' | 'level_changed' | 'gap_changed' | 'member_changed';
export type NotificationFrequency = 'immediate' | 'daily' | 'off';
export type NotificationSettings = Record<NotificationKind, NotificationFrequency>;

export interface HazardSuggestion {
  source: string;
  id: string;
  title: string;
  at: string;
  magnitude?: number | null;
  lon: number;
  lat: number;
  glide?: string | null;
}

export interface ItemChange {
  id: string;
  itemCode: string;
  changes: Record<string, unknown>;
  reason: string;
  status: 'proposed' | 'approved' | 'rejected';
  proposedBy: { id: string; name: string };
  decidedBy: { id: string; name: string } | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

/** GET /items/{code}/history */
export interface ItemHistory {
  item: { code: string; version: number };
  items: { version: number; at: string; by: string; changes: Record<string, unknown>; reason: string | null }[];
  proposals: ItemChange[];
}

export interface QueuePage extends Paged<QueueEntry> {
  counts?: { submitted: number; flagged: number; doneToday: number };
}

/** GET /search (v1.1: district and place hits carry families and the top gap). */
export interface SearchGap {
  itemCode: string;
  missing: number;
}
export interface SearchDistrict {
  pcode: string;
  name: string;
  provinceName: string;
  families?: number;
  topGap?: SearchGap | null;
  emergencySlug?: string | null;
}
export interface SearchPlace extends PlaceRef {
  districtName?: string;
  families?: number;
  topGap?: SearchGap | null;
  emergencySlug?: string | null;
}
export interface SearchResponse {
  emergencies: EmergencySummary[];
  districts: SearchDistrict[];
  places: SearchPlace[];
  organisations: OrgRef[];
}
