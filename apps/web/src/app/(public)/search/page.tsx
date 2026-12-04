// W18 · Search results (design/canvas/W18-Search.dc.html). Grouped as places (villages and districts),
// emergencies and organisations, with type pills, the nothing-found state, and a plain GET form so it
// works without JavaScript. Emergencies that contain a matching village or district are listed too.
// Accuracy pass (22 Nov 2026): for an emergency with no deliveries or promises recorded, a figure is
// the estimated need ("4,551 family tents needed", neutral), never a gap.
import type { Metadata } from 'next';
import Link from 'next/link';
import { Unavailable } from '@/components/states/Unavailable';
import { ApiError } from '@/lib/api/problem';
import { getMeta, publicGet, publicGetOptional, referenceNow, visitorGet } from '@/lib/api/server';
import type { EmergencySummary, Item, SearchResponse } from '@/lib/api/types';
import { dayNumber, fmt } from '@/lib/format';
import { isUnrecorded } from '@/lib/gap';
import { ORG_TYPE_LABEL, itemMap } from '@/lib/labels';
import { safeLoad } from '@/lib/load';
import {
  MAX_QUERY,
  MIN_QUERY,
  cleanQuery,
  districtHref,
  emergencyGap,
  gapLine,
  highlight,
  placeHref,
  resultsHref,
  searchType,
  type SearchType,
} from '@/lib/search';
import styles from './search.module.css';

export const metadata: Metadata = {
  title: 'Search',
  description: 'Find a district, village, emergency or organisation on Rana.',
  robots: { index: false, follow: true },
};

type AdminDistrict = { pcode: string; provinceName: string };

const ORG_STATUS_TEXT: Record<string, string> = {
  verified: 'reports on Rana',
  listed: 'listed from OCHA 3W, not reporting',
  pending: 'registration in review',
  suspended: 'suspended',
};

function Marked({ text, q }: { text: string; q: string }) {
  return (
    <>
      {highlight(text, q).map((s, i) =>
        s.match ? (
          <mark key={i} className={styles.mark}>
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}

function SearchBox({ q, label }: { q: string; label: string }) {
  return (
    <form role="search" action="/search" method="get" className={styles.form}>
      <label className={styles.box}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13ZM15.5 15.5 20 20" />
        </svg>
        <input
          type="search"
          name="q"
          defaultValue={q}
          aria-label={label}
          placeholder="District, village or organisation"
          autoComplete="off"
          minLength={MIN_QUERY}
          maxLength={MAX_QUERY}
          className={styles.input}
        />
        <span className={styles.enter} aria-hidden="true">
          Enter
        </span>
      </label>
      <button type="submit" className="sr-only">
        Search
      </button>
    </form>
  );
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; type?: string }> }) {
  const sp = await searchParams;
  const q = cleanQuery(sp.q);
  const type = searchType(typeof sp.type === 'string' ? sp.type : undefined);
  const label = 'Search districts, villages and organisations';

  if (q.length < MIN_QUERY) {
    return (
      <main id="main" className={`page ${styles.page}`}>
        <div className={styles.top}>
          <h1 className={`eyebrow ${styles.eyebrow}`}>Search</h1>
          <SearchBox q={q} label={label} />
          <p className={styles.hintLine}>
            {q.length ? 'Type at least 2 letters. ' : ''}Search one name at a time: a village, a district, an emergency or an organisation.
          </p>
        </div>
      </main>
    );
  }

  const loaded = await safeLoad(async () => {
    let res: SearchResponse;
    try {
      // The search text is the visitor's own: counted against them, not in the shared page-read budget.
      res = await visitorGet<SearchResponse>(`/search?q=${encodeURIComponent(q)}`);
    } catch (e) {
      // 400 = query the API will not run (too short after its own cleaning): treat as nothing found.
      if (e instanceof ApiError && e.status === 400) res = { emergencies: [], districts: [], places: [], organisations: [] };
      else throw e;
    }
    const [meta, items, list, admin] = await Promise.all([
      getMeta(),
      publicGet<{ items: Item[] }>('/items'),
      publicGet<{ items: EmergencySummary[] }>('/emergencies'),
      res.places.length ? publicGetOptional<{ items: AdminDistrict[] }>('/admin/districts') : Promise.resolve(null),
    ]);
    return { res, meta, items: items.items, emergencies: list.items, admin: admin?.items ?? [] };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { res, meta, items, emergencies, admin } = loaded.data;
  const now = referenceNow(meta);
  const lookup = itemMap(items);
  const bySlug = new Map(emergencies.map((e) => [e.slug, e]));
  const province = new Map(admin.map((d) => [d.pcode, d.provinceName]));

  // Emergencies matched by name, then those that contain a matching village or district.
  const viaHit = new Map<string, string>();
  for (const p of res.places) if (p.emergencySlug && !viaHit.has(p.emergencySlug)) viaHit.set(p.emergencySlug, `the village ${p.name}`);
  for (const d of res.districts) if (d.emergencySlug && !viaHit.has(d.emergencySlug)) viaHit.set(d.emergencySlug, `${d.name} district`);
  const named = new Set(res.emergencies.map((e) => e.slug));
  const emergencyRows = [
    ...res.emergencies.map((e) => ({ e, via: null as string | null })),
    ...[...viaHit.entries()]
      .filter(([slug]) => !named.has(slug) && bySlug.has(slug))
      .map(([slug, via]) => ({ e: bySlug.get(slug)!, via })),
  ];

  const placeCount = res.places.length + res.districts.length;
  const counts: Record<SearchType, number> = {
    all: placeCount + emergencyRows.length + res.organisations.length,
    places: placeCount,
    emergencies: emergencyRows.length,
    organisations: res.organisations.length,
  };
  const pillLabel: Record<SearchType, string> = { all: 'All', places: 'Places', emergencies: 'Emergencies', organisations: 'Organisations' };
  const show = (t: SearchType) => type === 'all' || type === t;

  return (
    <main id="main" className={`page ${styles.page}`}>
      <div className={styles.top}>
        <h1 className={`eyebrow ${styles.eyebrow}`}>
          Search<span className="sr-only">: results for “{q}”</span>
        </h1>
        <SearchBox q={q} label={label} />
        <div className={styles.filters}>
          <nav aria-label="Result type" className="pill-group">
            {(Object.keys(pillLabel) as SearchType[]).map((t) => (
              <Link key={t} href={resultsHref(q, t)} className="pill pill-32" aria-current={type === t ? 'true' : undefined}>
                {pillLabel[t]} · {counts[t]}
              </Link>
            ))}
          </nav>
          <span className={styles.spelling}>Names match in English and in Dari and Pashto script (Noorgal, نورگل)</span>
        </div>
        <p className="sr-only" role="status">
          {counts.all === 0 ? `Nothing matches “${q}”` : `${counts.all} ${counts.all === 1 ? 'result' : 'results'} for “${q}”`}
        </p>
      </div>

      {counts.all === 0 ? (
        <section className={styles.nothing} aria-labelledby="nothing-h">
          <h2 id="nothing-h" className={styles.nothingH}>
            Nothing matches “{q}”
          </h2>
          <ul className={styles.tips}>
            <li>Search one name at a time: a village, a district or an organisation.</li>
            <li>
              Village names come from the OCHA gazetteer; some small places are not in it yet. <Link href="/map">Find it on the map</Link>
            </li>
          </ul>
        </section>
      ) : (
        <div className={styles.groups}>
          {show('places') && (
            <section aria-labelledby="pl-h" className={styles.group}>
              <div className={styles.groupHead}>
                <h2 id="pl-h" className="h2-20">
                  Places
                </h2>
                <span className={styles.count}>{placeCount}</span>
              </div>
              {placeCount === 0 && <p className={styles.empty}>No village or district name matches “{q}”.</p>}
              <ul className={styles.list}>
                {res.places.map((p) => {
                  const e = p.emergencySlug ? bySlug.get(p.emergencySlug) : undefined;
                  const prov = province.get(p.districtPcode);
                  const unrecorded = !!e && isUnrecorded(e.totals);
                  const gap = gapLine(p.topGap, lookup, unrecorded);
                  return (
                    <li key={p.id}>
                      <Link href={placeHref(p)} className={styles.hit}>
                        <span className={`mono ${styles.kind}`}>VILLAGE</span>
                        <span className={styles.main}>
                          <span className={styles.name}>
                            <Marked text={p.name} q={q} />
                          </span>
                          <span className={styles.meta}>
                            {[p.districtName && prov ? `${p.districtName}, ${prov}` : p.districtName, p.code, e ? `in the ${e.title}` : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                        <span className={styles.side}>
                          {e && p.families ? (
                            <span>
                              <strong className={styles.strong}>{fmt(p.families)}</strong> families
                              {gap ? (
                                <>
                                  {' · '}
                                  <span className={unrecorded ? styles.strong : styles.missing}>{gap}</span>
                                </>
                              ) : null}
                            </span>
                          ) : (
                            <span className={styles.graphite}>No active emergency</span>
                          )}
                        </span>
                      </Link>
                    </li>
                  );
                })}
                {res.districts.map((d) => {
                  const e = d.emergencySlug ? bySlug.get(d.emergencySlug) : undefined;
                  const unrecorded = !!e && isUnrecorded(e.totals);
                  const gap = gapLine(d.topGap, lookup, unrecorded);
                  return (
                    <li key={d.pcode}>
                      <Link href={districtHref(d.pcode, d.emergencySlug)} className={styles.hit}>
                        <span className={`mono ${styles.kind}`}>DISTRICT</span>
                        <span className={styles.main}>
                          <span className={styles.name}>
                            <Marked text={d.name} q={q} />
                          </span>
                          <span className={styles.meta}>
                            {d.provinceName} · <span className="mono">{d.pcode}</span>
                            {e ? ` · in the ${e.title}` : ''}
                          </span>
                        </span>
                        <span className={styles.side}>
                          {e && d.families ? (
                            <span>
                              <strong className={styles.strong}>{fmt(d.families)}</strong> families
                              {gap ? (
                                <>
                                  {' · '}
                                  <span className={unrecorded ? styles.strong : styles.missing}>{gap}</span>
                                </>
                              ) : null}
                            </span>
                          ) : (
                            <span className={styles.graphite}>No active emergency</span>
                          )}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {show('emergencies') && (
            <section aria-labelledby="em-h" className={styles.group}>
              <div className={styles.groupHead}>
                <h2 id="em-h" className="h2-20">
                  Emergencies
                </h2>
                <span className={styles.count}>{emergencyRows.length}</span>
              </div>
              {emergencyRows.length === 0 && <p className={styles.empty}>No emergency matches “{q}”.</p>}
              <ul className={styles.list}>
                {emergencyRows.map(({ e, via }) => {
                  const day = e.day ?? dayNumber(e.startedOn, now);
                  const status = e.status === 'active' ? `Active · day ${day}` : e.status === 'recovery' ? `Recovery · day ${day}` : 'Closed';
                  const unrecorded = isUnrecorded(e.totals);
                  const gap = unrecorded ? null : emergencyGap(e.totals, lookup);
                  return (
                    <li key={e.slug}>
                      <Link href={`/emergencies/${encodeURIComponent(e.slug)}`} className={styles.hit}>
                        <span className={`mono ${styles.kind}`}>EMERGENCY</span>
                        <span className={styles.main}>
                          <span className={styles.name}>
                            <Marked text={e.title} q={q} />
                          </span>
                          <span className={styles.meta}>
                            {status} ·{' '}
                            {via ? (
                              <>
                                includes <Marked text={via} q={q} />
                              </>
                            ) : (
                              e.provinces.join(', ')
                            )}
                          </span>
                        </span>
                        <span className={styles.side}>
                          {gap ? (
                            <span>
                              <span className={styles.missing}>{gap.strong}</span> {gap.rest}
                            </span>
                          ) : (
                            <span className={styles.graphite}>{unrecorded ? 'No deliveries or promises recorded' : 'No gap recorded'}</span>
                          )}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {show('organisations') && (
            <section aria-labelledby="org-h" className={`${styles.group} ${styles.groupGap}`}>
              <div className={styles.groupHead}>
                <h2 id="org-h" className="h2-20">
                  Organisations
                </h2>
                <span className={styles.count}>{res.organisations.length}</span>
              </div>
              {res.organisations.length === 0 ? (
                <p className={styles.empty}>
                  No organisation name matches “{q}”. <Link href="/organisations">Browse all organisations</Link>
                </p>
              ) : (
                <ul className={styles.list}>
                  {res.organisations.map((o) => (
                    <li key={o.id}>
                      <Link href={`/organisations/${encodeURIComponent(o.slug)}`} className={styles.hit}>
                        <span className={`mono ${styles.kind}`}>ORGANISATION</span>
                        <span className={styles.main}>
                          <span className={styles.name}>
                            <Marked text={o.name} q={q} />
                            {o.acronym ? <span className={styles.acronym}> {o.acronym}</span> : null}
                          </span>
                          <span className={styles.meta}>{ORG_TYPE_LABEL[o.type] ?? o.type}</span>
                        </span>
                        <span className={`${styles.side} ${styles.graphite}`}>{ORG_STATUS_TEXT[o.status] ?? ''}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </main>
  );
}
