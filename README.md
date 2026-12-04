# Rana (رڼا)

A public record of disasters, needs and aid in Afghanistan, counted from public records: what struck, who was hit, what is needed, who delivered what, and what is still missing.

**Live site: https://relief-ledger-afghanistan.vercel.app**

Developed by [Saeed Malakzai](https://github.com/SaeedAhmadMalakzai). Independent, and not a government or United Nations website. Free to use, to run yourself and to build on (MIT licence for the code; the data keeps its publishers' licences).

Rana is Pashto for "light". The project began as "ReliefLedger Afghanistan", and the code and the API still carry that name (`relief-ledger`, `ReliefLedger`, `RL_…`).

![The home page: disasters recorded since 2012 and the latest emergency](docs/images/home.png)

![The map: people in need in each of the 457 districts](docs/images/map-people-in-need.png)

## What it does

- Shows every recorded disaster since 2012 (floods, earthquakes, cold), the people killed, the homes destroyed and the families affected, by district and by date.
- Works out what is missing after an emergency, per item and per district or village: **Gap = Need − Delivered − Promised**. Need comes from the population baseline, the damage figures and a shared item catalogue. Delivered and promised come from the organisations themselves.
- Shows risk, displacement and funding beside the gap as context. They are never added to it.
- Names the source, the date and the licence of every figure, and re-reads its sources on a schedule (earthquakes and alerts about every hour; funding and incident records once a day).
- Gives everything back: CSV downloads and a public, read-only API at `/v1`.
- Lets an organisation sign in to record deliveries and promises, with evidence, and lets coordinators verify them.

The live site holds public records only. It has six past emergencies that each carry a GLIDE number, and no deliveries, promises, accounts or reporting organisations yet, so every emergency shows its estimated need and says that nothing is recorded against it.

## What is in this repository

| Folder | What is in it |
|---|---|
| `apps/api` | NestJS 11 API, hand-written SQL on PostgreSQL 17 with PostGIS (`migrations/`, `src/`, `test/`) |
| `apps/web` | Next.js 16 website: public pages, the organisation workspace, coordination tools (`src/`, `e2e/`) |
| `data/processed` | Clean tables that seed the database, each with its source and licence ([data/processed/README.md](data/processed/README.md)) |
| `data/00_catalog` … `data/10_live_feeds` | The index of sources and a note per theme. The raw downloads themselves are not in git |
| `scripts` | Download and processing scripts (Python 3), and the deploy script |
| `design` | The design boards the website was built from, the map images used in them, and the logo |
| `docs` | The API contract, what data there is and how it was checked, and how to host a copy |

The website and the API run the live site. The API also has the sync routes of two field apps for phones; those apps are not part of this repository.

## Run it on your computer

You need Node.js 22 or newer, pnpm 10, Python 3 and Docker.

```bash
git clone https://github.com/SaeedAhmadMalakzai/rana.git
cd rana
pnpm install

# 1. The database: PostgreSQL 17 with PostGIS in Docker, on 127.0.0.1:5460 only.
pnpm db:up

# 2. Settings.
cp apps/api/.env.example apps/api/.env && chmod 600 apps/api/.env
cp apps/web/.env.example apps/web/.env.local && chmod 600 apps/web/.env.local
```

Open `apps/api/.env` and fill in three kinds of value. First `JWT_SECRET`, `CODE_PEPPER` and `TRUSTED_PROXY_SECRET`: the file gives the command that makes each one. Then a password of your own in place of `CHANGE_ME_APP`, which appears twice. Then `relief_ledger_dev`, the database's local default, in place of the two `CHANGE_ME` that are left. Put the same `TRUSTED_PROXY_SECRET` in `apps/web/.env.local`.

```bash
# 3. The three public files the seed reads that git does not hold (about 45 MB):
#    district boundaries, OpenStreetMap places and GDACS alerts.
python3 scripts/download_seed_files.py

# 4. The tables and the public reference data.
pnpm --filter @relief-ledger/api seed:reference

# 5. Start the API, then the website in a second terminal, and open http://localhost:3600
pnpm dev:api      # http://127.0.0.1:4600/v1
pnpm dev:web      # http://localhost:3600
```

That gives you what the live site shows. To see the ledger at work, with invented organisations, deliveries and promises, load the demo data instead of step 4: [apps/api/README.md](apps/api/README.md) says which four settings it needs. The demo seed refuses to run in production or against a database on another machine.

## Tests

```bash
pnpm typecheck
pnpm --filter @relief-ledger/web test         # website unit tests
pnpm --filter @relief-ledger/api test:unit    # API unit tests, no database
pnpm --filter @relief-ledger/api test         # unit tests, then the end-to-end tests (needs steps 1 to 3)
```

The end-to-end tests make their own database (`relief_ledger_test`) and never touch the development one. They compare exact totals with the tables in `data/processed`, which were built from the OpenStreetMap export of 2 November 2026; with a newer export a few place counts can differ. GitHub runs the type checks and the unit tests on every pull request.

## Refresh the data

The running API re-reads USGS, GDACS, FTS and the OCHA incident file by itself ([apps/api/README.md](apps/api/README.md), "Automatic refresh"). Boundaries, population, surveys and the map layers are loaded by hand from `data/processed`, and these scripts rebuild those tables from the raw downloads:

```bash
python3 scripts/download_hdx.py                # the files chosen in data/00_catalog/download_manifest.csv
python3 scripts/download_other_sources.py      # USGS, GDACS, FTS
python3 -I scripts/build_processed.py          # rebuild data/processed
python3 -I scripts/build_geo.py && python3 -I scripts/build_displacement.py && python3 -I scripts/build_risk.py
```

`download_hdx.py` reads `raw_api/hdx_afg_packages.json`, the list of Afghanistan's datasets on HDX (the answer of HDX's `package_search` for the group `afg`). That list was fetched by hand and there is no script for it yet. The full set of raw files is about 0.7 GB.

## Host a copy

[docs/DEPLOY_VERCEL.md](docs/DEPLOY_VERCEL.md) describes how the live site runs on Vercel with a hosted PostgreSQL database, which settings each part needs, and what a free plan does not give you.

## Documents

- [The API contract](docs/API_CONTRACT.md)
- [What data there is, and where the gaps are](docs/DATA_COVERAGE.md)
- [How each dataset was checked against its source](docs/DATA_VERIFICATION.md)
- [Hosting on Vercel](docs/DEPLOY_VERCEL.md)
- [The API: settings, commands, tests, security notes](apps/api/README.md)
- [Build notes for the website, screen by screen](apps/web/SCREENS.md)
- [The design boards and the decisions behind them](design/NEW_SCREENS.md)

## Contributing

Corrections to the records are as welcome as code. Start with [CONTRIBUTING.md](CONTRIBUTING.md). The most useful help right now is a review of the records by people who work in the response, Pashto and Dari text for the interface, and item rules confirmed by the clusters.

Security problems go through a private report, not a public issue: see [SECURITY.md](SECURITY.md).

## Data and licences

The code is under the [MIT licence](LICENSE). The data is not: every table in `data/processed` comes from a public source and stays under that publisher's licence, listed file by file in [data/processed/README.md](data/processed/README.md). Some of those licences ask that anything built from the data is shared under the same terms (OpenStreetMap's ODbL, and CC BY-SA for the UNOSAT and HeiGIT tables).

The district outlines in `design/map-assets` are simplified from the OCHA Common Operational Dataset of administrative boundaries (COD-AB, CC BY-IGO). Map data is © OpenStreetMap contributors.

Every person, organisation, phone number and delivery in the demo data, the test fixtures and the design boards is invented.

## Credit

Developed by Saeed Malakzai. If you use the code or the site in your own work, please name the project and link to it:

> Rana: disasters, needs and aid in Afghanistan, by Saeed Malakzai. https://relief-ledger-afghanistan.vercel.app

GitHub's "Cite this repository" button gives the same in citation formats ([CITATION.cff](CITATION.cff)).
