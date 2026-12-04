#!/usr/bin/env python3
"""Displacement tables (2026-11-21) from IOM DTM and IDMC, into data/processed/.

    python3 -I scripts/build_displacement.py

Writes two tables. Raw files are only read.

- displacement_districts_iom.csv: dataset, pcode_pre2026, category, period, people.
  IOM's district figures, still on IOM's own 401-district list. The seed moves them to the
  457 districts through the crosswalk (apps/api/src/seed/crosswalk.ts).
- displacement_national.csv: dataset, period, category, detail, people.
  IDMC's national series (per year) and IOM flow monitoring per border crossing and month.

These figures use IOM's and IDMC's geography and method. They are never added to the
need, delivered or promised figures.
"""
from __future__ import annotations

import csv
import re
import sys
from collections import defaultdict
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "processed"

BMA_DIR = DATA / "03_settlements/afghanistan-displacement-data-baseline-assessment-iom-dtm"
BMA_R15_DISTRICT = BMA_DIR / "hdx_afghanistan-baseline-assessment-district-round15.xlsx"
BMA_R16_SETTLEMENT = BMA_DIR / "dtm-afghanistan-baseline-assessment-settlement_round_16_hdx.xlsx"
CVA_DIR = DATA / "08_needs_and_vulnerability/afghanistan-displacement-data-climate-vulnerability-assessment-iom-dtm"
CVA_FILES = {
    "iom-cva-r1": CVA_DIR / "round_01_climate_vulnerability_assessment_data_jan_2025_hdx.xlsx",
    "iom-cva-r2": CVA_DIR / "round_02_climate_vulnerability_assessment_data_may_2025_hdx.xlsx",
    "iom-cva-r3": CVA_DIR / "round_03_climate_vulnerability_assessment_data_jan_2026.xlsx",
}
FMC_XLSX = DATA / "08_needs_and_vulnerability/afghanistan-flow-monitoring-counting-data-iom-dtm/afghanistan-flow-monitoring-counting-data-10jan2024to07nov2026.xlsx"
IDMC_DIR = DATA / "06_hazards/historical_events/idmc-idp-data-afg"
IDMC_CONFLICT = IDMC_DIR / "internal-displacements-new-displacements-idps_afg.csv"
IDMC_DISASTERS = IDMC_DIR / "internal-displacements-new-displacements-associated-with-disasters_afg.csv"

PCODE = re.compile(r"^AF\d{4}$")
YEAR = re.compile(r"(20\d{2})")


def to_int(value) -> int | None:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    text = str(value).strip().replace(",", "")
    if text in ("", "-", "nan"):
        return None
    number = float(text)
    if number < 0:
        raise ValueError(f"negative count {value!r}")
    return int(round(number))


def write_rows(name: str, header: list[str], rows: list[list]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)
    print(f"  wrote {path.relative_to(ROOT)}  ({len(rows):,} rows)")


def check_codes(dataset: str, codes: list[str]) -> None:
    bad = sorted({c for c in codes if not PCODE.match(c)})
    if bad:
        raise SystemExit(f"{dataset}: district codes not like AF0000: {bad[:10]}")


def bma_r15() -> list[list]:
    """Round 15, district level (April 2022): IDP arrivals and returns from abroad per period."""
    sheets = {
        "idp_arrivals": ["Map4_IDP_Arrival"],
        # Pakistan and Iran (documented + undocumented), plus all other countries.
        "returns_from_abroad": ["Map3_Returnees_PAK_IRN_Total", "Map5_Returnees_Other_Countries"],
    }
    periods = {"Total": "total", "2012_2018": "2012-2018", "2019": "2019", "2020": "2020", "2021": "2021", "2022": "2022"}
    acc: dict[tuple[str, str, str], int] = defaultdict(int)
    for category, names in sheets.items():
        for sheet in names:
            raw = pd.read_excel(BMA_R15_DISTRICT, sheet_name=sheet, header=2)
            raw.columns = [str(c).strip() for c in raw.columns]
            raw = raw[raw["ADM2Code"].astype(str).str.match(r"^AF\d{4}$")]
            value_cols = [c for c in raw.columns if c.split(" ")[-1] in periods or c.endswith(" Total")]
            for _, r in raw.iterrows():
                for col in value_cols:
                    if col.startswith("Percent"):
                        continue
                    key = "Total" if col.endswith("Total") else col.split(" ")[-1]
                    v = to_int(r[col])
                    if v is None:
                        continue
                    acc[(r["ADM2Code"], category, periods[key])] += v
    rows = [["iom-bma-r15", code, cat, period, v] for (code, cat, period), v in sorted(acc.items())]
    codes = sorted({r[1] for r in rows})
    check_codes("iom-bma-r15", codes)
    # The yearly parts add up to the total in the source; check it so a wrong column cannot slip in.
    for code in codes:
        for cat in sheets:
            parts = sum(acc[(code, cat, p)] for p in ("2012-2018", "2019", "2020", "2021", "2022"))
            if parts != acc[(code, cat, "total")]:
                raise SystemExit(f"iom-bma-r15 {code} {cat}: years {parts} != total {acc[(code, cat, 'total')]}")
    print(f"  iom-bma-r15: {len(codes)} districts; " + ", ".join(f"{c} {sum(acc[(d, c, 'total')] for d in codes):,}" for c in sheets))
    return rows


def bma_r16() -> list[list]:
    """Round 16 (September to December 2022), settlement level, added up per district."""
    summary = pd.read_excel(BMA_R16_SETTLEMENT, sheet_name="SummaryPopCategories", header=0, skiprows=[1])
    summary.columns = [str(c).strip() for c in summary.columns]
    main = pd.read_excel(BMA_R16_SETTLEMENT, sheet_name="16818_Settlements", usecols=["SettlementCode", "ADM2Code"])
    adm2 = dict(zip(main["SettlementCode"], main["ADM2Code"]))
    categories = {
        "Arrival IDPs": "idp_arrivals",
        "Fled IDPs": "idp_departures",
        "Returned IDPs": "idp_returns",
        "Outmigrants": "out_migrants",
        "Returnees from Abroad": "returns_from_abroad",
    }
    missing = [c for c in categories if c not in summary.columns]
    if missing:
        raise SystemExit(f"iom-bma-r16: columns missing {missing}")
    acc: dict[tuple[str, str], int] = defaultdict(int)
    prefix_mismatch = 0
    unknown = 0
    for _, r in summary.iterrows():
        code = adm2.get(r["SettlementCode"])
        if code is None:
            unknown += 1
            continue
        if not str(r["SettlementCode"]).startswith(f"{code}_"):
            prefix_mismatch += 1
        for col, cat in categories.items():
            v = to_int(r[col])
            if v:
                acc[(code, cat)] += v
    if unknown:
        raise SystemExit(f"iom-bma-r16: {unknown} settlements in the summary are not in the settlement sheet")
    codes = sorted({c for c, _ in acc})
    check_codes("iom-bma-r16", codes)
    rows = [["iom-bma-r16", code, cat, "total", acc[(code, cat)]] for code in codes for cat in categories.values() if (code, cat) in acc]
    totals = {cat: sum(v for (c, k), v in acc.items() if k == cat) for cat in categories.values()}
    print(
        f"  iom-bma-r16: {len(summary):,} settlements in {len(codes)} districts (settlement code prefix differs from its district: {prefix_mismatch}); "
        + ", ".join(f"{k} {v:,}" for k, v in totals.items())
    )
    return rows


def cva(dataset: str, path: Path) -> list[list]:
    """Climate vulnerability assessment rounds: per district and year, IDP arrivals, IDP returns, returns from abroad."""
    raw = pd.read_excel(path, sheet_name=0, header=0)
    raw.columns = [str(c).strip() for c in raw.columns]
    code_col = next(c for c in raw.columns if c.replace("_", " ").lower() == "district code")
    raw = raw[raw[code_col].astype(str).str.match(r"^AF\d{4}$")]

    def category(col: str) -> str | None:
        low = col.lower()
        if "arrived in" in low and ("idps arrived" in low or "how many individuals arrived" in low):
            return "idp_arrivals"
        if "idp returnees arrived" in low or "from inside afg" in low:
            return "idp_returns"
        if "returnees from abroad arrived" in low or "from outside afg" in low:
            return "returns_from_abroad"
        return None

    cols = []
    for col in raw.columns:
        cat = category(col)
        year = YEAR.search(col)
        if cat and year:
            cols.append((col, cat, year.group(1)))
    if not cols:
        raise SystemExit(f"{dataset}: no yearly columns found")
    acc: dict[tuple[str, str, str], int] = defaultdict(int)
    dupes = raw[code_col].duplicated().sum()
    if dupes:
        raise SystemExit(f"{dataset}: {dupes} duplicate district codes")
    for _, r in raw.iterrows():
        for col, cat, year in cols:
            v = to_int(r[col])
            if v is None:
                continue
            acc[(r[code_col], cat, year)] += v
            acc[(r[code_col], cat, "total")] += v
    # The files' own totals, where they have one, must equal the sum of the years.
    own_totals = {"TOTAL_IDPs": "idp_arrivals"}
    for col, cat in own_totals.items():
        if col in raw.columns:
            for _, r in raw.iterrows():
                if to_int(r[col]) != acc[(r[code_col], cat, "total")]:
                    raise SystemExit(f"{dataset} {r[code_col]}: {col} {r[col]} != sum of years {acc[(r[code_col], cat, 'total')]}")
    rows = [[dataset, code, cat, period, v] for (code, cat, period), v in sorted(acc.items())]
    codes = sorted({r[1] for r in rows})
    check_codes(dataset, codes)
    years = sorted({y for _, _, y in cols})
    totals = defaultdict(int)
    for (code, cat, period), v in acc.items():
        if period == "total":
            totals[cat] += v
    print(f"  {dataset}: {len(codes)} districts, years {years[0]}–{years[-1]}; " + ", ".join(f"{k} {v:,}" for k, v in sorted(totals.items())))
    return rows


def idmc() -> list[list]:
    rows: list[list] = []
    with IDMC_CONFLICT.open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            year = r["year"]
            new = to_int(r["new_displacement"])
            stock = to_int(r["total_displacement"])
            if new is not None:
                rows.append(["idmc", year, "new_conflict", "", new])
            if stock is not None:
                rows.append(["idmc", year, "stock_conflict", "", stock])
    by_year: dict[str, int] = defaultdict(int)
    by_hazard: dict[tuple[str, str], int] = defaultdict(int)
    events = 0
    with IDMC_DISASTERS.open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            v = to_int(r["new_displacement"])
            if v is None:
                continue
            events += 1
            by_year[r["year"]] += v
            by_hazard[(r["year"], r["hazard_type_name"].strip() or "Other")] += v
    for year, v in sorted(by_year.items()):
        rows.append(["idmc", year, "new_disaster", "", v])
    for (year, hazard), v in sorted(by_hazard.items()):
        rows.append(["idmc", year, "new_disaster_by_hazard", hazard, v])
    print(f"  idmc: conflict series {sum(1 for r in rows if r[2] == 'new_conflict')} years; disasters {events} events in {len(by_year)} years, {sum(by_year.values()):,} new displacements")
    return rows


def fmc() -> list[list]:
    raw = pd.read_excel(FMC_XLSX, sheet_name=0)
    raw["month"] = pd.to_datetime(raw["ReportingDate"]).dt.strftime("%Y-%m")
    raw["point"] = raw["FlowMonitoringPoint"].astype(str).str.replace(r"\s+", " ", regex=True).str.strip()
    direction = {"Inflow": "border_inflow", "Outflow": "border_outflow"}
    bad = sorted(set(raw["Direction"]) - set(direction))
    if bad:
        raise SystemExit(f"iom-fmc: unknown directions {bad}")
    grouped = raw.groupby(["month", "Direction", "point"])["Total Headcount"].sum().round().astype(int)
    rows = [["iom-fmc", month, direction[d], point, int(v)] for (month, d, point), v in grouped.items()]
    source_total = round(raw["Total Headcount"].sum())
    print(
        f"  iom-fmc: {len(raw):,} daily rows, {raw['point'].nunique()} crossing points, {raw['month'].min()} to {raw['month'].max()}; "
        f"headcount {source_total:,} in the source, {sum(r[4] for r in rows):,} after monthly rounding"
    )
    return rows


def main() -> None:
    district_rows = bma_r15() + bma_r16()
    for dataset, path in CVA_FILES.items():
        district_rows += cva(dataset, path)
    write_rows("displacement_districts_iom.csv", ["dataset", "pcode_pre2026", "category", "period", "people"], district_rows)
    national = idmc() + fmc()
    write_rows("displacement_national.csv", ["dataset", "period", "category", "detail", "people"], national)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        raise SystemExit("usage: python3 -I scripts/build_displacement.py")
    main()
