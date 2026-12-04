/**
 * OCHA Financial Tracking Service: funding flows to Afghanistan. Each check
 * re-reads this year and last year, because FTS revises flows after they are
 * first reported. Amounts are whole US dollars as FTS gives them.
 */
import { withTransaction } from '../db/pool';
import { insertRows } from '../seed/sql';
import { parseJson } from './fetch';
import { isRecord, num, RefreshContext, RefreshOutcome, text } from './types';

const BASE = 'https://api.hpc.tools/v1/public/fts/flow?countryISO3=AFG&limit=1000';
const FIRST_YEAR = 2021;
const MAX_PAGES_PER_YEAR = 40;
const MAX_BYTES = 40 * 1024 * 1024;
const DESCRIPTION_MAX = 2000;

export const FUNDING_COLUMNS = [
  'id', 'version', 'date', 'status', 'flow_type', 'boundary', 'amount_usd', 'original_amount', 'original_currency', 'donor', 'donor_type',
  'recipient', 'recipient_type', 'sectors', 'plan', 'fts_emergency', 'description', 'source_file',
] as const;

/** Rewrites a stored flow only when FTS changed it. The file label of the first load is kept. */
const COMPARED = FUNDING_COLUMNS.filter((c) => c !== 'id' && c !== 'source_file');
const ON_CONFLICT =
  `ON CONFLICT (id) DO UPDATE SET ${COMPARED.map((c) => `${c} = EXCLUDED.${c}`).join(', ')} ` +
  `WHERE (${COMPARED.map((c) => `funding_flows.${c}`).join(', ')}) IS DISTINCT FROM (${COMPARED.map((c) => `EXCLUDED.${c}`).join(', ')})`;

function objects(flow: Record<string, unknown>, side: 'sourceObjects' | 'destinationObjects', kind: string): Record<string, unknown>[] {
  const list = Array.isArray(flow[side]) ? (flow[side] as unknown[]) : [];
  return list.filter((o): o is Record<string, unknown> => isRecord(o) && o.type === kind);
}

const names = (list: Record<string, unknown>[]): string[] => list.map((o) => text(o.name, 300)).filter((n): n is string => n !== null);
const orgTypes = (list: Record<string, unknown>[]): string | null =>
  list.flatMap((o) => (Array.isArray(o.organizationTypes) ? o.organizationTypes.filter((t): t is string => typeof t === 'string') : [])).join('; ') || null;

/** One funding_flows row from one FTS flow, or null when the flow has no id. `year` is the year whose listing it came from. */
export function ftsRow(flow: unknown, year: number): unknown[] | null {
  if (!isRecord(flow)) return null;
  const id = typeof flow.id === 'number' || typeof flow.id === 'string' ? String(flow.id).slice(0, 40) : null;
  if (!id) return null;
  const date = text(flow.date, 40)?.slice(0, 10) ?? null;
  const donors = objects(flow, 'sourceObjects', 'Organization');
  const recipients = objects(flow, 'destinationObjects', 'Organization');
  const amount = num(flow.amountUSD);
  const original = num(flow.originalAmount);
  return [
    id,
    num(flow.versionId) === null ? null : Math.round(num(flow.versionId)!),
    date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    text(flow.status, 40) ?? 'unknown',
    text(flow.flowType, 40),
    text(flow.boundary, 40),
    amount === null ? 0 : Math.round(amount),
    original === null ? null : Math.round(original),
    text(flow.originalCurrency, 10),
    names(donors).join('; ') || 'Unknown',
    orgTypes(donors),
    names(recipients).join('; ') || 'Unknown',
    orgTypes(recipients),
    names(objects(flow, 'destinationObjects', 'GlobalCluster')),
    names(objects(flow, 'destinationObjects', 'Plan')).join('; ') || null,
    names(objects(flow, 'destinationObjects', 'Emergency')).join('; ') || null,
    text(typeof flow.description === 'string' ? flow.description.replace(/\s*\n\s*/g, ' ') : null, DESCRIPTION_MAX),
    `fts_flows_afg_${year}.json`,
  ];
}

export async function refreshFts(ctx: RefreshContext): Promise<RefreshOutcome> {
  const stored = await ctx.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM funding_flows');
  const thisYear = ctx.now.getUTCFullYear();
  const firstYear = stored.rows[0]?.n ? thisYear - 1 : FIRST_YEAR;
  const byId = new Map<string, unknown[]>();
  for (let year = firstYear; year <= thisYear; year++) {
    let url: string | null = `${BASE}&year=${year}`;
    for (let page = 0; url && page < MAX_PAGES_PER_YEAR; page++) {
      const body = parseJson(await ctx.fetch(url, { maxBytes: MAX_BYTES, timeoutMs: 45_000 }), 'FTS');
      const data = isRecord(body) && isRecord(body.data) ? body.data : {};
      const flows = Array.isArray(data.flows) ? data.flows : [];
      for (const f of flows) {
        const row = ftsRow(f, year);
        // A flow listed under two years keeps the label of the first.
        if (row && !byId.has(row[0] as string)) byId.set(row[0] as string, row);
      }
      const meta = isRecord(body) && isRecord(body.meta) ? body.meta : {};
      url = text(meta.nextLink, 1000);
    }
  }
  const rows = [...byId.values()];
  const changed = await withTransaction(ctx.pool, (client) => insertRows(client, 'funding_flows', FUNDING_COLUMNS, rows, ON_CONFLICT));
  return { changed, detail: { years: [firstYear, thisYear], read: rows.length } };
}
