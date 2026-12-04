'use client';
// W11 flow: template → upload → check rows → import. CSV files can be fixed here
// (the browser keeps the rows and validates again); XLSX files are fixed in the sheet.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ItemIcon } from '@/components/ItemIcon';
import { FormProblem } from '@/components/forms/FormProblem';
import type { BulkCommitResult, BulkValidateResult, ItemIconKind as Icon, Problem } from '@/lib/api/types';
import { bff } from '@/lib/client';
import { BULK_COLUMNS, columnForField, parseCsv, toCsv, type BulkColumn } from '@/lib/csv';
import { fmt, fmtDayMonth, fmtTime } from '@/lib/format';
import styles from './bulk.module.css';

type ItemLite = { code: string; name: string; icon: Icon };
type EmergencyLite = { slug: string; title: string };
type Filter = 'problems' | 'all' | 'ready';
type RowView = { n: number; values: Partial<Record<BulkColumn, string>>; errors: BulkValidateResult['errors'] };

const COLUMN_LABEL: Record<BulkColumn, string> = {
  delivered_on: 'Date',
  district_pcode: 'District P-code',
  place_name: 'Village',
  item_code: 'Item code',
  quantity: 'Quantity',
  households_reached: 'Households',
  pledge_id: 'Promise ID',
  note: 'Note',
};

type Props = { items: ItemLite[]; emergencies: EmergencyLite[]; initialEmergency?: string };

export function BulkUpload({ items, emergencies, initialEmergency }: Props) {
  const router = useRouter();
  // The file has no emergency column; the API files every row under the one chosen here.
  const [emergency, setEmergency] = useState(
    () => emergencies.find((e) => e.slug === initialEmergency)?.slug ?? emergencies[0]?.slug ?? '',
  );
  const lastFile = useRef<File | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [isCsv, setIsCsv] = useState(false);
  const [header, setHeader] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [result, setResult] = useState<BulkValidateResult | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('problems');
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<Partial<Record<BulkColumn, string>>>({});
  const [busy, setBusy] = useState<'check' | 'import' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [done, setDone] = useState<BulkCommitResult | null>(null);
  const itemByCode = new Map(items.map((i) => [i.code, i]));

  async function validate(file: File, slug = emergency) {
    lastFile.current = file;
    setBusy('check');
    setProblem(null);
    setDone(null);
    const form = new FormData();
    form.set('file', file);
    form.set('emergencySlug', slug);
    const res = await bff<BulkValidateResult>('/bff/distributions/bulk/validate', { form });
    setBusy(null);
    if (!res.ok) {
      setProblem(res.problem);
      setResult(null);
      return;
    }
    setResult(res.data);
    setCheckedAt(new Date().toISOString());
    setFilter(res.data.errors.length ? 'problems' : 'all');
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setProblem({ type: 'about:blank', title: 'The file is too large', status: 413, code: 'payload_too_large', detail: 'Up to 2 MB and 5,000 rows per file.' });
      return;
    }
    setFileName(file.name);
    setEditing(null);
    const csv = /\.csv$/i.test(file.name) || file.type === 'text/csv';
    setIsCsv(csv);
    if (csv) {
      const parsed = parseCsv(await file.text());
      setHeader(parsed[0] ?? []);
      setRows(parsed.slice(1));
    } else {
      setHeader([]);
      setRows([]);
    }
    await validate(file);
  }

  // Re-check after a fix: rebuild the CSV from the edited rows.
  async function revalidate(nextRows: string[][]) {
    setRows(nextRows);
    const file = new File([toCsv([header, ...nextRows])], fileName ?? 'distributions.csv', { type: 'text/csv' });
    await validate(file);
  }

  const col = (name: BulkColumn) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const valuesOf = (n: number): Partial<Record<BulkColumn, string>> => {
    if (isCsv) {
      const r = rows[n - 1];
      if (!r) return {};
      return Object.fromEntries(BULK_COLUMNS.map((c) => [c, col(c) >= 0 ? (r[col(c)] ?? '') : ''])) as Partial<Record<BulkColumn, string>>;
    }
    const p = result?.preview[n - 1];
    if (!p) return {};
    return {
      delivered_on: p.deliveredOn,
      district_pcode: p.districtPcode,
      place_name: p.newPlace?.name ?? '',
      item_code: p.lines[0]?.itemCode,
      quantity: p.lines[0] ? String(p.lines[0].quantity) : '',
      households_reached: String(p.householdsReached),
    };
  };

  const errorsByRow = new Map<number, BulkValidateResult['errors']>();
  for (const e of result?.errors ?? []) errorsByRow.set(e.row, [...(errorsByRow.get(e.row) ?? []), e]);
  const total = result?.rows ?? 0;
  const fixCount = errorsByRow.size;
  const ready = result?.valid ?? 0;
  const allRows: RowView[] = Array.from({ length: total }, (_, i) => ({ n: i + 1, values: valuesOf(i + 1), errors: errorsByRow.get(i + 1) ?? [] }));
  const shown = allRows.filter((r) => (filter === 'problems' ? r.errors.length : filter === 'ready' ? !r.errors.length : true)).slice(0, 200);
  const readyRows = allRows.filter((r) => !r.errors.length);
  const knownValues = isCsv || total <= (result?.preview.length ?? 0);
  const readyItems = readyRows.reduce((a, r) => a + (Number.parseInt(r.values.quantity ?? '', 10) || 0), 0);
  const readyHouseholds = readyRows.reduce((a, r) => a + (Number.parseInt(r.values.households_reached ?? '', 10) || 0), 0);

  async function commit(readyOnly: boolean) {
    if (!result || busy) return;
    setBusy('import');
    setProblem(null);
    const res = await bff<BulkCommitResult>('/bff/distributions/bulk/commit', {
      body: { uploadId: result.uploadId, ...(readyOnly ? { readyOnly: true } : {}) },
    });
    setBusy(null);
    if (res.ok) {
      setDone(res.data);
      router.refresh();
    } else setProblem(res.problem);
  }

  function applySuggestion(n: number, field: string, suggestion: string) {
    const c = columnForField(field);
    const idx = c ? col(c) : -1;
    if (idx < 0) return;
    void revalidate(rows.map((r, i) => (i === n - 1 ? r.map((v, k) => (k === idx ? suggestion : v)) : r)));
  }

  function saveEdit() {
    if (editing === null) return;
    const next = rows.map((r, i) =>
      i === editing - 1 ? r.map((v, k) => {
        const name = header[k]?.trim().toLowerCase() as BulkColumn | undefined;
        return name && name in draft ? (draft[name] ?? '') : v;
      }) : r,
    );
    setEditing(null);
    void revalidate(next);
  }

  const step = done ? 4 : result ? 3 : fileName ? 2 : 1;
  const stepState = (n: number) => (n < step ? 'done' : n === step ? 'now' : 'next');

  return (
    <>
      <ol aria-label="Steps" className={styles.steps}>
        {['Template', 'Upload', 'Check rows', 'Import'].map((label, i) => (
          <li key={label} className={styles.step} data-state={stepState(i + 1)} aria-current={stepState(i + 1) === 'now' ? 'step' : undefined}>
            <span className={styles.stepN}>{i + 1}</span>
            <span className={styles.stepLabel}>{label}</span>
          </li>
        ))}
      </ol>

      <section className={styles.top} aria-label="Template and file">
        <div className={styles.template}>
          <h2 className={styles.h2s}>1 · Use the template</h2>
          <p className={styles.text}>
            One row per place, date and item. Columns: date, district P-code, village name, item code, quantity, households and promise ID.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <a href="/bff/distributions/bulk/template.xlsx" className="btn btn-sm" download>
              Excel template (.xlsx)
            </a>
            <a href="/bff/distributions/bulk/template.csv" className="btn btn-sm" download>
              CSV template
            </a>
            <Link href="/data" className="btn btn-sm">
              Item codes
            </Link>
          </div>
          <span className={styles.small}>Both templates have the same columns and two example rows.</span>
          {emergencies.length > 1 ? (
            <label className={styles.emergency}>
              <span className={styles.emergencyLabel}>Emergency these rows belong to</span>
              <select
                className="select"
                value={emergency}
                disabled={busy !== null}
                onChange={(e) => {
                  const slug = e.target.value;
                  setEmergency(slug);
                  if (lastFile.current) void validate(lastFile.current, slug);
                }}
              >
                {emergencies.map((e) => (
                  <option key={e.slug} value={e.slug}>
                    {e.title}
                  </option>
                ))}
              </select>
            </label>
          ) : emergencies[0] ? (
            <span className={styles.small}>Rows are filed under {emergencies[0].title}.</span>
          ) : null}
        </div>
        <label className={`${styles.file} ${fileName ? '' : styles.fileEmpty}`}>
          <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => void onFile(e.target.files?.[0])} />
          <span className={styles.badge} aria-hidden="true">
            {fileName ? (isCsv ? 'CSV' : 'XLSX') : '+'}
          </span>
          <span className={styles.fileText}>
            {fileName ? (
              <>
                <span className={styles.fileName}>{fileName}</span>
                <span className={styles.fileMeta} aria-live="polite">
                  {busy === 'check'
                    ? 'Checking…'
                    : result
                      ? `Checked ${checkedAt ? fmtTime(checkedAt) : ''} · ${fmt(total)} rows read`
                      : 'Not checked'}
                </span>
                <span className={styles.replace}>Replace file</span>
              </>
            ) : (
              <>
                <span className={styles.fileName}>2 · Choose your filled-in sheet</span>
                <span className={styles.fileMeta}>CSV or XLSX, up to 2 MB and 5,000 rows.</span>
              </>
            )}
          </span>
        </label>
      </section>

      <FormProblem problem={problem} />

      {done && (
        <p role="status" className="callout">
          <strong>
            {fmt(done.created)} {done.created === 1 ? 'entry' : 'entries'} added to the ledger.
          </strong>
          {done.skippedDuplicates ? ` ${fmt(done.skippedDuplicates)} rows were already in the ledger and were skipped.` : ''}{' '}
          <Link href="/workspace/ledger">See them in Our ledger</Link>
        </p>
      )}
      {done && done.failedRows && done.failedRows.length > 0 && (
        <div role="alert" className="callout callout-alert">
          <strong>
            {fmt(done.failedRows.length)} {done.failedRows.length === 1 ? 'row was' : 'rows were'} not recorded.
          </strong>{' '}
          The other rows are in the ledger. Fix these in the file and upload only them again.
          <ul className={styles.failedRows}>
            {done.failedRows.map((f) => (
              <li key={`${f.row}-${f.message}`}>
                Row {f.row}: {f.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {result && !done && (
        <section aria-labelledby="check-h" className={styles.check}>
          <div className={styles.checkHead}>
            <h2 id="check-h" className={styles.h2}>
              3 · Check the rows
            </h2>
            <div role="group" aria-label="Filter rows" className={styles.filters}>
              {(
                [
                  ['problems', `Problems only (${fmt(fixCount)})`],
                  ['all', `All ${fmt(total)} rows`],
                  ['ready', `Ready (${fmt(ready)})`],
                ] as const
              ).map(([f, label]) => (
                <button key={f} type="button" className={styles.filter} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Rows in the file, scrolls sideways">
            <table className={styles.table}>
              <thead>
                <tr className={`thead ${styles.grid}`}>
                  <th scope="col">Row</th>
                  <th scope="col">Village</th>
                  <th scope="col">Date</th>
                  <th scope="col">Item</th>
                  <th scope="col" className="num">
                    Qty
                  </th>
                  <th scope="col">Problem</th>
                  <th scope="col">Fix</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr className={`trow ${styles.grid}`}>
                    <td style={{ gridColumn: '1 / -1' }}>{filter === 'problems' ? 'No problems. Every row is ready.' : 'No rows to show.'}</td>
                  </tr>
                )}
                {shown.map((r) => {
                  const item = r.values.item_code ? itemByCode.get(r.values.item_code) : undefined;
                  const badCols = new Set(r.errors.map((e) => columnForField(e.field)));
                  const first = r.errors[0];
                  return (
                    <tr key={r.n} className={`trow ${styles.grid} ${r.errors.length ? styles.rowError : ''}`}>
                      <td className={styles.n}>{r.n}</td>
                      <td className={`${styles.code} ${badCols.has('place_name') || badCols.has('district_pcode') ? styles.bad : ''}`}>
                        {r.values.place_name || '—'}
                        {r.values.district_pcode ? ` · ${r.values.district_pcode}` : ''}
                      </td>
                      <td className={badCols.has('delivered_on') ? styles.bad : ''}>
                        {r.values.delivered_on && /^\d{4}-\d{2}-\d{2}$/.test(r.values.delivered_on) && !Number.isNaN(Date.parse(r.values.delivered_on))
                          ? fmtDayMonth(r.values.delivered_on)
                          : (r.values.delivered_on ?? '—')}
                      </td>
                      <td>
                        <span className={styles.itemCell}>
                          {item && <ItemIcon kind={item.icon} size={18} />}
                          {item?.name ?? r.values.item_code ?? '—'}
                        </span>
                      </td>
                      <td className={`num ${styles.qty} ${badCols.has('quantity') ? styles.red : ''}`}>{r.values.quantity ? fmt(Number(r.values.quantity)) : '—'}</td>
                      <td className={styles.problem}>
                        {r.errors.length ? (
                          r.errors.map((e, i) => (
                            <span key={i} style={{ display: 'block' }}>
                              <strong className={styles.kindError}>Error</strong> {e.message}
                            </span>
                          ))
                        ) : (
                          <strong className={styles.kindReady}>Ready</strong>
                        )}
                      </td>
                      <td>
                        <span className={styles.fix}>
                          {isCsv && first?.suggestion && (
                            <button type="button" className="btn btn-xs" onClick={() => applySuggestion(r.n, first.field, first.suggestion!)} disabled={!!busy}>
                              Use {first.suggestion}
                            </button>
                          )}
                          {isCsv && r.errors.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-xs"
                              onClick={() => {
                                setEditing(r.n);
                                setDraft(r.values);
                              }}
                            >
                              Edit row
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {total > 200 && filter !== 'problems' && <p className="note">Showing the first 200 rows.</p>}

          <div className={styles.bottom}>
            <div className={styles.edit}>
              {editing !== null ? (
                <>
                  <h3 className={styles.h3}>Editing row {editing}</h3>
                  <div className={styles.editFields}>
                    {BULK_COLUMNS.filter((c) => c !== 'note').map((c) => (
                      <label key={c} className="field">
                        {COLUMN_LABEL[c]}
                        <input
                          className={`input input-40 ${c.endsWith('pcode') || c === 'pledge_id' ? 'mono' : ''}`}
                          value={draft[c] ?? ''}
                          onChange={(e) => setDraft((d) => ({ ...d, [c]: e.target.value }))}
                        />
                      </label>
                    ))}
                    <button type="button" className="btn btn-primary btn-42" onClick={saveEdit} disabled={!!busy}>
                      Save row
                    </button>
                  </div>
                </>
              ) : (
                <p className={styles.text}>
                  {isCsv
                    ? 'Choose “Edit row” on a row with a problem to fix it here. The file is checked again after each fix.'
                    : 'This is an Excel file: fix the rows in your sheet and upload it again, or import the ready rows now.'}
                </p>
              )}
            </div>
            <div className={styles.edit}>
              <dl className={styles.totals}>
                <dt>Rows ready</dt>
                <dd className={styles.blue}>{fmt(ready)}</dd>
                <dt>Need a fix</dt>
                <dd className={styles.red}>{fmt(fixCount)}</dd>
                {knownValues && (
                  <>
                    <dt className={styles.sep}>Will add to the ledger</dt>
                    <dd className={styles.sep}>
                      {fmt(readyItems)} items, {fmt(readyHouseholds)} households
                    </dd>
                  </>
                )}
              </dl>
              <div className={styles.actions}>
                <button type="button" className="btn btn-primary btn-lg" disabled={fixCount > 0 || !!busy || total === 0} onClick={() => void commit(false)}>
                  {busy === 'import' ? 'Importing…' : `Import ${fmt(total)} rows`}
                </button>
                {fixCount > 0 && ready > 0 && (
                  <button type="button" className="btn btn-lg" disabled={!!busy} onClick={() => void commit(true)}>
                    Import the {fmt(ready)} ready rows only
                  </button>
                )}
                {fixCount > 0 && (
                  <span className={styles.small} style={{ fontSize: 13 }}>
                    Fix the {fmt(fixCount)} {fixCount === 1 ? 'row' : 'rows'} in red first, or import the rest and fix them later.
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
