import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { appToday, isDemoClock } from '../common/clock';
import { AuthContext, isCoordinator } from '../auth/decorators';
import { notFound } from '../common/problem';
import { API_ROOT, env } from '../config/env';
import { isoOrThrow } from '../common/time';
import { ContextDistricts, DistrictProfile, IncidentsSummary, Meta, SearchResponse, TEmergencySummary, TPlaceRef } from '../contract/schemas';
import { EmergenciesService, EmergencyRow } from '../emergencies/emergencies.service';
import { EmergencyGap, GapService } from '../gap/gap.service';
import { Cell } from '../gap/gap.math';
import { listItems, toItem } from '../catalogue/items.repo';
import { PLACE_COLUMNS, PlaceRow, toPlaceRef } from '../ledger/views';
import { districtFacilities, districtNeeds, districtPresence } from './context.repo';
import { displacementDistricts, displacementForDistrict, displacementOverview } from './displacement.repo';
import { riskDistricts, riskForDistrict, riskOverview } from './risk.repo';
import { contextDistricts } from './context-districts.repo';

/** Escapes LIKE wildcards so user text is matched literally. */
export const likeContains = (q: string): string => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

const VERSION: string = (() => {
  try {
    return (JSON.parse(readFileSync(path.join(API_ROOT, 'package.json'), 'utf8')) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

const POP_2027 = 'OCHA COD-PS 2027 estimate (DWG, 2026-07), HDX';
const HH_2026 = 'OCHA COD-PS 2026 (pre-2026 district P-codes), HDX';

const topGap = (cells: Cell[]): { itemCode: string; missing: number } | null => {
  const c = [...cells].filter((x) => x.missing > 0).sort((a, b) => b.missing - a.missing || a.itemCode.localeCompare(b.itemCode))[0];
  return c ? { itemCode: c.itemCode, missing: c.missing } : null;
};

interface GeoCacheEntry {
  at: number;
  body: string;
}

@Injectable()
export class ReferenceService {
  private readonly geoCache = new Map<string, GeoCacheEntry>();
  private contextCache: { at: number; body: z.infer<typeof ContextDistricts> } | null = null;

  constructor(
    private readonly db: DbService,
    private readonly gap: GapService,
    private readonly emergencies: EmergenciesService,
  ) {}

  async meta(db: Queryable = this.db.pool): Promise<z.infer<typeof Meta>> {
    const rows = await queryRows<{ key: string; value: unknown; updated_at: Date }>(
      db,
      `SELECT key, value, updated_at FROM app_meta WHERE key IN ('demo_data', 'demo_seeded_at')`,
    );
    const demo = rows.find((r) => r.key === 'demo_data')?.value === true;
    const seeded = rows.find((r) => r.key === 'demo_seeded_at')?.value;
    const latest = await queryOne<{ at: Date | null }>(
      db,
      `SELECT GREATEST((SELECT max(updated_at) FROM distributions), (SELECT max(updated_at) FROM pledges), (SELECT max(updated_at) FROM emergency_districts)) AS at`,
    );
    const asOf = latest?.at ?? (typeof seeded === 'string' ? new Date(seeded) : new Date());
    // asOf: the application's today (decision 10). Clients show "today", "overdue" and day N against it.
    return { demoData: demo, dataAsOf: isoOrThrow(asOf), version: VERSION, asOf: appToday(), demoClock: isDemoClock(), maxUploadMb: env().MAX_UPLOAD_MB };
  }

  async items(auth: AuthContext | null) {
    return { items: (await listItems(this.db.pool, isCoordinator(auth))).map(toItem) };
  }

  // -------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------

  async search(q: string, auth: AuthContext | null): Promise<z.infer<typeof SearchResponse>> {
    const like = likeContains(q);
    const orgId = auth?.orgId ?? null;
    const [emergencies, districts, places, orgs] = await Promise.all([
      queryRows<{ slug: string }>(
        this.db.pool,
        `SELECT slug FROM emergencies WHERE status <> 'draft' AND (title ILIKE $1 OR slug ILIKE $1 OR glide ILIKE $1)
          ORDER BY started_on DESC LIMIT 8`,
        [like],
      ),
      queryRows<{ pcode: string; name: string; province_name: string }>(
        this.db.pool,
        `SELECT d.pcode, d.name, p.name AS province_name
           FROM districts d JOIN provinces p ON p.pcode = d.province_pcode
          WHERE d.name ILIKE $1 OR d.name_local ILIKE $1 OR d.pcode = upper($2) OR similarity(d.name, $2) > 0.45
          ORDER BY (d.name ILIKE $2) DESC, similarity(d.name, $2) DESC, d.name LIMIT 8`,
        [like, q],
      ),
      queryRows<PlaceRow & { district_name: string }>(
        this.db.pool,
        `SELECT pl.id, pl.name, pl.district_pcode, pl.lon, pl.lat, pl.source, pl.confirmed, pl.code, d.name AS district_name
           FROM places pl JOIN districts d ON d.pcode = pl.district_pcode
          WHERE pl.removed_at IS NULL AND pl.merged_into_id IS NULL
            AND (pl.confirmed OR ($3::uuid IS NOT NULL AND pl.created_by_org_id = $3::uuid))
            AND (pl.name ILIKE $1 OR pl.code = upper($2))
          ORDER BY (pl.name ILIKE $2) DESC, (SELECT count(*) FROM distributions x WHERE x.place_id = pl.id) DESC, pl.name LIMIT 8`,
        [like, q, orgId],
      ),
      queryRows<{ id: string; slug: string; name: string; acronym: string | null; type: string; status: string }>(
        this.db.pool,
        `SELECT id, slug, name, acronym, type, status FROM organisations
          WHERE merged_into_id IS NULL AND status <> 'pending'
            AND (name ILIKE $1 OR acronym ILIKE $1 OR EXISTS (SELECT 1 FROM unnest(aliases) a WHERE a ILIKE $1))
          ORDER BY (status = 'verified') DESC, (acronym ILIKE $2) DESC, name LIMIT 8`,
        [like, q],
      ),
    ]);

    // Families and the biggest gap come from the latest open emergency that covers the district.
    const gaps = new Map<string, Promise<{ e: EmergencyRow; gap: EmergencyGap } | null>>();
    const latestFor = async (pcode: string): Promise<{ e: EmergencyRow; gap: EmergencyGap } | null> => {
      const row = await queryOne<{ id: string }>(
        this.db.pool,
        `SELECT e.id FROM emergencies e JOIN emergency_districts ed ON ed.emergency_id = e.id
          WHERE ed.district_pcode = $1 AND e.status IN ('active', 'recovery') ORDER BY e.started_on DESC LIMIT 1`,
        [pcode],
      );
      if (!row) return null;
      if (!gaps.has(row.id)) {
        gaps.set(
          row.id,
          (async () => {
            const e = await this.emergencies.findById(row.id);
            return e ? { e, gap: await this.gap.forEmergency(e) } : null;
          })(),
        );
      }
      return gaps.get(row.id)!;
    };

    const summaries: TEmergencySummary[] = [];
    for (const r of emergencies) summaries.push(await this.emergencies.summaryOf(await this.emergencies.find(r.slug, null)));

    const districtHits = await Promise.all(
      districts.map(async (d) => {
        const g = await latestFor(d.pcode);
        const dg = g?.gap.districts.find((x) => x.pcode === d.pcode);
        return { pcode: d.pcode, name: d.name, provinceName: d.province_name, families: dg?.figures.families ?? 0, topGap: dg ? topGap(dg.cells) : null, emergencySlug: dg ? g!.e.slug : null };
      }),
    );
    const placeHits = await Promise.all(
      places.map(async (p) => {
        const g = await latestFor(p.district_pcode);
        const pg = g?.gap.places.get(p.id);
        return {
          ...toPlaceRef(p),
          districtName: p.district_name,
          families: pg?.figures?.families ?? 0,
          topGap: pg ? topGap(pg.cells) : null,
          emergencySlug: pg ? g!.e.slug : null,
        };
      }),
    );
    return {
      emergencies: summaries,
      districts: districtHits,
      places: placeHits,
      organisations: orgs.map((o) => ({ id: o.id, slug: o.slug, name: o.name, acronym: o.acronym, type: o.type as never, status: o.status as never })),
    };
  }

  // -------------------------------------------------------------------------
  // Admin areas and places
  // -------------------------------------------------------------------------

  async provinces() {
    const rows = await queryRows<{ pcode: string; name: string; name_local: string | null }>(this.db.pool, 'SELECT pcode, name, name_local FROM provinces ORDER BY name');
    return { items: rows.map((r) => ({ pcode: r.pcode, name: r.name, nameLocal: r.name_local ?? '' })) };
  }

  async districts(province: string | undefined) {
    const rows = await queryRows<{
      pcode: string;
      name: string;
      name_local: string | null;
      province_pcode: string;
      province_name: string;
      population: number | null;
      households: number | null;
      centre_lon: number | null;
      centre_lat: number | null;
    }>(
      this.db.pool,
      `SELECT d.pcode, d.name, d.name_local, d.province_pcode, p.name AS province_name, d.population, d.households, d.centre_lon, d.centre_lat
         FROM districts d JOIN provinces p ON p.pcode = d.province_pcode
        WHERE ($1::text IS NULL OR d.province_pcode = $1)
        ORDER BY p.name, d.name`,
      [province ?? null],
    );
    return {
      items: rows.map((r) => ({
        pcode: r.pcode,
        name: r.name,
        nameLocal: r.name_local ?? '',
        provincePcode: r.province_pcode,
        provinceName: r.province_name,
        population: r.population ?? 0,
        households: r.households,
        centreLon: r.centre_lon,
        centreLat: r.centre_lat,
      })),
    };
  }

  /** Confirmed places plus the caller's own unconfirmed ones; removed and merged places are hidden. */
  async places(district: string, q: string | undefined, auth: AuthContext | null): Promise<{ items: TPlaceRef[] }> {
    const rows = await queryRows<PlaceRow>(
      this.db.pool,
      `SELECT ${PLACE_COLUMNS} FROM places
        WHERE district_pcode = $1 AND removed_at IS NULL AND merged_into_id IS NULL
          AND (confirmed OR ($3::uuid IS NOT NULL AND created_by_org_id = $3::uuid))
          AND ($2::text IS NULL OR name ILIKE $2)
        ORDER BY name, id LIMIT 500`,
      [district, q ? likeContains(q) : null, auth?.orgId ?? null],
    );
    return { items: rows.map(toPlaceRef) };
  }

  // -------------------------------------------------------------------------
  // District profile (no emergency selected)
  // -------------------------------------------------------------------------

  /** Displacement (IOM DTM, IDMC): national view, district ranking and one district. */
  displacementOverview() {
    return displacementOverview(this.db.pool);
  }

  displacementDistricts(q: Parameters<typeof displacementDistricts>[1]) {
    return displacementDistricts(this.db.pool, q);
  }

  displacementDistrict(pcode: string) {
    return displacementForDistrict(this.db.pool, pcode);
  }

  /** Hazard and risk context (HeiGIT, CLIMADA, INFORM): national view, district ranking and one district. */
  riskOverview() {
    return riskOverview(this.db.pool);
  }

  /** Context figures for every district (2026-11-22). Reference data changes only when it is reseeded. */
  async contextDistricts(): Promise<z.infer<typeof ContextDistricts>> {
    const hit = this.contextCache;
    if (hit && Date.now() - hit.at < ReferenceService.GEO_TTL_MS) return hit.body;
    const body = await contextDistricts(this.db.pool);
    this.contextCache = { at: Date.now(), body };
    return body;
  }

  riskDistricts(q: Parameters<typeof riskDistricts>[1]) {
    return riskDistricts(this.db.pool, q);
  }

  riskDistrict(pcode: string) {
    return riskForDistrict(this.db.pool, pcode);
  }

  async districtProfile(pcode: string): Promise<z.infer<typeof DistrictProfile>> {
    const d = await queryOne<{
      pcode: string;
      name: string;
      name_local: string | null;
      province_pcode: string;
      province_name: string;
      population: number | null;
      households: number | null;
      households_basis: 'old_district' | 'apportioned_from_old_district' | 'old_district_household_size' | null;
      name_pre_2026: string | null;
      pcode_pre_2026: string | null;
      female_headed_households: number | null;
      people_with_disabilities: number | null;
      children_under5: number | null;
      children_0_17: number | null;
      women_18_59: number | null;
      men_18_59: number | null;
      women_60plus: number | null;
      men_60plus: number | null;
      population_year: number | null;
      centre_lon: number | null;
      centre_lat: number | null;
    }>(
      this.db.pool,
      `SELECT d.pcode, d.name, d.name_local, d.province_pcode, p.name AS province_name, d.population, d.households, d.households_basis,
              d.name_pre_2026, d.pcode_pre_2026, d.female_headed_households, d.people_with_disabilities, d.children_under5,
              d.children_0_17, d.women_18_59, d.men_18_59, d.women_60plus, d.men_60plus, d.population_year, d.centre_lon, d.centre_lat
         FROM districts d JOIN provinces p ON p.pcode = d.province_pcode WHERE d.pcode = $1`,
      [pcode],
    );
    if (!d) throw notFound('This district');
    const [emergencyRows, history, incidents, needs, facilities, presence] = await Promise.all([
      queryRows<{ slug: string }>(
        this.db.pool,
        `SELECT e.slug FROM emergencies e JOIN emergency_districts ed ON ed.emergency_id = e.id
          WHERE ed.district_pcode = $1 AND e.status <> 'draft' ORDER BY e.started_on DESC`,
        [pcode],
      ),
      queryRows<{ year: number; hazard: string; n: number; deaths: number; destroyed: number }>(
        this.db.pool,
        `SELECT year, hazard, count(*)::int AS n, SUM(killed)::bigint AS deaths, SUM(houses_destroyed)::bigint AS destroyed
           FROM incidents WHERE district_pcode = $1 GROUP BY year, hazard ORDER BY year DESC, hazard`,
        [pcode],
      ),
      queryRows<{ incident_date: string; hazard: string; killed: number; injured: number; families_affected: number; houses_destroyed: number; houses_damaged: number }>(
        this.db.pool,
        `SELECT incident_date, hazard, killed, injured, families_affected, houses_destroyed, houses_damaged
           FROM incidents WHERE district_pcode = $1 ORDER BY incident_date DESC, id DESC LIMIT 50`,
        [pcode],
      ),
      districtNeeds(this.db.pool, pcode),
      districtFacilities(this.db.pool, pcode),
      districtPresence(this.db.pool, pcode),
    ]);
    const emergencies: TEmergencySummary[] = [];
    for (const r of emergencyRows) emergencies.push(await this.emergencies.summaryOf(await this.emergencies.find(r.slug, null)));

    const people60 = d.women_60plus === null && d.men_60plus === null ? null : (d.women_60plus ?? 0) + (d.men_60plus ?? 0);
    const hhNote =
      d.households_basis === 'apportioned_from_old_district'
        ? `Pre-2026 district ${d.name_pre_2026 ?? d.pcode_pre_2026 ?? ''} split by 2027 population`
        : d.households_basis === 'old_district'
          ? `Pre-2026 district ${d.name_pre_2026 ?? d.pcode_pre_2026 ?? ''}`
          : d.households_basis === 'old_district_household_size'
            ? `Household size of pre-2026 district ${d.name_pre_2026 ?? d.pcode_pre_2026 ?? ''} applied to the 2027 population`
            : null;
    const src = (source: string, year: number, note: string | null = null) => ({ source, year, note });
    return {
      pcode: d.pcode,
      name: d.name,
      nameLocal: d.name_local ?? '',
      provinceName: d.province_name,
      provincePcode: d.province_pcode,
      population: d.population ?? 0,
      households: d.households,
      femaleHeadedHouseholds: d.female_headed_households,
      emergencies,
      incidentHistory: history.map((h) => ({ year: h.year, hazard: h.hazard as never, count: h.n, deaths: h.deaths, housesDestroyed: h.destroyed })),
      baseline: {
        childrenUnder18: d.children_0_17,
        women18to59: d.women_18_59,
        men18to59: d.men_18_59,
        people60plus: people60,
        householdsOldBoundary: d.households,
        femaleHeadedHouseholds: d.female_headed_households,
        peopleWithDisabilities: d.people_with_disabilities,
        childrenUnder5: d.children_under5,
      },
      baselineSources: {
        childrenUnder18: src(POP_2027, 2027),
        women18to59: src(POP_2027, 2027),
        men18to59: src(POP_2027, 2027),
        people60plus: src(POP_2027, 2027),
        householdsOldBoundary: src(HH_2026, 2026, hhNote),
        femaleHeadedHouseholds: src(HH_2026, 2026, hhNote),
        peopleWithDisabilities: src(HH_2026, 2026, hhNote),
        childrenUnder5: src(HH_2026, 2026, hhNote),
      },
      incidents: incidents.map((i) => ({
        date: i.incident_date,
        hazard: i.hazard as never,
        killed: i.killed,
        injured: i.injured,
        families: i.families_affected,
        homesDestroyed: i.houses_destroyed,
        homesDamaged: i.houses_damaged,
      })),
      centre: d.centre_lon !== null && d.centre_lat !== null ? { lon: d.centre_lon, lat: d.centre_lat } : null,
      needs,
      facilities,
      presence,
    };
  }

  // -------------------------------------------------------------------------
  // Geo (simplified boundaries, cached in memory)
  // -------------------------------------------------------------------------

  private static readonly GEO_TTL_MS = 10 * 60 * 1000;
  /** Degrees (about 1 km): the lighter district outlines for the whole-country map. A code constant. */
  private static readonly LOW_DETAIL_TOLERANCE = 0.01;

  async districtsGeo(
    emergency: string | undefined,
    province: string | undefined,
    auth: AuthContext | null,
    detail?: 'low',
  ): Promise<string> {
    let emergencyId: string | null = null;
    if (emergency) emergencyId = (await this.emergencies.find(emergency, auth)).id;
    const key = `d|${emergencyId ?? ''}|${province ?? ''}|${detail ?? ''}`;
    // detail=low (2026-11-22): the whole-country map. About a third of the size; neighbouring outlines
    // may part by up to the tolerance, which the white district edges hide at country scale.
    const geometry = detail === 'low' ? `ST_AsGeoJSON(ST_SimplifyPreserveTopology(d.geom_simple, ${ReferenceService.LOW_DETAIL_TOLERANCE}), 3)` : 'ST_AsGeoJSON(d.geom_simple, 5)';
    return this.cachedGeo(key, async () => {
      const r = await queryOne<{ fc: unknown }>(
        this.db.pool,
        `SELECT json_build_object('type', 'FeatureCollection', 'features', COALESCE(json_agg(json_build_object(
                  'type', 'Feature',
                  'properties', json_build_object('pcode', d.pcode, 'name', d.name, 'provincePcode', d.province_pcode),
                  'geometry', ${geometry}::json) ORDER BY d.pcode), '[]'::json)) AS fc
           FROM districts d
          WHERE d.geom_simple IS NOT NULL
            AND ($1::uuid IS NULL OR d.pcode IN (SELECT district_pcode FROM emergency_districts WHERE emergency_id = $1::uuid))
            AND ($2::text IS NULL OR d.province_pcode = $2)`,
        [emergencyId, province ?? null],
      );
      return JSON.stringify(r?.fc ?? { type: 'FeatureCollection', features: [] });
    });
  }

  async countryGeo(): Promise<string> {
    return this.cachedGeo('country', async () => {
      const r = await queryOne<{ fc: unknown }>(
        this.db.pool,
        `SELECT json_build_object('type', 'FeatureCollection', 'features', COALESCE(json_agg(json_build_object(
                  'type', 'Feature',
                  'properties', json_build_object('pcode', p.pcode, 'name', p.name),
                  'geometry', ST_AsGeoJSON(p.geom_simple, 5)::json) ORDER BY p.pcode), '[]'::json)) AS fc
           FROM provinces p WHERE p.geom_simple IS NOT NULL`,
      );
      return JSON.stringify(r?.fc ?? { type: 'FeatureCollection', features: [] });
    });
  }

  private async cachedGeo(key: string, build: () => Promise<string>): Promise<string> {
    const hit = this.geoCache.get(key);
    if (hit && Date.now() - hit.at < ReferenceService.GEO_TTL_MS) return hit.body;
    const body = await build();
    if (this.geoCache.size > 200) this.geoCache.clear();
    this.geoCache.set(key, { at: Date.now(), body });
    return body;
  }

  // -------------------------------------------------------------------------
  // Incident history (OCHA natural-disaster incidents 2012 onwards)
  // -------------------------------------------------------------------------

  async incidentsSummary(from: number): Promise<z.infer<typeof IncidentsSummary>> {
    const [years, totals] = await Promise.all([
      queryRows<{ year: number; flood: number; earthquake: number; avalanche: number; landslide: number; other: number; killed: number }>(
        this.db.pool,
        `SELECT year,
                count(*) FILTER (WHERE hazard = 'flood')::int AS flood,
                count(*) FILTER (WHERE hazard = 'earthquake')::int AS earthquake,
                count(*) FILTER (WHERE hazard = 'avalanche')::int AS avalanche,
                count(*) FILTER (WHERE hazard = 'landslide')::int AS landslide,
                count(*) FILTER (WHERE hazard NOT IN ('flood', 'earthquake', 'avalanche', 'landslide'))::int AS other,
                SUM(killed)::bigint AS killed
           FROM incidents WHERE year >= $1 GROUP BY year ORDER BY year`,
        [from],
      ),
      queryOne<{ n: number; killed: number | null; first: string | null; last: string | null }>(
        this.db.pool,
        `SELECT count(*)::int AS n, SUM(killed)::bigint AS killed, min(incident_date) AS first, max(incident_date) AS last FROM incidents WHERE year >= $1`,
        [from],
      ),
    ]);
    return { years, incidents: totals?.n ?? 0, killed: totals?.killed ?? 0, from: totals?.first ?? null, to: totals?.last ?? null };
  }
}
