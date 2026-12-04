// W14 · Needs assessments (design/canvas/W14-Assessment.dc.html): field assessments per
// district, the one being reviewed, and how accepting it changes Need.
import type { Metadata } from 'next';
import Link from 'next/link';
import { AutoSubmitSelect } from '@/components/filters/AutoSubmitSelect';
import { ItemIcon } from '@/components/ItemIcon';
import { authedGet, publicGet } from '@/lib/api/server';
import type { Assessment, EmergencySummary, GridResponse, Item, Paged } from '@/lib/api/types';
import { fmt, fmtDate, fmtDayMonth, fmtDelta } from '@/lib/format';
import { itemMap } from '@/lib/labels';
import { AssessmentDecision, ReviewNoteProvider, ReviewerNoteField } from './AssessmentDecision';
import styles from './assessments.module.css';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Needs assessments' };

type Search = { emergency?: string; a?: string };

const METHOD: Record<string, string> = {
  observed: 'Observed by the team',
  elder_or_shura: 'Elders or shura',
  phone: 'By phone',
  walk_through: 'Walk-through',
};
const ACCESS: Record<string, string> = {
  truck: 'Reachable by truck',
  small_car: 'Small car only',
  on_foot: 'Reachable on foot only',
  cut_off: 'Cut off',
};
const CONFIDENCE: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' };
const STATUS: Record<Assessment['status'], { label: string; cls: string }> = {
  in_review: { label: 'In review', cls: 'stInReview' },
  accepted: { label: 'Accepted', cls: 'stAccepted' },
  sent_back: { label: 'Sent back', cls: 'stSentBack' },
};

function areaOf(a: Assessment): { name: string; level: string } {
  if (a.place) return { name: a.place.name, level: `Village in ${a.districtName}` };
  return { name: a.districtName, level: a.villages.length ? `District · ${a.villages.length} ${a.villages.length === 1 ? 'village' : 'villages'}` : 'District' };
}

export default async function AssessmentsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const [emergencies, itemsRes] = await Promise.all([
    publicGet<{ items: EmergencySummary[] }>('/emergencies?status=active'),
    publicGet<{ items: Item[] }>('/items'),
  ]);
  const chosen = emergencies.items.find((e) => e.slug === sp.emergency) ?? emergencies.items[0];
  if (!chosen) {
    return (
      <div className={styles.page}>
        <h1 className={styles.h1}>Needs assessments</h1>
        <p className={styles.lead}>There is no active emergency.</p>
      </div>
    );
  }
  const slug = encodeURIComponent(chosen.slug);
  const [list, grid] = await Promise.all([
    authedGet<Paged<Assessment>>(`/assessments?emergency=${slug}&limit=200`),
    publicGet<GridResponse>(`/emergencies/${slug}/grid`),
  ]);
  const items = itemMap(itemsRes.items);
  const assessed = new Set(list.items.map((a) => a.districtPcode));
  const needed = grid.rows.filter((r) => !assessed.has(r.districtPcode));
  const order: Record<Assessment['status'], number> = { in_review: 0, sent_back: 1, accepted: 2 };
  const rows = [...list.items].sort((x, y) => order[x.status] - order[y.status] || y.submittedAt.localeCompare(x.submittedAt));
  const open = rows.find((a) => a.id === sp.a) ?? rows.find((a) => a.status === 'in_review') ?? rows[0] ?? null;
  const base = `/coordination/assessments?emergency=${slug}`;

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <span className={styles.crumbs}>{chosen.title} / Needs assessments</span>
          <h1 className={styles.h1}>Needs assessments</h1>
          <p className={styles.lead}>
            Field assessments replace the first damage figures. Nothing changes the public Need until a reviewer accepts it, and every change keeps its
            before and after.
          </p>
        </div>
        {emergencies.items.length > 1 && (
          <form action="/coordination/assessments" method="get">
            <AutoSubmitSelect name="emergency" label="Emergency" value={chosen.slug} options={emergencies.items.map((e) => ({ value: e.slug, label: e.title }))} />
            <noscript>
              <button type="submit" className="btn btn-sm">
                Show
              </button>
            </noscript>
          </form>
        )}
      </div>

      <section aria-labelledby="list-h" className={styles.listSection}>
        <h2 id="list-h" className="sr-only">
          Assessments
        </h2>
        <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Assessments, scrolls sideways">
          <table className={styles.table}>
            <thead>
              <tr className={`${styles.grid} ${styles.thead}`}>
                <th scope="col">Area</th>
                <th scope="col">Source</th>
                <th scope="col">Field dates</th>
                <th scope="col">Confidence</th>
                <th scope="col" className={styles.num}>
                  Families, change
                </th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const area = areaOf(a);
                const st = STATUS[a.status];
                const isOpen = a.id === open?.id;
                return (
                  <tr key={a.id} className={isOpen ? `${styles.grid} ${styles.row} ${styles.rowOpen}` : `${styles.grid} ${styles.row}`}>
                    <th scope="row" className={styles.area}>
                      <Link href={`${base}&a=${encodeURIComponent(a.id)}#review`} className={styles.areaLink} aria-current={isOpen ? 'true' : undefined}>
                        {area.name}
                      </Link>
                      <span className={styles.areaLevel}>{area.level}</span>
                    </th>
                    <td className={styles.text2}>
                      {a.org.name}
                      {a.method ? ` · ${METHOD[a.method] ?? a.method}` : ''}
                    </td>
                    <td className={styles.graphite}>{fmtDayMonth(a.assessedOn)}</td>
                    <td className={styles.text2}>{a.confidence ? CONFIDENCE[a.confidence] : '—'}</td>
                    <td className={`${styles.num} ${styles.strong}`}>{fmtDelta(a.familiesChange)}</td>
                    <td>
                      <span className={`${styles.status} ${styles[st.cls]}`}>{st.label}</span>
                    </td>
                  </tr>
                );
              })}
              {needed.map((r) => (
                <tr key={r.districtPcode} className={`${styles.grid} ${styles.row}`}>
                  <th scope="row" className={styles.area}>
                    {r.districtName}
                    <span className={styles.areaLevel}>District</span>
                  </th>
                  <td className={styles.text2}>None yet</td>
                  <td className={styles.graphite}>—</td>
                  <td className={styles.text2}>—</td>
                  <td className={`${styles.num} ${styles.strong}`}>—</td>
                  <td>
                    <span className={`${styles.status} ${styles.stNeeded}`}>Needed</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {open && <Review a={open} items={items} />}
    </div>
  );
}

function Review({ a, items }: { a: Assessment; items: Map<string, Item> }) {
  const area = areaOf(a);
  const totals = a.villages.reduce(
    (t, v) => ({ families: t.families + v.families, destroyed: t.destroyed + v.homesDestroyed, damaged: t.damaged + v.homesDamaged }),
    { families: 0, destroyed: 0, damaged: 0 },
  );
  const tentLike = a.needPreview.find((p) => items.get(p.itemCode)?.needRule === 'per_destroyed_home');
  return (
    <ReviewNoteProvider>
      <section id="review" aria-labelledby="review-h" className={styles.review} tabIndex={-1}>
        <div className={styles.reviewHead}>
          <div className={styles.reviewTitle}>
            <span className={styles.eyebrow}>{STATUS[a.status].label.toUpperCase()}</span>
            <h2 id="review-h" className={styles.h2}>
              {area.name} {a.place ? 'village' : 'district'}
              {a.method ? ` · ${METHOD[a.method]?.toLowerCase() ?? a.method}` : ''}
            </h2>
            <span className={styles.reviewMeta}>
              Submitted {fmtDate(a.submittedAt)} by {a.org.name}
              {a.villages.length ? ` · ${a.villages.length} ${a.villages.length === 1 ? 'village' : 'villages'} visited` : ''} ·{' '}
              <span className="mono">{a.districtPcode}</span>
            </span>
          </div>
          {a.status === 'in_review' && <AssessmentDecision id={a.id} area={area.name} />}
        </div>

        <div className={styles.columns}>
          <div className={styles.colMain}>
            <dl className={styles.facts}>
              <div>
                <dt>Method</dt>
                <dd>{a.method ? METHOD[a.method] : 'Not given'}</dd>
              </div>
              <div>
                <dt>Confidence</dt>
                <dd>{a.confidence ? CONFIDENCE[a.confidence] : 'Not given'}</dd>
              </div>
              <div>
                <dt>Access</dt>
                <dd>{a.access ? ACCESS[a.access] : 'Not given'}</dd>
              </div>
              <div>
                <dt>Field date</dt>
                <dd>{fmtDate(a.assessedOn)}</dd>
              </div>
            </dl>

            <div className={styles.block}>
              <h3 className={styles.blockTitle}>{a.villages.length ? 'Damage, by village visited' : 'Damage found'}</h3>
              <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Damage by village, scrolls sideways">
                <table className={styles.villages}>
                  <thead>
                    <tr className={`${styles.vGrid} ${styles.vHead}`}>
                      <th scope="col">{a.villages.length ? 'Village' : 'Area'}</th>
                      <th scope="col" className={styles.num}>
                        Families
                      </th>
                      <th scope="col" className={styles.num}>
                        Destroyed
                      </th>
                      <th scope="col" className={styles.num}>
                        Damaged
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(a.villages.length ? a.villages : [{ name: area.name, place: a.place, families: a.families, homesDestroyed: a.homesDestroyed, homesDamaged: a.homesDamaged }]).map(
                      (v, i) => (
                        <tr key={`${v.place?.id ?? v.name}-${i}`} className={`${styles.vGrid} ${styles.vRow}`}>
                          <th scope="row">{v.place?.name ?? v.name}</th>
                          <td className={styles.num}>{fmt(v.families)}</td>
                          <td className={styles.num}>{fmt(v.homesDestroyed)}</td>
                          <td className={styles.num}>{fmt(v.homesDamaged)}</td>
                        </tr>
                      ),
                    )}
                  </tbody>
                  {a.villages.length > 1 && (
                    <tfoot>
                      <tr className={`${styles.vGrid} ${styles.vTotal}`}>
                        <th scope="row">
                          {a.villages.length} villages
                        </th>
                        <td className={styles.num}>{fmt(totals.families)}</td>
                        <td className={styles.num}>{fmt(totals.destroyed)}</td>
                        <td className={styles.num}>{fmt(totals.damaged)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              {a.villages.length > 0 && (
                <span className={styles.note}>
                  District total sent: {fmt(a.families)} families, {fmt(a.homesDestroyed)} destroyed and {fmt(a.homesDamaged)} damaged homes.
                </span>
              )}
              {a.familiesWithoutShelter != null && (
                <span className={styles.note}>
                  Without shelter tonight: {fmt(a.familiesWithoutShelter)} of the {fmt(a.families)} families. It does not change the need.
                </span>
              )}
            </div>
            {a.note && (
              <div className={styles.block}>
                <h3 className={styles.blockTitle}>Note from the team</h3>
                <p className={styles.text}>{a.note}</p>
              </div>
            )}
          </div>

          <div className={styles.colSide}>
            <div className={styles.block}>
              <h3 className={styles.blockTitle}>Priority needs, as ranked by the community</h3>
              {a.priorityNeeds.length === 0 ? (
                <p className={styles.note}>None recorded.</p>
              ) : (
                <ol className={styles.priorities}>
                  {a.priorityNeeds.map((p, i) => {
                    const it = items.get(p);
                    return (
                      <li key={`${p}-${i}`} className={styles.priority}>
                        <span className={styles.rank}>{i + 1}</span>
                        <ItemIcon kind={it?.icon} size={20} />
                        <span className={styles.priorityName}>{it?.name ?? p}</span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            <div className={styles.block}>
              <div className={styles.diffHead}>
                <h3 className={styles.blockTitle}>How this changes Need in {area.name}</h3>
                <span className={styles.note}>before → after</span>
              </div>
              {a.needPreview.length === 0 ? (
                <p className={styles.note}>No change to Need.</p>
              ) : (
                <table className={styles.diff}>
                  <caption className="sr-only">Need before and after accepting</caption>
                  <thead className="sr-only">
                    <tr>
                      <th scope="col">Item</th>
                      <th scope="col">Before</th>
                      <th scope="col">After</th>
                      <th scope="col">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.needPreview.map((p) => {
                      const it = items.get(p.itemCode);
                      const delta = p.after - p.before;
                      return (
                        <tr key={p.itemCode} className={styles.diffRow}>
                          <td aria-hidden="true">
                            <ItemIcon kind={it?.icon} size={18} color="#4B525C" />
                          </td>
                          <th scope="row">{it?.name ?? p.itemCode}</th>
                          <td className={`${styles.num} ${styles.graphite}`}>{fmt(p.before)}</td>
                          <td className={styles.num}>{fmt(p.after)}</td>
                          <td className={`${styles.num} ${delta > 0 ? styles.up : delta < 0 ? styles.down : ''}`}>{fmtDelta(delta)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {a.current && (
                <p className={styles.text}>
                  Accepting changes the families counted in {area.name} from {fmt(a.current.families)} to {fmt(a.families)}
                  {tentLike ? ` and the ${(items.get(tentLike.itemCode)?.name ?? '').toLowerCase()} need from ${fmt(tentLike.before)} to ${fmt(tentLike.after)}` : ''}.
                  Promises already made stay valid.
                </p>
              )}
            </div>
            {a.status === 'in_review' ? (
              <ReviewerNoteField id={a.id} className={styles.block} labelClassName={styles.blockTitle} />
            ) : (
              a.reviewerNote && (
                <div className={styles.block}>
                  <h3 className={styles.blockTitle}>Reviewer note (public)</h3>
                  <p className={styles.text}>{a.reviewerNote}</p>
                </div>
              )
            )}
          </div>
        </div>
      </section>
    </ReviewNoteProvider>
  );
}
