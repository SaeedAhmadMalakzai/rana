// Hazard and risk context for one district (design/NEW_SCREENS.md "Risk", 2026-11-21). Server
// component. Kept apart from events and the ledger: says so, names every source and licence,
// and shows the national INFORM score as national only. Ink only: no gap colours.
import Link from 'next/link';
import { Rings } from '@/components/charts/Ring';
import type { RiskDistrict, RiskNational } from '@/lib/api/types';
import { RISK_RAMP } from '@/lib/palette';
import { figureText } from '@/lib/displacement';
import { floodedText, informClass, mmiText, pctText, riskBasisNote } from '@/lib/risk';
import { DatasetLine } from './Displacement';
import styles from './Context.module.css';

/** INFORM for the whole country, in one sentence. */
export function InformLine({ national }: { national: RiskNational }) {
  return (
    <>
      Afghanistan as a whole: INFORM Risk {national.overallRisk.toFixed(1)} of 10, {informClass(national.riskClass)} (class {national.riskClass}),
      rank {national.globalRank} among the countries INFORM covers ({national.referenceFrom.slice(0, 4)}). Hazard and
      exposure {national.hazardExposure.toFixed(1)}, vulnerability {national.vulnerability.toFixed(1)}, lack of coping capacity{' '}
      {national.lackOfCopingCapacity.toFixed(1)}. A national score: it says nothing about one district.
    </>
  );
}

export function RiskDistrictSection({ data, compact }: { data: RiskDistrict; compact: boolean }) {
  const { district, indicators: i, countryShares: c } = data;
  const rows: { label: string; source: string; here: string; country: string }[] = [
    {
      label: 'Children under 15 where a 1-in-100-year flood is 30 cm deep or more',
      source: 'HeiGIT',
      here: `${figureText(i.floodChildren)}${i.floodChildren.sharePct !== null ? ` (${pctText(i.floodChildren.sharePct)})` : ''}`,
      country: pctText(c.floodChildrenPct),
    },
    { label: 'Rural people within 2 km of an all-season road', source: 'HeiGIT', here: pctText(i.ruralAccessPct), country: pctText(c.ruralAccessPct) },
    { label: 'People within one hour of a hospital', source: 'HeiGIT', here: pctText(i.hospitalHourPct), country: pctText(c.hospitalHourPct) },
    { label: 'Area seen flooded at least once, 2000–2018, km²', source: 'CLIMADA', here: floodedText(i.floodedKm2), country: '' },
    { label: 'Strongest shaking of past earthquakes, 1905–2017 (MMI)', source: 'CLIMADA', here: mmiText(i.shakingMmi), country: '' },
  ];
  return (
    <section className="section" id="risk" aria-labelledby="risk-h">
      <div className="section-head">
        <h2 id="risk-h" className={compact ? 'h2-22' : 'h2'}>
          {compact ? 'Hazard and risk' : 'Hazard and access measures'}
        </h2>
        {compact && (
          <Link href={`/risk/${district.pcode}`} className="caption">
            Sources and method for {district.name}
          </Link>
        )}
      </div>
      <p className={styles.modelNote}>
        <strong>Context, not part of the gap.</strong> Where floods and earthquakes have struck and how far people are from roads and
        hospitals. Kept apart from the emergencies and from the need, delivered and promised figures.
      </p>
      <Rings
        label={`Shares for ${district.name}, with the whole country for comparison`}
        items={[
          {
            key: 'flood',
            pct: i.floodChildren.sharePct,
            valueText: pctText(i.floodChildren.sharePct),
            label: 'of children under 15 live where a 1-in-100-year flood is 30 cm deep or more',
            note: `Whole country ${pctText(c.floodChildrenPct)}`,
            colour: RISK_RAMP[3],
          },
          {
            key: 'road',
            pct: i.ruralAccessPct,
            valueText: pctText(i.ruralAccessPct),
            label: 'of rural people live within 2 km of an all-season road',
            note: `Whole country ${pctText(c.ruralAccessPct)}`,
            colour: RISK_RAMP[3],
          },
          {
            key: 'hospital',
            pct: i.hospitalHourPct,
            valueText: pctText(i.hospitalHourPct),
            label: 'of people live within one hour of a hospital',
            note: `Whole country ${pctText(c.hospitalHourPct)}`,
            colour: RISK_RAMP[3],
          },
        ]}
      />
      <div className="table-scroll" tabIndex={0} role="region" aria-label={`Hazard and access measures for ${district.name}, scrolls sideways`}>
        <table className={styles.figTable}>
          <caption className="sr-only">
            Hazard and access measures for {district.name}, with the share for the whole country where there is one, and the source of each.
          </caption>
          <thead>
            <tr>
              <th scope="col">Measure</th>
              <th scope="col" className="num">
                {district.name}
              </th>
              <th scope="col" className="num">
                Whole country
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">
                  {r.label}
                  <span className={styles.placeSub}>{r.source}</span>
                </th>
                <td className="num">{r.here}</td>
                <td className={`num ${styles.zero}`}>{r.country}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="note">
        <p>
          {riskBasisNote(data.basis, data.sourcePcodes)} &ldquo;Under 5&rdquo;: 1 to 4 children, not shown.
        </p>
        {data.national && (
          <p>
            <InformLine national={data.national} />
          </p>
        )}
        {!compact && (
          <>
            <p>{data.note}</p>
            {data.datasets.map((d) => (
              <p key={d.key}>
                <strong>{d.publisher}.</strong> {d.method}
              </p>
            ))}
          </>
        )}
        <ul className={styles.sources}>
          {data.datasets.map((d) => (
            <li key={d.key}>
              <DatasetLine dataset={d} />
            </li>
          ))}
        </ul>
        {compact && (
          <p className={styles.pageLink}>
            <Link href="/risk">All districts ranked by each measure</Link>
          </p>
        )}
      </div>
    </section>
  );
}
