// Number, date and text formatting used on every screen. Pure functions; unit tested.

const KABUL_OFFSET_MIN = 270; // UTC+4:30, no daylight saving
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const NUMBER_WORDS = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
  'Twenty',
];

const nf = new Intl.NumberFormat('en-US');

/** 8573 → "8,573". Integers only; NaN/undefined → "—". */
export function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return nf.format(Math.round(n));
}

/** Large counts in the figure strip: 2557999 → "2.56 m", 60011 → "60,011". */
export function fmtCompact(n: number): string {
  if (Math.abs(n) >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')} m`;
  }
  return fmt(n);
}

/** Whole US dollars: 1090000 → "USD 1,090,000". */
export function fmtUsd(amountUsd: number | null | undefined): string {
  if (amountUsd === null || amountUsd === undefined) return '—';
  return `USD ${fmt(amountUsd)}`;
}

/** Integer cents → "USD 12.50"; cents stay integers until display. */
export function fmtUsdCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  const whole = Math.trunc(cents / 100);
  const rest = Math.abs(cents % 100);
  return `USD ${nf.format(whole)}.${String(rest).padStart(2, '0')}`;
}

/** Signed change: +229 / −431 (true minus sign) / 0. */
export function fmtDelta(n: number): string {
  if (n > 0) return `+${fmt(n)}`;
  if (n < 0) return `−${fmt(-n)}`;
  return '0';
}

/** Number written as a word at the start of a sentence (1–20), digits above. */
export function numberWord(n: number): string {
  return NUMBER_WORDS[n] ?? fmt(n);
}

function toKabul(iso: string | Date): Date {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return new Date(d.getTime() + KABUL_OFFSET_MIN * 60_000);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Date only (YYYY-MM-DD or timestamp) → "12 Sep 2025". */
export function fmtDate(value: string): string {
  const d = parseDateOnly(value) ?? toKabul(value);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Dates before this are placeholders (an empty table answers 1 January 1970), never real updates. */
const FIRST_REAL_UPDATE = Date.UTC(2000, 0, 1);

/** A dataset's last change for the downloads list: "last 22 Nov 2026", or "no entries yet" when empty or undated. */
export function datasetUpdated(updatedAt: string | null | undefined, rows: number): string {
  const at = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  if (rows <= 0 || Number.isNaN(at) || at < FIRST_REAL_UPDATE) return 'no entries yet';
  return `last ${fmtDate(updatedAt!)}`;
}

/** ISO dates inside a sentence, written as the site writes dates: "2025-08-31 to 2025-09-01" becomes "31 Aug 2025 to 1 Sep 2025". */
export function readableDates(text: string): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (iso) => (Number.isNaN(Date.parse(iso)) ? iso : fmtDate(iso)));
}

/** → "12 Sep" */
export function fmtDayMonth(value: string): string {
  const d = parseDateOnly(value) ?? toKabul(value);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** → "Aug 2026" */
export function fmtMonthYear(value: string): string {
  const d = parseDateOnly(value) ?? toKabul(value);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Timestamp in Kabul time → "12 Sep 13:52". */
export function fmtDayTime(iso: string): string {
  const d = toKabul(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** Timestamp in Kabul time → "12 Sep 2025, 14:20". */
export function fmtDateTime(iso: string): string {
  const d = toKabul(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** Timestamp in Kabul time → "14:20". */
export function fmtTime(iso: string): string {
  const d = toKabul(iso);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** "Friday 12 September 2025" (Kabul date). */
export function fmtLongDate(iso: string): string {
  const d = toKabul(iso);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Kabul hour → greeting. */
export function greeting(iso: string): string {
  const h = toKabul(iso).getUTCHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function parseDateOnly(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function kabulDayNumber(value: string | Date): number {
  if (typeof value === 'string') {
    const dateOnly = parseDateOnly(value);
    if (dateOnly) return Math.floor(dateOnly.getTime() / 86_400_000);
  }
  const k = toKabul(value);
  return Math.floor(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) / 86_400_000);
}

/** Days since the start date, counted in Kabul calendar days ("Day 12"). */
export function dayNumber(startedOn: string, now: string | Date): number {
  return Math.max(0, kabulDayNumber(now) - kabulDayNumber(startedOn));
}

/** Feed time: same Kabul day → "13:52", previous day → "Yesterday", else "10 Sep". */
export function fmtFeedTime(iso: string, now: string | Date, dayOnly = false): string {
  const diff = kabulDayNumber(now) - kabulDayNumber(iso);
  // Public deliveries carry only their Kabul day (decision 7), so they never show a time.
  if (diff <= 0) return dayOnly ? 'Today' : fmtTime(iso);
  if (diff === 1) return 'Yesterday';
  return fmtDayMonth(iso);
}

/** "5 h ago", "Yesterday", "2 days ago". */
export function fmtAgo(iso: string, now: string | Date): string {
  const nowMs = typeof now === 'string' ? new Date(now).getTime() : now.getTime();
  const mins = Math.floor((nowMs - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  const days = kabulDayNumber(now) - kabulDayNumber(iso);
  if (days <= 0) return `${hours} h ago`;
  if (days === 1) return 'Yesterday';
  return `${days} days ago`;
}

/** Joins a list in prose: ["a","b","c"] → "a, b and c". */
export function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** Upper-case the first letter only. */
export function capitalise(s: string): string {
  return s.length ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/** Two-letter monogram for organisation squares: "Hindu Kush Relief Committee" → "HK". */
export function monogram(name: string, acronym?: string | null): string {
  const source = name.replace(/[^\p{L}\s]/gu, ' ').trim();
  const words = source.split(/\s+/).filter((w) => w.length > 0 && !/^(of|the|and|for)$/i.test(w));
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  if (acronym) return acronym.slice(0, 2).toUpperCase();
  return (words[0] ?? '?').slice(0, 2).toUpperCase();
}

/** Kabul calendar days from `now` until a date ("YYYY-MM-DD"); negative when past. */
export function daysUntil(date: string, now: string | Date): number {
  return kabulDayNumber(date) - kabulDayNumber(now);
}

/** Today's date in Kabul as "YYYY-MM-DD". */
export function kabulToday(now: string | Date): string {
  const k = toKabul(now);
  return `${k.getUTCFullYear()}-${pad2(k.getUTCMonth() + 1)}-${pad2(k.getUTCDate())}`;
}

/** Due text for a promise: "Today", "Tomorrow", "Late by 3 days" or "18 Sep"; `soon` when due within a day or late. */
export function dueLabel(expectedBy: string | null, now: string | Date): { text: string; soon: boolean; late: boolean } {
  if (!expectedBy) return { text: 'No date', soon: false, late: false };
  const d = daysUntil(expectedBy, now);
  if (d < 0) return { text: `Late by ${-d} ${-d === 1 ? 'day' : 'days'}`, soon: true, late: true };
  if (d === 0) return { text: 'Today', soon: true, late: false };
  if (d === 1) return { text: 'Tomorrow', soon: true, late: false };
  return { text: fmtDayMonth(expectedBy), soon: false, late: false };
}
