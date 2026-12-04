import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext } from '../auth/decorators';
import { Mailer, oneLine } from '../auth/mailer';
import { audit } from '../common/audit';
import { RequestMeta } from '../common/http';
import { conflict, notFound } from '../common/problem';
import { isoOrThrow } from '../common/time';
import { env } from '../config/env';
import { ClaimField, OrgClaim } from '../contract/schemas';
import { notify } from '../notifications/notifications.service';

type Claim = z.infer<typeof OrgClaim>;
type Field = z.infer<typeof ClaimField>;
type Proposed = Claim['proposed'];

interface ClaimDbRow {
  id: string;
  kind: 'new' | 'existing';
  status: 'pending';
  created_at: Date;
  proposed: Proposed;
  user_id: string;
  u_name: string;
  u_email: string;
  u_job_title: string | null;
  u_phone: string | null;
  org_id: string;
  o_slug: string;
  o_name: string;
  o_acronym: string | null;
  o_type: string;
  o_status: string;
  o_registration_no: string | null;
  o_website: string | null;
  o_contact_name: string | null;
  o_provinces: string[];
  o_networks: string[];
  o_clusters: string[];
  o_public_email: string | null;
}

/** Proposed field → organisations column. Only these can be copied into a record (decision 1). */
const COLUMNS: Record<Field, string> = {
  name: 'name',
  acronym: 'acronym',
  type: 'type',
  registrationNo: 'registration_no',
  website: 'website',
  contactName: 'contact_name',
  provinces: 'provinces',
  networks: 'networks',
  clusters: 'clusters',
  publicEmail: 'public_email',
};

const CLAIM_SQL = `
  SELECT c.id, c.kind, c.status, c.created_at, c.proposed, c.user_id,
         u.name AS u_name, u.email::text AS u_email, u.job_title AS u_job_title, u.phone AS u_phone,
         o.id AS org_id, o.slug AS o_slug, o.name AS o_name, o.acronym AS o_acronym, o.type AS o_type, o.status AS o_status,
         o.registration_no AS o_registration_no, o.website AS o_website, o.contact_name AS o_contact_name, o.provinces AS o_provinces,
         o.networks AS o_networks, o.clusters AS o_clusters, o.public_email::text AS o_public_email
    FROM org_claims c JOIN users u ON u.id = c.user_id JOIN organisations o ON o.id = c.org_id`;

const toClaim = (r: ClaimDbRow): Claim => ({
  id: r.id,
  kind: r.kind,
  status: 'pending',
  createdAt: isoOrThrow(r.created_at),
  applicant: { id: r.user_id, name: r.u_name, email: r.u_email, jobTitle: r.u_job_title, phone: r.u_phone },
  proposed: {
    name: r.proposed.name,
    acronym: r.proposed.acronym ?? null,
    type: r.proposed.type,
    registrationNo: r.proposed.registrationNo ?? null,
    website: r.proposed.website ?? null,
    contactName: r.proposed.contactName,
    provinces: r.proposed.provinces ?? [],
    networks: r.proposed.networks ?? [],
    clusters: r.proposed.clusters ?? [],
    publicEmail: r.proposed.publicEmail ?? null,
  },
  registry: {
    id: r.org_id,
    slug: r.o_slug,
    name: r.o_name,
    acronym: r.o_acronym,
    type: r.o_type,
    status: r.o_status,
    registrationNo: r.o_registration_no,
    website: r.o_website,
    contactName: r.o_contact_name,
    provinces: r.o_provinces,
    networks: r.o_networks,
    clusters: r.o_clusters,
    publicEmail: r.o_public_email,
  },
});

/**
 * Applications to join (decision 1). An applicant's account has no organisation
 * rights until a coordinator approves the claim; approval links the account as
 * org_admin and copies only the accepted fields into a listed organisation.
 * Rejection deletes the applicant's account (and an organisation created only
 * for the application); the audit log keeps who it was.
 */
@Injectable()
export class ClaimsService {
  constructor(
    private readonly db: DbService,
    private readonly mailer: Mailer,
  ) {}

  async list(): Promise<{ items: Claim[] }> {
    const rows = await queryRows<ClaimDbRow>(this.db.pool, `${CLAIM_SQL} WHERE c.status = 'pending' ORDER BY c.created_at, c.id LIMIT 200`);
    return { items: rows.map(toClaim) };
  }

  async get(id: string): Promise<Claim> {
    const r = await queryOne<ClaimDbRow>(this.db.pool, `${CLAIM_SQL} WHERE c.id = $1 AND c.status = 'pending'`, [id]);
    if (!r) throw notFound('This application');
    return toClaim(r);
  }

  /** The pending claim on an organisation, if any (registry approve/reject delegate here). */
  async pendingFor(db: Queryable, orgId: string): Promise<{ id: string; kind: 'new' | 'existing' } | null> {
    return queryOne<{ id: string; kind: 'new' | 'existing' }>(db, `SELECT id, kind FROM org_claims WHERE org_id = $1 AND status = 'pending'`, [orgId]);
  }

  async approve(auth: AuthContext, id: string, input: { acceptedFields?: Field[] | null; note?: string | null }, meta: RequestMeta): Promise<{ orgId: string }> {
    const done = await this.db.tx(async (tx) => {
      const c = await queryOne<ClaimDbRow>(tx, `${CLAIM_SQL} WHERE c.id = $1 AND c.status = 'pending' FOR UPDATE OF c, o, u`, [id]);
      if (!c) throw notFound('This application');
      const admins = await queryOne<{ n: number }>(tx, `SELECT count(*)::int AS n FROM users WHERE org_id = $1 AND role = 'org_admin' AND status = 'active'`, [c.org_id]);
      if ((admins?.n ?? 0) > 0) throw conflict('This organisation already has an administrator. Reject the application; the administrator can invite the person.');
      const expected = c.kind === 'new' ? 'pending' : 'listed';
      if (c.o_status !== expected) throw conflict(`This organisation is ${c.o_status}; the application can no longer be approved.`);
      const accepted = c.kind === 'existing' ? [...new Set(input.acceptedFields ?? [])] : [];
      const sets: string[] = [];
      const values: unknown[] = [c.org_id];
      for (const f of accepted) {
        values.push(c.proposed[f] ?? null);
        sets.push(`${COLUMNS[f]} = $${values.length}`);
      }
      values.push(input.note ?? null);
      sets.push(`status = 'verified'`, `joined_at = COALESCE(joined_at, now())`, `status_note = $${values.length}`);
      await tx.query(`UPDATE organisations SET ${sets.join(', ')} WHERE id = $1`, values);
      await tx.query(`UPDATE users SET role = 'org_admin', org_id = $2 WHERE id = $1 AND role = 'applicant'`, [c.user_id, c.org_id]);
      await tx.query(`UPDATE org_claims SET status = 'approved', accepted_fields = $2, decided_by = $3, decided_at = now(), note = $4 WHERE id = $1`, [
        c.id,
        accepted,
        auth.userId,
        input.note ?? null,
      ]);
      await notify(tx, [c.user_id], {
        kind: 'org_status',
        title: 'Your organisation was verified',
        body: input.note ?? 'You can now record pledges and deliveries.',
        link: '/workspace',
      });
      await audit(tx, auth, meta, 'organisation.claim_approved', 'org_claim', c.id, { status: c.o_status, applicant: { id: c.user_id, email: c.u_email } }, {
        status: 'verified',
        orgId: c.org_id,
        acceptedFields: accepted,
        note: input.note ?? null,
      });
      return { email: c.u_email, orgName: accepted.includes('name') ? c.proposed.name : c.o_name, orgId: c.org_id };
    });
    await this.mailer.send({
      to: done.email,
      subject: `${oneLine(done.orgName)} is verified on ReliefLedger`,
      text: `A coordinator approved your application. You are the administrator of ${oneLine(done.orgName)} on ReliefLedger.\nSign in: ${env().WEB_BASE_URL}/sign-in`,
    });
    return { orgId: done.orgId };
  }

  async reject(auth: AuthContext, id: string, reason: string, meta: RequestMeta): Promise<{ orgId: string; orgDeleted: boolean }> {
    const done = await this.db.tx(async (tx) => {
      const c = await queryOne<ClaimDbRow>(tx, `${CLAIM_SQL} WHERE c.id = $1 AND c.status = 'pending' FOR UPDATE OF c, o, u`, [id]);
      if (!c) throw notFound('This application');
      await tx.query(`DELETE FROM org_claims WHERE id = $1`, [c.id]);
      // A deletion request the applicant made is completed by removing the account, so it goes with it (W-36).
      const requests = await queryRows<{ id: string }>(
        tx,
        `DELETE FROM deletion_requests r USING users u WHERE r.user_id = $1 AND u.id = r.user_id AND u.role = 'applicant' RETURNING r.id`,
        [c.user_id],
      );
      // The account ends with its sessions, codes and notifications (cascade); it never had organisation rights.
      await tx.query(`DELETE FROM users WHERE id = $1 AND role = 'applicant'`, [c.user_id]);
      let orgDeleted = false;
      if (c.kind === 'new' && c.o_status === 'pending') {
        // The organisation existed only for this application. If something else refers to it, it stays pending (never public).
        await tx.query('SAVEPOINT drop_org');
        try {
          const r = await tx.query(`DELETE FROM organisations WHERE id = $1 AND status = 'pending'`, [c.org_id]);
          orgDeleted = (r.rowCount ?? 0) > 0;
          await tx.query('RELEASE SAVEPOINT drop_org');
        } catch (err) {
          await tx.query('ROLLBACK TO SAVEPOINT drop_org');
          // Only "still referenced" (foreign key) keeps it; any other failure is a real error.
          if ((err as { code?: string }).code !== '23503') throw err;
        }
      }
      await audit(
        tx,
        auth,
        meta,
        'organisation.claim_rejected',
        'org_claim',
        c.id,
        { kind: c.kind, orgId: c.org_id, orgName: c.o_name, applicant: { id: c.user_id, email: c.u_email, name: c.u_name }, proposed: c.proposed },
        { reason, orgDeleted, deletionRequestsCompleted: requests.map((r) => r.id) },
      );
      return { email: c.u_email, orgName: c.kind === 'new' ? c.proposed.name : c.o_name, orgId: c.org_id, orgDeleted };
    });
    await this.mailer.send({
      to: done.email,
      subject: 'Your ReliefLedger application was not accepted',
      text: `A coordinator did not accept your application for ${oneLine(done.orgName)}.\nReason: ${reason}\nYour account was removed. You can apply again, or ask the organisation's administrator to invite you.`,
    });
    return { orgId: done.orgId, orgDeleted: done.orgDeleted };
  }
}
