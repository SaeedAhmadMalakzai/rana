import { describe, expect, it } from 'vitest';
import { filterRows, nextSort, parseTableState, sortRows, tableQuery, tableView, type TableOptions, type TableRow } from '../table';

const o: TableOptions = { sorts: { name: 'asc', people: 'desc', share: 'desc' }, defaultSort: 'people', pageSize: 2, scopeParam: 'province' };

const row = (key: string, search: string, scope: string, people: number | null, name = search): TableRow => ({
  key,
  search,
  scope,
  sort: { name, people, share: people === null ? null : people / 10 },
});
const rows = [row('a', 'Kabul, Kabul', 'AF0101', 500), row('b', 'Paghman, Kabul', 'AF0102', null), row('c', 'Nurgal, Kunar', 'AF1514', 900), row('d', 'Asadabad, Kunar', 'AF1501', 100)];

describe('table state in the URL', () => {
  it('falls back to the defaults for anything unknown', () => {
    expect(parseTableState({}, o)).toEqual({ sort: 'people', dir: 'desc', q: '', scope: '', show: 2 });
    expect(parseTableState({ sort: 'drop table', dir: 'sideways', province: 'kabul', show: '-3' }, o)).toEqual({ sort: 'people', dir: 'desc', q: '', scope: '', show: 2 });
  });

  it('reads sort, direction, search, province and rows shown', () => {
    expect(parseTableState({ sort: 'name', q: '  nur ', province: 'af15', show: '40' }, o)).toEqual({ sort: 'name', dir: 'asc', q: 'nur', scope: 'AF15', show: 40 });
    expect(parseTableState({ sort: 'name', dir: 'desc' }, o).dir).toBe('desc');
  });

  it('uses prefixed names when a page has two tables', () => {
    const v = { ...o, prefix: 'v', scopeParam: 'district' };
    expect(parseTableState({ vsort: 'share', vdistrict: 'AF1514', sort: 'name' }, v)).toMatchObject({ sort: 'share', scope: 'AF1514' });
    expect(tableQuery('', { sort: 'share', dir: 'desc', q: 'x', scope: 'AF1514', show: 2 }, v)).toBe('?vsort=share&vq=x&vdistrict=AF1514');
  });

  it('writes only what differs from the defaults, keeps other parameters and drops old cursors', () => {
    expect(tableQuery('measure=need&cursor=abc', { sort: 'people', dir: 'desc', q: '', scope: '', show: 2 }, o)).toBe('?measure=need');
    expect(tableQuery('', { sort: 'name', dir: 'desc', q: 'ka', scope: 'AF01', show: 10 }, o)).toBe('?sort=name&dir=desc&q=ka&province=AF01&show=10');
  });

  it('flips the direction on the same column and starts a new column in its own direction', () => {
    const s = { sort: 'people', dir: 'desc' as const, q: '', scope: '', show: 10 };
    expect(nextSort(s, 'people', o)).toMatchObject({ sort: 'people', dir: 'asc', show: 2 });
    expect(nextSort(s, 'name', o)).toMatchObject({ sort: 'name', dir: 'asc' });
  });
});

describe('filter, sort and page', () => {
  it('matches names and provinces without regard to case or accents, and limits to a province', () => {
    expect(filterRows(rows, 'KUNAR', '').map((r) => r.key)).toEqual(['c', 'd']);
    expect(filterRows(rows, 'pâgh', '').map((r) => r.key)).toEqual(['b']);
    expect(filterRows(rows, '', 'AF01').map((r) => r.key)).toEqual(['a', 'b']);
    expect(filterRows(rows, '', 'AF1514').map((r) => r.key)).toEqual(['c']);
  });

  it('puts missing values last in both directions', () => {
    expect(sortRows(rows, 'people', 'desc').map((r) => r.key)).toEqual(['c', 'a', 'd', 'b']);
    expect(sortRows(rows, 'people', 'asc').map((r) => r.key)).toEqual(['d', 'a', 'c', 'b']);
    expect(sortRows(rows, 'name', 'asc').map((r) => r.key)).toEqual(['d', 'a', 'c', 'b']);
  });

  it('cuts to the rows shown and says how many match', () => {
    const v = tableView(rows, { sort: 'people', dir: 'desc', q: '', scope: '', show: 2 });
    expect(v.rows.map((r) => r.key)).toEqual(['c', 'a']);
    expect(v).toMatchObject({ matching: 4, hasMore: true });
    expect(tableView(rows, { sort: 'people', dir: 'desc', q: 'kunar', scope: '', show: 2 })).toMatchObject({ matching: 2, hasMore: false });
  });
});
