import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { queryOne, queryRows } from '../db/pool';
import { AuthContext } from '../auth/decorators';
import { ApiError, conflict, notFound } from '../common/problem';
import { RequestMeta } from '../common/http';
import { SEED_NAMESPACE, sha256Hex, uuidv5 } from '../common/ids';
import { isRealDate } from '../common/time';
import { appToday } from '../common/clock';
import { toCsv } from '../common/csv';
import { EmergenciesService } from '../emergencies/emergencies.service';
import { DistributionsService } from './distributions.service';
import { effectivePledgeStatus, latestDeliveredOn } from './ledger.repo';
import { MAX_SHEET_ROWS, readSheet, SheetBusyError, SheetError, excelSerialToDate, writeXlsx } from './sheet';

/** Template columns (docs/API_CONTRACT.md "Bulk CSV columns"). */
export const BULK_COLUMNS = ['delivered_on', 'district_pcode', 'place_name', 'item_code', 'quantity', 'households_reached', 'pledge_id', 'note'] as const;
const REQUIRED = ['delivered_on', 'district_pcode', 'item_code', 'quantity', 'households_reached'] as const;
export const BULK_TTL_HOURS = 24;
const MAX_LINES = 10;
const PREVIEW = 20;
/** pg_trgm similarity above which an unknown village name is treated as a probable typo. */
const SUGGEST_SIMILARITY = 0.45;
/** Retry-After for a sheet that cannot be checked right now (one file per organisation at a time). */
const SHEET_BUSY_RETRY_SECONDS = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface BulkError {
  row: number;
  field: string;
  message: string;
  suggestion: string | null;
}

/** One future distribution: rows with the same date, district, village and families become its lines. */
export interface BulkGroup {
  rows: number[];
  deliveredOn: string;
  districtPcode: string;
  placeId: string | null;
  newPlaceName: string | null;
  householdsReached: number;
  note: string | null;
  lines: { itemCode: string; quantity: number; pledgeId: string | null }[];
}

interface Payload {
  emergencyId: string;
  emergencySlug: string;
  groups: BulkGroup[];
}

export interface CommitResult {
  created: number;
  skippedDuplicates: number;
  createdRows: number[];
  skippedRows: number[];
  failedRows: { row: number; message: string }[];
}

interface ParsedRow {
  row: number;
  deliveredOn: string;
  districtPcode: string;
  placeName: string;
  itemCode: string;
  quantity: number;
  householdsReached: number;
  pledgeId: string | null;
  note: string | null;
}

const toInt = (s: string): number | null => (/^\d{1,9}$/.test(s.replace(/[,\s]/g, '')) ? Number(s.replace(/[,\s]/g, '')) : null);

@Injectable()
export class BulkService {
  constructor(
    private readonly db: DbService,
    private readonly emergencies: EmergenciesService,
    private readonly distributions: DistributionsService,
  ) {}

  private templateRows(): Record<(typeof BULK_COLUMNS)[number], string | number>[] {
    const today = appToday();
    return [
      { delivered_on: today, district_pcode: 'AF1510', place_name: 'Shalatak', item_code: 'SHL-TENT-FAM', quantity: 12, households_reached: 12, pledge_id: '', note: '' },
      { delivered_on: today, district_pcode: 'AF1510', place_name: 'Shalatak', item_code: 'NFI-BLANKET', quantity: 48, households_reached: 12, pledge_id: '', note: 'Same families as the tents' },
    ];
  }

  template(): string {
    return toCsv([...BULK_COLUMNS], this.templateRows());
  }

  /** The same template as an Excel workbook (W-22). */
  templateXlsx(): Buffer {
    return writeXlsx('Deliveries', [[...BULK_COLUMNS], ...this.templateRows().map((r) => BULK_COLUMNS.map((c) => r[c]))]);
  }

  async validate(auth: AuthContext, file: { buffer: Buffer } | undefined, emergencySlug: string | undefined) {
    if (!file?.buffer?.length) throw new ApiError('validation', { errors: [{ field: 'file', message: 'Attach the CSV or XLSX file.' }] });
    if (!emergencySlug) throw new ApiError('validation', { errors: [{ field: 'emergencySlug', message: 'Choose the emergency.' }] });
    const e = await this.emergencies.find(emergencySlug, auth);
    EmergenciesService.assertOpenForRecords(e);
    let sheet: string[][];
    try {
      sheet = await readSheet(file.buffer, auth.orgId!);
    } catch (err) {
      if (err instanceof SheetError) throw new ApiError('validation', { detail: err.message, errors: [{ field: 'file', message: err.message }] });
      if (err instanceof SheetBusyError) throw new ApiError('rate_limited', { detail: err.message, retryAfter: SHEET_BUSY_RETRY_SECONDS });
      throw err;
    }
    const header = (sheet[0] ?? []).map((h) => h.trim().toLowerCase().replace(/^﻿/, ''));
    const missing = REQUIRED.filter((c) => !header.includes(c));
    if (missing.length) {
      throw new ApiError('validation', {
        detail: `The first row must name the columns. Missing: ${missing.join(', ')}. Download the template.`,
        errors: missing.map((c) => ({ field: c, message: 'Missing column.' })),
      });
    }
    const body = sheet.slice(1);
    if (body.length > MAX_SHEET_ROWS) throw new ApiError('validation', { detail: `At most ${MAX_SHEET_ROWS} rows per file.`, errors: [{ field: 'file', message: 'Too many rows.' }] });
    const col = (name: string) => header.indexOf(name);
    const cell = (r: string[], name: string) => (col(name) >= 0 ? (r[col(name)] ?? '').trim() : '');

    const errors: BulkError[] = [];
    const parsed: ParsedRow[] = [];
    const today = appToday();
    const err = (row: number, field: string, message: string, suggestion: string | null = null) => errors.push({ row, field, message, suggestion });

    // Reference data for the whole file at once.
    const [districts, items, pledges] = await Promise.all([
      queryRows<{ district_pcode: string }>(this.db.pool, `SELECT district_pcode FROM emergency_districts WHERE emergency_id = $1`, [e.id]),
      queryRows<{ code: string }>(this.db.pool, `SELECT code FROM items WHERE status = 'approved'`),
      queryRows<{ id: string; item_code: string; status: string; district_pcode: string; expected_by: string | null }>(
        this.db.pool,
        `SELECT id, item_code, status, district_pcode, expected_by::text FROM pledges WHERE org_id = $1 AND emergency_id = $2`,
        [auth.orgId, e.id],
      ),
    ]);
    const districtSet = new Set(districts.map((d) => d.district_pcode));
    const itemSet = new Set(items.map((i) => i.code));
    const pledgeBy = new Map(pledges.map((p) => [p.id, p]));

    body.forEach((r, i) => {
      const row = i + 2; // 1-based, after the header
      let ok = true;
      const fail = (field: string, message: string) => {
        ok = false;
        err(row, field, message);
      };
      let deliveredOn = cell(r, 'delivered_on');
      if (/^\d+(\.\d+)?$/.test(deliveredOn)) deliveredOn = excelSerialToDate(Number(deliveredOn)) ?? deliveredOn;
      if (!isRealDate(deliveredOn)) fail('delivered_on', 'Use a date like 2025-09-14.');
      else if (deliveredOn > latestDeliveredOn(today)) fail('delivered_on', 'The delivery date cannot be in the future.');
      else if (deliveredOn < e.started_on) fail('delivered_on', `The delivery date cannot be before the emergency started (${e.started_on}).`);
      const districtPcode = cell(r, 'district_pcode').toUpperCase();
      if (!districtSet.has(districtPcode)) fail('district_pcode', 'This district is not part of the emergency.');
      const itemCode = cell(r, 'item_code').toUpperCase();
      if (!itemSet.has(itemCode)) fail('item_code', 'This item is not in the approved catalogue.');
      const quantity = toInt(cell(r, 'quantity'));
      if (quantity === null || quantity < 1 || quantity > 1_000_000) fail('quantity', 'Give a whole number from 1 to 1,000,000.');
      const households = toInt(cell(r, 'households_reached'));
      if (households === null || households < 1 || households > 1_000_000) fail('households_reached', 'Give the number of families (1 or more).');
      const pledgeId = cell(r, 'pledge_id').toLowerCase() || null;
      if (pledgeId) {
        const p = UUID_RE.test(pledgeId) ? pledgeBy.get(pledgeId) : undefined;
        if (!p) fail('pledge_id', 'This pledge was not found among your pledges for this emergency.');
        else if (p.item_code !== itemCode) fail('pledge_id', `This pledge is for ${p.item_code}.`);
        else if (p.district_pcode !== districtPcode) fail('pledge_id', 'This pledge is for another district.');
        else {
          const status = effectivePledgeStatus(p.status, p.expected_by);
          if (status !== 'open') fail('pledge_id', `This pledge is ${status}.`);
        }
      }
      const note = cell(r, 'note') || null;
      if (note && note.length > 500) fail('note', 'Keep the note under 500 characters.');
      const placeName = cell(r, 'place_name').replace(/\s+/g, ' ');
      if (placeName.length > 120) fail('place_name', 'Keep the village name under 120 characters.');
      if (ok) parsed.push({ row, deliveredOn, districtPcode, placeName, itemCode, quantity: quantity!, householdsReached: households!, pledgeId, note });
    });

    // Villages: exact name match in the district (usable by this organisation); a close match is a probable typo.
    // One query for the whole file. Two usable villages with the same name are reported, not guessed (DB-20).
    const names = [...new Set(parsed.filter((p) => p.placeName).map((p) => `${p.districtPcode}|${p.placeName.toLowerCase()}`))];
    const placeOf = new Map<string, string>();
    const suggestionOf = new Map<string, string>();
    const ambiguous = new Set<string>();
    if (names.length) {
      const pairs = names.map((k) => k.split('|') as [string, string]);
      const found = await queryRows<{ pcode: string; name: string; exact_ids: string[] | null; suggestion: string | null }>(
        this.db.pool,
        `SELECT k.pcode, k.name, x.ids AS exact_ids, s.name AS suggestion
           FROM unnest($1::text[], $2::text[]) AS k(pcode, name)
           LEFT JOIN LATERAL (
             SELECT array_agg(p.id ORDER BY p.created_at) AS ids FROM places p
              WHERE p.district_pcode = k.pcode AND lower(p.name) = k.name AND p.removed_at IS NULL AND p.merged_into_id IS NULL
                AND p.confirmed = (SELECT bool_or(q.confirmed) FROM places q
                                    WHERE q.district_pcode = k.pcode AND lower(q.name) = k.name AND q.removed_at IS NULL AND q.merged_into_id IS NULL
                                      AND (q.confirmed OR q.created_by_org_id = $3))
                AND (p.confirmed OR p.created_by_org_id = $3)
           ) x ON true
           LEFT JOIN LATERAL (
             SELECT p.name FROM places p
              WHERE x.ids IS NULL AND p.district_pcode = k.pcode AND p.removed_at IS NULL AND p.merged_into_id IS NULL
                AND (p.confirmed OR p.created_by_org_id = $3) AND similarity(lower(p.name), k.name) >= $4
              ORDER BY similarity(lower(p.name), k.name) DESC, p.name LIMIT 1
           ) s ON true`,
        [pairs.map((x) => x[0]), pairs.map((x) => x[1]), auth.orgId, SUGGEST_SIMILARITY],
      );
      for (const f of found) {
        const key = `${f.pcode}|${f.name}`;
        if (f.exact_ids?.length === 1) placeOf.set(key, f.exact_ids[0]!);
        else if (f.exact_ids && f.exact_ids.length > 1) ambiguous.add(key);
        else if (f.suggestion) suggestionOf.set(key, f.suggestion);
      }
    }

    const groups = new Map<string, BulkGroup>();
    const bad = new Set<string>();
    for (const p of parsed) {
      const placeKey = p.placeName ? `${p.districtPcode}|${p.placeName.toLowerCase()}` : '';
      if (placeKey && ambiguous.has(placeKey)) {
        err(p.row, 'place_name', `There are several villages called "${p.placeName}" in this district. Record this delivery in the app and pick the village on the map.`);
        continue;
      }
      const suggestion = placeKey ? suggestionOf.get(placeKey) : undefined;
      if (placeKey && !placeOf.has(placeKey) && suggestion) {
        err(p.row, 'place_name', `No village "${p.placeName}" in this district. Did you mean "${suggestion}"? Fix the name, or leave it to add a new village.`, suggestion);
        continue;
      }
      const key = [p.deliveredOn, p.districtPcode, placeKey, p.householdsReached].join('|');
      const g = groups.get(key) ?? {
        rows: [],
        deliveredOn: p.deliveredOn,
        districtPcode: p.districtPcode,
        placeId: placeKey ? (placeOf.get(placeKey) ?? null) : null,
        newPlaceName: placeKey && !placeOf.has(placeKey) ? p.placeName : null,
        householdsReached: p.householdsReached,
        note: p.note,
        lines: [],
      };
      if (g.lines.some((l) => l.itemCode === p.itemCode)) {
        err(p.row, 'item_code', 'The same item twice for the same village, day and families. Put the total in one row.');
        bad.add(key);
      } else if (g.lines.length >= MAX_LINES) {
        err(p.row, 'item_code', `At most ${MAX_LINES} items per delivery.`);
        bad.add(key);
      }
      g.rows.push(p.row);
      if (!g.lines.some((l) => l.itemCode === p.itemCode)) g.lines.push({ itemCode: p.itemCode, quantity: p.quantity, pledgeId: p.pledgeId });
      // Rows of one delivery keep every distinct note (a record note holds up to 500 characters).
      if (p.note && !(g.note ?? '').split(' / ').includes(p.note)) g.note = (g.note ? `${g.note} / ${p.note}` : p.note).slice(0, 500);
      groups.set(key, g);
    }
    const ready = [...groups.entries()].filter(([k]) => !bad.has(k)).map(([, g]) => g);
    // Rows that will become records (a row in a group with an error is not ready).
    const validRows = ready.reduce((n, g) => n + g.rows.length, 0);

    errors.sort((a, b) => a.row - b.row);
    const payload: Payload = { emergencyId: e.id, emergencySlug: e.slug, groups: ready };
    const r = await queryOne<{ id: string }>(
      this.db.pool,
      `INSERT INTO bulk_uploads (org_id, user_id, file_sha256, rows_total, rows_valid, payload, errors, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, now() + make_interval(hours => $8)) RETURNING id`,
      [auth.orgId, auth.userId, sha256Hex(file.buffer), body.length, validRows, JSON.stringify(payload), JSON.stringify(errors), BULK_TTL_HOURS],
    );
    return {
      uploadId: r!.id,
      rows: body.length,
      valid: validRows,
      errors,
      preview: ready.slice(0, PREVIEW).map((g, i) => this.toInput(r!.id, e.slug, g, i)),
    };
  }

  private toInput(uploadId: string, slug: string, g: BulkGroup, index: number) {
    return {
      clientId: uuidv5(`bulk:${uploadId}:${index}`, SEED_NAMESPACE),
      emergencySlug: slug,
      districtPcode: g.districtPcode,
      ...(g.placeId ? { placeId: g.placeId } : {}),
      ...(g.newPlaceName ? { newPlace: { name: g.newPlaceName } } : {}),
      deliveredOn: g.deliveredOn,
      householdsReached: g.householdsReached,
      lines: g.lines.map((l) => ({ itemCode: l.itemCode, quantity: l.quantity, ...(l.pledgeId ? { pledgeId: l.pledgeId } : {}) })),
      ...(g.note ? { note: g.note } : {}),
    };
  }

  /**
   * Creates one record per group. Each group has a fixed clientId, so a
   * retried commit replays instead of creating twice. Groups that look like
   * existing records are skipped (skippedDuplicates). The file is not one
   * transaction: the answer lists the rows created, skipped and failed so a
   * partial result is visible (DB-23); a retry returns the stored answer.
   */
  async commit(auth: AuthContext, uploadId: string, readyOnly: boolean, meta: RequestMeta): Promise<CommitResult> {
    const u = await queryOne<{ org_id: string; payload: Payload; errors: BulkError[]; expired: boolean; committed_at: Date | null; created_count: number | null; skipped_count: number | null; result: CommitResult | null }>(
      this.db.pool,
      `SELECT org_id, payload, errors, expires_at < now() AS expired, committed_at, created_count, skipped_count, result FROM bulk_uploads WHERE id = $1`,
      [uploadId],
    );
    if (!u || u.org_id !== auth.orgId) throw notFound('This upload');
    if (u.committed_at) return u.result ?? { created: u.created_count ?? 0, skippedDuplicates: u.skipped_count ?? 0, createdRows: [], skippedRows: [], failedRows: [] };
    if (u.expired) throw conflict('This upload expired (uploads are kept 24 hours). Validate the file again.');
    if (u.errors.length && !readyOnly) {
      throw new ApiError('validation', {
        status: 422,
        detail: `${new Set(u.errors.map((x) => x.row)).size} rows have errors. Fix them, or commit with readyOnly: true to create only the valid rows.`,
        errors: u.errors.slice(0, 100).map((x) => ({ field: `row ${x.row}: ${x.field}`, message: x.message })),
      });
    }
    const result: CommitResult = { created: 0, skippedDuplicates: 0, createdRows: [], skippedRows: [], failedRows: [] };
    for (const [i, g] of u.payload.groups.entries()) {
      const input = this.toInput(uploadId, u.payload.emergencySlug, g, i);
      try {
        await this.distributions.create(auth, input, meta, { bulkUploadId: uploadId });
        result.created += 1;
        result.createdRows.push(...g.rows);
      } catch (err) {
        if (!(err instanceof ApiError)) throw err; // nothing is stored as committed; a retry replays the groups already created
        if (err.code === 'duplicate') {
          result.skippedDuplicates += 1;
          result.skippedRows.push(...g.rows);
        } else if (err.code === 'conflict' || err.code === 'validation' || err.code === 'not_found') {
          // Something changed since the file was checked (a pledge was fulfilled, the emergency closed, ...).
          const message = err.errors?.[0]?.message ?? err.detail ?? err.message;
          for (const row of g.rows) result.failedRows.push({ row, message });
        } else {
          throw err;
        }
      }
    }
    result.createdRows.sort((a, b) => a - b);
    result.skippedRows.sort((a, b) => a - b);
    result.failedRows.sort((a, b) => a.row - b.row);
    await this.db.pool.query(
      `UPDATE bulk_uploads SET committed_at = now(), created_count = $2, skipped_count = $3, result = $4::jsonb WHERE id = $1 AND committed_at IS NULL`,
      [uploadId, result.created, result.skippedDuplicates, JSON.stringify(result)],
    );
    // Two commits racing: both replayed the same groups; the first stored answer wins.
    const stored = await queryOne<{ result: CommitResult | null }>(this.db.pool, `SELECT result FROM bulk_uploads WHERE id = $1`, [uploadId]);
    return stored?.result ?? result;
  }
}
