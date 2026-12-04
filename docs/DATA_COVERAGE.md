# ReliefLedger: data coverage

State on 21 November 2026 (checks: `docs/DATA_VERIFICATION.md`). The detailed map is `data/00_catalog/data_requirements.csv`; this page is the short version.

## What we have

| Need | Status | Where |
|---|---|---|
| Provinces and districts with P-codes (34 / 457, COD-AB v04, June 2026) | have | `data/processed/admin_*.csv` |
| Population per district, by sex, age, urban/rural (2027 estimate) | have | `data/processed/population_districts_2027.csv` |
| Households, female-headed households, disability, under-5, elderly (2026) | have, old district codes | `data/processed/population_districts_2026_households.csv` |
| Population grids for village estimates (WorldPop 100 m, Kontur, GHSL) | have | `data/02_population` |
| Disaster history by district 2012 to Aug 2026 (6,948 records since 29 Nov 2026; 7,156 before, when 2026 was counted twice) | have | `data/processed/disaster_incidents_2012_to_now.csv` |
| Earthquake catalogue since 1900 (10,365 events M3+) and live APIs | have | `data/processed/earthquakes_usgs_m3plus.csv` |
| GDACS alerts since 2000, GLIDE numbers, EM-DAT, IDMC | have | `data/06_hazards/historical_events` |
| Hazard and risk layers (CLIMADA, GEM, GAR15, INFORM, drought, winter) | have | `data/06_hazards` |
| UNOSAT damage maps (2022 Paktika/Khost quakes, 2025 Jalalabad, 2024 Baghlan/Takhar mudflows) | have; damaged structures loaded per district (9 analyses) | `data/processed/unosat_damage_points.csv` |
| Health facilities, schools, roads, waterways, airports, markets, food prices | have; health facilities and schools loaded as counts per district | `data/05_infrastructure`, `data/processed/facilities_osm_points.csv` |
| Organisations seen in OCHA 3W 2015–2026 (562 names) and where they reported presence since 2024 | have; near-duplicates merged at load | `data/processed/organisations_seed_from_3w.csv`, `presence_3w_2024_to_now.csv` |
| Funding flows 2021–2026 (5,540 FTS flows) plus CERF, CBPF, IATI | have | `data/processed/funding_flows_fts_2021_to_now.csv` |
| People in need, severity, WoAA 2026, REACH HSM, DHS indicators | have; JIAF 2026 people in need and severity loaded per district | `data/08_needs_and_vulnerability`, `data/processed/needs_jiaf_2026_districts.csv` |

Totals: 370 files logged (0.73 GB), plus USGS, GDACS and FTS API pulls. Most of the size (buildings, roads, population grids) is not loaded yet; see `docs/DATA_VERIFICATION.md`. Every file is logged with its size and SHA-256 in `data/00_catalog/downloaded_files.csv`.

## What is partial

1. **Villages.** There is no public village list with official P-codes. OpenStreetMap names only a few places per district (Noorgal has 4). Ask OCHA or IOM for the settlement gazetteer.
2. **Old and new district codes.** The 2026 boundaries have 457 districts, but most older data uses the earlier 401. The seed maps old codes with `apps/api/src/seed/crosswalk.ts` (shares split districts by 2027 population). The split itself is an estimate until OCHA publishes figures for the new districts.
3. **2025–2026 incident rows have district names but no codes.** The seed matches them by name ("Nurgal" ↔ "Noorgal", "Sar Kani" ↔ "Sarkani"); 2 rows without a district name stay unmatched.
4. **Organisation names.** The 3W seed lists each spelling separately. Merging variants and adding registration numbers needs the Ministry of Economy NGO register and the ACBAR member list.
5. **Buildings.** OSM buildings are downloaded. Google Open Buildings and Microsoft footprints are much more complete but large: load them straight into PostGIS later.
6. **Item catalogue.** There are 13 draft items. Pashto and Dari names are still empty, and the clusters have not yet approved the need rules.

## What does not exist publicly (ReliefLedger creates it)

- **Deliveries by item, quantity and village.** This is the core ledger. Clusters hold some of it in ReportHub or ActivityInfo; ask them for exports to seed it.
- **Promises (pipeline).** These come in through the Pledge screen.
- **Unit costs per item.** Needed for the funder view. Ask the ES-NFI cluster, FSAC and the Cash and Voucher Working Group (CVWG).

## Needs an account, a partner or a manual step

| What | Action |
|---|---|
| ReliefWeb API | Apply for an approved appname |
| Sphere Handbook PDF | Download by hand from spherestandards.org (the site blocks scripts) |
| OurAirports list | Download again later (its certificate had expired on 19 Nov 2026); airports are also in the OSM data |
| OCHA 3W July–September 2015 | The HDX file links return 404; ask OCHA or skip |
| UNOSAT Eshkamesh mudflow 2024 | Only published as an Esri geodatabase; convert by hand to load it |
| District-level community feedback (Awaaz) | Data-sharing agreement |
| INSO security data | Membership |
| ANDMA damage figures in real time | Data-sharing agreement |

## Refresh

```bash
python3 scripts/build_hdx_catalog.py           # re-list HDX
python3 scripts/download_hdx.py                # download new or changed files from the manifest
python3 scripts/download_other_sources.py      # USGS, GDACS, FTS
python3 -I scripts/build_processed.py          # rebuild the clean tables
```
