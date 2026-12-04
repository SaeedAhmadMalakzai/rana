// Displacement figures from IOM DTM (design/NEW_SCREENS.md "Displacement", 2026-11-21). Server
// components. Always says these use IOM's own geography and method and are not part of the
// need, delivered or promised figures. Ink only: no gap colours.
import Link from 'next/link';
import { BarList } from '@/components/charts/BarList';
import type { DisplacementCategory, DisplacementDataset, DisplacementDistrict, DisplacementRound } from '@/lib/api/types';
import { basisNote, figureText, periodLabel, roundTable } from '@/lib/displacement';
import { CHART_MID, DISPLACEMENT_RAMP, GRAPHITE } from '@/lib/palette';
import { safeHttp } from './ContextParts';
import styles from './Context.module.css';

/** Publisher, period, licence and link of one dataset (displacement or risk). */
export function DatasetLine({ dataset }: { dataset: Pick<DisplacementDataset, 'publisher' | 'name' | 'periodLabel' | 'licence' | 'url'> }) {
  const url = safeHttp(dataset.url);
  return (
    <>
      {url ? (
        <a href={url} rel="noopener noreferrer" target="_blank">
          {dataset.publisher}, {dataset.name}
        </a>
      ) : (
        `${dataset.publisher}, ${dataset.name}`
      )}
      , {dataset.periodLabel}. Licence: {dataset.licence}.
    </>
  );
}

/** Chart colours per kind of movement: jade for people arriving or coming back, greys for people leaving. */
const MOVEMENT_COLOUR: Record<DisplacementCategory, string> = {
  returns_from_abroad: DISPLACEMENT_RAMP[4],
  idp_arrivals: DISPLACEMENT_RAMP[3],
  idp_returns: DISPLACEMENT_RAMP[2],
  idp_departures: GRAPHITE,
  out_migrants: CHART_MID,
};

/** One round as bars: a row per year (or span), a bar per kind of movement; the table below has the same figures. */
function RoundChart({ round, title, district }: { round: DisplacementRound; title: string; district: string }) {
  const t = roundTable(round);
  const periods = t.periods.map((p, i) => ({ p, i })).filter(({ p }) => p !== 'total');
  if (periods.length < 2 || !t.rows.length) return null;
  return (
    <BarList
      label={`${title}: people who moved in or out of ${district}, by year`}
      series={t.rows.map((r) => ({ id: r.category, label: r.label, colour: MOVEMENT_COLOUR[r.category] }))}
      rows={periods.map(({ p, i }) => ({
        key: p,
        label: periodLabel(p),
        values: t.rows.map((r) => r.cells[i]?.people ?? 0),
        texts: t.rows.map((r) => {
          const c = r.cells[i];
          return !c || c.suppressed || c.people === null ? figureText(c) : undefined;
        }),
      }))}
    />
  );
}

/** One IOM round for one district: a row per kind of movement, a column per year. */
export function RoundTable({ round, dataset, district }: { round: DisplacementRound; dataset: DisplacementDataset | undefined; district: string }) {
  const t = roundTable(round);
  const title = dataset ? `${dataset.name}, ${dataset.periodLabel}` : round.dataset;
  return (
    <div className={styles.col}>
      <div className={styles.roundHead}>
        <h3 className={styles.roundTitle}>{title}</h3>
        <span className="caption">{basisNote(round)}</span>
      </div>
      <RoundChart round={round} title={title} district={district} />
      <div className="table-scroll" tabIndex={0} role="region" aria-label={`${title}, scrolls sideways`}>
        <table className={styles.figTable}>
          <caption className="sr-only">
            People who moved in or out of {district}, by year, as reported by IOM in {title}.
          </caption>
          <thead>
            <tr>
              <th scope="col">People</th>
              {t.periods.map((p) => (
                <th key={p} scope="col" className="num">
                  {periodLabel(p)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.category}>
                <th scope="row">{r.label}</th>
                {r.cells.map((c, i) => (
                  <td key={t.periods[i]} className={`num${t.periods[i] === 'total' ? ` ${styles.totalCol}` : ''}${!c || c.suppressed ? ` ${styles.zero}` : ''}`}>
                    {figureText(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface SectionProps {
  data: DisplacementDistrict;
  /** District page: the newest round and a link to all of them. Displacement page: every round. */
  compact: boolean;
}

export function DisplacementDistrictSection({ data, compact }: SectionProps) {
  const { district } = data;
  const byKey = new Map(data.datasets.map((d) => [d.key, d]));
  const rounds = compact ? data.rounds.slice(0, 1) : data.rounds;
  const shown = rounds.map((r) => byKey.get(r.dataset)).filter((d): d is DisplacementDataset => !!d);
  return (
    <section className="section" id="displacement" aria-labelledby="displacement-h">
      <div className="section-head">
        <h2 id="displacement-h" className={compact ? 'h2-22' : 'h2'}>
          {compact ? 'Displacement (IOM)' : 'Every IOM round for this district'}
        </h2>
        {compact && data.rounds.length > 0 && (
          <Link href={`/displacement/${district.pcode}`} className="caption">
            All {data.rounds.length} IOM rounds for {district.name}
          </Link>
        )}
      </div>
      <p className={styles.modelNote}>
        <strong>IOM&apos;s figures, IOM&apos;s method.</strong> Community estimates from key informants, not a registration. They are
        not part of the need, delivered or promised figures on this site and are never added to them.
      </p>
      {rounds.length === 0 ? (
        <p className="caption">IOM has no displacement figures for {district.name}.</p>
      ) : (
        rounds.map((r) => <RoundTable key={r.dataset} round={r} dataset={byKey.get(r.dataset)} district={district.name} />)
      )}
      <div className="note">
        <p>{data.note}</p>
        {[...new Set(shown.map((d) => d.method))].map((m) => (
          <p key={m}>{m}</p>
        ))}
        <ul className={styles.sources}>
          {shown.map((d) => (
            <li key={d.key}>
              <DatasetLine dataset={d} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
