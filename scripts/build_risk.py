#!/usr/bin/env python3
"""District and national risk tables for data/processed/ (2026-11-21).

    python3 -I scripts/build_risk.py

Reads, as data only:
  data/06_hazards/hazard_zones/afghanistan---risk-assessment-indicators/AFG_ADM2_*.csv
      HeiGIT risk assessment indicators on the 401 districts (CC BY-SA). Only counts of people
      are kept, so the seed can move them to the 457 districts like other counts and work the
      shares out again: a share cannot be split or added up.
  data/06_hazards/hazard_zones/hdx-hapi-national-risk/hdx_hapi_national_risk_global.csv
      INFORM Risk for Afghanistan (national only), as HDX HAPI publishes it (CC BY).

Writes:
  risk_districts_heigit.csv  pcode_pre2026, measure, value
  risk_national.csv          dataset, measure, value, reference_from, reference_to

The CLIMADA per-district figures need PostGIS: scripts/build_geo.py risk.
"""
from __future__ import annotations

import argparse
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "processed"
HEIGIT = DATA / "06_hazards/hazard_zones/afghanistan---risk-assessment-indicators"
INFORM = DATA / "06_hazards/hazard_zones/hdx-hapi-national-risk/hdx_hapi_national_risk_global.csv"

# measure -> (file, column). All are counts of people from HeiGIT's own population layer.
HEIGIT_MEASURES = {
    "population": ("AFG_ADM2_demographics.csv", "total_pop"),
    "children_u15": ("AFG_ADM2_demographics.csv", "pop_u15"),
    "children_u15_flood_rp100": ("AFG_ADM2_flood_exposure.csv", "RP100_pop_u15_30cm"),
    "rural_population": ("AFG_ADM2_rural_population.csv", "total_pop_rural"),
    "rural_near_road": ("AFG_ADM2_rai.csv", "rural_access_total_pop"),
    "population_hospital_1h": ("AFG_ADM2_access.csv", "access_pop_hospitals_1h"),
}
INFORM_MEASURES = ["risk_class", "global_rank", "overall_risk", "hazard_exposure_risk", "vulnerability_risk", "coping_capacity_risk"]
EXPECTED_OLD_DISTRICTS = 401


def read(path: Path) -> list[dict]:
    with path.open(newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def whole(value: str, where: str) -> int:
    v = float(value)
    if v < 0 or v != int(v):
        raise SystemExit(f"risk: {where} is not a whole number of people: {value}")
    return int(v)


def build_heigit() -> list[dict]:
    by_file: dict[str, dict[str, dict]] = {}
    for file, _ in HEIGIT_MEASURES.values():
        if file not in by_file:
            rows = read(HEIGIT / file)
            keyed = {r["ADM2_PCODE"].strip(): r for r in rows}
            if len(keyed) != len(rows) or len(keyed) != EXPECTED_OLD_DISTRICTS:
                raise SystemExit(f"risk: {file} has {len(rows)} rows, {len(keyed)} districts (expected {EXPECTED_OLD_DISTRICTS})")
            by_file[file] = keyed
    pcodes = sorted(next(iter(by_file.values())))
    if any(sorted(k) != pcodes for k in by_file.values()):
        raise SystemExit("risk: HeiGIT files list different districts")
    out = []
    for pcode in pcodes:
        for measure, (file, col) in HEIGIT_MEASURES.items():
            out.append({"pcode_pre2026": pcode, "measure": measure, "value": whole(by_file[file][pcode][col], f"{file} {pcode} {col}")})
    # HeiGIT's own Rural Access Index is the near-road share of rural people: check it is ours too.
    rai = by_file["AFG_ADM2_rai.csv"]
    off = 0
    for pcode in pcodes:
        near, rural = float(rai[pcode]["rural_access_total_pop"]), float(by_file["AFG_ADM2_rural_population.csv"][pcode]["total_pop_rural"])
        if rural > 0 and abs(100 * near / rural - float(rai[pcode]["RAI_total_pop"])) > 0.1:
            off += 1
    print(f"  HeiGIT: {len(pcodes)} districts x {len(HEIGIT_MEASURES)} counts; Rural Access Index differs from near-road / rural people by > 0.1 point in {off} districts")
    for measure in HEIGIT_MEASURES:
        print(f"    {measure}: {sum(r['value'] for r in out if r['measure'] == measure):,}")
    return out


def build_inform() -> list[dict]:
    rows = [r for r in read(INFORM) if r["location_code"].strip() == "AFG"]
    distinct = {tuple(r[m] for m in INFORM_MEASURES + ["reference_period_start", "reference_period_end"]) for r in rows}
    if len(distinct) != 1:
        raise SystemExit(f"risk: expected one INFORM row for Afghanistan, found {len(distinct)} different ones")
    r = rows[0]
    out = [{"dataset": "inform", "measure": m, "value": r[m], "reference_from": r["reference_period_start"][:10], "reference_to": r["reference_period_end"][:10]}
           for m in INFORM_MEASURES]
    print(f"  INFORM: {len(rows)} identical row(s) for AFG: " + ", ".join(f"{m} {r[m]}" for m in INFORM_MEASURES))
    return out


def write(rows: list[dict], name: str, columns: list[str]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with (OUT / name).open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=columns)
        w.writeheader()
        w.writerows(rows)
    print(f"  wrote data/processed/{name} ({len(rows):,} rows)")


def main() -> None:
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    write(build_heigit(), "risk_districts_heigit.csv", ["pcode_pre2026", "measure", "value"])
    write(build_inform(), "risk_national.csv", ["dataset", "measure", "value", "reference_from", "reference_to"])


if __name__ == "__main__":
    main()
