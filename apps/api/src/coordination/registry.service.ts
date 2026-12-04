import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext } from '../auth/decorators';
import { Mailer } from '../auth/mailer';
import { ApiError, conflict, notFound } from '../common/problem';
import { RequestMeta } from '../common/http';
import { audit } from '../common/audit';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { iso, isoOrThrow } from '../common/time';
import { devCodesExposed, env } from '../config/env';
import { OrgDuplicatePair, OrgInvitationInput, RegistryQuery, RegistryRow, TOrgRef } from '../contract/schemas';
import { notify, orgAdminIds } from '../notifications/notifications.service';
import { orgRef, OrgCols } from '../ledger/views';
import { ClaimsService } from './claims.service';

type Row = z.infer<typeof RegistryRow>;
type DuplicatePair = z.infer<typeof OrgDuplicatePair>;

/** Trigram similarity from which two names are listed as possible duplicates. */
const DUPLICATE_SIMILARITY = 0.7;
const MAX_DUPLICATE_PAIRS = 50;

interface DuplicateDbRow {
  a_id: string; a_slug: string; a_name: string; a_acronym: string | null; a_type: OrgCols['o_type']; a_status: OrgCols['o_status']; a_records: number;
  b_id: string; b_slug: string; b_name: string; b_acronym: string | null; b_type: OrgCols['o_type']; b_status: OrgCols['o_status']; b_records: number;
  score: number;
  same_acronym: boolean;
}

interface RegistryDbRow extends OrgCols {
  sort_name: string;
  members: number;
  joined_at: Date | null;
  last_activity_at: Date | null;
  provinces: string[];
  sectors: string[];
  registration_no: string | null;
  website: string | null;
  contact_name: string | null;
  created_at: Date;
  counted: number;
  counted_l2: number;
  aliases: string[];
  contact_email: string | null;
  networks: string[];
  clusters: string[];
  status_note: string | null;
}

/**
 * Status changes a coordinator can make: action → (allowed from, to). Approving or
 * rejecting an organisation with a pending application goes through the claim
 * (ClaimsService): reject never puts an application's organisation back to listed (SEC-1).
 */
const ACTIONS = {
  approve: { from: ['pending', 'listed'], to: 'verified' },
  suspend: { from: ['verified'], to: 'suspended' },
  reinstate: { from: ['suspended'], to: 'verified' },
  reject: { from: ['pending'], to: 'pending' },
} as const;
export type RegistryAction = keyof typeof ACTIONS;

const TITLES: Record<RegistryAction, string> = {
  approve: 'Your organisation was verified',
  suspend: 'Your organisation was suspended',
  reinstate: 'Your organisation was reinstated',
  reject: 'Your application was not accepted',
};

@Injectable()
export class RegistryService {
  constructor(
    private readonly db: DbService,
    private readonly mailer: Mailer,
    private readonly claims: ClaimsService,
  ) {}

  async list(q: z.infer<typeof RegistryQuery>): Promise<{ items: Row[]; nextCursor: string | null }> {
    const c = decodeCursor(q.cursor, 2);
    const like = q.q ? `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
    const rows = await queryRows<RegistryDbRow>(
      this.db.pool,
      `SELECT o.id AS o_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status,
              lower(o.name) AS sort_name,
              (SELECT count(*)::int FROM users u WHERE u.org_id = o.id AND u.status = 'active') AS members,
              o.joined_at,
              GREATEST((SELECT max(recorded_at) FROM distributions WHERE org_id = o.id),
                       (SELECT max(created_at) FROM pledges WHERE org_id = o.id),
                       (SELECT max(last_login_at) FROM users WHERE org_id = o.id)) AS last_activity_at,
              o.provinces, o.sectors, o.registration_no, o.website, o.contact_name, o.created_at,
              (SELECT count(*)::int FROM distributions WHERE org_id = o.id AND status IN ('submitted', 'verified', 'flagged')) AS counted,
              (SELECT count(*)::int FROM distributions WHERE org_id = o.id AND status IN ('submitted', 'verified', 'flagged') AND level >= 2) AS counted_l2,
              o.aliases, o.contact_email::text AS contact_email, o.networks, o.clusters, o.status_note
         FROM organisations o
        WHERE o.merged_into_id IS NULL
          AND ($1::text IS NULL OR o.status = $1)
          AND ($2::text IS NULL OR o.name ILIKE $2 OR o.acronym ILIKE $2 OR EXISTS (SELECT 1 FROM unnest(o.aliases) a WHERE a ILIKE $2))
          AND ($3::text IS NULL OR (lower(o.name), o.id) > ($3::text, $4::uuid))
        ORDER BY lower(o.name), o.id
        LIMIT $5`,
      [q.status ?? null, like, c ? String(c[0]) : null, c ? String(c[1]) : null, q.limit + 1],
    );
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        ...orgRef(r),
        members: r.members,
        joinedAt: iso(r.joined_at),
        lastActivityAt: iso(r.last_activity_at),
        provinces: r.provinces,
        sectors: r.sectors,
        registrationNo: r.registration_no,
        website: r.website,
        contactName: r.contact_name,
        appliedAt: isoOrThrow(r.created_at),
        reportingQualityPct: r.counted > 0 ? Math.floor((100 * r.counted_l2) / r.counted) : null,
        aliases: r.aliases,
        contactEmail: r.contact_email,
        networks: r.networks,
        clusters: r.clusters,
        statusNote: r.status_note,
      })),
      nextCursor: hasMore && last ? encodeCursor([last.sort_name, last.o_id]) : null,
    };
  }

  private async lockOrg(tx: Queryable, id: string): Promise<OrgCols & { merged_into_id: string | null; name: string; acronym: string | null; aliases: string[] }> {
    const o = await queryOne<OrgCols & { merged_into_id: string | null; name: string; acronym: string | null; aliases: string[] }>(
      tx,
      `SELECT id AS o_id, slug AS o_slug, name AS o_name, acronym AS o_acronym, type AS o_type, status AS o_status, merged_into_id, name, acronym, aliases
         FROM organisations WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!o || o.merged_into_id) throw notFound('This organisation');
    return o;
  }

  async changeStatus(auth: AuthContext, id: string, action: RegistryAction, note: string | null | undefined, meta: RequestMeta): Promise<TOrgRef> {
    const rule = ACTIONS[action];
    if (action === 'approve' || action === 'reject') {
      const claim = await this.claims.pendingFor(this.db.pool, id);
      if (claim && action === 'approve' && claim.kind === 'existing') {
        // A listed organisation with an application: the coordinator chooses which proposed fields to accept.
        throw conflict('Someone asked to administer this organisation. Decide the application under Applications (choose which details to accept).');
      }
      if (claim && action === 'approve') {
        await this.claims.approve(auth, claim.id, { acceptedFields: [], note }, meta);
        return this.ref(id);
      }
      if (action === 'reject') {
        if (!claim) throw conflict('There is no application to reject for this organisation.');
        const before = await this.ref(id);
        const r = await this.claims.reject(auth, claim.id, note?.trim() || 'Not accepted by coordination.', meta);
        return r.orgDeleted ? before : this.ref(id);
      }
    }
    await this.db.tx(async (tx) => {
      const o = await this.lockOrg(tx, id);
      if (o.o_type === 'coordination' && action === 'suspend') throw conflict('Coordination bodies cannot be suspended here.');
      if (!(rule.from as readonly string[]).includes(o.o_status)) {
        throw conflict(`This organisation is ${o.o_status}; it cannot be ${action === 'approve' ? 'approved' : `${action}ed`}.`);
      }
      await tx.query(
        `UPDATE organisations SET status = $2, status_note = $3, joined_at = CASE WHEN $2 = 'verified' THEN COALESCE(joined_at, now()) ELSE joined_at END WHERE id = $1`,
        [id, rule.to, note ?? null],
      );
      if (action === 'suspend') {
        // Signed-in members lose write access at once (the guard reads the organisation status on every request).
        await notify(tx, await orgAdminIds(tx, id), { kind: 'org_status', title: TITLES[action], body: note ?? 'Contact coordination for details.', link: '/workspace' });
      } else {
        await notify(tx, await orgAdminIds(tx, id), { kind: 'org_status', title: TITLES[action], body: note ?? '', link: '/workspace' });
      }
      await audit(tx, auth, meta, `organisation.${action}`, 'organisation', id, { status: o.o_status }, { status: rule.to, note: note ?? null });
    });
    return this.ref(id);
  }

  /** Admin only: folds a duplicate spelling (no members, no records) into another organisation and keeps its names as aliases. */
  /**
   * Possible duplicate spellings (W-24): pairs of organisations whose names are
   * at least 70 % alike (trigram similarity after folding case, "&" and
   * punctuation) or that share an acronym of 3+ letters. Coordination bodies and
   * merged organisations are left out. Merging stays an administrator decision.
   */
  async duplicates(): Promise<{ items: DuplicatePair[] }> {
    const rows = await this.db.tx((tx) => this.duplicateRows(tx));
    const side = (r: DuplicateDbRow, s: 'a' | 'b') => ({
      ...orgRef({ o_id: r[`${s}_id`], o_slug: r[`${s}_slug`], o_name: r[`${s}_name`], o_acronym: r[`${s}_acronym`], o_type: r[`${s}_type`], o_status: r[`${s}_status`] }),
      records: r[`${s}_records`],
    });
    return {
      items: rows.map((r) => ({ a: side(r, 'a'), b: side(r, 'b'), similarityPct: Math.floor(r.score * 100), sameAcronym: r.same_acronym })),
    };
  }

  private async duplicateRows(tx: Queryable): Promise<DuplicateDbRow[]> {
    // The % operator below uses this threshold (transaction-local).
    await tx.query(`SELECT set_config('pg_trgm.similarity_threshold', $1, true)`, [String(DUPLICATE_SIMILARITY)]);
    return queryRows<DuplicateDbRow>(
      tx,
      // The stored normalised name has a trigram index: the % operator finds candidate
      // pairs through it instead of comparing every pair (DB-18).
      `WITH cand AS (
         SELECT a.id AS a, b.id AS b
           FROM organisations a JOIN organisations b ON a.id < b.id AND a.norm_name % b.norm_name
          WHERE a.merged_into_id IS NULL AND b.merged_into_id IS NULL AND a.type <> 'coordination' AND b.type <> 'coordination'
         UNION
         SELECT a.id, b.id
           FROM organisations a JOIN organisations b ON a.id < b.id AND lower(a.acronym) = lower(b.acronym)
          WHERE length(a.acronym) >= 3 AND a.merged_into_id IS NULL AND b.merged_into_id IS NULL AND a.type <> 'coordination' AND b.type <> 'coordination'
       ), o AS (
         SELECT org.id, org.slug, org.name, org.acronym, org.type, org.status, org.norm_name AS norm,
                ((SELECT count(*) FROM users u WHERE u.org_id = org.id) + (SELECT count(*) FROM distributions d WHERE d.org_id = org.id)
                 + (SELECT count(*) FROM pledges p WHERE p.org_id = org.id) + (SELECT count(*) FROM assessments a WHERE a.org_id = org.id))::int AS records
           FROM organisations org
          WHERE org.id IN (SELECT a FROM cand UNION SELECT b FROM cand)
       )
       SELECT a.id AS a_id, a.slug AS a_slug, a.name AS a_name, a.acronym AS a_acronym, a.type AS a_type, a.status AS a_status, a.records AS a_records,
              b.id AS b_id, b.slug AS b_slug, b.name AS b_name, b.acronym AS b_acronym, b.type AS b_type, b.status AS b_status, b.records AS b_records,
              similarity(a.norm, b.norm)::float8 AS score,
              COALESCE(length(a.acronym) >= 3 AND lower(a.acronym) = lower(b.acronym), false) AS same_acronym
         FROM cand c JOIN o a ON a.id = c.a JOIN o b ON b.id = c.b
        WHERE similarity(a.norm, b.norm) >= $1
           OR (a.acronym IS NOT NULL AND length(a.acronym) >= 3 AND lower(a.acronym) = lower(b.acronym))
        ORDER BY score DESC, a.name, b.name
        LIMIT $2`,
      [DUPLICATE_SIMILARITY, MAX_DUPLICATE_PAIRS],
    );
  }

  async merge(auth: AuthContext, id: string, intoId: string, meta: RequestMeta): Promise<TOrgRef> {
    if (auth.role !== 'admin') throw new ApiError('forbidden', { detail: 'Only an administrator can merge organisations.' });
    if (id === intoId) throw new ApiError('validation', { errors: [{ field: 'intoId', message: 'Choose another organisation.' }] });
    await this.db.tx(async (tx) => {
      // Lock both rows in a fixed order so two merges cannot deadlock.
      const [a, b] = [id, intoId].sort();
      const first = await this.lockOrg(tx, a!);
      const second = await this.lockOrg(tx, b!);
      const source = first.o_id === id ? first : second;
      const target = first.o_id === id ? second : first;
      const used = await queryOne<{ n: number }>(
        tx,
        `SELECT ((SELECT count(*) FROM users WHERE org_id = $1) + (SELECT count(*) FROM distributions WHERE org_id = $1)
                + (SELECT count(*) FROM pledges WHERE org_id = $1) + (SELECT count(*) FROM assessments WHERE org_id = $1)
                + (SELECT count(*) FROM uploads WHERE org_id = $1))::int AS n`,
        [id],
      );
      if ((used?.n ?? 0) > 0) throw conflict('This organisation has members or records; only empty duplicates can be merged.');
      const aliases = [...new Set([...target.aliases, source.name, ...(source.acronym ? [source.acronym] : []), ...source.aliases])].filter(
        (x) => x !== target.name && x !== target.acronym,
      );
      await tx.query(`UPDATE organisations SET aliases = $2 WHERE id = $1`, [target.o_id, aliases]);
      await tx.query(`UPDATE organisations SET merged_into_id = $2 WHERE id = $1`, [id, target.o_id]);
      await tx.query(`UPDATE emergencies SET lead_org_id = $2 WHERE lead_org_id = $1`, [id, target.o_id]);
      await audit(tx, auth, meta, 'organisation.merge', 'organisation', id, { name: source.name }, { mergedInto: target.o_id, aliases });
    });
    return this.ref(intoId);
  }

  async invite(auth: AuthContext, input: z.infer<typeof OrgInvitationInput>, meta: RequestMeta): Promise<{ id: string; orgName: string; email: string; createdAt: string; devLink?: string }> {
    const row = await this.db.tx(async (tx) => {
      const existing = await queryOne<{ id: string }>(
        tx,
        `SELECT id FROM organisations WHERE merged_into_id IS NULL AND (lower(name) = lower($1) OR lower(acronym) = lower($1)) LIMIT 1`,
        [input.orgName],
      );
      const r = await queryOne<{ id: string; created_at: Date }>(
        tx,
        `INSERT INTO organisation_invitations (org_name, email, org_id, created_by) VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
        [input.orgName, input.email, existing?.id ?? null, auth.userId],
      );
      await audit(tx, auth, meta, 'organisation.invite', 'organisation_invitation', r!.id, null, { orgName: input.orgName, email: input.email });
      return r!;
    });
    const link = `${env().WEB_BASE_URL}/sign-in?join=1&org=${encodeURIComponent(input.orgName)}&email=${encodeURIComponent(input.email)}`;
    await this.mailer.send({
      to: input.email,
      subject: 'You are invited to record your aid on ReliefLedger',
      text: `${auth.name} (${auth.orgName ?? 'coordination'}) invites ${input.orgName} to join ReliefLedger, the public record of disaster aid in Afghanistan.\n\nJoin here: ${link}\n`,
    });
    return { id: row.id, orgName: input.orgName, email: input.email, createdAt: isoOrThrow(row.created_at), ...(devCodesExposed() ? { devLink: link } : {}) };
  }

  private async ref(id: string): Promise<TOrgRef> {
    const r = await queryOne<OrgCols>(
      this.db.pool,
      `SELECT id AS o_id, slug AS o_slug, name AS o_name, acronym AS o_acronym, type AS o_type, status AS o_status FROM organisations WHERE id = $1`,
      [id],
    );
    if (!r) throw notFound('This organisation');
    return orgRef(r);
  }
}
