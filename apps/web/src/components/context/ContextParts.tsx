// Context from public data on the district, organisation and emergency pages
// (design/NEW_SCREENS.md "Context from public data"). Server components; every block names its source and date.
import Link from 'next/link';
import { BarList } from '@/components/charts/BarList';
import { NEED_RAMP } from '@/lib/palette';
import type { DistrictFacilities, DistrictNeeds, DistrictPresence, OrgPresence, SatelliteDamage } from '@/lib/api/types';
import { NEEDS_SECTOR_LABEL, isSevere, needShare, needsBasisNote, presenceByProvince, quarterLabel, severityLabel } from '@/lib/context';
import { fmt, fmtDate, joinWords } from '@/lib/format';
import styles from './Context.module.css';

/** Organisations listed before "Show all" on a district. */
const PRESENCE_SHOWN = 12;

/** An https link from the API, or nothing (never http, javascript: or data:). */
export function safeHttp(url: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function NeedsColumn({ needs, population }: { needs: DistrictNeeds; population: number }) {
  const share = needShare(needs.peopleInNeed, population);
  const basis = needsBasisNote(needs);
  return (
    <div className={styles.col}>
      <div className={styles.colHead}>
        <h2 className="h2-22">Humanitarian needs {needs.year}</h2>
        <span className={styles.colNote}>people in need</span>
      </div>
      <dl className={styles.rows}>
        <div className={`${styles.row} ${styles.rowLead}`}>
          <dt>
            People in need
            <span className={styles.rowNote}>{share === null ? 'all sectors together' : `${share}% of the population estimate`}</span>
          </dt>
          <dd>{fmt(needs.peopleInNeed)}</dd>
        </div>
        <div className={styles.row}>
          <dt>
            Severity
            <span className={styles.rowNote}>all sectors together, phase 1 to 5</span>
          </dt>
          <dd className={isSevere(needs.severity) ? styles.severe : undefined}>{severityLabel(needs.severity)}</dd>
        </div>
      </dl>
      {needs.sectors.some((s) => s.peopleInNeed !== null) && (
        <BarList
          label={`People in need by sector, ${needs.year}`}
          series={[{ id: 'pin', label: 'People in need', colour: NEED_RAMP[3] }]}
          rows={needs.sectors
            .filter((x) => x.peopleInNeed !== null)
            .sort((a, b) => (b.peopleInNeed ?? 0) - (a.peopleInNeed ?? 0))
            .map((x) => ({
              key: x.sector,
              label: NEEDS_SECTOR_LABEL[x.sector],
              sub: x.severity ? severityLabel(x.severity) : undefined,
              values: [x.peopleInNeed ?? 0],
            }))}
        />
      )}
      <p className="note">
        Source: {needs.source}, published {fmtDate(needs.publishedOn)}. The overall figure counts each person once. Sector
        figures are each sector&apos;s own estimate: they overlap, and one can be higher than the overall figure, as in the source.
        {basis ? ` ${basis}` : ''}
      </p>
    </div>
  );
}

export function FacilitiesColumn({ facilities }: { facilities: DistrictFacilities }) {
  const h = facilities.health;
  const e = facilities.education;
  const rows: [string, string, number][] = [
    ['Hospitals', 'health', h.hospital],
    ['Clinics and health posts', 'health', h.clinic],
    ['Pharmacies', 'health', h.pharmacy],
    ['Other health places', 'dentists, laboratories and others', h.other],
    ['Schools', 'including kindergartens', e.school],
    ['Universities and colleges', 'education', e.higher],
  ];
  return (
    <div className={styles.col}>
      <div className={styles.colHead}>
        <h2 className="h2-22">Health facilities and schools</h2>
        <span className={styles.colNote}>mapped in OpenStreetMap</span>
      </div>
      <dl className={styles.rows}>
        {rows.map(([label, note, value]) => (
          <div key={label} className={styles.row}>
            <dt>
              {label}
              <span className={styles.rowNote}>{note}</span>
            </dt>
            <dd className={value === 0 ? styles.zero : undefined}>{fmt(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="note">
        {facilities.note} Source: {facilities.source}, snapshot {fmtDate(facilities.snapshotOn)}.
      </p>
    </div>
  );
}

function PresenceRow({ o }: { o: DistrictPresence['organisations'][number] }) {
  return (
    <li className={styles.orgRow}>
      <Link href={`/organisations/${o.org.slug}`} className={styles.orgName}>
        {o.org.name}
        {o.org.acronym && o.org.acronym !== o.org.name ? ` (${o.org.acronym})` : ''}
      </Link>
      <span className={styles.orgSectors}>
        {joinWords(o.sectors)}
        {o.shared ? <span className={styles.rowNote}>Reported for the pre-2026 district, which now covers more than one district</span> : null}
      </span>
      <span className={styles.orgWhen}>last reported {quarterLabel(o.lastQuarter)}</span>
    </li>
  );
}

export function DistrictPresenceSection({ presence, name }: { presence: DistrictPresence; name: string }) {
  const shown = presence.organisations.slice(0, PRESENCE_SHOWN);
  const rest = presence.organisations.slice(PRESENCE_SHOWN);
  const moreLabel =
    presence.total === presence.organisations.length
      ? `Show all ${fmt(presence.total)} organisations`
      : `Show ${fmt(rest.length)} more (${fmt(presence.organisations.length)} of ${fmt(presence.total)} listed)`;
  const first = presence.organisations.reduce<string | null>((m, o) => (m === null || o.firstQuarter < m ? o.firstQuarter : m), null);
  return (
    <section className="section" id="presence" aria-labelledby="presence-h">
      <div className="section-head">
        <h2 id="presence-h" className="h2">
          Organisations active in {name}
        </h2>
        <span className="caption">
          OCHA 3W operational presence{first ? `, ${quarterLabel(first)} to ${quarterLabel(presence.latestQuarter)}` : ''} · {fmt(presence.total)}{' '}
          {presence.total === 1 ? 'organisation' : 'organisations'}
        </span>
      </div>
      {presence.total === 0 ? (
        <p className="caption">No organisation reported presence here to OCHA since 2024.</p>
      ) : (
        <>
          <ul className={styles.orgList}>
            {shown.map((o) => (
              <PresenceRow key={o.org.id} o={o} />
            ))}
          </ul>
          {rest.length > 0 && (
            <details className={styles.more}>
              <summary>{moreLabel}</summary>
              <ul className={styles.orgList}>
                {rest.map((o) => (
                  <PresenceRow key={o.org.id} o={o} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <p className="note">
        What organisations reported to OCHA (3W): where they work and in which sector. It is not a ledger record and does not say
        what they delivered. Source: {presence.source}.
      </p>
    </section>
  );
}

export function OrgPresenceSection({ presence, id }: { presence: OrgPresence; id?: string }) {
  const provinces = presenceByProvince(presence.districts);
  return (
    <section id={id} className="section" aria-labelledby="org-presence-h">
      <div className="section-head">
        <h2 id="org-presence-h" className="h2">
          Where OCHA 3W lists them
        </h2>
        <span className="caption">
          {fmt(presence.districts.length)} {presence.districts.length === 1 ? 'district' : 'districts'} in {fmt(presence.provinceCount)}{' '}
          {presence.provinceCount === 1 ? 'province' : 'provinces'}
          {presence.lastQuarter ? ` · last reported ${quarterLabel(presence.lastQuarter)}` : ''}
        </span>
      </div>
      <ul className={styles.orgList}>
        {provinces.map((p) => (
          <li key={p.province} className={styles.provRow}>
            <span className={styles.provName}>{p.province}</span>
            <span className={styles.provDistricts}>
              <span>
                {p.districts.map((d, i) => (
                  <span key={d.pcode}>
                    {i > 0 ? ', ' : ''}
                    <Link href={`/districts/${d.pcode}`}>{d.name}</Link>
                  </span>
                ))}
              </span>
              <span className={styles.provSectors}>{joinWords(p.sectors)}</span>
            </span>
            <span className={styles.orgWhen}>last reported {quarterLabel(p.lastQuarter)}</span>
          </li>
        ))}
      </ul>
      <p className="note">
        What the organisation reported to OCHA (3W), from 2024 on. It is not a ledger record. A district reported before the 2026
        boundaries that is now split appears under each of its parts. Source: {presence.source}.
      </p>
    </section>
  );
}

function Count({ n }: { n: number }) {
  return <td className={`num ${n === 0 ? styles.zero : ''}`}>{fmt(n)}</td>;
}

export function SatelliteDamageSection({ analyses }: { analyses: SatelliteDamage[] }) {
  return (
    <section className="section" id="satellite" aria-labelledby="satellite-h">
      <div className="section-head">
        <h2 id="satellite-h" className="h2">
          Satellite damage (UNOSAT)
        </h2>
        <span className="caption">
          {analyses.length} {analyses.length === 1 ? 'analysis' : 'analyses'} · buildings seen damaged on satellite images
        </span>
      </div>
      <div className="table-scroll" style={{ borderTop: 0 }} tabIndex={0} role="region" aria-label="Satellite damage analyses, scrolls sideways">
        <table className={styles.damageTable}>
          <thead>
            <tr className={`${styles.damageGrid} ${styles.damageHead}`}>
              <th scope="col">Image</th>
              <th scope="col">Area</th>
              <th scope="col">Satellite</th>
              <th scope="col" className="num">Destroyed</th>
              <th scope="col" className="num">Severe</th>
              <th scope="col" className="num">Moderate</th>
              <th scope="col" className="num">Possible</th>
              <th scope="col" className="num">Damaged, degree not given</th>
            </tr>
          </thead>
          <tbody>
            {analyses.map((a) => {
              const url = safeHttp(a.sourceUrl);
              return (
                <tr key={a.analysis} className={`${styles.damageGrid} ${styles.damageRow}`}>
                  <td className="mono">{fmtDate(a.imageOn)}</td>
                  <th scope="row" className={styles.damageArea}>
                    {a.area}
                    <span className={styles.damageSub}>
                      {joinWords(a.districts.map((d) => d.name))}
                      {url ? (
                        <>
                          {' · '}
                          <a href={url} rel="noopener noreferrer" target="_blank" aria-label={`UNOSAT source for ${a.area}, opens HDX`}>
                            source
                          </a>
                        </>
                      ) : null}
                    </span>
                  </th>
                  <td>{a.sensor}</td>
                  <Count n={a.totals.destroyed} />
                  <Count n={a.totals.severe} />
                  <Count n={a.totals.moderate} />
                  <Count n={a.totals.possible} />
                  <Count n={a.totals.damaged} />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="note">
        Each row is one satellite image of one area, counted by {analyses[0]?.source ?? 'UNOSAT'}. Analyses of the same area on
        different days overlap: do not add them up. UNOSAT notes that its counts are not yet checked in the field.
      </p>
    </section>
  );
}
