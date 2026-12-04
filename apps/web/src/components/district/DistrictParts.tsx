// Parts shared by the district page inside an emergency (W03) and the plain district profile.
import { ColumnChart } from '@/components/charts/ColumnChart';
import type { DistrictProfile, Incident } from '@/lib/api/types';
import { incidentYears } from '@/lib/charts';
import { fmt, fmtDate } from '@/lib/format';
import { HAZARD_LABEL } from '@/lib/labels';
import { CHART_LIGHT, FLOOD, GRAPHITE } from '@/lib/palette';
import styles from './District.module.css';

export interface BaselineRow {
  label: string;
  note: string;
  value: number | null;
}

export function Baseline({ title, rows, caption }: { title: string; rows: BaselineRow[]; caption?: string }) {
  return (
    <div className={styles.col}>
      <div className={styles.colHead}>
        <h2 className="h2-22">{title}</h2>
        <span className={styles.colNote}>baseline</span>
      </div>
      <dl className={styles.baseline}>
        {rows.map((b) => (
          <div key={b.label} className={styles.baselineRow}>
            <dt>
              {b.label}
              <span className={styles.baselineNote}>{b.note}</span>
            </dt>
            <dd>{fmt(b.value)}</dd>
          </div>
        ))}
      </dl>
      {caption && <p className="note">{caption}</p>}
    </div>
  );
}

type BaselineKey = keyof NonNullable<DistrictProfile['baseline']>;

/** Fields from the 2026 table, which still uses the district boundary from before the 2026 update. */
const OLD_BOUNDARY: BaselineKey[] = ['householdsOldBoundary', 'femaleHeadedHouseholds', 'peopleWithDisabilities', 'childrenUnder5'];

function sourceYear(sources: DistrictProfile['baselineSources'], key: string): number | null {
  const s = sources?.[key];
  return s && typeof s === 'object' ? s.year : null;
}

export function baselineRows(d: {
  population: number;
  households: number | null;
  femaleHeadedHouseholds?: number | null;
  baseline?: DistrictProfile['baseline'];
  baselineSources?: DistrictProfile['baselineSources'];
}): BaselineRow[] {
  const b = d.baseline;
  if (!b) {
    const rows: BaselineRow[] = [
      { label: 'People', note: 'population estimate', value: d.population },
      { label: 'Households', note: 'OCHA baseline', value: d.households },
    ];
    if (d.femaleHeadedHouseholds !== undefined) {
      rows.push({ label: 'Female-headed households', note: 'OCHA baseline', value: d.femaleHeadedHouseholds });
    }
    return rows;
  }
  const note = (key: BaselineKey) => {
    const y = sourceYear(d.baselineSources, key);
    if (OLD_BOUNDARY.includes(key)) return y ? `${y}, old boundary` : 'old boundary';
    return y ? `${y} estimate` : 'estimate';
  };
  const popYear = sourceYear(d.baselineSources, 'childrenUnder18');
  const rows: [string, BaselineKey | null, number | null][] = [
    [popYear ? `People, ${popYear} estimate` : 'People', null, d.population],
    ['Children under 18', 'childrenUnder18', b.childrenUnder18],
    ['Women aged 18–59', 'women18to59', b.women18to59],
    ['Men aged 18–59', 'men18to59', b.men18to59],
    ['People aged 60 and over', 'people60plus', b.people60plus],
    ['Households', 'householdsOldBoundary', b.householdsOldBoundary ?? d.households],
    ['Female-headed households', 'femaleHeadedHouseholds', b.femaleHeadedHouseholds],
    ['People with disabilities', 'peopleWithDisabilities', b.peopleWithDisabilities],
    ['Children under 5', 'childrenUnder5', b.childrenUnder5],
  ];
  return rows
    .filter(([, , v]) => v !== null && v !== undefined)
    .map(([label, key, value]) => ({ label, note: key ? note(key) : 'population estimate', value }));
}

/** "64 families affected, 60 homes destroyed" / "554 families affected, nobody killed". */
export function incidentText(i: Pick<Incident, 'killed' | 'families' | 'homesDestroyed'>): string {
  const parts: string[] = [];
  if (i.killed > 0) parts.push(`${fmt(i.killed)} killed`);
  if (i.families > 0) parts.push(`${fmt(i.families)} ${i.families === 1 ? 'family' : 'families'} affected`);
  if (i.homesDestroyed > 0) parts.push(`${fmt(i.homesDestroyed)} ${i.homesDestroyed === 1 ? 'home' : 'homes'} destroyed`);
  if (i.killed === 0 && i.homesDestroyed === 0) parts.push('nobody killed');
  return parts.join(', ');
}

const HAZARD_PLURAL: Record<string, [string, string]> = {
  flood: ['flood', 'floods'],
  earthquake: ['earthquake', 'earthquakes'],
  storm: ['storm', 'storms'],
  extreme_cold: ['cold spell', 'cold spells'],
  avalanche: ['avalanche', 'avalanches'],
  landslide: ['landslide', 'landslides'],
  drought: ['drought', 'droughts'],
  fire: ['fire', 'fires'],
  extreme_heat: ['heatwave', 'heatwaves'],
  pest: ['pest outbreak', 'pest outbreaks'],
  other: ['other incident', 'other incidents'],
};

/** Incidents listed on the page (newest first); the summary line counts all of them. */
const INCIDENT_ROWS = 10;

/** Past disasters: the summary by hazard, then the latest incidents (v1.1), or years when no list. */
export function PastDisasters({ name, history, incidents }: { name: string; history: DistrictProfile['incidentHistory']; incidents?: Incident[] }) {
  if (!history.length && !incidents?.length) return null;
  // The yearly summary counts every incident; the list may be capped. Fall back to the list when no summary.
  const counted = history.length
    ? history.map((h) => ({ year: h.year, hazard: h.hazard as string, count: h.count }))
    : (incidents ?? []).map((i) => ({ year: Number(i.date.slice(0, 4)), hazard: i.hazard as string, count: 1 }));
  const total = counted.reduce((a, h) => a + h.count, 0);
  const since = Math.min(...counted.map((h) => h.year));
  const byHazard = new Map<string, number>();
  for (const h of counted) byHazard.set(h.hazard, (byHazard.get(h.hazard) ?? 0) + h.count);
  const split = [...byHazard.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([hz, n]) => `${fmt(n)} ${(HAZARD_PLURAL[hz] ?? [hz, hz])[n === 1 ? 0 : 1]}`)
    .join(', ');
  const rows = [...history].sort((a, b) => b.year - a.year || b.count - a.count);
  const years = incidentYears(counted);
  return (
    <section className="section" id="past" aria-labelledby="past-h">
      <div className="section-head">
        <h2 id="past-h" className="h2">
          Past disasters in {name}
        </h2>
        <span className="caption">
          {fmt(total)} {total === 1 ? 'incident' : 'incidents'} since {since} · {split}
        </span>
      </div>
      {years.length > 1 && (
        <ColumnChart
          title={`Incidents per year in ${name}, oldest first`}
          unit="incidents"
          height={140}
          labelEvery={years.length > 10 ? 2 : 1}
          series={[
            { id: 'flood', label: 'Floods', colour: FLOOD },
            { id: 'earthquake', label: 'Earthquakes', colour: GRAPHITE },
            { id: 'other', label: 'Cold, avalanche, landslide, storm and others', colour: CHART_LIGHT },
          ]}
          columns={years.map((y) => ({ key: String(y.year), label: `'${String(y.year).slice(2)}`, long: String(y.year), values: [y.flood, y.earthquake, y.other] }))}
        />
      )}
      {incidents && incidents.length > 0 ? (
        <ol className="ruled">
          {[...incidents]
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, INCIDENT_ROWS)
            .map((i, k) => (
              <li key={`${i.date}-${i.hazard}-${k}`} className={styles.historyRow}>
                <span className={`mono ${styles.historyDate}`}>{fmtDate(i.date)}</span>
                <span className={styles.historyHazard}>{HAZARD_LABEL[i.hazard]}</span>
                <span className={styles.historyText}>{incidentText(i)}</span>
              </li>
            ))}
        </ol>
      ) : (
      <ol className="ruled">
        {rows.map((h) => (
          <li key={`${h.year}-${h.hazard}`} className={styles.historyRow}>
            <span className={`mono ${styles.historyDate}`}>{h.year}</span>
            <span className={styles.historyHazard}>{HAZARD_LABEL[h.hazard]}</span>
            <span className={styles.historyText}>
              {fmt(h.count)} {h.count === 1 ? 'incident' : 'incidents'}
              {h.deaths ? `, ${fmt(h.deaths)} killed` : ', nobody killed'}
              {h.housesDestroyed ? `, ${fmt(h.housesDestroyed)} homes destroyed` : ''}
            </span>
          </li>
        ))}
      </ol>
      )}
    </section>
  );
}
