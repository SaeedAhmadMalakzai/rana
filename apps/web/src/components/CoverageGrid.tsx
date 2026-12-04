'use client';
// Gaps by district (W02, Direction B): one row per district, one cell per grid item. A real table
// for screen readers; colour is backed by the number and "% delivered" in every cell.
//
// Interactive since 22 Nov 2026 (later), all progressive (the server renders the same table):
// - pointing at, tapping or focusing a cell shows need, delivered, promised and missing for that
//   district and item, highlights its row and column and dims the rest;
// - the cells are one tab stop: arrow keys, Home and End move between them, Escape hides the tip;
// - an item's column head sorts the districts by that item's gap (most missing first; again for the
//   largest districts first) and the rows slide to their new places; without JavaScript the head is
//   a link (?gsort=) and the server sorts;
// - the cells fill in a gentle wave on first view;
// - on a phone the item chips switch the column in place and the URL follows (?item=).
//
// Accuracy pass (22 Nov 2026): for an emergency with no deliveries or promises recorded (`unrecorded`)
// every cell shows the estimated need in the grey need scale, never "missing" or a share delivered.
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Cell, GridRow, Item } from '@/lib/api/types';
import { cellFor, unitPlural } from '@/lib/gap';
import { gridCellClass, gridCellText, underFamilies } from '@/lib/emergency';
import { sortByItemGap } from '@/lib/flip';
import { fmt } from '@/lib/format';
import { useFlip } from './motion/useFlip';
import { useHydrated } from './charts/SeriesLegend';
import { TipBox, rovingKey, useTip } from './charts/useTip';
import charts from './charts/Charts.module.css';
import { ItemIcon } from './ItemIcon';
import styles from './CoverageGrid.module.css';

interface Chip {
  code: string;
  label: string;
  href: string;
  /** The ?item= value for this chip. */
  param: string;
}

interface CoverageGridProps {
  slug: string;
  items: Item[];
  /** Every district of the emergency, largest first. */
  rows: GridRow[];
  /** Rows shown (the rest behind "Show N more districts"); all when null. */
  limit: number | null;
  totals: { label: string; families: number; missing: Record<string, number> };
  /** Item whose gap orders the rows (?gsort=), or null for the largest districts first. */
  initialSort: string | null;
  /** Href for a sort choice without JavaScript. */
  sortHrefs: Record<string, string>;
  /** W23: the one item shown below 760 px, and the chips that switch it (?item=). */
  phoneItem?: string;
  chips?: Chip[];
  /** No delivery or promise recorded for the emergency: show the estimated need only. */
  unrecorded?: boolean;
  /** The emergency is closed: the figures are as of closing, in the past tense. */
  closed?: boolean;
  /** "Show N more districts", worked out from the rows in their current order. */
  more?: { href: string; className: string };
}

/** Cells in the wave before the rest come together. */
const WAVE_STEPS = 18;

export function CoverageGrid({ slug, items, rows, limit, totals, initialSort, sortHrefs, phoneItem, chips, unrecorded = false, closed = false, more }: CoverageGridProps) {
  const hydrated = useHydrated();
  const [sort, setSort] = useState<string | null>(initialSort);
  const [phone, setPhone] = useState<string | undefined>(phoneItem);
  const [focus, setFocus] = useState<[number, number]>([0, 0]);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const phoneBodyRef = useRef<HTMLTableSectionElement>(null);
  const { active: activeKey, tipId, place, boxRef, tipRef, marks, tipEvents, hide } = useTip();
  const firstRun = useRef(true);

  const sorted = useMemo(() => sortByItemGap(rows, sort), [rows, sort]);
  const view = limit === null ? sorted : sorted.slice(0, limit);
  const hiddenRows = limit === null ? [] : sorted.slice(limit);
  // The largest need of each item, for the need scale.
  const maxNeed = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of rows) for (const c of r.cells) out[c.itemCode] = Math.max(out[c.itemCode] ?? 0, c.need);
    return out;
  }, [rows]);
  // A shorter list (Back from "all districts") must still leave one cell in the tab order.
  const focusRow = Math.min(focus[0], Math.max(0, view.length - 1));
  const focusCol = Math.min(focus[1], Math.max(0, items.length - 1));
  const word = unrecorded ? 'needed' : 'missing';
  const order = view.map((r) => r.districtPcode).join('|');
  useFlip(bodyRef, order);
  useFlip(phoneBodyRef, `${order}|${phone}`);

  // Keep the URL in step (no history entry per click); the server reads the same parameters.
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const q = new URLSearchParams(window.location.search);
    if (sort) q.set('gsort', sort);
    else q.delete('gsort');
    // Always written once anything changed, so going back to the first chip leaves no stale ?item=.
    const chip = chips?.find((c) => c.code === phone);
    if (chip) q.set('item', chip.param);
    const s = q.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${s ? `?${s}` : ''}${window.location.hash}`);
  }, [sort, phone, chips, phoneItem]);

  const cols = { gridTemplateColumns: `170px 84px repeat(${items.length}, minmax(88px, 1fr))` };
  const [activeRow, activeCol] = activeKey ? activeKey.split('|') : [null, null];
  const activeRowData = activeRow ? view.find((r) => r.districtPcode === activeRow) : undefined;
  const activeItem = activeCol ? items.find((i) => i.code === activeCol) : undefined;

  const focusCell = (r: number, c: number) => {
    setFocus([r, c]);
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-rc="${r}:${c}"]`);
    el?.focus();
  };

  const sortHead = (it: Item) => {
    const on = sort === it.code;
    const content = (
      <>
        <ItemIcon kind={it.icon} size={16} color="#4B525C" />
        <span>{it.shortName}</span>
        <span aria-hidden="true" className={on ? styles.arrowOn : styles.arrow}>
          {on ? '↓' : '↕'}
        </span>
      </>
    );
    const label = on
      ? `${it.shortName}: sorted by most ${word}. Sort by families hit instead`
      : `Sort districts by ${it.shortName.toLowerCase()} ${word}`;
    return hydrated ? (
      <button type="button" className={styles.sortBtn} aria-label={label} onClick={() => setSort(on ? null : it.code)}>
        {content}
      </button>
    ) : (
      <a href={sortHrefs[on ? '' : it.code]} className={styles.sortBtn} aria-label={label}>
        {content}
      </a>
    );
  };

  return (
    <>
      {phone && chips && (
        <PhoneGrid
          slug={slug}
          item={items.find((i) => i.code === phone) ?? items[0]!}
          chips={chips}
          current={phone}
          onChip={hydrated ? setPhone : undefined}
          rows={view}
          totals={totals}
          bodyRef={phoneBodyRef}
          hideTip={hide}
          unrecorded={unrecorded}
          closed={closed}
          maxNeed={maxNeed}
        />
      )}
      <div ref={boxRef} className={`${charts.box} ${phone ? styles.wide : ''}`}>
        <div className="table-scroll" tabIndex={0} role="region" aria-label={`${unrecorded ? 'Estimated need' : 'Gaps'} by district, scrolls sideways`}>
          <table className={styles.table} style={{ minWidth: 254 + items.length * 94 }} data-active={activeKey ? '' : undefined}>
            <caption className="sr-only">
              {unrecorded
                ? 'Estimated need per item in each district. Rana has no deliveries or promises recorded for this emergency. Darker grey means more of that item is needed than in the other districts. Item column heads sort the districts by that item’s need.'
                : closed
                  ? 'Missing quantity per item in each district when the emergency closed, with the share delivered by then. Darker orange means a larger share of the need was missing. Item column heads sort the districts by that item’s gap.'
                  : 'Missing quantity per item in each district, with the share already delivered. Darker orange means a larger share of the need is still missing. Item column heads sort the districts by that item’s gap.'}
            </caption>
            <thead>
              <tr className={`thead ${styles.row}`} style={cols}>
                <th scope="col">District</th>
                <th scope="col" className="num" aria-sort={sort ? undefined : 'descending'}>
                  {!sort ? (
                    'Families hit'
                  ) : hydrated ? (
                    <button type="button" className={`${styles.sortBtn} ${styles.sortNum}`} onClick={() => setSort(null)}>
                      Families hit
                    </button>
                  ) : (
                    <a href={sortHrefs['']} className={`${styles.sortBtn} ${styles.sortNum}`}>
                      Families hit
                    </a>
                  )}
                </th>
                {items.map((it) => (
                  <th
                    scope="col"
                    key={it.code}
                    className={styles.colHead}
                    aria-sort={sort === it.code ? 'descending' : undefined}
                    data-on={activeCol === it.code ? '' : undefined}
                  >
                    {sortHead(it)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody ref={bodyRef}>
              {view.map((r, ri) => (
                <tr key={r.districtPcode} data-flip={r.districtPcode} className={styles.row} style={cols} data-on={activeRow === r.districtPcode ? '' : undefined}>
                  <th scope="row" className={styles.district}>
                    <Link href={`/emergencies/${slug}/districts/${r.districtPcode}`} className={styles.districtLink}>
                      {r.districtName}
                    </Link>
                    <span className={styles.districtSub}>
                      {r.provinceName} · <span className="mono">{r.districtPcode}</span>
                    </span>
                  </th>
                  <td className={`num ${styles.families}`}>{fmt(r.families)}</td>
                  {items.map((it, ci) => {
                    const c = cellFor(r.cells, it.code);
                    const t = gridCellText(c, unrecorded);
                    const key = `${r.districtPcode}|${it.code}`;
                    return (
                      <td
                        key={it.code}
                        data-rc={`${ri}:${ci}`}
                        data-wave=""
                        tabIndex={focusRow === ri && focusCol === ci ? 0 : -1}
                        className={`${styles.cell} ${gridCellClass(c, unrecorded, maxNeed[it.code] ?? 0)}`}
                        style={{ ['--w' as string]: Math.min(WAVE_STEPS, ri + ci) }}
                        data-tip={key}
                        data-on={activeKey === key ? '' : undefined}
                        aria-describedby={activeKey === key ? tipId : undefined}
                        onKeyDown={(e) => {
                          const across = rovingKey(e, ci, items.length, 'x');
                          if (across !== null && e.key !== 'Home' && e.key !== 'End') return focusCell(ri, across);
                          if (e.key === 'Home') return focusCell(ri, 0);
                          if (e.key === 'End') return focusCell(ri, items.length - 1);
                          const down = rovingKey(e, ri, view.length, 'y');
                          if (down !== null) focusCell(down, ci);
                        }}
                        {...marks}
                        onFocus={(e) => {
                          setFocus([ri, ci]);
                          marks.onFocus(e);
                        }}
                      >
                        <span className={styles.top}>{t.top}</span>
                        <span className={styles.sub}>{t.sub}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={`${styles.row} ${styles.totals}`} style={cols}>
                <th scope="row">{totals.label}</th>
                <td className="num">{fmt(totals.families)}</td>
                {items.map((it) => (
                  <td key={it.code} className={unrecorded ? `${styles.totalMissing} ${styles.totalNeed}` : styles.totalMissing}>
                    {fmt(totals.missing[it.code] ?? 0)} {word}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
        {activeRowData && activeItem && (
          <TipBox ref={tipRef} id={tipId} place={place} events={tipEvents}>
            <CellTip row={activeRowData} item={activeItem} unrecorded={unrecorded} closed={closed} />
          </TipBox>
        )}
        <p className={`note ${styles.hint}`}>
          {unrecorded
            ? 'Point at, tap or focus a cell for its estimated need; arrow keys move between cells. Click an item to sort by its need.'
            : 'Point at, tap or focus a cell for its need, delivered, promised and missing; arrow keys move between cells. Click an item to sort by its gap.'}
        </p>
      </div>
      {more && hiddenRows.length > 0 && (
        <Link href={withSort(more.href, sort)} scroll={false} className={more.className}>
          {sort ? `Show all ${rows.length} districts` : `Show ${hiddenRows.length} more districts (under ${underFamilies(hiddenRows)} families each)`}
        </Link>
      )}
    </>
  );
}

/** The "all districts" link keeps the order chosen in the browser (?gsort=). */
function withSort(href: string, sort: string | null): string {
  const u = new URL(href, 'http://local');
  if (sort) u.searchParams.set('gsort', sort);
  else u.searchParams.delete('gsort');
  return `${u.pathname}${u.search}${u.hash}`;
}

/** The tip of one cell: every figure behind the colour. */
function CellTip({ row, item, unrecorded, closed }: { row: GridRow; item: Item; unrecorded: boolean; closed: boolean }) {
  const c: Cell | undefined = cellFor(row.cells, item.code);
  const unit = (n: number) => (item.icon === 'cash' ? (n === 1 ? 'family' : 'families') : unitPlural(item.unit, n));
  if (!c || c.need <= 0) {
    return (
      <>
        <strong>
          {row.districtName} · {item.shortName}
        </strong>
        <span className={charts.tipMuted}>No need counted here.</span>
      </>
    );
  }
  const line = (label: string, n: number, colour?: string, hatch?: boolean) => (
    <span className={charts.tipLine}>
      {colour || hatch ? <span className={charts.key} style={{ background: hatch ? 'var(--hatch)' : colour }} /> : <span className={charts.key} style={{ background: 'transparent' }} />}
      {label}
      <span className={charts.tipValue}>{fmt(n)}</span>
    </span>
  );
  if (unrecorded) {
    return (
      <>
        <strong>
          {row.districtName} · {item.shortName}
        </strong>
        {line(`Estimated need, ${unit(c.need)}`, c.need)}
        <span className={charts.tipMuted}>No deliveries or promises are recorded for this emergency.</span>
      </>
    );
  }
  const share = Math.round((100 * c.missing) / c.need);
  return (
    <>
      <strong>
        {row.districtName} · {item.shortName}
      </strong>
      {line(`Need, ${unit(c.need)}`, c.need)}
      {line('Delivered', c.delivered, 'var(--cobalt)')}
      {line('Promised', c.promised, undefined, true)}
      <span className={`${charts.tipLine} ${charts.tipTotal}`}>
        <span className={charts.key} style={{ background: 'var(--missing)' }} />
        Missing<span className={charts.tipValue}>{fmt(c.missing)}</span>
      </span>
      <span className={charts.tipMuted}>
        {closed
          ? `${share}% of the need was missing when it closed${c.delivered + c.promised === 0 ? ': nothing was reported delivered or promised' : ''}.`
          : `${share}% of the need is still missing${c.delivered + c.promised === 0 ? ': nothing reported delivered or promised yet' : ''}.`}
      </span>
    </>
  );
}

/** Phone width (W23): one item at a time, item chips scroll sideways, same colour scale and text. */
function PhoneGrid({
  slug,
  item,
  chips,
  current,
  onChip,
  rows,
  totals,
  bodyRef,
  hideTip,
  unrecorded,
  closed,
  maxNeed,
}: {
  slug: string;
  item: Item;
  chips: Chip[];
  current: string;
  onChip?: (code: string) => void;
  rows: GridRow[];
  totals: CoverageGridProps['totals'];
  bodyRef: React.RefObject<HTMLTableSectionElement | null>;
  hideTip: () => void;
  unrecorded: boolean;
  closed: boolean;
  maxNeed: Record<string, number>;
}) {
  const word = unrecorded ? 'needed' : 'missing';
  const label = chips.find((c) => c.code === item.code)?.label ?? item.shortName;
  return (
    <div className={styles.phone}>
      <p className={styles.phoneNote}>On a phone the grid shows one item at a time. Swipe the items.</p>
      <nav aria-label="Item shown in the grid" className={styles.chips}>
        {chips.map((c) => (
          <Link
            key={c.code}
            href={c.href}
            scroll={false}
            className="pill pill-32"
            aria-current={c.code === current ? 'true' : undefined}
            onClick={
              onChip
                ? (e) => {
                    e.preventDefault();
                    hideTip();
                    onChip(c.code);
                  }
                : undefined
            }
          >
            {c.label}
          </Link>
        ))}
      </nav>
      <table className={styles.phoneTable}>
        <caption className="sr-only">
          {unrecorded
            ? `${label}: estimated need in each district. Rana has no deliveries or promises recorded for this emergency. Darker grey means more needed than in the other districts.`
            : closed
              ? `${label} missing in each district when the emergency closed, with the share delivered by then. Darker orange means a larger share of the need was missing.`
              : `${label} still missing in each district, with the share already delivered. Darker orange means a larger share of the need is still missing.`}
        </caption>
        <thead>
          <tr className={styles.phoneHead}>
            <th scope="col">District</th>
            <th scope="col" className={styles.phoneFamilies}>
              Families
            </th>
            <th scope="col" className={styles.phoneCellHead}>
              {label} {word}
            </th>
          </tr>
        </thead>
        <tbody ref={bodyRef}>
          {rows.map((r, ri) => {
            const c = cellFor(r.cells, item.code);
            const t = gridCellText(c, unrecorded);
            return (
              <tr key={r.districtPcode} data-flip={r.districtPcode} className={styles.phoneRow}>
                <th scope="row" className={styles.phoneDistrict}>
                  <Link href={`/emergencies/${slug}/districts/${r.districtPcode}`} className={styles.phoneLink}>
                    {r.districtName}
                  </Link>
                  <span className={styles.phoneProvince}>{r.provinceName}</span>
                </th>
                <td className={styles.phoneFamilies}>{fmt(r.families)}</td>
                <td className={`${styles.phoneCell} ${gridCellClass(c, unrecorded, maxNeed[item.code] ?? 0)}`} data-wave="" style={{ ['--w' as string]: Math.min(WAVE_STEPS, ri) }}>
                  <span className={styles.phoneTop}>{t.top}</span>
                  <span className={styles.sub}>{t.sub}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className={styles.phoneRow}>
            <th scope="row" className={styles.phoneDistrict}>
              {totals.label}
            </th>
            <td className={styles.phoneFamilies}>{fmt(totals.families)}</td>
            <td className={unrecorded ? `${styles.phoneTotal} ${styles.totalNeed}` : styles.phoneTotal}>
              {fmt(totals.missing[item.code] ?? 0)} {word}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
