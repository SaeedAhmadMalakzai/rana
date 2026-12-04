'use client';
// W13 form. Save draft → POST /emergencies { status: 'draft' } (later saves PATCH the draft);
// Publish → status 'active'. Only contract fields are sent (POST /emergencies, contract v1.1).
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormProblem } from '@/components/forms/FormProblem';
import { useFocusFirstError } from '@/components/forms/useFocusFirstError';
import { ItemIcon } from '@/components/ItemIcon';
import type { EmergencySummary, Hazard, HazardSuggestion, Item, Problem } from '@/lib/api/types';
import { bff, problemFields } from '@/lib/client';
import { fmt, fmtDateTime, kabulToday } from '@/lib/format';
import { distanceKm } from '@/lib/geo';
import { HAZARD_LABEL, ruleText } from '@/lib/labels';
import { hazards } from '@/lib/schemas';
import styles from './declare.module.css';

export type DistrictOption = {
  pcode: string;
  name: string;
  province: string;
  provincePcode: string;
  population: number;
  lon: number | null;
  lat: number | null;
};
export type MapData = { width: number; height: number; shapes: { id: string; d: string; name: string }[]; epicentre: { x: number; y: number } };

type Props = {
  alert: HazardSuggestion | null;
  districts: DistrictOption[];
  leads: { id: string; name: string }[];
  items: Item[];
  map: MapData | null;
};

type Source = 'ocha' | 'model' | 'manual';
const SOURCES: { key: Source; name: string; note: string; label: string }[] = [
  {
    key: 'ocha',
    name: 'OCHA field reports (district totals)',
    note: 'Families affected, homes destroyed and damaged, deaths and injuries per district, entered for each district as the OCHA sub-office reports them.',
    label: 'OCHA field reports',
  },
  {
    key: 'model',
    name: 'Estimate from shaking and population',
    note: 'People exposed to strong shaking (USGS ShakeMap) × share of mud-brick homes. Use only until field figures arrive.',
    label: 'Estimate from USGS ShakeMap exposure',
  },
  {
    key: 'manual',
    name: 'Enter figures by hand',
    note: 'For small events with no OCHA report. Name the source; the figures are shown with it on the public page.',
    label: 'Entered by hand',
  },
];

const FIGURE_FIELDS = [
  ['families', 'Families affected'],
  ['people', 'People affected'],
  ['homesDestroyed', 'Homes destroyed'],
  ['homesDamaged', 'Homes damaged'],
  ['killed', 'Killed'],
  ['injured', 'Injured'],
] as const;
type FigureKey = (typeof FIGURE_FIELDS)[number][0];

const VISIBLE_DISTRICTS = 12;
const PEOPLE_PER_HOME = 7;

function startingNeed(item: Item, f: Record<FigureKey, number>): number | null {
  switch (item.needRule) {
    case 'per_family':
      return f.families * item.needFactor;
    case 'per_person':
      return f.people * item.needFactor;
    case 'per_destroyed_home':
      return f.homesDestroyed * item.needFactor;
    case 'per_damaged_home':
      return f.homesDamaged * item.needFactor;
    case 'per_destroyed_home_person':
      return f.homesDestroyed * PEOPLE_PER_HOME * item.needFactor;
    default:
      return null;
  }
}

export function DeclareForm({ alert, districts, leads, items, map }: Props) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const byPcode = new Map(districts.map((d) => [d.pcode, d]));
  const [alertState, setAlertState] = useState<'new' | 'used' | 'dismissed'>(alert ? 'new' : 'dismissed');
  const [v, setV] = useState({
    hazard: 'earthquake' as Hazard,
    title: '',
    startedOn: '',
    magnitude: '',
    glide: '',
    usgsId: '',
    leadOrgId: leads[0]?.id ?? '',
  });
  const [epicentre, setEpicentre] = useState<{ lon: number; lat: number } | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [tool, setTool] = useState<'click' | 'radius'>('click');
  const [radius, setRadius] = useState('60');
  const [suggested, setSuggested] = useState<number | null>(null);
  const [addText, setAddText] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [source, setSource] = useState<Source>('ocha');
  const [figures, setFigures] = useState<Record<FigureKey, string>>({ families: '', people: '', homesDestroyed: '', homesDamaged: '', killed: '', injured: '' });
  const [figureSource, setFigureSource] = useState('');
  const [tracked, setTracked] = useState<string[]>(items.filter((i) => i.inGrid && i.needRule !== 'service').map((i) => i.code));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<null | 'draft' | 'publish'>(null);
  const [draft, setDraft] = useState<EmergencySummary | null>(null);
  const [saved, setSaved] = useState('');
  const [attempt, setAttempt] = useState(0);
  useFocusFirstError(formRef, attempt);

  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));

  function applyAlert() {
    if (!alert) return;
    const centre = { lon: alert.lon, lat: alert.lat };
    const quake = alert.source === 'usgs' || /earthquake/i.test(alert.title);
    // W13 pre-chooses the shaken districts. The feeds carry no shaking-intensity map, so the
    // suggestion is a radius that roughly matches MMI V for the magnitude; the coordinator adjusts it.
    const km = quake && alert.magnitude != null ? suggestedRadiusKm(alert.magnitude) : null;
    const near = km
      ? districts.filter((d) => d.lon != null && d.lat != null && distanceKm({ lon: d.lon, lat: d.lat }, centre) <= km)
      : [];
    const provinces = [...new Set(near.map((d) => d.province))].slice(0, 2);
    setV((x) => ({
      ...x,
      hazard: quake ? 'earthquake' : x.hazard,
      title: x.title || (quake && provinces.length ? `${provinces.join('–')} earthquake` : x.title),
      startedOn: kabulToday(alert.at),
      magnitude: alert.magnitude != null ? String(alert.magnitude) : x.magnitude,
      glide: alert.glide ?? x.glide,
      usgsId: alert.source === 'usgs' ? alert.id : x.usgsId,
    }));
    setEpicentre(centre);
    if (km && near.length && chosen.length === 0) {
      setRadius(String(km));
      setChosen(near.map((d) => d.pcode));
      setSuggested(km);
    }
    setAlertState('used');
  }

  function toggle(pcode: string) {
    setChosen((c) => (c.includes(pcode) ? c.filter((x) => x !== pcode) : [...c, pcode]));
  }

  function chooseRadius() {
    const centre = epicentre ?? (alert ? { lon: alert.lon, lat: alert.lat } : null);
    const km = Number(radius);
    if (!centre || !Number.isFinite(km) || km <= 0) {
      setErrors((e) => ({ ...e, radius: centre ? 'Enter a distance in kilometres' : 'Use the alert first: the radius needs an epicentre' }));
      return;
    }
    const near = districts.filter((d) => d.lon != null && d.lat != null && distanceKm({ lon: d.lon, lat: d.lat }, centre) <= km).map((d) => d.pcode);
    setChosen((c) => [...new Set([...c, ...near])]);
    setErrors((e) => ({ ...e, radius: '' }));
  }

  function addDistrict() {
    const t = addText.trim().toLowerCase();
    const hit = districts.find((d) => `${d.name} (${d.province})`.toLowerCase() === t) ?? districts.find((d) => d.name.toLowerCase() === t || d.pcode.toLowerCase() === t);
    if (!hit) {
      setErrors((e) => ({ ...e, add: 'Choose a district from the list' }));
      return;
    }
    setChosen((c) => (c.includes(hit.pcode) ? c : [...c, hit.pcode]));
    setAddText('');
    setErrors((e) => ({ ...e, add: '' }));
  }

  const figureNumbers = Object.fromEntries(FIGURE_FIELDS.map(([k]) => [k, Number(figures[k] || 0)])) as Record<FigureKey, number>;
  const chosenRows = chosen.map((p) => byPcode.get(p)).filter((d): d is DistrictOption => !!d);
  const visibleRows = showAll ? chosenRows : chosenRows.slice(0, VISIBLE_DISTRICTS);
  const population = chosenRows.reduce((s, d) => s + d.population, 0);

  function validate(): Record<string, string> {
    const e: Record<string, string> = {};
    if (v.title.trim().length < 3) e.title = 'Enter the public name';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.startedOn)) e.startedOn = 'Enter the start date';
    if (v.magnitude.trim() && !(Number(v.magnitude) >= 0 && Number(v.magnitude) <= 10)) e.magnitude = 'Enter a magnitude from 0 to 10';
    if (chosen.length === 0) e.districtPcodes = 'Choose at least one district';
    if (tracked.length === 0) e.trackedItems = 'Track at least one item';
    if (source === 'manual') {
      for (const [k] of FIGURE_FIELDS) if (figures[k] !== '' && !/^\d+$/.test(figures[k])) e[`figures.${k}`] = 'Whole numbers only';
      if (figureSource.trim().length < 2) e['figures.source'] = 'Name the source of these figures';
    }
    return e;
  }

  async function save(status: 'draft' | 'active') {
    if (busy) return;
    const e = validate();
    setErrors(e);
    if (Object.values(e).some(Boolean)) {
      setProblem(null);
      setAttempt((a) => a + 1);
      return;
    }
    const body = {
      title: v.title.trim(),
      hazard: v.hazard,
      startedOn: v.startedOn,
      glide: v.glide.trim() || null,
      usgsId: v.usgsId.trim() || null,
      description: '',
      districtPcodes: chosen,
      epicentre,
      magnitude: v.magnitude.trim() ? Number(v.magnitude) : null,
      leadOrgId: v.leadOrgId || null,
      damageSource: SOURCES.find((s) => s.key === source)?.label ?? null,
      trackedItems: tracked,
      figures: source === 'manual' ? { ...figureNumbers, source: figureSource.trim() } : null,
      status,
    };
    setBusy(status === 'draft' ? 'draft' : 'publish');
    setProblem(null);
    const res = draft
      ? await bff<EmergencySummary>(`/emergencies/${encodeURIComponent(draft.slug)}`, { method: 'PATCH', body })
      : await bff<EmergencySummary>('/emergencies', { method: 'POST', body });
    setBusy(null);
    if (!res.ok) {
      setErrors(problemFields(res.problem));
      setProblem(res.problem);
      setAttempt((a) => a + 1);
      return;
    }
    if (status === 'active') {
      router.push(`/emergencies/${encodeURIComponent(res.data.slug)}`);
      return;
    }
    setDraft(res.data);
    setSaved(`Draft saved. Only coordinators can see it until you publish.`);
  }

  return (
    <form method="post" ref={formRef} className={styles.page} onSubmit={(e) => e.preventDefault()} noValidate>
      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <span className={styles.crumbs}>Coordination / Emergencies / New</span>
          <h1 className={styles.h1}>Declare an emergency</h1>
          <p className={styles.lead}>
            Once published, the emergency gets a public page, the baseline of every chosen district is copied in, and organisations can start pledging
            and reporting against it.
          </p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={`btn ${styles.btn40}`} disabled={busy !== null} onClick={() => void save('draft')}>
            {busy === 'draft' ? 'Saving…' : 'Save draft'}
          </button>
          <button type="button" className={`btn btn-primary ${styles.btn40}`} disabled={busy !== null} onClick={() => void save('active')}>
            {busy === 'publish' ? 'Publishing…' : 'Publish emergency'}
          </button>
        </div>
      </div>
      <p role="status" className={styles.saved}>
        {saved}
      </p>

      {alert && alertState !== 'dismissed' && (
        <section aria-label="Suggested from hazard feeds" className={styles.alert}>
          <span className={styles.alertTag}>
            <span className={styles.alertDot} aria-hidden="true" />
            New alert
          </span>
          <div className={styles.alertText}>
            <span className={styles.alertTitle}>
              {alert.source.toUpperCase()}: {alert.title}
            </span>
            <span className={styles.alertMeta}>
              {fmtDateTime(alert.at)} Kabul · {alert.lat.toFixed(3)} N, {alert.lon.toFixed(3)} E · <span className="mono">{alert.id}</span>
              {alert.glide ? (
                <>
                  {' '}
                  · GLIDE <span className="mono">{alert.glide}</span>
                </>
              ) : null}
            </span>
          </div>
          <div className={styles.alertButtons}>
            <button type="button" className="btn btn-sm" onClick={() => setAlertState('dismissed')}>
              Dismiss
            </button>
            <button type="button" className={`btn btn-sm ${styles.useAlert}`} onClick={applyAlert} aria-pressed={alertState === 'used'}>
              {alertState === 'used' ? 'Filled in from this alert ✓' : 'Fill in from this alert'}
            </button>
          </div>
        </section>
      )}

      <section className={styles.step} aria-labelledby="s1">
        <span className={styles.stepN}>01</span>
        <div className={styles.stepBody}>
          <h2 id="s1" className={styles.h2}>
            What happened
          </h2>
          <div className={styles.grid3}>
            <Field id="em-hazard" label="Hazard" error={errors.hazard}>
              {(c) => (
                <select {...c} className="select input-40" value={v.hazard} onChange={(e) => set('hazard', e.target.value as Hazard)}>
                  {hazards.map((h) => (
                    <option key={h} value={h}>
                      {HAZARD_LABEL[h]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field id="em-title" label="Name shown to the public" error={errors.title}>
              {(c) => <input {...c} className="input input-40" maxLength={160} value={v.title} onChange={(e) => set('title', e.target.value)} />}
            </Field>
            <Field id="em-start" label="Started (Kabul date)" error={errors.startedOn}>
              {(c) => <input {...c} type="date" className="input input-40" value={v.startedOn} onChange={(e) => set('startedOn', e.target.value)} />}
            </Field>
            <Field id="em-mag" label="Magnitude" error={errors.magnitude}>
              {(c) => <input {...c} className="input input-40" inputMode="decimal" value={v.magnitude} onChange={(e) => set('magnitude', e.target.value)} />}
            </Field>
            <Field id="em-glide" label="GLIDE number" error={errors.glide}>
              {(c) => <input {...c} className="input input-40 mono" dir="ltr" maxLength={40} value={v.glide} onChange={(e) => set('glide', e.target.value)} />}
            </Field>
            <Field id="em-lead" label="Lead coordination body" error={errors.leadOrgId}>
              {(c) => (
                <select {...c} className="select input-40" value={v.leadOrgId} onChange={(e) => set('leadOrgId', e.target.value)}>
                  <option value="">National</option>
                  {leads.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </div>
      </section>

      <section className={`${styles.step} ${styles.stepRuled}`} aria-labelledby="s2">
        <span className={styles.stepN}>02</span>
        <div className={styles.stepBody}>
          <div className={styles.stepHead}>
            <h2 id="s2" className={styles.h2}>
              Where
            </h2>
            <span className={styles.note}>
              {chosen.length} {chosen.length === 1 ? 'district' : 'districts'} chosen · baseline copied from the district population figures
            </span>
          </div>
          <div className={styles.whereCols}>
            <div className={styles.mapCol}>
              <div role="group" aria-label="Map tool" className="pill-group">
                <button type="button" className="pill" aria-pressed={tool === 'click'} onClick={() => setTool('click')}>
                  Click districts
                </button>
                <button type="button" className="pill" aria-pressed={tool === 'radius'} onClick={() => setTool('radius')}>
                  Radius from epicentre
                </button>
              </div>
              {tool === 'radius' && (
                <div className={styles.radiusRow}>
                  <Field id="em-radius" label="Distance (km)" error={errors.radius || undefined}>
                    {(c) => <input {...c} className="input input-36" inputMode="numeric" value={radius} onChange={(e) => setRadius(e.target.value)} />}
                  </Field>
                  <button type="button" className="btn btn-sm" onClick={chooseRadius}>
                    Choose districts within
                  </button>
                </div>
              )}
              {map ? (
                <>
                  {/* Mouse shortcut only: the district list beside the map is the accessible way to choose. */}
                  <svg viewBox={`0 0 ${map.width} ${map.height}`} className={styles.map} role="img" aria-label={`Map of the area around the alert; ${chosen.length} districts chosen`}>
                    {map.shapes.map((s) => (
                      <path
                        key={s.id}
                        d={s.d}
                        className={chosen.includes(s.id) ? styles.shapeOn : styles.shape}
                        onClick={tool === 'click' ? () => toggle(s.id) : undefined}
                      >
                        <title>{s.name}</title>
                      </path>
                    ))}
                    {epicentre && <circle cx={map.epicentre.x} cy={map.epicentre.y} r={6} className={styles.epicentre} />}
                  </svg>
                  <span className={styles.note}>
                    Shaded: chosen. Dot: epicentre from the alert.
                    {suggested ? ` Suggested: districts within ${suggested} km, about the area shaken at intensity V or more for this magnitude.` : ''} Click a
                    district to add or remove it.
                  </span>
                </>
              ) : (
                <p className={styles.note}>The map shows the area around a hazard-feed alert. Without one, choose districts from the list.</p>
              )}
            </div>
            <div className={styles.listCol}>
              <div className={styles.addRow}>
                <Field id="em-add" label="Add a district" error={errors.add || undefined}>
                  {(c) => (
                    <>
                      <input
                        {...c}
                        className="input input-36"
                        list="em-districts"
                        value={addText}
                        onChange={(e) => setAddText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addDistrict();
                          }
                        }}
                      />
                      <datalist id="em-districts">
                        {districts.map((d) => (
                          <option key={d.pcode} value={`${d.name} (${d.province})`} />
                        ))}
                      </datalist>
                    </>
                  )}
                </Field>
                <button type="button" className="btn btn-sm" onClick={addDistrict}>
                  Add
                </button>
              </div>
              <div
                className={styles.tableWrap}
                id="em-districtPcodes"
                tabIndex={0}
                role="region"
                aria-label="Affected districts, scrolls sideways"
                aria-describedby={errors.districtPcodes ? 'em-districtPcodes-error' : undefined}
              >
                <table className={styles.districts}>
                  <caption className="sr-only">Chosen districts</caption>
                  <thead>
                    <tr className={`${styles.dGrid} ${styles.dHead}`}>
                      <td />
                      <th scope="col">District</th>
                      <th scope="col">Province</th>
                      <th scope="col">P-code</th>
                      <th scope="col" className={styles.num}>
                        Population
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {chosenRows.length === 0 && (
                      <tr className={styles.dEmpty}>
                        <td colSpan={5}>No district chosen yet.</td>
                      </tr>
                    )}
                    {visibleRows.map((d) => (
                      <tr key={d.pcode} className={`${styles.dGrid} ${styles.dRow}`}>
                        <td>
                          <input type="checkbox" checked aria-label={`Keep ${d.name}`} onChange={() => toggle(d.pcode)} />
                        </td>
                        <th scope="row">{d.name}</th>
                        <td className={styles.graphite}>{d.province}</td>
                        <td className="mono">{d.pcode}</td>
                        <td className={styles.num}>{fmt(d.population)}</td>
                      </tr>
                    ))}
                  </tbody>
                  {chosenRows.length > 0 && (
                    <tfoot>
                      <tr className={`${styles.dGrid} ${styles.dTotal}`}>
                        <td />
                        <th scope="row">
                          {chosenRows.length} {chosenRows.length === 1 ? 'district' : 'districts'}
                        </th>
                        <td />
                        <td />
                        <td className={styles.num}>{fmt(population)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              {errors.districtPcodes && (
                <span id="em-districtPcodes-error" className="error-text">
                  {errors.districtPcodes}
                </span>
              )}
              {chosenRows.length > VISIBLE_DISTRICTS && (
                <button type="button" className="btn btn-sm" onClick={() => setShowAll((s) => !s)} aria-expanded={showAll}>
                  {showAll ? 'Show fewer' : `Show ${chosenRows.length - VISIBLE_DISTRICTS} more chosen districts`}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className={`${styles.step} ${styles.stepRuled}`} aria-labelledby="s3">
        <span className={styles.stepN}>03</span>
        <div className={styles.stepBody}>
          <h2 id="s3" className={styles.h2}>
            First damage figures
          </h2>
          <p className={styles.text}>
            Need is calculated from these figures until a needs assessment replaces them. Each source stays attached to the number it produced.
          </p>
          <fieldset className={styles.sources}>
            <legend className="sr-only">Source of the first figures</legend>
            {SOURCES.map((s) => (
              <label key={s.key} className={styles.source}>
                <input type="radio" name="damage-source" checked={source === s.key} onChange={() => setSource(s.key)} />
                <span className={styles.sourceText}>
                  <span className={styles.sourceName}>{s.name}</span>
                  <span className={styles.sourceNote}>{s.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {source === 'manual' && (
            <div className={styles.grid3}>
              {FIGURE_FIELDS.map(([k, label]) => (
                <Field key={k} id={`em-figures.${k}`} label={label} error={errors[`figures.${k}`]}>
                  {(c) => <input {...c} className="input input-40" inputMode="numeric" value={figures[k]} onChange={(e) => setFigures((f) => ({ ...f, [k]: e.target.value }))} />}
                </Field>
              ))}
              <Field id="em-figures.source" label="Source of these figures" error={errors['figures.source']}>
                {(c) => <input {...c} className="input input-40" maxLength={300} value={figureSource} onChange={(e) => setFigureSource(e.target.value)} />}
              </Field>
            </div>
          )}
        </div>
      </section>

      <section className={`${styles.step} ${styles.stepRuled}`} aria-labelledby="s4">
        <span className={styles.stepN}>04</span>
        <div className={styles.stepBody}>
          <h2 id="s4" className={styles.h2}>
            Items tracked and how need is counted
          </h2>
          <div
            className={styles.tableWrap}
            id="em-trackedItems"
            tabIndex={0}
            role="region"
            aria-label="Items tracked, scrolls sideways"
            aria-describedby={errors.trackedItems ? 'em-trackedItems-error' : undefined}
          >
            <table className={styles.items}>
              <caption className="sr-only">Items tracked</caption>
              <thead>
                <tr className={`${styles.iGrid} ${styles.dHead}`}>
                  <td />
                  <th scope="col">Item</th>
                  <th scope="col">Need rule</th>
                  <th scope="col" className={styles.num}>
                    Starting need
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => {
                  const on = tracked.includes(i.code);
                  const need = source === 'manual' ? startingNeed(i, figureNumbers) : null;
                  return (
                    <tr key={i.code} className={`${styles.iGrid} ${styles.dRow}`}>
                      <td>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={i.needRule === 'service'}
                          aria-label={`Track ${i.name}`}
                          onChange={() => setTracked((t) => (on ? t.filter((x) => x !== i.code) : [...t, i.code]))}
                        />
                      </td>
                      <th scope="row" className={styles.itemName}>
                        <ItemIcon kind={i.icon} size={20} />
                        {i.name}
                      </th>
                      <td className={styles.graphite}>{ruleText(i)}</td>
                      <td className={`${styles.num} ${on ? styles.strong : styles.slate}`}>
                        {i.needRule === 'service' ? 'not counted' : need != null ? fmt(need) : 'from the figures'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {errors.trackedItems && (
            <span id="em-trackedItems-error" className="error-text">
              {errors.trackedItems}
            </span>
          )}
        </div>
      </section>

      <section className={`${styles.step} ${styles.stepRuled}`} aria-labelledby="s5">
        <span className={styles.stepN}>05</span>
        <div className={styles.stepBody}>
          <div className={styles.stepHead}>
            <h2 id="s5" className={styles.h2}>
              Publish
            </h2>
            <span className={styles.note}>The public page goes live when you publish. Organisations working in the chosen provinces are notified.</span>
          </div>
          <FormProblem problem={problem && !problem.errors?.length ? problem : null} />
          <div className={styles.actions}>
            <button type="button" className={`btn ${styles.btn40}`} disabled={busy !== null} onClick={() => void save('draft')}>
              {busy === 'draft' ? 'Saving…' : 'Save draft'}
            </button>
            <button type="button" className={`btn btn-primary ${styles.btn40}`} disabled={busy !== null} onClick={() => void save('active')}>
              {busy === 'publish' ? 'Publishing…' : 'Publish emergency'}
            </button>
          </div>
        </div>
      </section>
    </form>
  );
}

/**
 * Rough radius (km) of MMI V shaking for a shallow earthquake: 25 km at M5, 63 km at M6,
 * 158 km at M7. Only a starting suggestion for the district list.
 */
function suggestedRadiusKm(magnitude: number): number {
  return Math.max(10, Math.round(10 ** (0.4 * magnitude - 0.6)));
}
