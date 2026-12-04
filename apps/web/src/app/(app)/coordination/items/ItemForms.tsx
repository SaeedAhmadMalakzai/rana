'use client';
// W16 forms: propose a change to an item (POST /items/{code}/changes), approve or reject a
// proposal (another coordinator), and propose a new item (POST /items, starts as a draft).
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import type { Item, ItemIconKind, NeedRule, Problem } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { NEED_RULE_LABEL } from '@/lib/items';
import styles from './items.module.css';

const RULES = Object.keys(NEED_RULE_LABEL) as NeedRule[];
const ICONS: ItemIconKind[] = ['tent', 'kit', 'food', 'hygiene', 'blanket', 'cash', 'winter', 'water', 'health', 'heat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_END = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const pad = (n: number) => String(n).padStart(2, '0');
const toInt = (s: string) => (s.trim() === '' ? null : Number.isInteger(Number(s)) ? Number(s) : NaN);

function useSubmitState() {
  const formRef = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);
  return { formRef, errors, setErrors, problem, setProblem, busy, setBusy, fail: () => setAttempt((a) => a + 1) };
}

export function ProposeChangeForm({ item }: { item: Item }) {
  const router = useRouter();
  const { formRef, errors, setErrors, problem, setProblem, busy, setBusy, fail } = useSubmitState();
  const season = item.season?.[0];
  const [v, setV] = useState({
    needRule: item.needRule,
    needFactor: String(item.needFactor),
    seasonOn: !!season,
    seasonFrom: season ? Number(season.from.slice(0, 2)) : 11,
    seasonTo: season ? Number(season.to.slice(0, 2)) : 3,
    seasonFactor: season ? String(season.needFactor) : '',
    standard: item.standard ?? '',
    unitCost: item.unitCostUsdCents != null ? String(item.unitCostUsdCents / 100) : '',
    inGrid: item.inGrid,
    reason: '',
  });
  const [done, setDone] = useState(false);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const errs: Record<string, string> = {};
    const factor = toInt(v.needFactor);
    if (factor === null || Number.isNaN(factor) || factor < 0 || factor > 1000) errs.needFactor = 'Enter a whole number from 0 to 1,000';
    const sFactor = toInt(v.seasonFactor);
    if (v.seasonOn && (sFactor === null || Number.isNaN(sFactor) || sFactor < 0 || sFactor > 1000)) errs.season = 'Enter the season quantity';
    const cost = v.unitCost.trim() === '' ? null : Math.round(Number(v.unitCost) * 100);
    if (cost !== null && (!Number.isFinite(cost) || cost < 0)) errs.unitCostUsdCents = 'Enter an amount in US dollars';
    if (v.reason.trim().length < 3) errs.reason = 'Say why the item should change';
    if (Object.keys(errs).length) {
      setErrors(errs);
      fail();
      return;
    }
    const changes: Record<string, unknown> = {};
    if (v.needRule !== item.needRule) changes.needRule = v.needRule;
    if (factor !== item.needFactor) changes.needFactor = factor;
    const nextSeason = v.seasonOn ? [{ from: `${pad(v.seasonFrom)}-01`, to: `${pad(v.seasonTo)}-${pad(MONTH_END[v.seasonTo - 1] ?? 30)}`, needFactor: sFactor }] : [];
    if (JSON.stringify(nextSeason) !== JSON.stringify(item.season ?? [])) changes.season = nextSeason;
    if ((v.standard.trim() || null) !== (item.standard ?? null)) changes.standard = v.standard.trim() || null;
    if (cost !== (item.unitCostUsdCents ?? null)) changes.unitCostUsdCents = cost;
    if (v.inGrid !== item.inGrid) changes.inGrid = v.inGrid;
    if (Object.keys(changes).length === 0) {
      setErrors({});
      setProblem({ type: 'about:blank', title: 'Nothing changed', status: 400, code: 'validation', detail: 'Change at least one value before proposing.' });
      fail();
      return;
    }
    setBusy(true);
    setProblem(null);
    const res = await bff(`/items/${encodeURIComponent(item.code)}/changes`, { method: 'POST', body: { ...changes, reason: v.reason.trim() } });
    setBusy(false);
    if (!res.ok) {
      setErrors(problemFields(res.problem));
      setProblem(res.problem);
      fail();
      return;
    }
    setErrors({});
    setDone(true);
    router.refresh();
  }

  return (
    <form method="post" ref={formRef} className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.formGrid}>
        <Field id="ic-rule" label="Counted per" error={errors.needRule}>
          {(c) => (
            <select {...c} className="select" value={v.needRule} onChange={(e) => set('needRule', e.target.value as NeedRule)}>
              {RULES.map((r) => (
                <option key={r} value={r}>
                  {NEED_RULE_LABEL[r]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field id="ic-factor" label={v.seasonOn ? 'Quantity, rest of the year' : 'Quantity'} error={errors.needFactor}>
          {(c) => <input {...c} className="input" inputMode="numeric" value={v.needFactor} onChange={(e) => set('needFactor', e.target.value)} />}
        </Field>
        <Field id="ic-cost" label="Unit cost (USD)" error={errors.unitCostUsdCents}>
          {(c) => <input {...c} className="input" inputMode="decimal" value={v.unitCost} onChange={(e) => set('unitCost', e.target.value)} />}
        </Field>
      </div>
      <fieldset className={styles.seasonBox}>
        <legend className={styles.checkRow}>
          <label>
            <input type="checkbox" checked={v.seasonOn} onChange={(e) => set('seasonOn', e.target.checked)} /> A different quantity in a season
          </label>
        </legend>
        {v.seasonOn && (
          <div className={styles.formGrid}>
            <label className={styles.mini}>
              From
              <select className="select" value={v.seasonFrom} onChange={(e) => set('seasonFrom', Number(e.target.value))}>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.mini}>
              To
              <select className="select" value={v.seasonTo} onChange={(e) => set('seasonTo', Number(e.target.value))}>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <Field id="ic-sfactor" label="Quantity in the season" error={errors.season}>
              {(c) => <input {...c} className="input" inputMode="numeric" value={v.seasonFactor} onChange={(e) => set('seasonFactor', e.target.value)} />}
            </Field>
          </div>
        )}
      </fieldset>
      <Field id="ic-standard" label="Standard" error={errors.standard}>
        {(c) => <input {...c} className="input" maxLength={300} value={v.standard} onChange={(e) => set('standard', e.target.value)} />}
      </Field>
      <label className={styles.checkRow}>
        <input type="checkbox" checked={v.inGrid} onChange={(e) => set('inGrid', e.target.checked)} /> Show in the coverage grid
      </label>
      <Field id="ic-reason" label="Reason for change" error={errors.reason}>
        {(c) => <textarea {...c} className="textarea" rows={3} maxLength={500} value={v.reason} onChange={(e) => set('reason', e.target.value)} />}
      </Field>
      <FormProblem problem={problem && !problem.errors?.length ? problem : null} />
      <div className={styles.actions}>
        <button type="submit" className={`btn btn-primary ${styles.btn40}`} disabled={busy}>
          {busy ? 'Sending…' : 'Propose the change'}
        </button>
        <span className={styles.small}>A second coordinator approves it before it applies.</span>
      </div>
      <p role="status" className={styles.done}>
        {done ? 'Change proposed. It waits for a second coordinator.' : ''}
      </p>
    </form>
  );
}

export function ProposalDecision({ id, nextVersion, isProposer }: { id: string; nextVersion: number; isProposer: boolean }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');

  async function decide(kind: 'approve' | 'reject') {
    setBusy(kind);
    setError(null);
    const res = await bff(`/item-changes/${encodeURIComponent(id)}/${kind}`, { method: 'POST', body: note.trim() ? { note: note.trim() } : {} });
    setBusy(null);
    if (!res.ok) {
      setError(res.problem.detail ? `${res.problem.title}. ${res.problem.detail}` : res.problem.title);
      return;
    }
    setDone(kind === 'approve' ? `Approved as version ${nextVersion}.` : 'Proposal rejected.');
    router.refresh();
  }

  if (isProposer) return <p className={styles.small}>You proposed this change. Another coordinator approves or rejects it.</p>;
  return (
    <div className={styles.decision}>
      <label htmlFor={`pn-${id}`} className={styles.smallLabel}>
        Note (optional)
      </label>
      <textarea id={`pn-${id}`} className="textarea" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className={styles.actions}>
        <button type="button" className={`btn ${styles.btn40}`} disabled={busy !== null} onClick={() => void decide('reject')}>
          {busy === 'reject' ? 'Rejecting…' : 'Reject'}
        </button>
        <button type="button" className={`btn btn-primary ${styles.btn40}`} disabled={busy !== null} onClick={() => void decide('approve')}>
          {busy === 'approve' ? 'Approving…' : `Approve as v${nextVersion}`}
        </button>
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p role="status" className={styles.done}>
        {done}
      </p>
    </div>
  );
}

export function NewItemForm({ sectors }: { sectors: string[] }) {
  const router = useRouter();
  const { formRef, errors, setErrors, problem, setProblem, busy, setBusy, fail } = useSubmitState();
  const [v, setV] = useState({
    code: '',
    name: '',
    shortName: '',
    icon: 'kit' as ItemIconKind,
    sector: sectors[0] ?? '',
    unit: '',
    needRule: 'per_family' as NeedRule,
    needFactor: '1',
    standard: '',
    unitCost: '',
    inGrid: true,
  });
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const errs: Record<string, string> = {};
    const code = v.code.trim().toUpperCase();
    if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(code) || code.length > 40) errs.code = 'Use capitals, digits and dashes, like SHL-TENT-FAM';
    if (!v.name.trim()) errs.name = 'Enter the name';
    if (!v.shortName.trim()) errs.shortName = 'Enter a short name';
    if (!v.sector.trim()) errs.sector = 'Enter the sector';
    if (!v.unit.trim()) errs.unit = 'Enter the unit';
    const factor = toInt(v.needFactor);
    if (factor === null || Number.isNaN(factor) || factor < 0 || factor > 1000) errs.needFactor = 'Enter a whole number from 0 to 1,000';
    const cost = v.unitCost.trim() === '' ? null : Math.round(Number(v.unitCost) * 100);
    if (cost !== null && (!Number.isFinite(cost) || cost < 0)) errs.unitCostUsdCents = 'Enter an amount in US dollars';
    if (Object.keys(errs).length) {
      setErrors(errs);
      fail();
      return;
    }
    setBusy(true);
    setProblem(null);
    const res = await bff<Item>('/items', {
      method: 'POST',
      body: {
        code,
        name: v.name.trim(),
        shortName: v.shortName.trim(),
        icon: v.icon,
        sector: v.sector.trim(),
        unit: v.unit.trim(),
        needRule: v.needRule,
        needFactor: factor,
        standard: v.standard.trim() || null,
        unitCostUsdCents: cost,
        inGrid: v.needRule === 'service' ? false : v.inGrid,
        status: 'draft',
      },
    });
    setBusy(false);
    if (!res.ok) {
      setErrors(problemFields(res.problem));
      setProblem(res.problem);
      fail();
      return;
    }
    router.push(`/coordination/items?item=${encodeURIComponent(code)}#panel`);
    router.refresh();
  }

  return (
    <form method="post" ref={formRef} className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.formGrid}>
        <Field id="ni-code" label="Code" error={errors.code}>
          {(c) => <input {...c} className="input mono" dir="ltr" value={v.code} onChange={(e) => set('code', e.target.value.toUpperCase())} />}
        </Field>
        <Field id="ni-name" label="Name" error={errors.name}>
          {(c) => <input {...c} className="input" value={v.name} onChange={(e) => set('name', e.target.value)} />}
        </Field>
        <Field id="ni-short" label="Short name" error={errors.shortName}>
          {(c) => <input {...c} className="input" value={v.shortName} onChange={(e) => set('shortName', e.target.value)} />}
        </Field>
        <Field id="ni-sector" label="Sector" error={errors.sector}>
          {(c) => (
            <>
              <input {...c} className="input" list="ni-sectors" value={v.sector} onChange={(e) => set('sector', e.target.value)} />
              <datalist id="ni-sectors">
                {sectors.map((x) => (
                  <option key={x} value={x} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field id="ni-unit" label="Unit" error={errors.unit}>
          {(c) => <input {...c} className="input" value={v.unit} onChange={(e) => set('unit', e.target.value)} />}
        </Field>
        <Field id="ni-icon" label="Icon" error={errors.icon}>
          {(c) => (
            <select {...c} className="select" value={v.icon} onChange={(e) => set('icon', e.target.value as ItemIconKind)}>
              {ICONS.map((i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field id="ni-rule" label="Counted per" error={errors.needRule}>
          {(c) => (
            <select {...c} className="select" value={v.needRule} onChange={(e) => set('needRule', e.target.value as NeedRule)}>
              {RULES.map((r) => (
                <option key={r} value={r}>
                  {NEED_RULE_LABEL[r]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field id="ni-factor" label="Quantity" error={errors.needFactor}>
          {(c) => <input {...c} className="input" inputMode="numeric" value={v.needFactor} onChange={(e) => set('needFactor', e.target.value)} />}
        </Field>
        <Field id="ni-cost" label="Unit cost (USD)" error={errors.unitCostUsdCents}>
          {(c) => <input {...c} className="input" inputMode="decimal" value={v.unitCost} onChange={(e) => set('unitCost', e.target.value)} />}
        </Field>
      </div>
      <Field id="ni-standard" label="Standard" error={errors.standard}>
        {(c) => <input {...c} className="input" maxLength={300} value={v.standard} onChange={(e) => set('standard', e.target.value)} />}
      </Field>
      <label className={styles.checkRow}>
        <input type="checkbox" checked={v.inGrid && v.needRule !== 'service'} disabled={v.needRule === 'service'} onChange={(e) => set('inGrid', e.target.checked)} />{' '}
        Show in the coverage grid
      </label>
      <FormProblem problem={problem && !problem.errors?.length ? problem : null} />
      <div className={styles.actions}>
        <button type="submit" className={`btn btn-primary ${styles.btn40}`} disabled={busy}>
          {busy ? 'Saving…' : 'Save as draft'}
        </button>
      </div>
    </form>
  );
}
