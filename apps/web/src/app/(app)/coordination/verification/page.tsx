// W15 · Verification queue (design/canvas/W15-Verification.dc.html): entries waiting for a
// coordinator, the automatic checks, and the decision (level, ask, dispute, correction).
import type { Metadata } from 'next';
import Link from 'next/link';
import { EmptyState } from '@/components/states/EmptyState';
import { AutoSubmitSelect } from '@/components/filters/AutoSubmitSelect';
import { ItemIcon } from '@/components/ItemIcon';
import { authedGet, authedGetOptional, getMeta, publicGet, referenceNow } from '@/lib/api/server';
import type { DistributionPrivate, EmergencySummary, Item, Paged, QueueEntry, QueuePage } from '@/lib/api/types';
import { allowedLevels, entryChecks, hasWarning, queueFlag, suggestedLevel } from '@/lib/coordination';
import { fmt, fmtDateTime, fmtDayMonth, fmtDayTime, kabulToday } from '@/lib/format';
import { itemMap, linesPhrase, wherePhrase } from '@/lib/labels';
import { DecisionPanel } from './DecisionPanel';
import styles from './verification.module.css';
import { DELIVERED_DARK, ORANGE_TEXT } from '@/lib/palette';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Verification queue' };

type Search = { emergency?: string; filter?: string; entry?: string };

/** Entries read per list; the API pages at this size. */
const QUEUE_LIMIT = 100;
type Filter = 'waiting' | 'checks' | 'disputed' | 'done';

const VIA: Record<string, string> = { web: 'the website', ios: 'the iPhone app', android: 'the Android app', bulk: 'a bulk upload' };

function href(slug: string, filter: Filter, entry?: string): string {
  const q = new URLSearchParams({ emergency: slug });
  if (filter !== 'waiting') q.set('filter', filter);
  if (entry) q.set('entry', entry);
  return `/coordination/verification?${q.toString()}`;
}

export default async function VerificationPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = firstValues(await searchParams);
  const [emergencies, itemsRes, meta] = await Promise.all([
    publicGet<{ items: EmergencySummary[] }>('/emergencies?status=active'),
    publicGet<{ items: Item[] }>('/items'),
    getMeta(),
  ]);
  const chosen = emergencies.items.find((e) => e.slug === sp.emergency) ?? emergencies.items[0];
  if (!chosen) {
    return (
      <div className={styles.page}>
        <h1 className={styles.h1}>Verification queue</h1>
        <p className={styles.lead}>There is no active emergency, so nothing is waiting.</p>
      </div>
    );
  }
  const slug = encodeURIComponent(chosen.slug);
  const [waiting, disputed, verified] = await Promise.all([
    authedGet<QueuePage>(`/verification/queue?emergency=${slug}&status=submitted&limit=100`),
    authedGet<QueuePage>(`/verification/queue?emergency=${slug}&status=flagged&limit=100`),
    authedGetOptional<Paged<DistributionPrivate>>(`/distributions?emergency=${slug}&status=verified&limit=${QUEUE_LIMIT}`),
  ]);
  const items = itemMap(itemsRes.items);
  const today = kabulToday(referenceNow(meta));
  const counts = waiting.counts ?? disputed.counts;
  const flaggedByChecks = waiting.items.filter((e) => hasWarning(e, items));
  const checkedCount = verified?.items.length ?? 0;
  const doneToday = (verified?.items ?? []).filter((d) => d.history?.some((h) => h.action === 'verified' && kabulToday(h.at) === today));

  const filter: Filter = sp.filter === 'checks' || sp.filter === 'disputed' || sp.filter === 'done' ? sp.filter : 'waiting';
  const list: QueueEntry[] = filter === 'checks' ? flaggedByChecks : filter === 'disputed' ? disputed.items : filter === 'waiting' ? waiting.items : [];
  const selected = list.find((e) => e.id === sp.entry) ?? list[0] ?? null;
  const nextId = selected ? (list[list.indexOf(selected) + 1] ?? list[list.indexOf(selected) - 1])?.id : undefined;

  const filters: { key: Filter; label: string; n: number }[] = [
    { key: 'waiting', label: 'Waiting', n: counts?.submitted ?? waiting.items.length },
    { key: 'checks', label: 'Flagged by checks', n: flaggedByChecks.length },
    { key: 'disputed', label: 'Disputed', n: counts?.flagged ?? disputed.items.length },
    { key: 'done', label: 'Done today', n: counts?.doneToday ?? doneToday.length },
  ];

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <span className={styles.crumbs}>{chosen.title} / Verification</span>
          <h1 className={styles.h1}>Verification queue</h1>
          <p className={styles.lead}>
            Entries show on the public page straight away as “self-reported”. Checking the evidence raises the level. A dispute stays visible with its
            reason until it is resolved.
          </p>
        </div>
        <div className={styles.headTools}>
          {emergencies.items.length > 1 && (
            <form action="/coordination/verification" method="get">
              <AutoSubmitSelect
                name="emergency"
                label="Emergency"
                value={chosen.slug}
                options={emergencies.items.map((e) => ({ value: e.slug, label: e.title }))}
              />
              <noscript>
                <button type="submit" className="btn btn-sm">
                  Show
                </button>
              </noscript>
            </form>
          )}
          <nav aria-label="Filter" className="pill-group">
            {filters.map((f) => (
              <Link key={f.key} href={href(chosen.slug, f.key)} className="pill pill-32" aria-current={filter === f.key ? 'true' : undefined}>
                {f.label} · {fmt(f.n)}
              </Link>
            ))}
          </nav>
        </div>
      </div>

      <div className={styles.split}>
        {filter === 'done' ? (
          <ol className={styles.queue} aria-label="Entries checked today">
            {doneToday.length === 0 && <li className={styles.emptyRow}>Nothing checked yet today.</li>}
            {doneToday.map((d) => (
              <li key={d.id} className={styles.row}>
                <div className={styles.rowLink}>
                  <ItemIcon kind={items.get(d.lines[0]?.itemCode ?? '')?.icon} size={20} />
                  <span className={styles.rowText}>
                    <span className={styles.rowWhat}>{linesPhrase(d.lines, items)}</span>
                    <span className={styles.rowWho}>
                      {d.org.name} · {wherePhrase(d)}
                    </span>
                    <span className={styles.rowMeta}>
                      <span>{d.reference}</span>
                      <span className={styles.ok}>Level {d.level}</span>
                    </span>
                  </span>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <ol className={styles.queue} aria-label={filter === 'disputed' ? 'Disputed entries' : 'Entries waiting'}>
            {list.length === 0 && filter !== 'waiting' && (
              <li className={styles.emptyRow}>{filter === 'checks' ? 'No entry has a warning.' : 'No open disputes.'}</li>
            )}
            {list.map((e) => {
              const flag = queueFlag(e, items);
              const isSel = e.id === selected?.id;
              return (
                <li key={e.id} className={isSel ? `${styles.row} ${styles.rowSelected}` : styles.row}>
                  <Link href={`${href(chosen.slug, filter, e.id)}#detail`} className={styles.rowLink} aria-current={isSel ? 'true' : undefined}>
                    <ItemIcon kind={items.get(e.lines[0]?.itemCode ?? '')?.icon} size={20} />
                    <span className={styles.rowText}>
                      <span className={styles.rowWhat}>{linesPhrase(e.lines, items)}</span>
                      <span className={styles.rowWho}>
                        {e.org.name} · {wherePhrase(e)}
                      </span>
                      <span className={styles.rowMeta}>
                        <span>{fmtDayTime(e.recordedAt)}</span>
                        <span className={styles[flag.tone]}>{flag.text}</span>
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}

        <section id="detail" aria-label="Entry detail" className={styles.detail} tabIndex={-1}>
          {selected ? (
            <>
              <div className={styles.detailHead}>
                <span className={styles.eyebrow}>ENTRY {selected.reference} · DISTRIBUTION</span>
                <h2 className={styles.h2}>
                  {linesPhrase(selected.lines, items)} delivered in {wherePhrase(selected)}
                </h2>
                <span className={styles.detailMeta}>
                  {selected.org.name} · reported {fmtDateTime(selected.recordedAt)}
                  {selected.recordedVia ? ` from ${VIA[selected.recordedVia] ?? selected.recordedVia}` : ''} · {fmt(selected.householdsReached)} households ·
                  distribution date {fmtDayMonth(selected.deliveredOn)}
                </span>
                {selected.flagReason && <p className={styles.flagReason}>Disputed: {selected.flagReason}</p>}
                {selected.note && <p className={styles.orgNote}>Note from the organisation: “{selected.note}”</p>}
              </div>

              <div className={styles.block}>
                <h3 className={styles.blockTitle}>Evidence</h3>
                <Evidence entry={selected} />
              </div>

              <div className={styles.block}>
                <h3 className={styles.blockTitle}>Automatic checks</h3>
                <ul className={styles.checks}>
                  {entryChecks(selected, items).map((c) => (
                    <li key={c.key} className={styles.check}>
                      <CheckIcon tone={c.tone} />
                      <span className={styles.checkText}>
                        <span className={styles.checkName}>
                          <span className="sr-only">{c.tone === 'ok' ? 'Passed: ' : c.tone === 'warn' ? 'Warning: ' : 'Not checked: '}</span>
                          {c.name}
                        </span>
                        <span className={styles.checkDetail}>{c.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <DecisionPanel
                key={selected.id}
                entry={{ id: selected.id, reference: selected.reference, level: selected.level, status: selected.status, householdsReached: selected.householdsReached }}
                lines={selected.lines.map((l) => ({ itemCode: l.itemCode, quantity: l.quantity, name: items.get(l.itemCode)?.name ?? l.itemCode }))}
                allowed={allowedLevels(selected)}
                suggested={suggestedLevel(selected)}
                nextHref={nextId ? `${href(chosen.slug, filter, nextId)}#detail` : href(chosen.slug, filter)}
              />
            </>
          ) : filter === 'waiting' && list.length === 0 ? (
            <EmptyState icon="checked" title="Queue is clear" action={{ href: href(chosen.slug, 'done'), label: 'See checked entries' }}>
              {checkedCount > 0
                ? `All ${fmt(checkedCount)}${checkedCount >= QUEUE_LIMIT ? '+' : ''} entries in this emergency have been checked. `
                : 'Every entry in this emergency has been checked. '}
              New entries arrive here as organisations report.
            </EmptyState>
          ) : (
            <p className={styles.lead}>{filter === 'done' ? 'Entries checked today are listed on the left.' : 'Choose an entry to check it.'}</p>
          )}
        </section>
      </div>
    </div>
  );
}

function Evidence({ entry }: { entry: QueueEntry }) {
  const photos = entry.photos?.length ? entry.photos : entry.photoUploadIds.map((id) => ({ id, gpsInsideDistrict: null, takenAt: null }));
  if (!photos.length && !entry.signedListUploadId) return <p className={styles.none}>No photos or list were attached.</p>;
  return (
    <div className={styles.evidence}>
      {photos.map((p, i) => (
        <figure key={p.id} className={styles.figure}>
          <a href={`/bff/uploads/${encodeURIComponent(p.id)}`} target="_blank" rel="noopener noreferrer" className={styles.thumb}>
            {/* eslint-disable-next-line @next/next/no-img-element -- private upload streamed through the BFF; next/image cannot forward the session */}
            <img src={`/bff/uploads/${encodeURIComponent(p.id)}`} alt={`Photo ${i + 1} of the distribution`} width={150} height={108} loading="lazy" />
          </a>
          <figcaption className={styles.caption}>
            Photo {i + 1}
            <span className={styles.captionMeta}>
              {[p.takenAt ? fmtDayTime(p.takenAt) : null, p.gpsInsideDistrict === true ? 'GPS inside the district' : p.gpsInsideDistrict === false ? 'GPS outside the district' : 'no GPS']
                .filter(Boolean)
                .join(' · ')}
            </span>
          </figcaption>
        </figure>
      ))}
      {entry.signedListUploadId && (
        <figure className={styles.figure}>
          <a href={`/bff/uploads/${encodeURIComponent(entry.signedListUploadId)}`} target="_blank" rel="noopener noreferrer" className={styles.docThumb}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M6 3.5h8l4 4v13H6zM14 3.5v4h4M9 12h6M9 15.5h6" />
            </svg>
            <span className="sr-only">Open the signed list</span>
          </a>
          <figcaption className={styles.caption}>
            Signed list
            <span className={styles.captionMeta}>names hidden from public</span>
          </figcaption>
        </figure>
      )}
    </div>
  );
}

function CheckIcon({ tone }: { tone: 'ok' | 'warn' | 'none' }) {
  if (tone === 'ok')
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={DELIVERED_DARK} strokeWidth="2.2" aria-hidden="true">
        <path d="m5 12.5 4.5 4.5L19 7.5" />
      </svg>
    );
  if (tone === 'warn')
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={ORANGE_TEXT} strokeWidth="2.2" aria-hidden="true">
        <path d="M12 4.5 21 19.5H3zM12 10v4.5M12 17v.5" />
      </svg>
    );
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6B727C" strokeWidth="2.2" aria-hidden="true">
      <path d="M6 12h12" />
    </svg>
  );
}
