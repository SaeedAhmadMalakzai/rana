/**
 * Demo data: six fictional organisations, a coordinator, an admin, the demo
 * ledger for the real 2025 Kunar–Nangarhar earthquake, the Eastern flash
 * floods, two closed past disasters with real OCHA figures, and the story
 * records the design boards show. Everything is an upsert keyed on
 * deterministic ids, so the seed can run again.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { hashPassword, verifyPassword } from '../auth/passwords';
import { storageRoot } from '../config/env';
import { randomToken, seedId, sha256Hex } from '../common/ids';
import { placeholderPdf, placeholderPng } from './files';
import { buildDemoPlan, kabul, PlanDistribution, PlanEvent, rng, sept } from './demo-plan';
import { metaSet, Log } from './reference';
import { insertRows, updateAllExcept } from './sql';
import { DEMO_DISTRICTS, DEMO_EMERGENCY, GRID_ITEM_SETTINGS } from './targets';
import { normName } from './names';

// ---------------------------------------------------------------------------
// Organisations and people
// ---------------------------------------------------------------------------

interface DemoOrg {
  key: string;
  slug: string;
  name: string;
  acronym: string | null;
  type: string;
  hq: string;
  website: string;
  registrationNo: string | null;
  founded: number;
  contactEmail: string;
  provinces: string[];
  sectors: string[];
  joinedAt: string;
  status?: string;
}

export const DEMO_ORGS: DemoOrg[] = [
  { key: 'hkrc', slug: 'hindu-kush-relief-committee', name: 'Hindu Kush Relief Committee', acronym: 'HKRC', type: 'national_ngo', hq: 'AF15', website: 'https://hkrc.example', registrationNo: '4127', founded: 2009, contactEmail: 'coordination@hkrc.example', provinces: ['Kunar', 'Nangarhar'], sectors: ['Food security', 'Shelter and NFI'], joinedAt: kabul(2, 10, 0) },
  { key: 'northlight', slug: 'northlight-aid-international', name: 'Northlight Aid International', acronym: 'NAI', type: 'international_ngo', hq: 'AF01', website: 'https://northlight.example', registrationNo: '1188', founded: 1994, contactEmail: 'afghanistan@northlight.example', provinces: ['Kunar', 'Laghman', 'Nangarhar'], sectors: ['Cash', 'Shelter and NFI', 'WASH'], joinedAt: kabul(1, 15, 0) },
  { key: 'kvdo', slug: 'kunar-valley-development-org', name: 'Kunar Valley Development Org.', acronym: 'KVDO', type: 'national_ngo', hq: 'AF15', website: 'https://kvdo.example', registrationNo: '2290', founded: 2003, contactEmail: 'info@kvdo.example', provinces: ['Kunar', 'Laghman', 'Nangarhar'], sectors: ['Food security', 'Livelihoods'], joinedAt: kabul(2, 12, 0) },
  { key: 'pamir', slug: 'pamir-health-trust', name: 'Pamir Health Trust', acronym: 'PHT', type: 'national_ngo', hq: 'AF01', website: 'https://pamirhealth.example', registrationNo: '3051', founded: 2011, contactEmail: 'office@pamirhealth.example', provinces: ['Kunar', 'Nangarhar'], sectors: ['Health', 'WASH'], joinedAt: kabul(3, 9, 0) },
  { key: 'gsp', slug: 'global-shelter-partners', name: 'Global Shelter Partners', acronym: 'GSP', type: 'international_ngo', hq: 'AF06', website: 'https://globalshelter.example', registrationNo: '0974', founded: 1998, contactEmail: 'east@globalshelter.example', provinces: ['Kunar', 'Laghman', 'Nangarhar'], sectors: ['Shelter and NFI'], joinedAt: kabul(2, 16, 0) },
  { key: 'spinghar', slug: 'spin-ghar-community-foundation', name: 'Spin Ghar Community Foundation', acronym: 'SGCF', type: 'national_ngo', hq: 'AF06', website: 'https://spinghar.example', registrationNo: '5512', founded: 2014, contactEmail: 'contact@spinghar.example', provinces: ['Nangarhar', 'Laghman'], sectors: ['Cash', 'Food security', 'Shelter and NFI'], joinedAt: kabul(3, 14, 0) },
  { key: 'cluster', slug: 'shelter-cluster-east', name: 'Shelter Cluster · East', acronym: 'SC-East', type: 'coordination', hq: 'AF06', website: 'https://sheltercluster-east.example', registrationNo: null, founded: 2008, contactEmail: 'east@sheltercluster-east.example', provinces: ['Kunar', 'Laghman', 'Nangarhar', 'Nuristan'], sectors: ['Shelter and NFI'], joinedAt: kabul(1, 8, 0) },
  { key: 'nuristan', slug: 'nuristan-relief-network', name: 'Nuristan Relief Network', acronym: 'NRN', type: 'national_ngo', hq: 'AF16', website: 'https://nuristanrelief.example', registrationNo: '6630', founded: 2019, contactEmail: 'info@nuristanrelief.example', provinces: ['Nuristan', 'Kunar'], sectors: ['Food security', 'Shelter and NFI'], joinedAt: kabul(11, 15, 0), status: 'pending' },
];

interface DemoPerson {
  key: string;
  email: string;
  name: string;
  role: 'member' | 'org_admin' | 'coordinator' | 'admin' | 'applicant';
  org: string | null;
  /** An applicant's pending claim on this demo organisation (decision 1). */
  claims?: string;
  jobTitle: string | null;
  phone?: string | null;
}

export const DEMO_PEOPLE: DemoPerson[] = [
  { key: 'farida', email: 'farida.noori@hkrc.example', name: 'Farida Noori', role: 'org_admin', org: 'hkrc', jobTitle: 'Data officer' },
  { key: 'karimi', email: 'a.karimi@hkrc.example', name: 'Abdul Wahid Karimi', role: 'org_admin', org: 'hkrc', jobTitle: 'Programme manager' },
  { key: 'hamid', email: 'hamid.safi@hkrc.example', name: 'Hamid Safi', role: 'member', org: 'hkrc', jobTitle: 'Data officer' },
  { key: 'zarghuna', email: 'z.wardak@hkrc.example', name: 'Zarghuna Wardak', role: 'member', org: 'hkrc', jobTitle: 'Field staff' },
  { key: 'mirwais', email: 'm.sadat@hkrc.example', name: 'Mirwais Sadat', role: 'member', org: 'hkrc', jobTitle: 'Field staff' },
  { key: 'laila', email: 'laila.hashimi@northlight.example', name: 'Laila Hashimi', role: 'member', org: 'northlight', jobTitle: 'Programme officer' },
  { key: 'gulrahman', email: 'gulrahman.safi@kvdo.example', name: 'Gul Rahman Safi', role: 'org_admin', org: 'kvdo', jobTitle: 'Field coordinator' },
  { key: 'shabnam', email: 's.rahimi@pamirhealth.example', name: 'Shabnam Rahimi', role: 'org_admin', org: 'pamir', jobTitle: 'Health coordinator' },
  { key: 'tom', email: 't.okafor@globalshelter.example', name: 'Tom Okafor', role: 'org_admin', org: 'gsp', jobTitle: 'Shelter lead, East' },
  { key: 'habib', email: 'h.shinwari@spinghar.example', name: 'Habib Shinwari', role: 'org_admin', org: 'spinghar', jobTitle: 'Programme manager' },
  { key: 'coordinator', email: 'nasrin.ahmadzai@sheltercluster-east.example', name: 'Nasrin Ahmadzai', role: 'coordinator', org: 'cluster', jobTitle: 'Cluster coordinator' },
  { key: 'coordinator2', email: 'omid.rahmani@sheltercluster-east.example', name: 'Omid Rahmani', role: 'coordinator', org: 'cluster', jobTitle: 'Information management officer' },
  { key: 'admin', email: 'admin@relief-ledger.example', name: 'ReliefLedger admin', role: 'admin', org: null, jobTitle: 'Platform administrator' },
  { key: 'pending', email: 'r.nuristani@nuristanrelief.example', name: 'Rahmatullah Nuristani', role: 'applicant', org: null, claims: 'nuristan', jobTitle: 'Director' },
];

const LABEL: Record<string, string> = {
  coordinator: 'Nasrin Ahmadzai, Shelter Cluster · East',
  coordinator2: 'Omid Rahmani, Shelter Cluster · East',
  monitor: 'Third-party monitor',
  system: 'ReliefLedger',
};

// ---------------------------------------------------------------------------
// Emergencies
// ---------------------------------------------------------------------------

interface PastEmergency {
  slug: string;
  title: string;
  hazard: 'earthquake' | 'flood';
  status: 'active' | 'closed';
  glide: string | null;
  usgsId: string | null;
  magnitude: number | null;
  from: string;
  to: string;
  province: string | null;
  epicentre: { lon: number; lat: number } | null;
  closedAt: string | null;
  description: string;
  sources: { label: string; url: string }[];
  funding: { from: string; to: string; all: string[]; any: string[] };
}

const INCIDENTS_SOURCE = { label: 'OCHA Afghanistan natural disaster incidents (HDX)', url: 'https://data.humdata.org/dataset/afghanistan-natural-disaster-incidents' };

/**
 * Demo emergencies besides the Kunar earthquake: real incident figures with a demo ledger.
 * The past emergencies without a ledger (Herat 2023, the 2024 floods and others) are real
 * reference data now: see real-emergencies.ts.
 */
export const OTHER_EMERGENCIES: PastEmergency[] = [
  {
    slug: 'eastern-flash-floods-2025', title: 'Eastern flash floods', hazard: 'flood', status: 'active', glide: null, usgsId: null, magnitude: null,
    from: '2025-07-15', to: '2025-09-12', province: null, epicentre: null, closedAt: null,
    description: 'Flash floods from mid-July to mid-September 2025 in eight provinces, worst in Nangarhar and Laghman. Figures are the OCHA incident records for 15 Jul – 12 Sep 2025. Deliveries and promises shown with this emergency are demo data.',
    sources: [INCIDENTS_SOURCE],
    funding: { from: '2025-07-15', to: '2026-07-15', all: ['flood'], any: ['nangarhar', 'laghman', 'kunar', 'east'] },
  },
];

const orgId = (key: string): string => seedId('org-demo', key);
const userId = (key: string): string => seedId('user-demo', key);
export const emergencyId = (slug: string): string => seedId('emergency', slug);

async function upsertOrgsAndPeople(client: PoolClient, password: string, log: Log): Promise<void> {
  const cols = ['id', 'slug', 'name', 'acronym', 'type', 'status', 'website', 'registration_no', 'hq_province_pcode', 'joined_at', 'provinces', 'sectors', 'source', 'source_note', 'contact_name', 'contact_email', 'founded_year', 'public_email'];
  await insertRows(
    client,
    'organisations',
    cols,
    DEMO_ORGS.map((o) => [
      orgId(o.key), o.slug, o.name, o.acronym, o.type, o.status ?? 'verified', o.website, o.registrationNo, o.hq, o.status === 'pending' ? null : o.joinedAt,
      o.provinces, o.sectors, 'demo', 'Fictional organisation for the demo data', DEMO_PEOPLE.find((p) => p.org === o.key || p.claims === o.key)?.name ?? null, o.contactEmail, o.founded,
      // The public address is the organisation's own; a pending organisation has none yet.
      o.status === 'pending' ? null : o.contactEmail,
    ]),
    `ON CONFLICT (id) DO UPDATE SET ${updateAllExcept(cols, ['id'])}`,
  );
  const existing = await client.query<{ id: string; password_hash: string }>('SELECT id, password_hash FROM users WHERE id = ANY($1::uuid[])', [DEMO_PEOPLE.map((p) => userId(p.key))]);
  const hashes = new Map(existing.rows.map((r) => [r.id, r.password_hash]));
  let fresh: string | null = null;
  for (const p of DEMO_PEOPLE) {
    const id = userId(p.key);
    const current = hashes.get(id);
    let hash = current;
    if (!current || !(await verifyPassword(current, password))) {
      fresh ??= await hashPassword(password);
      hash = fresh;
    }
    await client.query(
      `INSERT INTO users (id, email, name, role, org_id, password_hash, status, job_title, phone, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, role = EXCLUDED.role, org_id = EXCLUDED.org_id,
         password_hash = EXCLUDED.password_hash, status = 'active', job_title = EXCLUDED.job_title, signin_paused_until = NULL`,
      [id, p.email, p.name, p.role, p.org ? orgId(p.org) : null, hash, p.jobTitle, p.phone ?? null, p.org === 'hkrc' && p.key === 'zarghuna' ? kabul(11, 11, 20) : kabul(1, 9, 0)],
    );
  }
  // The pending organisation's applicant waits for coordination with a claim (decision 1).
  for (const p of DEMO_PEOPLE.filter((x) => x.claims)) {
    const o = DEMO_ORGS.find((x) => x.key === p.claims)!;
    const proposed = {
      name: o.name, acronym: o.acronym, type: o.type, registrationNo: o.registrationNo, website: o.website, contactName: p.name,
      provinces: o.provinces, networks: [], clusters: [], publicEmail: o.contactEmail,
    };
    await client.query(
      `INSERT INTO org_claims (id, kind, org_id, user_id, proposed, created_at)
       SELECT $1, $2, $3, $4, $5::jsonb, $6
        WHERE NOT EXISTS (SELECT 1 FROM org_claims WHERE status = 'pending' AND (org_id = $3 OR user_id = $4))
       ON CONFLICT DO NOTHING`,
      [seedId('claim-demo', p.key), o.status === 'pending' ? 'new' : 'existing', orgId(o.key), userId(p.key), JSON.stringify(proposed), o.joinedAt],
    );
  }
  log(`demo organisations ${DEMO_ORGS.length}, people ${DEMO_PEOPLE.length}`);
}

async function upsertEmergency(
  client: PoolClient,
  e: { slug: string; title: string; hazard: string; status: string; glide: string | null; usgsId: string | null; startedOn: string; description: string; epicentre: { lon: number; lat: number } | null; sources: unknown; declared: unknown; closedAt: string | null; magnitude: number | null; damageSource: string },
): Promise<string> {
  const id = emergencyId(e.slug);
  await client.query(
    `INSERT INTO emergencies (id, slug, title, hazard, status, glide, usgs_id, started_on, description, epicentre_lon, epicentre_lat, sources, declared_figures,
                              declared_by_org_id, created_by, closed_at, magnitude, lead_org_id, damage_source, created_at, is_demo)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15,$16,$17,$14,$18,$19,true)
     ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, title = EXCLUDED.title, hazard = EXCLUDED.hazard, status = EXCLUDED.status, glide = EXCLUDED.glide,
       usgs_id = EXCLUDED.usgs_id, started_on = EXCLUDED.started_on, description = EXCLUDED.description, epicentre_lon = EXCLUDED.epicentre_lon,
       epicentre_lat = EXCLUDED.epicentre_lat, sources = EXCLUDED.sources, declared_figures = EXCLUDED.declared_figures, closed_at = EXCLUDED.closed_at,
       magnitude = EXCLUDED.magnitude, lead_org_id = EXCLUDED.lead_org_id, damage_source = EXCLUDED.damage_source,
       declared_by_org_id = EXCLUDED.declared_by_org_id, created_by = EXCLUDED.created_by, is_demo = true`,
    [
      id, e.slug, e.title, e.hazard, e.status, e.glide, e.usgsId, e.startedOn, e.description, e.epicentre?.lon ?? null, e.epicentre?.lat ?? null,
      JSON.stringify(e.sources), e.declared ? JSON.stringify(e.declared) : null, orgId('cluster'), userId('coordinator'), e.closedAt, e.magnitude, e.damageSource,
      `${e.startedOn}T12:00:00Z`,
    ],
  );
  return id;
}

async function matchFunding(client: PoolClient, emergency: string, rule: PastEmergency['funding'], label: string): Promise<number> {
  const r = await client.query(
    `INSERT INTO emergency_funding_flows (emergency_id, flow_id, matched_by)
     SELECT $1, f.id, $6 FROM funding_flows f
      WHERE f.date BETWEEN $2::date AND $3::date
        AND (SELECT bool_and(lower(coalesce(f.description, '') || ' ' || coalesce(f.fts_emergency, '')) LIKE '%' || w || '%') FROM unnest($4::text[]) w)
        AND (cardinality($5::text[]) = 0 OR EXISTS (SELECT 1 FROM unnest($5::text[]) w WHERE lower(coalesce(f.description, '')) LIKE '%' || w || '%'))
     ON CONFLICT DO NOTHING`,
    [emergency, rule.from, rule.to, rule.all, rule.any, label],
  );
  return r.rowCount ?? 0;
}

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

async function resolvePlaces(client: PoolClient, plan: ReturnType<typeof buildDemoPlan>): Promise<Map<string, { id: string; lon: number; lat: number } | null>> {
  const out = new Map<string, { id: string; lon: number; lat: number } | null>();
  const osm = async (district: string, name: string): Promise<{ id: string; lon: number; lat: number } | null> => {
    const r = await client.query<{ id: string; lon: number; lat: number; name: string }>(
      `SELECT id, lon, lat, name FROM places WHERE district_pcode = $1 AND source = 'osm' ORDER BY name, id`,
      [district],
    );
    return r.rows.find((p) => normName(p.name) === normName(name)) ?? null;
  };
  for (const p of plan.places) {
    if (p.prefer === 'osm') {
      const hit = await osm(p.district, p.name);
      if (hit) {
        out.set(p.key, hit);
        continue;
      }
    }
    const id = seedId('place-demo', p.key);
    const seed = (parseInt(sha256Hex(p.key).slice(0, 6), 16) % 999_983) + 1;
    const r = await client.query<{ lon: number; lat: number }>(
      `WITH pt AS (SELECT (ST_Dump(ST_GeneratePoints(geom, 1, $2))).geom AS g FROM districts WHERE pcode = $1)
       INSERT INTO places (id, district_pcode, name, lon, lat, source, confirmed, code, is_demo, created_at)
       SELECT $3, $1, $4, round(ST_X(g)::numeric, 5)::float8, round(ST_Y(g)::numeric, 5)::float8, 'field', true, $5, true, '2025-09-03T06:00:00Z' FROM pt
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, code = EXCLUDED.code, district_pcode = EXCLUDED.district_pcode
       RETURNING lon, lat`,
      [p.district, seed, id, p.name, p.code],
    );
    const row = r.rows[0];
    out.set(p.key, row ? { id, lon: row.lon, lat: row.lat } : null);
  }
  for (const d of plan.distributions) {
    if (!d.place || out.has(d.place)) continue;
    const m = /^(AF\d{4}):osm:(.+)$/.exec(d.place);
    out.set(d.place, m ? await osm(m[1]!, m[2]!) : null);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export async function seedDemo(client: PoolClient, password: string, log: Log): Promise<void> {
  await upsertOrgsAndPeople(client, password, log);

  // Illustrative unit costs so the funder view has figures to test with. The reference seed leaves
  // them empty: no public source gives them (docs/DATA_COVERAGE.md).
  for (const [code, s] of Object.entries(GRID_ITEM_SETTINGS)) {
    if (s.unitCostUsdCents === null) continue;
    await client.query('UPDATE items SET unit_cost_usd_cents = $2 WHERE code = $1 AND version = 1', [code, s.unitCostUsdCents]);
  }

  // Placeholder evidence files (no real photos or lists exist for demo data).
  const root = storageRoot();
  const demoDir = path.join(root, 'demo');
  mkdirSync(demoDir, { recursive: true, mode: 0o700 });
  const png = placeholderPng();
  const pdf = placeholderPdf();
  writeFileSync(path.join(demoDir, 'photo.png'), png, { mode: 0o600 });
  writeFileSync(path.join(demoDir, 'signed-list.pdf'), pdf, { mode: 0o600 });

  // --- Demo emergency -------------------------------------------------------
  const eq = await upsertEmergency(client, {
    slug: DEMO_EMERGENCY.slug, title: DEMO_EMERGENCY.title, hazard: DEMO_EMERGENCY.hazard, status: DEMO_EMERGENCY.status, glide: DEMO_EMERGENCY.glide,
    usgsId: DEMO_EMERGENCY.usgsId, startedOn: DEMO_EMERGENCY.startedOn, description: DEMO_EMERGENCY.description, epicentre: DEMO_EMERGENCY.epicentre,
    sources: DEMO_EMERGENCY.sources, declared: DEMO_EMERGENCY.totals, closedAt: null, magnitude: 6.0, damageSource: 'OCHA incident data, 1 Sep 2025',
  });
  await insertRows(
    client,
    'emergency_districts',
    ['emergency_id', 'district_pcode', 'killed', 'injured', 'families', 'people', 'homes_destroyed', 'homes_damaged', 'source', 'updated_by'],
    DEMO_DISTRICTS.map((d) => [eq, d.pcode, d.figures.killed, d.figures.injured, d.figures.families, d.figures.people, d.figures.homesDestroyed, d.figures.homesDamaged, 'OCHA incident data, 1 Sep 2025', userId('coordinator')]),
    `ON CONFLICT (emergency_id, district_pcode) DO UPDATE SET killed = EXCLUDED.killed, injured = EXCLUDED.injured, families = EXCLUDED.families, people = EXCLUDED.people,
       homes_destroyed = EXCLUDED.homes_destroyed, homes_damaged = EXCLUDED.homes_damaged, source = EXCLUDED.source`,
  );
  await matchFunding(client, eq, { from: '2025-08-31', to: '2026-08-31', all: ['earthquake'], any: ['kunar', 'nangarhar', 'east', 'eastern', 'earthquake'] }, 'FTS description mentions the earthquake; dated after 31 Aug 2025');
  await client.query(
    `DELETE FROM emergency_funding_flows ef USING funding_flows f WHERE ef.flow_id = f.id AND ef.emergency_id = $1 AND lower(coalesce(f.description,'')) LIKE '%herat%'`,
    [eq],
  );

  // --- Other emergencies from OCHA incident records ------------------------------
  for (const e of OTHER_EMERGENCIES) {
    const started = await client.query<{ d: string | null }>(
      `SELECT min(incident_date)::text AS d FROM incidents WHERE hazard = $1 AND incident_date BETWEEN $2 AND $3 AND ($4::text IS NULL OR province_pcode = $4)`,
      [e.hazard, e.from, e.to, e.province],
    );
    const id = await upsertEmergency(client, {
      slug: e.slug, title: e.title, hazard: e.hazard, status: e.status, glide: e.glide, usgsId: e.usgsId, startedOn: started.rows[0]?.d ?? e.from,
      description: e.description, epicentre: e.epicentre, sources: e.sources, declared: null, closedAt: e.closedAt, magnitude: e.magnitude,
      damageSource: `OCHA incident records, ${e.from} to ${e.to}`,
    });
    const r = await client.query(
      `INSERT INTO emergency_districts (emergency_id, district_pcode, killed, injured, families, people, homes_destroyed, homes_damaged, source)
       SELECT $1, district_pcode, sum(killed), sum(injured), sum(families_affected), sum(individuals_affected), sum(houses_destroyed), sum(houses_damaged), $6
         FROM incidents
        WHERE hazard = $2 AND incident_date BETWEEN $3 AND $4 AND district_pcode IS NOT NULL AND ($5::text IS NULL OR province_pcode = $5)
        GROUP BY district_pcode
       ON CONFLICT (emergency_id, district_pcode) DO UPDATE SET killed = EXCLUDED.killed, injured = EXCLUDED.injured, families = EXCLUDED.families,
         people = EXCLUDED.people, homes_destroyed = EXCLUDED.homes_destroyed, homes_damaged = EXCLUDED.homes_damaged, source = EXCLUDED.source`,
      [id, e.hazard, e.from, e.to, e.province, `OCHA incident records, ${e.from} to ${e.to}`],
    );
    // Districts no longer matched by the incident records (after a matching fix) are dropped unless the ledger uses them.
    await client.query(
      `DELETE FROM emergency_districts ed
        WHERE ed.emergency_id = $1
          AND ed.district_pcode NOT IN (SELECT DISTINCT district_pcode FROM incidents
                                         WHERE hazard = $2 AND incident_date BETWEEN $3 AND $4 AND district_pcode IS NOT NULL AND ($5::text IS NULL OR province_pcode = $5))
          AND NOT EXISTS (SELECT 1 FROM distributions d WHERE d.emergency_id = ed.emergency_id AND d.district_pcode = ed.district_pcode)
          AND NOT EXISTS (SELECT 1 FROM pledges p WHERE p.emergency_id = ed.emergency_id AND p.district_pcode = ed.district_pcode)
          AND NOT EXISTS (SELECT 1 FROM assessments a WHERE a.emergency_id = ed.emergency_id AND a.district_pcode = ed.district_pcode)`,
      [id, e.hazard, e.from, e.to, e.province],
    );
    const lost = await client.query<{ n: number; fam: number }>(
      `SELECT count(*)::int AS n, coalesce(sum(families_affected),0)::int AS fam FROM incidents
        WHERE hazard = $1 AND incident_date BETWEEN $2 AND $3 AND district_pcode IS NULL AND ($4::text IS NULL OR province_pcode = $4)`,
      [e.hazard, e.from, e.to, e.province],
    );
    await matchFunding(client, id, e.funding, `FTS description matches ${[...e.funding.all, ...e.funding.any].join('/')}; dated ${e.funding.from} to ${e.funding.to}`);
    const flows = (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM emergency_funding_flows WHERE emergency_id = $1', [id])).rows[0]!.n;
    log(`emergency ${e.slug}: ${r.rowCount} districts, ${flows} FTS flows${lost.rows[0]!.n ? `; ${lost.rows[0]!.n} incident rows (${lost.rows[0]!.fam} families) had no district match` : ''}`);
  }

  // --- Demo ledger ------------------------------------------------------------
  const plan = buildDemoPlan();
  const places = await resolvePlaces(client, plan);
  const orgOf = (k: string): string => orgId(k);
  const personName = (k: string): string => DEMO_PEOPLE.find((p) => p.key === k)?.name ?? LABEL[k] ?? k;
  const personId = (k: string): string | null => (DEMO_PEOPLE.some((p) => p.key === k) ? userId(k) : null);
  const placeId = (k: string | null): string | null => (k ? (places.get(k)?.id ?? null) : null);

  // Noorgal village figures and the accepted assessments behind them.
  const villages = plan.places.filter((p) => p.families);
  const totalFam = villages.reduce((s, v) => s + v.families!, 0);
  let killedLeft = 1619;
  let injuredLeft = 2763;
  for (const [i, v] of villages.entries()) {
    const last = i === villages.length - 1;
    const killed = last ? killedLeft : Math.floor((1619 * v.families!) / totalFam);
    const injured = last ? injuredLeft : Math.floor((2763 * v.families!) / totalFam);
    killedLeft -= killed;
    injuredLeft -= injured;
    const pid = placeId(v.key)!;
    const aid = seedId('assessment', v.key);
    const byCluster = v.name === 'Wadir';
    const org = byCluster ? 'cluster' : i % 2 === 0 ? 'hkrc' : 'kvdo';
    const by = byCluster ? 'coordinator' : org === 'hkrc' ? 'farida' : 'gulrahman';
    const day = byCluster ? 11 : 3 + (i % 4);
    await client.query(
      `INSERT INTO assessments (id, org_id, client_id, request_hash, emergency_id, district_pcode, place_id, assessed_on, families, people, homes_destroyed, homes_damaged,
                                killed, injured, priority_needs, note, status, decided_by, decided_at, created_by, created_by_name, access, method, confidence, is_demo, created_at)
       VALUES ($1,$2,$3,$4,$5,'AF1514',$6,$7,$8,$9,$8,0,$10,$11,$12,$13,'accepted',$14,$15,$16,$17,$18,$19,'medium',true,$20)
       ON CONFLICT (id) DO UPDATE SET families = EXCLUDED.families, people = EXCLUDED.people, homes_destroyed = EXCLUDED.homes_destroyed, status = 'accepted',
         access = EXCLUDED.access, method = EXCLUDED.method`,
      [
        aid, orgOf(org), seedId('assessment-client', v.key), sha256Hex(`assessment:${v.key}`), eq, pid, sept(day), v.families, v.families! * 7, killed, injured,
        ['SHL-TENT-FAM', 'FOOD-BASKET-1M'], byCluster ? 'Re-assessment found 40 more destroyed homes.' : 'Joint assessment, rounded to the village. No household data.',
        userId('coordinator'), byCluster ? kabul(12, 7, 50) : kabul(day + 1, 10, 0), userId(by), personName(by), v.access ?? 'small_car',
        i % 3 === 0 ? 'walk_through' : i % 3 === 1 ? 'elder_or_shura' : 'observed', kabul(day, 17, 0),
      ],
    );
    await client.query(
      `INSERT INTO place_figures (emergency_id, place_id, killed, injured, families, people, homes_destroyed, homes_damaged, source, assessment_id)
       VALUES ($1,$2,$3,$4,$5,$6,$5,0,$7,$8)
       ON CONFLICT (emergency_id, place_id) DO UPDATE SET killed = EXCLUDED.killed, injured = EXCLUDED.injured, families = EXCLUDED.families, people = EXCLUDED.people,
         homes_destroyed = EXCLUDED.homes_destroyed, homes_damaged = 0, source = EXCLUDED.source, assessment_id = EXCLUDED.assessment_id`,
      [eq, pid, killed, injured, v.families, v.families! * 7, 'Accepted assessment (demo data)', aid],
    );
  }

  // Pledges
  const pledgeCols = ['id', 'org_id', 'emergency_id', 'district_pcode', 'place_id', 'item_code', 'quantity', 'expected_by', 'status', 'client_id', 'line_no', 'request_hash', 'created_by', 'is_demo', 'created_at', 'funded_by', 'public_note', 'fulfilled_on'];
  await insertRows(
    client,
    'pledges',
    pledgeCols,
    plan.pledges.map((p) => [
      seedId('pledge', p.key), orgOf(p.org), eq, p.district, placeId(p.place), p.item, p.quantity, p.expectedBy, p.status, seedId('pledge-client', p.key), 0,
      sha256Hex(p.key), personId(p.by), true, p.createdAt, p.fundedBy ?? null, p.publicNote ?? null, p.fulfilledOn ?? null,
    ]),
    `ON CONFLICT (id) DO UPDATE SET ${updateAllExcept(pledgeCols, ['id', 'client_id', 'org_id', 'line_no'])}`,
  );
  // References drawn on the boards (I17, A17, I14, W19); every other pledge gets one from the sequence (PL-YY-001000 up).
  for (const [key, reference] of DEMO_PLEDGE_REFERENCES) {
    await client.query(`UPDATE pledges SET reference = $2 WHERE id = $1 AND reference <> $2`, [seedId('pledge', `pledge:${key}`), reference]);
  }

  // Distributions, lines, evidence, history
  const distCols = [
    'id', 'reference', 'org_id', 'emergency_id', 'district_pcode', 'place_id', 'delivered_on', 'households_reached', 'level', 'status', 'third_party_confirmed',
    'gps_lon', 'gps_lat', 'gps_accuracy_m', 'note', 'recorded_offline', 'recorded_at', 'client_id', 'request_hash', 'recorded_by', 'recorded_by_name',
    'flag_reason', 'reject_reason', 'verified_at', 'verified_by', 'is_demo', 'created_at', 'version', 'withdrawn_reason', 'withdrawn_at',
    'reached_women', 'reached_men', 'reached_girls', 'reached_boys', 'female_headed_families', 'people_with_disabilities', 'recorded_via',
  ];
  const distRows: unknown[][] = [];
  const lineRows: unknown[][] = [];
  const uploadRows: unknown[][] = [];
  const signed = new Map<string, string>();
  for (const d of plan.distributions) {
    const id = seedId('dist', d.reference);
    const at = (a: PlanEvent['action']): PlanEvent | undefined => [...d.events].reverse().find((e) => e.action === a);
    const verified = at('verified');
    const withdrawn = at('withdrawn');
    const p = d.place ? places.get(d.place) : null;
    const r = rng(`gps:${d.reference}`);
    const gps = d.gps ?? (p && d.photos.includes('inside') ? { lon: +(p.lon + (r() - 0.5) * 0.004).toFixed(5), lat: +(p.lat + (r() - 0.5) * 0.004).toFixed(5), accuracyM: 5 + Math.floor(r() * 30) } : null);
    distRows.push([
      id, d.reference, orgOf(d.org), eq, d.district, placeId(d.place), d.deliveredOn, d.households, d.level, d.status, d.thirdParty,
      gps?.lon ?? null, gps?.lat ?? null, gps?.accuracyM ?? null, d.note ?? null, d.offline, d.recordedAt, seedId('dist-client', d.reference), sha256Hex(d.reference),
      personId(d.by), personName(d.by), d.flagReason ?? null, d.rejectReason ?? null, verified?.at ?? null, verified ? personId(verified.by === 'monitor' ? 'coordinator' : verified.by) : null,
      true, d.recordedAt, d.version, d.withdrawnReason ?? null, withdrawn?.at ?? null,
      d.reached?.women ?? null, d.reached?.men ?? null, d.reached?.girls ?? null, d.reached?.boys ?? null, d.reached?.femaleHeadedFamilies ?? null, d.reached?.peopleWithDisabilities ?? null,
      d.via,
    ]);
    d.lines.forEach((l, i) => lineRows.push([id, i, l.item, l.quantity, l.pledge ? seedId('pledge', l.pledge) : null]));
    d.photos.forEach((kind, i) => {
      const k = `${d.reference}:photo:${i}`;
      const base = gps ?? (p ? { lon: p.lon, lat: p.lat } : null);
      const loc = kind === 'nogps' || !base ? null : kind === 'outside' ? { lon: base.lon + 0.35, lat: base.lat + 0.2 } : { lon: +(base.lon + (r() - 0.5) * 0.002).toFixed(5), lat: +(base.lat + (r() - 0.5) * 0.002).toFixed(5) };
      uploadRows.push([
        seedId('upload', k), orgOf(d.org), 'photo', seedId('upload-client', k), 'demo/photo.png', 'image/png', png.length, sha256Hex(png),
        loc?.lon ?? null, loc?.lat ?? null, loc ? 'exif' : null, d.recordedAt, d.district, id, personId(d.by), true, d.recordedAt,
      ]);
    });
    if (d.signedList) {
      const k = `${d.reference}:signed`;
      const uid = seedId('upload', k);
      signed.set(id, uid);
      uploadRows.push([uid, orgOf(d.org), 'signed_list', seedId('upload-client', k), 'demo/signed-list.pdf', 'application/pdf', pdf.length, sha256Hex(pdf), null, null, null, d.recordedAt, d.district, id, personId(d.by), true, d.recordedAt]);
    }
  }
  await insertRows(client, 'distributions', distCols, distRows, `ON CONFLICT (id) DO UPDATE SET ${updateAllExcept(distCols, ['id', 'client_id', 'org_id'])}`);
  await insertRows(client, 'distribution_lines', ['distribution_id', 'line_no', 'item_code', 'quantity', 'pledge_id'], lineRows,
    'ON CONFLICT (distribution_id, line_no) DO UPDATE SET item_code = EXCLUDED.item_code, quantity = EXCLUDED.quantity, pledge_id = EXCLUDED.pledge_id');
  const upCols = ['id', 'org_id', 'kind', 'client_id', 'storage_key', 'mime', 'size_bytes', 'sha256', 'gps_lon', 'gps_lat', 'gps_source', 'taken_at', 'district_pcode', 'distribution_id', 'created_by', 'is_demo', 'created_at'];
  await insertRows(client, 'uploads', upCols, uploadRows, `ON CONFLICT (id) DO UPDATE SET ${updateAllExcept(upCols, ['id', 'client_id', 'org_id'])}`);
  for (const [dist, upload] of signed) await client.query('UPDATE distributions SET signed_list_upload_id = $2 WHERE id = $1', [dist, upload]);
  // Same rule as live uploads: inside the district polygon with a 2 km buffer.
  await client.query(
    `UPDATE uploads u SET gps_inside_district = CASE WHEN u.gps_lon IS NULL THEN NULL ELSE
       ST_DWithin(d.geom::geography, ST_SetSRID(ST_MakePoint(u.gps_lon, u.gps_lat), 4326)::geography, 2000) END
       FROM districts d WHERE d.pcode = u.district_pcode AND u.is_demo`,
  );

  const eventRows = plan.distributions.flatMap((d) =>
    d.events.map((e) => [seedId('dist', d.reference), e.at, e.action, personId(e.by), personName(e.by), e.note ?? null, JSON.stringify(e.changes ?? [])]),
  );
  for (const ev of eventRows) {
    await client.query(
      `INSERT INTO distribution_events (distribution_id, at, action, by_user_id, by_label, note, changes)
       SELECT $1, $2, $3, $4, $5, $6, $7::jsonb
        WHERE NOT EXISTS (SELECT 1 FROM distribution_events WHERE distribution_id = $1 AND at = $2 AND action = $3)`,
      ev,
    );
  }

  // The W24 correction story and a reply on the W12 dispute.
  const story = seedId('dist', 'RL-25-004812');
  await client.query(
    `INSERT INTO distribution_corrections (id, distribution_id, item_code, field, from_value, to_value, note, status, proposed_by, proposed_by_label, created_at)
     VALUES ($1, $2, 'FOOD-BASKET-1M', 'quantity', 450, 400, $3, 'proposed', $4, $5, $6)
     ON CONFLICT (id) DO UPDATE SET status = 'proposed', reply = NULL, decided_by = NULL, decided_at = NULL`,
    [seedId('correction', 'RL-25-004812'), story, 'Signed list has 400 names. 50 baskets went to Wetran on the same truck, please record them there.', userId('coordinator'), 'Nasrin Ahmadzai', kabul(12, 9, 40)],
  );
  await client.query(
    `INSERT INTO distribution_replies (id, distribution_id, at, by_user_id, by_label, org_label, message)
     VALUES ($1, $2, $3, $4, 'Farida Noori', 'Hindu Kush Relief Committee', $5) ON CONFLICT (id) DO NOTHING`,
    [seedId('reply', 'RL-25-001187'), seedId('dist', 'RL-25-001187'), kabul(12, 11, 5), userId('farida'), 'We are checking our signed list against the one from Kunar Valley Development Org. and will answer today.'],
  );

  // Assessments waiting for review (W14).
  const review = [
    { key: 'diwagal', district: 'AF1509', place: placeId('AF1509:diwagal'), org: 'northlight', by: 'laila', fam: 240, dest: 150, dam: 60, access: 'small_car', method: 'elder_or_shura', status: 'in_review', note: null },
    { key: 'anzar', district: 'AF1510', place: placeId('AF1510:osm:Anzar'), org: 'gsp', by: 'tom', fam: 120, dest: 40, dam: 80, access: 'truck', method: 'observed', status: 'in_review', note: null },
    { key: 'dara-e-nur', district: 'AF0612', place: null, org: 'spinghar', by: 'habib', fam: 1010, dest: 380, dam: 630, access: 'truck', method: 'phone', status: 'sent_back', note: 'Please separate damaged from destroyed homes; the totals look like the district total.' },
  ];
  for (const a of review) {
    await client.query(
      `INSERT INTO assessments (id, org_id, client_id, request_hash, emergency_id, district_pcode, place_id, assessed_on, families, people, homes_destroyed, homes_damaged,
                                priority_needs, status, created_by, created_by_name, access, method, confidence, reviewer_note, is_demo, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'2025-09-12',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'medium',$18,true,$19)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, reviewer_note = EXCLUDED.reviewer_note`,
      [seedId('assessment', `review:${a.key}`), orgOf(a.org), seedId('assessment-client', `review:${a.key}`), sha256Hex(`review:${a.key}`), eq, a.district, a.place,
        a.fam, a.fam * 7, a.dest, a.dam, ['SHL-TENT-FAM', 'SHL-ESK', 'WASH-HYG-KIT'], a.status, userId(a.by), personName(a.by), a.access, a.method, a.note, kabul(12, 15, 0)],
    );
  }

  await seedFloodLedger(client, log);
  await seedPeopleExtras(client, eq, placeId('AF1514:wadir'));

  // The global reference sequence continues after the highest seeded number.
  await client.query(
    `SELECT setval('distribution_ref_seq', GREATEST((SELECT max(substr(reference, 7)::int) FROM distributions), 1))`,
  );
  await metaSet(client, 'demo_data', true);
  await metaSet(client, 'demo_seeded_at', new Date().toISOString());
  log(`demo ledger: ${plan.distributions.length} distributions, ${plan.pledges.length} pledges, ${plan.places.length} demo places`);
}

/** A few illustrative entries for the second active emergency (5 organisations). */
async function seedFloodLedger(client: PoolClient, log: Log): Promise<void> {
  const em = emergencyId('eastern-flash-floods-2025');
  const top = await client.query<{ district_pcode: string; families: number; homes_destroyed: number; province: string }>(
    `SELECT ed.district_pcode, ed.families, ed.homes_destroyed, p.name AS province
       FROM emergency_districts ed JOIN districts d ON d.pcode = ed.district_pcode JOIN provinces p ON p.pcode = d.province_pcode
      WHERE ed.emergency_id = $1 AND p.name IN ('Nangarhar','Laghman','Kunar')
      ORDER BY ed.families DESC, ed.district_pcode LIMIT 5`,
    [em],
  );
  const plan: { org: string; by: string; item: string; share: number; day: number; level: number; status: string }[] = [
    { org: 'hkrc', by: 'farida', item: 'FOOD-BASKET-1M', share: 0.5, day: 1, level: 2, status: 'verified' },
    { org: 'hkrc', by: 'hamid', item: 'FOOD-BASKET-1M', share: 0.3, day: 3, level: 1, status: 'verified' },
    { org: 'hkrc', by: 'farida', item: 'FOOD-BASKET-1M', share: 0.4, day: 6, level: 3, status: 'submitted' },
    { org: 'spinghar', by: 'habib', item: 'WASH-HYG-KIT', share: 0.3, day: 2, level: 2, status: 'verified' },
    { org: 'northlight', by: 'laila', item: 'NFI-BLANKET', share: 0.25, day: 4, level: 1, status: 'submitted' },
    { org: 'kvdo', by: 'gulrahman', item: 'FOOD-BASKET-1M', share: 0.2, day: 5, level: 2, status: 'verified' },
    { org: 'gsp', by: 'tom', item: 'SHL-TENT-FAM', share: 0.3, day: 7, level: 1, status: 'submitted' },
  ];
  let n = 0;
  for (const [i, e] of plan.entries()) {
    const d = top.rows[i % Math.max(1, top.rows.length)];
    if (!d) break;
    const need = e.item === 'NFI-BLANKET' ? d.families * 4 : e.item === 'SHL-TENT-FAM' ? d.homes_destroyed : d.families;
    const qty = Math.floor(need * e.share);
    if (qty < 1) continue;
    const ref = `RL-25-${String(6001 + i).padStart(6, '0')}`;
    const id = seedId('dist', ref);
    const deliveredOn = sept(e.day);
    const recordedAt = kabul(e.day, 15, 10 + i);
    await client.query(
      `INSERT INTO distributions (id, reference, org_id, emergency_id, district_pcode, delivered_on, households_reached, level, status, third_party_confirmed, recorded_at,
                                  client_id, request_hash, recorded_by, recorded_by_name, verified_at, is_demo, created_at, recorded_via)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,$10,$11,$12,$13,$14,$15,true,$10,'web')
       ON CONFLICT (id) DO UPDATE SET households_reached = EXCLUDED.households_reached, level = EXCLUDED.level, status = EXCLUDED.status`,
      [id, ref, orgId(e.org), em, d.district_pcode, deliveredOn, e.item === 'NFI-BLANKET' ? Math.ceil(qty / 4) : qty, e.level, e.status, recordedAt,
        seedId('dist-client', ref), sha256Hex(ref), userId(e.by), DEMO_PEOPLE.find((p) => p.key === e.by)!.name, e.status === 'verified' ? kabul(e.day + 1, 10, 0) : null],
    );
    await client.query(
      `INSERT INTO distribution_lines (distribution_id, line_no, item_code, quantity) VALUES ($1, 0, $2, $3)
       ON CONFLICT (distribution_id, line_no) DO UPDATE SET item_code = EXCLUDED.item_code, quantity = EXCLUDED.quantity`,
      [id, e.item, qty],
    );
    await client.query(
      `INSERT INTO distribution_events (distribution_id, at, action, by_user_id, by_label)
       SELECT $1, $2, 'submitted', $3, $4 WHERE NOT EXISTS (SELECT 1 FROM distribution_events WHERE distribution_id = $1 AND action = 'submitted')`,
      [id, recordedAt, userId(e.by), DEMO_PEOPLE.find((p) => p.key === e.by)!.name],
    );
    n++;
  }
  const pledges = [
    { key: 'flood-hyg-spinghar', org: 'spinghar', item: 'WASH-HYG-KIT', share: 0.3 },
    { key: 'flood-tent-gsp', org: 'gsp', item: 'SHL-TENT-FAM', share: 0.4 },
    { key: 'flood-blanket-northlight', org: 'northlight', item: 'NFI-BLANKET', share: 0.2 },
  ];
  for (const [i, p] of pledges.entries()) {
    const d = top.rows[i % Math.max(1, top.rows.length)];
    if (!d) break;
    const need = p.item === 'NFI-BLANKET' ? d.families * 4 : p.item === 'SHL-TENT-FAM' ? d.homes_destroyed : d.families;
    const qty = Math.floor(need * p.share);
    if (qty < 1) continue;
    await client.query(
      `INSERT INTO pledges (id, org_id, emergency_id, district_pcode, item_code, quantity, expected_by, status, client_id, line_no, request_hash, is_demo, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'2025-09-20','open',$7,0,$8,true,$9)
       ON CONFLICT (id) DO UPDATE SET quantity = EXCLUDED.quantity, status = 'open'`,
      [seedId('pledge', p.key), orgId(p.org), em, d.district_pcode, p.item, qty, seedId('pledge-client', p.key), sha256Hex(p.key), kabul(8, 10, i)],
    );
  }
  log(`flood ledger: ${n} distributions, ${pledges.length} pledges`);
}

/** Notifications (W19), the open HKRC invitation (W21) and a pending catalogue change (W16). */
/** Pledge key → the reference shown for it on the design boards. */
const DEMO_PLEDGE_REFERENCES: [string, string][] = [
  ['hkrc-tent-mazar-dara', 'PL-25-000418'],
  ['hkrc-hyg-noorgal', 'PL-25-000409'],
];

async function seedPeopleExtras(client: PoolClient, emergency: string, wadir: string | null): Promise<void> {
  const f = userId('farida');
  const notes: [string, string, string, string, string, string | null, boolean][] = [
    ['correction', kabul(12, 9, 40), 'correction_requested', 'Shelter Cluster East asks you to correct RL-25-004812', '450 food baskets in Noorgal centre. Proposed: 400. "Signed list has 400 names. 50 baskets went to Wetran on the same truck." Nasrin Ahmadzai', `/workspace/ledger/${seedId('dist', 'RL-25-004812')}`, false],
    ['level4', kabul(12, 8, 15), 'level_changed', '400 blankets in Noorgal centre reached level 4', 'A third-party monitor checked RL-25-004751 against the signed list and photos. The public ledger now shows "third-party check".', `/workspace/ledger/${seedId('dist', 'RL-25-004751')}`, false],
    ['wadir', kabul(12, 7, 50), 'gap_changed', 'Wadir needs 40 more tents', 'A new assessment by Shelter Cluster East found 40 more destroyed homes. Tents missing in Wadir: 245 to 285. Your open promise for Wadir is still open.', '/emergencies/kunar-nangarhar-earthquake-2025/districts/AF1514', false],
    ['late', kabul(11, 17, 0), 'pledge_due', 'Promise for 275 hygiene kits is 2 days late', '275 hygiene kits for Noorgal were due on 10 Sep; 210 are delivered. Change the date or withdraw the rest so others can fill the gap.', '/workspace/pledges', false],
    ['joined', kabul(11, 11, 20), 'member_changed', 'Zarghuna Wardak joined your organisation', 'Field staff, phone app only. Invited by you on 9 Sep.', '/account#members', false],
    ['outbox', kabul(11, 16, 40), 'account', "4 entries from Farida Noori's phone were sent", 'Recorded offline in Noorgal on 11 Sep; sent at 16:40 when the phone was back online.', '/workspace/ledger', true],
    ['approved', kabul(2, 10, 0), 'account', 'Hindu Kush Relief Committee is approved', 'Shelter Cluster East checked registration no. 4127. Your entries are now public.', null, true],
    ['declared', kabul(1, 9, 0), 'gap_changed', 'New emergency: Kunar–Nangarhar earthquake', 'Declared by Shelter Cluster East. You work in 2 of the 17 districts.', '/emergencies/kunar-nangarhar-earthquake-2025', true],
  ];
  for (const [key, at, kind, title, body, link, read] of notes) {
    await client.query(
      `INSERT INTO notifications (id, user_id, at, kind, title, body, link, read_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (id) DO UPDATE SET read_at = EXCLUDED.read_at, title = EXCLUDED.title, body = EXCLUDED.body, link = EXCLUDED.link`,
      [seedId('notification', `farida:${key}`), f, at, kind, title, body, link, read ? at : null],
    );
  }
  const coord: [string, string, string, string, string][] = [
    ['queue', kabul(12, 13, 55), 'account', 'New entries are waiting for verification', 'Hindu Kush Relief Committee sent 120 family tents in Mazar Dara with a signed list.'],
    ['pending-org', kabul(11, 15, 0), 'member_changed', 'Nuristan Relief Network asked to join', 'Check the registration number and approve or reject the organisation.'],
  ];
  for (const [key, at, kind, title, body] of coord) {
    await client.query(
      `INSERT INTO notifications (id, user_id, at, kind, title, body, link) VALUES ($1,$2,$3,$4,$5,$6,NULL) ON CONFLICT (id) DO NOTHING`,
      [seedId('notification', `coordinator:${key}`), userId('coordinator'), at, kind, title, body],
    );
  }
  await client.query(
    `INSERT INTO org_invitations (id, org_id, email, name, job_title, role, token_hash, expires_at, created_by, is_demo, created_at, last_sent_at)
     VALUES ($1, $2, 'n.hotak@hkrc.example', 'Nasir Hotak', 'Field staff', 'member', $3, now() + interval '5 days', $4, true, now() - interval '2 days', now() - interval '2 days')
     ON CONFLICT (id) DO NOTHING`,
    [seedId('invitation', 'n.hotak'), orgId('hkrc'), sha256Hex(randomToken()), f],
  );
  // I02 "Rapid assessment: Wadir · Asked by Shelter Cluster East" (contract issue I-14).
  if (wadir) {
    const requestId = seedId('assessment-request', 'hkrc-wadir');
    const asked = kabul(12, 16, 30);
    await client.query(
      `INSERT INTO assessment_requests (id, emergency_id, district_pcode, place_id, org_id, note, requested_by, requested_by_name, requested_by_org_id, is_demo, created_at)
       SELECT $1, $2, p.district_pcode, p.id, $3, $4, $5, $6, $7, true, $8 FROM places p WHERE p.id = $9
       ON CONFLICT (id) DO NOTHING`,
      [
        requestId, emergency, orgId('hkrc'), 'Families in the upper hamlets were not counted on 12 Sep. Please visit and send a rapid assessment.',
        userId('coordinator'), 'Nasrin Ahmadzai', orgId('cluster'), asked, wadir,
      ],
    );
    for (const key of ['farida', 'karimi', 'hamid', 'zarghuna', 'mirwais']) {
      await client.query(
        `INSERT INTO notifications (id, user_id, at, kind, title, body, link, read_at) VALUES ($1, $2, $3, 'assessment_requested', $4, $5, '/workspace', $6)
         ON CONFLICT (id) DO NOTHING`,
        [
          seedId('notification', `${key}:request-wadir`), userId(key), asked, 'Shelter Cluster · East asks for a rapid assessment of Wadir, Noorgal',
          'Families in the upper hamlets were not counted on 12 Sep. Please visit and send a rapid assessment. Asked by Nasrin Ahmadzai.',
          // Farida already read it, so her bell keeps the five unread notifications drawn on W19.
          key === 'farida' ? asked : null,
        ],
      );
    }
  }
  await client.query(
    `INSERT INTO item_changes (id, item_code, changes, reason, status, proposed_by, created_at)
     VALUES ($1, 'CASH-MPC', '{"unitCostUsdCents": 11500}'::jsonb, $2, 'proposed', $3, $4)
     ON CONFLICT (id) DO NOTHING`,
    [seedId('item-change', 'cash-cost'), 'CVWG minimum expenditure basket for the East, one transfer (illustrative value).', userId('coordinator'), kabul(12, 16, 0)],
  );
  await client.query(
    `INSERT INTO user_notification_settings (user_id, settings) VALUES ($1, $2::jsonb) ON CONFLICT (user_id) DO NOTHING`,
    [f, JSON.stringify({ correction_requested: 'immediate', pledge_due: 'immediate', level_changed: 'daily', gap_changed: 'daily', member_changed: 'immediate' })],
  );
}

export const demoUserId = userId;
export const demoOrgId = orgId;
export type { PlanDistribution };
