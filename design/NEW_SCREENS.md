# New and changed screens (build phase)

Updated as boards land. Source files: `design/canvas/<file>`.

Every person, organisation, phone number, delivery and figure on the boards is invented sample data. Where a board names a real organisation or survey (for example as an assessment method), it does not describe anything that organisation did.

Multi-frame boards (two or more phone screens on one board) show each screen at 390 × 844 with a caption above it. Build each frame as its own screen or state.

Status: **complete** (19 Nov 2026). This repository holds the boards of the website and the shared parts; the boards of the two phone apps are not part of it. Every board was rendered in headless Chromium and checked by eye. Generator scripts for the new boards are in `design/canvas/_generators`.

## Read this first: decisions that apply everywhere

1. **Sign-in is always two steps: password, then a 6-digit code sent by email.** There is no SMS and no password-less sign-in. W07 now shows email and password only. The code step and "Forgot password" are on W20.
2. **Entry reference format: `RL-25-NNNNNN`** (two-digit year, six digits), for example RL-25-004812 and RL-25-004838. Every board now uses this format.
3. **"Overall % delivered" and "overall % missing" for a district or village** = the average of the per-item percentages across grid items with need > 0. It is not weighted by quantity, because blankets (4 per family) would otherwise drown out the other items. Example: Noorgal is 58% missing overall and 37% delivered. The contract's `GridRow.missingPct` says "weighted by need"; follow this rule instead.
4. **Noorgal villages are one shared dataset.** W03 and W09 now use the same villages.

   | Village | Families hit | Tents missing | Food missing |
   |---|---|---|---|
   | Noorgal centre | 1,180 | 520 | 210 |
   | Sayedergad | 760 | 560 | 260 |
   | Wetran | 610 | 540 | 250 |
   | Mazar Dara (AF1514-0012) | 540 | 300 | 150 |
   | Wadir | 310 | 285 | 140 |
   | Shalatak | 240 | 220 | 95 |
   | Kandi | 85 | 62 | 30 |
   | 8 smaller places | 826 | 520 | 252 |

   Sums: 4,551 families, 3,007 tents missing and 1,387 food missing, matching `sample_data.txt` for Noorgal.
5. **Tents in Noorgal by organisation.**

   | Organisation | Delivered | Still promised |
   |---|---|---|
   | Hindu Kush Relief Committee | 1,073 | 80 |
   | Global Shelter Partners | 300 | 91 |
   | Total | 1,373 | 171 |
6. **Organisation types in the join form** now match the contract `OrgType`: National NGO, International NGO, UN agency, Red Cross / Red Crescent, Government body, Private sector. The join form also has "Choose a password" and "Provinces you work in", as `/auth/join` requires.
7. **Unit costs (W05).** When an item has no cost, show "Not set yet" and leave it out of the total; "+ cash" in the total marks the item that has no cost. The costs on W05 are illustrative drafts.

## Contract gaps found while designing

Until these are decided, build the UI and send only the fields the contract has.

| Gap | Where it shows | Suggested addition |
|---|---|---|
| People-reached breakdown | W10 and the phone apps | `DistributionInput.reached: { families, women?, men?, girls?, boys?, femaleHeadedFamilies?, peopleWithDisabilities? }` |
| Assessment access and method | W14 and the phone apps | `AssessmentInput.access: 'truck'\|'small_car'\|'on_foot'\|'cut_off'`, `method: 'observed'\|'elder_or_shura'\|'phone'\|'walk_through'` |
| Village code shown to users | W09, W10 and the phone apps | `PlaceRef.code` (e.g. AF1514-0012), nullable until the OCHA gazetteer arrives |
| Organisation members and invites | W21 | `GET /org/members`, `POST /org/invitations`, `PATCH /org/members/{id}` (role, deactivate), `DELETE /org/invitations/{id}` |
| Withdrawing a distribution | W24 | `POST /distributions/{id}/withdraw { reason }`, which sets a new status `withdrawn`; the public view keeps the row struck through |
| Coordinator correction proposals ("Coordinator says 600") | The phone apps | `DistributionPrivate.proposedCorrection: { field, from, to, by, note } \| null` and `POST /distributions/{id}/accept-correction` |
| Second active emergency "Eastern flash floods" | W01, W26 | The seed should include it as active: 622 families, 112 homes destroyed, 7 killed (OCHA incident data, 15 Jul – 12 Sep 2025). The boards say "since 17 Aug, day 26" and "8 provinces" (W01, W26); use the seed's start date if it differs |
| Job title separate from access role | W07, W21 | `User.jobTitle: string\|null`. W07 "Your role" and W21 "Job title" are job titles; access is the contract `Role` (member or org_admin), shown as "Member" and "Organisation admin" |
| Signed-in devices | W21 | `GET /me/sessions` → `{ id, client: 'web'\|'ios'\|'android', device, place?, lastUsedAt, current }[]`, `DELETE /me/sessions/{id}`, `POST /me/sessions/revoke-others` |
| Notification email settings | W19 | `GET /me/notification-settings`, `PUT` the same: `{ [kind]: 'immediate'\|'daily'\|'off' }` for kinds `correction_requested`, `pledge_due`, `level_changed`, `gap_changed`, `member_changed`. Sign-in codes are always sent |
| Mark all notifications read | W19 | `POST /notifications/read` with `{ all: true }` |
| Wrong-code pause | W20 and the phone apps | Contract: after 5 wrong codes the challenge dies. The boards say sign-in pauses for 15 minutes. Either keep the contract (copy becomes "Sign in again") or add a 15-minute lock per account |
| Past disasters with figures only | W26 | Seed the 2023 Herat earthquakes and the May 2024 north floods as `closed` emergencies with figures and no deliveries, or add `GET /incidents?major=true`. Figures on W26 come from `disaster_incidents_2012_to_now.csv` |
| Organisation stats per emergency | W27 | `GET /emergencies/{slug}/organisations` also returns `familiesReached`, `levelMix` and `lastEntryAt` |
| Search hit figures | W18 | `GET /search` place and district hits include `{ families, topGap: { itemCode, missing } }` so results can show "540 families · 300 tents missing" without a second call |
| Receipt as PDF | W24 | `GET /distributions/{id}/receipt.pdf` (own org or coordinator) |

## Boards

| File | Platform | What it shows | Linked from | Notes for the builder | Status |
|---|---|---|---|---|---|
| W07-SignIn | Web | Sign-in form without the inline code step; join form has password, provinces and contract org types | header "Organisation sign in" | Continue → W20 (code). Forgot password → W20. Send request → W20 "pending" | changed |
| W01 | Web | Global Shelter Partners' promise is 100 tents in Chawkay (the same as W02) | | | changed |
| W03 | Web | Villages table uses the shared dataset (8 rows) | | | changed |
| W04 | Web | Placeholders replaced with values: since 2009, coordination@hkrc.example, registration no. 4127 | | | changed |
| W05 | Web | Unit costs: 5 illustrative draft values; cash "Not set yet" | | Rule 8 above | changed |
| W06 | Web | API list and example match the contract paths and the `Cell` fields; formats are CSV, JSON and GeoJSON | | | changed |
| W09 | Web | Villages and other organisations match W03 | | | changed |
| W15 | Web | Reference RL-25-000287 | | | changed |
| W18-Search | Web | Results for "mazar" grouped as places, emergencies, organisations; nothing-found state; header dropdown while typing | header search | `GET /search?q=`. Dropdown after 2 letters; arrows, Enter, Escape | new |
| W19-Notifications | Web | Notifications by day with unread, kind stripe and action button; email settings per kind; empty state | side menu "Notifications" (count 5) | `GET /notifications`, `POST /notifications/read`. Settings need the contract additions above | new |
| W20-Account-Access | Web | 4 panels: code step; forgot password; choose a new password; organisation pending | W07 | Panels have anchors `#code`, `#forgot`, `#reset`, `#pending` | new |
| W21-AccountSettings | Web | Profile; password and signed-in devices; members list (member view) with an admin-only invite block | user block at the foot of the side menu | Members section is read-only for `member`; the invite block and row menu show only for `org_admin`. The last admin cannot be removed | new |
| W22-States | Web | Demo-data bar; offline bar; 404; 500 with request id; 4 empty states; grid and list loading skeletons | every web page | Skeletons show after 300 ms; no spinners. The demo bar follows `GET /meta` `demoData` | new |
| W23-PhoneWidth | Web | W01, W02 and W03 at 390 px, plus the rules for small screens | | Below 760 px the coverage grid shows one item at a time with item chips (`?item=tent`); same colour scale as desktop | new |
| W24-DistributionDetail | Web | Private view of RL-25-004812: coordinator correction request (450 → 400); items; details; evidence (photos, signed list); how the public sees it; history; withdraw with a public reason | W12 rows, W19, W15 | Withdraw needs the contract addition above. Photos and the signed list are never public | new |
| W25-GapMap | Web | Full gap map with emergency picker, item chips, "share missing / families without" switch, legend, the same data as a list, and the selected district panel (Noorgal) | header "Gap map", W02 "Open full map" | Map colours use the mean-of-items rule (decision 4). Every map has a list equivalent for screen readers | new |
| W26-Emergencies | Web | Active emergencies with top gaps; closed and past disasters with real OCHA figures; no-results state | header "Emergencies" | `GET /emergencies?status=`. Herat 2023 and north floods 2024 figures are real (OCHA incidents); Laghman flash flood is illustrative | new |
| W27-Organisations | Web | Organisations reporting on ReliefLedger with proof level and families reached; organisations in OCHA 3W but not reporting, with real names from the 3W seed | header "Organisations" | `GET /organisations?status=listed` for the second list. 3W counts: 560 organisations, 192 active in Kunar, Nangarhar or Laghman since 2025 | new |
| PublicHeader | Web part | Links now go to W26, W25 and W27; search has a label | all public pages | | changed |
| WorkspaceNav | Web part | Notifications item (count 5); the user block opens W21 | all workspace pages | | changed |
| Main | Overview | "Every screen" lists the new boards | | | changed |

## Context from public data (added 21 Nov 2026, no new board)

These sections show reference data loaded by `seed:reference` (see `docs/DATA_VERIFICATION.md`). They have no board of their own; they reuse the Coverage-grid language of W03 and W04: Geist, ink text, a 1 px ink rule on top of each list, thin grey row rules, no cards, no shadows, no new colours. Every block names its source and date in a `note` line under it. When the API does not send a block (older API, data not loaded), the section is left out; it never shows an error.

| Page | Section | What it shows | Data | Rules |
|---|---|---|---|---|
| District profile (`/districts/{pcode}`) | Humanitarian needs 2026 | Left column of a new pair, under "Baseline". Rows like the baseline list: people in need (with the share of the 2027 population as the note), severity as a phase ("Phase 4, extreme"), then one row per sector with people in need and its phase | `DistrictProfile.needs` | Source line: "Afghanistan Humanitarian Needs 2026, JIAF workbook (OCHA, HDX), published 19 Feb 2026". A split or merged district says so, with the pre-2026 codes: "Figure for pre-2026 district AF2109, shared out by 2027 population" or "Pre-2026 districts AF2113 and AF2116 added up". Phases 4 and 5 in `--orange-text`; no coloured backgrounds |
| District profile | Health facilities and schools mapped | Right column of the same pair. Rows: hospitals, clinics and health posts, pharmacies, other health places, schools, universities and colleges | `DistrictProfile.facilities` | Always says "mapped in OpenStreetMap" and that it is not a full count. Zero shows as "0", not a dash. Source line: "OpenStreetMap contributors (ODbL), snapshot 2 Nov 2026" |
| District profile | Organisations active here | Full-width section after the pair. Ruled list: organisation name (link to its profile), sectors, "last reported Apr–Jun 2026". The first 12 show; the rest open under "Show all N organisations" (`<details>`, no script) | `DistrictProfile.presence` | Caption: "OCHA 3W operational presence, Jan–Mar 2024 to Apr–Jun 2026 · N organisations". When the reported district is now split: note "Reported for the pre-2026 district, which now covers more than one district". Empty: "No organisation reported presence here to OCHA since 2024." |
| Organisation profile (`/organisations/{slug}`) | Where OCHA 3W lists them | Section after "Families reached per day / Where they work". Ruled rows, one per province: province name, then its districts (links) and the sectors reported there, and the last quarter | `OrgProfile.presence` | Caption: "N districts in M provinces · last reported Apr–Jun 2026". Note: "What the organisation reported to OCHA (3W). It is not a ledger record." Left out when `presence` is null |
| Emergency (`/emergencies/{slug}`) | Satellite damage (UNOSAT) | Section before "Latest entries in the ledger". One table row per analysis: image date, area, sensor, destroyed, severe, moderate, possible, damaged (degree not given); districts listed under the area name | `EmergencyDetail.satelliteDamage` | Note: "Each row is one satellite image of one area. Analyses of the same area on different days overlap: do not add them up." Source link to the HDX page per row. Left out when the list is empty |
| Emergency | Ledger note for emergencies from public records | When `demo` is false and nothing was delivered or promised: a `callout` under the key figures: "ReliefLedger has no delivery or promise records for this emergency. Figures are the OCHA incident records; the grid shows need only." | `EmergencyDetail.demo`, `totals` | The footer line "Deliveries in this view are illustrative" now shows only when the emergency itself is demo data (`demo`), not whenever the site is in demo mode |
| Emergency, district in an emergency | Villages: model estimate | Table of places by estimated people: place (link), district, people, share of the district, buildings, satellite damage when matched. The emergency page shows the largest places with "Show more"; the district page lists them all. On the emergency map, each listed place is an ink ring sized by the square root of its people (no fill colour) | `GET /emergencies/{slug}/villages` | The heading and every row say "model estimate, not a count". Method paragraph and sources (WorldPop 2026, COD-PS 2027, OpenStreetMap, UNOSAT) with year and licence under the table. Under 5 shows "under 5". Rings are listed in the map's text alternative and can be hidden with the "Layers on the map" toggles (`aria-pressed`) |
| Emergency | Flood and mudflow areas (UNOSAT) | Section after "Satellite damage". Table: image date, place with its districts, flood water or mudflow, satellite, area km², area the image covered. On the map: the outlines in water cyan `#0096C7` (teal `#0E7C86` until 22 Nov 2026) at 55% opacity, drawn over the district shades and under the labels, with a legend line and a layer toggle | `EmergencyDetail.floodExtents`, `GET /emergencies/{slug}/flood-extents.geojson` | Cyan is not one of the gap colours (orange missing, blue delivered, hatch promised). Note: one row per image and place; layers of one place on different days overlap, do not add them up; areas are UNOSAT's own and the drawing is simplified; only the places UNOSAT mapped are shown; licence CC BY-SA, derived tables carry the same licence. Left out when there are none |
| `/displacement` (new page) | Displacement | Breadcrumb from Open data. Districts ranked by the newest IOM round, sort pills (links, `aria-current`) for came back from abroad, displaced people who arrived, returned home; each with the latest year and the whole period; 50 per page with "Next 50". Then: every IOM round added up; IDMC per year with the three largest disaster hazards; border crossings per year and per crossing; sources | `GET /displacement`, `GET /displacement/districts` | Tables in ink. Since 22 Nov 2026 the page opens with the whole-country map in the jade displacement scale, the district table sorts and filters in place, and IDMC and the border crossings have small charts (see "Update 22 Nov 2026" below). A boxed note at the top: other organisations' figures on their own geography and method, never added to need, delivered or promised. Under 5 shows "under 5" |
| `/displacement/{pcode}`, district profile | Displacement (IOM) | Every IOM round for the district as a small table (kind of movement × year, total in bold), with how IOM's district became this one. The district profile shows the newest round and links to the rest | `GET /displacement/districts/{pcode}` | Same note; method and source list with licences under the tables |
| `/risk` (new page) | Risk | Breadcrumb from Open data. "The whole country": INFORM Risk (national only), and the country shares from HeiGIT and CLIMADA. "Districts": sort pills for children in flood areas, their share, area flooded 2000–2018, strongest past shaking, lowest rural road access, lowest hospital access; one table with every measure; 50 per page. "Sources and method", with the hazard sources looked at and not shown and why | `GET /risk`, `GET /risk/districts` | No gap colours. Tables in ink; since 22 Nov 2026 the page opens with the whole-country map in the magenta risk scale and the district table sorts and filters in place (see "Update 22 Nov 2026" below). Boxed note: context, kept apart from the emergencies and the gap figures. INFORM is labelled national and never shown per district. "None seen" for districts with no flooded point |
| `/risk/{pcode}`, district profile | Hazard and risk | A table: measure, this district, whole country, with the source under each measure; how HeiGIT's district became this one; INFORM for the country in one sentence; sources with licences | `GET /risk/districts/{pcode}` | Same note. The district profile shows the compact version and links to `/risk/{pcode}` and to the ranking |

**Navigation (21 Nov 2026).** `/displacement` and `/risk` are not in the main menu. The menu keeps its 5 links and the phone menu stays short at 390 px. Both pages are reference context, not daily tasks, and each is reached where it is needed: from "Open data" (a "Context pages" list and the sources table), from each district profile (compact sections linking to the full view), from each district in an emergency ("About this district: profile · displacement · hazard and risk") and from the emergency page footer. In the menu, both pages mark "Open data" as the current section.

**Update 22 Nov 2026: interactive map, data and motion.** The owner asked for Risk and Displacement in the main menu, interactive data, motion, and an interactive Afghanistan map.

- *Menu.* Seven links: Emergencies, Gap map, Risk, Displacement, Organisations, Funding, Open data (`src/lib/nav.ts`, shared by the header and the phone menu). Each page marks its own link. From 1280 px one header row; from 761 to 1279 px the links take a second row; below 761 px the phone menu.
- *Whole-country map* (`components/maps/CountryMap.tsx`). All 457 districts, on `/risk` (risk measures and people in need), `/displacement` (IOM measures and people in need) and `/map?view=country` (every measure, opening on the gap of the active emergencies). A measure menu, a legend that follows it, a tip with name, province and value on hover, a district panel (every figure, links to the district, risk and displacement pages and to the emergency) on click, a search box for districts and provinces, zoom and pan (MapLibre, two fingers or Ctrl and the wheel), and the state in the URL (`?measure=&district=&province=`). The ranked list under the map is the text equivalent and the keyboard route. Five classes per measure: fixed limits for shares and shaking, otherwise the 20/40/60/80 % quantiles of the districts above zero, rounded to two significant digits; road and hospital access are darker where fewer people reach them.
- *Tables.* District tables on `/risk` and `/displacement`, the village table on the emergency page and the downloads on `/data` sort by any column head, filter by name and province (district for villages) and show more in place; the state is in the URL, and without JavaScript the heads are links and the filter a form.
- *Charts.* IDMC new displacements per year (columns, conflict and disasters stacked, a tip per year on hover or keyboard focus, the table kept under it); border crossings per year and per crossing point (bars with the figures written out).
- *Motion.* Sections below the screen fade up as they scroll in; bars grow from their start; headline figures on the emergency page count up when they first scroll into view (never when already on screen); the map flies to a chosen district or province; tips and the panel fade in. Nothing moves with "reduce motion".
- *Colours.* A brighter set (`src/lib/palette.ts`, the same values as the tokens in `globals.css`); the table with every old and new value is in `apps/web/SCREENS.md`. Risk is magenta, displacement jade, people in need ink, flood areas water cyan: none of them is the orange of missing aid or the blue of delivered.
