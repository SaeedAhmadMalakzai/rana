# processed: clean, app-ready tables

Built from the raw folders by `python3 -I scripts/build_processed.py` (or one table: `… build_processed.py incidents`). Never edit these by hand: fix the script and rebuild.

## Licences

These tables are **not** under the repository's MIT licence. Each one is made from a public source and stays under that publisher's licence, named in the tables below. If you reuse a file, credit its publisher and follow its licence. Two kinds of licence ask for more than credit:

- **ODbL** (OpenStreetMap): a table made from the data must be shared under ODbL too. Credit "© OpenStreetMap contributors".
- **CC BY-SA** (UNOSAT, HeiGIT): a table made from the data must carry the same licence.

The licences were read on the publishers' pages and on HDX in November 2026; `docs/DATA_VERIFICATION.md` has the detail and the checks for each source.

## Tables

| Table | Rows | From | Publisher's licence |
|---|---|---|---|
| `admin_provinces.csv` | 34 | OCHA COD-AB v04 | CC BY-IGO |
| `admin_districts.csv` | 457 | OCHA COD-AB v04, with district centre points and old P-codes | CC BY-IGO |
| `population_districts_2027.csv` | 457 | OCHA COD-PS 2027 estimate | CC BY-IGO |
| `population_districts_2026_households.csv` | 401 | OCHA COD-PS 2026 (households, female-headed, disability) | CC BY |
| `disaster_incidents_2012_to_now.csv` | 6,948 | OCHA incident files, dates normalised, hazard coded, duplicates removed | CC BY (CC BY-IGO for 2017 and 2018) |
| `earthquakes_usgs_m3plus.csv` | 10,365 | USGS catalogue | Public domain |
| `funding_flows_fts_2021_to_now.csv` | 5,540 | OCHA FTS, one row per flow, USD as whole dollars | FTS terms: free use with credit |
| `organisations_seed_from_3w.csv` | 562 | OCHA 3W 2015–2026; names not merged across spellings (the seed merges near-duplicates) | CC BY and CC BY-IGO (varies by quarter) |
| `needs_jiaf_2026_districts.csv` | 401 | JIAF 2026 workbook (OCHA): people in need and severity, overall and per sector, pre-2026 district codes | CC BY |
| `presence_3w_2024_to_now.csv` | 28,731 | OCHA 3W operational presence 2024 Q1 to 2026 Q2: organisation, district code as in the source, sector, first and last quarter | CC BY and CC BY-IGO |
| `facilities_osm_points.csv` | 2,772 | OpenStreetMap health and education facilities (HOT export, 2 Nov 2026), one row per site: features of one category within 50 m merged; no names | ODbL, © OpenStreetMap contributors |
| `unosat_damage_points.csv` | 3,412 | UNITAR-UNOSAT damaged structures: Khost–Paktika 2022, Baghlan 2024, Jalalabad 2025; one row per structure with its damage class | CC BY-SA |

Added on 2026-11-21 by other scripts (each needs the dev database container for PostGIS work in a throw-away `relief_ledger_staging` database, except `build_displacement.py` and `build_risk.py`). Counts and checks: `docs/DATA_VERIFICATION.md`, "Datasets added later on 21 November 2026".

| Table | Rows | From | Publisher's licence |
|---|---|---|---|
| `village_estimates.csv` | 3,523 | `build_geo.py villages`: per OpenStreetMap place, WorldPop 2026 people (100 m) and OSM buildings in the place's area, with the district's own grid and building totals for scaling; no building or grid rows | ODbL (OpenStreetMap places and buildings); WorldPop: CC BY 4.0 |
| `village_damage_unosat.csv` | 65 | `build_geo.py villages`: UNITAR-UNOSAT damaged and destroyed structures counted per place and analysis; no points | CC BY-SA |
| `flood_extents_unosat.csv` | 8 | `build_geo.py floods`: UNITAR-UNOSAT flood and mudflow layers of May 2024 (Baghlan, Burka), outlines simplified and valid at 5 decimals, with UNOSAT's own areas | CC BY-SA |
| `risk_districts_climada.csv` | 457 | `build_geo.py risk`: CLIMADA (ETH Zürich) flood points (distinct, 2000–2018) and earthquake shaking points (1905–2017) counted per 2027 district | CC BY |
| `displacement_districts_iom.csv` | 27,239 | `build_displacement.py`: IOM DTM baseline and climate vulnerability rounds, people per pre-2026 district, category and period | CC BY 4.0 |
| `displacement_national.csv` | 629 | `build_displacement.py`: IOM DTM flow monitoring at the border crossings (520 rows) and the IDMC national series (109 rows) | IDMC: CC BY-IGO. IOM flow monitoring: IOM DTM terms of use, not an open licence (see below) |
| `risk_districts_heigit.csv` | 2,406 | `build_risk.py`: HeiGIT risk assessment indicators, 6 counts of people for each of 401 pre-2026 districts | CC BY-SA |
| `risk_national.csv` | 6 | `build_risk.py`: INFORM Risk 2025 for Afghanistan (via HDX HAPI), national only | CC BY |

**IOM flow monitoring.** HDX lists this dataset's licence as "Other". IOM's terms for DTM material (dtm.iom.int/terms-and-conditions, read on 4 Dec 2026) allow non-commercial use with the credit "International Organization for Migration (IOM), [month, year], Displacement Tracking Matrix (DTM)", and ask for IOM's written permission before the material is redistributed. Ask IOM before you republish these rows.

WorldPop: Bondarenko M. et al., constrained estimates of the total number of people per grid square, 2015–2030, R2025A v1, WorldPop, University of Southampton (DOI 10.5258/SOTON/WP00839).
