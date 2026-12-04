'use client';
// W10 form. Keeps a local draft (counts only, no names) so nothing is lost on a
// dropped connection; one clientId per form makes the submit idempotent.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ItemIcon } from '@/components/ItemIcon';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import styles from '@/components/workspace/form.module.css';
import type { DistributionInput, DistributionPrivate, DistrictInEmergency, Item, PledgePublic, Problem } from '@/lib/api/types';
import { bff, newClientId, problemFields } from '@/lib/client';
import { fmt, fmtDate, fmtDayMonth, fmtTime } from '@/lib/format';
import { cellFor, unitPlural } from '@/lib/gap';
import { distanceKm, parseGps } from '@/lib/geo';
import { linesPhrase, pledgeRef } from '@/lib/labels';
import { closedOn, duplicateMatch, mergedVillage } from '@/lib/problems';
import { distributionSchema, zodFieldErrors } from '@/lib/schemas';
import { EvidenceUpload, type UploadedFile } from './EvidenceUpload';
import { VillagePicker, type ChosenPlace } from './VillagePicker';

type Line = { key: string; itemCode: string; qty: string; pledgeId: string };
type Ages = { female: string[]; male: string[] };

type Props = {
  emergency: { slug: string; title: string; startedOn: string };
  emergencies: { slug: string; title: string }[];
  districts: { pcode: string; name: string; provinceName: string }[];
  items: Item[];
  pledges: PledgePublic[];
  fromPledge: PledgePublic | null;
  initialLine?: { itemCode: string; qty: string } | null;
  org: { id: string; name: string } | null;
  canApproveOwn: boolean;
  today: string;
  defaultDate: string;
  /** Largest evidence file the API accepts, in MB (GET /meta). */
  maxUploadMb?: number;
};

type Draft = {
  clientId: string;
  place: ChosenPlace | null;
  date: string;
  gps: string;
  lines: Line[];
  households: string;
  femaleHeaded: string;
  disability: string;
  ages: Ages;
  savedAt: string;
};

const AGE_BANDS = ['under 5', '5 to 17', '18 to 59', '60 plus'];
const COUNTED = new Set(['submitted', 'verified', 'flagged']);
const int = (s: string) => {
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

export function DistributionForm(props: Props) {
  const { emergency, emergencies, districts, items, pledges, fromPledge, initialLine, org, canApproveOwn, today, defaultDate, maxUploadMb } = props;
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const storageKey = `rl-report-draft:${emergency.slug}`;
  const itemByCode = useMemo(() => new Map(items.map((i) => [i.code, i])), [items]);

  const [clientId, setClientId] = useState(newClientId);
  const [place, setPlace] = useState<ChosenPlace | null>(
    fromPledge?.place ? { kind: 'place', place: fromPledge.place } : null,
  );
  const [date, setDate] = useState(defaultDate > today ? today : defaultDate);
  const [gps, setGps] = useState('');
  const [lines, setLines] = useState<Line[]>(() =>
    fromPledge
      ? [{ key: newClientId(), itemCode: fromPledge.itemCode, qty: String(fromPledge.remaining), pledgeId: fromPledge.id }]
      : initialLine
        ? [{ key: newClientId(), itemCode: initialLine.itemCode, qty: initialLine.qty, pledgeId: '' }]
        : [],
  );
  const [addCode, setAddCode] = useState('');
  const [households, setHouseholds] = useState('');
  const [femaleHeaded, setFemaleHeaded] = useState('');
  const [disability, setDisability] = useState('');
  const [ages, setAges] = useState<Ages>({ female: ['', '', '', ''], male: ['', '', '', ''] });
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [detail, setDetail] = useState<DistrictInEmergency | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  // A 409 the person can answer: a possible duplicate, or a village coordination merged.
  const [duplicate, setDuplicate] = useState<{ id: string | null; reference: string | null; forApproval: boolean } | null>(null);
  const [merged, setMerged] = useState<{ name: string; code: string | null; forApproval: boolean } | null>(null);
  const [busy, setBusy] = useState<'submit' | 'approval' | null>(null);
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  // A local draft from an earlier visit is offered, not applied silently.
  const storedRaw = useSyncExternalStore(
    subscribeStorage,
    () => readStorage(storageKey),
    () => null,
  );
  const [draftChoice, setDraftChoice] = useState<'undecided' | 'own'>('undecided');
  const stored = useMemo(() => parseDraft(storedRaw), [storedRaw]);
  const offerRestore = !!stored && draftChoice === 'undecided' && !fromPledge && !initialLine;

  function restore(d: Draft) {
    setClientId(d.clientId);
    setPlace(d.place);
    setDate(d.date);
    setGps(d.gps);
    setLines(d.lines);
    setHouseholds(d.households);
    setFemaleHeaded(d.femaleHeaded);
    setDisability(d.disability);
    setAges(d.ages);
    setSavedAt(d.savedAt);
    setRestored(true);
    setDraftChoice('own');
  }

  // Save the draft locally a moment after each change (once any earlier draft was dealt with).
  useEffect(() => {
    const touched = place || lines.length || households || gps;
    if (!touched || offerRestore) return;
    const t = setTimeout(() => {
      const at = new Date().toISOString();
      const draft: Draft = { clientId, place, date, gps, lines, households, femaleHeaded, disability, ages, savedAt: at };
      setDraftChoice('own');
      try {
        localStorage.setItem(storageKey, JSON.stringify(draft));
        setSavedAt(at);
      } catch {
        // Storage full or blocked: the form still works, just without a local draft.
      }
    }, 800);
    return () => clearTimeout(t);
  }, [clientId, place, date, gps, lines, households, femaleHeaded, disability, ages, storageKey, offerRestore]);

  const pcode = place ? (place.kind === 'place' ? place.place.districtPcode : place.districtPcode) : null;
  useEffect(() => {
    if (!pcode) return;
    const ctl = new AbortController();
    fetch(`/v1/emergencies/${encodeURIComponent(emergency.slug)}/districts/${pcode}`, { signal: ctl.signal, headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? (r.json() as Promise<DistrictInEmergency>) : null))
      .then(setDetail)
      .catch(() => undefined);
    return () => ctl.abort();
  }, [emergency.slug, pcode]);

  const gpsPoint = parseGps(gps);
  const district = districts.find((d) => d.pcode === pcode) ?? null;
  const placeName = place ? (place.kind === 'place' ? place.place.name : place.name) : null;
  const placeId = place?.kind === 'place' ? place.place.id : null;
  const placeRow = placeId ? detail?.places.find((p) => p.id === placeId) : undefined;
  const placeCentre = place?.kind === 'place' && place.place.lon !== null && place.place.lat !== null ? { lon: place.place.lon, lat: place.place.lat } : null;
  const gpsKm = gpsPoint && placeCentre ? distanceKm(gpsPoint, placeCentre) : null;

  const femaleTotal = ages.female.reduce((a, v) => a + int(v), 0);
  const maleTotal = ages.male.reduce((a, v) => a + int(v), 0);
  const people = femaleTotal + maleTotal;
  const hh = int(households);
  const avg = detail?.district.households ? detail.district.population / detail.district.households : null;

  const photosWithGps = files.some((f) => f.state === 'done' && f.kind === 'photo' && f.gpsInsideDistrict === true);
  const hasPhoto = files.some((f) => f.state === 'done' && f.kind === 'photo');
  const signed = files.find((f) => f.state === 'done' && f.kind === 'signed_list');
  const level = signed ? 3 : photosWithGps ? 2 : 1;

  const linesValid = lines.filter((l) => l.itemCode && int(l.qty) > 0);
  const checks: { ok: boolean; text: string }[] = [];
  if (place) {
    checks.push(
      place.kind === 'new'
        ? { ok: true, text: `New village in ${district?.name ?? 'an affected district'}; a coordinator confirms the name` }
        : { ok: !!district, text: district ? 'Village is inside an affected district' : 'This village is not in a district affected by this emergency' },
    );
  }
  for (const l of linesValid) {
    const item = itemByCode.get(l.itemCode);
    if (!item) continue;
    const q = int(l.qty);
    const c = placeRow ? cellFor(placeRow.cells, l.itemCode) : undefined;
    if (c && c.need > 0) {
      const gap = c.missing + (l.pledgeId ? (pledges.find((p) => p.id === l.pledgeId)?.remaining ?? 0) : 0);
      checks.push(
        q <= gap
          ? { ok: true, text: `${fmt(q)} ${unitPlural(item.unit, q)} is less than the gap in ${placeName} (${fmt(gap)})` }
          : { ok: false, text: `${fmt(q)} ${unitPlural(item.unit, q)} is more than the gap in ${placeName} (${fmt(gap)}). Check the number.` },
      );
    }
    const same = (detail?.distributions ?? []).filter(
      (d) => d.org.id !== org?.id && COUNTED.has(d.status) && placeId && d.place?.id === placeId && d.lines.some((x) => x.itemCode === l.itemCode),
    );
    const sameDay = same.find((d) => d.deliveredOn === date);
    const recent = same.find((d) => Math.abs(Date.parse(d.deliveredOn) - Date.parse(date)) <= 7 * 86_400_000);
    if (sameDay || recent) {
      const d = (sameDay ?? recent)!;
      const qd = d.lines.filter((x) => x.itemCode === l.itemCode).reduce((a, x) => a + x.quantity, 0);
      checks.push({ ok: false, text: `${item.name}: ${d.org.acronym ?? d.org.name} reported ${fmt(qd)} ${unitPlural(item.unit, qd)} in ${placeName} on ${fmtDayMonth(d.deliveredOn)}. Same families?` });
    } else if (placeId && detail) {
      checks.push({ ok: true, text: `No other organisation reported ${unitPlural(item.unit)} in ${placeName} that week` });
    }
  }

  function setAge(sex: 'female' | 'male', i: number, v: string) {
    setAges((a) => ({ ...a, [sex]: a[sex].map((x, k) => (k === i ? v : x)) }));
  }

  function buildInput(forApproval: boolean): DistributionInput {
    const sum = (arr: string[], from: number, to: number) => arr.slice(from, to).reduce((a, v) => a + int(v), 0);
    const reached: NonNullable<DistributionInput['reached']> = { families: hh };
    if (people > 0) {
      reached.girls = sum(ages.female, 0, 2);
      reached.women = sum(ages.female, 2, 4);
      reached.boys = sum(ages.male, 0, 2);
      reached.men = sum(ages.male, 2, 4);
    }
    if (femaleHeaded) reached.femaleHeadedFamilies = int(femaleHeaded);
    if (disability) reached.peopleWithDisabilities = int(disability);
    const photoUploadIds = files.filter((f) => f.state === 'done' && f.kind === 'photo' && f.id).map((f) => f.id!);
    return {
      clientId,
      emergencySlug: emergency.slug,
      districtPcode: pcode ?? '',
      ...(place?.kind === 'place' ? { placeId: place.place.id } : place?.kind === 'new' ? { newPlace: { name: place.name } } : {}),
      deliveredOn: date,
      householdsReached: hh,
      reached,
      lines: lines.map((l) => ({ itemCode: l.itemCode, quantity: int(l.qty), ...(l.pledgeId ? { pledgeId: l.pledgeId } : {}) })),
      ...(photoUploadIds.length ? { photoUploadIds } : {}),
      ...(signed?.id ? { signedListUploadId: signed.id } : {}),
      ...(gpsPoint ? { gps: { lon: gpsPoint.lon, lat: gpsPoint.lat, accuracyM: gpsPoint.accuracyM } } : {}),
      ...(forApproval ? { submitForApproval: true } : {}),
    };
  }

  type Confirmations = { confirmDuplicate?: true; confirmDistinctPlace?: true };

  async function submit(forApproval: boolean, confirm: Confirmations = {}) {
    if (busy) return;
    const input = { ...buildInput(forApproval), ...confirm };
    const errs: Record<string, string> = {};
    const parsed = distributionSchema.safeParse(input);
    if (!parsed.success) Object.assign(errs, zodFieldErrors(parsed.error));
    if (!place) errs.placeId = 'Choose the village, or add it as a new one';
    if (date < emergency.startedOn) errs.deliveredOn = `The date cannot be before the emergency started (${fmtDate(emergency.startedOn)})`;
    if (gps.trim() && !gpsPoint) errs.gps = 'Write it as latitude, longitude ±accuracy, e.g. 34.7342, 70.7618 ±12 m';
    if (files.some((f) => f.state === 'uploading')) errs.files = 'Wait for the files to finish uploading';
    if (!confirmed) errs.confirm = 'Confirm the items reached these households and the files hold no names';
    if (Object.keys(errs).length) {
      if (errs.districtPcode && !errs.placeId) errs.placeId = errs.districtPcode;
      setErrors(errs);
      setProblem(null);
      setAttempt((n) => n + 1);
      return;
    }
    setBusy(forApproval ? 'approval' : 'submit');
    setErrors({});
    setProblem(null);
    setDuplicate(null);
    setMerged(null);
    const res = await bff<DistributionPrivate>('/bff/distributions', { body: input });
    setBusy(null);
    if (res.ok) {
      localStorage.removeItem(storageKey);
      router.push(`/workspace/ledger/${res.data.id}?created=1`);
      router.refresh();
      return;
    }
    if (res.problem.code === 'duplicate') {
      // The API's detail ends with an instruction for developers ("Send confirmDuplicate: true");
      // show only the entry it matched (errors[].duplicateOf, 2026-11-20).
      const match = duplicateMatch(res.problem);
      setDuplicate({ id: match?.id ?? null, reference: match?.reference ?? null, forApproval });
      setAttempt((n) => n + 1);
      return;
    }
    if (res.problem.code === 'client_id_reused') {
      // An earlier try of this form was recorded but its answer never arrived (AND-R-1 on the web).
      const ref = res.problem.existing?.reference;
      setProblem({
        ...res.problem,
        title: 'This form was already sent',
        detail: `${ref ? `It is in the ledger as ${ref}. ` : ''}Open it from Our ledger to check it; a new report needs a new form.`,
      });
      setAttempt((n) => n + 1);
      return;
    }
    const fields = problemFields(res.problem);
    if (fields.newPlace || fields['newPlace.name']) fields.placeId = fields.newPlace ?? fields['newPlace.name']!;
    const village = mergedVillage(res.problem);
    if (village) {
      fields.placeId = fields[village.field] ?? fields.placeId!;
      setMerged({ name: village.name, code: village.code, forApproval });
    }
    // The API's own detail for these two speaks to developers; say it in the form's words.
    let detail = res.problem.detail;
    const closed = closedOn(res.problem);
    if (closed) {
      delete fields.emergencySlug;
      detail = `This emergency was closed on ${fmtDate(closed)}.${
        canApproveOwn ? '' : ' A delivery made on or before that day can still be sent to your manager to approve.'
      }`;
    } else if (village) {
      detail = 'See the village.';
    }
    setErrors(fields);
    setProblem(Object.keys(fields).length ? { ...res.problem, detail: detail ?? 'See the marked fields.' } : { ...res.problem, detail });
    setAttempt((n) => n + 1);
  }

  const lineName = linesPhrase(linesValid.map((l) => ({ itemCode: l.itemCode, quantity: int(l.qty) })), itemByCode);
  const firstItem = linesValid[0] ? itemByCode.get(linesValid[0].itemCode) : undefined;
  const addable = items.filter((i) => !lines.some((l) => l.itemCode === i.code));

  return (
    <>
      <div className={styles.head}>
        <div className={styles.headText}>
          <div className={styles.crumbs}>
            <Link href="/workspace">Workspace</Link> / Distributions / New
          </div>
          <h1 className={styles.h1}>Report a distribution</h1>
          <p className={styles.lead}>{emergency.title} · one entry per place, date and item list.</p>
          {emergencies.length > 1 && (
            <p style={{ fontSize: 13 }}>
              {emergencies
                .filter((e) => e.slug !== emergency.slug)
                .map((e) => (
                  <Link key={e.slug} href={`/workspace/distributions/new?emergency=${e.slug}`}>
                    Report for {e.title} instead
                  </Link>
                ))}
            </p>
          )}
        </div>
        <span className={styles.saved} aria-live="polite">
          {savedAt ? `${restored ? 'Draft restored · ' : ''}Draft saved ${fmtTime(savedAt)}` : ''}
        </span>
      </div>

      {offerRestore && stored && (
        <div role="status" className="callout">
          You have an unsent entry from {fmtDate(stored.savedAt.slice(0, 10))} {fmtTime(stored.savedAt)}
          {stored.place ? ` for ${stored.place.kind === 'place' ? stored.place.place.name : stored.place.name}` : ''}.{' '}
          <button type="button" className="btn btn-sm" onClick={() => restore(stored)}>
            Restore it
          </button>{' '}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              localStorage.removeItem(storageKey);
              setDraftChoice('own');
            }}
          >
            Discard
          </button>
        </div>
      )}

      <div className={styles.layout}>
        <form method="post"
          ref={formRef}
          className={styles.form}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          <FormProblem problem={problem} />
          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>
              <span className={styles.legendN}>01</span>Where and when
            </legend>
            <div className={styles.grid2}>
              <VillagePicker districts={districts} value={place} onChange={setPlace} gps={gpsPoint} error={errors.placeId} />
              <Field id="d-date" label="Distribution date" error={errors.deliveredOn}>
                {(c) => <input {...c} type="date" className="input" min={emergency.startedOn} max={today} value={date} onChange={(e) => setDate(e.target.value)} />}
              </Field>
              <Field id="d-gps" label="GPS point (from the field app)" error={errors.gps} hint={gpsPoint ? undefined : 'Optional. Latitude, longitude ±accuracy.'}>
                {(c) => <input {...c} className={`input ${styles.mono}`} placeholder="34.7342, 70.7618 ±12 m" value={gps} onChange={(e) => setGps(e.target.value)} />}
              </Field>
            </div>
            {gpsKm !== null && (
              <p className={styles.hint}>
                The point is {gpsKm < 10 ? gpsKm.toFixed(1) : Math.round(gpsKm)} km from the {placeName} village centre{district ? `, in ${district.name} district` : ''}. The
                public page shows only the village, never the exact point.
              </p>
            )}
          </fieldset>

          <fieldset className={styles.fieldset} style={{ gap: 12 }}>
            <legend className={styles.legend}>
              <span className={styles.legendN}>02</span>What you gave
            </legend>
            <div className={styles.lines} role="table" aria-label="Items given">
              <div role="row" className={`${styles.lineGrid} ${styles.lineHead}`}>
                <span role="columnheader">Item</span>
                <span role="columnheader" style={{ textAlign: 'end' }}>
                  Quantity
                </span>
                <span role="columnheader">Against promise</span>
                <span role="columnheader">
                  <span className="sr-only">Remove</span>
                </span>
              </div>
              {lines.length === 0 && (
                <div role="row" className={styles.lineRow}>
                  <span role="cell" className={styles.hint} style={{ paddingInlineStart: 10 }}>
                    Add the first item below.
                  </span>
                </div>
              )}
              {lines.map((l, i) => {
                const item = itemByCode.get(l.itemCode);
                const options = pledges.filter((p) => p.itemCode === l.itemCode && (!pcode || p.districtPcode === pcode));
                const qErr = errors[`lines[${i}].quantity`];
                const pErr = errors[`lines[${i}].pledgeId`];
                return (
                  <div role="row" key={l.key} className={`${styles.lineGrid} ${styles.lineRow}`}>
                    <span role="cell" className={styles.lineItem}>
                      {item && <ItemIcon kind={item.icon} size={22} />}
                      <span className={styles.lineName}>
                        <span>{item?.name ?? l.itemCode}</span>
                        <span className={styles.lineCode}>{l.itemCode}</span>
                      </span>
                    </span>
                    <span role="cell">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        className={styles.lineQty}
                        aria-label={`Quantity of ${item?.name ?? l.itemCode}`}
                        aria-invalid={qErr ? true : undefined}
                        aria-describedby={qErr ? `line-${l.key}-err` : undefined}
                        value={l.qty}
                        onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: e.target.value } : x)))}
                      />
                    </span>
                    <span role="cell">
                      <select
                        aria-label={`Linked promise for ${item?.name ?? l.itemCode}`}
                        className={styles.lineSelect}
                        aria-invalid={pErr ? true : undefined}
                        value={l.pledgeId}
                        onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, pledgeId: e.target.value } : x)))}
                      >
                        <option value="">Not promised beforehand</option>
                        {options.map((p) => (
                          <option key={p.id} value={p.id}>
                            Promise {pledgeRef(p.id, p.reference)} · {fmt(p.quantity)} {item ? unitPlural(item.unit, p.quantity) : ''}
                            {p.expectedBy ? `, due ${fmtDayMonth(p.expectedBy)}` : ''}
                          </option>
                        ))}
                      </select>
                    </span>
                    <span role="cell">
                      <button
                        type="button"
                        className={styles.remove}
                        aria-label={`Remove ${item?.name ?? l.itemCode}`}
                        onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                      >
                        ×
                      </button>
                    </span>
                    {(qErr || pErr) && (
                      <span id={`line-${l.key}-err`} className="error-text" style={{ gridColumn: '1 / -1', paddingInlineStart: 10 }}>
                        {qErr ?? pErr}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            {errors.lines && <span className="error-text">{errors.lines}</span>}
            {lines.length < 10 && (
              <div className={styles.addRow}>
                <label htmlFor="d-add" className="sr-only">
                  Item to add
                </label>
                <select id="d-add" className={`select input-36`} style={{ width: 'auto' }} value={addCode} onChange={(e) => setAddCode(e.target.value)}>
                  <option value="">Choose an item</option>
                  {addable.map((i) => (
                    <option key={i.code} value={i.code}>
                      {i.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!addCode}
                  onClick={() => {
                    setLines((ls) => [...ls, { key: newClientId(), itemCode: addCode, qty: '', pledgeId: '' }]);
                    setAddCode('');
                  }}
                >
                  + Add item
                </button>
              </div>
            )}
          </fieldset>

          <fieldset className={styles.fieldset} style={{ gap: 12 }}>
            <legend className={styles.legend}>
              <span className={styles.legendN}>03</span>Who received it (counts only, no names)
            </legend>
            <div className={styles.grid3}>
              <Field id="d-hh" label="Households" error={errors.householdsReached ?? errors['reached.families']}>
                {(c) => <input {...c} type="number" inputMode="numeric" min={1} className={`input ${styles.strongInput}`} value={households} onChange={(e) => setHouseholds(e.target.value)} />}
              </Field>
              <Field id="d-fhh" label="Female-headed households" error={errors['reached.femaleHeadedFamilies']}>
                {(c) => <input {...c} type="number" inputMode="numeric" min={0} className="input" value={femaleHeaded} onChange={(e) => setFemaleHeaded(e.target.value)} />}
              </Field>
              <Field id="d-dis" label="People with a disability" error={errors['reached.peopleWithDisabilities']}>
                {(c) => <input {...c} type="number" inputMode="numeric" min={0} className="input" value={disability} onChange={(e) => setDisability(e.target.value)} />}
              </Field>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className={styles.ages}>
                <caption className="sr-only">People reached by sex and age (optional)</caption>
                <thead>
                  <tr>
                    <th scope="col">People</th>
                    <th scope="col">Under 5</th>
                    <th scope="col">5–17</th>
                    <th scope="col">18–59</th>
                    <th scope="col">60+</th>
                    <th scope="col" className={styles.total}>
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(['female', 'male'] as const).map((sex) => (
                    <tr key={sex}>
                      <th scope="row">{sex === 'female' ? 'Female' : 'Male'}</th>
                      {ages[sex].map((v, i) => (
                        <td key={i}>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            className={styles.smallNum}
                            aria-label={`${sex === 'female' ? 'Female' : 'Male'} ${AGE_BANDS[i]}`}
                            value={v}
                            onChange={(e) => setAge(sex, i, e.target.value)}
                          />
                        </td>
                      ))}
                      <td className={styles.total}>{fmt(sex === 'female' ? femaleTotal : maleTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {people > 0 && hh > 0 && (
              <p className={styles.hint}>
                {fmt(people)} people in {fmt(hh)} households: {(people / hh).toFixed(1)} per household.
                {avg
                  ? Math.abs(people / hh - avg) / avg <= 0.3
                    ? ` The district average is ${avg.toFixed(1)}, so this looks right.`
                    : ` The district average is ${avg.toFixed(1)}. Check the numbers.`
                  : ''}
              </p>
            )}
          </fieldset>

          <fieldset className={styles.fieldset} style={{ gap: 12 }} aria-describedby={errors.files ? 'd-files-error' : undefined}>
            <legend className={styles.legend}>
              <span className={styles.legendN}>04</span>Evidence
            </legend>
            <EvidenceUpload files={files} onChange={setFiles} maxMb={maxUploadMb} />
            {(errors.files || errors.photoUploadIds) && (
              <span id="d-files-error" className="error-text">
                {errors.files ?? errors.photoUploadIds}
              </span>
            )}
          </fieldset>
        </form>

        <aside aria-label="Before you submit" className={styles.aside}>
          <div className={styles.stackSm}>
            <h2 className={styles.h2s}>Verification level</h2>
            <ol className={styles.levels}>
              {[
                [1, 'Self-reported', true],
                [2, 'Photo with GPS and time', photosWithGps],
                [3, 'Signed distribution list', !!signed],
                [4, 'Third-party monitor visit', false],
              ].map(([n, label, met]) => (
                <li key={String(n)} data-met={met ? 'true' : 'false'}>
                  <span className={styles.levelN}>L{String(n)}</span>
                  <span className={styles.levelLabel}>{String(label)}</span>
                  <span className={styles.levelState}>{met ? 'met' : 'not yet'}</span>
                </li>
              ))}
            </ol>
            <p className={styles.hint}>
              {signed
                ? 'With the signed list this entry goes in at level 3.'
                : hasPhoto && !photosWithGps
                  ? 'The photos have no GPS inside the district, so the entry stays at level 1. A signed list takes it to level 3.'
                  : photosWithGps
                    ? 'With a GPS photo this entry goes in at level 2. A signed list takes it to level 3.'
                    : 'Add a GPS photo for level 2 or the signed list for level 3.'}{' '}
              Level 4 needs a third-party monitor visit.
            </p>
          </div>
          {checks.length > 0 && (
            <div className={styles.stackSm}>
              <h2 className={styles.h2s}>Checks</h2>
              <ul className={styles.checks}>
                {checks.map((c) => (
                  <li key={c.text}>
                    <span className={c.ok ? styles.ok : styles.warn} aria-hidden="true">
                      {c.ok ? '✓' : '!'}
                    </span>
                    <span>
                      <span className="sr-only">{c.ok ? 'Passed: ' : 'Check: '}</span>
                      {c.text}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className={styles.stackSm}>
            <h2 className={styles.h2s}>How it will appear in the public ledger</h2>
            <div className={styles.preview}>
              {firstItem ? <ItemIcon kind={firstItem.icon} size={22} /> : <span />}
              <span className={styles.previewText}>
                <span>
                  <strong>{org?.name ?? 'Your organisation'}</strong> delivered <strong>{lineName || '…'}</strong> to {hh ? fmt(hh) : '…'} households in{' '}
                  {placeName ? `${placeName}${district ? `, ${district.name}` : ''}` : '…'}
                </span>
                <span className={styles.previewMeta}>
                  {date ? fmtDate(date) : ''} · {signed ? 'Signed list' : photosWithGps ? 'Photo with GPS' : 'Self-reported'} · L{level}
                </span>
              </span>
            </div>
          </div>
          <div className={styles.stackSm}>
            {duplicate && (
              <div role="alert" className="callout callout-alert">
                <strong>
                  {duplicate.reference ? (
                    <>
                      This looks like{' '}
                      {duplicate.id ? <Link href={`/workspace/ledger/${duplicate.id}`}>{duplicate.reference}</Link> : duplicate.reference}: same
                      village, item and day with almost the same quantity.
                    </>
                  ) : (
                    'This looks like an entry that is already in the ledger.'
                  )}
                </strong>{' '}
                If this is a different delivery, submit it anyway.
                <div style={{ marginTop: 8 }}>
                  <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void submit(duplicate.forApproval, { confirmDuplicate: true })}>
                    It is a different delivery, submit
                  </button>
                </div>
              </div>
            )}
            {merged && (
              <div role="alert" className="callout callout-alert">
                <strong>
                  Coordination merged this village into {merged.name}
                  {merged.code ? ` (${merged.code})` : ''}.
                </strong>{' '}
                Choose {merged.name} under Village, or, if they are different villages, submit as it is and coordination will be asked
                to look again.
                <div style={{ marginTop: 8 }}>
                  <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void submit(merged.forApproval, { confirmDistinctPlace: true })}>
                    They are different villages, submit
                  </button>
                </div>
              </div>
            )}
            <label className={styles.confirm}>
              <input
                type="checkbox"
                className="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                aria-invalid={errors.confirm ? true : undefined}
                aria-describedby={errors.confirm ? 'd-confirm-error' : undefined}
              />
              <span>I confirm these items reached these households and the files hold no names or ID numbers.</span>
            </label>
            {errors.confirm && (
              <span id="d-confirm-error" className="error-text">
                {errors.confirm}
              </span>
            )}
            <button type="button" className="btn btn-primary btn-lg btn-block" disabled={!!busy} aria-busy={busy === 'submit' || undefined} onClick={() => void submit(false)}>
              {busy === 'submit' ? 'Submitting…' : 'Submit to the ledger'}
            </button>
            {!canApproveOwn && (
              <button type="button" className="btn btn-block" disabled={!!busy} aria-busy={busy === 'approval' || undefined} onClick={() => void submit(true)}>
                {busy === 'approval' ? 'Sending…' : 'Send to my manager to approve'}
              </button>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}

function subscribeStorage(cb: () => void): () => void {
  window.addEventListener('storage', cb);
  return () => window.removeEventListener('storage', cb);
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parseDraft(raw: string | null): Draft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Draft;
    return typeof d.clientId === 'string' && Array.isArray(d.lines) ? d : null;
  } catch {
    return null;
  }
}
