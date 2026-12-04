/**
 * The illustrative ledger for the demo emergency, built deterministically.
 *
 * 1. Anchors: records the design boards show by name (W03 villages, W08/W12
 *    HKRC entries, W15 queue, W19/W24 correction story, NEW_SCREENS decisions 5–6).
 * 2. Fill: whatever each district × item still needs to reach
 *    design/sample_data.txt is split across the six demo organisations.
 *
 * Pure: no database, no clock. demo-plan.spec.ts recomputes the grid from the
 * plan with the server's rules and compares it with the sample data.
 */
import { DEMO_DISTRICTS, GRID_KEYS, GridKey, ITEM_BY_KEY } from './targets';

export type OrgKey = 'hkrc' | 'northlight' | 'kvdo' | 'pamir' | 'gsp' | 'spinghar';
export type PlanStatus = 'pending_approval' | 'submitted' | 'verified' | 'flagged' | 'rejected' | 'withdrawn';
export type PhotoKind = 'inside' | 'outside' | 'nogps';

export interface PlanPlace {
  key: string;
  district: string;
  name: string;
  families: number | null;
  code: string | null;
  /** 'osm' = use the OpenStreetMap place with this name in the district when present. */
  prefer: 'osm' | 'field';
  access?: 'truck' | 'small_car' | 'on_foot' | 'cut_off';
}

export interface PlanPledge {
  key: string;
  org: OrgKey;
  district: string;
  place: string | null;
  item: string;
  quantity: number;
  status: 'draft' | 'open' | 'fulfilled' | 'withdrawn';
  expectedBy: string | null;
  createdAt: string;
  fulfilledOn?: string | null;
  fundedBy?: string | null;
  publicNote?: string | null;
  by: string;
}

export interface PlanLine {
  item: string;
  quantity: number;
  pledge?: string;
}

export type PlanAction =
  | 'submitted' | 'edited' | 'verified' | 'flagged' | 'rejected' | 'level_changed' | 'withdrawn' | 'sent_for_approval' | 'approved'
  | 'correction_proposed' | 'correction_accepted' | 'correction_declined' | 'replied' | 'asked';

export interface PlanEvent {
  at: string;
  action: PlanAction;
  /** person key, 'coordinator', 'coordinator2', 'monitor' or 'system' */
  by: string;
  note?: string | null;
  changes?: { field: string; from: unknown; to: unknown }[];
}

export interface PlanReached {
  women?: number;
  men?: number;
  girls?: number;
  boys?: number;
  femaleHeadedFamilies?: number;
  peopleWithDisabilities?: number;
}

export interface PlanDistribution {
  key: string;
  reference: string;
  org: OrgKey;
  district: string;
  place: string | null;
  deliveredOn: string;
  recordedAt: string;
  households: number;
  lines: PlanLine[];
  status: PlanStatus;
  level: 1 | 2 | 3 | 4;
  thirdParty: boolean;
  photos: PhotoKind[];
  signedList: boolean;
  by: string;
  offline: boolean;
  via: 'web' | 'ios' | 'android' | 'bulk';
  note?: string | null;
  flagReason?: string | null;
  rejectReason?: string | null;
  withdrawnReason?: string | null;
  gps?: { lon: number; lat: number; accuracyM: number } | null;
  reached?: PlanReached | null;
  version: number;
  events: PlanEvent[];
}

export interface DemoPlan {
  places: PlanPlace[];
  pledges: PlanPledge[];
  distributions: PlanDistribution[];
}

const CONSULT = 'HLTH-MHT-CONSULT';
export const COUNTED = new Set<PlanStatus>(['submitted', 'verified', 'flagged']);
const NOORGAL = 'AF1514';
const CHAWKAY = 'AF1509';

/** People who record entries, by organisation (keys resolve to seeded users). */
export const RECORDERS: Record<OrgKey, string[]> = {
  hkrc: ['farida', 'hamid', 'zarghuna', 'mirwais', 'farida'],
  northlight: ['laila'],
  kvdo: ['gulrahman'],
  pamir: ['shabnam'],
  gsp: ['tom'],
  spinghar: ['habib'],
};

// ---------------------------------------------------------------------------
// Deterministic helpers
// ---------------------------------------------------------------------------

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32 */
export function rng(seed: string): () => number {
  let a = hashString(seed);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const sept = (day: number): string => `2025-09-${String(day).padStart(2, '0')}`;
/** Local Kabul time (UTC+4:30) to an ISO UTC timestamp. */
export function kabul(day: number, hh: number, mm: number): string {
  const d = new Date(Date.UTC(2025, 8, day, hh, mm) - 270 * 60_000);
  return d.toISOString().replace('.000Z', 'Z');
}
const addHours = (iso: string, h: number): string => new Date(Date.parse(iso) + h * 3_600_000).toISOString().replace('.000Z', 'Z');

export function householdsFor(item: string, qty: number): number {
  if (item === 'NFI-BLANKET') return Math.max(1, Math.ceil(qty / 4));
  if (item === CONSULT) return Math.max(1, Math.ceil(qty / 2));
  return qty;
}

function reachedFor(families: number, r: () => number): PlanReached {
  const people = families * 7;
  const women = Math.round(people * (0.25 + r() * 0.02));
  const men = Math.round(people * (0.23 + r() * 0.02));
  const girls = Math.round(people * (0.26 + r() * 0.01));
  return {
    women,
    men,
    girls,
    boys: Math.max(0, people - women - men - girls),
    femaleHeadedFamilies: Math.round(families * (0.1 + r() * 0.06)),
    peopleWithDisabilities: Math.round(families * (0.03 + r() * 0.03)),
  };
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

interface DistSpec {
  ref?: string;
  key?: string;
  org: OrgKey;
  d: string;
  place?: string | null;
  day: number;
  time?: [number, number];
  lines: [GridKey | 'consult', number, string?][];
  hh?: number;
  status?: PlanStatus;
  level?: 1 | 2 | 3 | 4;
  photos?: PhotoKind[];
  signed?: boolean;
  by?: string;
  via?: PlanDistribution['via'];
  offline?: boolean;
  sentAt?: [number, number, number];
  note?: string;
  flag?: { reason: string; day: number; time: [number, number] };
  reject?: string;
  withdrawn?: string;
  gps?: { lon: number; lat: number; accuracyM: number };
  reached?: PlanReached | 'auto';
  events?: PlanEvent[];
  version?: number;
  verifiedDay?: [number, number, number];
}

const itemOf = (k: GridKey | 'consult'): string => (k === 'consult' ? CONSULT : ITEM_BY_KEY[k]);

class PlanBuilder {
  readonly places: PlanPlace[] = [];
  readonly pledges: PlanPledge[] = [];
  readonly distributions: PlanDistribution[] = [];
  private readonly usedRefs = new Set<string>();
  private nextRef = 4700;
  private seq = 0;

  place(district: string, key: string, name: string, families: number | null, extra: Partial<PlanPlace> = {}): void {
    this.places.push({ key: `${district}:${key}`, district, name, families, code: null, prefer: 'field', ...extra });
  }

  pledge(p: Omit<PlanPledge, 'key' | 'place' | 'by'> & { key: string; place?: string | null; by?: string }): string {
    const key = `pledge:${p.key}`;
    this.pledges.push({ ...p, key, place: p.place ? `${p.district}:${p.place}` : null, by: p.by ?? RECORDERS[p.org][0]! });
    return key;
  }

  reserveRef(ref: string): void {
    this.usedRefs.add(ref);
  }

  private newRef(): string {
    let ref: string;
    do ref = `RL-25-${String(this.nextRef++).padStart(6, '0')}`;
    while (this.usedRefs.has(ref));
    this.usedRefs.add(ref);
    return ref;
  }

  dist(s: DistSpec): PlanDistribution {
    const ref = s.ref ?? this.newRef();
    if (s.ref) this.usedRefs.add(s.ref);
    const r = rng(`dist:${ref}`);
    const lines: PlanLine[] = s.lines.map(([k, q, pledge]) => ({ item: itemOf(k), quantity: q, ...(pledge ? { pledge: `pledge:${pledge}` } : {}) }));
    const hh = s.hh ?? Math.max(...lines.map((l) => householdsFor(l.item, l.quantity)));
    const [h, m] = s.time ?? [9 + Math.floor(r() * 8), Math.floor(r() * 60)];
    const deliveredAt = kabul(s.day, h, m);
    const offline = s.offline ?? false;
    const recordedAt = s.sentAt ? kabul(s.sentAt[0], s.sentAt[1], s.sentAt[2]) : offline ? addHours(deliveredAt, 5) : addHours(deliveredAt, 1);
    const status = s.status ?? 'verified';
    const level = s.level ?? 1;
    const by = s.by ?? RECORDERS[s.org][this.seq++ % RECORDERS[s.org].length]!;
    const events: PlanEvent[] = s.events ?? [];
    if (!s.events) {
      if (status === 'pending_approval') events.push({ at: recordedAt, action: 'sent_for_approval', by });
      else events.push({ at: recordedAt, action: 'submitted', by, note: level > 1 ? `Sent with evidence, level ${level}` : null });
      if (status === 'verified') {
        const v = s.verifiedDay ? kabul(...s.verifiedDay) : addHours(recordedAt, 18 + Math.floor(r() * 20));
        events.push({ at: v, action: 'verified', by: level === 4 ? 'monitor' : 'coordinator', note: level === 4 ? 'Checked against the signed list and photos by a third-party monitor.' : null });
      }
      if (status === 'flagged' && s.flag) events.push({ at: kabul(s.flag.day, s.flag.time[0], s.flag.time[1]), action: 'flagged', by: 'coordinator', note: s.flag.reason });
      if (status === 'rejected') events.push({ at: addHours(recordedAt, 20), action: 'rejected', by: 'coordinator', note: s.reject ?? null });
      if (status === 'withdrawn') events.push({ at: addHours(recordedAt, 26), action: 'withdrawn', by, note: s.withdrawn ?? null });
    }
    const d: PlanDistribution = {
      key: s.key ?? `dist:${ref}`,
      reference: ref,
      org: s.org,
      district: s.d,
      place: s.place ? `${s.d}:${s.place}` : null,
      deliveredOn: sept(s.day),
      recordedAt,
      households: hh,
      lines,
      status,
      level,
      thirdParty: level === 4,
      photos: s.photos ?? (level >= 2 ? ['inside'] : []),
      signedList: s.signed ?? level === 3,
      by,
      offline,
      via: s.via ?? (offline ? 'android' : 'web'),
      note: s.note ?? null,
      flagReason: status === 'flagged' ? (s.flag?.reason ?? null) : null,
      rejectReason: status === 'rejected' ? (s.reject ?? null) : null,
      withdrawnReason: status === 'withdrawn' ? (s.withdrawn ?? null) : null,
      gps: s.gps ?? null,
      reached: s.reached === 'auto' ? reachedFor(hh, r) : (s.reached ?? null),
      version: s.version ?? 1,
      events,
    };
    this.distributions.push(d);
    return d;
  }
}

// ---------------------------------------------------------------------------
// Totals with the server's rules (used for the fill and by the spec)
// ---------------------------------------------------------------------------

export interface CellTotals {
  delivered: number;
  promised: number;
}

export function planTotals(plan: Pick<DemoPlan, 'pledges' | 'distributions'>, district: string, item: string): CellTotals {
  let delivered = 0;
  const against = new Map<string, number>();
  for (const d of plan.distributions) {
    if (!COUNTED.has(d.status)) continue;
    for (const l of d.lines) {
      if (l.pledge) against.set(l.pledge, (against.get(l.pledge) ?? 0) + l.quantity);
      if (d.district === district && l.item === item) delivered += l.quantity;
    }
  }
  let promised = 0;
  for (const p of plan.pledges) {
    if (p.status !== 'open' || p.district !== district || p.item !== item) continue;
    promised += Math.max(0, p.quantity - (against.get(p.key) ?? 0));
  }
  return { delivered, promised };
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

const CHUNK: Record<GridKey, number> = { tent: 60, esk: 40, food: 120, hyg: 100, blanket: 400, cash: 60 };

/** Which demo organisations deliver an item in a province, with their share. */
function orgsFor(province: string, key: GridKey): [OrgKey, number][] {
  const kunar = province === 'Kunar';
  const nangarhar = province === 'Nangarhar';
  switch (key) {
    case 'tent':
      return kunar ? [['hkrc', 0.5], ['gsp', 0.5]] : nangarhar ? [['gsp', 0.7], ['spinghar', 0.3]] : [['gsp', 1]];
    case 'esk':
      return kunar ? [['gsp', 0.7], ['hkrc', 0.3]] : nangarhar ? [['spinghar', 0.6], ['gsp', 0.4]] : [['gsp', 1]];
    case 'food':
      return kunar ? [['kvdo', 0.6], ['hkrc', 0.4]] : nangarhar ? [['spinghar', 0.6], ['kvdo', 0.4]] : [['kvdo', 1]];
    case 'hyg':
      return kunar ? [['northlight', 0.7], ['pamir', 0.3]] : nangarhar ? [['northlight', 0.6], ['spinghar', 0.4]] : [['northlight', 1]];
    case 'blanket':
      return kunar ? [['northlight', 0.6], ['kvdo', 0.25], ['hkrc', 0.15]] : nangarhar ? [['northlight', 0.7], ['spinghar', 0.3]] : [['northlight', 1]];
    case 'cash':
      return [['northlight', 0.8], ['spinghar', 0.2]];
  }
}

function splitByWeight(amount: number, orgs: [OrgKey, number][]): [OrgKey, number][] {
  const parts = orgs.map(([o, w]) => [o, Math.floor(amount * w)] as [OrgKey, number]);
  const used = parts.reduce((s, [, n]) => s + n, 0);
  parts[0]![1] += amount - used;
  return parts.filter(([, n]) => n > 0);
}

function chunks(amount: number, size: number): number[] {
  const n = Math.max(1, Math.ceil(amount / size));
  const base = Math.floor(amount / n);
  return Array.from({ length: n }, (_, i) => base + (i < amount - base * n ? 1 : 0));
}

/** OSM places the fill attaches entries to; resolved by name in the district, otherwise district-level. */
const FILL_PLACES: Record<string, string[]> = {
  AF1509: ['diwagal', 'aridesh'],
  AF0612: ['osm:Solandy', 'osm:Qala shahi', 'osm:Lamatak'],
  AF0606: ['osm:Taran', 'osm:Kata Sang', 'osm:Sayed Abad'],
  AF1510: ['osm:Anzar', 'osm:Bar Caparay'],
  AF0602: ['osm:Barabad', 'osm:Qasemabad'],
  AF0601: ['osm:Angoor Bagh', 'osm:Naringe Bagh'],
  AF1507: ['osm:Nangalam', 'osm:Khara'],
};

export function buildDemoPlan(): DemoPlan {
  const b = new PlanBuilder();

  // --- Noorgal villages (NEW_SCREENS decision 5) ---------------------------------
  b.place(NOORGAL, 'noorgal-centre', 'Noorgal centre', 1180, { code: 'AF1514-0003', access: 'truck' });
  b.place(NOORGAL, 'sayedergad', 'Sayedergad', 760, { prefer: 'osm', access: 'on_foot' });
  b.place(NOORGAL, 'wetran', 'Wetran', 610, { access: 'cut_off' });
  b.place(NOORGAL, 'mazar-dara', 'Mazar Dara', 540, { code: 'AF1514-0012', access: 'truck' });
  b.place(NOORGAL, 'wadir', 'Wadir', 310, { access: 'on_foot' });
  b.place(NOORGAL, 'shalatak', 'Shalatak', 240, { access: 'truck' });
  b.place(NOORGAL, 'kandi', 'Kandi', 85, { access: 'truck' });
  // "8 smaller places": 826 families, 306 tents and 574 food baskets covered.
  b.place(NOORGAL, 'kandi-bagh', 'Kandi Bagh', 180, { access: 'small_car' });
  b.place(NOORGAL, 'bar-kandi', 'Bar Kandi', 75, { access: 'small_car' });
  b.place(NOORGAL, 'shal', 'Shal', 300, { access: 'small_car' });
  b.place(NOORGAL, 'dewa-gal', 'Dewa Gal', 199, { access: 'on_foot' });
  b.place(NOORGAL, 'lar-wetran', 'Lar Wetran', 24, { access: 'on_foot' });
  b.place(NOORGAL, 'mazar-dara-bala', 'Mazar Dara Bala', 20, { access: 'on_foot' });
  b.place(NOORGAL, 'sayedergad-kalay', 'Sayedergad Kalay', 16, { access: 'on_foot' });
  b.place(NOORGAL, 'noorgal-payan', 'Noorgal Payan', 12, { access: 'small_car' });
  b.place(CHAWKAY, 'diwagal', 'Diwagal', null);
  b.place(CHAWKAY, 'aridesh', 'Aridesh', null);

  for (const ref of ['RL-25-000287', 'RL-25-001121', 'RL-25-001144', 'RL-25-001160', 'RL-25-001171', 'RL-25-001185', 'RL-25-001187', 'RL-25-001199', 'RL-25-001202', 'RL-25-004751', 'RL-25-004812']) {
    b.reserveRef(ref);
  }

  // --- Noorgal tents (decision 6: HKRC 1,073 + 80 promised; GSP 300 + 91) --------
  const hkrcTentMd = b.pledge({ key: 'hkrc-tent-mazar-dara', org: 'hkrc', district: NOORGAL, place: 'mazar-dara', item: 'SHL-TENT-FAM', quantity: 200, status: 'open', expectedBy: sept(13), createdAt: kabul(5, 10, 0), fundedBy: 'Pooled emergency fund', by: 'farida' }).replace('pledge:', '');
  b.dist({
    ref: 'RL-25-000287', org: 'hkrc', d: NOORGAL, place: 'mazar-dara', day: 12, time: [12, 40], sentAt: [12, 13, 52], lines: [['tent', 120, hkrcTentMd]],
    status: 'submitted', level: 3, photos: ['inside', 'inside', 'inside'], signed: true, by: 'farida', via: 'android', reached: 'auto',
    note: 'Waybill WB-HK-0912 from the Jalalabad warehouse.',
  });
  b.dist({ ref: 'RL-25-001171', org: 'hkrc', d: NOORGAL, place: 'kandi-bagh', day: 9, lines: [['tent', 180]], status: 'verified', level: 4, photos: ['inside', 'inside'], signed: true, by: 'farida', reached: 'auto' });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'bar-kandi', day: 10, lines: [['tent', 60]], status: 'verified', level: 2, by: 'hamid', via: 'android', offline: true });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'noorgal-centre', day: 3, lines: [['tent', 150]], status: 'verified', level: 3, by: 'farida' });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'noorgal-centre', day: 5, lines: [['tent', 140]], status: 'verified', level: 2, by: 'hamid', via: 'android' });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'noorgal-centre', day: 7, lines: [['tent', 133]], status: 'verified', level: 2, by: 'zarghuna', via: 'android' });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'noorgal-centre', day: 9, lines: [['tent', 120]], status: 'submitted', level: 1, by: 'mirwais', via: 'android', offline: true });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'sayedergad', day: 6, lines: [['tent', 150]], status: 'verified', level: 2, by: 'farida' });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'shalatak', day: 4, lines: [['tent', 20]], status: 'verified', level: 1, by: 'hamid' });
  b.dist({ org: 'gsp', d: NOORGAL, place: 'mazar-dara', day: 11, lines: [['tent', 40]], hh: 40, status: 'verified', level: 2, note: 'Includes 14 households also on the HKRC list; checked with HKRC.' });
  b.dist({ org: 'gsp', d: NOORGAL, place: 'shal', day: 5, lines: [['tent', 35]], status: 'verified', level: 2 });
  b.dist({ org: 'gsp', d: NOORGAL, place: 'noorgal-centre', day: 4, lines: [['tent', 42]], status: 'verified', level: 3 });
  b.dist({ org: 'gsp', d: NOORGAL, place: 'noorgal-centre', day: 8, lines: [['tent', 40]], status: 'submitted', level: 2 });
  b.dist({ org: 'gsp', d: NOORGAL, place: 'sayedergad', day: 7, lines: [['tent', 50]], status: 'verified', level: 1 });
  b.dist({ org: 'gsp', d: NOORGAL, place: 'wetran', day: 3, lines: [['tent', 70]], status: 'verified', level: 2 });
  b.dist({ org: 'gsp', d: NOORGAL, place: 'kandi', day: 6, lines: [['tent', 23]], status: 'verified', level: 1 });
  b.pledge({ key: 'gsp-tent-noorgal-centre', org: 'gsp', district: NOORGAL, place: 'noorgal-centre', item: 'SHL-TENT-FAM', quantity: 35, status: 'open', expectedBy: sept(16), createdAt: kabul(8, 15, 0), fundedBy: 'Gulf Relief Foundation' });
  b.pledge({ key: 'gsp-tent-wadir', org: 'gsp', district: NOORGAL, place: 'wadir', item: 'SHL-TENT-FAM', quantity: 25, status: 'open', expectedBy: sept(16), createdAt: kabul(8, 15, 5) });
  b.pledge({ key: 'gsp-tent-dewa-gal', org: 'gsp', district: NOORGAL, place: 'dewa-gal', item: 'SHL-TENT-FAM', quantity: 31, status: 'open', expectedBy: sept(16), createdAt: kabul(8, 15, 10) });

  // --- Noorgal food (W03 villages; the W24 correction story) -----------------------
  b.dist({ ref: 'RL-25-001160', org: 'hkrc', d: NOORGAL, place: 'noorgal-centre', day: 8, lines: [['food', 400]], status: 'verified', level: 3, by: 'farida', note: 'Three villages collected at Noorgal centre.' });
  const hkrcFoodNc = b.pledge({ key: 'hkrc-food-noorgal-centre', org: 'hkrc', district: NOORGAL, place: 'noorgal-centre', item: 'FOOD-BASKET-1M', quantity: 450, status: 'fulfilled', expectedBy: sept(11), createdAt: kabul(6, 9, 0), fulfilledOn: sept(11), fundedBy: 'Pooled emergency fund', by: 'farida' }).replace('pledge:', '');
  b.dist({
    ref: 'RL-25-004812', org: 'hkrc', d: NOORGAL, place: 'noorgal-centre', day: 11, time: [13, 5], sentAt: [11, 16, 40], lines: [['food', 450, hkrcFoodNc]], hh: 450,
    status: 'flagged', level: 3, photos: ['inside', 'inside', 'nogps'], signed: true, by: 'farida', via: 'android', offline: true,
    note: 'Second round. Village shura helped with the list.',
    gps: { lon: 70.8152, lat: 34.7231, accuracyM: 9 },
    reached: { women: 810, men: 760, girls: 800, boys: 780, femaleHeadedFamilies: 63, peopleWithDisabilities: 21 },
    flag: { reason: 'Signed list has 400 names. 50 baskets went to Wetran on the same truck, please record them there.', day: 12, time: [9, 40] },
    events: [
      { at: kabul(11, 16, 40), action: 'submitted', by: 'farida', note: 'Recorded on the phone offline at 13:05; sent with a signed list, level 3' },
      { at: kabul(12, 9, 40), action: 'correction_proposed', by: 'coordinator', note: 'Signed list has 400 names. 50 baskets went to Wetran on the same truck, please record them there.', changes: [{ field: 'lines[0].quantity', from: 450, to: 400 }] },
      { at: kabul(12, 9, 40), action: 'flagged', by: 'coordinator', note: 'Quantity: signed list has 400 names.' },
    ],
  });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'sayedergad', day: 6, lines: [['food', 200]], status: 'verified', level: 2, by: 'zarghuna', via: 'android' });
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'mazar-dara', day: 5, lines: [['food', 250]], status: 'verified', level: 2, by: 'hamid' });
  b.dist({ ref: 'RL-25-001121', org: 'hkrc', d: NOORGAL, place: 'shal', day: 4, lines: [['food', 300]], status: 'verified', level: 2, by: 'farida' });
  b.pledge({ key: 'hkrc-food-wadir', org: 'hkrc', district: NOORGAL, place: 'wadir', item: 'FOOD-BASKET-1M', quantity: 150, status: 'open', expectedBy: sept(18), createdAt: kabul(10, 11, 0), fundedBy: 'Pooled emergency fund', publicNote: 'Carried on foot for the last 3 km.', by: 'farida' });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'noorgal-centre', day: 5, lines: [['food', 120]], status: 'verified', level: 2 });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'sayedergad', day: 4, lines: [['food', 150]], status: 'verified', level: 1 });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'wetran', day: 3, lines: [['food', 180]], status: 'verified', level: 2 });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'wetran', day: 6, lines: [['food', 90]], status: 'verified', level: 1 });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'mazar-dara', day: 6, lines: [['food', 140]], status: 'verified', level: 3 });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'kandi', day: 5, lines: [['food', 55]], status: 'verified', level: 1 });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'shalatak', day: 5, lines: [['food', 85]], status: 'verified', level: 2 });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'shalatak', day: 8, lines: [['food', 60]], status: 'submitted', level: 1 });
  b.dist({ org: 'kvdo', d: NOORGAL, place: 'bar-kandi', day: 7, lines: [['food', 75]], status: 'verified', level: 2 });
  for (const [place, qty] of [['wadir', 20], ['wetran', 90], ['sayedergad', 150], ['dewa-gal', 199]] as const) {
    b.pledge({ key: `kvdo-food-${place}`, org: 'kvdo', district: NOORGAL, place, item: 'FOOD-BASKET-1M', quantity: qty, status: 'open', expectedBy: sept(14), createdAt: kabul(9, 14, 0), fundedBy: 'Pooled emergency fund' });
  }

  // --- Noorgal hygiene, blankets, cash, health -----------------------------------
  const hygPledge = b.pledge({ key: 'hkrc-hyg-noorgal', org: 'hkrc', district: NOORGAL, item: 'WASH-HYG-KIT', quantity: 275, status: 'open', expectedBy: sept(10), createdAt: kabul(3, 10, 0), by: 'farida' }).replace('pledge:', '');
  b.dist({ org: 'hkrc', d: NOORGAL, place: 'sayedergad', day: 9, lines: [['hyg', 210, hygPledge]], status: 'verified', level: 2, by: 'hamid', via: 'android' });
  b.dist({ org: 'northlight', d: NOORGAL, place: 'kandi', day: 10, lines: [['hyg', 85]], status: 'verified', level: 2 });
  b.dist({ ref: 'RL-25-001202', org: 'hkrc', d: NOORGAL, place: 'mazar-dara', day: 12, lines: [['blanket', 480]], hh: 120, status: 'submitted', level: 1, by: 'farida' });
  b.dist({ ref: 'RL-25-004751', org: 'hkrc', d: NOORGAL, place: 'noorgal-centre', day: 10, lines: [['blanket', 400]], hh: 100, status: 'verified', level: 4, photos: ['inside', 'inside'], signed: true, by: 'farida', verifiedDay: [12, 8, 15] });
  b.pledge({ key: 'northlight-hyg-blanket-noorgal', org: 'northlight', district: NOORGAL, item: 'NFI-BLANKET', quantity: 170, status: 'open', expectedBy: sept(15), createdAt: kabul(9, 10, 0), fundedBy: 'Nordic Humanitarian Fund' });
  b.pledge({ key: 'northlight-cash-noorgal', org: 'northlight', district: NOORGAL, item: 'CASH-MPC', quantity: 79, status: 'open', expectedBy: sept(15), createdAt: kabul(9, 10, 5), fundedBy: 'Nordic Humanitarian Fund' });
  b.dist({ org: 'pamir', d: NOORGAL, place: 'noorgal-centre', day: 4, lines: [['consult', 820]], status: 'verified', level: 2 });
  b.dist({ org: 'pamir', d: NOORGAL, place: 'sayedergad', day: 7, lines: [['consult', 760]], status: 'verified', level: 1 });
  b.dist({ org: 'pamir', d: NOORGAL, place: 'mazar-dara', day: 10, lines: [['consult', 730]], status: 'submitted', level: 2 });

  // --- Chawkay (W08, W12, W15) ----------------------------------------------------
  const hkrcBlanketCh = b.pledge({ key: 'hkrc-blanket-chawkay', org: 'hkrc', district: CHAWKAY, item: 'NFI-BLANKET', quantity: 100, status: 'open', expectedBy: sept(20), createdAt: kabul(7, 9, 0), by: 'farida' }).replace('pledge:', '');
  b.dist({ org: 'hkrc', d: CHAWKAY, day: 8, lines: [['blanket', 40, hkrcBlanketCh]], hh: 10, status: 'verified', level: 2, by: 'hamid' });
  b.dist({ ref: 'RL-25-001199', org: 'hkrc', d: CHAWKAY, place: 'diwagal', day: 11, lines: [['blanket', 230]], hh: 58, status: 'verified', level: 1, by: 'farida', note: 'Signed list to follow.' });
  b.dist({
    ref: 'RL-25-001144', org: 'hkrc', d: CHAWKAY, day: 6, lines: [['blanket', 650]], hh: 160, status: 'verified', level: 2, by: 'farida', version: 2,
    events: [
      { at: kabul(6, 15, 10), action: 'submitted', by: 'farida' },
      { at: kabul(7, 10, 2), action: 'edited', by: 'farida', note: 'Corrected the number of households.', changes: [{ field: 'householdsReached', from: 170, to: 160 }] },
      { at: kabul(8, 11, 30), action: 'verified', by: 'coordinator' },
    ],
  });
  const dispute = 'Kunar Valley Development Org. entry RL-25-001185 has the same village, date and count.';
  b.dist({
    ref: 'RL-25-001187', org: 'hkrc', d: CHAWKAY, place: 'aridesh', day: 10, lines: [['food', 90]], hh: 90, status: 'flagged', level: 3, signed: true, by: 'farida', version: 3,
    flag: { reason: dispute, day: 12, time: [9, 14] },
    events: [
      { at: kabul(10, 17, 20), action: 'submitted', by: 'farida' },
      { at: kabul(11, 9, 5), action: 'edited', by: 'farida', note: 'Added the signed list.', changes: [{ field: 'signedListUploadId', from: null, to: 'attached' }] },
      { at: kabul(11, 16, 2), action: 'edited', by: 'farida', note: 'Corrected the number of households.', changes: [{ field: 'householdsReached', from: 95, to: 90 }] },
      { at: kabul(12, 9, 14), action: 'flagged', by: 'coordinator', note: dispute },
    ],
  });
  b.dist({
    ref: 'RL-25-001185', org: 'kvdo', d: CHAWKAY, place: 'aridesh', day: 10, lines: [['food', 90]], hh: 90, status: 'flagged', level: 1,
    flag: { reason: 'Hindu Kush Relief Committee entry RL-25-001187 has the same village, date and count.', day: 12, time: [9, 15] },
  });
  b.pledge({ key: 'gsp-tent-chawkay', org: 'gsp', district: CHAWKAY, item: 'SHL-TENT-FAM', quantity: 100, status: 'open', expectedBy: sept(19), createdAt: kabul(10, 9, 30), fundedBy: 'Gulf Relief Foundation' });
  b.pledge({ key: 'hkrc-tent-chawkay', org: 'hkrc', district: CHAWKAY, item: 'SHL-TENT-FAM', quantity: 11, status: 'open', expectedBy: sept(17), createdAt: kabul(11, 10, 0), by: 'farida' });
  // Verification queue (W15)
  b.dist({ org: 'northlight', d: CHAWKAY, place: 'diwagal', day: 12, time: [10, 20], sentAt: [12, 11, 10], lines: [['hyg', 400]], status: 'submitted', level: 2, photos: ['inside', 'inside'] });
  b.dist({ org: 'kvdo', d: CHAWKAY, place: 'aridesh', day: 12, time: [8, 50], sentAt: [12, 9, 30], lines: [['food', 650]], status: 'submitted', level: 1, photos: [] });
  b.dist({ org: 'spinghar', d: 'AF0612', day: 11, time: [14, 30], sentAt: [11, 15, 40], lines: [['cash', 90]], status: 'submitted', level: 3, signed: true, note: 'Bank partner transfer; list attached.' });
  b.dist({ org: 'kvdo', d: 'AF1504', day: 11, time: [11, 10], sentAt: [11, 12, 2], lines: [['blanket', 600]], status: 'submitted', level: 2 });
  b.dist({ org: 'spinghar', d: 'AF0612', day: 11, time: [10, 5], sentAt: [11, 10, 45], lines: [['esk', 60]], status: 'submitted', level: 1, photos: ['outside'] });
  b.dist({ org: 'pamir', d: 'AF1510', day: 10, time: [17, 30], sentAt: [10, 18, 20], lines: [['consult', 310]], status: 'submitted', level: 1 });

  // --- Entries that do not count -----------------------------------------------------
  b.dist({ org: 'spinghar', d: 'AF0612', day: 9, lines: [['food', 50]], status: 'rejected', level: 1, reject: 'Duplicate of an entry already in the ledger for the same day.' });
  b.dist({ org: 'kvdo', d: 'AF1504', day: 8, lines: [['hyg', 30]], status: 'rejected', level: 1, reject: 'Hygiene kits were delivered in Chawkay, not Narang.' });
  b.dist({ org: 'gsp', d: 'AF1510', day: 12, lines: [['tent', 20]], status: 'withdrawn', level: 1, withdrawn: 'Truck turned back at the landslide; delivered on 13 Sep instead.' });
  b.dist({ org: 'hkrc', d: CHAWKAY, place: 'diwagal', day: 12, lines: [['hyg', 30]], status: 'pending_approval', level: 1, by: 'hamid', via: 'android' });
  b.pledge({ key: 'hkrc-esk-chawkay-draft', org: 'hkrc', district: CHAWKAY, item: 'SHL-ESK', quantity: 50, status: 'draft', expectedBy: sept(22), createdAt: kabul(12, 14, 0), by: 'farida' });
  b.pledge({ key: 'gsp-tent-khas-kunar-withdrawn', org: 'gsp', district: 'AF1510', item: 'SHL-TENT-FAM', quantity: 40, status: 'withdrawn', expectedBy: sept(15), createdAt: kabul(6, 9, 0) });

  // --- Fill every district × item up to the sample numbers ---------------------------
  let fillIndex = 0;
  for (const district of DEMO_DISTRICTS) {
    const placeKeys = FILL_PLACES[district.pcode] ?? [];
    for (const key of GRID_KEYS) {
      const item = ITEM_BY_KEY[key];
      const [targetD, targetP] = district.cells[key];
      const have = planTotals(b, district.pcode, item);
      const restD = targetD - have.delivered;
      const restP = targetP - have.promised;
      if (restD < 0 || restP < 0) throw new Error(`Anchors exceed the sample for ${district.pcode} ${key}: delivered ${have.delivered}/${targetD}, promised ${have.promised}/${targetP}`);
      const r = rng(`fill:${district.pcode}:${key}`);
      for (const [org, amount] of splitByWeight(restD, orgsFor(district.province, key))) {
        for (const qty of chunks(amount, CHUNK[key])) {
          const i = fillIndex++;
          const roll = r();
          const status: PlanStatus = roll < 0.66 ? 'verified' : roll < 0.86 ? 'submitted' : roll < 0.9 ? 'flagged' : 'verified';
          const levels: (1 | 2 | 3 | 4)[] = status === 'verified' ? [1, 2, 2, 3, 3, 4] : status === 'submitted' ? [1, 2, 3] : [1, 2];
          const level = levels[Math.floor(r() * levels.length)]!;
          const day = 2 + Math.floor(r() * 10);
          const placeKey = placeKeys.length && r() < 0.6 ? placeKeys[i % placeKeys.length]! : null;
          let pledge: string | undefined;
          if (i % 6 === 0) {
            pledge = `fill-${district.pcode}-${key}-${i}`;
            b.pledge({ key: pledge, org, district: district.pcode, item, quantity: qty, status: 'fulfilled', expectedBy: sept(Math.min(30, day + (i % 12 === 0 ? -1 : 2))), createdAt: kabul(Math.max(1, day - 2), 10, 0), fulfilledOn: sept(day) });
          }
          b.dist({
            org, d: district.pcode, place: placeKey, day, lines: [[key, qty, pledge]], status, level,
            photos: level >= 2 ? (r() < 0.5 ? ['inside'] : ['inside', 'inside']) : r() < 0.3 ? ['nogps'] : [],
            flag: status === 'flagged' ? { reason: r() < 0.5 ? 'Count differs from the signed list.' : 'Photo GPS is outside the village.', day: Math.min(12, day + 1), time: [10, 0] } : undefined,
            reached: level >= 2 ? 'auto' : undefined,
            offline: r() < 0.25,
          });
        }
      }
      if (restP > 0) {
        const orgs = splitByWeight(restP, orgsFor(district.province, key).slice(0, 2));
        for (const [org, amount] of orgs) {
          b.pledge({ key: `fill-open-${district.pcode}-${key}-${org}`, org, district: district.pcode, item, quantity: amount, status: 'open', expectedBy: sept(13 + Math.floor(r() * 8)), createdAt: kabul(6 + Math.floor(r() * 6), 11, 0) });
        }
      }
    }
  }
  return { places: b.places, pledges: b.pledges, distributions: b.distributions };
}
