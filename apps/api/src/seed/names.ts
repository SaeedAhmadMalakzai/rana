/**
 * Name matching for source files whose codes cannot be trusted
 * (the incident file mixes old province numbering with COD-AB codes).
 */

export function normName(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

/** Spellings used in OCHA 3W and incident files -> COD-AB province names. */
const PROVINCE_ALIASES: Record<string, string> = {
  hirat: 'herat',
  hilmand: 'helmand',
  saripul: 'sarepul',
  sarepol: 'sarepul',
  wardak: 'maidanwardak',
  maidanwardak: 'maidanwardak',
  takahr: 'takhar',
  paktia: 'paktya',
  panjshir: 'panjsher',
  daikundi: 'daykundi',
  urozgan: 'uruzgan',
  nimruz: 'nimroz',
  jowzjan: 'jawzjan',
};

export function canonicalProvinceKey(raw: string): string {
  const n = normName(raw);
  return PROVINCE_ALIASES[n] ?? n;
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

export const similarity = (a: string, b: string): number => (a.length || b.length ? 1 - levenshtein(a, b) / Math.max(a.length, b.length) : 1);

export interface DistrictKey {
  pcode: string;
  provincePcode: string;
  name: string;
  namePre2026: string | null;
  pcodePre2026?: string | null;
}

export type MatchMethod = 'exact' | 'alias' | 'part' | 'fuzzy';

/** Known district spellings in OCHA files that differ from both COD-AB names. */
const DISTRICT_ALIASES: Record<string, string> = {
  nurgal: 'noorgal',
  sarkani: 'sarkani',
  chapadara: 'chapadarah',
  asadabad: 'asadabad',
  daraepech: 'darahepech',
  watapur: 'watapor',
  khostmatun: 'matun',
  khost: 'matun',
  chaghcharan: 'ferozkoh',
  porun: 'parun',
  poruns: 'parun',
  reg: 'khanshin',
  naka: 'neka',
  bermel: 'barmal',
  kohestan: 'kohistan',
  pachieragam: 'pachirwaagam',
  jabalussaraj: 'jabalussiraj',
  emamsaheb: 'imamsahib',
  mehtarlamlaghmancentrebadpash: 'mehtarlam',
};

export class DistrictMatcher {
  private readonly byProvince = new Map<string, { d: DistrictKey; keys: string[] }[]>();
  private readonly all: { d: DistrictKey; keys: string[] }[] = [];

  constructor(districts: DistrictKey[]) {
    for (const d of districts) {
      const keys = [normName(d.name), normName(d.namePre2026)].filter(Boolean);
      const list = this.byProvince.get(d.provincePcode) ?? [];
      list.push({ d, keys });
      this.all.push({ d, keys });
      this.byProvince.set(d.provincePcode, list);
    }
  }

  /**
   * Source files sometimes put a district in the wrong province (Khulm under
   * Balkh, Gizab under Daykundi). Accept an exact name that exists only once
   * in the country.
   */
  matchAnywhere(rawName: string): { pcode: string; method: MatchMethod } | null {
    const n = normName(rawName);
    if (n.length < 3) return null;
    const current = this.all.filter((x) => normName(x.d.name) === n);
    if (current.length === 1) return { pcode: current[0]!.d.pcode, method: 'alias' };
    const any = this.all.filter((x) => x.keys.includes(n));
    const pcodes = [...new Set(any.map((x) => x.d.pcode))];
    return pcodes.length === 1 ? { pcode: pcodes[0]!, method: 'alias' } : null;
  }

  match(provincePcode: string, rawName: string): { pcode: string; method: MatchMethod } | null {
    const list = this.byProvince.get(provincePcode);
    if (!list || !rawName.trim()) return null;
    const n = normName(rawName);
    const exact = list.filter((x) => x.keys.includes(n));
    if (exact.length) return { pcode: this.prefer(exact, n), method: 'exact' };
    const alias = DISTRICT_ALIASES[n];
    if (alias) {
      const hit = list.filter((x) => x.keys.includes(alias));
      if (hit.length) return { pcode: this.prefer(hit, alias), method: 'alias' };
    }
    for (const part of rawName.split(/[()/;,]| - | wa | and /i)) {
      const p = normName(part);
      if (p.length < 3) continue;
      const hit = list.filter((x) => x.keys.includes(p));
      if (hit.length) return { pcode: this.prefer(hit, p), method: 'part' };
    }
    // Fuzzy: current names first, then names from before the 2026 update.
    for (const useOld of [false, true]) {
      let best: { pcode: string; score: number } | null = null;
      let second = 0;
      for (const x of list) {
        const keys = useOld ? x.keys : [normName(x.d.name)];
        const score = Math.max(...keys.map((k) => similarity(k, n)));
        if (!best || score > best.score) {
          second = best?.score ?? 0;
          best = { pcode: x.d.pcode, score };
        } else if (score > second) second = score;
      }
      if (best && best.score >= 0.8 && best.score - second >= 0.05) return { pcode: best.pcode, method: 'fuzzy' };
    }
    return null;
  }

  /**
   * When an old district was split, prefer the new district that kept the name, then the one
   * that kept the old code, then the lowest code: the same answer on every run, whatever
   * order the districts were read in.
   */
  private prefer(hits: { d: DistrictKey; keys: string[] }[], key: string): string {
    const kept = hits.find((h) => normName(h.d.name) === key);
    if (kept) return kept.d.pcode;
    const sameCode = hits.filter((h) => h.d.pcodePre2026 === h.d.pcode);
    return [...(sameCode.length ? sameCode : hits)].sort((a, b) => a.d.pcode.localeCompare(b.d.pcode))[0]!.d.pcode;
  }
}
