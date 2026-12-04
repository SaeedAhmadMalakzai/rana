import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext } from '../auth/decorators';
import { conflict, FieldError, notFound } from '../common/problem';
import { RequestMeta } from '../common/http';
import { audit } from '../common/audit';
import { slugify } from '../common/ids';
import { iso, isRealDate } from '../common/time';
import { appToday } from '../common/clock';
import { EmergencyInput, FiguresInput, HazardSuggestion, PatchEmergencyInput, TEmergencySummary, TGridRow } from '../contract/schemas';
import { EmergenciesService, EmergencyRow } from '../emergencies/emergencies.service';
import { GapService, toGridRow } from '../gap/gap.service';
import { throwIfErrors } from '../ledger/ledger.repo';

type Create = z.infer<typeof EmergencyInput>;
type Patch = z.infer<typeof PatchEmergencyInput>;

/** Allowed status changes. Back to draft is not possible once an emergency is public. */
const STATUS_CHANGES: Record<string, string[]> = {
  draft: ['active'],
  active: ['recovery', 'closed'],
  recovery: ['active', 'closed'],
  closed: ['active', 'recovery'],
};

export const USGS_MIN_MAGNITUDE = 4.5;
export const USGS_RECENT_DAYS = 90;
export const GDACS_RECENT_DAYS = 180;

@Injectable()
export class EmergencyAdminService {
  constructor(
    private readonly db: DbService,
    private readonly emergencies: EmergenciesService,
    private readonly gap: GapService,
  ) {}

  private async freeSlug(db: Queryable, base: string): Promise<string> {
    const root = base || 'emergency';
    const taken = new Set((await queryRows<{ slug: string }>(db, `SELECT slug FROM emergencies WHERE slug = $1 OR slug LIKE $2`, [root, `${root}-%`])).map((r) => r.slug));
    if (!taken.has(root)) return root;
    for (let i = 2; i < 10_000; i += 1) if (!taken.has(`${root}-${i}`)) return `${root}-${i}`;
    throw conflict('Choose another title.');
  }

  /** Checks shared by create and patch; returns field errors. */
  private async check(db: Queryable, v: { startedOn?: string; districtPcodes?: string[]; leadOrgId?: string | null; trackedItems?: string[] | null }): Promise<FieldError[]> {
    const errors: FieldError[] = [];
    if (v.startedOn !== undefined) {
      if (!isRealDate(v.startedOn)) errors.push({ field: 'startedOn', message: 'Use a real date (YYYY-MM-DD).' });
      else if (v.startedOn > appToday()) errors.push({ field: 'startedOn', message: 'The start date cannot be in the future.' });
    }
    if (v.districtPcodes) {
      const known = new Set((await queryRows<{ pcode: string }>(db, `SELECT pcode FROM districts WHERE pcode = ANY($1::text[])`, [v.districtPcodes])).map((r) => r.pcode));
      v.districtPcodes.forEach((p, i) => {
        if (!known.has(p)) errors.push({ field: `districtPcodes[${i}]`, message: 'Unknown district.' });
        else if (v.districtPcodes!.indexOf(p) !== i) errors.push({ field: `districtPcodes[${i}]`, message: 'Listed twice.' });
      });
    }
    if (v.leadOrgId) {
      const o = await queryOne<{ merged_into_id: string | null }>(db, `SELECT merged_into_id FROM organisations WHERE id = $1`, [v.leadOrgId]);
      if (!o || o.merged_into_id) errors.push({ field: 'leadOrgId', message: 'Unknown organisation.' });
    }
    if (v.trackedItems) {
      const grid = new Set(
        (await queryRows<{ code: string }>(db, `SELECT code FROM items WHERE code = ANY($1::text[]) AND status = 'approved' AND in_grid AND need_rule <> 'service'`, [v.trackedItems])).map(
          (r) => r.code,
        ),
      );
      v.trackedItems.forEach((c, i) => {
        if (!grid.has(c)) errors.push({ field: `trackedItems[${i}]`, message: 'Only approved grid items can be tracked.' });
        else if (v.trackedItems!.indexOf(c) !== i) errors.push({ field: `trackedItems[${i}]`, message: 'Listed twice.' });
      });
    }
    return errors;
  }

  async create(auth: AuthContext, input: Create, meta: RequestMeta): Promise<TEmergencySummary> {
    throwIfErrors(await this.check(this.db.pool, input));
    const id = await this.db.tx(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('emergency-slug'))`);
      const slug = await this.freeSlug(tx, slugify(input.title));
      if (input.usgsId && (await queryOne(tx, `SELECT 1 FROM emergencies WHERE usgs_id = $1`, [input.usgsId]))) {
        throw conflict('An emergency for this USGS event already exists.', [{ field: 'usgsId', message: 'Already declared.' }]);
      }
      if (input.glide && (await queryOne(tx, `SELECT 1 FROM emergencies WHERE glide = $1`, [input.glide]))) {
        throw conflict('An emergency with this GLIDE number already exists.', [{ field: 'glide', message: 'Already declared.' }]);
      }
      const e = await queryOne<{ id: string }>(
        tx,
        `INSERT INTO emergencies (slug, title, hazard, status, glide, usgs_id, started_on, description, epicentre_lon, epicentre_lat, declared_figures,
                                  declared_by_org_id, created_by, magnitude, lead_org_id, damage_source, tracked_items)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, $17) RETURNING id`,
        [
          slug, input.title, input.hazard, input.status ?? 'active', input.glide ?? null, input.usgsId ?? null, input.startedOn, input.description,
          input.epicentre?.lon ?? null, input.epicentre?.lat ?? null, input.figures ? JSON.stringify(input.figures) : null,
          auth.orgId, auth.userId, input.magnitude ?? null, input.leadOrgId ?? null, input.damageSource ?? null, input.trackedItems ?? null,
        ],
      );
      for (const p of input.districtPcodes) {
        await tx.query(`INSERT INTO emergency_districts (emergency_id, district_pcode, updated_by) VALUES ($1, $2, $3)`, [e!.id, p, auth.userId]);
      }
      await audit(tx, auth, meta, 'emergency.create', 'emergency', e!.id, null, { slug, ...input });
      return e!.id;
    });
    return this.emergencies.summaryOf((await this.emergencies.findById(id))!);
  }

  async patch(auth: AuthContext, slug: string, input: Patch, meta: RequestMeta): Promise<TEmergencySummary> {
    throwIfErrors(await this.check(this.db.pool, input));
    const id = await this.db.tx(async (tx) => {
      // Lock, then read (DB-6): a concurrent close cannot be overwritten by a change based on an older read.
      await tx.query(`SELECT id FROM emergencies WHERE slug = $1 FOR UPDATE`, [slug]);
      const e = await this.emergencies.find(slug, auth, tx);
      if (input.status && input.status !== e.status && !STATUS_CHANGES[e.status]?.includes(input.status)) {
        throw conflict(`An emergency cannot go from ${e.status} to ${input.status}.`, [{ field: 'status', message: `Not allowed from ${e.status}.` }]);
      }
      if (input.usgsId && (await queryOne(tx, `SELECT 1 FROM emergencies WHERE usgs_id = $1 AND id <> $2`, [input.usgsId, e.id]))) {
        throw conflict('Another emergency already has this USGS event.', [{ field: 'usgsId', message: 'Already declared.' }]);
      }
      if (input.glide && (await queryOne(tx, `SELECT 1 FROM emergencies WHERE glide = $1 AND id <> $2`, [input.glide, e.id]))) {
        throw conflict('Another emergency already has this GLIDE number.', [{ field: 'glide', message: 'Already declared.' }]);
      }
      if (input.startedOn && input.startedOn > e.started_on) {
        const early = await queryOne<{ d: string }>(
          tx,
          `SELECT min(delivered_on)::text AS d FROM distributions WHERE emergency_id = $1 AND status <> 'rejected'`,
          [e.id],
        );
        if (early?.d && early.d < input.startedOn) {
          throw conflict(`Deliveries are recorded from ${early.d}; the start date cannot be later than that.`, [{ field: 'startedOn', message: `Earliest delivery ${early.d}.` }]);
        }
      }
      if (input.districtPcodes) await this.replaceDistricts(tx, auth, meta, e, input.districtPcodes);
      const set = (v: unknown, current: unknown) => (v === undefined ? current : v);
      await tx.query(
        `UPDATE emergencies SET title = $2, hazard = $3, started_on = $4, glide = $5, usgs_id = $6, description = $7, epicentre_lon = $8, epicentre_lat = $9,
                declared_figures = COALESCE($10::jsonb, declared_figures), status = $11,
                closed_at = CASE WHEN $11 = 'closed' THEN COALESCE(closed_at, now()) ELSE NULL END,
                magnitude = $12, lead_org_id = $13, damage_source = $14, tracked_items = $15
          WHERE id = $1`,
        [
          e.id,
          input.title ?? e.title,
          input.hazard ?? e.hazard,
          input.startedOn ?? e.started_on,
          set(input.glide, e.glide),
          set(input.usgsId, e.usgs_id),
          input.description ?? e.description,
          input.epicentre !== undefined ? (input.epicentre?.lon ?? null) : e.epicentre_lon,
          input.epicentre !== undefined ? (input.epicentre?.lat ?? null) : e.epicentre_lat,
          input.figures ? JSON.stringify(input.figures) : null,
          input.status ?? e.status,
          set(input.magnitude, e.magnitude),
          set(input.leadOrgId, e.lead_org_id),
          set(input.damageSource, e.damage_source),
          set(input.trackedItems, e.tracked_items),
        ],
      );
      await audit(tx, auth, meta, 'emergency.update', 'emergency', e.id, { status: e.status, title: e.title, startedOn: e.started_on }, input);
      return e.id;
    });
    return this.emergencies.summaryOf((await this.emergencies.findById(id))!);
  }

  /** Adds new districts; a district can be removed only while nothing is recorded in it. */
  private async replaceDistricts(tx: Queryable, auth: AuthContext, meta: RequestMeta, e: EmergencyRow, pcodes: string[]): Promise<void> {
    const current = (await queryRows<{ district_pcode: string }>(tx, `SELECT district_pcode FROM emergency_districts WHERE emergency_id = $1`, [e.id])).map((r) => r.district_pcode);
    const removed = current.filter((p) => !pcodes.includes(p));
    if (removed.length) {
      const used = await queryRows<{ district_pcode: string }>(
        tx,
        `SELECT DISTINCT district_pcode FROM (
            SELECT district_pcode FROM distributions WHERE emergency_id = $1 AND district_pcode = ANY($2::text[])
            UNION SELECT district_pcode FROM pledges WHERE emergency_id = $1 AND district_pcode = ANY($2::text[])
            UNION SELECT district_pcode FROM assessments WHERE emergency_id = $1 AND district_pcode = ANY($2::text[])
            UNION SELECT district_pcode FROM assessment_requests WHERE emergency_id = $1 AND district_pcode = ANY($2::text[])) x`,
        [e.id, removed],
      );
      if (used.length) {
        throw conflict(`Records exist in ${used.map((u) => u.district_pcode).join(', ')}; these districts cannot be removed.`, [
          { field: 'districtPcodes', message: `Still used: ${used.map((u) => u.district_pcode).join(', ')}.` },
        ]);
      }
      const figures = await queryRows<Record<string, unknown>>(
        tx,
        `DELETE FROM place_figures pf USING places p WHERE pf.place_id = p.id AND pf.emergency_id = $1 AND p.district_pcode = ANY($2::text[])
         RETURNING pf.place_id, pf.families, pf.people, pf.killed, pf.injured, pf.homes_destroyed, pf.homes_damaged`,
        [e.id, removed],
      );
      const districts = await queryRows<Record<string, unknown>>(
        tx,
        `DELETE FROM emergency_districts WHERE emergency_id = $1 AND district_pcode = ANY($2::text[])
         RETURNING district_pcode, killed, injured, families, people, homes_destroyed, homes_damaged, source`,
        [e.id, removed],
      );
      // What was removed stays in the audit log (DB-3).
      await audit(tx, auth, meta, 'emergency.districts_removed', 'emergency', e.id, { districts, placeFigures: figures }, { removed });
    }
    for (const p of pcodes.filter((x) => !current.includes(x))) {
      await tx.query(`INSERT INTO emergency_districts (emergency_id, district_pcode, updated_by) VALUES ($1, $2, $3)`, [e.id, p, auth.userId]);
    }
  }

  async putFigures(auth: AuthContext, slug: string, pcode: string, input: z.infer<typeof FiguresInput>, meta: RequestMeta): Promise<TGridRow> {
    const e = await this.db.tx(async (tx) => {
      const e = await this.emergencies.find(slug, auth, tx);
      if (e.status === 'closed') throw conflict('This emergency is closed. Reopen it before changing figures.');
      const before = await queryOne<Record<string, unknown>>(
        tx,
        `SELECT killed, injured, families, people, homes_destroyed, homes_damaged, source FROM emergency_districts WHERE emergency_id = $1 AND district_pcode = $2 FOR UPDATE`,
        [e.id, pcode],
      );
      if (!before) throw notFound('This district in the emergency');
      await tx.query(
        `UPDATE emergency_districts SET killed = $3, injured = $4, families = $5, people = $6, homes_destroyed = $7, homes_damaged = $8, source = $9, updated_by = $10
          WHERE emergency_id = $1 AND district_pcode = $2`,
        [e.id, pcode, input.killed, input.injured, input.families, input.people, input.homesDestroyed, input.homesDamaged, input.source, auth.userId],
      );
      await audit(tx, auth, meta, 'emergency.figures', 'emergency_district', `${e.id}:${pcode}`, before, input);
      return e;
    });
    const gap = await this.gap.forEmergency(e);
    return toGridRow(gap.districts.find((d) => d.pcode === pcode)!);
  }

  /** Recent USGS M4.5+ and GDACS alerts from the stored feeds that no emergency has declared yet. */
  async hazardSuggestions(): Promise<z.infer<typeof HazardSuggestion>[]> {
    const [quakes, alerts] = await Promise.all([
      queryRows<{ event_id: string; time_utc: Date; magnitude: number; place: string | null; lon: number; lat: number; url: string | null }>(
        this.db.pool,
        `SELECT q.event_id, q.time_utc, q.magnitude, q.place, q.lon, q.lat, q.url
           FROM earthquakes q
          WHERE q.magnitude >= $1 AND q.time_utc >= now() - make_interval(days => $2)
            AND NOT EXISTS (SELECT 1 FROM emergencies e WHERE e.usgs_id = q.event_id)
          ORDER BY q.time_utc DESC LIMIT 50`,
        [USGS_MIN_MAGNITUDE, USGS_RECENT_DAYS],
      ),
      queryRows<{ id: string; event_type: string; name: string; glide: string | null; from_date: Date; lon: number; lat: number; url: string | null; alert_level: string | null }>(
        this.db.pool,
        `SELECT g.id, g.event_type, g.name, g.glide, g.from_date, g.lon, g.lat, g.url, g.alert_level
           FROM gdacs_events g
          WHERE g.from_date >= now() - make_interval(days => $1)
            AND NOT EXISTS (SELECT 1 FROM emergencies e WHERE g.glide IS NOT NULL AND e.glide = g.glide)
          ORDER BY g.from_date DESC LIMIT 50`,
        [GDACS_RECENT_DAYS],
      ),
    ]);
    return [
      ...quakes.map((q) => ({
        source: 'usgs' as const,
        id: q.event_id,
        title: `M${Number(q.magnitude).toFixed(1)} earthquake${q.place ? `, ${q.place}` : ''}`,
        at: iso(q.time_utc)!,
        magnitude: Number(q.magnitude),
        lon: q.lon,
        lat: q.lat,
        glide: null,
        url: q.url,
      })),
      ...alerts.map((g) => ({
        source: 'gdacs' as const,
        id: g.id,
        title: `${g.name}${g.alert_level ? ` (${g.alert_level} alert)` : ''}`,
        at: iso(g.from_date)!,
        magnitude: null,
        lon: g.lon,
        lat: g.lat,
        glide: g.glide,
        url: g.url,
      })),
    ].sort((a, b) => b.at.localeCompare(a.at));
  }
}
