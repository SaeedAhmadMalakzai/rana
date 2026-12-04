#!/usr/bin/env python3
"""Build clean, app-ready tables in data/processed/ from the raw downloads.

Raw files are never edited. Every output here is derived and can be rebuilt:

    python3 -I scripts/build_processed.py            # all tables
    python3 -I scripts/build_processed.py incidents  # one table

Tables: admin, population, incidents, fts, earthquakes, organisations,
needs, presence, facilities, unosat.
"""
from __future__ import annotations

import csv
import json
import re
import math
import sqlite3
import struct
import sys
import tempfile
import zipfile
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "processed"

ADMIN_XLSX = DATA / "01_admin_boundaries/cod-ab-afg/afg_admin_boundaries.xlsx"
POP_2027_ADM2 = DATA / "02_population/cod-ps-afg/afg_estimated_population_2027_dwg_202607_admin2.csv"
POP_2026_ADM2 = DATA / "02_population/cod-ps-afg-2026/afg_admpop_adm2_2026.csv"
INCIDENT_DIR = DATA / "06_hazards/historical_events"
FTS_DIR = DATA / "07_humanitarian_response/funding/fts_flows"
USGS_DIR = DATA / "06_hazards/earthquakes/usgs"
THREE_W_DIR = DATA / "07_humanitarian_response/who_does_what_where"
JIAF_XLSX = DATA / "08_needs_and_vulnerability/afg-jiaf-humanitarian-needs-pin-and-severity/jiaf_afghanistan_2026.xlsx"
OSM_HEALTH_ZIP = DATA / "05_infrastructure/health/hotosm_afg_health_facilities/hotosm_afg_health_facilities_osm_gpkg.zip"
OSM_EDUCATION_ZIP = DATA / "05_infrastructure/education/hotosm_afg_education_facilities/hotosm_afg_education_facilities_osm_gpkg.zip"
UNOSAT_ZIPS = (
    DATA / "06_hazards/earthquakes/mw-6-2-khost-province-earthquake-afghanistan-21-june-2022-unosat-live-web-map/EQ20220622AFG_SHP.zip",
    DATA / "06_hazards/earthquakes/damage-assessment-in-jalalabad-city-nangarhar-province-as-of-2-september-2025/EQ20250901AFG_SHP.zip",
    DATA / "06_hazards/floods/water-extent-in-baghlan-e-jadid-district-baghlan-province-afghanistan-as-of-14-may-2024/FL20240512AFG_SHP.zip",
)


def write(df: pd.DataFrame, name: str) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    df.to_csv(path, index=False, quoting=csv.QUOTE_MINIMAL)
    print(f"  wrote {path.relative_to(ROOT)}  ({len(df):,} rows)")


def to_int(value) -> int | None:
    """Parse numbers written like ' 30,300 ', '-', '12.0' into int, else None."""
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    text = str(value).strip().replace(",", "")
    if text in ("", "-", "–", "nan"):
        return None
    try:
        return int(round(float(text)))
    except ValueError:
        return None


# ---------------------------------------------------------------- admin
def build_admin() -> None:
    """Provinces and districts from the OCHA COD-AB (v04, 34 provinces, 457 districts)."""
    adm1 = pd.read_excel(ADMIN_XLSX, sheet_name="afg_admin1_gzt")
    adm2 = pd.read_excel(ADMIN_XLSX, sheet_name="afg_admin2_gzt")
    points = pd.read_excel(ADMIN_XLSX, sheet_name="afg_adminpoints")

    provinces = adm1.rename(columns={
        "adm1_pcode": "province_pcode", "adm1_name": "province_name_en",
        "adm1_name1": "province_name_local", "region_pcode": "region_code",
        "region_name": "region_name_en",
    })[["province_pcode", "province_name_en", "province_name_local",
        "region_code", "region_name_en", "area_sqkm", "version", "valid_on"]]
    write(provinces.sort_values("province_pcode"), "admin_provinces.csv")

    centres = (points[points["admin_level"] == 2][["adm2_pcode", "x_coord", "y_coord", "name"]]
               .rename(columns={"x_coord": "centre_lon", "y_coord": "centre_lat",
                                "name": "district_centre_name"}))
    districts = adm2.rename(columns={
        "adm2_pcode": "district_pcode", "adm2_name": "district_name_en",
        "adm2_name1": "district_name_local", "adm1_pcode": "province_pcode",
        "adm1_name": "province_name_en", "region_pcode": "region_code",
        "adm2_pcode_old": "district_pcode_pre_2026", "adm2_name_old": "district_name_pre_2026",
    })[["district_pcode", "district_name_en", "district_name_local", "province_pcode",
        "province_name_en", "region_code", "adm_type", "area_sqkm",
        "district_pcode_pre_2026", "district_name_pre_2026", "version", "valid_on"]]
    districts = districts.merge(centres, how="left", left_on="district_pcode", right_on="adm2_pcode")
    write(districts.drop(columns="adm2_pcode").sort_values("district_pcode"), "admin_districts.csv")


# ---------------------------------------------------------------- population
POP_2027_KEEP = {
    "Total Estimated Population 2027": "population_2027",
    "Rural Total": "rural_2027",
    "Urban Total": "urban_2027",
    "Total Women (18-59)": "women_18_59",
    "Total Men (18-59)": "men_18_59",
    "Total Women (60+)": "women_60plus",
    "Total Men (60+)": "men_60plus",
}


def build_population() -> None:
    """District baseline: 2027 estimate (457 districts, current P-codes) plus the
    2026 table that also carries households, female-headed households and
    disability estimates (401 districts, pre-2026 P-codes)."""
    p27 = pd.read_csv(POP_2027_ADM2, dtype=str, encoding="utf-8-sig")
    p27.columns = [c.strip() for c in p27.columns]
    children = [c for c in p27.columns if c.startswith("Total ") and
                any(k in c for k in ("Girls", "Boys"))]
    base = p27[["adm2_pcode", "adm2_name", "adm1_pcode", "adm1_name"]].rename(columns={
        "adm2_pcode": "district_pcode", "adm2_name": "district_name_en",
        "adm1_pcode": "province_pcode", "adm1_name": "province_name_en"})
    for src, dst in POP_2027_KEEP.items():
        base[dst] = p27[src].map(to_int) if src in p27.columns else None
    base["children_0_17_2027"] = p27[children].apply(lambda r: sum(to_int(v) or 0 for v in r), axis=1)
    base = base[base["district_pcode"].notna()]  # drop the national "Total" row
    base["source"] = "OCHA COD-PS 2027 estimate (DWG, 2026-07)"
    write(base.sort_values("district_pcode"), "population_districts_2027.csv")

    p26 = pd.read_csv(POP_2026_ADM2, encoding="utf-8-sig", skiprows=[1])  # row 1 = HXL tags
    keep = {
        "district_code": "district_pcode_pre_2026", "district_name": "district_name_en",
        "province_code": "province_pcode", "province_name": "province_name_en",
        "population_total": "population_2026", "households_total": "households_2026",
        "households_female_headed": "female_headed_households_2026",
        "population_with_disabilities": "people_with_disabilities_2026",
        "total_children_0_59_months": "children_under5_2026",
        "total_elderly_population_65plus": "elderly_65plus_2026",
    }
    p26 = p26[[c for c in keep if c in p26.columns]].rename(columns=keep)
    for col in p26.columns:
        if col.endswith("_2026") and not col.startswith(("district_", "province_")):
            p26[col] = p26[col].map(to_int)
    p26["source"] = "OCHA COD-PS 2026 (pre-2026 district P-codes)"
    write(p26.sort_values("district_pcode_pre_2026"), "population_districts_2026_households.csv")


# ---------------------------------------------------------------- incidents
INCIDENT_COLS = {
    "region": "region", "prov_code": "province_code_raw", "prov_name": "province_name",
    "prov_na_eng": "province_name", "dist_code": "district_code_raw", "dist_name": "district_name",
    "dist_na_eng": "district_name", "inc_date": "incident_date_raw",
    "inc_type": "hazard_type_raw", "persons_killed": "killed", "dead": "killed",
    "persons_injured": "injured", "injured": "injured",
    "families_affected": "families_affected", "aff_fam": "families_affected",
    "individuals_affected": "individuals_affected", "aff_ind": "individuals_affected",
    "houses_damaged": "houses_damaged", "house_damage": "houses_damaged",
    "houses_destroyed": "houses_destroyed", "house_destroy": "houses_destroyed",
}
INCIDENT_OUT = list(dict.fromkeys(INCIDENT_COLS.values()))
EXCEL_EPOCH = "1899-12-30"
HAZARD_MAP = [
    (r"earthquake", "earthquake"), (r"flash|flood", "flood"), (r"avalanche", "avalanche"),
    (r"landslide|mudflow|mud", "landslide"), (r"snow|cold|winter|frost", "extreme_cold"),
    (r"storm|wind|hail|rain|lightning", "storm"), (r"drought", "drought"), (r"fire", "fire"),
    (r"heat", "extreme_heat"), (r"pest|locust", "pest"),
]


def hazard_code(raw: str) -> str:
    text = str(raw).lower()
    for pattern, code in HAZARD_MAP:
        if re.search(pattern, text):
            return code
    return "other"


def _norm_cols(cols) -> list[str]:
    return [re.sub(r"\s+", "_", str(c).strip().lower()) for c in cols]


def _table_with_header(raw: pd.DataFrame) -> pd.DataFrame | None:
    """Find the row that holds INC_TYPE (older files have note rows above it)."""
    for i in range(min(15, len(raw))):
        if "inc_type" in _norm_cols(raw.iloc[i].tolist()):
            body = raw.iloc[i + 1:].copy()
            body.columns = _norm_cols(raw.iloc[i].tolist())
            return body
    return None


def read_incident_file(path: Path) -> pd.DataFrame | None:
    try:
        if path.suffix == ".csv":
            sheets = [pd.read_csv(path, dtype=str, header=None, encoding="utf-8-sig",
                                  encoding_errors="replace")]
        else:
            sheets = list(pd.read_excel(path, dtype=str, header=None, sheet_name=None).values())
    except Exception as exc:  # noqa: BLE001 - one bad file must not stop the rest
        print(f"  ! could not read {path.name}: {exc}")
        return None
    for raw in sheets:
        df = _table_with_header(raw)
        if df is None:
            continue
        df = df[~df["inc_type"].astype(str).str.startswith("#") & df["inc_type"].notna()]
        df = df.rename(columns=INCIDENT_COLS)
        df = df.loc[:, ~df.columns.duplicated()]
        df = df[[c for c in INCIDENT_OUT if c in df.columns]].copy()
        df["source_file"] = path.name
        df["incident_date"] = parse_dates(df["incident_date_raw"])
        return df
    print(f"  ! skipped {path.name}: no INC_TYPE header found")
    return None


def parse_dates(raw: pd.Series) -> pd.Series:
    """Dates differ per file: d-m-y, m/d/y, ISO, 2-digit years and Excel serials,
    and one file can switch order part-way (the January to August 2026 file is
    m/d/y for its first 290 rows and d/m/y after). A date that can be read both
    ways takes the order of the nearest row, in file order, whose order is
    certain (one part above 12); a tie goes to the row before. A file with no
    certain row is read as d/m/y. Same rule as apps/api/src/seed/incident-files.ts."""
    text = raw.astype(str).str.strip().str.replace(r" 00:00:00$", "", regex=True).tolist()
    parts = [re.fullmatch(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})", v) for v in text]
    certain = [None if m is None else "dmy" if int(m[1]) > 12 else "mdy" if int(m[2]) > 12 else None for m in parts]
    before, last = [], None
    for i, c in enumerate(certain):
        if c:
            last = i
        before.append(last)
    after, last = [None] * len(certain), None
    for i in range(len(certain) - 1, -1, -1):
        if certain[i]:
            last = i
        after[i] = last

    def one(i: int):
        v, m = text[i], parts[i]
        if re.fullmatch(r"\d{5}(\.0+)?", v):
            return pd.Timestamp(EXCEL_EPOCH) + pd.Timedelta(days=int(float(v)))
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
            return pd.to_datetime(v, errors="coerce")
        if not m:
            return pd.NaT
        a, b, y = int(m[1]), int(m[2]), int(m[3])
        y = y + 2000 if y < 100 else y
        order = certain[i]
        if order is None:
            b4, af = before[i], after[i]
            pick = af if b4 is None else b4 if af is None else b4 if i - b4 <= af - i else af
            order = "dmy" if pick is None else certain[pick]
        d, mo = (a, b) if order == "dmy" else (b, a)
        try:
            return pd.Timestamp(year=y, month=mo, day=d)
        except ValueError:
            return pd.NaT

    dates = pd.Series([one(i) for i in range(len(text))], index=raw.index)
    return pd.to_datetime(dates, errors="coerce").dt.date


INCIDENT_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


def incident_file_end(name: str) -> tuple[int, int] | None:
    """(year, last month covered) for a file's name; a name with no end month covers the whole year."""
    year = re.search(r"20\d\d", name)
    if not year:
        return None
    m = re.search(r"-to-(?:\d{1,2}-)?([a-z]+)-(\d{4})\.", name.lower())
    month = INCIDENT_MONTHS.index(m[1][:3]) + 1 if m and m[1][:3] in INCIDENT_MONTHS else 12
    return int(year[0]), month


def snapshot_files(names: list[str]) -> set[str]:
    """OCHA republishes the running year as a longer file (January to May, then January
    to August). The longer file repeats and revises the shorter one, so only the file that
    reaches furthest into each year is kept; loading both counts each incident twice."""
    best: dict[int, tuple[int, str]] = {}
    kept: set[str] = set()
    for name in set(names):
        end = incident_file_end(name)
        if end is None:
            kept.add(name)
            continue
        year, month = end
        if year not in best or (month, name) > best[year]:
            best[year] = (month, name)
    return kept | {name for _, name in best.values()}


def build_incidents() -> None:
    """One table of OCHA natural-disaster incident records, 2012 to latest."""
    frames = []
    for folder in sorted(INCIDENT_DIR.glob("*incidents*")):
        files = sorted(folder.iterdir())
        csv_stems = {f.stem for f in files if f.suffix == ".csv"}
        for f in files:
            if f.suffix == ".csv" or (f.suffix == ".xlsx" and f.stem not in csv_stems):
                df = read_incident_file(f)
                if df is not None:
                    frames.append(df)
    df = pd.concat(frames, ignore_index=True)
    keep = snapshot_files(df["source_file"].unique().tolist())
    replaced = sorted(set(df["source_file"]) - keep)
    if replaced:
        print(f"  incidents: left out {len(df[~df['source_file'].isin(keep)]):,} rows from files a longer one replaces: {', '.join(replaced)}")
    df = df[df["source_file"].isin(keep)].copy()
    for col in ("killed", "injured", "families_affected", "individuals_affected",
                "houses_damaged", "houses_destroyed"):
        if col in df.columns:
            df[col] = df[col].map(to_int)
    df["year"] = pd.to_datetime(df["incident_date"], errors="coerce").dt.year.astype("Int64")
    file_year = df["source_file"].str.extract(r"(20\d\d)")[0].astype("Int64")
    df["date_check"] = "ok"
    df.loc[df["incident_date"].isna(), "date_check"] = "unparsed"
    df.loc[df["year"].notna() & (df["year"] != file_year), "date_check"] = "year_differs_from_file"
    df["hazard"] = df["hazard_type_raw"].map(hazard_code)
    df["province_pcode"] = df["province_code_raw"].map(lambda v: f"AF{int(float(v)):02d}" if to_int(v) is not None else None)
    df["district_pcode_pre_2026"] = df["district_code_raw"].map(lambda v: f"AF{int(float(v)):04d}" if to_int(v) is not None else None)
    before = len(df)
    key = [c for c in df.columns if c not in ("source_file", "date_check")]
    df = df.drop_duplicates(subset=key)  # overlapping yearly / year-to-date files
    print(f"  incidents: {before:,} rows read, {before - len(df):,} duplicates dropped")
    write(df.sort_values(["incident_date", "province_pcode"], na_position="last"), "disaster_incidents_2012_to_now.csv")


# ---------------------------------------------------------------- FTS
def _objects(flow: dict, side: str, kind: str) -> list[dict]:
    return [o for o in flow.get(side, []) if o.get("type") == kind]


def build_fts() -> None:
    """Funding flows to Afghanistan (OCHA FTS), one row per flow version, USD as integers."""
    rows, seen = [], set()
    for path in sorted(FTS_DIR.glob("fts_flows_afg_*.json")):
        for flow in json.loads(path.read_text()):
            key = (flow.get("id"), flow.get("versionId"))
            if key in seen:
                continue
            seen.add(key)
            src = _objects(flow, "sourceObjects", "Organization")
            dst = _objects(flow, "destinationObjects", "Organization")
            sectors = _objects(flow, "destinationObjects", "GlobalCluster")
            plans = _objects(flow, "destinationObjects", "Plan")
            emergencies = _objects(flow, "destinationObjects", "Emergency")
            rows.append({
                "flow_id": flow.get("id"), "version": flow.get("versionId"),
                "date": (flow.get("date") or "")[:10], "status": flow.get("status"),
                "flow_type": flow.get("flowType"), "boundary": flow.get("boundary"),
                "amount_usd": to_int(flow.get("amountUSD")) or 0,
                "original_amount": to_int(flow.get("originalAmount")),
                "original_currency": flow.get("originalCurrency"),
                "donor": "; ".join(o["name"] for o in src),
                "donor_type": "; ".join(t for o in src for t in o.get("organizationTypes", [])),
                "recipient": "; ".join(o["name"] for o in dst),
                "recipient_type": "; ".join(t for o in dst for t in o.get("organizationTypes", [])),
                "sectors": "; ".join(o["name"] for o in sectors),
                "plan": "; ".join(o["name"] for o in plans),
                "emergency": "; ".join(o["name"] for o in emergencies),
                "description": (flow.get("description") or "").replace("\n", " ")[:500],
                "ref_code": flow.get("refCode"),
                "source_file": path.name,
            })
    write(pd.DataFrame(rows).sort_values("date"), "funding_flows_fts_2021_to_now.csv")


# ---------------------------------------------------------------- earthquakes
def build_earthquakes() -> None:
    rows = []
    for path in sorted(USGS_DIR.glob("*.geojson")):
        for feat in json.loads(path.read_text()).get("features", []):
            p, (lon, lat, depth) = feat["properties"], feat["geometry"]["coordinates"][:3]
            rows.append({
                "event_id": feat.get("id"),
                "time_utc": pd.to_datetime(p.get("time"), unit="ms", utc=True).isoformat(),
                "magnitude": p.get("mag"), "mag_type": p.get("magType"), "place": p.get("place"),
                "lat": lat, "lon": lon, "depth_km": depth, "alert": p.get("alert"),
                "felt_reports": p.get("felt"), "mmi": p.get("mmi"), "url": p.get("url"),
            })
    df = pd.DataFrame(rows).drop_duplicates("event_id")
    write(df.sort_values("time_utc", ascending=False), "earthquakes_usgs_m3plus.csv")


# ---------------------------------------------------------------- organisations (3W)
NAME_COLS = ("org_name", "#org+name")
ACRONYM_COLS = ("org_acronym", "#org+code", "#org")
TYPE_COLS = ("org_type", "#org+type")


def _first(cols: list[str], names: tuple[str, ...]) -> str | None:
    return next((n for n in names if n in cols), None)


def _pick(cols: list[str], needles: tuple[str, ...]) -> str | None:
    return next((c for n in needles for c in cols if n in c), None)


def _clean(value) -> str:
    text = str(value).strip() if value is not None else ""
    return "" if text.lower() in ("", "nan", "none") or text.startswith("#") else text


def build_organisations() -> None:
    """Seed registry of organisations named in OCHA 3W tables (2015 to latest),
    with acronym, type, sectors, provinces and the years they reported.
    Only tables with an org_name column are read (the List/Count sheets hold
    comma lists, not organisations). Spelling variants are NOT merged here:
    that is a manual review step listed in docs/DATA_COVERAGE.md."""
    seen: dict[str, dict] = {}
    tables = 0
    for path in sorted(THREE_W_DIR.rglob("*")):
        if path.suffix not in (".csv", ".xlsx") or "capacity" in path.name:
            continue
        try:
            sheets = ({"csv": pd.read_csv(path, dtype=str, encoding="utf-8-sig",
                                          encoding_errors="replace", on_bad_lines="skip")}
                      if path.suffix == ".csv" else pd.read_excel(path, sheet_name=None, dtype=str))
        except Exception as exc:  # noqa: BLE001
            print(f"  ! could not read {path.name}: {exc}")
            continue
        year_match = re.search(r"(20\d\d)", path.name) or re.search(r"(20\d\d)", path.parent.name)
        year = int(year_match[1]) if year_match else None
        for df in sheets.values():
            df.columns = [re.sub(r"\s+", "_", str(c).strip().lower()) for c in df.columns]
            cols = list(df.columns)
            name_col = _first(cols, NAME_COLS)
            if not name_col:
                continue
            tables += 1
            acr_col, type_col = _first(cols, ACRONYM_COLS), _first(cols, TYPE_COLS)
            sector_col = _pick(cols, ("cluster", "sector"))
            prov_col = _pick(cols, ("province", "prov_name", "admin1", "adm1_name"))
            for _, r in df.iterrows():
                name = _clean(r.get(name_col))
                acronym = _clean(r.get(acr_col)) if acr_col else ""
                # A cell with two or more commas is a list of names, unless the row carries one
                # acronym (HEALTHO and OMEED have commas in their registered names).
                is_list = name.count(",") >= 2 and (not acronym or "," in acronym)
                if not name or re.fullmatch(r"AF\d+|\d+", name) or is_list:
                    continue
                key = re.sub(r"[^a-z0-9]", "", name.lower())
                rec = seen.setdefault(key, {"name": name, "acronyms": set(), "types": set(),
                                            "sectors": set(), "provinces": set(), "years": set()})
                for col, field in ((acr_col, "acronyms"), (type_col, "types"),
                                   (sector_col, "sectors"), (prov_col, "provinces")):
                    v = _clean(r.get(col)) if col else ""
                    if v:
                        rec[field].add(v)
                if year:
                    rec["years"].add(year)
    rows = [{
        "organisation_name": r["name"], "acronym": "; ".join(sorted(r["acronyms"])),
        "organisation_type": "; ".join(sorted(r["types"])), "sectors": "; ".join(sorted(r["sectors"])),
        "provinces": "; ".join(sorted(r["provinces"])), "n_provinces": len(r["provinces"]),
        "first_year": min(r["years"]) if r["years"] else None,
        "last_year": max(r["years"]) if r["years"] else None,
        "source": "OCHA Afghanistan 3W (HDX)",
    } for r in seen.values()]
    print(f"  organisations: {tables} tables read")
    write(pd.DataFrame(rows).sort_values("organisation_name"), "organisations_seed_from_3w.csv")


# ---------------------------------------------------------------- needs (JIAF 2026)
JIAF_SECTORS = {"CCCM": "pin_cccm", "Education": "pin_education", "Shelter": "pin_shelter",
                "Food Security": "pin_food_security", "Health": "pin_health", "Nutrition": "pin_nutrition",
                "Protection": "pin_protection", "WASH": "pin_wash"}


def _header_row(raw: pd.DataFrame, first: str) -> int:
    return next(i for i in range(10) if str(raw.iloc[i, 0]).strip() == first)


def build_needs() -> None:
    """People in need and severity per district, Humanitarian Needs 2026 (JIAF workbook).
    Keeps the source's pre-2026 district P-codes; the seed maps them to the 2026 districts.
    PiN = the final column ("No Boundaries, >= targets"), whose total is the published 21.9 million."""
    raw = pd.read_excel(JIAF_XLSX, sheet_name="WS - 3.1 Overall PiN", header=None, dtype=object)
    h = _header_row(raw, "Admin 1")
    cols = [str(c).split("\n")[0].strip() for c in raw.iloc[h].tolist()]
    df = raw.iloc[h + 1:].copy()
    df.columns = cols
    df = df[df["Admin 2 P-Code"].astype(str).str.match(r"^AF\d{4}$")]
    pin_col = next(c for c in cols if c.startswith("PiN"))
    prelim_col = next(c for c in cols if c.startswith("Preliminary PiN"))
    sev_raw = pd.read_excel(JIAF_XLSX, sheet_name="WS - 3.2 Intersectoral Severity", header=None, dtype=object)
    hs = _header_row(sev_raw, "Admin 1")
    scols = [str(c).split("\n")[0].strip() for c in sev_raw.iloc[hs].tolist()]
    sev = sev_raw.iloc[hs + 1:].copy()
    sev.columns = scols
    sev = sev[sev["Admin 2 P-Code"].astype(str).str.match(r"^AF\d{4}$")].set_index("Admin 2 P-Code")
    rows = []
    for _, r in df.iterrows():
        code = str(r["Admin 2 P-Code"]).strip()
        s = sev.loc[code] if code in sev.index else None
        row = {
            "district_pcode_pre_2026": code, "district_name": str(r["Admin 2"]).strip(),
            "province_pcode": str(r["Admin 1 P-Code"]).strip(), "population_2026": to_int(r["Population"]),
            "pin": to_int(r[pin_col]), "pin_preliminary": to_int(r[prelim_col]),
            "severity": to_int(s["Final Severity"]) if s is not None else to_int(r["Severity"]),
        }
        for src, dst in JIAF_SECTORS.items():
            row[dst] = to_int(r[src])
            row[dst.replace("pin_", "severity_")] = to_int(s[src]) if s is not None and src in s.index else None
        row["source"] = "Afghanistan JIAF 2026 (OCHA, HDX), sheet WS - 3.1 / 3.2"
        rows.append(row)
    out = pd.DataFrame(rows)
    dups = out["district_pcode_pre_2026"].duplicated().sum()
    print(f"  needs: {len(out)} districts, duplicates {dups}, PiN total {out['pin'].sum():,}")
    write(out.sort_values("district_pcode_pre_2026"), "needs_jiaf_2026_districts.csv")


# ---------------------------------------------------------------- presence (3W, 2024 onwards)
QUARTER_FROM_NAME = (("january-march", 1), ("april-june", 2), ("july-september", 3), ("october-december", 4))


def _quarter(name: str) -> str | None:
    year = re.search(r"(20\d\d)", name)
    q = next((n for k, n in QUARTER_FROM_NAME if k in name), None)
    return f"{year[1]}Q{q}" if year and q else None


def _org_key(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.lower())


def build_presence() -> None:
    """Which organisations reported operational presence in which district and sector,
    OCHA 3W, every quarter from 2024 Q1. One row per organisation, district code (as in the
    source, pre-2026 codes) and sector code, with the first and last quarter seen.
    The organisation is named as in organisations_seed_from_3w.csv so the seed can link it."""
    seed = pd.read_csv(OUT / "organisations_seed_from_3w.csv", dtype=str, keep_default_na=False)
    by_key = {_org_key(r["organisation_name"]): r for _, r in seed.iterrows()}
    agg: dict[tuple, dict] = {}
    files = 0
    unlinked: set[str] = set()
    for path in sorted(THREE_W_DIR.rglob("*operational-presence*.csv")):
        quarter = _quarter(path.name)
        if not quarter or quarter < "2024Q1":
            continue
        files += 1
        df = pd.read_csv(path, dtype=str, encoding="utf-8-sig", encoding_errors="replace", keep_default_na=False)
        df = df[~df["DIST_CODE"].str.startswith("#")]
        for _, r in df.iterrows():
            name, code, sector = _clean(r["ORG_NAME"]), r["DIST_CODE"].strip(), r["CLUSTER_SECTOR_CODE"].strip()
            if not name or not re.fullmatch(r"AF\d{4}", code) or not sector:
                continue
            org = by_key.get(_org_key(name))
            if org is None:
                unlinked.add(name)
                continue
            k = (org["organisation_name"], org["acronym"], code, sector)
            rec = agg.setdefault(k, {"quarters": set(), "district_name": r["DISTRICT"].strip()})
            rec["quarters"].add(quarter)
    rows = [{
        "organisation_name": k[0], "acronym": k[1], "district_code_in_source": k[2],
        "district_name_in_source": v["district_name"], "sector_code": k[3],
        "first_quarter": min(v["quarters"]), "last_quarter": max(v["quarters"]), "quarters": len(v["quarters"]),
        "source": "OCHA Afghanistan 3W operational presence (HDX)",
    } for k, v in agg.items()]
    print(f"  presence: {files} quarterly files, {len(rows):,} rows, {len(unlinked)} names not in the organisation seed")
    write(pd.DataFrame(rows).sort_values(["organisation_name", "district_code_in_source", "sector_code"]),
          "presence_3w_2024_to_now.csv")


# ---------------------------------------------------------------- facilities (OpenStreetMap)
def _gpkg_xy(blob: bytes) -> tuple[float, float] | None:
    """Point from a GeoPackage geometry: the WKB point itself, else the envelope centre."""
    if not blob or blob[:2] != b"GP":
        return None
    flags = blob[3]
    order = "<" if flags & 1 else ">"
    env = (flags >> 1) & 7
    env_len = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}.get(env, 0)
    wkb = blob[8 + env_len:]
    if len(wkb) >= 21:
        wo = "<" if wkb[0] == 1 else ">"
        if struct.unpack(wo + "I", wkb[1:5])[0] % 1000 == 1:
            return struct.unpack(wo + "dd", wkb[5:21])
    if env_len:
        minx, maxx, miny, maxy = struct.unpack(order + "dddd", blob[8:40])
        return ((minx + maxx) / 2, (miny + maxy) / 2)
    return None


HEALTH_CATEGORY = {"hospital": "hospital", "clinic": "clinic", "doctors": "clinic", "doctor": "clinic",
                   "birthing_centre": "clinic", "rehabilitation": "clinic", "pharmacy": "pharmacy"}
EDUCATION_CATEGORY = {"school": "school", "kindergarten": "school", "university": "higher", "college": "higher"}


def _read_gpkg(zip_path: Path, member: str, table: str, cols: str) -> list[tuple]:
    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "data.gpkg"
        with zipfile.ZipFile(zip_path) as z:
            target.write_bytes(z.read(member))
        con = sqlite3.connect(f"file:{target}?mode=ro", uri=True)
        try:
            return con.execute(f'SELECT id, {cols}, geom FROM "{table}"').fetchall()
        finally:
            con.close()


def build_facilities() -> None:
    """Health facilities and schools mapped in OpenStreetMap (HOT export, 2026-11-02 snapshot).
    One row per mapped site with a category and a point; no names. The seed counts them per
    district. A school or hospital is often mapped as several buildings, each tagged on its own,
    so features of the same category within SITE_METRES of each other are merged into one site
    (the `features` column says how many were merged). OpenStreetMap is incomplete in
    Afghanistan: these are mapped sites, not a census of facilities."""
    rows = []
    for _id, amenity, healthcare, building, geom in _read_gpkg(OSM_HEALTH_ZIP, "health_facilities.gpkg", "health_facilities", "amenity, healthcare, building"):
        cat = HEALTH_CATEGORY.get(healthcare or "") or HEALTH_CATEGORY.get(amenity or "") or ("hospital" if building == "hospital" else "other")
        xy = _gpkg_xy(geom)
        if xy:
            rows.append({"kind": "health", "category": cat, "osm_id": _id, "lon": round(xy[0], 5), "lat": round(xy[1], 5)})
    for _id, amenity, building, geom in _read_gpkg(OSM_EDUCATION_ZIP, "education_facilities.gpkg", "education_facilities", "amenity, building"):
        cat = EDUCATION_CATEGORY.get(amenity or "") or EDUCATION_CATEGORY.get(building or "")
        if not cat:
            continue  # place of worship, library, unlabelled buildings
        xy = _gpkg_xy(geom)
        if xy:
            rows.append({"kind": "education", "category": cat, "osm_id": _id, "lon": round(xy[0], 5), "lat": round(xy[1], 5)})
    df = pd.DataFrame(rows).drop_duplicates(["kind", "osm_id"])
    features = len(df)
    df = _merge_sites(df)
    df["source"] = "OpenStreetMap via HOT export (ODbL), snapshot 2026-11-02"
    print(f"  facilities: {features} features -> {len(df)} sites:", df.groupby(["kind", "category"]).size().to_dict())
    write(df.sort_values(["kind", "category", "osm_id"]), "facilities_osm_points.csv")


SITE_METRES = 50


def _merge_sites(df: pd.DataFrame) -> pd.DataFrame:
    """Merge features of the same kind and category that lie within SITE_METRES of each other
    (single linkage). Each site keeps the point of its first feature by OSM id."""
    out = []
    for (kind, category), g in df.sort_values("osm_id").groupby(["kind", "category"], sort=True):
        pts = list(g[["osm_id", "lon", "lat"]].itertuples(index=False, name=None))
        parent = list(range(len(pts)))

        def find(i: int) -> int:
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        cells: dict[tuple[int, int], list[int]] = {}
        for i, (_, lon, lat) in enumerate(pts):
            cells.setdefault((int(lon * 1000), int(lat * 1000)), []).append(i)
        for i, (_, lon, lat) in enumerate(pts):
            cx, cy = int(lon * 1000), int(lat * 1000)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for j in cells.get((cx + dx, cy + dy), []):
                        if j <= i:
                            continue
                        ex = (pts[j][1] - lon) * 111_320 * math.cos(math.radians(lat))
                        ey = (pts[j][2] - lat) * 110_540
                        if math.hypot(ex, ey) <= SITE_METRES:
                            parent[find(i)] = find(j)
        sites: dict[int, list[int]] = {}
        for i in range(len(pts)):
            sites.setdefault(find(i), []).append(i)
        for members in sites.values():
            first = pts[min(members)]
            out.append({"kind": kind, "category": category, "osm_id": first[0], "lon": first[1], "lat": first[2], "features": len(members)})
    return pd.DataFrame(out)


# ---------------------------------------------------------------- UNOSAT damage points
def _read_dbf(b: bytes) -> list[dict]:
    n = struct.unpack("<I", b[4:8])[0]
    hlen, rlen = struct.unpack("<HH", b[8:12])
    fields, off = [], 32
    while b[off] != 0x0D:
        fields.append((b[off:off + 11].split(b"\0")[0].decode("latin1"), b[off + 16]))
        off += 32
    out = []
    for i in range(n):
        rec = b[hlen + i * rlen: hlen + (i + 1) * rlen]
        if rec[:1] == b"*":
            continue
        pos, row = 1, {}
        for name, ln in fields:
            row[name] = rec[pos:pos + ln].decode("utf-8", "replace").replace("\x00", "").strip()
            pos += ln
        out.append(row)
    return out


def _read_shp_points(b: bytes) -> list[tuple[float, float]]:
    if struct.unpack("<i", b[32:36])[0] != 1:
        raise ValueError("not a point shapefile")
    pts, off = [], 100
    while off < len(b):
        length = struct.unpack(">i", b[off + 4:off + 8])[0] * 2
        x, y = struct.unpack("<dd", b[off + 12:off + 28])
        pts.append((x, y))
        off += 8 + length
    return pts


UNOSAT_SENSORS = {"JILIN": "Jilin-1", "NS": "NewSat", "WV02": "WorldView-2", "WV03": "WorldView-3", "PHR": "Pleiades"}
UNOSAT_AREAS = {"Gyan_Pakteka": "Gyan", "Spera": "Spera", "SperaDistrict": "Spera district", "TaniDistrict": "Tani district",
                "Goshta": "Goshta", "Jalalabad": "Jalalabad", "Banghlan": "Baghlan city", "Burka": "Burka district"}
UNOSAT_NUMERIC_CLASS = {"1": "destroyed", "2": "severe", "3": "moderate", "4": "possible", "13": "damaged"}


def _unosat_class(row: dict) -> str | None:
    if "Main_Dmg" in row:
        text = row["Main_Dmg"].lower()
        return "possible" if text.startswith("possible") else "damaged" if text.startswith("damage") else None
    return UNOSAT_NUMERIC_CLASS.get(row.get("Main_Damag", ""))


def build_unosat() -> None:
    """Building damage points from UNOSAT satellite analyses (2022 Paktika/Khost earthquake,
    2024 Baghlan floods, 2025 Nangarhar earthquake). One row per damaged structure with the
    analysis it came from. Analyses of the same area on different days overlap: never add
    them up. Roads, shelters and flood extents are not read."""
    rows, seen = [], set()
    for zp in UNOSAT_ZIPS:
        digest = zp.read_bytes()
        if digest in seen:
            continue
        seen.add(digest)
        with zipfile.ZipFile(zp) as z:
            names = z.namelist()
            for shp in sorted(n for n in names if n.endswith(".shp")):
                stem = Path(shp).stem
                if not re.search(r"Damaged?Structures?|BuildingDamageAssessment|AffectedStructure", stem):
                    continue
                m = re.match(r"([A-Z0-9]+?)(?:_NewSat)?_?(\d{8})_[A-Za-z]+_(.+)$", stem)
                if not m:
                    raise ValueError(f"unexpected layer name {stem}")
                sensor_key, date, area_key = m[1], m[2], m[3]
                dbf = _read_dbf(z.read(shp[:-4] + ".dbf"))
                pts = _read_shp_points(z.read(shp))
                if len(dbf) != len(pts):
                    raise ValueError(f"{stem}: {len(dbf)} records, {len(pts)} points")
                event = Path(zp.name).stem.split("_")[0]
                for rec, (x, y) in zip(dbf, pts):
                    cls = _unosat_class(rec)
                    if cls is None:
                        continue
                    rows.append({
                        "event_code": event, "analysis": stem, "area": UNOSAT_AREAS.get(area_key, area_key),
                        "sensor": UNOSAT_SENSORS.get(sensor_key, sensor_key),
                        "image_date": f"{date[:4]}-{date[4:6]}-{date[6:]}", "damage_class": cls,
                        "lon": round(x, 5), "lat": round(y, 5),
                    })
    df = pd.DataFrame(rows)
    df["source"] = "UNITAR-UNOSAT damage assessment (HDX)"
    print("  unosat:", df.groupby(["event_code", "analysis"]).size().to_dict())
    write(df.sort_values(["event_code", "analysis", "damage_class", "lon", "lat"]), "unosat_damage_points.csv")


BUILDERS = {
    "admin": build_admin, "population": build_population, "incidents": build_incidents,
    "fts": build_fts, "earthquakes": build_earthquakes, "organisations": build_organisations,
    "needs": build_needs, "presence": build_presence, "facilities": build_facilities, "unosat": build_unosat,
}

if __name__ == "__main__":
    wanted = sys.argv[1:] or list(BUILDERS)
    for name in wanted:
        print(f"[{name}]")
        BUILDERS[name]()
