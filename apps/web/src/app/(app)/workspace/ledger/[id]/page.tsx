// W24 · Distribution detail (design/canvas/W24-DistributionDetail.dc.html): the private
// view of one entry with the coordinator's correction, evidence, history and withdraw.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ItemIcon } from '@/components/ItemIcon';
import { History } from '@/components/workspace/History';
import { ApiError } from '@/lib/api/problem';
import { authedGet, authedGetOptional, publicGet } from '@/lib/api/server';
import type { DistributionPrivate, EmergencySummary, Item, Me, Paged, PledgePublic } from '@/lib/api/types';
import { fmt, fmtDate, fmtDayTime } from '@/lib/format';
import { itemPhrase } from '@/lib/gap';
import { evidenceWords, itemMap, linesPhrase, pledgeRef, wherePhrase } from '@/lib/labels';
import { ApproveEntry, CorrectionPanel, EditEntry, ReplyForm, WithdrawForm } from './EntryActions';
import styles from './detail.module.css';
import { firstValues } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Entry' };

const VIA: Record<string, string> = { web: 'on the website', ios: 'on the iPhone app', android: 'on the Android app', bulk: 'by bulk upload' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EntryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  const { id } = await params;
  const sp = firstValues(await searchParams);
  if (!UUID.test(id)) notFound();
  let d: DistributionPrivate;
  try {
    d = await authedGet<DistributionPrivate>(`/distributions/${id}`);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) notFound();
    throw e;
  }
  const [me, itemsRes, emergencies, pledges] = await Promise.all([
    authedGet<Me>('/me'),
    publicGet<{ items: Item[] }>('/items'),
    publicGet<{ items: EmergencySummary[] }>('/emergencies'),
    authedGetOptional<Paged<PledgePublic>>('/pledges?mine=true&limit=200'),
  ]);
  const items = itemMap(itemsRes.items);
  const emergencyTitle = d.emergencySlug ? emergencies.items.find((e) => e.slug === d.emergencySlug)?.title : undefined;
  const pc = d.proposedCorrection ?? null;
  const pcItem = pc ? items.get(pc.itemCode) : undefined;
  const editable = d.status === 'submitted' || d.status === 'flagged' || d.status === 'pending_approval';
  const withdrawn = d.status === 'withdrawn';
  const reached = d.reached;
  const people = reached ? (reached.women ?? 0) + (reached.men ?? 0) + (reached.girls ?? 0) + (reached.boys ?? 0) : 0;
  const statusTag =
    d.status === 'flagged'
      ? { label: 'Flagged by coordinator', cls: styles.sqAlert }
      : d.status === 'rejected'
        ? { label: 'Rejected', cls: styles.sqAlert }
        : d.status === 'withdrawn'
          ? { label: 'Withdrawn', cls: styles.sqGrey }
          : d.status === 'pending_approval'
            ? { label: 'Waiting for approval', cls: styles.sqGrey }
            : d.status === 'verified'
              ? { label: 'Verified', cls: styles.sqBlue }
              : { label: 'Submitted', cls: styles.sqGrey };
  const evidence = evidenceWords(d.level);
  const waitingAnswer = !!pc || d.status === 'flagged' || !!d.beingChecked;
  const flagHistory = [...d.history].reverse().find((h) => h.action === 'flagged' || h.action === 'asked' || h.action === 'correction_proposed');
  const isOrgAdmin = me.user.role === 'org_admin';

  return (
    <>
      <nav aria-label="Breadcrumb" className={styles.crumbs}>
        <Link href="/workspace/ledger">Our ledger</Link> / {d.reference}
      </nav>
      {sp.created && (
        <p role="status" className="callout">
          {d.status === 'pending_approval'
            ? 'Sent to your manager. It becomes public once approved.'
            : 'Added to the ledger. It counts in the gap now and appears on the public pages within a minute.'}
        </p>
      )}
      <div className={styles.head}>
        <div className={styles.headText}>
          <span className={styles.tags}>
            <span className={styles.ref}>{d.reference} · DISTRIBUTION</span>
            <span className={`${styles.sq} ${statusTag.cls}`}>{statusTag.label}</span>
            <span className={`${styles.sq} ${styles.sqBlue}`}>
              Level {d.level} · {evidence}
            </span>
            {d.version && d.version > 1 ? <span className={`${styles.sq} ${styles.sqGrey}`}>Version {d.version}</span> : null}
          </span>
          <h1 className={`${styles.h1} ${withdrawn ? styles.h1Struck : ''}`}>
            {linesPhrase(d.lines, items)} in {wherePhrase(d)}
          </h1>
          <span className={styles.sub}>
            {emergencyTitle ? `${emergencyTitle} · ` : ''}
            {d.districtName} · delivered {fmtDate(d.deliveredOn)}
          </span>
        </div>
        <div className={styles.actions}>
          <a href={`/bff/distributions/${d.id}/receipt.pdf`} className="btn btn-sm">
            Download receipt (PDF)
          </a>
          {editable && (
            <a href="#edit" className="btn btn-sm">
              Edit entry
            </a>
          )}
          {!withdrawn && d.status !== 'rejected' && (
            <a href="#withdraw" className="btn btn-sm btn-danger">
              Withdraw
            </a>
          )}
        </div>
      </div>

      {d.status === 'pending_approval' && isOrgAdmin && <ApproveEntry id={d.id} />}

      {pc ? (
        <section id="correction" aria-labelledby="flag-h" className={styles.flag}>
          <h2 id="flag-h" className={styles.flagH}>
            {pc.by} asks you to correct the {pc.field === 'quantity' ? 'quantity' : 'number of households'}
          </h2>
          {pc.note && (
            <p className={styles.flagText}>
              “{pc.note}” {pc.by}, {fmtDayTime(pc.at)}
            </p>
          )}
          <div className={styles.flagNums}>
            <span>
              You reported <del>{fmt(pc.from)}</del>
            </span>
            <span>
              Proposed <strong>{fmt(pc.to)}</strong>
            </span>
            <span className={styles.flagNote}>The public ledger shows {fmt(pc.from)} with a “being checked” note until you answer.</span>
          </div>
          <CorrectionPanel
            id={d.id}
            to={pc.to}
            diff={pc.field === 'quantity' ? pc.from - pc.to : 0}
            itemName={pcItem ? itemPhrase(pcItem, pc.from - pc.to) : ''}
            itemCode={pc.itemCode}
          />
        </section>
      ) : d.status === 'flagged' ? (
        <section id="correction" aria-labelledby="flag-h" className={styles.flag}>
          <h2 id="flag-h" className={styles.flagH}>
            {flagHistory?.by ?? 'A coordinator'} has a question about this entry
          </h2>
          <p className={styles.flagText}>{d.flagReason ?? flagHistory?.note ?? 'Check the entry and reply below.'}</p>
          <div className={styles.actions}>
            {editable && (
              <a href="#edit" className="btn btn-primary btn-sm" style={{ height: 40 }}>
                Correct the entry
              </a>
            )}
            <a href="#reply" className="btn btn-sm" style={{ height: 40 }}>
              Reply
            </a>
          </div>
        </section>
      ) : null}

      <div className={styles.cols}>
        <div className={styles.main}>
          <section className={styles.section} aria-labelledby="given-h">
            <div className={styles.sectionHead}>
              <h2 id="given-h" className={styles.h2}>
                What was given
              </h2>
            </div>
            {d.lines.map((l, i) => {
              const item = items.get(l.itemCode);
              const pledgeId = d.linePledges?.find((x) => x.itemCode === l.itemCode && x.quantity === l.quantity)?.pledgeId ?? d.linePledges?.[i]?.pledgeId ?? null;
              const pledge = pledgeId ? pledges?.items.find((p) => p.id === pledgeId) : undefined;
              return (
                <div key={`${l.itemCode}-${i}`} className={styles.line}>
                  {item ? <ItemIcon kind={item.icon} size={22} /> : <span />}
                  <span className={styles.lineName}>
                    <span>{item?.name ?? l.itemCode}</span>
                    <span className={styles.code}>{l.itemCode}</span>
                  </span>
                  <span className={styles.qty}>{fmt(l.quantity)}</span>
                  <span className={styles.against}>
                    {pledgeId ? `against ${pledgeRef(pledgeId, pledge?.reference)}${pledge ? ` (${fmt(pledge.quantity)})` : ''}` : 'not promised beforehand'}
                  </span>
                </div>
              );
            })}
          </section>

          <section className={styles.section} aria-labelledby="details-h">
            <div className={styles.sectionHead}>
              <h2 id="details-h" className={styles.h2}>
                Details
              </h2>
            </div>
            <dl>
              <div className={styles.detail}>
                <dt>Village</dt>
                <dd>
                  {d.place ? `${d.place.name}${d.place.code ? ` (${d.place.code})` : ''}, ` : ''}
                  {d.districtName}
                  {d.place && !d.place.confirmed ? ' · new village, waiting for a coordinator to confirm' : ''}
                </dd>
              </div>
              <div className={styles.detail}>
                <dt>Delivered on</dt>
                <dd>{fmtDate(d.deliveredOn)}</dd>
              </div>
              <div className={styles.detail}>
                <dt>Families reached</dt>
                <dd>
                  {fmt(reached?.families ?? d.householdsReached)}
                  {reached?.femaleHeadedFamilies ? ` · ${fmt(reached.femaleHeadedFamilies)} headed by a woman` : ''}
                  {reached?.peopleWithDisabilities ? ` · ${fmt(reached.peopleWithDisabilities)} with a person with a disability` : ''}
                </dd>
              </div>
              {people > 0 && reached && (
                <div className={styles.detail}>
                  <dt>People reached</dt>
                  <dd>
                    {fmt(people)} · women {fmt(reached.women ?? 0)} · men {fmt(reached.men ?? 0)} · girls {fmt(reached.girls ?? 0)} · boys {fmt(reached.boys ?? 0)}
                  </dd>
                </div>
              )}
              <div className={styles.detail}>
                <dt>Recorded by</dt>
                <dd>
                  {d.recordedBy.name}
                  {d.recordedVia ? ` ${VIA[d.recordedVia]}` : ''}
                  {d.recordedOffline ? ', offline' : ''}, {fmtDayTime(d.recordedAt)}
                </dd>
              </div>
              {d.gps && (
                <div className={styles.detail}>
                  <dt>GPS</dt>
                  <dd className="mono" style={{ fontSize: 13 }}>
                    {d.gps.lat.toFixed(4)}, {d.gps.lon.toFixed(4)} ± {Math.round(d.gps.accuracyM)} m · private
                  </dd>
                </div>
              )}
              {d.note && (
                <div className={styles.detail}>
                  <dt>Note (public)</dt>
                  <dd>{d.note}</dd>
                </div>
              )}
              {withdrawn && (
                <div className={styles.detail}>
                  <dt>Withdrawn (public reason)</dt>
                  <dd>{d.withdrawnReason ?? '—'}</dd>
                </div>
              )}
            </dl>
          </section>

          {editable && <EditEntry id={d.id} lines={d.lines.map((l) => ({ itemCode: l.itemCode, quantity: l.quantity, name: items.get(l.itemCode)?.name ?? l.itemCode }))} households={d.householdsReached} />}

          <section className={`${styles.section} ${styles.sectionGap}`} aria-labelledby="evidence-h">
            <div className={styles.sectionHead}>
              <h2 id="evidence-h" className={styles.h2}>
                Evidence
              </h2>
              <span className={styles.headNote}>private to your organisation and coordinators</span>
            </div>
            {d.photoUploadIds.length > 0 && (
              <div className={styles.photos}>
                {d.photoUploadIds.map((u, i) => {
                  const meta = d.photos?.find((p) => p.id === u);
                  return (
                  <figure key={u} className={styles.photo}>
                    {/* Private file served through the BFF with the session cookie; not optimised by next/image on purpose. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/bff/uploads/${u}`} alt={`Photo ${i + 1} of the distribution`} width={400} height={300} loading="lazy" decoding="async" />
                    <figcaption style={{ display: 'flex', flexDirection: 'column' }}>
                      <span>Photo {i + 1}{meta?.takenAt ? `, ${fmtDayTime(meta.takenAt)}` : ''}</span>
                      <span style={{ fontSize: 12, color: meta?.gpsInsideDistrict ? 'var(--cobalt-dark)' : 'var(--orange-text)' }}>
                        {meta?.gpsInsideDistrict === true ? `GPS inside ${d.districtName}` : meta?.gpsInsideDistrict === false ? `GPS outside ${d.districtName}` : 'No GPS in the file'}
                      </span>
                    </figcaption>
                  </figure>
                  );
                })}
              </div>
            )}
            {d.signedListUploadId && (
              <div className={styles.listFile}>
                <span className={styles.ext}>FILE</span>
                <span className={styles.listText}>
                  <span>Signed distribution list</span>
                  <span className={styles.listMeta}>names and thumbprints · never public</span>
                </span>
                <a href={`/bff/uploads/${d.signedListUploadId}`} className="btn btn-sm" target="_blank" rel="noopener noreferrer">
                  Open
                </a>
              </div>
            )}
            {!d.photoUploadIds.length && !d.signedListUploadId && (
              <p className={styles.empty}>No evidence attached. A GPS photo moves the entry to level 2; the signed list to level 3.</p>
            )}
          </section>
        </div>

        <aside className={styles.aside}>
          <section className={`${styles.section} ${styles.sectionGap}`} aria-labelledby="public-h" style={{ gap: 10 }}>
            <div className={styles.sectionHead}>
              <h2 id="public-h" className={styles.h2}>
                How the public sees it
              </h2>
            </div>
            {d.status === 'pending_approval' ? (
              <p className={styles.public}>Not public yet: waiting for approval.</p>
            ) : d.status === 'rejected' ? (
              <p className={styles.public}>Not shown: a coordinator rejected this entry.</p>
            ) : (
              <p className={styles.public} style={withdrawn ? { textDecoration: 'line-through' } : undefined}>
                <strong>{d.org.name}</strong> delivered <strong>{linesPhrase(d.lines, items)}</strong> in {wherePhrase(d)}. {fmtDate(d.deliveredOn)} · {evidence}
                {waitingAnswer ? (
                  <>
                    {' '}
                    · <span className={styles.checking}>being checked</span>
                  </>
                ) : null}
              </p>
            )}
            {withdrawn && d.withdrawnReason && <p className={styles.public}>Reason shown: “{d.withdrawnReason}”</p>}
          </section>

          <section className={`${styles.section} ${styles.sectionGap}`} aria-labelledby="history-h">
            <div className={styles.sectionHead}>
              <h2 id="history-h" className={styles.h2}>
                History
              </h2>
            </div>
            <History
              variant="dots"
              entries={d.history}
              extra={[
                ...(d.replies ?? []).map((r) => ({ at: r.at, title: `Reply from ${r.org}`, by: r.by, note: r.message })),
                ...(waitingAnswer ? [{ at: '', title: 'Your answer', by: `Waiting · ${d.org.name}`, tone: 'pending' as const }] : []),
              ]}
            />
          </section>

          {!withdrawn && <ReplyForm id={d.id} />}
          {!withdrawn && d.status !== 'rejected' && <WithdrawForm id={d.id} />}
        </aside>
      </div>
    </>
  );
}
