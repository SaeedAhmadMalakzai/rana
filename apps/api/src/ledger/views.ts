import type { Queryable } from '../db/pool';
import { parallel, queryRows } from '../db/pool';
import type { TDistributionPrivate, TDistributionPublic, TOrgRef, TPlaceRef, TPledgePublic } from '../contract/schemas';
import { iso, isoOrThrow, kabulDayStart } from '../common/time';
import { pledgeExpiryCutoff } from '../common/clock';
import { effectivePledgeStatus } from './ledger.repo';

/**
 * Public precision (decision 7, SEC-9): village points are rounded to 2 decimals
 * (about 1 km) and shown only for confirmed villages; record times are public at
 * day precision; small counts of vulnerable groups are not published per delivery.
 */
export const PUBLIC_COORD_DECIMALS = 2;
export const SMALL_COUNT = 5;
const COORD_FACTOR = 10 ** PUBLIC_COORD_DECIMALS;
export const roundCoord = (v: number | null): number | null => (v === null ? null : Math.round(v * COORD_FACTOR) / COORD_FACTOR);

/** Coordinates as the public sees them: rounded, and none for an unconfirmed village. */
export function publicCoords<T extends { lon: number | null; lat: number | null; confirmed: boolean }>(p: T): T {
  return { ...p, lon: p.confirmed ? roundCoord(p.lon) : null, lat: p.confirmed ? roundCoord(p.lat) : null };
}

/** A count published only when it is at least SMALL_COUNT. */
export const suppressSmall = (n: number | null | undefined): number | null => (n === null || n === undefined || n < SMALL_COUNT ? null : n);

/** The start of the Kabul day of an instant, as an ISO timestamp (public day precision). */
export const publicDay = (at: Date): string => kabulDayStart(at).toISOString();

/**
 * One place that turns database rows into the contract shapes, so every
 * endpoint shows a record the same way. Loaders take ids (already filtered
 * and authorised by the caller) and return the records in that order.
 */

export interface OrgCols {
  o_id: string;
  o_slug: string;
  o_name: string;
  o_acronym: string | null;
  o_type: TOrgRef['type'];
  o_status: TOrgRef['status'];
}

export const orgRef = (r: OrgCols): TOrgRef => ({
  id: r.o_id,
  slug: r.o_slug,
  name: r.o_name,
  acronym: r.o_acronym,
  type: r.o_type,
  status: r.o_status,
});

export interface PlaceCols {
  p_id: string | null;
  p_name: string | null;
  p_district: string | null;
  p_lon: number | null;
  p_lat: number | null;
  p_source: TPlaceRef['source'] | null;
  p_confirmed: boolean | null;
  p_code: string | null;
}

export const placeRef = (r: PlaceCols): TPlaceRef | null =>
  r.p_id
    ? {
        id: r.p_id,
        name: r.p_name ?? '',
        districtPcode: r.p_district ?? '',
        lon: r.p_lon,
        lat: r.p_lat,
        source: r.p_source ?? 'field',
        confirmed: r.p_confirmed ?? false,
        code: r.p_code,
      }
    : null;

export interface PlaceRow {
  id: string;
  name: string;
  district_pcode: string;
  lon: number | null;
  lat: number | null;
  source: TPlaceRef['source'];
  confirmed: boolean;
  code: string | null;
}

export const toPlaceRef = (r: PlaceRow): TPlaceRef => ({
  id: r.id,
  name: r.name,
  districtPcode: r.district_pcode,
  lon: r.lon,
  lat: r.lat,
  source: r.source,
  confirmed: r.confirmed,
  code: r.code,
});

export const PLACE_COLUMNS = 'id, name, district_pcode, lon, lat, source, confirmed, code';

// ---------------------------------------------------------------------------
// Distributions
// ---------------------------------------------------------------------------

interface DistributionRow extends OrgCols, PlaceCols {
  id: string;
  reference: string;
  org_id: string;
  emergency_slug: string;
  district_pcode: string;
  district_name: string;
  delivered_on: string;
  households_reached: number;
  level: 1 | 2 | 3 | 4;
  status: TDistributionPublic['status'];
  signed_list_upload_id: string | null;
  recorded_at: Date;
  withdrawn_reason: string | null;
  reached_women: number | null;
  reached_men: number | null;
  reached_girls: number | null;
  reached_boys: number | null;
  female_headed_families: number | null;
  people_with_disabilities: number | null;
  lines: { itemCode: string; quantity: number; pledgeId: string | null }[];
  photo_count: number;
  client_id: string;
  note: string | null;
  gps_lon: number | null;
  gps_lat: number | null;
  gps_accuracy_m: number | null;
  recorded_by: string | null;
  recorded_by_name: string;
  flag_reason: string | null;
  version: number;
  recorded_offline: boolean;
  recorded_via: TDistributionPrivate['recordedVia'];
  public_at: Date | null;
  created_at: Date;
  clock_skew: boolean;
  device_recorded_at: Date | null;
}

const DISTRIBUTION_SQL = `
  SELECT d.id, d.reference, d.org_id, e.slug AS emergency_slug, d.district_pcode, dist.name AS district_name, d.delivered_on,
         d.households_reached, d.level, d.status, d.signed_list_upload_id, d.recorded_at, d.withdrawn_reason,
         d.reached_women, d.reached_men, d.reached_girls, d.reached_boys, d.female_headed_families, d.people_with_disabilities,
         o.id AS o_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status,
         p.id AS p_id, p.name AS p_name, p.district_pcode AS p_district, p.lon AS p_lon, p.lat AS p_lat,
         p.source AS p_source, p.confirmed AS p_confirmed, p.code AS p_code,
         COALESCE((SELECT json_agg(json_build_object('itemCode', l.item_code, 'quantity', l.quantity, 'pledgeId', l.pledge_id) ORDER BY l.line_no)
                     FROM distribution_lines l WHERE l.distribution_id = d.id), '[]'::json) AS lines,
         (SELECT count(*)::int FROM uploads u WHERE u.distribution_id = d.id AND u.kind = 'photo') AS photo_count,
         d.client_id, d.note, d.gps_lon, d.gps_lat, d.gps_accuracy_m, d.recorded_by, d.recorded_by_name, d.flag_reason,
         d.version, d.recorded_offline, d.recorded_via,
         CASE WHEN d.status = 'pending_approval' THEN NULL ELSE COALESCE(d.approved_at, d.created_at) END AS public_at,
         d.created_at, d.clock_skew, d.device_recorded_at
    FROM distributions d
    JOIN emergencies e ON e.id = d.emergency_id
    JOIN districts dist ON dist.pcode = d.district_pcode
    JOIN organisations o ON o.id = d.org_id
    LEFT JOIN places p ON p.id = d.place_id
   WHERE d.id = ANY($1::uuid[])`;

/** The public shape: rounded village point, recording day only, families only (decision 7). */
function toPublic(r: DistributionRow): TDistributionPublic {
  const place = placeRef(r);
  return {
    id: r.id,
    reference: r.reference,
    org: orgRef(r),
    districtPcode: r.district_pcode,
    districtName: r.district_name,
    place: place ? publicCoords(place) : null,
    deliveredOn: r.delivered_on,
    householdsReached: r.households_reached,
    lines: r.lines.map((l) => ({ itemCode: l.itemCode, quantity: l.quantity })),
    level: r.level,
    status: r.status,
    hasPhoto: r.photo_count > 0,
    hasSignedList: r.signed_list_upload_id !== null,
    recordedAt: publicDay(r.recorded_at),
    reached: { families: r.households_reached, women: null, men: null, girls: null, boys: null, femaleHeadedFamilies: null, peopleWithDisabilities: null },
    withdrawnReason: r.withdrawn_reason,
    beingChecked: r.status === 'flagged',
  };
}

/** The organisation's own view (and coordination's): exact point, time and breakdown. */
function toPrivateBase(r: DistributionRow): TDistributionPublic {
  return {
    ...toPublic(r),
    place: placeRef(r),
    recordedAt: isoOrThrow(r.recorded_at),
    reached: {
      families: r.households_reached,
      women: r.reached_women,
      men: r.reached_men,
      girls: r.reached_girls,
      boys: r.reached_boys,
      femaleHeadedFamilies: r.female_headed_families,
      peopleWithDisabilities: r.people_with_disabilities,
    },
  };
}

function ordered<T extends { id: string }>(ids: string[], rows: T[]): T[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is T => r !== undefined);
}

export async function publicDistributions(db: Queryable, ids: string[]): Promise<TDistributionPublic[]> {
  if (!ids.length) return [];
  const rows = await queryRows<DistributionRow>(db, DISTRIBUTION_SQL, [ids]);
  return ordered(ids, rows).map(toPublic);
}

interface EventRow {
  distribution_id: string;
  at: Date;
  action: TDistributionPrivate['history'][number]['action'];
  by_label: string;
  note: string | null;
  changes: { field: string; from: unknown; to: unknown }[];
}

export async function privateDistributions(db: Queryable, ids: string[]): Promise<TDistributionPrivate[]> {
  if (!ids.length) return [];
  const [rows, photos, events, corrections, replies] = await parallel(
    db,
    () => queryRows<DistributionRow>(db, DISTRIBUTION_SQL, [ids]),
    () => queryRows<{ distribution_id: string; id: string; gps_inside_district: boolean | null; taken_at: Date | null; gps_source: 'exif' | 'device' | 'client' | null }>(
      db,
      `SELECT distribution_id, id, gps_inside_district, taken_at, gps_source FROM uploads
        WHERE distribution_id = ANY($1::uuid[]) AND kind = 'photo' ORDER BY created_at, id`,
      [ids],
    ),
    () => queryRows<EventRow>(
      db,
      `SELECT distribution_id, at, action, by_label, note, changes FROM distribution_events
        WHERE distribution_id = ANY($1::uuid[]) ORDER BY at, id`,
      [ids],
    ),
    () => queryRows<{
      distribution_id: string;
      id: string;
      item_code: string;
      field: 'quantity' | 'householdsReached';
      from_value: number;
      to_value: number;
      proposed_by_label: string;
      note: string | null;
      created_at: Date;
    }>(
      db,
      `SELECT distribution_id, id, item_code, field, from_value, to_value, proposed_by_label, note, created_at
         FROM distribution_corrections WHERE distribution_id = ANY($1::uuid[]) AND status = 'proposed'`,
      [ids],
    ),
    () => queryRows<{ distribution_id: string; at: Date; by_label: string; org_label: string; message: string }>(
      db,
      `SELECT distribution_id, at, by_label, org_label, message FROM distribution_replies
        WHERE distribution_id = ANY($1::uuid[]) ORDER BY at, id`,
      [ids],
    ),
  );
  const group = <T extends { distribution_id: string }>(list: T[]): Map<string, T[]> => {
    const m = new Map<string, T[]>();
    for (const x of list) m.set(x.distribution_id, [...(m.get(x.distribution_id) ?? []), x]);
    return m;
  };
  const photosBy = group(photos);
  const eventsBy = group(events);
  const repliesBy = group(replies);
  const correctionBy = new Map(corrections.map((c) => [c.distribution_id, c]));

  return ordered(ids, rows).map((r) => {
    const c = correctionBy.get(r.id);
    const ph = photosBy.get(r.id) ?? [];
    return {
      ...toPrivateBase(r),
      clientId: r.client_id,
      emergencySlug: r.emergency_slug,
      note: r.note,
      photoUploadIds: ph.map((p) => p.id),
      signedListUploadId: r.signed_list_upload_id,
      gps: r.gps_lon !== null && r.gps_lat !== null ? { lon: r.gps_lon, lat: r.gps_lat, accuracyM: r.gps_accuracy_m ?? 0 } : null,
      recordedBy: { id: r.recorded_by, name: r.recorded_by_name },
      history: (eventsBy.get(r.id) ?? []).map((e) => ({
        at: isoOrThrow(e.at),
        action: e.action,
        by: e.by_label,
        note: e.note,
        changes: Array.isArray(e.changes) ? e.changes : [],
      })),
      flagReason: r.flag_reason,
      linePledges: r.lines.map((l) => ({ itemCode: l.itemCode, quantity: l.quantity, pledgeId: l.pledgeId })),
      version: r.version,
      proposedCorrection: c
        ? { id: c.id, itemCode: c.item_code, field: c.field, from: c.from_value, to: c.to_value, by: c.proposed_by_label, note: c.note, at: isoOrThrow(c.created_at) }
        : null,
      replies: (repliesBy.get(r.id) ?? []).map((x) => ({ at: isoOrThrow(x.at), by: x.by_label, org: x.org_label, message: x.message })),
      recordedOffline: r.recorded_offline,
      recordedVia: r.recorded_via,
      publicAt: iso(r.public_at),
      photos: ph.map((p) => ({ id: p.id, gpsInsideDistrict: p.gps_inside_district, takenAt: iso(p.taken_at), gpsSource: p.gps_source })),
      receivedAt: isoOrThrow(r.created_at),
      clockSkew: r.clock_skew,
      deviceRecordedAt: iso(r.device_recorded_at),
    };
  });
}

// ---------------------------------------------------------------------------
// Pledges
// ---------------------------------------------------------------------------

interface PledgeRow extends OrgCols, PlaceCols {
  id: string;
  org_id: string;
  emergency_slug: string;
  district_pcode: string;
  district_name: string;
  item_code: string;
  quantity: number;
  expected_by: string | null;
  status: TPledgePublic['status'];
  created_at: Date;
  funded_by: string | null;
  public_note: string | null;
  fulfilled_on: string | null;
  delivered: number;
  reference: string;
  withdrawn_reason: string | null;
}

const PLEDGE_SQL = `
  SELECT pl.id, pl.org_id, e.slug AS emergency_slug, pl.district_pcode, dist.name AS district_name, pl.item_code, pl.quantity,
         pl.expected_by, pl.status, pl.created_at, pl.funded_by, pl.public_note, pl.fulfilled_on, pl.reference, pl.withdrawn_reason,
         o.id AS o_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status,
         p.id AS p_id, p.name AS p_name, p.district_pcode AS p_district, p.lon AS p_lon, p.lat AS p_lat,
         p.source AS p_source, p.confirmed AS p_confirmed, p.code AS p_code,
         COALESCE((SELECT SUM(l.quantity) FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id
                    WHERE l.pledge_id = pl.id AND d.status IN ('submitted', 'verified', 'flagged')), 0)::bigint AS delivered
    FROM pledges pl
    JOIN emergencies e ON e.id = pl.emergency_id
    JOIN districts dist ON dist.pcode = pl.district_pcode
    JOIN organisations o ON o.id = pl.org_id
    LEFT JOIN places p ON p.id = pl.place_id
   WHERE pl.id = ANY($1::uuid[])`;

export interface PledgeView extends TPledgePublic {
  fulfilledOn: string | null;
}

function toPledge(r: PledgeRow, cutoff: string): PledgeView {
  // An open pledge past its grace period reads as expired before the job marks it (decision 10).
  const status = effectivePledgeStatus(r.status, r.expected_by, cutoff);
  const remaining = status === 'open' || status === 'draft' ? Math.max(0, r.quantity - r.delivered) : 0;
  const place = placeRef(r);
  return {
    id: r.id,
    reference: r.reference,
    org: orgRef(r),
    emergencySlug: r.emergency_slug,
    districtPcode: r.district_pcode,
    districtName: r.district_name,
    place: place ? publicCoords(place) : null,
    itemCode: r.item_code,
    quantity: r.quantity,
    remaining,
    expectedBy: r.expected_by,
    status,
    createdAt: isoOrThrow(r.created_at),
    fundedBy: r.funded_by,
    publicNote: r.public_note,
    delivered: r.delivered,
    withdrawnReason: r.status === 'withdrawn' ? r.withdrawn_reason : null,
    fulfilledOn: r.fulfilled_on,
  };
}

export async function pledgeViews(db: Queryable, ids: string[]): Promise<PledgeView[]> {
  if (!ids.length) return [];
  const rows = await queryRows<PledgeRow>(db, PLEDGE_SQL, [ids]);
  const cutoff = pledgeExpiryCutoff();
  return ordered(ids, rows).map((r) => toPledge(r, cutoff));
}

/** PledgePublic without the internal fulfilledOn field. */
export function stripPledge(p: PledgeView): TPledgePublic {
  const { fulfilledOn: _ignored, ...rest } = p;
  return rest;
}

export async function publicPledges(db: Queryable, ids: string[]): Promise<TPledgePublic[]> {
  return (await pledgeViews(db, ids)).map(stripPledge);
}
