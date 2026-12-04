# ReliefLedger API

NestJS 11 API for ReliefLedger. The contract is `docs/API_CONTRACT.md` (its v1.1 appendix wins on conflicts); decisions taken while building are listed at the top of `docs/API_CONTRACT.md` under "Changes during build". The running API also serves its own OpenAPI 3.1 document at `GET /v1/openapi.json`.

Stack: TypeScript (strict), `pg` with hand-written parameterised SQL (no ORM), plain SQL migrations in `migrations/`, zod at every boundary, argon2id passwords, JWT access tokens (jose) with rotating, hashed refresh tokens, helmet, CORS allow-list, rate limits, pino logs, Postgres 17 + PostGIS 3.5, sharp (evidence photos), nodemailer (SMTP).

## First run

From the repository root:

```bash
pnpm install
cp apps/api/.env.example apps/api/.env      # then fill it in (see below)
pnpm db:up                                  # Postgres + PostGIS in Docker on 127.0.0.1:5460
pnpm --filter @relief-ledger/api seed:demo  # migrates, then loads reference data and the demo data (dev database)
pnpm dev:api                                # builds and starts the API on http://127.0.0.1:4600/v1
```

In `apps/api/.env`:

- `JWT_SECRET`, `CODE_PEPPER` and `TRUSTED_PROXY_SECRET`: generate each with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. The web BFF needs the same `TRUSTED_PROXY_SECRET` to forward visitors' addresses.
- `MIGRATION_DATABASE_URL(_TEST)`: the owner role `relief_ledger` with the docker compose password (`RELIEF_LEDGER_DB_PASSWORD`, dev default `relief_ledger_dev`).
- `DATABASE_URL(_TEST)`: the application role `relief_ledger_app` with a password you choose. `migrate` and `seed:*` set that role's password from this URL; the API itself never connects as the owner.
- The live site runs on reference data only (`ALLOW_SEED=false`, no `DEMO_AS_OF`). For a local demo database: `ALLOW_SEED=true`, `SEED_PASSWORD` (16+ characters), `DEMO_AS_OF=2025-09-12`, `AUTH_EXPOSE_DEV_CODES=true`.
- Sign in with Google (optional): `GOOGLE_CLIENT_ID`, the OAuth web client id the web uses (comma-separated for more than one client). Without it `POST /auth/google` and `/auth/join/google` answer 404. `GOOGLE_JWKS_URL` points the ID-token check at a stand-in for Google in local e2e runs and is refused in production.

Keep `apps/api/.env` readable by you only (`chmod 600 apps/api/.env`).

To keep the API running in the background, from `apps/api`:

```bash
pnpm -s build && umask 077 && nohup node --enable-source-maps dist/main.js > .dev.log 2>&1 &
```

The log goes to `apps/api/.dev.log` (readable by you only). Stop it with `kill $(lsof -tiTCP:4600 -sTCP:LISTEN)`.

Useful commands (run from the repository root):

| Command | What it does |
|---|---|
| `pnpm --filter @relief-ledger/api migrate` | Applies new files in `migrations/` as the owner role, then sets the application role's password (dev database). Stops if an applied file was changed or removed, or a new file sorts before an applied one |
| `pnpm --filter @relief-ledger/api seed:reference` | Migrates, then loads reference data only (boundaries, population, items, organisations, incidents, funding). Idempotent; allowed in production |
| `pnpm --filter @relief-ledger/api seed:demo` | Migrates, then loads reference and demo data (demo emergencies, organisations, accounts, deliveries). Idempotent. Refuses unless `ALLOW_SEED=true`, `NODE_ENV` is not `production`, `SEED_PASSWORD` is set and the database is on this machine. `seed` is the same command |
| add `--test` to any of the three | Same for the test database |
| `pnpm --filter @relief-ledger/api dev:cleanup-test-data` | Development only: lists what tests and live checks left in the dev database and changes nothing. Add `--yes` to remove it. See "Removing test data" below |
| `pnpm --filter @relief-ledger/api typecheck` | `tsc --noEmit` over `src` and `test` |
| `pnpm --filter @relief-ledger/api build` | Compiles to `dist/` |
| `pnpm --filter @relief-ledger/api test` | Unit tests, then e2e tests (needs the database container) |
| `pnpm --filter @relief-ledger/api test:unit` | Unit tests only (no database) |

## Dev sign-in

Every seeded account uses the same password: the value of `SEED_PASSWORD` in `apps/api/.env`. It is not written anywhere else.

Sign-in has two steps: `POST /v1/auth/login` with email and password, then `POST /v1/auth/verify` with the 6-digit code. The code is e-mailed; in development the e-mail is written to `apps/api/storage/dev-mail/`. The login answer also carries `devCode` only when `NODE_ENV=development`, `AUTH_EXPOSE_DEV_CODES=true` and `HOST` is a loopback address (all three are set in the local `.env`).

| Email | Role | Organisation |
|---|---|---|
| farida.noori@hkrc.example | org_admin | Hindu Kush Relief Committee (HKRC), verified |
| a.karimi@hkrc.example | org_admin | HKRC |
| hamid.safi@hkrc.example | member | HKRC |
| m.sadat@hkrc.example | member | HKRC |
| z.wardak@hkrc.example | member | HKRC |
| laila.hashimi@northlight.example | member | Northlight Aid International (NAI), verified |
| t.okafor@globalshelter.example | org_admin | Global Shelter Partners (GSP) |
| gulrahman.safi@kvdo.example | org_admin | Kunar Valley Development Org. (KVDO) |
| s.rahimi@pamirhealth.example | org_admin | Pamir Health Trust (PHT) |
| h.shinwari@spinghar.example | org_admin | Spin Ghar Community Foundation (SGCF) |
| r.nuristani@nuristanrelief.example | applicant | none yet: a pending claim for a new organisation, Nuristan Relief Network (coordinators see it at `GET /v1/claims`) |
| nasrin.ahmadzai@sheltercluster-east.example | coordinator | Shelter Cluster · East (SC-East, coordination) |
| omid.rahmani@sheltercluster-east.example | coordinator | SC-East |
| admin@relief-ledger.example | admin | none |

Limits that matter when testing by hand:

- Five wrong codes in 15 minutes pause an account's sign-in for 15 minutes; a new login ends the account's older codes; at most 10 logins per account per hour (test runs that share one account, such as Farida's, reach it quickly: spread them over the other seeded accounts). To lift a pause on the dev database: `docker exec relief-ledger-db psql -U relief_ledger -d relief_ledger -c "UPDATE users SET signin_paused_until = NULL"`.
- Some coordinator decisions need a sign-in (password and code) within the last 15 minutes, otherwise `403 reauth_required`: declaring an emergency, approving or rejecting item changes, approving a draft item, approving, rejecting, suspending or merging organisations, approving or rejecting claims, and completing account deletions.

## Data

`seed:reference` reads `data/` (never writes it) and loads: boundaries (OCHA COD-AB), population, OCHA 3W organisations (names cleaned; near-duplicate spellings without records are merged into one organisation with aliases), disaster incidents 2012–2026, FTS funding flows (negative corrections kept), USGS earthquakes, GDACS alerts and OSM places. Since 2026-11-21 it also loads people in need and severity per district (JIAF 2026, `district_needs`), OCHA 3W presence 2024 Q1 onwards (`org_presence`), OSM health facilities and schools counted per district (`district_facilities`), UNOSAT satellite damage (`damage_assessments`) and five past emergencies from public records (Paktika–Khost 2022, Herat 2023, northern floods 2024, northern earthquake 2025, late-March floods 2026; `demo: false`, closed, no deliveries or promises). Sources that still use the 401 pre-2026 districts go through `src/seed/crosswalk.ts`. Households of re-drawn districts use their old district's household size; old code AF2116 (Sharak-e-Hayratan) lies inside 2026 Kaldar and is counted there (see `docs/DATA_VERIFICATION.md`). The app role can only read these tables.

`seed:demo` adds the demo emergencies, all marked `demo: true`: the 2025 Kunar–Nangarhar earthquake (reproduces the counts of `design/sample_data.txt` exactly; percentages are rounded down as the contract says, where the sample rounds to the nearest; checked by `test/grid.e2e-spec.ts`) and the 2025 eastern flash floods. Deliveries, pledges and organisation activity are illustrative; `GET /v1/meta` reports `demoData: true`, and with `DEMO_AS_OF` set, `asOf: "2025-09-12"` and `demoClock: true`.

## Jobs

With `JOBS_ENABLED=true` the API runs its jobs every 15 minutes (the first run 30 seconds after start). A Postgres advisory lock lets only one instance run them; `job_runs` keeps the latest run of each job per day, with its counts or error. Business dates (due soon, overdue, expiry) use the application clock, the pinned demo day while `DEMO_AS_OF` is set; retention, digests and the run log use the real clock. The jobs never change demo pledges or write notes about them (W-37). The jobs: expire open pledges 14 days after `expectedBy`, "due soon" (3 days) and "overdue" notifications, one daily e-mail digest per person for the kinds set to `daily`, delete uploads never attached to a record after 7 days, and delete sign-in data (ended sessions, codes, reset links, applications, retry keys) as it ages out (sessions at most 90 days).

## Automatic refresh (29 Nov 2026)

The API re-reads its sources itself: USGS earthquakes and GDACS alerts about every hour; OCHA FTS funding, the OCHA incident file and the "last modified" dates of the HDX datasets once a day (`src/refresh/sources.ts`). `GET /v1/sources` reports, per source, when the publisher was last asked, whether that worked and the date of the newest record.

- `REFRESH_MODE=timer` (default): a timer inside the process. `cron`: nothing runs in-process; a scheduler calls `GET /v1/internal/tick` with `Authorization: Bearer <CRON_SECRET>`, which runs the jobs above and then every source that is due (serverless hosting, with `JOBS_ENABLED=false`). `off`: no refresh. In tests it is `off` and the refresh is called directly with stand-in publishers.
- One instance refreshes a source at a time: a claim per source in `source_refresh`, released after the run or after 10 minutes. A failed check leaves the stored rows unchanged, is recorded for operators only and is tried again after 15 minutes.
- Outbound requests go only to the publishers' hosts listed in `src/refresh/fetch.ts`, over https, with a 25-second limit, a size limit and two retries. Redirects are followed by hand (at most four) and every hop must be a listed publisher or the HDX file store on Amazon S3. Only a `200` answer is read: anything else is a failed check, and a `202` browser check from the publisher is not retried. What comes back is validated field by field before it is stored.
- One run has 240 seconds (`RUN_BUDGET_MS` in `src/refresh/refresh.service.ts`). Every request of the run carries that deadline, and no source is started after it; the ones left over run at the next call. On the scheduler route the background jobs' time counts too.
- A new copy of an OCHA incident file is read with the same rules as the seed (`src/seed/incident-files.ts`). It replaces the stored rows of its year, so it is refused when it has no readable rows, when most of its rows are dated outside the year in its name, or when it has fewer than half the rows held for that year.
- HDX sits behind a browser check for scripts. Many requests in a short time from one address get `202` with an empty body instead of the data (seen on 29 Nov 2026 after a link check asked for 22 HDX pages). The refresh then records a failed check and keeps the stored copy. Do not request HDX pages in bulk.

Boundary, population and survey files are only watched: when the publisher has a newer edition the site says so, and the edition is loaded by hand after checking (the README at the repository root, "Refresh the data").

## Removing test data (development only)

`pnpm --filter @relief-ledger/api dev:cleanup-test-data` brings the dev database back to the demo numbers after e2e runs and live checks (W-38). Without `--yes` it runs every step in a transaction, prints the counts and the files it would remove, and rolls back. With `--yes` it commits, then removes the files. It refuses unless `NODE_ENV=development` and the database is on this machine, and it connects as the owner role (`MIGRATION_DATABASE_URL`).

It removes: every non-demo delivery and promise with its history, lines, correction proposals and replies; every non-demo upload and its file, plus files under `storage/uploads/` that have no row and are older than 10 minutes; bulk uploads, join requests and deletion requests; applications nobody decided whose applicant the seed did not create (claim, account, the organisation made for it); notifications the seed did not write, and reminder marks on demo promises; every session, sign-in code, wrong-code counter and reset link. Everyone is signed out, and the hourly sign-in limits start again.

Delivery and promise history is append-only (decision 9). This command is the only supported way around that: inside its transaction it switches `distribution_events_append_only` and `pledge_events_append_only` off, removes the history of the test rows, and switches them on again before the commit (other sessions wait on the table lock and never see them off). Each run that changed something writes one audit row, `dev.cleanup_test_data`, with the counts. Do not disable these triggers by hand.

It does not undo changes made to demo rows (a demo entry verified, edited or corrected during a test) or remove non-demo assessments, assessment requests, villages, invitations, accounts and organisations; it counts them under "Left as they are". Reseed for those.

## Tests

- Unit tests sit next to the code (`src/**/*.spec.ts`) and need no database.
- E2E tests (`test/*.e2e-spec.ts`) run the whole HTTP stack in-process with supertest against `relief_ledger_test`. The global setup drops and recreates that database (it refuses any other name), migrates and seeds it; it never touches the dev database. `E2E_REUSE_DB=1` skips the drop and create.
- In tests e-mail stays in memory (`MAIL_MODE=memory`) and the tests read codes and links from it; the clock is pinned to 2025-09-12; jobs are called directly, never on a timer.
- Files written by tests go to `storage/e2e/`.

## Layout

| Folder | What is in it |
|---|---|
| `src/auth` | Login, code, sessions, refresh rotation with reuse detection and a 60-second retry grace, join with an e-mail code, invitations, the global guard and access policies |
| `src/public`, `src/emergencies`, `src/gap` | Public reads, the grid and the gap calculation (`gap.math.ts` is the one tested place for the arithmetic) |
| `src/ledger` | Distributions, pledges, places, bulk upload (CSV/XLSX, parsed in a worker thread), verification |
| `src/assessments`, `src/coordination` | Assessments, assessment requests, emergency administration, items (four-eyes), registry, claims and possible duplicates |
| `src/workspace`, `src/exports`, `src/uploads` | Workspace summary and offline sync, open-data exports, evidence files |
| `src/me`, `src/jobs` | Account deletion requests; the job runner |
| `src/refresh`, `src/records` | Automatic source refresh and the scheduler routes; records by date (`/incidents`, `/incidents/stats`, `/incidents.csv`, `/earthquakes`, `/alerts`) |
| `src/seed`, `src/db`, `migrations` | Seeds, migration runner, SQL migrations |
| `src/openapi` | Builds `/v1/openapi.json` from the controllers' own metadata |

## Security notes

- Every route declares an access policy; routes without one are refused. Records of another organisation answer 404.
- The API connects as `relief_ledger_app`, which cannot update or delete `audit_log`, `distribution_events`, `pledge_events` or `item_history`; triggers block it for the owner too.
- Access tokens last 15 minutes and end with their session (sign-out, revoke, reuse of an old refresh token). Sessions end 90 days after sign-in.
- Logs never contain tokens, passwords or codes (headers are redacted; bodies are not logged; request lines keep the path without the query and no address).
- Evidence files are never public. Their type is read from the first bytes; photos are re-encoded without any metadata (at most 2,560 px; over 40 megapixels refused); PDFs with scripts, actions or attachments are refused and are downloaded as attachments only. Every download is audited.
- CSV exports quote every text cell and prefix cells that start with `=`, `+`, `-`, `@`, tab, carriage return or line feed.
- In production the API refuses to start without SMTP mail, with weak or equal secrets, with local web addresses, or with any of the development switches set.
- When the database cannot be reached the API answers `503 unavailable` with `Retry-After: 30` (checked on 2026-11-19 with the database down). New requests open new connections, so it recovers without a restart when the database is back (observed on 2026-11-19: the running API answered 503 while Docker was stopped and 200 again once the database was back, with no restart).

## Not built yet

- No mail provider is configured: the SMTP transport is built, but production needs a provider and a sender domain.
- Hazard suggestions read the stored USGS and GDACS rows. Since 29 Nov 2026 those are re-read about every hour (see "Automatic refresh"), not pushed live.
