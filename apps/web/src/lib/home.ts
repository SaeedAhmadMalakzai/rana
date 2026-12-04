// Figures and sentences for the home page of direction B (3 Dec 2026): the yearly mirror chart, its map
// and table, and the "More questions" rows. Pure functions over API responses, so they are tested on
// their own (lib/__tests__/home.test.ts).
import type { ContextDistrict, EmergencySummary, IncidentCounts, IncidentSummary, IncidentsStats } from './api/types';
import { fmt, fmtDate, fmtDayMonth } from './format';
import { isUnrecorded } from './gap';

export interface YearRow {
  year: number;
  flood: number;
  earthquake: number;
  /** Cold, avalanche, landslide, storm and every other hazard. */
  other: number;
  killed: number;
  /** Null when the source left the homes column empty for that year (never shown as 0). */
  homes: number | null;
}

/**
 * Some yearly OCHA files carry no home figures at all (2015, the year of the M7.5 Hindu Kush earthquake):
 * every record has 0 destroyed and 0 damaged. A period with many records and not one home destroyed or
 * damaged is read as "not reported", not as zero. Fewer records than this can truly have none.
 */
export const UNREPORTED_MIN_INCIDENTS = 50;

export function homesReported(c: Pick<IncidentCounts, 'incidents' | 'homesDestroyed' | 'homesDamaged'>): boolean {
  return !(c.incidents >= UNREPORTED_MIN_INCIDENTS && c.homesDestroyed === 0 && c.homesDamaged === 0);
}

/** One row per year: hazards and deaths from /incidents/summary, homes destroyed from /incidents/stats (by year). */
export function yearRows(summary: IncidentSummary, stats: IncidentsStats): YearRow[] {
  const byYear = new Map(stats.buckets.map((b) => [b.key, b]));
  return summary.years.map((y) => {
    const b = byYear.get(String(y.year));
    return {
      year: y.year,
      flood: y.flood,
      earthquake: y.earthquake,
      other: (y.avalanche ?? 0) + (y.landslide ?? 0) + y.other,
      killed: y.killed,
      homes: b && homesReported(b) ? b.homesDestroyed : b ? null : 0,
    };
  });
}

const FRACTIONS: [number, string][] = [
  [1 / 2, 'half of all'],
  [2 / 3, 'two of every three'],
  [3 / 4, 'three of every four'],
  [4 / 5, 'four of every five'],
  [9 / 10, 'nine of every ten'],
  [1 / 3, 'one in three'],
  [1 / 4, 'one in four'],
];

/** A share as people say it: 0.752 is "three of every four", 0.62 is "62% of". Fits "Floods are … recorded disasters". */
export function shareWords(part: number, total: number): string {
  if (total <= 0) return '0% of';
  const share = part / total;
  const near = FRACTIONS.find(([f]) => Math.abs(share - f) <= 0.02);
  return near ? near[1] : `${Math.round(share * 100)}% of`;
}

/** The sentence under "How many disasters hit each year, and how many people died?" */
export function yearsSentence(stats: Pick<IncidentsStats, 'byHazard' | 'totals'>, fromYear: number): string {
  const get = (h: string) => stats.byHazard.find((x) => x.hazard === h);
  const flood = get('flood');
  const quake = get('earthquake');
  const total = stats.totals;
  if (!flood || !quake || total.incidents <= 0) return '';
  const first = `Floods are ${shareWords(flood.incidents, total.incidents)} recorded disasters.`;
  const second =
    quake.killed > flood.killed && quake.incidents < flood.incidents
      ? `Earthquakes are rarer, yet they killed more people: ${fmt(quake.killed)} of the ${fmt(total.killed)} deaths since ${fromYear}.`
      : `Floods also killed the most people: ${fmt(flood.killed)} of the ${fmt(total.killed)} deaths since ${fromYear}.`;
  return `${first} ${second}`;
}

/** Older events with no emergency page, named in the year notes. */
const HISTORY: Record<number, string> = {
  2015: 'the M7.5 Hindu Kush earthquake (26 Oct)',
};

/** The grey note after a year's figures: the events in it, an empty homes column, a partial year. */
export function yearNote(row: YearRow, emergencies: Pick<EmergencySummary, 'title' | 'startedOn'>[], recordedTo: string | null): string {
  const events = emergencies
    .filter((e) => e.startedOn.startsWith(String(row.year)))
    .sort((a, b) => (a.startedOn < b.startedOn ? -1 : 1))
    .map((e) => `the ${e.title} (${fmtDayMonth(e.startedOn)})`);
  const named = events.length ? events : HISTORY[row.year] ? [HISTORY[row.year]] : [];
  const parts: string[] = [];
  if (row.homes === null) {
    parts.push(`The source left the homes column empty for ${row.year}${named.length ? `, the year of ${named.join(' and ')}` : ''}.`);
  } else if (named.length) {
    parts.push(`Includes ${named.join(' and ')}.`);
  }
  if (recordedTo && recordedTo.startsWith(String(row.year)) && !recordedTo.endsWith('-12-31')) {
    parts.push(`Records to ${fmtDate(recordedTo)}.`);
  }
  return parts.join(' ');
}

export interface HazardTotals {
  flood: number;
  earthquake: number;
  other: number;
}

export function hazardTotals(rows: YearRow[]): HazardTotals {
  return rows.reduce((t, r) => ({ flood: t.flood + r.flood, earthquake: t.earthquake + r.earthquake, other: t.other + r.other }), {
    flood: 0,
    earthquake: 0,
    other: 0,
  });
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SEASONS: { name: string; months: number[] }[] = [
  { name: 'Winter', months: [11, 0, 1] },
  { name: 'Spring', months: [2, 3, 4] },
  { name: 'Summer', months: [5, 6, 7] },
  { name: 'Autumn', months: [8, 9, 10] },
];

export interface MonthsAnswer {
  /** Disasters recorded in each calendar month, January first, all years together. */
  totals: number[];
  /** Index of the busiest month. */
  peak: number;
  sentence: string;
}

/** "Which months bring the most disasters?" from /incidents/stats with bucket=month (keys YYYY-MM). */
export function monthsAnswer(buckets: Pick<IncidentsStats['buckets'][number], 'key' | 'incidents'>[], fromYear: number): MonthsAnswer {
  const totals = Array.from({ length: 12 }, () => 0);
  for (const b of buckets) {
    const m = Number(b.key.slice(5, 7));
    if (m >= 1 && m <= 12) totals[m - 1] = (totals[m - 1] ?? 0) + b.incidents;
  }
  const all = totals.reduce((a, b) => a + b, 0);
  const peak = totals.indexOf(Math.max(...totals));
  if (all === 0) return { totals, peak, sentence: '' };
  const season = SEASONS.map((s) => ({ ...s, n: s.months.reduce((a, m) => a + (totals[m] ?? 0), 0) })).sort((a, b) => b.n - a.n)[0];
  if (!season) return { totals, peak, sentence: '' };
  const first = MONTH_NAMES[season.months[0] ?? 0];
  const last = MONTH_NAMES[season.months[2] ?? 0];
  const sentence =
    `${season.name}. ${first} to ${last} hold ${Math.round((season.n / all) * 100)}% of the disasters recorded since ${fromYear}, ` +
    `and ${MONTH_NAMES[peak]} alone has ${fmt(totals[peak] ?? 0)}.`;
  return { totals, peak, sentence };
}

export interface ProvinceTop {
  pcode: string;
  name: string;
  incidents: number;
}

/** "Which provinces are hit most often?" from the all-years province counts. */
export function topProvinces(byProvince: IncidentsStats['byProvince'], fromYear: number, n = 5): { rows: ProvinceTop[]; sentence: string } {
  const rows = byProvince
    .filter((p): p is typeof p & { pcode: string; name: string } => !!p.pcode && !!p.name)
    .map((p) => ({ pcode: p.pcode, name: p.name, incidents: p.incidents }))
    .sort((a, b) => b.incidents - a.incidents)
    .slice(0, n);
  const [a, b, c] = rows;
  const sentence = !a
    ? ''
    : !b
      ? `${a.name} has recorded the most disasters since ${fromYear}, ${fmt(a.incidents)}.`
      : `${a.name} has recorded the most disasters since ${fromYear}, ${fmt(a.incidents)}, then ${b.name} with ${fmt(b.incidents)}${c ? ` and ${c.name} with ${fmt(c.incidents)}` : ''}.`;
  return { rows, sentence };
}

export interface NeedTop {
  pcode: string;
  name: string;
  provinceName: string;
  people: number;
}

/** "Where do the most people need help?" from the district context (Humanitarian Needs Overview, JIAF). */
export function topNeed(districts: Pick<ContextDistrict, 'pcode' | 'name' | 'provinceName' | 'needs'>[], year: number | null, n = 5): { rows: NeedTop[]; sentence: string } {
  const rows = districts
    .filter((d) => (d.needs?.peopleInNeed ?? 0) > 0)
    .map((d) => ({ pcode: d.pcode, name: d.name, provinceName: d.provinceName, people: d.needs!.peopleInNeed! }))
    .sort((a, b) => b.people - a.people)
    .slice(0, n);
  const [a, b] = rows;
  const source = year ? ` Humanitarian Needs Overview ${year}.` : '';
  const sentence = !a
    ? ''
    : `${a.name} district, with ${fmt(a.people)} people in need${b ? `, then ${b.name} district with ${fmt(b.people)}` : ''}.${source}`;
  return { rows, sentence };
}

/** "What aid has been recorded?" Deliveries or promises exist only when an organisation reported them. */
export function aidSentence(emergencies: Pick<EmergencySummary, 'totals'>[]): { recorded: number; sentence: string } {
  const recorded = emergencies.filter((e) => !isUnrecorded(e.totals)).length;
  const sentence = recorded
    ? `Deliveries or promises are recorded for ${recorded} ${recorded === 1 ? 'emergency' : 'emergencies'}. Each shows what arrived, district by district, and what is still missing.`
    : 'None yet. When organisations record deliveries, each emergency shows what arrived, district by district, and what is still missing.';
  return { recorded, sentence };
}

/** The most recent emergency first. */
export function byNewest<T extends Pick<EmergencySummary, 'startedOn'>>(list: T[]): T[] {
  return [...list].sort((a, b) => (a.startedOn < b.startedOn ? 1 : a.startedOn > b.startedOn ? -1 : 0));
}

export interface ProvinceValues {
  pcode: string;
  name: string;
  incidents: number;
  killed: number;
  homes: number;
  /** Sum of the province's districts; null when no district has a figure. */
  peopleInNeed: number | null;
}

/** All-years counts per province, with people in need added up from its districts. */
export function provinceValues(
  byProvince: IncidentsStats['byProvince'],
  districts: Pick<ContextDistrict, 'provincePcode' | 'provinceName' | 'needs'>[],
): ProvinceValues[] {
  const need = new Map<string, number>();
  const names = new Map<string, string>();
  for (const d of districts) {
    names.set(d.provincePcode, d.provinceName);
    const v = d.needs?.peopleInNeed;
    if (v !== null && v !== undefined) need.set(d.provincePcode, (need.get(d.provincePcode) ?? 0) + v);
  }
  const counts = new Map(byProvince.filter((p) => p.pcode).map((p) => [p.pcode as string, p]));
  const codes = new Set([...names.keys(), ...counts.keys()]);
  return [...codes]
    .map((pcode) => {
      const c = counts.get(pcode);
      return {
        pcode,
        name: c?.name ?? names.get(pcode) ?? pcode,
        incidents: c?.incidents ?? 0,
        killed: c?.killed ?? 0,
        homes: c?.homesDestroyed ?? 0,
        peopleInNeed: need.has(pcode) ? need.get(pcode)! : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Four class limits for a five-step map scale: quintiles of the values above 0, rounded to two significant digits. */
export function classBreaks(values: number[]): [number, number, number, number] {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return [1, 2, 3, 4];
  const out: number[] = [];
  for (const q of [0.2, 0.4, 0.6, 0.8]) {
    const x = v[Math.min(v.length - 1, Math.floor(v.length * q))] ?? 0;
    const mag = 10 ** Math.max(0, String(Math.trunc(x)).length - 2);
    let r = Math.max(1, Math.round(x / mag) * mag);
    const prev = out[out.length - 1];
    if (prev !== undefined && r <= prev) r = prev + mag;
    out.push(r);
  }
  return out as [number, number, number, number];
}

/** Step 0–4 for a value, or -1 for none. */
export function classOf(value: number | null, breaks: readonly number[]): number {
  if (value === null || value <= 0) return -1;
  const i = breaks.findIndex((b) => value < b);
  return i === -1 ? 4 : i;
}

function shortNumber(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${+(n / 1000).toFixed(1)}k`;
  return fmt(n);
}

/** Legend labels for the five steps: "under 50", "50–120", …, "900 or more". */
export function legendLabels(b: readonly number[]): string[] {
  const s = b.map(shortNumber);
  return [`under ${s[0]}`, `${s[0]}–${s[1]}`, `${s[1]}–${s[2]}`, `${s[2]}–${s[3]}`, `${s[3]} or more`];
}

/** Ordinal: 1 is "1st", 22 is "22nd", 13 is "13th". */
export function ordinal(k: number): string {
  const tens = k % 100;
  if (tens >= 11 && tens <= 13) return `${k}th`;
  return `${k}${['th', 'st', 'nd', 'rd'][k % 10] ?? 'th'}`;
}

/**
 * When each province lights up in the map's sunrise (3 Dec 2026): the sun comes up in the east, so the
 * province farthest east turns first and the farthest west `spreadMs` later. `x` is a province's
 * position across the map; a map whose provinces all sit at one x lights at once.
 */
export function sunriseDelay(x: number, minX: number, maxX: number, spreadMs: number): number {
  if (!(maxX > minX)) return 0;
  const westward = (maxX - Math.min(maxX, Math.max(minX, x))) / (maxX - minX);
  return Math.round(westward * spreadMs);
}
