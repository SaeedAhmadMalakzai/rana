// Search helpers shared by the W18 results page and the header dropdown.
import type { Cell, Item, SearchDistrict, SearchGap, SearchPlace, SearchResponse } from './api/types';
import { fmt } from './format';
import { itemPhrase, quantityPhrase } from './gap';

/** The API answers from two letters on; shorter queries are a 400. */
export const MIN_QUERY = 2;
export const MAX_QUERY = 100;

export type SearchType = 'all' | 'places' | 'emergencies' | 'organisations';
export const SEARCH_TYPES: SearchType[] = ['all', 'places', 'emergencies', 'organisations'];

export function searchType(v: string | undefined): SearchType {
  return SEARCH_TYPES.includes(v as SearchType) ? (v as SearchType) : 'all';
}

/** Trimmed query with inner whitespace collapsed; '' when absent. */
export function cleanQuery(v: string | string[] | undefined): string {
  const s = Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
  return s.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
}

export type Segment = { text: string; match: boolean };

/** Splits text around the first case-insensitive occurrence of the query, for <mark>/<strong>. */
export function highlight(text: string, q: string): Segment[] {
  const needle = q.trim().toLocaleLowerCase();
  if (!needle) return [{ text, match: false }];
  const at = text.toLocaleLowerCase().indexOf(needle);
  if (at === -1) return [{ text, match: false }];
  const out: Segment[] = [];
  if (at > 0) out.push({ text: text.slice(0, at), match: false });
  out.push({ text: text.slice(at, at + needle.length), match: true });
  if (at + needle.length < text.length) out.push({ text: text.slice(at + needle.length), match: false });
  return out;
}

/**
 * "300 tents missing" / "120 families without cash"; null when there is no gap. For an emergency
 * with nothing recorded (`unrecorded`) the figure is the whole need: "4,551 family tents needed".
 */
export function gapLine(
  gap: SearchGap | null | undefined,
  items: Map<string, Pick<Item, 'name' | 'icon'>>,
  unrecorded = false,
): string | null {
  if (!gap || gap.missing <= 0) return null;
  const item = items.get(gap.itemCode);
  if (unrecorded) return item ? `${quantityPhrase(item, gap.missing)} needed` : `${fmt(gap.missing)} needed`;
  if (!item) return `${fmt(gap.missing)} missing`;
  if (item.icon === 'cash') return `${fmt(gap.missing)} ${gap.missing === 1 ? 'family' : 'families'} without cash`;
  return `${fmt(gap.missing)} ${itemPhrase(item, gap.missing)} missing`;
}

/** The emergency's headline gap: tents read "3,833 families without a tent", else the largest share missing. */
export function emergencyGap(
  totals: Cell[],
  items: Map<string, Pick<Item, 'name' | 'icon'>>,
): { strong: string; rest: string } | null {
  const withNeed = totals.filter((c) => c.need > 0 && c.missing > 0);
  if (!withNeed.length) return null;
  const tent = withNeed.find((c) => items.get(c.itemCode)?.icon === 'tent');
  if (tent) return { strong: `${fmt(tent.missing)} ${tent.missing === 1 ? 'family' : 'families'}`, rest: 'without a tent' };
  const top = [...withNeed].sort((a, b) => b.missing / b.need - a.missing / a.need)[0];
  if (!top) return null;
  const item = items.get(top.itemCode);
  if (item?.icon === 'cash') return { strong: `${fmt(top.missing)} ${top.missing === 1 ? 'family' : 'families'}`, rest: 'without cash' };
  return { strong: `${fmt(top.missing)} ${item ? itemPhrase(item, top.missing) : 'items'}`, rest: 'missing' };
}

export function districtHref(pcode: string, emergencySlug?: string | null): string {
  const p = encodeURIComponent(pcode);
  return emergencySlug ? `/emergencies/${encodeURIComponent(emergencySlug)}/districts/${p}` : `/districts/${p}`;
}

export function placeHref(p: Pick<SearchPlace, 'districtPcode' | 'emergencySlug'>): string {
  return districtHref(p.districtPcode, p.emergencySlug);
}

export type Suggestion = { key: string; kind: string; label: string; context: string; href: string };

/** Header dropdown rows: places first (villages, then districts), then emergencies and organisations. */
export function suggestions(res: SearchResponse, limit = 6): Suggestion[] {
  const out: Suggestion[] = [
    ...res.places.map((p) => ({
      key: `p-${p.id}`,
      kind: 'Village',
      label: p.name,
      context: p.districtName ? `Village · ${p.districtName}` : 'Village',
      href: placeHref(p),
    })),
    ...res.districts.map((d: SearchDistrict) => ({
      key: `d-${d.pcode}`,
      kind: 'District',
      label: d.name,
      context: `District · ${d.provinceName}`,
      href: districtHref(d.pcode, d.emergencySlug),
    })),
    ...res.emergencies.map((e) => ({
      key: `e-${e.slug}`,
      kind: 'Emergency',
      label: e.title,
      context: 'Emergency',
      href: `/emergencies/${encodeURIComponent(e.slug)}`,
    })),
    ...res.organisations.map((o) => ({
      key: `o-${o.slug}`,
      kind: 'Organisation',
      label: o.acronym ? `${o.name} (${o.acronym})` : o.name,
      context: 'Organisation',
      href: `/organisations/${encodeURIComponent(o.slug)}`,
    })),
  ];
  return out.slice(0, limit);
}

export function resultsHref(q: string, type: SearchType = 'all'): string {
  const params = new URLSearchParams({ q });
  if (type !== 'all') params.set('type', type);
  return `/search?${params.toString()}`;
}
