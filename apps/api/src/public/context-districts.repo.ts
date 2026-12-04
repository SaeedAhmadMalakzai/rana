/**
 * Every district with its context figures in one answer (2026-11-22): people in need (JIAF, newest
 * year), hazard and access (HeiGIT, CLIMADA) and displacement (newest IOM district round). Used by
 * the whole-country map and the district tables on the risk and displacement pages, so a page needs
 * one call instead of paging through three lists. The values and the small-count rule are the same
 * as in GET /risk/districts and GET /displacement/districts; nothing here is added to the need,
 * delivered or promised figures.
 */
import { z } from 'zod';
import type { Queryable } from '../db/pool';
import { queryRows } from '../db/pool';
import { ContextDistricts } from '../contract/schemas';
import { displacementForAllDistricts } from './displacement.repo';
import { riskForAllDistricts } from './risk.repo';

export const CONTEXT_NOTE =
  'Context from other organisations, each on its own method: people in need from the Humanitarian Needs Overview (JIAF), hazard and ' +
  "access from HeiGIT and CLIMADA, displacement from IOM's newest district round. These figures are never added to the need, delivered " +
  'or promised figures on this site. Figures of 1 to 4 people are not shown.';

interface DistrictRow {
  pcode: string;
  name: string;
  province_pcode: string;
  province_name: string;
  population: number | null;
}

interface NeedsRow {
  pcode: string;
  year: number;
  pin: number | null;
  severity: number | null;
}

export async function contextDistricts(db: Queryable): Promise<z.infer<typeof ContextDistricts>> {
  const [districts, needs, risk, displacement] = await Promise.all([
    queryRows<DistrictRow>(
      db,
      `SELECT d.pcode, d.name, d.province_pcode, p.name AS province_name, d.population
         FROM districts d JOIN provinces p ON p.pcode = d.province_pcode
        ORDER BY d.pcode`,
    ),
    // The newest year per district, the "overall" row (all sectors together).
    queryRows<NeedsRow>(
      db,
      `SELECT DISTINCT ON (district_pcode) district_pcode AS pcode, year, pin, severity
         FROM district_needs WHERE sector = 'overall'
        ORDER BY district_pcode, year DESC`,
    ),
    riskForAllDistricts(db),
    displacementForAllDistricts(db),
  ]);
  const needsBy = new Map(needs.map((n) => [n.pcode, n]));
  const needsYear = needs.reduce<number | null>((y, n) => (y === null || n.year > y ? n.year : y), null);
  return {
    items: districts.map((d) => {
      const n = needsBy.get(d.pcode);
      const r = risk.get(d.pcode);
      const x = displacement.districts.get(d.pcode);
      return {
        pcode: d.pcode,
        name: d.name,
        provincePcode: d.province_pcode,
        provinceName: d.province_name,
        population: d.population,
        needs: n ? { year: n.year, peopleInNeed: n.pin, severity: n.severity } : null,
        risk: r
          ? {
              floodChildren: r.floodChildren,
              ruralAccessPct: r.ruralAccessPct,
              hospitalHourPct: r.hospitalHourPct,
              floodedKm2: r.floodedKm2,
              shakingMmi: r.shakingMmi,
              basis: r.basis,
            }
          : null,
        displacement: x ?? null,
      };
    }),
    needsYear,
    displacement: displacement.dataset,
    note: CONTEXT_NOTE,
  };
}
