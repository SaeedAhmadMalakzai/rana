'use client';
// W09 form and live overlap check. One promise per line: one line per chosen village,
// plus a district-level line for any quantity not given to a village.
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ItemIcon } from '@/components/ItemIcon';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import styles from '@/components/workspace/form.module.css';
import type { Cell, DistrictInEmergency, GridResponse, Item, PledgePublic, Problem } from '@/lib/api/types';
import { bff, newClientId, problemFields } from '@/lib/client';
import { fmt, fmtDayMonth, fmtTime, joinWords } from '@/lib/format';
import { cellFor, unitPlural } from '@/lib/gap';
import { needWho } from '@/lib/labels';

type Props = {
  emergencies: { slug: string; label: string }[];
  emergency: string;
  grid: GridResponse;
  items: Item[];
  orgId: string;
  orgName: string;
  grants: string[];
  today: string;
  initialDistrict?: string;
  initialItem?: string;
};

type VillageState = { on: boolean; qty: string };

const COUNTED = new Set(['submitted', 'verified', 'flagged']);

export function PledgeForm(props: Props) {
  const { emergencies, emergency, grid, items, orgId, orgName, grants, today } = props;
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [clientId] = useState(newClientId);
  const rows = useMemo(() => [...grid.rows].sort((a, b) => a.provinceName.localeCompare(b.provinceName) || a.districtName.localeCompare(b.districtName)), [grid.rows]);
  const [pcode, setPcode] = useState(() => rows.find((r) => r.districtPcode === props.initialDistrict)?.districtPcode ?? rows[0]?.districtPcode ?? '');
  const [itemCode, setItemCode] = useState(() => items.find((i) => i.code === props.initialItem)?.code ?? items[0]?.code ?? '');
  const [qty, setQty] = useState('');
  const [expectedBy, setExpectedBy] = useState('');
  const [fundedBy, setFundedBy] = useState('');
  const [note, setNote] = useState('');
  const [villages, setVillages] = useState<Record<string, VillageState>>({});
  const [detail, setDetail] = useState<DistrictInEmergency | null>(null);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'open' | 'draft' | null>(null);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  // District detail (villages, other organisations) from the public API.
  useEffect(() => {
    if (!pcode) return;
    const ctl = new AbortController();
    fetch(`/v1/emergencies/${encodeURIComponent(emergency)}/districts/${pcode}`, { signal: ctl.signal, headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? (r.json() as Promise<DistrictInEmergency>) : null))
      .then((d) => {
        setDetail(d);
        setLoadedAt(new Date().toISOString());
        setVillages({});
      })
      .catch(() => undefined);
    return () => ctl.abort();
  }, [emergency, pcode]);

  const row = rows.find((r) => r.districtPcode === pcode) ?? null;
  const item = items.find((i) => i.code === itemCode) ?? null;
  const cell: Cell | undefined = row ? cellFor(row.cells, itemCode) : undefined;
  const quantity = Math.max(0, Number.parseInt(qty, 10) || 0);
  const minePledges = (detail?.pledges ?? []).filter((p) => p.itemCode === itemCode && p.status === 'open');
  const ownPromised = minePledges.filter((p) => p.org.id === orgId).reduce((a, p) => a + p.remaining, 0);
  const othersPromised = Math.max(0, (cell?.promised ?? 0) - ownPromised);
  const need = cell?.need ?? 0;
  const missing = cell?.missing ?? 0;
  const after = missing - quantity;
  const mine = Math.min(quantity, missing);
  const unitWord = item ? unitPlural(item.unit, quantity || 2) : 'items';

  // Delivered and promised per organisation for this item, from the district's latest entries.
  const orgLines = (() => {
    const map = new Map<string, { name: string; you: boolean; delivered: number; promised: number; due: string | null; items: string[] }>();
    for (const o of detail?.organisations ?? []) {
      map.set(o.id, { name: o.name, you: o.id === orgId, delivered: 0, promised: 0, due: null, items: o.items });
    }
    for (const d of detail?.distributions ?? []) {
      if (!COUNTED.has(d.status)) continue;
      const q = d.lines.filter((l) => l.itemCode === itemCode).reduce((a, l) => a + l.quantity, 0);
      if (!q) continue;
      const e = map.get(d.org.id) ?? { name: d.org.name, you: d.org.id === orgId, delivered: 0, promised: 0, due: null, items: [] };
      e.delivered += q;
      map.set(d.org.id, e);
    }
    for (const p of minePledges) {
      const e = map.get(p.org.id) ?? { name: p.org.name, you: p.org.id === orgId, delivered: 0, promised: 0, due: null, items: [] };
      e.promised += p.remaining;
      if (p.expectedBy && (!e.due || p.expectedBy < e.due)) e.due = p.expectedBy;
      map.set(p.org.id, e);
    }
    return [...map.values()];
  })();
  const deliverers = orgLines.filter((o) => o.delivered > 0).length;
  const otherPromisers = orgLines.filter((o) => !o.you && o.promised > 0);

  const villageRows = (detail?.places ?? [])
    .map((p) => ({ place: p, cell: cellFor(p.cells, itemCode) }))
    .filter((v) => v.cell && v.cell.need > 0)
    .sort((a, b) => (b.cell?.missing ?? 0) - (a.cell?.missing ?? 0))
    .slice(0, 12);
  const villageSum = Object.entries(villages)
    .filter(([, v]) => v.on)
    .reduce((a, [, v]) => a + (Number.parseInt(v.qty, 10) || 0), 0);
  const alternatives = grid.rows
    .filter((r) => r.districtPcode !== pcode)
    .map((r) => ({ name: r.districtName, missing: cellFor(r.cells, itemCode)?.missing ?? 0 }))
    .filter((r) => r.missing > 0)
    .sort((a, b) => b.missing - a.missing)
    .slice(0, 2);

  async function submit(status: 'open' | 'draft', force = false) {
    if (busy) return;
    const errs: Record<string, string> = {};
    if (!pcode) errs.districtPcode = 'Choose a district';
    if (!itemCode) errs['lines[0].itemCode'] = 'Choose an item';
    if (!quantity) errs.quantity = 'Enter a number above 0';
    if (expectedBy && expectedBy < today) errs.expectedBy = 'Choose a date from today on';
    if (villageSum > quantity) errs.villages = `The villages add up to ${fmt(villageSum)}, more than the ${fmt(quantity)} promised.`;
    if (note.length > 300) errs.publicNote = 'Keep the note under 300 characters';
    if (force && reason.trim().length < 3) errs.reason = 'Say why more than the gap is needed';
    if (Object.keys(errs).length) {
      setErrors(errs);
      setProblem(null);
      setAttempt((n) => n + 1);
      return;
    }
    const lines: { itemCode: string; quantity: number; placeId?: string }[] = Object.entries(villages)
      .filter(([, v]) => v.on && (Number.parseInt(v.qty, 10) || 0) > 0)
      .map(([placeId, v]) => ({ itemCode, quantity: Number.parseInt(v.qty, 10), placeId }));
    const rest = quantity - villageSum;
    if (rest > 0) lines.push({ itemCode, quantity: rest });
    setBusy(status);
    setErrors({});
    setProblem(null);
    const res = await bff<{ items: PledgePublic[] }>('/bff/pledges', {
      body: {
        clientId,
        emergencySlug: emergency,
        districtPcode: pcode,
        lines,
        ...(expectedBy ? { expectedBy } : {}),
        ...(fundedBy ? { fundedBy } : {}),
        ...(note.trim() ? { publicNote: note.trim() } : {}),
        status,
        ...(force ? { force: true, reason: reason.trim() } : {}),
      },
    });
    setBusy(null);
    if (res.ok) {
      router.push(`/workspace/ledger?view=promises&created=${res.data.items.length}`);
      router.refresh();
      return;
    }
    if (res.problem.status === 409 && res.problem.code === 'conflict') {
      // The API's detail is written for developers ("send force: true"); say it in the form's words.
      setConflict(
        `This is more than is still missing${row && item ? `: ${fmt(missing)} ${unitPlural(item.unit, missing)} in ${row.districtName}` : ''}, and the ledger accepts up to 10% over the gap.`,
      );
      setAttempt((n) => n + 1);
      return;
    }
    const fields = problemFields(res.problem);
    const mapped: Record<string, string> = {};
    for (const [k, v] of Object.entries(fields)) mapped[/^lines\[\d+\]\.quantity$/.test(k) ? 'quantity' : k] = v;
    setErrors(mapped);
    setProblem(Object.keys(mapped).length ? null : res.problem);
    setAttempt((n) => n + 1);
  }

  return (
    <div className={styles.layout}>
      <form method="post"
        ref={formRef}
        className={styles.formNarrow}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit('open');
        }}
      >
        <FormProblem problem={problem} />
        <Field id="pl-emergency" label="Emergency">
          {(c) => (
            <select {...c} className="select" value={emergency} onChange={(e) => router.push(`/workspace/pledges?emergency=${encodeURIComponent(e.target.value)}`)}>
              {emergencies.map((e) => (
                <option key={e.slug} value={e.slug}>
                  {e.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <fieldset className={styles.fieldset} style={{ gap: 8 }} aria-describedby={errors['lines[0].itemCode'] ? 'pl-item-error' : undefined}>
          <legend className={styles.legendSmall}>Item</legend>
          <div className={styles.tiles}>
            {items.map((i) => {
              const c = row ? cellFor(row.cells, i.code) : undefined;
              return (
                <label key={i.code} className={styles.tile}>
                  <input type="radio" name="item" value={i.code} checked={itemCode === i.code} onChange={() => setItemCode(i.code)} />
                  <ItemIcon kind={i.icon} size={22} />
                  <span className={styles.tileText}>
                    <span className={styles.tileName}>{i.name}</span>
                    <span className={styles.tileGap}>{c && c.missing > 0 ? `${fmt(c.missing)} missing` : 'no gap'}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {errors['lines[0].itemCode'] && (
            <span id="pl-item-error" className="error-text">
              {errors['lines[0].itemCode']}
            </span>
          )}
        </fieldset>
        <div className={styles.grid2}>
          <Field id="pl-district" label="District" error={errors.districtPcode}>
            {(c) => (
              <select {...c} className="select" value={pcode} onChange={(e) => setPcode(e.target.value)}>
                {rows.map((r) => (
                  <option key={r.districtPcode} value={r.districtPcode}>
                    {r.districtName}, {r.provinceName} · {r.districtPcode}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field id="pl-qty" label={`Quantity (${item ? unitPlural(item.unit) : 'items'})`} error={errors.quantity}>
            {(c) => (
              <input {...c} type="number" inputMode="numeric" min={1} step={1} className={`input ${styles.bigInput}`} value={qty} onChange={(e) => setQty(e.target.value)} />
            )}
          </Field>
          <Field id="pl-date" label="Deliver by" error={errors.expectedBy}>
            {(c) => <input {...c} type="date" min={today} className="input" value={expectedBy} onChange={(e) => setExpectedBy(e.target.value)} />}
          </Field>
          <Field id="pl-funded" label="Funded by (optional)" error={errors.fundedBy}>
            {(c) => (
              <select {...c} className="select" value={fundedBy} onChange={(e) => setFundedBy(e.target.value)}>
                <option value="">Choose</option>
                {grants.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
                <option value="Own funds">Own funds</option>
                <option value="Not yet funded">Not yet funded</option>
              </select>
            )}
          </Field>
        </div>
        {villageRows.length > 0 && (
          <fieldset className={styles.fieldset} style={{ gap: 6 }} aria-describedby={errors.villages ? 'pl-villages-error' : undefined}>
            <legend className={styles.legendSmall}>Villages (optional, helps others avoid the same families)</legend>
            <div className={styles.villages}>
              {villageRows.map(({ place, cell: vc }) => {
                const v = villages[place.id] ?? { on: false, qty: '' };
                return (
                  <div key={place.id} className={styles.village}>
                    <input
                      id={`v-${place.id}`}
                      type="checkbox"
                      className="checkbox"
                      checked={v.on}
                      onChange={(e) => setVillages((s) => ({ ...s, [place.id]: { ...v, on: e.target.checked } }))}
                    />
                    <label htmlFor={`v-${place.id}`}>
                      {place.name} {place.code && <span className={styles.villageCode}>{place.code}</span>}
                    </label>
                    <span className={styles.villageGap}>{fmt(vc?.missing ?? 0)} missing</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      className={styles.smallNum}
                      aria-label={`${item ? capitalPlural(item) : 'Items'} for ${place.name}`}
                      value={v.qty}
                      onChange={(e) => setVillages((s) => ({ ...s, [place.id]: { on: true, qty: e.target.value } }))}
                    />
                  </div>
                );
              })}
            </div>
            {errors.villages && (
              <span id="pl-villages-error" className="error-text">
                {errors.villages}
              </span>
            )}
          </fieldset>
        )}
        <Field id="pl-note" label="Note for other organisations (public)" error={errors.publicNote}>
          {(c) => <textarea {...c} rows={3} maxLength={300} className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {conflict && (
          <div role="alert" className="callout callout-alert">
            <p>
              <strong>{conflict}</strong> If you really need to promise more, say why. A coordinator sees the reason.
            </p>
            <Field id="pl-reason" label="Reason" error={errors.reason}>
              {(c) => <input {...c} className="input input-40" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />}
            </Field>
            <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void submit('open', true)} disabled={!!busy}>
              Promise anyway
            </button>
          </div>
        )}
        <div className={styles.submitRow}>
          <button type="submit" className="btn btn-primary btn-lg" disabled={!!busy} aria-busy={busy === 'open' || undefined}>
            {busy === 'open' ? 'Publishing…' : 'Publish promise'}
          </button>
          <button type="button" className="btn btn-lg" disabled={!!busy} onClick={() => void submit('draft')} aria-busy={busy === 'draft' || undefined}>
            {busy === 'draft' ? 'Saving…' : 'Save as draft'}
          </button>
          <span className={styles.submitNote}>If it is not delivered by the date, it is marked late on the public page.</span>
        </div>
      </form>

      <aside aria-label="Overlap check" className={`${styles.aside} ${styles.asideWide}`}>
        <div className={styles.asideHead}>
          <h2 className={styles.h2}>
            {item?.name ?? 'Item'}
            {row ? ` in ${row.districtName}` : ''}
          </h2>
          <span className={styles.live} aria-live="polite">
            Live{loadedAt ? ` · updated ${fmtTime(loadedAt)}` : ''}
          </span>
        </div>
        {need > 0 ? (
          <>
            <div className={styles.stackSm} style={{ gap: 8 }}>
              <div
                className={styles.bigBar}
                role="img"
                aria-label={`${row?.districtName} ${item?.name.toLowerCase()}: ${fmt(cell?.delivered ?? 0)} delivered, ${fmt(othersPromised)} promised by others, ${fmt(ownPromised + mine)} your promise, ${fmt(Math.max(0, after))} still missing, of ${fmt(need)}`}
              >
                <span style={{ width: `${(100 * (cell?.delivered ?? 0)) / need}%` }} />
                <span style={{ width: `${(100 * othersPromised) / need}%` }} />
                <span style={{ width: `${(100 * (ownPromised + mine)) / need}%` }} />
              </div>
              <div className={styles.barLegend} aria-hidden="true">
                <span>
                  <i style={{ background: 'var(--cobalt)' }} />
                  Delivered
                </span>
                <span>
                  <i style={{ background: 'var(--hatch)' }} />
                  Promised by others
                </span>
                <span>
                  <i style={{ background: 'var(--ink)' }} />
                  Your promise
                </span>
                <span>
                  <i style={{ background: 'var(--missing)' }} />
                  Still missing
                </span>
              </div>
            </div>
            <dl className={styles.sum}>
              <dt>Need: {item ? needWho(item) : ''}</dt>
              <dd>{fmt(need)}</dd>
              <dt>
                Delivered by {deliverers} {deliverers === 1 ? 'organisation' : 'organisations'}
              </dt>
              <dd>− {fmt(cell?.delivered ?? 0)}</dd>
              <dt>
                Promised by others
                {otherPromisers.length ? ` (${otherPromisers.map((o) => `${o.name}${o.due ? `, due ${fmtDayMonth(o.due)}` : ''}`).join('; ')})` : ''}
              </dt>
              <dd>− {fmt(othersPromised)}</dd>
              {ownPromised > 0 && (
                <>
                  <dt>Promised earlier by you</dt>
                  <dd>− {fmt(ownPromised)}</dd>
                </>
              )}
              <dt>Missing now</dt>
              <dd className={styles.missingDd}>{fmt(missing)}</dd>
              <dt className={styles.mineDt}>Your promise</dt>
              <dd className={styles.mineDd}>− {fmt(quantity)}</dd>
              <dt className={styles.afterDt}>Missing after your promise</dt>
              <dd className={`${styles.afterDd} ${after === 0 ? styles.afterDone : ''}`}>{fmt(Math.max(0, after))}</dd>
            </dl>
            {quantity > 0 && after < 0 ? (
              <p role="alert" className="callout callout-alert">
                <strong>
                  This is {fmt(-after)} more than the gap.
                </strong>{' '}
                The extra {unitWord} would duplicate what others give. Lower the number
                {alternatives.length ? `, or split them to ${joinWords(alternatives.map((a) => `${a.name} (${fmt(a.missing)} missing)`)).replace(' and ', ' or ')}` : ''}.
              </p>
            ) : quantity > 0 ? (
              <p className="callout">
                No overlap. Your promise covers {missing ? Math.round((100 * mine) / missing) : 0}% of what is missing in {row?.districtName}.
              </p>
            ) : null}
          </>
        ) : (
          <p className="note">No need is recorded for this item here, so there is nothing to promise.</p>
        )}
        <div className={styles.stackSm} style={{ gap: 8 }}>
          <h3 className={styles.h3}>
            Others active in {row?.districtName ?? 'this district'} for {item ? unitPlural(item.unit) : 'this item'}
          </h3>
          <ul className={styles.others}>
            {orgLines.length === 0 && <li>No organisation has reported here yet.</li>}
            {orgLines.map((o) => (
              <li key={o.name}>
                {o.name}
                {o.you ? ' (you)' : ''} ·{' '}
                {o.delivered || o.promised
                  ? `delivered ${fmt(o.delivered)}${o.promised ? ` · promised ${fmt(o.promised)}${o.due ? ` by ${fmtDayMonth(o.due)}` : ''}` : ''}`
                  : `no ${item ? unitPlural(item.unit) : 'items'} here${o.items.length ? `; ${joinWords(o.items.map((c) => items.find((i) => i.code === c)?.name.toLowerCase() ?? c))}` : ''}`}
              </li>
            ))}
          </ul>
          <p className="note" style={{ fontSize: 12 }}>
            {orgName ? `Signed in for ${orgName}.` : ''} Delivered figures here come from the district’s latest 50 entries.
          </p>
        </div>
      </aside>
    </div>
  );
}

function capitalPlural(item: Item): string {
  const p = unitPlural(item.unit);
  return p.charAt(0).toUpperCase() + p.slice(1);
}
