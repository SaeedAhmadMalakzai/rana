// W04 · Organisation (design/canvas/W04-Organisation.dc.html)
import type { Metadata } from 'next';
import Link from 'next/link';
import { BarList } from '@/components/charts/BarList';
import { ColumnChart } from '@/components/charts/ColumnChart';
import { OrgPresenceSection } from '@/components/context/ContextParts';
import { ItemIcon } from '@/components/ItemIcon';
import { OnThisPage } from '@/components/layout/OnThisPage';
import { CountUp } from '@/components/motion/CountUp';
import { Pips } from '@/components/Pips';
import { Unavailable } from '@/components/states/Unavailable';
import { getMeta, publicGet, publicGetOptional, publicGetOr404, referenceNow } from '@/lib/api/server';
import type { Item, LevelMix, OrgProfile, PledgePublic } from '@/lib/api/types';
import { fmt, fmtDate, fmtDayMonth, joinWords, kabulToday, monogram } from '@/lib/format';
import { ORG_TYPE_LABEL, evidenceTag, itemMap, linesPhrase, tagClass, wherePhrase, type TagTone } from '@/lib/labels';
import { quantityPhrase } from '@/lib/gap';
import { safeLoad } from '@/lib/load';
import type { CountFormat } from '@/lib/motion';
import { DELIVERED } from '@/lib/palette';
import styles from './organisation.module.css';

export const revalidate = 60;

/** Days drawn in "Families reached per day". */
const CHART_DAYS = 14;
const DAY_MS = 86_400_000;

type Params = { slug: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const o = await publicGetOptional<OrgProfile>(`/organisations/${encodeURIComponent(slug)}`);
  if (!o) return { title: 'Organisation' };
  return {
    title: o.name,
    description: `What ${o.name} has delivered and promised, where, and the evidence behind each entry.`,
    alternates: { canonical: `/organisations/${o.slug}` },
  };
}

export default async function OrganisationPage({ params }: { params: Promise<Params> }) {
  const { slug } = await params;
  const loaded = await safeLoad(async () => {
    const [o, meta, items] = await Promise.all([
      publicGetOr404<OrgProfile>(`/organisations/${encodeURIComponent(slug)}`),
      getMeta(),
      publicGet<{ items: Item[] }>('/items'),
    ]);
    return { o, meta, items: items.items };
  });
  if (!loaded.ok) return <Unavailable problem={loaded.problem} />;
  const { o, meta, items } = loaded.data;
  const now = referenceNow(meta);
  const today = kabulToday(now);
  const lookup = itemMap(items);

  const mix: LevelMix = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const e of o.emergencies) for (const l of [1, 2, 3, 4] as const) mix[l] += e.levelMix[l] ?? 0;
  const entries = o.emergencies.reduce((a, e) => a + e.distributions, 0);
  const level3plus = entries ? Math.round((100 * (mix[3] + mix[4])) / entries) : null;
  const pledgedOpen = o.emergencies.reduce((a, e) => a + e.pledgedOpen, 0);
  const open = o.promises?.open ?? [];
  const past = o.promises?.past ?? [];
  const onTime = past.filter((p) => p.onTime === true).length;
  const judged = past.filter((p) => p.onTime !== null).length;

  const openNote = (() => {
    if (!open.length) return '';
    const icons = [...new Set(open.map((p) => lookup.get(p.itemCode)?.name.toLowerCase() ?? p.itemCode))];
    const dues = open.map((p) => p.expectedBy).filter((d): d is string => !!d).sort();
    const range = dues.length ? (dues[0] === dues[dues.length - 1] ? fmtDayMonth(dues[0]!) : `${fmtDayMonth(dues[0]!).split(' ')[0]}–${fmtDayMonth(dues[dues.length - 1]!)}`) : '';
    return `${joinWords(icons)}${range ? `, due ${range}` : ''}`;
  })();

  // Figures count up from 0 as the page opens; a figure with no value shows a dash.
  const figures: { value: number | null; format?: CountFormat; label: string; note: string }[] = [
    { value: o.familiesReached ?? null, label: 'Families reached', note: 'across their emergencies' },
    { value: pledgedOpen, label: 'Promised, not yet delivered', note: openNote },
    { value: entries, label: 'Ledger entries', note: o.joinedAt ? `since ${fmtDate(o.joinedAt)}` : '' },
    { value: level3plus, format: 'pct', label: 'Entries with level 3+ evidence', note: 'signed list or better' },
    {
      value: o.corrections ?? null,
      label: 'Corrections made',
      note: o.corrections ? (o.corrections === 1 ? 'public, below' : `${o.corrections === 2 ? 'both' : 'all'} public, below`) : '',
    },
  ];
  const reporting = !!o.joinedAt;

  // Families reached per day: the last CHART_DAYS days up to the data's "now".
  const byDay = new Map((o.familiesReachedByDay ?? []).map((d) => [d.date, d.families]));
  const end = Date.parse(`${today}T00:00:00Z`);
  const days = Array.from({ length: CHART_DAYS }, (_, i) => {
    const date = new Date(end - (CHART_DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    return { date, families: byDay.get(date) ?? 0 };
  });
  const hasChart = days.some((d) => d.families > 0);

  const districtPlaces = o.districts ?? [];
  const otherProvinces = o.provinces.filter((p) => !districtPlaces.some((d) => d.name === p));
  const sections = [
    { id: 'reached', label: 'Families reached' },
    { id: 'where', label: 'Where they work' },
    ...(o.presence && o.presence.districts.length > 0 ? [{ id: 'listed', label: 'OCHA 3W' }] : []),
    { id: 'promises', label: 'Promises' },
    { id: 'evidence', label: 'Evidence' },
    { id: 'ledger', label: 'Their ledger' },
  ];

  return (
    <main id="main" className="page">
      <section className={styles.head}>
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/organisations">Organisations</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{o.name}</span>
        </nav>
        <div className={styles.titleRow}>
          <div className={styles.identity}>
            <span className={styles.mono} aria-hidden="true">
              {monogram(o.name, o.acronym)}
            </span>
            <div className={styles.titleBlock}>
              <h1 className={styles.h1}>{o.name}</h1>
              <p className={styles.subtitle}>
                {[
                  ORG_TYPE_LABEL[o.type],
                  o.hqProvince ? `head office ${o.hqProvince}` : null,
                  o.foundedYear ? `working since ${o.foundedYear}` : null,
                  o.joinedAt ? `Rana member since ${fmtDate(o.joinedAt)}` : 'not reporting on Rana',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <div className={styles.badges}>
                {o.status === 'verified' && o.registrationNo && (
                  <span className={styles.checked}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                    Registration checked
                  </span>
                )}
                {o.sectors.length > 0 && <span className={styles.cluster}>{joinWords(o.sectors)}</span>}
              </div>
            </div>
          </div>
          <div className={styles.actions}>
            <a href="/v1/exports/distributions.csv" className="btn" download>
              Their records (CSV)
            </a>
            {o.contactEmail && (
              <a href={`mailto:${o.contactEmail}`} className="btn btn-primary">
                Contact for coordination
              </a>
            )}
          </div>
        </div>
        {!reporting && (
          <p className="caption">
            {o.name} is listed from the OCHA Afghanistan 3W and has not reported on Rana yet, so the figures below are
            empty. Work here? <Link href="/sign-in#join">Register your organisation</Link> to record deliveries and promises.
          </p>
        )}
        <OnThisPage sections={sections} />
      </section>

      <section aria-label="Key figures" className={`figures ${styles.figures}`}>
        {figures.map((f) => (
          <div key={f.label}>
            {f.value === null || !reporting ? (
              <span className="fig-value">—</span>
            ) : (
              <CountUp value={f.value} format={f.format} start="load" className="fig-value" />
            )}
            <span className="fig-label">{f.label}</span>
            {f.note && <span className="fig-source">{f.note}</span>}
          </div>
        ))}
      </section>

      <section className="split">
        <div id="reached" className="wide section">
          <div className="section-head">
            <h2 className="h2">Families reached per day</h2>
            <span className="caption">
              last {CHART_DAYS} days, to {fmtDayMonth(days[days.length - 1]!.date)}
            </span>
          </div>
          {hasChart ? (
            <div className={styles.chartBox}>
              <ColumnChart
                title={`Families reached per day, ${fmtDayMonth(days[0]!.date)} to ${fmtDayMonth(days[days.length - 1]!.date)}`}
                unit="families"
                axis={false}
                totals
                height={200}
                series={[{ id: 'families', label: 'Families reached', colour: DELIVERED }]}
                columns={days.map((d) => ({ key: d.date, label: fmtDayMonth(d.date), long: fmtDate(d.date), values: [d.families] }))}
                labelEvery={2}
                hint="Point at, tap or tab to a day for its figure; arrow keys move between days."
              />
            </div>
          ) : (
            <p className={`caption ${styles.ruledEmpty}`}>
              {reporting ? `No deliveries reported in the last ${CHART_DAYS} days.` : 'No deliveries reported on Rana yet.'}
            </p>
          )}
        </div>
        <div id="where" className="narrow section">
          <h2 className="h2">Where they work</h2>
          {districtPlaces.length > 0 && (
            <BarList
              label={`Families reached by ${o.name} per district, largest first`}
              shareOf="families they reached"
              series={[{ id: 'families', label: 'Families reached', colour: DELIVERED }]}
              rows={[...districtPlaces]
                .sort((a, b) => b.familiesReached - a.familiesReached)
                .map((d) => ({ key: d.pcode, label: d.name, href: `/districts/${d.pcode}`, values: [d.familiesReached] }))}
            />
          )}
          <ul className={styles.places}>
            {otherProvinces.map((p) => (
              <li key={p}>
                <span>
                  <span className={styles.placeName}>{p}</span>
                  <span className={styles.placeNote}>earlier presence, OCHA 3W</span>
                </span>
                <span className={styles.strong}>—</span>
              </li>
            ))}
            {districtPlaces.length === 0 && otherProvinces.length === 0 && <li className="caption">No places recorded yet.</li>}
          </ul>
          <p className="note">Families reached on Rana. Earlier presence from OCHA 3W reports.</p>
        </div>
      </section>

      {o.presence && o.presence.districts.length > 0 && <OrgPresenceSection presence={o.presence} id="listed" />}

      <section className="split">
        <div id="promises" className="wide section">
          <div className="section-head">
            <h2 className="h2">Promises</h2>
            {judged > 0 && (
              <span className="caption">
                {onTime} of {judged} earlier promises delivered on time
              </span>
            )}
          </div>
          {open.length + past.length === 0 ? (
            <p className={`caption ${styles.ruledEmpty}`}>No promises reported yet.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Promises, scrolls sideways">
              <table className={styles.table}>
                <thead>
                  <tr className={`thead ${styles.promiseGrid}`}>
                    <th scope="col">What</th>
                    <th scope="col">Where</th>
                    <th scope="col">Due</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {[...open, ...past.slice(0, 5)].map((p) => {
                    const item = lookup.get(p.itemCode);
                    const st = promiseStatus(p, today);
                    return (
                      <tr key={p.id} className={`trow ${styles.promiseGrid} ${styles.promiseRow}`}>
                        <td className={styles.what}>
                          <ItemIcon kind={item?.icon} size={20} />
                          {item ? quantityPhrase(item, p.quantity) : `${fmt(p.quantity)} × ${p.itemCode}`}
                        </td>
                        <td className={styles.text2}>{wherePhrase(p)}</td>
                        <td className={`mono ${styles.due}`}>{p.expectedBy ? fmtDayMonth(p.expectedBy) : '—'}</td>
                        <td>
                          <span className={tagClass(st.tone)}>{st.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div id="evidence" className="narrow section">
          <h2 className="h2">Evidence behind their entries</h2>
          <div className={`${styles.evidence} fade-rows`}>
            {([4, 3, 2, 1] as const).map((lvl, i) => (
              <div key={lvl} className={styles.evRow} style={{ ['--i' as string]: i }}>
                <Pips level={lvl} width={5} height={12} />
                <span className={styles.evLabel}>
                  <span>{EVIDENCE_LABEL[lvl]}</span>
                  <span className={styles.evTrack} aria-hidden="true">
                    <span className="grow-x" style={{ width: `${entries ? Math.round((100 * mix[lvl]) / entries) : 0}%` }} />
                  </span>
                </span>
                <span className={styles.evCount}>{fmt(mix[lvl])}</span>
              </div>
            ))}
          </div>
          {entries === 0 && <p className="caption">No entries yet, so no evidence to count.</p>}
          <p className="note">
            Level 1 self-reported · 2 photo with GPS · 3 signed distribution list or partner confirmation · 4 checked by a
            third-party monitor.
          </p>
        </div>
      </section>

      <section id="ledger" className="section">
        <div className="section-head">
          <h2 className="h2">Their ledger</h2>
          <span className="caption">{fmt(entries)} entries · corrections stay visible</span>
        </div>
        <ol className="ruled">
          {o.recent.length === 0 && <li className={styles.ledgerEmpty}>No deliveries reported yet.</li>}
          {o.recent.map((d) => {
            const first = d.lines[0];
            const withdrawn = d.status === 'withdrawn';
            const tag = withdrawn ? { label: 'Withdrawn', tone: 'grey' as TagTone } : evidenceTag(d);
            return (
              <li key={d.id} className={styles.ledgerRow}>
                <span className={`mono ${styles.time}`}>{fmtDayMonth(d.recordedAt)}</span>
                <ItemIcon kind={(first && lookup.get(first.itemCode)?.icon) || 'kit'} size={20} />
                <span className={styles.ledgerText}>
                  <strong className={withdrawn ? styles.struck : undefined}>{linesPhrase(d.lines, lookup)}</strong> in {wherePhrase(d)}
                  {withdrawn && d.withdrawnReason && <span className={styles.ledgerNote}>Withdrawn: {d.withdrawnReason}</span>}
                </span>
                <span className={tagClass(tag.tone)}>{tag.label}</span>
              </li>
            );
          })}
        </ol>
      </section>

      <section className={styles.facts}>
        <div>
          <h2 className={styles.factTitle}>Coordination contact</h2>
          <p className={styles.factText}>
            {o.contactEmail ? (
              <>
                Role address only: <a href={`mailto:${o.contactEmail}`}>{o.contactEmail}</a>
                {o.hqProvince ? ` · office in ${o.hqProvince}` : ''}. Messages go to whoever holds the role, so the contact
                survives staff changes.
              </>
            ) : (
              'This organisation has not given a coordination address yet.'
            )}
          </p>
        </div>
        <div>
          <h2 className={styles.factTitle}>Registration</h2>
          <p className={styles.factText}>
            {o.registrationNo
              ? `Registration no. ${o.registrationNo}${
                  o.status === 'verified' && o.joinedAt
                    ? `, checked by the Rana data team against the national register on ${fmtDate(o.joinedAt)}.`
                    : ', not yet checked.'
                }`
              : 'No registration number on file.'}
          </p>
        </div>
        <div>
          <h2 className={styles.factTitle}>What we never show</h2>
          <p className={styles.factText}>
            Names, phone numbers, ID numbers or faces of the people who received aid. Signed lists stay with the organisation;
            only the count and the evidence level are public.
          </p>
        </div>
      </section>

    </main>
  );
}

const EVIDENCE_LABEL: Record<number, string> = {
  4: 'Third-party checked',
  3: 'Signed list or partner confirmed',
  2: 'Photo with GPS',
  1: 'Self-reported',
};

function promiseStatus(
  p: PledgePublic & { fulfilledOn?: string | null; onTime?: boolean | null },
  today: string,
): { label: string; tone: TagTone } {
  if (p.status === 'fulfilled') return p.onTime === false ? { label: 'Delivered late', tone: 'grey' } : { label: 'Delivered on time', tone: 'blue' };
  if (p.status === 'withdrawn') return { label: 'Withdrawn', tone: 'grey' };
  if (p.status === 'expired') return { label: 'Expired', tone: 'alert' };
  if (p.expectedBy && p.expectedBy < today) {
    const late = Math.round((Date.parse(today) - Date.parse(p.expectedBy)) / DAY_MS);
    return { label: `Late by ${late} ${late === 1 ? 'day' : 'days'}`, tone: 'alert' };
  }
  return { label: 'On track', tone: 'blue' };
}
