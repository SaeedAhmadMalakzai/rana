/**
 * Past emergencies from public records (seed:reference, allowed in production). Each one is
 * a real event: its districts and figures are the sums of the OCHA incident records in its
 * date window, and its links are GLIDE, USGS and OCHA pages. ReliefLedger holds no delivery
 * or promise for them, so their ledger is empty and says so; nothing is invented.
 *
 * The incident records are not the final toll of a large disaster: where a widely reported total
 * differs (checked on ReliefWeb / OCHA situation reports, 22 Nov 2026), the description says so and
 * names who reported it.
 *
 * Import convention: an emergency imported after the fact is closed. Herat 2023 and the 2024
 * floods keep the closing dates they had as demo emergencies; the others close six months
 * after they started.
 */
import type { PoolClient } from 'pg';
import { seedId } from '../common/ids';
import type { Log } from './reference';

export interface RealEmergency {
  slug: string;
  title: string;
  hazard: 'earthquake' | 'flood';
  glide: string | null;
  usgsId: string | null;
  magnitude: number | null;
  /** Incident records counted: hazard, date window and (optionally) provinces. */
  from: string;
  to: string;
  provinces: string[] | null;
  epicentre: { lon: number; lat: number } | null;
  closedAt: string;
  description: string;
  sources: { label: string; url: string }[];
  /** FTS flows linked to the emergency; null when no rule matches reliably. */
  funding: { from: string; to: string; all: string[]; any: string[]; not?: string[] } | null;
}

const INCIDENTS_SOURCE = { label: 'OCHA Afghanistan natural disaster incidents (HDX)', url: 'https://data.humdata.org/dataset/afghanistan-natural-disaster-incidents' };
const glideSource = (glide: string): { label: string; url: string } => ({
  label: `GLIDE ${glide}`,
  url: `https://glidenumber.net/glide/public/search/details.jsp?glide=${glide}`,
});
const usgsSource = (id: string): { label: string; url: string } => ({ label: `USGS event ${id}`, url: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}` });
const NO_LEDGER = 'Imported from public records: ReliefLedger has no delivery or promise records for this emergency.';

export const REAL_EMERGENCIES: readonly RealEmergency[] = [
  {
    slug: 'paktika-khost-earthquake-2022', title: 'Paktika and Khost earthquake', hazard: 'earthquake',
    glide: 'EQ-2022-000232-AFG', usgsId: 'us7000hj3u', magnitude: 6.0,
    from: '2022-06-22', to: '2022-07-05', provinces: ['AF12', 'AF14'], epicentre: { lon: 69.4639, lat: 33.0203 }, closedAt: '2022-12-22T00:00:00Z',
    description: `A magnitude 6.0 earthquake (USGS) struck south-east Afghanistan at 1:24 on 22 June 2022 local time, worst in Gyan (Paktika) and Spera (Khost). The Ministry of Public Health reported 1,036 people killed and 2,949 injured by 26 June 2022 (OCHA situation reports); the OCHA incident records for Paktika and Khost, 22 June – 5 July 2022, shown here, count fewer and count families, not people. ${NO_LEDGER}`,
    sources: [glideSource('EQ-2022-000232-AFG'), usgsSource('us7000hj3u'), INCIDENTS_SOURCE],
    funding: { from: '2022-06-22', to: '2023-06-21', all: ['earthquake'], any: [] },
  },
  {
    slug: 'herat-earthquakes-2023', title: 'Herat earthquakes', hazard: 'earthquake',
    glide: 'EQ-2023-000184-AFG', usgsId: 'us6000ldpg', magnitude: 6.3,
    from: '2023-10-07', to: '2023-10-16', provinces: ['AF32'], epicentre: { lon: 61.9263, lat: 34.5982 }, closedAt: '2024-04-30T00:00:00Z',
    description: `Four magnitude 6.3 earthquakes struck Herat province between 7 and 15 October 2023 (GLIDE EQ-2023-000184, -000188, -000195). OCHA and WHO reported about 1,480 people killed by 20 October 2023; the OCHA incident records for 9 districts of Herat, shown here, count fewer. ${NO_LEDGER}`,
    sources: [glideSource('EQ-2023-000184-AFG'), usgsSource('us6000ldpg'), INCIDENTS_SOURCE],
    funding: { from: '2023-10-07', to: '2024-12-31', all: ['earthquake', 'herat'], any: [] },
  },
  {
    slug: 'north-floods-2024', title: 'North and north-east floods', hazard: 'flood',
    glide: 'FL-2024-000068-AFG', usgsId: null, magnitude: null,
    from: '2024-05-09', to: '2024-05-25', provinces: null, epicentre: null, closedAt: '2024-09-30T00:00:00Z',
    description: `Severe flash floods after heavy rain from 9 May 2024, worst in Baghlan. Figures are the OCHA incident records for 9–25 May 2024. ${NO_LEDGER}`,
    sources: [glideSource('FL-2024-000068-AFG'), INCIDENTS_SOURCE],
    funding: { from: '2024-05-09', to: '2025-05-09', all: ['flood'], any: ['baghlan', 'north'] },
  },
  {
    slug: 'kunar-nangarhar-earthquake-2025', title: 'Kunar–Nangarhar earthquake', hazard: 'earthquake',
    glide: 'EQ-2025-000153-AFG', usgsId: 'us7000qsvj', magnitude: 6.0,
    from: '2025-08-31', to: '2025-09-01', provinces: ['AF06', 'AF07', 'AF15'], epicentre: { lon: 70.8087, lat: 34.7106 }, closedAt: '2026-02-28T00:00:00Z',
    description: `A magnitude 6.0 earthquake (USGS) struck eastern Afghanistan at 23:47 on 31 August 2025 local time, with its epicentre in Noorgal, Kunar. The de facto authorities reported 2,205 people killed and 3,640 injured by 4 September 2025 (ReliefWeb); the OCHA incident records for Kunar, Nangarhar and Laghman, 31 August – 1 September 2025, shown here, count fewer deaths. ${NO_LEDGER}`,
    sources: [glideSource('EQ-2025-000153-AFG'), usgsSource('us7000qsvj'), INCIDENTS_SOURCE],
    // Keyword match only: a grant dated after the 3 November 2025 northern earthquake that just says
    // "earthquake" is counted here too. The funding page states the rule next to the total.
    funding: { from: '2025-08-31', to: '2026-08-31', all: ['earthquake'], any: [], not: ['herat', 'balkh', 'samangan', 'mazar'] },
  },
  {
    slug: 'north-earthquake-2025', title: 'Balkh and Samangan earthquake', hazard: 'earthquake',
    glide: 'EQ-2025-000202-AFG', usgsId: 'us6000rl31', magnitude: 6.2,
    from: '2025-11-03', to: '2025-11-10', provinces: ['AF20', 'AF21', 'AF28', 'AF29'], epicentre: { lon: 67.3886, lat: 36.5461 }, closedAt: '2026-05-03T00:00:00Z',
    description: `A magnitude 6.2 earthquake (USGS) struck near Mazar-e-Sharif at 00:59 on 3 November 2025 local time, worst in Aybak (Samangan) and Mazar-e-Sharif (Balkh). Figures are the OCHA incident records for Samangan, Balkh, Jawzjan and Faryab, 3–10 November 2025. ${NO_LEDGER}`,
    sources: [glideSource('EQ-2025-000202-AFG'), usgsSource('us6000rl31'), INCIDENTS_SOURCE],
    funding: null,
  },
  {
    slug: 'late-march-floods-2026', title: 'Late-March floods', hazard: 'flood',
    glide: 'FF-2026-000043-AFG', usgsId: null, magnitude: null,
    from: '2026-03-26', to: '2026-04-03', provinces: null, epicentre: null, closedAt: '2026-09-26T00:00:00Z',
    description: `Flash floods after heavy rain across most provinces from 26 March 2026, peaking on 29–30 March. GLIDE reports 127 people killed; the OCHA incident records for 26 March – 3 April 2026, shown here, count fewer. ${NO_LEDGER}`,
    sources: [glideSource('FF-2026-000043-AFG'), INCIDENTS_SOURCE],
    funding: null,
  },
];

export const realEmergencyId = (slug: string): string => seedId('emergency', slug);

const damageSourceOf = (e: RealEmergency): string => `OCHA incident records, ${e.from} to ${e.to}`;

/**
 * District figures of one public-record emergency, summed from the incident rows in its window.
 * `ownOnly` leaves alone any district whose figures no longer carry our source line (a coordinator
 * or an assessment changed them); the seed passes false and rewrites them all.
 */
async function syncIncidentFigures(client: PoolClient, id: string, e: RealEmergency, ownOnly: boolean): Promise<number> {
  const window = [e.hazard, e.from, e.to, e.provinces] as const;
  const r = await client.query(
    `INSERT INTO emergency_districts (emergency_id, district_pcode, killed, injured, families, people, homes_destroyed, homes_damaged, source)
     SELECT $1, district_pcode, sum(killed), sum(injured), sum(families_affected), sum(individuals_affected), sum(houses_destroyed), sum(houses_damaged), $6
       FROM incidents
      WHERE hazard = $2 AND incident_date BETWEEN $3 AND $4 AND district_pcode IS NOT NULL AND ($5::text[] IS NULL OR province_pcode = ANY($5))
      GROUP BY district_pcode
     ON CONFLICT (emergency_id, district_pcode) DO UPDATE SET killed = EXCLUDED.killed, injured = EXCLUDED.injured, families = EXCLUDED.families,
       people = EXCLUDED.people, homes_destroyed = EXCLUDED.homes_destroyed, homes_damaged = EXCLUDED.homes_damaged, source = EXCLUDED.source
      WHERE NOT $7::boolean OR emergency_districts.source = EXCLUDED.source`,
    [id, ...window, damageSourceOf(e), ownOnly],
  );
  // Districts the incident records no longer give (after a matching fix) are dropped unless a record uses them.
  await client.query(
    `DELETE FROM emergency_districts ed
      WHERE ed.emergency_id = $1
        AND (NOT $6::boolean OR ed.source = $7)
        AND ed.district_pcode NOT IN (SELECT DISTINCT district_pcode FROM incidents
                                       WHERE hazard = $2 AND incident_date BETWEEN $3 AND $4 AND district_pcode IS NOT NULL AND ($5::text[] IS NULL OR province_pcode = ANY($5)))
        AND NOT EXISTS (SELECT 1 FROM distributions d WHERE d.emergency_id = ed.emergency_id AND d.district_pcode = ed.district_pcode)
        AND NOT EXISTS (SELECT 1 FROM pledges p WHERE p.emergency_id = ed.emergency_id AND p.district_pcode = ed.district_pcode)
        AND NOT EXISTS (SELECT 1 FROM assessments a WHERE a.emergency_id = ed.emergency_id AND a.district_pcode = ed.district_pcode)`,
    [id, ...window, ownOnly, damageSourceOf(e)],
  );
  return r.rowCount ?? 0;
}

/**
 * After the incident records change (the automatic refresh), brings the district figures of the
 * public-record emergencies back in line with them. Touches only emergencies this seed created
 * that still say their figures are the incident records, and only districts still carrying that source.
 */
export async function syncRecordFigures(client: PoolClient): Promise<number> {
  let districts = 0;
  for (const e of REAL_EMERGENCIES) {
    const found = await client.query('SELECT 1 FROM emergencies WHERE id = $1 AND damage_source = $2 AND NOT is_demo', [realEmergencyId(e.slug), damageSourceOf(e)]);
    if (found.rowCount) districts += await syncIncidentFigures(client, realEmergencyId(e.slug), e, true);
  }
  return districts;
}

export async function loadRealEmergencies(client: PoolClient, log: Log): Promise<void> {
  for (const e of REAL_EMERGENCIES) {
    const id = realEmergencyId(e.slug);
    // A coordinator may already have opened the same event under another record: leave it alone.
    const clash = await client.query<{ slug: string }>(
      `SELECT slug FROM emergencies WHERE id <> $1 AND (slug = $2 OR ($3::text IS NOT NULL AND glide = $3) OR ($4::text IS NOT NULL AND usgs_id = $4))`,
      [id, e.slug, e.glide, e.usgsId],
    );
    if (clash.rows.length) {
      log(`emergency ${e.slug}: skipped, already recorded as ${clash.rows.map((r) => r.slug).join(', ')}`);
      continue;
    }
    const window = [e.hazard, e.from, e.to, e.provinces] as const;
    const started = await client.query<{ d: string | null }>(
      `SELECT min(incident_date)::text AS d FROM incidents WHERE hazard = $1 AND incident_date BETWEEN $2 AND $3 AND ($4::text[] IS NULL OR province_pcode = ANY($4))`,
      [...window],
    );
    const startedOn = started.rows[0]?.d ?? e.from;
    const damageSource = damageSourceOf(e);
    await client.query(
      `INSERT INTO emergencies (id, slug, title, hazard, status, glide, usgs_id, started_on, description, epicentre_lon, epicentre_lat, sources,
                                declared_figures, declared_by_org_id, created_by, closed_at, magnitude, lead_org_id, damage_source, created_at, is_demo)
       VALUES ($1,$2,$3,$4,'closed',$5,$6,$7,$8,$9,$10,$11::jsonb,NULL,NULL,NULL,$12,$13,NULL,$14,$15,false)
       ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, title = EXCLUDED.title, hazard = EXCLUDED.hazard, status = EXCLUDED.status, glide = EXCLUDED.glide,
         usgs_id = EXCLUDED.usgs_id, started_on = EXCLUDED.started_on, description = EXCLUDED.description, epicentre_lon = EXCLUDED.epicentre_lon,
         epicentre_lat = EXCLUDED.epicentre_lat, sources = EXCLUDED.sources, declared_figures = NULL, declared_by_org_id = NULL, created_by = NULL,
         closed_at = EXCLUDED.closed_at, magnitude = EXCLUDED.magnitude, lead_org_id = NULL, damage_source = EXCLUDED.damage_source, is_demo = false`,
      [
        id, e.slug, e.title, e.hazard, e.glide, e.usgsId, startedOn, e.description, e.epicentre?.lon ?? null, e.epicentre?.lat ?? null,
        JSON.stringify(e.sources), e.closedAt, e.magnitude, damageSource, `${startedOn}T12:00:00Z`,
      ],
    );
    const districts = await syncIncidentFigures(client, id, e, false);
    const lost = await client.query<{ n: number; fam: number }>(
      `SELECT count(*)::int AS n, coalesce(sum(families_affected), 0)::int AS fam FROM incidents
        WHERE hazard = $1 AND incident_date BETWEEN $2 AND $3 AND district_pcode IS NULL AND ($4::text[] IS NULL OR province_pcode = ANY($4))`,
      [...window],
    );
    let flows = 0;
    if (e.funding) {
      const f = e.funding;
      await client.query(
        `INSERT INTO emergency_funding_flows (emergency_id, flow_id, matched_by)
         SELECT $1, f.id, $6 FROM funding_flows f
          WHERE f.date BETWEEN $2::date AND $3::date
            AND (SELECT bool_and(lower(coalesce(f.description, '') || ' ' || coalesce(f.fts_emergency, '')) LIKE '%' || w || '%') FROM unnest($4::text[]) w)
            AND (cardinality($5::text[]) = 0 OR EXISTS (SELECT 1 FROM unnest($5::text[]) w WHERE lower(coalesce(f.description, '')) LIKE '%' || w || '%'))
            AND NOT EXISTS (SELECT 1 FROM unnest($7::text[]) w WHERE lower(coalesce(f.description, '')) LIKE '%' || w || '%')
         ON CONFLICT DO NOTHING`,
        [id, f.from, f.to, f.all, f.any, `FTS description matches ${[...f.all, ...f.any].join('/')}; dated ${f.from} to ${f.to}`, f.not ?? []],
      );
      flows = (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM emergency_funding_flows WHERE emergency_id = $1', [id])).rows[0]!.n;
    }
    log(
      `emergency ${e.slug} (public record): ${districts} districts, ${flows} FTS flows` +
        `${lost.rows[0]!.n ? `; ${lost.rows[0]!.n} incident rows (${lost.rows[0]!.fam} families) had no district match` : ''}`,
    );
  }
}
