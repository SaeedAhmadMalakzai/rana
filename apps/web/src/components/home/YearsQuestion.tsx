'use client';
// "How many disasters hit each year, and how many people died?" (direction B home, 3 Dec 2026).
// Three views of the same records: Chart, Map and Table. The chart is a mirror: disasters recorded
// above the line, by hazard; below it, the reflection: people killed or homes destroyed. Picking a year
// writes one plain sentence under the chart. The map shades the 34 provinces by one measure. A homes
// column the source left empty reads "not reported", never 0.
//
// Motion (3 Dec 2026), one idea from the name: Rana is light. The chosen year stands in a band of light
// that glides to the next year you pick. The first time the chart is reached the years rise from the
// line in order, 2012 first, and their reflections follow. The map lights up the way the sun does,
// from the east. None of it plays for anyone who has turned motion off.
import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useDrawOnView } from '@/components/motion/useDrawOnView';
import { fmt } from '@/lib/format';
import { classBreaks, classOf, legendLabels, ordinal, sunriseDelay, type HazardTotals, type YearRow } from '@/lib/home';
import styles from './YearsQuestion.module.css';

export const FLOOD_COLOUR = '#0096C7';
export const QUAKE_COLOUR = '#3D4450';
export const OTHER_COLOUR = '#A9B1BB';
const KILLED_COLOUR = '#0F1217';
const HOMES_COLOUR = '#7A8390';
/** One blue scale for every map measure, lightest first. */
const SCALE = ['#E6EBFF', '#BCC9FF', '#8AA1FF', '#5274F0', '#2241C4'];
const NONE = '#E9ECF0';

const UP_PX = 168;
const DOWN_PX = 118;

export interface MapProvince {
  pcode: string;
  name: string;
  d: string;
  /** Place across the map, for the sunrise. */
  x: number;
  incidents: number;
  killed: number;
  homes: number;
  peopleInNeed: number | null;
}

interface Props {
  rows: YearRow[];
  totals: HazardTotals;
  notes: Record<number, string>;
  defaultYear: number;
  needsYear: number | null;
  map: { width: number; height: number; provinces: MapProvince[] } | null;
  defaultProvince: string;
  fromYear: number;
  source: string;
  csvHref: string;
}

type Tab = 'chart' | 'map' | 'table';
type Below = 'killed' | 'homes';
type Measure = 'incidents' | 'killed' | 'homes';
const TABS: { id: Tab; label: string }[] = [
  { id: 'chart', label: 'Chart' },
  { id: 'map', label: 'Map' },
  { id: 'table', label: 'Table' },
];
const MEASURE_LABEL: Record<Measure, string> = { incidents: 'disasters recorded', killed: 'people killed', homes: 'homes destroyed' };

const nr = (v: number | null) => (v === null ? 'not reported' : fmt(v));
/** How long the map's sunrise takes to cross the country, east to west. */
const SUNRISE_MS = 520;

export function YearsQuestion({ rows, totals, notes, defaultYear, needsYear, map, defaultProvince, fromYear, source, csvHref }: Props) {
  const [tab, setTab] = useState<Tab>('chart');
  const [below, setBelow] = useState<Below>('killed');
  const [show, setShow] = useState({ flood: true, earthquake: true, other: true });
  const [year, setYear] = useState(defaultYear);
  const [measure, setMeasure] = useState<Measure>('incidents');
  const [prov, setProv] = useState(defaultProvince);
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<HTMLDivElement | null>(null);
  const [drawRef, draw] = useDrawOnView<HTMLDivElement>();
  const setChartEl = useCallback(
    (el: HTMLDivElement | null) => {
      chartRef.current = el;
      drawRef(el);
    },
    [drawRef],
  );
  const uid = useId();

  // The underline slides to the chosen tab. It is placed from the tabs' measured size, written straight to
  // the element; until then the chosen tab keeps its own underline.
  useEffect(() => {
    const wrap = tabsRef.current;
    if (!wrap) return;
    const place = () => {
      const active = tabRefs.current[TABS.findIndex((t) => t.id === tab)];
      if (!active) return;
      wrap.style.setProperty('--tab-x', `${active.offsetLeft}px`);
      wrap.style.setProperty('--tab-w', `${active.offsetWidth}px`);
      wrap.dataset.measured = 'yes';
    };
    place();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    ro?.observe(wrap);
    document.fonts?.ready.then(place).catch(() => {});
    return () => ro?.disconnect();
  }, [tab]);

  // On a phone the years scroll sideways. Open the chart with the chosen year (the last full one) in view,
  // not at 2012 with the year the sentence below describes out of sight.
  useEffect(() => {
    const box = chartRef.current;
    const col = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !col || box.scrollWidth <= box.clientWidth) return;
    const end = col.offsetLeft + col.offsetWidth;
    if (end > box.scrollLeft + box.clientWidth) box.scrollLeft = end - box.clientWidth + 24;
  }, [tab]);

  const maxUp = Math.max(1, ...rows.map((r) => r.flood + r.earthquake + r.other));
  const maxDown = Math.max(1, ...rows.map((r) => (below === 'killed' ? r.killed : (r.homes ?? 0))));
  const picked = rows.find((r) => r.year === year) ?? rows[rows.length - 1];

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + TABS.length) % TABS.length;
    const t = TABS[next];
    if (!t) return;
    setTab(t.id);
    tabRefs.current[next]?.focus();
  }

  async function copyLink() {
    const url = `${window.location.origin}${window.location.pathname}#q-years`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
    window.setTimeout(() => setCopied('no'), 3000);
  }

  if (!picked) return null;

  const hazards = [
    { id: 'flood' as const, label: 'Floods', colour: FLOOD_COLOUR, total: totals.flood },
    { id: 'earthquake' as const, label: 'Earthquakes', colour: QUAKE_COLOUR, total: totals.earthquake },
    { id: 'other' as const, label: 'Cold, avalanche, storm, other', colour: OTHER_COLOUR, total: totals.other },
  ];

  return (
    <div className={styles.block}>
      <div className={styles.controls}>
        <div className={styles.tabsWrap} ref={tabsRef}>
        <div role="tablist" aria-label="View" className={styles.tabs}>
          {TABS.map((t, i) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${uid}-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`${uid}-panel`}
              tabIndex={tab === t.id ? 0 : -1}
              className={styles.tab}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className={styles.tabBar} aria-hidden="true" />
        </div>
        {tab === 'chart' && (
          <div className={styles.toggles}>
            {hazards.map((h) => (
              <button
                key={h.id}
                type="button"
                className={styles.toggle}
                aria-pressed={show[h.id]}
                onClick={() => setShow((s) => ({ ...s, [h.id]: !s[h.id] }))}
              >
                <span className={styles.swatch} style={{ borderColor: h.colour, background: show[h.id] ? h.colour : '#FFFFFF' }} aria-hidden="true" />
                {h.label} <span className={styles.muted}>{fmt(h.total)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-tab-${tab}`}>
        {tab === 'chart' && (
          <>
            <div className={styles.below}>
              <span>Above the line: disasters recorded. Below the line, its reflection:</span>
              <span className={styles.segs}>
                {(['killed', 'homes'] as const).map((b) => (
                  <button key={b} type="button" className={styles.seg} aria-pressed={below === b} onClick={() => setBelow(b)}>
                    {b === 'killed' ? 'People killed' : 'Homes destroyed'}
                  </button>
                ))}
              </span>
            </div>
            <div className={styles.scroll} ref={setChartEl} data-draw={draw}>
              <div className={styles.columns}>
                <span
                  className={styles.light}
                  aria-hidden="true"
                  style={{ '--i': Math.max(0, rows.indexOf(picked)), '--n': rows.length } as CSSProperties}
                />
                {rows.map((r, i) => {
                  const f = show.flood ? r.flood : 0;
                  const q = show.earthquake ? r.earthquake : 0;
                  const o = show.other ? r.other : 0;
                  const total = f + q + o;
                  const down = below === 'killed' ? r.killed : r.homes;
                  const downPx = down === null ? 0 : Math.max(down > 0 ? 2 : 0, Math.round((down / maxDown) * DOWN_PX));
                  const sel = r.year === year;
                  const downWords = below === 'killed' ? 'people killed' : 'homes destroyed';
                  return (
                    <button
                      key={r.year}
                      type="button"
                      className={styles.col}
                      aria-pressed={sel}
                      onClick={() => setYear(r.year)}
                      style={{ '--i': i } as CSSProperties}
                    >
                      {/* Screen readers read this sentence as the column's name. The drawn figures and "’12" are
                          hidden from them, so nothing visible is left out of the name (WCAG 2.5.3). */}
                      <span className="sr-only">{`${r.year}: ${fmt(total)} disasters, ${down === null ? `${downWords} not reported` : `${fmt(down)} ${downWords}`}`}</span>
                      <span className={styles.up} aria-hidden="true">
                        <span className={styles.label}>{fmt(total)}</span>
                        <span className={styles.stack}>
                          <span className={styles.seg1} style={{ height: Math.round((o / maxUp) * UP_PX), background: OTHER_COLOUR }} />
                          <span className={styles.seg1} style={{ height: Math.round((q / maxUp) * UP_PX), background: QUAKE_COLOUR }} />
                          <span className={styles.seg1} style={{ height: Math.round((f / maxUp) * UP_PX), background: FLOOD_COLOUR }} />
                        </span>
                      </span>
                      <span className={styles.year} aria-hidden="true">’{String(r.year).slice(2)}</span>
                      <span className={styles.down} aria-hidden="true">
                        <span className={styles.stack}>
                          <span className={styles.seg1} style={{ height: downPx, background: below === 'killed' ? KILLED_COLOUR : HOMES_COLOUR }} />
                        </span>
                        <span className={`${styles.label} ${down === null ? styles.unreported : ''}`}>{down === null ? 'not reported' : fmt(down)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            {/* The live region stays put so screen readers hear each change; only the words inside are swapped. */}
            <p className={styles.detail} aria-live="polite">
              <span key={picked.year} className={styles.detailText}>
                <strong>{picked.year}.</strong> {fmt(picked.flood + picked.earthquake + picked.other)} disasters: {fmt(picked.flood)} floods,{' '}
                {fmt(picked.earthquake)} earthquakes, {fmt(picked.other)} other. {fmt(picked.killed)} people killed.{' '}
                {picked.homes === null ? 'Homes destroyed not reported.' : `${fmt(picked.homes)} homes destroyed.`}{' '}
                {notes[picked.year] && <span className={styles.muted}>{notes[picked.year]}</span>}
              </span>
            </p>
          </>
        )}

        {tab === 'map' &&
          (map ? (
            <ProvinceMap map={map} measure={measure} setMeasure={setMeasure} prov={prov} setProv={setProv} fromYear={fromYear} needsYear={needsYear} />
          ) : (
            <p className={styles.detail}>The province map is not available right now. The table has the same figures.</p>
          ))}

        {tab === 'table' && (
          <div className={styles.scroll} tabIndex={0} role="region" aria-label="Table of disasters per year, scrolls sideways">
            <table className={styles.table}>
              <caption>Disasters, deaths and homes destroyed per year, OCHA incident records</caption>
              <thead>
                <tr>
                  <th scope="col">Year</th>
                  <th scope="col">Disasters</th>
                  <th scope="col">Floods</th>
                  <th scope="col">Earthquakes</th>
                  <th scope="col">Other</th>
                  <th scope="col">People killed</th>
                  <th scope="col">Homes destroyed</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.year}>
                    <th scope="row">{r.year}</th>
                    <td>{fmt(r.flood + r.earthquake + r.other)}</td>
                    <td>{fmt(r.flood)}</td>
                    <td>{fmt(r.earthquake)}</td>
                    <td>{fmt(r.other)}</td>
                    <td>{fmt(r.killed)}</td>
                    <td className={r.homes === null ? styles.unreported : undefined}>{nr(r.homes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className={styles.foot}>
        <span>{source}</span>
        <span className={styles.footLinks}>
          <a href={csvHref} download>
            Download CSV
          </a>
          <button type="button" className={styles.linkButton} onClick={copyLink}>
            {copied === 'yes' ? 'Link copied' : copied === 'failed' ? 'Copy it from the address bar' : 'Copy link'}
          </button>
        </span>
      </div>
    </div>
  );
}

function ProvinceMap({
  map,
  measure,
  setMeasure,
  prov,
  setProv,
  fromYear,
  needsYear,
}: {
  map: NonNullable<Props['map']>;
  measure: Measure;
  setMeasure: (m: Measure) => void;
  prov: string;
  setProv: (p: string) => void;
  fromYear: number;
  needsYear: number | null;
}) {
  const selectId = useId();
  // Dark until the first frame after the map appears, so the sunrise has something to light.
  const [lit, setLit] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setLit(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const xs = map.provinces.map((p) => p.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const values = map.provinces.map((p) => p[measure]);
  const breaks = classBreaks(values);
  const labels = legendLabels(breaks);
  const sel = map.provinces.find((p) => p.pcode === prov) ?? map.provinces[0];
  if (!sel) return null;
  const rank = [...map.provinces].sort((a, b) => b[measure] - a[measure]).findIndex((p) => p.pcode === sel.pcode) + 1;
  const sorted = [...map.provinces].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className={styles.mapRow}>
      <div className={styles.mapCol}>
        <div className={styles.below}>
          <span>Shade provinces by</span>
          <span className={styles.segs}>
            {(Object.keys(MEASURE_LABEL) as Measure[]).map((m) => (
              <button key={m} type="button" className={styles.seg} aria-pressed={measure === m} onClick={() => setMeasure(m)}>
                {m === 'incidents' ? 'Disasters' : m === 'killed' ? 'People killed' : 'Homes destroyed'}
              </button>
            ))}
          </span>
        </div>
        <svg
          viewBox={`0 0 ${map.width} ${map.height}`}
          className={styles.map}
          role="img"
          aria-label={`Map of Afghanistan's 34 provinces, shaded by ${MEASURE_LABEL[measure]} since ${fromYear}. ${sel.name} is selected.`}
        >
          {map.provinces.map((p) => {
            const c = classOf(p[measure], breaks);
            return (
              <path
                key={p.pcode}
                d={p.d}
                fill={!lit || c < 0 ? NONE : SCALE[c]}
                stroke="#FFFFFF"
                strokeWidth={0.8}
                className={styles.province}
                style={{ '--sun': `${sunriseDelay(p.x, minX, maxX, SUNRISE_MS)}ms` } as CSSProperties}
                onClick={() => setProv(p.pcode)}
              >
                <title>{`${p.name}: ${fmt(p[measure])} ${MEASURE_LABEL[measure]}`}</title>
              </path>
            );
          })}
          <path d={sel.d} fill="none" stroke="#0F1217" strokeWidth={2.4} strokeLinejoin="round" pointerEvents="none" />
        </svg>
        <p className={styles.legendText}>
          Provinces shaded by {MEASURE_LABEL[measure]}, {fromYear} to now. Darker is more.
        </p>
        <div className={styles.legend}>
          {labels.map((t, i) => (
            <span key={t}>
              <span className={styles.legendSwatch} style={{ background: SCALE[i] }} aria-hidden="true" />
              {t}
            </span>
          ))}
        </div>
      </div>
      <div className={styles.side}>
        <label htmlFor={selectId} className={styles.selectLabel}>
          Province
        </label>
        <select id={selectId} className={styles.select} value={sel.pcode} onChange={(e) => setProv(e.target.value)}>
          {sorted.map((p) => (
            <option key={p.pcode} value={p.pcode}>
              {p.name}
            </option>
          ))}
        </select>
        <h3 className={styles.provName}>{sel.name}</h3>
        <p className={styles.muted}>
          {ordinal(rank)} of {map.provinces.length} provinces by {MEASURE_LABEL[measure]}
        </p>
        <dl className={styles.facts}>
          <div>
            <dt>Disasters since {fromYear}</dt>
            <dd>{fmt(sel.incidents)}</dd>
          </div>
          <div>
            <dt>People killed</dt>
            <dd>{fmt(sel.killed)}</dd>
          </div>
          <div>
            <dt>Homes destroyed</dt>
            <dd>{fmt(sel.homes)}</dd>
          </div>
          {needsYear && (
            <div>
              <dt>People in need, {needsYear}</dt>
              <dd>{sel.peopleInNeed === null ? 'no figure' : fmt(sel.peopleInNeed)}</dd>
            </div>
          )}
        </dl>
        <Link href={`/places#${sel.pcode}`} className={styles.open}>
          Open {sel.name}
        </Link>
      </div>
    </div>
  );
}
