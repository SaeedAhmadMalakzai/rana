# ReliefLedger: data verification

Checked on 21 November 2026. Each dataset was compared with the file it came from: row counts, codes, totals, date ranges and duplicates. Then 10 rows per dataset were picked at random (fixed seed 20261121) and looked up in a database freshly seeded from the current files. The API tests repeat the main totals on every run (`apps/api/test/reference-context.e2e-spec.ts`, `test/reference.e2e-spec.ts`).

## Update, 22 November 2026: public records only

The live database no longer holds any demo data. Read the sections below with these changes in mind:

- **Removed:** all 15 demo and test accounts, the 9 invented organisations, 321 deliveries, 154 promises, 18 assessments and the figures built from them, 17 demo villages, test uploads, and the demo clock (the site now uses the real date).
- **"Eastern flash floods 2025" is gone.** It grouped unrelated OCHA flood records from 15 July to 12 September 2025 (the demo's "today") into one emergency. It has no GLIDE number and was never a declared event. The incident records themselves stay in the disaster history.
- **Kunar–Nangarhar earthquake 2025 is now a public-record emergency**, loaded by `seed:reference` like the other five: closed (28 February 2026, six months after it began), figures = the OCHA incident records for Kunar, Nangarhar and Laghman on 31 August and 1 September 2025 (17 districts, 8,573 families, 1,986 killed, 6,340 homes destroyed, 2,227 damaged; equal to the earlier figures row by row).
- **Item unit costs are empty.** The earlier ones (tent USD 190, food basket USD 68 and so on) were demo values, not cluster figures. The need rules per item remain and are stated on the site.
- **Funding links for Kunar are a keyword match** ("earthquake" in the FTS description, 31 August 2025 to 31 August 2026, excluding flows that name Herat, Balkh, Samangan or Mazar): 87 flows. A grant after the 3 November 2025 northern earthquake that only says "earthquake" is counted too; the funding page says so.
- **Reported death tolls are named next to the records.** The OCHA incident records are lower than the totals reported at the time: Paktika and Khost 2022, 373 in the records against 1,036 reported by the Ministry of Public Health by 26 June 2022 (OCHA situation reports); Herat 2023, 1,377 against about 1,480 (OCHA and WHO, 20 October 2023); Kunar–Nangarhar 2025, 1,986 against 2,205 reported by the de facto authorities by 4 September 2025 (ReliefWeb). The site shows the records and says so in each description; the reported totals were checked on ReliefWeb on 22 November 2026.
- **The 2022 incident records count families, not people.** The Paktika and Khost page shows families affected and says people were not counted, instead of "0 people".
- **Closing dates of public-record emergencies are a convention** (six months after the start unless a date was already set), so the site does not print them as a period.
- **Checked again on 22 November:** `seed:reference` was re-run on the live database and changed nothing in the reference tables (same row counts and totals for organisations, incidents, funding flows, 3W presence, displacement, risk, needs, villages, earthquakes, population). Kunar's 17 district rows equal the OCHA incident sums; the four earthquake epicentres and magnitudes equal the USGS catalogue rows.

## Short answer

- **Is the data confirmed?** The public reference data matches its sources. Every row count and total below checks out, and 168 of 168 random rows matched the database (110 before, then 58 for the four datasets added later on 21 November: village estimates, displacement, flood areas and risk). The weak points are listed under "Known problems"; none of them changes a published total.
- **What is not real.** Deliveries, promises, assessments and organisation activity in the two demo emergencies (Kunar–Nangarhar earthquake 2025, eastern flash floods 2025) are illustrative. Everything else on the site comes from a public source named on the page.
- **How much was downloaded.** 370 files are logged in `data/00_catalog/downloaded_files.csv` (4 of them failed downloads), 0.73 GB in total (727 MB in `data/`, 16 MB of API pulls in `raw_api/`). It is less than 1 GB.
- **Was all of it loaded?** No. Most of the bulk is building footprints (203 MB), roads (110 MB), population grids (84 MB) and older 3W files, which are kept for later features. On 21 November these were added to the database: people in need and severity per district, health facilities and schools per district, OCHA 3W presence per district, UNOSAT satellite damage, and five past emergencies from public records. The full list of what is still not loaded is at the end.

## Real and illustrative data

| What | Real or illustrative | Where it comes from |
|---|---|---|
| Provinces, districts, boundaries, district centres | Real | OCHA COD-AB 2026 |
| Population, households, female-headed households, disability, children under 5 | Real | OCHA COD-PS 2027 and 2026 |
| Disaster history per district 2012 to 2026 | Real | OCHA natural disaster incident files |
| Earthquakes, GDACS alerts | Real | USGS, GDACS |
| Funding flows | Real | OCHA FTS |
| Organisation names, types, provinces | Real | OCHA 3W 2015 to 2026 |
| People in need and severity 2026 (new) | Real | JIAF 2026 workbook, OCHA |
| Health facilities and schools per district (new) | Real, but incomplete | OpenStreetMap, HOT export |
| Organisations present per district (new) | Real | OCHA 3W 2024 Q1 to 2026 Q2 |
| Satellite damage (new) | Real | UNITAR-UNOSAT |
| Paktika–Khost earthquake 2022, Herat earthquakes 2023, northern floods 2024, northern earthquake 2025, late-March floods 2026 | Real emergencies with an empty ledger: incident figures from OCHA, no deliveries or promises | OCHA incidents, GLIDE, USGS, GDACS, FTS |
| Kunar–Nangarhar earthquake 2025: affected families, deaths, homes | Real (OCHA incident records, 31 Aug to 12 Sep 2025) | OCHA |
| Kunar–Nangarhar earthquake 2025 and eastern flash floods 2025: deliveries, promises, assessments, organisation activity, the 8 demo organisations and their people, demo villages | Illustrative | `seed:demo` |
| Records made through the app while testing | Neither: development records | People testing the dev site |

On the dev database on 21 November: 320 demo deliveries and 1 made through the app; 153 demo promises and 1 made through the app (both on 21 November, inside the demo Kunar emergency); 18 demo assessments. Herat 2023 and the 2024 floods were demo emergencies with no records; the next `seed:reference` marks them real.

The site-wide "Demo data" bar stays while any demo emergency exists. The footer line "Deliveries in this view are illustrative" now shows only on a demo emergency.

## Datasets already in the database

### Boundaries (OCHA COD-AB 2026)

| | |
|---|---|
| Source | `data/01_admin_boundaries`, COD-AB v04, June 2026 |
| Licence | CC BY-IGO |
| Rows in source | 34 provinces, 457 districts |
| Rows loaded | 34, 457 |
| Checks passed | Codes unique; every geometry valid; total area 641,926 km²; 427 district centres from the COD-AB, 30 computed inside the shape; 10 of 10 random districts equal (name, province, area, old code) |
| Checks failed | None |
| Notes | Each 2026 district carries the code of the pre-2026 district it came from. 400 old codes are used; 44 old districts were split into 101 new ones. See "401 to 457 districts" below |

### Population 2027 (OCHA COD-PS)

| | |
|---|---|
| Source | `population_districts_2027.csv` |
| Licence | CC BY-IGO (COD-PS 2027 estimate, July 2026) |
| Rows in source | 457 |
| Rows loaded | 457 |
| Checks passed | Total 50,489,104 in the source, the processed file and the database; 10 of 10 random districts equal on population, rural, urban and children |
| Checks failed | None |

### Households 2026 (OCHA COD-PS)

| | |
|---|---|
| Source | `population_districts_2026_households.csv` (pre-2026 districts) |
| Licence | CC BY |
| Rows in source | 401 old districts, 6,942,237 households |
| Rows loaded | 457 districts, 7,212,736 households |
| Checks passed | Each district = its old district's households × (2027 population ÷ old 2026 population); 10 of 10 random districts equal to that formula |
| Checks failed | None |
| Notes | The total is higher than the source because it is scaled to the 2027 population. Old AF2116 (Sharak-e-Hayratan, 1,936 households) is not lost: see "AF2116" below |

### Disaster incidents 2012 to 2026 (OCHA)

| | |
|---|---|
| Source | 16 yearly incident files, `disaster_incidents_2012_to_now.csv` |
| Licence | CC BY (CC BY-IGO for 2017 and 2018) |
| Rows in source | 7,156 after dropping rows repeated across overlapping yearly files |
| Rows loaded | 7,156 |
| Checks passed | Totals equal: killed 7,556; injured 12,691; families affected 388,466; homes destroyed 117,257; homes damaged 186,641. Dates 3 Jan 2012 to 4 Aug 2026. 10 of 10 random rows found with the same date, place and figures |
| Checks failed | None |
| Notes | 2 rows have no district name and match no district. 10 dates are impossible as month/day and are read as day/month (API-3). 153 groups of rows are identical inside one file; they are kept as separate reports |

**Update, 29 November 2026 (the table above is the 21 November state).** Two faults in how the files were read were found while adding the date view, and fixed in the seed, in `scripts/build_processed.py` and in the automatic refresh, which all use the same rules (`apps/api/src/seed/incident-files.ts`):

- **2026 was counted twice.** OCHA publishes the running year as a longer file each time ("January to May 2026", 208 rows, then "January to August 2026", 496 rows). Both were loaded, so the first five months of 2026 were in the record twice. Only the file that reaches furthest into each year is kept now: 15 files instead of 16, and 208 rows fewer.
- **One file mixes two date orders.** The "January to August 2026" file is month/day/year for its first 290 rows and day/month/year after. A date that reads both ways now takes the order of the nearest row whose order is certain (one part above 12). 67 rows changed date. This answers API-3.

| | |
|---|---|
| Rows loaded | 6,948 from 15 files (processed file, local database and the Vercel pilot database all agree) |
| Totals | killed 7,501; injured 12,541; families affected 378,276; homes destroyed 115,499; homes damaged 178,764 |
| Dates | 3 Jan 2012 to 3 Aug 2026 |
| Checked | Totals equal in the processed file and both databases. 10 of 10 random rows of the processed file found in the pilot database with the same date, district, figures and source file |
| Notes | 1 row matches no district. The losses of the Kunar earthquake (31 Aug 2025, 23:47 Kabul time) are dated 1 Sep 2025 by OCHA and are shown under that date |

### Earthquakes (USGS) and alerts (GDACS)

| | |
|---|---|
| Source | USGS catalogue M3+ (bounding box around Afghanistan); GDACS events since 2000 |
| Licence | USGS: public domain. GDACS: free use with credit |
| Rows in source | USGS 11,029 features, 10,365 distinct events; GDACS 59 |
| Rows loaded | 10,365; 59 |
| Checks passed | No duplicate event ids; dates 1902 to 17 Nov 2026; 10 of 10 random events equal |
| Checks failed | None |
| Notes | 4,326 events are outside Afghanistan (the box includes neighbours); the site only uses events near an emergency. Magnitude is stored to one decimal (5.09 shows as 5.1) |

### Funding flows (OCHA FTS)

| | |
|---|---|
| Source | 6 FTS files, `funding_flows_fts_2021_to_now.csv` |
| Licence | FTS terms (free use with credit) |
| Rows in source | 5,848 rows, 5,540 distinct flows |
| Rows loaded | 5,540 (the latest version of each flow) |
| Checks passed | Total USD 12,650,471,227 equal; 10 of 10 random flows equal on amount, donor and date |
| Checks failed | None |
| Notes | 34 negative corrections (USD −8.32 million) are kept, as FTS reports them. 97 flows are dated before 2021 but belong to plans in the files |

### Organisations (OCHA 3W 2015 to 2026)

| | |
|---|---|
| Source | OCHA 3W files 2015 to 2026, `organisations_seed_from_3w.csv` |
| Licence | CC BY and CC BY-IGO (varies by quarter) |
| Rows in source | 562 names (560 before 21 November) |
| Rows loaded | 561; 20 of them merged into another spelling and kept as aliases |
| Checks passed | 10 of 10 random names found as a name or an alias |
| Checks failed | None |
| Notes | 1 header-like row is skipped. 26 acronyms are shared by several names and 22 names appear with several acronyms; these stay separate until a coordinator merges them. Two names (HEALTHO, OMEED) were dropped before because their names contain commas; the rule now drops only real lists |

### Villages (OpenStreetMap)

| | |
|---|---|
| Source | HOT export of populated places |
| Licence | ODbL |
| Rows in source | 3,588 named places |
| Rows loaded | 3,523 |
| Checks passed | 384 of 457 districts have at least one place |
| Notes | 65 points lie more than about 1 km outside every district (across the border) and are left out. Coordinates are shown rounded to 2 decimals |

## Datasets added on 21 November 2026

### People in need and severity 2026 (JIAF)

| | |
|---|---|
| Source | `data/08_needs_and_vulnerability/afg-jiaf-humanitarian-needs-pin-and-severity/jiaf_afghanistan_2026.xlsx`, sheets "WS - 3.1 Overall PiN" and "WS - 3.2 Intersectoral Severity"; published 19 Feb 2026 |
| Licence | CC BY |
| Rows in source | 401 pre-2026 districts |
| Rows loaded | 457 districts × (overall + 7 sectors) in `district_needs`: 355 same district, 101 split from an old one, 1 merged (Kaldar) |
| Checks passed | No duplicate codes; all 401 codes map to a 2026 district. People in need: 21,889,298 in the database, equal to the sum of the rounded source rows (the workbook's own total is 21,889,283, published as 21.9 million). Severity: phase 3 in 300 districts, phase 4 in 86, phase 2 in 15. 10 of 10 random source districts equal (or add up to the source where split) |
| Checks failed | None |
| Notes | Split districts get their old district's figure shared by 2027 population; severity is copied. CCCM (camps) has no district figures. In 353 of 401 districts at least one sector figure is higher than the overall figure; the workbook reports it that way (sector figures exclude pockets of need, the overall figure is its final "PiN, No Boundaries" column). The page says so. Health shows 0 people in need in 47 districts, as in the source |

### Organisations present per district (OCHA 3W, 2024 Q1 to 2026 Q2)

| | |
|---|---|
| Source | 10 quarterly operational-presence files, 105,805 rows |
| Licence | CC BY and CC BY-IGO |
| Rows in source | 28,731 after grouping by organisation, old district and sector (first and last quarter kept) |
| Rows loaded | 31,384 in `org_presence`: 420 organisations in 457 districts; 8,098 rows marked "shared" because the old district is now split |
| Checks passed | Every organisation links to an existing organisation (no new duplicates); every sector code maps to one of 7 sectors; 10 of 10 random rows found with the same district, sector and quarters |
| Checks failed | None |
| Notes | The sector code `SLSC_OP` is shelter (Shelter and Non-Food Items), not livelihoods; fixed. A merged organisation's presence counts for the organisation it joined. This is what organisations reported to OCHA, not a ledger record |

### Health facilities and schools (OpenStreetMap)

| | |
|---|---|
| Source | HOT export of health and education facilities, snapshot 2 Nov 2026 |
| Licence | ODbL (© OpenStreetMap contributors) |
| Rows in source | 4,102 mapped features with a usable type |
| Rows loaded | 2,772 sites after merging; 2,728 counted in 321 districts (`district_facilities`) |
| Checks passed | 10 of 10 random sites counted in the district that contains them |
| Checks failed | First pass: schools were counted once per building. Fixed (see "Known problems") |
| Notes | A school or hospital is often mapped as several buildings. Features of the same type within 50 m of each other now count as one site (schools 3,202 → 2,015). 44 sites lie outside every district. OpenStreetMap is far from complete in Afghanistan: the page calls these "mapped", never a full count. No names or points are served, only counts per district |

### Satellite damage (UNITAR-UNOSAT)

| | |
|---|---|
| Source | 3 HDX packages: Khost–Paktika earthquake June 2022, Baghlan floods May 2024, Jalalabad earthquake September 2025 |
| Licence | CC BY-SA |
| Rows in source | 9 damage layers, 3,412 structures |
| Rows loaded | 3,412 structures as 17 rows (analysis × district) in `damage_assessments` |
| Checks passed | Totals equal per analysis; 10 of 10 random structures counted in their district |
| Checks failed | None |
| Notes | The six 2022 downloads are the same file (identical SHA-256), so they were read once. The five 2022 analyses cover overlapping areas on different days (Spera three times) and must not be added up; the page says so. The "Gyan" analysis has 141 structures just across the line in Spera; the Burka analysis has 19 in Eshkamesh. CC BY-SA means derived tables shared from these counts must carry the same licence |

### Past emergencies from public records

| Emergency | GLIDE / USGS | Dates | Districts | Funding flows matched |
|---|---|---|---|---|
| Paktika–Khost earthquake 2022 | EQ-2022-000232-AFG, us7000hj3u | 22 Jun to 5 Jul 2022 | 7 | 42 |
| Herat earthquakes 2023 | EQ-2023-000184-AFG | from 7 Oct 2023 | 9 | 23 |
| Northern floods 2024 | FL-2024-000068-AFG | from 9 May 2024 | 74 | 2 |
| Northern earthquake 2025 | EQ-2025-000202-AFG, us6000rl31 | 3 to 10 Nov 2025 | 19 | 0 |
| Late-March floods 2026 | FF-2026-000043-AFG | 26 Mar to 3 Apr 2026 | 139 | 0 |

All five are `demo: false` and closed. Their figures are the OCHA incident rows in their districts and dates. They have no deliveries or promises; the emergency page says "ReliefLedger has no delivery or promise records for this emergency". No funding was matched for 2025 and 2026 because FTS has no flow that names those events.

## Datasets added later on 21 November 2026

Checked on the dev database after `migrate` (0009 to 0012) and `seed:reference`, with a one-off script (not in the repo): it picks rows from each processed file with `random.Random(20261121)` and looks them up. Ledger tables were counted before and after each migration: 15 users, 570 organisations, 321 deliveries, 154 promises, unchanged.

### Village estimates (model): WorldPop 2026, OpenStreetMap buildings, UNOSAT

| | |
|---|---|
| Source | WorldPop 2026 population grid, 100 m (`afg_pop_2026_CN_100m_R2025A_v1.tif`); HOT OpenStreetMap building outlines (GeoPackage); OpenStreetMap places already in the database; UNOSAT damage points; COD-PS 2027 district totals |
| Licence | WorldPop: listed on HDX as "Other"; OpenStreetMap: ODbL; UNOSAT: CC BY-SA |
| Method | Each OpenStreetMap place gets the part of its district nearer to it than to any other place (`scripts/build_geo.py villages`, PostGIS in a throw-away database). Grid people and buildings are summed in that area and the people are scaled to the district's 2027 population. Labelled "model estimate, not a count" on every page and in the API |
| Rows in source | 3,523 OpenStreetMap places with a district |
| Rows loaded | 3,523 rows in `village_estimates` (384 districts; 73 districts have no mapped place), 65 rows in `village_damage` (3,344 UNOSAT structures) |
| Totals | People 46,779,068 (the 2027 population of the 384 districts with places); buildings 1,928,052 |
| Table size | `village_estimates` 1.3 MB, `village_damage` 64 kB (measured 21 Nov, 18:30 Kabul time; sizes move a little with each reseed, because a load replaces the rows) |
| Checks passed | 10 of 10 random places equal on grid people, buildings and area, and their people equal to grid people ÷ district grid people × district population (within 1 for rounding) |
| Checks failed | None |
| Notes | GHSL and Kontur grids were not used: one grid keeps one method, and WorldPop is the finest (100 m) and the only one for 2026. Raw buildings, grid cells and damage points stay out of the database. Village points are served at 2 decimals and only for confirmed places |

### Displacement (IOM DTM, IDMC)

| | |
|---|---|
| Source | IOM DTM baseline mobility assessment round 15 (district, April 2022) and round 16 (settlements summed to districts, September to December 2022); IOM climate vulnerability assessment rounds 1 to 3 (district, January 2025 to January 2026); IOM flow monitoring at 11 border crossings (10 January 2024 to 7 November 2026); IDMC national series 2008 to 2025 |
| Licence | IOM DTM rounds: CC BY 4.0; IOM flow monitoring: listed on HDX as "Other" (IOM DTM terms of use); IDMC: CC BY-IGO |
| Rows in source | 27,239 district figures on IOM's 401 districts; 629 national and border crossing rows (`scripts/build_displacement.py`) |
| Rows loaded | 31,047 rows in `displacement_district` (457 districts, through the 401-to-457 crosswalk), 629 in `displacement_national`, 7 in `displacement_datasets` |
| Totals | Equal for every round: r15 23,263,364; r16 37,447,358; climate r1 16,573,478; r2 17,971,132; r3 22,151,554 (all categories and periods added up, so a check total, not a number of people) |
| Table size | `displacement_district` 11 MB, `displacement_national` 248 kB, `displacement_datasets` 80 kB (measured 21 Nov, 18:30 Kabul time, after reseeds; 7.8 MB right after the first load) |
| Checks passed | 10 of 10 random district figures equal (split districts add up to IOM's figure); 10 of 10 random national and border rows equal |
| Checks failed | None |
| Notes | IOM's own geography and method: never added to the need, delivered or promised figures, and the pages say so. The IDMC "IDPs" series is conflict only (its 2018 figure, 371,779, is below the 2018 disaster sum alone); a test checks this. The IDMC event file (`afg_idmc_idu_events.csv`) downloaded empty (0 bytes) and was not used |

### Flood and mudflow areas (UNITAR-UNOSAT, May 2024)

| | |
|---|---|
| Source | `FL20240512AFG_SHP.zip` (UNOSAT water extent, Baghlan-e-Jadid, 14 May 2024): 8 layers, Pleiades 14 May and Sentinel-2 15 May 2024 |
| Licence | CC BY-SA; the page and the API say that derived tables carry the same licence |
| Method | `scripts/build_geo.py floods`: each layer is dumped into parts, parts under 1 ha are dropped from the drawing, the rest simplified at 50 m, made valid and put on a 5-decimal grid. The published area is UNOSAT's own `Area_m2` of the full outline. (The comment in migration 0011 says 25 m; the build uses 50 m. The migration is applied and checksummed, so the comment stays) |
| Rows loaded | 8 rows in `flood_extents`: 2 flood water, 2 mudflow, 4 analysis extents. The emergency page shows the 4 water and mudflow layers on the 2024 northern floods |
| Totals | Water 3.206 and 0.880 km² (Baghlan-e-Jadid city and south of it); mudflow 18.022 km² (Pleiades) and 58.480 km² (Sentinel-2), Burka. 1,788,434 source points in the Pleiades mudflow layer become 2,552 |
| Table size | `flood_extents` 264 kB (measured 21 Nov, 18:30 Kabul time); the GeoJSON the map loads is about 170 kB |
| Checks passed | 8 of 8 layers equal on kind, image date, area and districts; every outline valid |
| Checks failed | None |
| Notes | The Sentinel-2 mudflow parts add up to 65.0 km² against UNOSAT's 58.5 km², because parts overlap: the page uses UNOSAT's figure. The Eshkamesh mudflow package has only `FL20240512AFG_gdb.zip`, the same file (same SHA-256) as in the Baghlan package; its layer list has no separate Eshkamesh layer and there is no FileGDB reader here. The Burka mudflow layers do reach into Eshkamesh (AF1811) and Chal (AF1805), so part of that area is drawn; this is not a full Eshkamesh map |

### Risk (HeiGIT, CLIMADA, INFORM)

| | |
|---|---|
| Source | HeiGIT risk assessment indicators on the 401 districts (2026); CLIMADA flood points (Global Flood Database, 2000 to 2018) and earthquake points (historical events 1905 to 2017); INFORM Risk 2025 for Afghanistan via HDX HAPI |
| Licence | HeiGIT: CC BY-SA (derived tables carry the same licence); CLIMADA: CC BY; INFORM via HDX HAPI: CC BY |
| Method | HeiGIT counts of people (children under 15 in 1-in-100-year flood areas 30 cm deep or more, rural people within 2 km of an all-season road, people within one hour of a hospital, and the totals they are shares of) are moved to the 457 districts like other counts; shares are worked out from the moved counts. CLIMADA points are counted inside each 2026 district (`scripts/build_geo.py risk`): distinct flooded points × about 0.05 km², and the highest modelled shaking (MMI). INFORM is national only and never spread over districts |
| Rows in source | HeiGIT 401 districts × 6 counts (2,406 rows); CLIMADA 70,465 flood rows (55,526 distinct points) and 35,836 earthquake points; INFORM 1 row (6 measures) |
| Rows loaded | 4,570 rows in `risk_district` (2,742 HeiGIT, 914 flood, 914 earthquake), 6 in `risk_national`, 4 in `risk_datasets` |
| Totals | HeiGIT equal after the crosswalk: population 49,327,008; children under 15 20,192,846; in flood areas 1,504,782 (7.5%); rural 18,455,128, near a road 5,800,233; within an hour of a hospital 25,654,676. CLIMADA: 55,396 flooded points in 347 districts (130 fall outside every district, on the borders), about 2,896 km². INFORM: 7.8, class 5 (very high), rank 7 |
| Table size | `risk_district` 1.6 MB, `risk_datasets` 48 kB, `risk_national` 32 kB (measured 21 Nov, 18:30 Kabul time, after reseeds; 952 kB right after the first load) |
| Checks passed | 10 of 10 random HeiGIT rows equal (split districts add up to HeiGIT's figure); 10 of 10 random CLIMADA districts equal on flooded points, area and shaking; INFORM equal on all 6 measures. HeiGIT's own Rural Access Index equals near-road ÷ rural people in all 401 districts |
| Checks failed | None |
| Notes | CLIMADA lists some flood points up to 7 times within one province; each counts once here, so these areas are smaller than CLIMADA's own province sums (70,465 points). HeiGIT uses its own population layer (49.3 million), so its shares are HeiGIT's, not shares of the COD-PS 2027 population. In 10 of HeiGIT's districts the count within one hour of a hospital is above its own population (by up to 6.5%); the share shows as 100% there. Not used: GAR15, the drought indicator and the Nexus Risks Index (see "Downloaded but not loaded") |

## Known problems and what was done

| Problem | What was done |
|---|---|
| **AF2116.** The 2026 household file and JIAF use old code AF2116 (Sharak-e-Hayratan). No 2026 district names it as its old district, and the new AF2116 is a different district (Chahi, split from old Dawlat Abad AF2109) | Fixed in the reading, not in the data. The OSM point for Hairatan town (37.22 N, 67.42 E) lies inside 2026 Kaldar (AF2113), and Kaldar's 2027 population (56,152) is larger than old Kaldar (30,382) and Hayratan (13,555) together. So AF2116 is read as Kaldar: its people in need are added to Kaldar, and its households are counted through Kaldar's household size. Earlier notes said these households were "left out"; that was wrong |
| **401 to 457 districts.** Most sources still use the 401 old districts | The seed maps old codes through the COD-AB's own old-code column. Figures are shared by 2027 population (largest remainder, so parts add up exactly); severity is copied; 3W presence is copied to every part and marked "shared". Two traps are handled: codes AF2506 and AF2507 swapped between the lists, and the 3W gives Khulm the code AF2110 where the COD uses AF2008 |
| **Incident dates (API-3).** OCHA 2026 rows mix month/day and day/month | 10 dates that cannot be month/day are read as day/month. Dates that fit both ways stay as month/day; this cannot be checked without OCHA |
| **Incident district names.** A name like "Qaysar" fits two 2026 districts after a split | The match no longer depends on the order the database returns rows: it prefers the district that kept the old code, then the lowest code. 12 incidents moved from AF0808 to AF0803 for that reason; three re-seeds in a row now give identical results |
| **Organisation name variants.** 26 shared acronyms, 22 names with several acronyms, 20 near-duplicate spellings | Near-duplicates with no ledger records are merged and their spellings kept as aliases. 3W presence goes through the same rule, so it does not create new duplicates. The rest is left for a coordinator, who can see both spellings |
| **Facilities counted per building** | Merged into sites (50 m rule) in `scripts/build_processed.py`; the page note says so |
| **Sector people in need above the overall figure** | Shown as in the source, with a note under the figures |
| **Overlapping satellite analyses** | Shown one row per analysis, never summed |
| **Herat 2023 and the 2024 floods were demo emergencies** | Now real, closed, with an empty ledger. The demo seed no longer creates them |
| **Dev database restart, 21 November 13:09:49 UTC.** The first flood-area build asked PostGIS to repair and merge the full Burka mudflow outline (about 1.8 million points) in the throw-away staging database. The container (3.8 GB) ran out of memory and Postgres restarted all connections; it was accepting connections again at 13:09:53 UTC | About 4 seconds without the database for the dev and public test sites. Ledger counts were unchanged afterwards and the staging database was dropped. The build now only uses light point-by-point steps on full outlines and repairs only the simplified result (comment in `scripts/build_geo.py`); the rebuilt runs finished in 27 and 49 seconds without trouble |
| **Flood outlines invalid after rounding.** A repaired outline written at 5 decimals failed the `ST_IsValid` check on load | The build puts every point on the 5-decimal grid with `ST_ReducePrecision` and stops if any outline is not valid at that precision |

## Downloaded but not loaded

| What | Size | Why not |
|---|---|---|
| Building footprints (OSM) | 203 MB | Used only to count buildings per village (village estimates); single buildings are not stored |
| Roads, waterways, water points | 135 MB | No screen uses them yet |
| Population grids (GHSL, Kontur) | part of 84 MB | WorldPop 2026 (100 m) is used for the village estimates; one grid keeps one method |
| 3W files 2015 to 2023 (presence part) | part of 88 MB | Only organisation names are loaded from them; presence before 2024 is too old to show as "active" |
| IDMC event file (`afg_idmc_idu_events.csv`) | 0 bytes | Downloaded empty; IDMC's national series is loaded instead |
| Healthsites.io, HeiGIT facility counts | small | Overlap with the OSM facilities (HeiGIT also uses old codes) |
| Sehatmandi health facilities | small | Province level only |
| UNOSAT 2018 landslide (LS20180712AFG) | small | No emergency in the site to attach it to |
| UNOSAT Eshkamesh mudflow (`FL20240512AFG_gdb.zip`) | small | The same file as in the Baghlan package, Esri geodatabase only, no separate Eshkamesh layer, and no reader for it here; the Burka mudflow layers that reach into Eshkamesh are loaded |
| UNOSAT Baghlan flood shapefile, 4 analysis extents | — | Loaded, but not drawn: used only for the "image covered" column |
| GAR15 global exposure (UNDRR, 2015) | 2.3 MB | Its terms say it should not be used for local applications or life-saving decisions; HDX lists the licence as "Other". Owner decision |
| Combined Drought Indicator (OCHA, 2015 to 2025) | 6 MB | GeoTIFFs with classes 0 to 7 and no legend in the files or the HDX metadata here. The classes look like the European Drought Observatory scheme (0 none, 1 watch, 2 warning, 3 alert, 4 to 7 recovery or short-term deficits), but that is not confirmed. Owner decision |
| Nexus Risks Index (GCRI, 2025) | small | 100 national indicators, no district figures, and no source table behind each value |
| CLIMADA province summaries | small | Not needed: the point files give district figures directly |
| GEM exposure, OCHA districts affected by winter 2022 | small | Exposure model and a one-season list; no screen for them |
| REACH HSM, DHS, WoAA | 10 MB | Province or survey level, not district counts |
| FTS funding for the 2025 northern earthquake and the 2026 floods | — | No FTS flow names those events; nothing is guessed |
| GDACS FL-2026-000047 | — | The same March 2026 floods as FF-2026-000043 |
| OurAirports, 3W July to September 2015 | — | Download failed (expired certificate; 404) |

## Public-data rules

- Village points are served rounded to 2 decimals (about 1 km) and only for confirmed villages; counts under 5 of vulnerable groups are not published per delivery (`apps/api/src/ledger/views.ts`). This change does not touch either rule.
- The new tables hold counts per district only, so nothing below district level is added to the API. Facility and damage points stay in `data/processed` (5 decimals, as published by OpenStreetMap and UNOSAT) and are not served.
- No personal data: the new data has no names of people. 3W rows name organisations only.
- Later on 21 November: village points stay at 2 decimals and confirmed places only; displacement figures and HeiGIT counts of 1 to 4 people are not published (and are left out of totals and sort as 0); flood areas are served only as simplified outlines (5 decimals) of whole UNOSAT layers; no building, grid cell, damage or facility point is served.

## How to re-check

```bash
python3 -I scripts/build_processed.py needs presence facilities unosat   # rebuild the new tables
python3 -I scripts/build_geo.py villages     # village estimates (PostGIS, throw-away database)
python3 -I scripts/build_geo.py floods       # UNOSAT flood and mudflow outlines
python3 -I scripts/build_geo.py risk         # CLIMADA points per district
python3 -I scripts/build_displacement.py     # IOM DTM and IDMC
python3 -I scripts/build_risk.py             # HeiGIT counts and INFORM
pnpm --filter @relief-ledger/api seed:reference                         # prints source and loaded totals
pnpm --filter @relief-ledger/api test
```

The seed prints, for each table, rows read, rows loaded and what was left out (for example "needs 2026: 401 source districts → 457 districts, people in need 21889298 (source 21889298)").
