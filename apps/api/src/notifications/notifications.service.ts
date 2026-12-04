import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import type { Queryable } from '../db/pool';
import { queryOne, queryRows } from '../db/pool';
import { isoOrThrow } from '../common/time';
import { NotificationSettings, NotificationsResponse } from '../contract/schemas';

export type SettingKey = keyof z.infer<typeof NotificationSettings>;
export type Settings = z.infer<typeof NotificationSettings>;

export const DEFAULT_SETTINGS: Settings = {
  correction_requested: 'immediate',
  pledge_due: 'immediate',
  level_changed: 'immediate',
  gap_changed: 'daily',
  member_changed: 'immediate',
};

export interface NewNotification {
  kind: string;
  title: string;
  body: string;
  link: string | null;
  /** The user's setting for this kind; users who turned it off get nothing. */
  setting?: SettingKey;
}

/**
 * In-app notifications, written in the same transaction as the change that
 * causes them (no network calls). Kinds set to "daily" are also e-mailed once a
 * day by the job runner (JobsService.digests), outside any transaction.
 */
export async function notify(db: Queryable, userIds: (string | null | undefined)[], n: NewNotification): Promise<void> {
  const ids = [...new Set(userIds.filter((x): x is string => typeof x === 'string'))];
  if (!ids.length) return;
  await db.query(
    `INSERT INTO notifications (user_id, kind, title, body, link, setting)
     SELECT u.id, $2, $3, $4, $5, $6
       FROM users u
       LEFT JOIN user_notification_settings s ON s.user_id = u.id
      WHERE u.id = ANY($1::uuid[]) AND u.status = 'active'
        AND ($6::text IS NULL OR COALESCE(s.settings ->> $6::text, 'immediate') <> 'off')`,
    [ids, n.kind, n.title.slice(0, 200), n.body.slice(0, 1000), n.link, n.setting ?? null],
  );
}

export async function orgAdminIds(db: Queryable, orgId: string): Promise<string[]> {
  const rows = await queryRows<{ id: string }>(db, `SELECT id FROM users WHERE org_id = $1 AND role = 'org_admin' AND status = 'active'`, [orgId]);
  return rows.map((r) => r.id);
}

export async function orgMemberIds(db: Queryable, orgId: string): Promise<string[]> {
  const rows = await queryRows<{ id: string }>(db, `SELECT id FROM users WHERE org_id = $1 AND status = 'active'`, [orgId]);
  return rows.map((r) => r.id);
}

export async function coordinatorIds(db: Queryable): Promise<string[]> {
  const rows = await queryRows<{ id: string }>(db, `SELECT id FROM users WHERE role IN ('coordinator', 'admin') AND status = 'active'`);
  return rows.map((r) => r.id);
}

@Injectable()
export class NotificationsService {
  constructor(private readonly db: DbService) {}

  async list(userId: string): Promise<z.infer<typeof NotificationsResponse>> {
    const rows = await queryRows<{ id: string; at: Date; kind: string; title: string; body: string; link: string | null; read_at: Date | null }>(
      this.db.pool,
      `SELECT id, at, kind, title, body, link, read_at FROM notifications WHERE user_id = $1 ORDER BY at DESC, id DESC LIMIT 100`,
      [userId],
    );
    return { items: rows.map((r) => ({ id: r.id, at: isoOrThrow(r.at), kind: r.kind, title: r.title, body: r.body, link: r.link, read: r.read_at !== null })) };
  }

  async markRead(userId: string, input: { ids: string[] } | { all: true }): Promise<void> {
    if ('all' in input) {
      await this.db.pool.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [userId]);
      return;
    }
    // Only the caller's own notifications are touched; other ids are ignored.
    await this.db.pool.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id = ANY($2::uuid[]) AND read_at IS NULL`, [userId, input.ids]);
  }

  async settings(userId: string): Promise<Settings> {
    const r = await queryOne<{ settings: Partial<Settings> }>(this.db.pool, `SELECT settings FROM user_notification_settings WHERE user_id = $1`, [userId]);
    return { ...DEFAULT_SETTINGS, ...(r?.settings ?? {}) };
  }

  async saveSettings(userId: string, s: Settings): Promise<Settings> {
    await this.db.pool.query(
      `INSERT INTO user_notification_settings (user_id, settings) VALUES ($1, $2::jsonb)
       ON CONFLICT (user_id) DO UPDATE SET settings = EXCLUDED.settings`,
      [userId, JSON.stringify(s)],
    );
    return s;
  }
}
