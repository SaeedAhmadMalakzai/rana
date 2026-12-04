'use client';
// Whole-country map (22 Nov 2026): all 457 districts coloured by one measure. The page carries a
// preview (later pass): the map as an image from /maps/country.svg, the colour key, the top of the
// ranked list and the chosen district, so it reads without JavaScript and stays light on slow
// phones. When the map comes near the screen the browser fetches the outlines and every district's
// figures (/maps/country.json, cacheable) and the map becomes interactive: an SVG whose colours
// change smoothly, then MapLibre GL (zoom, pan, fly-to). Hover or tap a district for its value;
// click, the list or the search box opens the district panel. State in the URL:
// ?measure=&district=&province=. The list under the map is the text equivalent and the keyboard
// route to every district.
// Review fix (22 Nov 2026, accuracy pass): MapLibre is created only once the data has arrived. If
// /maps/country.json fails, the image stays, the controls fall back to their links (the page
// answers them on the server), and a short line offers to try again.
import { memo, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  GROUP_LABEL,
  classify,
  findPlaces,
  mapQuery,
  rankDistricts,
  unpackDistricts,
  valueText,
  type FindHit,
  type MapDistrict,
  type MapState,
  type MeasureDef,
  type MeasureGroup,
  type MeasureId,
} from '@/lib/choropleth';
import {
  LIST_SHOWN,
  mapAlt,
  mapImageUrl,
  mapKey,
  placeName,
  rankedRows,
  type CountryMapPayload,
  type CountryMapPreview,
  type CountryShape,
  type MapKey,
  type RankedRow,
} from '@/lib/country-map';
import { fmt } from '@/lib/format';
import { bbox, type GeoCollection } from '@/lib/geo';
import { INK, MAP_NONE, PAPER } from '@/lib/palette';
import styles from './CountryMap.module.css';

export interface CountryMapProps {
  /** Section anchor ("country-map"); the list is `${id}-list`. */
  id: string;
  /** Which page's data to fetch (?set= on /maps/country.json and .svg). */
  set: string;
  width: number;
  height: number;
  /** What the page draws before the full data arrives. */
  preview: CountryMapPreview;
  /** The map image for the opening state. */
  imageUrl: string;
  /** Measures offered on this page, in menu order (also the order of the packed values). */
  measures: MeasureDef[];
  defaultMeasure: MeasureId;
  initial: MapState;
  listAll: boolean;
  /** Page path for the form and the links that work without JavaScript. */
  action: string;
  /** The page's other parameters, kept by the form and the links. */
  query: string;
  keep: Record<string, string>;
}

type MapLibreMap = import('maplibre-gl').Map;
type LngLatBox = [number, number, number, number];
const MAPLIBRE_WORKER_URL = '/vendor/maplibre-gl-worker.mjs';
const FIND_SHOWN = 8;
const DIM = 0.32;
const FLY_MS = 900;

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const subscribeNothing = () => () => {};
/** False while the server HTML is hydrated, true after: the no-JavaScript buttons step aside. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
}

interface Tip {
  pcode: string;
  x: number;
  y: number;
  /** Frame size, to flip the tip near the right and bottom edges. */
  w: number;
  h: number;
}

const EMPTY: MapDistrict[] = [];

export function CountryMap(props: CountryMapProps) {
  const { id, set, width, height, preview, measures, defaultMeasure, initial, action, query, keep } = props;
  const provinces = preview.provinces;
  const [data, setData] = useState<CountryMapPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const loadRef = useRef<Promise<CountryMapPayload | null> | null>(null);
  /** Fetches the outlines and figures once (when the map nears the screen, or on first use). */
  const ensureData = (): Promise<CountryMapPayload | null> => {
    if (loadRef.current) return loadRef.current;
    setFailed(false);
    const load = fetch(`/maps/country.json?set=${encodeURIComponent(set)}`)
      .then((r) => (r.ok ? (r.json() as Promise<CountryMapPayload>) : null))
      .catch(() => null)
      .then((p) => {
        if (p?.shapes?.length && p.packed?.length) {
          setData(p);
          return p;
        }
        // The preview stays (the image, the list and its links work without the data). Forget the
        // attempt so the next use, or "Try again", fetches again.
        loadRef.current = null;
        setFailed(true);
        return null;
      });
    loadRef.current = load;
    return load;
  };
  const districts = useMemo(
    () => (data ? unpackDistricts(data.packed, data.measures, data.provinces, data.gapIn) : EMPTY),
    [data],
  );
  const byCode = useMemo(() => new Map(districts.map((d) => [d.pcode, d])), [districts]);
  const shapes = data?.shapes ?? null;
  const hydrated = useHydrated();

  const [measure, setMeasure] = useState<MeasureId>(initial.measure);
  const [district, setDistrict] = useState<string | null>(initial.district);
  const [province, setProvince] = useState<string | null>(initial.province && provinces[initial.province] ? initial.province : null);
  const [listAll, setListAll] = useState(props.listAll);
  const [tip, setTip] = useState<Tip | null>(null);
  const [glReady, setGlReady] = useState(false);
  const [find, setFind] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findActive, setFindActive] = useState(-1);

  const def = measures.find((m) => m.id === measure) ?? measures[0]!;
  const classed = useMemo(() => (data ? classify(def, districts) : null), [data, def, districts]);
  const fills = classed?.fills ?? NO_FILLS;
  // Before the data arrives, the preview stands in for the opening state.
  const opening = !data && measure === initial.measure && province === initial.province;
  const selected = district ? (byCode.get(district) ?? (district === preview.selected?.pcode ? preview.selected : null)) : null;
  const inScope = useMemo(() => (province ? districts.filter((d) => d.provincePcode === province) : districts), [districts, province]);
  const ranked = useMemo(() => (data ? rankDistricts(def, inScope) : EMPTY), [data, def, inScope]);
  const key: MapKey | null = classed ? mapKey(def, inScope, classed.legend) : (preview.keys[def.id] ?? null);
  const rankedCount = data ? ranked.length : opening ? preview.rankedCount : null;
  const listed: RankedRow[] | null = data
    ? rankedRows(def, listAll ? ranked : ranked.slice(0, LIST_SHOWN), fills)
    : opening && (listAll === props.listAll || preview.rows.length >= preview.rankedCount)
      ? preview.rows
      : null;
  const hits = useMemo(() => findPlaces(find, districts, FIND_SHOWN), [find, districts]);
  const findExpanded = findOpen && hits.length > 0;

  const frameRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLDivElement>(null);
  const panelHeadRef = useRef<HTMLHeadingElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const boxesRef = useRef<Map<string, LngLatBox>>(new Map());
  const countryRef = useRef<LngLatBox | null>(null);
  /** A camera move asked for by the list or the search box (a click on the map does not move it). */
  const flyRef = useRef<'district' | 'province' | 'country' | null>(null);
  const stateRef = useRef({ classed, district, province, def, byCode });
  const listId = useId();
  const findId = `${listId}-find`;

  const viewBox = (province && data?.provinceViews[province]) || `0 0 ${width} ${height}`;

  const alt = useMemo(() => {
    if (!data && opening && district === initial.district) return preview.alt;
    return mapAlt(def, ranked, placeName(province, provinces, data ? districts.length : preview.districtCount), selected?.name ?? null);
  }, [data, opening, district, initial.district, preview, def, ranked, province, provinces, districts.length, selected]);
  const imageSrc = mapImageUrl(set, { measure, province, district: selected ? district : null });

  const altRef = useRef(alt);

  // Keep the URL in step (no history entry per click); the server reads the same parameters.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const q = mapQuery(window.location.search, { measure, district, province }, defaultMeasure);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${q}${window.location.hash}`);
  }, [measure, district, province, defaultMeasure]);

  // The data, once the map is near the screen.
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        setNear(true);
        void ensureData();
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => io.disconnect();
    // Observed once; ensureData keeps its own state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // MapLibre, once the map is near the screen and its data has arrived (never over a failed load).
  const hasData = data !== null;
  useEffect(() => {
    if (!near || !hasData) return;
    let cancelled = false;
    let created: MapLibreMap | null = null;
    void (async () => {
      try {
        const [ml, res] = await Promise.all([import('maplibre-gl'), fetch('/bff/geo/districts.geojson?detail=low')]);
        if (!res.ok || cancelled || !glRef.current) return;
        const geo = (await res.json()) as GeoCollection;
        for (const f of geo.features) boxesRef.current.set(String(f.properties?.pcode ?? ''), bbox([f]));
        countryRef.current = bbox(geo.features);
        const lib = (ml as unknown as { default?: typeof ml }).default ?? ml;
        if (!lib.getWorkerUrl()) lib.setWorkerUrl(MAPLIBRE_WORKER_URL);
        const map = new lib.Map({
          container: glRef.current,
          attributionControl: false,
          style: {
            version: 8,
            sources: { d: { type: 'geojson', data: geo as never, promoteId: 'pcode' } },
            layers: [
              { id: 'bg', type: 'background', paint: { 'background-color': PAPER } },
              { id: 'fill', type: 'fill', source: 'd', paint: { 'fill-color': MAP_NONE } },
              { id: 'edge', type: 'line', source: 'd', paint: { 'line-color': PAPER, 'line-width': 0.6 } },
              { id: 'selected', type: 'line', source: 'd', filter: ['==', ['get', 'pcode'], ''], paint: { 'line-color': INK, 'line-width': 2.5 } },
              {
                id: 'hover',
                type: 'line',
                source: 'd',
                paint: { 'line-color': INK, 'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 1.6, 0] },
              },
            ],
          },
          bounds: provinceBox(boxesRef.current, stateRef.current.province) ?? countryRef.current,
          fitBoundsOptions: { padding: 12 },
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          cooperativeGestures: true,
          fadeDuration: 0,
        });
        created = map;
        map.touchZoomRotate.disableRotation();
        map.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right');
        let hovered: string | number | undefined;
        const unhover = () => {
          if (hovered !== undefined) map.setFeatureState({ source: 'd', id: hovered }, { hover: false });
          hovered = undefined;
        };
        map.on('mousemove', 'fill', (e) => {
          const f = e.features?.[0];
          if (!f) return;
          if (f.id !== hovered) {
            unhover();
            hovered = f.id;
            if (hovered !== undefined) map.setFeatureState({ source: 'd', id: hovered }, { hover: true });
          }
          map.getCanvas().style.cursor = 'pointer';
          const box = map.getContainer();
          setTip({ pcode: String(f.properties?.pcode ?? ''), x: e.point.x, y: e.point.y, w: box.clientWidth, h: box.clientHeight });
        });
        map.on('mouseleave', 'fill', () => {
          unhover();
          map.getCanvas().style.cursor = '';
          setTip(null);
        });
        map.on('movestart', () => setTip(null));
        map.on('click', 'fill', (e) => {
          const pcode = String(e.features?.[0]?.properties?.pcode ?? '');
          if (stateRef.current.byCode.has(pcode)) setDistrict(pcode);
        });
        map.on('load', () => {
          if (cancelled) return;
          mapRef.current = map;
          const s = stateRef.current;
          if (s.classed) applyFills(map, s.classed.fills);
          applyFocus(map, s.district, s.province);
          map.getCanvas().setAttribute('aria-label', altRef.current);
          setGlReady(true);
        });
      } catch {
        // The SVG stays; the map still reads correctly without MapLibre.
      }
    })();
    return () => {
      cancelled = true;
      created?.remove();
      mapRef.current = null;
    };
    // Created once (near and data only ever turn true); state changes are applied by the effects below.
  }, [near, hasData]);

  useEffect(() => {
    altRef.current = alt;
    mapRef.current?.getCanvas().setAttribute('aria-label', alt);
  }, [alt]);

  useEffect(() => {
    stateRef.current = { classed, district, province, def, byCode };
  }, [classed, district, province, def, byCode]);

  useEffect(() => {
    if (mapRef.current && classed) applyFills(mapRef.current, classed.fills);
  }, [classed, glReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applyFocus(map, district, province);
    const fly = flyRef.current;
    flyRef.current = null;
    const box = fly === 'district' && district ? boxesRef.current.get(district) : fly === 'province' ? provinceBox(boxesRef.current, province) : fly === 'country' ? countryRef.current : null;
    if (!box) return;
    map.fitBounds(
      [
        [box[0], box[1]],
        [box[2], box[3]],
      ],
      { padding: 40, maxZoom: fly === 'district' ? 8 : 9, duration: reducedMotion() ? 0 : FLY_MS },
    );
  }, [district, province, glReady]);

  /** Opens a district from the list or the search box: the camera follows and the panel takes focus. */
  function openDistrict(pcode: string) {
    const d = byCode.get(pcode);
    if (!d) return;
    flyRef.current = 'district';
    setDistrict(pcode);
    if (province && d.provincePcode !== province) setProvince(null);
    requestAnimationFrame(() => {
      frameRef.current?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
      panelHeadRef.current?.focus({ preventScroll: true });
    });
  }

  function openProvince(code: string | null) {
    flyRef.current = code ? 'province' : 'country';
    setProvince(code);
    if (code && district && !district.startsWith(code)) setDistrict(null);
  }

  function choose(hit: FindHit) {
    setFind('');
    setFindOpen(false);
    setFindActive(-1);
    if (hit.kind === 'district') openDistrict(hit.code);
    else openProvince(hit.code);
  }

  function onFindKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      if (!hits.length) return;
      e.preventDefault();
      setFindOpen(true);
      setFindActive((a) => Math.min(a + 1, hits.length - 1));
    } else if (e.key === 'ArrowUp') {
      if (!findExpanded) return;
      e.preventDefault();
      setFindActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Escape' && findExpanded) {
      e.preventDefault();
      setFindOpen(false);
      setFindActive(-1);
    }
  }

  function onSvgPointer(e: React.PointerEvent<SVGSVGElement>) {
    if (e.pointerType === 'touch') return;
    const target = e.target as Element;
    const pcode = target.getAttribute('data-id');
    const frame = frameRef.current;
    if (!pcode || !frame) {
      setTip(null);
      return;
    }
    const r = frame.getBoundingClientRect();
    setTip({ pcode, x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height });
  }

  function onSvgClick(e: React.MouseEvent<SVGSVGElement>) {
    const pcode = (e.target as Element).getAttribute('data-id');
    if (pcode && byCode.has(pcode)) setDistrict(pcode);
  }

  const href = (patch: Partial<MapState>, extra?: Record<string, string>, hash = id) => {
    const q = new URLSearchParams(mapQuery(query, { measure, district, province, ...patch }, defaultMeasure));
    for (const [k, v] of Object.entries(extra ?? {})) q.set(k, v);
    const s = q.toString();
    return `${action}${s ? `?${s}` : ''}#${hash}`;
  };

  const tipDistrict = tip ? byCode.get(tip.pcode) : null;
  const groups = groupMeasures(measures);

  return (
    <div className={styles.wrap}>
      <form
        action={action}
        method="get"
        className={styles.controls}
        onSubmit={(e) => {
          // Without the data, the server finds the place typed (?find=).
          if (!data && failed) return;
          e.preventDefault();
          const hit = hits[findActive] ?? hits[0];
          if (hit) choose(hit);
        }}
      >
        {Object.entries(keep).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {!hydrated && province && <input type="hidden" name="province" value={province} />}
        {!hydrated && district && <input type="hidden" name="district" value={district} />}
        <label className={styles.control}>
          <span>Colour districts by</span>
          <select
            name="measure"
            className="select input-36"
            value={measure}
            onChange={(e) => {
              const next = e.target.value as MeasureId;
              // The data failed to load: let the server draw the new measure.
              if (failed) {
                window.location.assign(href({ measure: next }));
                return;
              }
              void ensureData();
              setMeasure(next);
            }}
          >
            {groups.map(([group, defs]) =>
              groups.length > 1 ? (
                <optgroup key={group} label={GROUP_LABEL[group]}>
                  {defs.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              ) : (
                defs.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))
              ),
            )}
          </select>
        </label>
        <div
          className={`${styles.control} ${styles.find}`}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setFindOpen(false);
              setFindActive(-1);
            }
          }}
        >
          <label htmlFor={findId}>Find a district or province</label>
          <input
            id={findId}
            name="find"
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={findExpanded}
            aria-controls={listId}
            aria-activedescendant={findExpanded && findActive >= 0 ? `${listId}-${findActive}` : undefined}
            autoComplete="off"
            maxLength={60}
            placeholder="e.g. Kunar, Chaparhar"
            className="input input-36"
            value={find}
            onChange={(e) => {
              setFind(e.target.value);
              setFindOpen(true);
              setFindActive(-1);
            }}
            onFocus={() => {
              void ensureData();
              setFindOpen(true);
            }}
            onKeyDown={onFindKey}
          />
          <ul id={listId} role="listbox" aria-label="Places" className={styles.options} hidden={!findExpanded}>
            {hits.map((h, i) => (
              <li
                key={`${h.kind}-${h.code}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={findActive === i}
                className={styles.option}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setFindActive(i)}
                onClick={() => choose(h)}
              >
                <span>{h.name}</span>
                <span className={styles.optionContext}>{h.context}</span>
              </li>
            ))}
          </ul>
        </div>
        {!hydrated && (
          <button type="submit" className="btn btn-sm">
            Show
          </button>
        )}
        {province && (
          <span className={styles.scope}>
            <span>
              Showing <strong>{provinces[province]}</strong>
            </span>
            <a
              href={href({ province: null })}
              className="btn btn-sm"
              onClick={(e) => {
                if (failed) return;
                e.preventDefault();
                openProvince(null);
              }}
            >
              Whole country
            </a>
          </span>
        )}
      </form>

      <div className={styles.stage}>
        <div className={styles.mapCol}>
          <div ref={frameRef} className={styles.frame} style={{ aspectRatio: `${width} / ${height}` }} onPointerLeave={() => setTip(null)}>
            {shapes ? (
              <svg
                viewBox={viewBox}
                role="img"
                aria-label={alt}
                aria-hidden={glReady ? true : undefined}
                className={styles.svg}
                style={{ visibility: glReady ? 'hidden' : 'visible' }}
                onPointerMove={onSvgPointer}
                onClick={onSvgClick}
              >
                <PathLayer shapes={shapes} fills={fills} province={province} />
                {selected && (
                  <path
                    d={shapes.find((s) => s.id === selected.pcode)?.d}
                    fill="none"
                    stroke={INK}
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                )}
              </svg>
            ) : (
              // The map as an image until the outlines arrive (and without JavaScript).
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageSrc} alt={alt} width={width} height={height} className={styles.svg} decoding="async" />
            )}
            <div ref={glRef} className={styles.gl} />
            {tip && tipDistrict && (
              <div
                className={styles.tip}
                aria-hidden="true"
                style={{
                  left: tip.x,
                  top: tip.y,
                  transform: `translate(${tip.x > tip.w * 0.6 ? 'calc(-100% - 14px)' : '14px'}, ${tip.y > tip.h * 0.55 ? 'calc(-100% - 10px)' : '10px'})`,
                }}
              >
                <span className={styles.tipName}>{tipDistrict.name}</span>
                <span className={styles.tipProv}>{tipDistrict.province}</span>
                <span className={styles.tipValue}>
                  <span className={styles.swatch} style={{ background: fills[tipDistrict.pcode] ?? MAP_NONE }} />
                  {valueText(def, tipDistrict)}
                </span>
              </div>
            )}
          </div>
          {failed && (
            <p className="note" role="status">
              The full map could not load, so this is a picture of it; the links below still work.{' '}
              <button type="button" className="btn btn-sm" onClick={() => void ensureData()}>
                Try again
              </button>
            </p>
          )}
          <div className={styles.legendRow}>
            <div className={styles.legend}>
              <span className={styles.legendTitle}>{capital(def.legend)}</span>
              <ol className={styles.steps} aria-label="Colour key">
                {key?.steps.map((s) => (
                  <li key={s.label}>
                    <span className={styles.swatch} style={{ background: s.colour }} aria-hidden="true" />
                    {s.label}
                  </li>
                ))}
                {key?.hasNone && (
                  <li>
                    <span className={styles.swatch} style={{ background: MAP_NONE }} aria-hidden="true" />
                    {def.id === 'gap' ? 'no active emergency' : 'no figure'}
                  </li>
                )}
              </ol>
            </div>
            <p className="note">
              {def.source}. District lines: OCHA COD-AB, simplified for this map.{' '}
              {glReady ? 'Zoom with the buttons, two fingers, or Ctrl and the scroll wheel.' : ''}
            </p>
          </div>
        </div>

        <Panel
          district={selected}
          def={def}
          measures={measures}
          fills={fills}
          headRef={panelHeadRef}
          closeHref={href({ district: null })}
          onClose={() => setDistrict(null)}
        />
      </div>

      <section id={`${id}-list`} aria-labelledby={`${id}-list-h`} className={styles.list}>
        <div className={styles.listHead}>
          <h3 id={`${id}-list-h`} className={styles.listTitle}>
            {province ? `Districts of ${provinces[province]}` : 'Districts'}, {def.lowIsDark ? 'lowest' : 'highest'} first
          </h3>
          <span className="note" aria-live="polite">
            {rankedCount === null
              ? `Loading the districts · ${def.label}`
              : `${listAll ? `All ${fmt(rankedCount)}` : `Top ${Math.min(LIST_SHOWN, rankedCount)} of ${fmt(rankedCount)}`} · ${def.label}`}
          </span>
        </div>
        <ol className={`${styles.ranked} fade-rows`} aria-busy={listed === null ? true : undefined}>
          {(listed ?? []).map((d, i) => {
            return (
              <li key={d.pcode} style={{ ['--i' as string]: i }}>
                <a
                  href={href({ district: d.pcode })}
                  className={styles.rankRow}
                  aria-current={d.pcode === district ? 'true' : undefined}
                  onClick={(e) => {
                    // Without the data yet, the link opens the page with the district chosen.
                    if (!data) return;
                    e.preventDefault();
                    openDistrict(d.pcode);
                  }}
                >
                  <span className={styles.rankNo}>{i + 1}</span>
                  <span className={styles.rankName}>
                    {d.name}
                    <span className={styles.rankProv}>{d.province}</span>
                  </span>
                  <span className={styles.rankBar} aria-hidden="true">
                    <span className="grow-x" style={{ width: `${d.width}%`, background: d.colour }} />
                  </span>
                  <span className={`num ${styles.rankValue}`}>{d.value}</span>
                </a>
              </li>
            );
          })}
        </ol>
        {!listAll && rankedCount !== null && rankedCount > LIST_SHOWN && (
          <a
            href={href({}, { list: 'all' }, `${id}-list`)}
            className="btn btn-sm"
            onClick={(e) => {
              if (!data) return;
              e.preventDefault();
              setListAll(true);
            }}
          >
            Show all {fmt(rankedCount)} districts
          </a>
        )}
        {def.lowIsDark && <p className="note">Bars show the share without access: longer means fewer people reach a road or hospital.</p>}
      </section>
    </div>
  );
}

/** The district shapes; drawn again only when the colours or the province change, not on hover. */
const NO_FILLS: Record<string, string> = {};

const PathLayer = memo(function PathLayer({ shapes, fills, province }: { shapes: CountryShape[]; fills: Record<string, string>; province: string | null }) {
  return (
    <g stroke={PAPER} strokeWidth={0.6} strokeLinejoin="round">
      {shapes.map((s) => (
        <path
          key={s.id}
          data-id={s.id}
          d={s.d}
          fill={fills[s.id] ?? MAP_NONE}
          opacity={province && !s.id.startsWith(province) ? DIM : undefined}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  );
});

interface PanelProps {
  district: MapDistrict | null;
  def: MeasureDef;
  measures: MeasureDef[];
  fills: Record<string, string>;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  closeHref: string;
  onClose: () => void;
}

function Panel({ district: d, def, measures, fills, headRef, closeHref, onClose }: PanelProps) {
  if (!d) {
    return (
      <aside className={styles.panel} aria-label="District figures">
        <p className={styles.hint}>
          Point at a district for its figure. Choose one on the map, in the list or by name to see all its figures and open its pages.
        </p>
      </aside>
    );
  }
  return (
    <aside className={styles.panel} aria-labelledby="country-map-panel-h">
      <div key={d.pcode} className={styles.panelBody}>
        <div className={styles.panelHead}>
          <div>
            <span className="eyebrow">DISTRICT · {d.pcode}</span>
            <h3 id="country-map-panel-h" ref={headRef} tabIndex={-1} className={styles.panelTitle}>
              {d.name}
              <span className={styles.panelProv}>{d.province} province</span>
            </h3>
          </div>
          <a
            href={closeHref}
            className={`btn btn-sm ${styles.close}`}
            aria-label={`Close ${d.name}`}
            onClick={(e) => {
              e.preventDefault();
              onClose();
            }}
          >
            ×
          </a>
        </div>
        <dl className={styles.figures}>
          {d.population ? (
            <div>
              <dt>Population, 2027 estimate</dt>
              <dd className="num">{fmt(d.population)}</dd>
            </div>
          ) : null}
          {measures.map((m) => (
            <div key={m.id} className={m.id === def.id ? styles.current : undefined}>
              <dt>
                {m.id === def.id && <span className={styles.swatch} style={{ background: fills[d.pcode] ?? MAP_NONE }} aria-hidden="true" />}
                {m.label}
              </dt>
              <dd className="num">{valueText(m, d)}</dd>
            </div>
          ))}
        </dl>
        <ul className={styles.links}>
          {d.gapIn && (
            <li>
              <a href={`/emergencies/${d.gapIn.slug}/districts/${d.pcode}`}>What is still missing here: {d.gapIn.title}</a>
            </li>
          )}
          <li>
            <a href={`/districts/${d.pcode}`}>District page</a>
          </li>
          <li>
            <a href={`/risk/${d.pcode}`}>Risk figures and sources</a>
          </li>
          <li>
            <a href={`/displacement/${d.pcode}`}>Displacement figures by round</a>
          </li>
        </ul>
      </div>
    </aside>
  );
}

/** Lon/lat box around a province's districts. */
function provinceBox(boxes: Map<string, LngLatBox>, code: string | null): LngLatBox | null {
  if (!code) return null;
  const list = [...boxes].filter(([pcode]) => pcode.startsWith(code)).map(([, b]) => b);
  if (!list.length) return null;
  return [Math.min(...list.map((b) => b[0])), Math.min(...list.map((b) => b[1])), Math.max(...list.map((b) => b[2])), Math.max(...list.map((b) => b[3]))];
}

function groupMeasures(measures: MeasureDef[]): [MeasureGroup, MeasureDef[]][] {
  const out = new Map<MeasureGroup, MeasureDef[]>();
  for (const m of measures) out.set(m.group, [...(out.get(m.group) ?? []), m]);
  return [...out];
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function applyFills(map: MapLibreMap, fills: Record<string, string>): void {
  if (!map.getLayer('fill')) return;
  const entries = Object.entries(fills);
  if (!entries.length) {
    map.setPaintProperty('fill', 'fill-color', MAP_NONE);
    return;
  }
  const expr: unknown[] = ['match', ['get', 'pcode']];
  for (const [pcode, colour] of entries) expr.push(pcode, colour);
  expr.push(MAP_NONE);
  map.setPaintProperty('fill', 'fill-color', expr as never);
}

function applyFocus(map: MapLibreMap, district: string | null, province: string | null): void {
  if (!map.getLayer('fill')) return;
  map.setFilter('selected', ['==', ['get', 'pcode'], district ?? '']);
  map.setPaintProperty(
    'fill',
    'fill-opacity',
    province ? (['case', ['==', ['slice', ['get', 'pcode'], 0, 4], province], 1, DIM] as never) : 1,
  );
}
