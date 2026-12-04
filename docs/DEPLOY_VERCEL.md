# Hosting a copy on Vercel

The live site runs this way: the website and the API as two Vercel projects, a hosted PostgreSQL database with PostGIS, a private file store for evidence files, and one scheduled call that keeps the data fresh. This file says how to set up the same for your own copy. It was first done on 29 Nov 2026 with Vercel CLI 68.0.0; names in angle brackets are yours to choose.

| What | Where |
|---|---|
| Website | A Vercel project with root `apps/web` |
| API | A second Vercel project with root `apps/api`, answering under `/v1`. Put its functions in the region of the database |
| Database | PostgreSQL 17 or newer with PostGIS 3.5 or newer. The live site uses Neon through the Vercel Marketplace |
| Evidence files | A private Vercel Blob store connected to the API project |
| Scheduler | The schedule `tick` in `apps/api/vercel.json`, at minutes 7 and 37 of every hour (UTC) |

## Deploy

Copy `.env.deploy.example` to `.env.deploy` at the repository root and fill in your team id and the two project ids (the file is ignored by git). Then:

```bash
bash scripts/vercel-deploy.sh api      # API first when both changed: the website reads from it
bash scripts/vercel-deploy.sh web
bash scripts/vercel-deploy.sh api --export   # only builds the copy that would be uploaded and prints its path
```

The script needs a Vercel login on the machine (`npx vercel login`) with access to the team. It runs Vercel CLI 68.0.0 through `npx`; older versions do not know Schedules.

What it uploads is a fresh copy of the files git knows about under `apps/api` and `apps/web` plus the workspace files, without tests. `.env` files, `apps/api/storage`, `backups/` and build output are ignored by git, so they are never in the copy; the script also refuses to continue if it finds a `.env*`, `*.pem`, `*.key` or `*.dump` file or a `storage/` or `backups/` folder there. Nothing is connected to Vercel through Git, so a push to GitHub deploys nothing.

Both deploys are production deploys. To go back, promote the earlier deployment again with `npx vercel promote <deployment address>`.

## Settings (names only)

Set these in the two Vercel projects, production environment, as sensitive values where they are secrets. Never put a value in a file in this repository.

API project:

| Name | Set to |
|---|---|
| `DATABASE_URL` | secret: the application role on the database, direct (not pooled) host, `sslmode=verify-full` |
| `DB_POOL_MAX` | `5` |
| `JWT_SECRET`, `CODE_PEPPER` | secrets, generated for this deployment (never the local ones) |
| `TRUSTED_PROXY_SECRET` | secret, the same value as on the website project |
| `CRON_SECRET` | secret, the same value as on the website project; Vercel sends it to the scheduled route |
| `CORS_ORIGINS`, `WEB_BASE_URL` | the website address |
| `TRUST_PROXY` | `true` |
| `MAIL_MODE`, `SMTP_URL`, `MAIL_FROM` | `smtp`, your mail provider's address (secret) and your sender |
| `REFRESH_MODE` | `cron`: nothing runs on a timer inside the function; the scheduler calls `/v1/internal/tick` |
| `JOBS_ENABLED` | `false`: the background jobs run from the same scheduler call, not from an in-process timer |
| `STORAGE_DRIVER` | `vercel-blob` |
| `MAX_UPLOAD_MB` | `4` (Vercel accepts request bodies up to 4.5 MB) |
| `HOST` | `0.0.0.0` |
| `NODE_OPTIONS` | `--experimental-require-module` (see "Two things Vercel needs") |
| `BLOB_READ_WRITE_TOKEN` | set by Vercel when the Blob store is connected |

Website project: `RL_API_URL` (the API address with `/v1`), `NEXT_PUBLIC_SITE_URL`, `COOKIE_SECURE=true`, `WEB_TRUST_PROXY=true`, `TRUSTED_PROXY_SECRET`, `CRON_SECRET`.

Sign in with Google is optional. Without `GOOGLE_CLIENT_ID` on both projects the button is hidden and the two Google routes answer 404. With it, register `<website address>/bff/auth/google/callback` as a redirect address of your Google client.

Keep the database owner's address out of the production environment: the running API should hold only the application role, which cannot change or delete audit and history rows.

## Database

1. Create the database server and a database, for example `relief_ledger`, and turn on PostGIS.
2. From `apps/api`, with the owner's address in `MIGRATION_DATABASE_URL` and the application role's address in `DATABASE_URL`: `pnpm -s migrate`.
3. Some hosts do not accept the pre-hashed password that `migrate` sends for the application role. If the role cannot sign in afterwards, set its password once by hand as the owner (`ALTER ROLE relief_ledger_app LOGIN PASSWORD '…'`, the same password as in `DATABASE_URL`). From then on `migrate` prints "Application role: already signs in with the password in DATABASE_URL".
4. Load the public reference data: `python3 scripts/download_seed_files.py` once, then `pnpm --filter @relief-ledger/api seed:reference` with the same two addresses. The demo seed refuses a database on another machine.

A new migration later: run step 2 again. Migrations are append-only.

## Automatic updates

`apps/api/vercel.json` declares one schedule. Vercel calls `GET /v1/internal/tick` with `Authorization: Bearer $CRON_SECRET`. The route answers 401 without the secret and does not exist when `CRON_SECRET` is unset. One call runs the background jobs (promise expiry, reminders, digests) and then every source that is due:

| Source | Asked |
|---|---|
| USGS earthquakes, GDACS alerts | about every hour |
| OCHA FTS funding, OCHA incident records, the "last modified" dates of the HDX datasets | once a day |

On Vercel's free plan a schedule may run at most every 15 minutes and each run starts up to 15 minutes late. The website also asks the API to refresh when a visitor opens a page and a source is past its time (`apps/web/src/lib/refresh-poke.ts`, at most once in 5 minutes per server instance), so a missed run is made up by the next visit.

`GET /v1/sources` reports, per source, when it was last asked, whether that worked and the date of the newest record. The website shows the same on `/data` and under each page that draws on a source.

```bash
npx -y vercel@68.0.0 schedules executions list tick --since 3h   # in a folder linked to the API project
```

## Two things Vercel needs

- `NODE_OPTIONS=--experimental-require-module`. Vercel turns off loading ES modules with `require()`. The token library (`jose` 6) is ES-module only; without the switch every request fails with `ERR_REQUIRE_ESM`.
- `undici-types` as a direct devDependency of the API (`7.16.0`, exact). Vercel type-checks `src/main.ts` again with its own compiler host, which under pnpm does not find `undici-types` through `@types/node`; `fetch` responses then have no `ok` or `status` and the build fails, although `tsc` passes locally.

## How it behaves differently from a server of your own

- **Caching.** Vercel's edge caches the API's public GET answers for 60 seconds (the API sends `Cache-Control: public, max-age=60`). A cached answer repeats the `RateLimit-*` and `X-Request-Id` headers of the first one. Signed-in answers are `no-store` and are not cached.
- **Rate limits.** The limiter counts in memory, in each running instance. On a host that runs several instances, put a rate rule at the host's firewall in front of both projects as well, or move the counters to a shared store.
- **Evidence files** are capped at 4 MB (8 MB locally). `GET /v1/meta` reports the cap as `maxUploadMb` and the upload form uses it.
- **Cold start.** A function that has been idle, and a database that has gone to sleep, both make the first request slower.
- **HDX browser check.** HDX answers scripts that ask too much in a short time with `202` and an empty page. If that happens, `/data` shows a failed check for those sources and the stored copy stays; nothing is lost.

## What a free plan does not give

- Vercel's free plan is for personal, non-commercial use. An organisation running this as a service needs a paid plan.
- A free database plan limits storage and compute hours, and keeps little or no backup history. Check the figures of your provider.
- The API connects to the database directly, up to 5 connections per function instance. That is enough for a pilot; many instances at once need the provider's pooled address.

## Before calling it production

1. A registered domain of your own for the website.
2. Paid plans, or a host the owning organisation chooses; database backups with a tested restore.
3. A rate rule at the host's firewall, and a shared store for the limiter if more than one instance runs.
4. A mail provider with a sender on your domain; the Google client registered for the real address, if Google sign-in is wanted.
5. A contact address on the site and the privacy policy reviewed for the organisation that runs it.
6. Two-step sign-in on every account that holds the site: hosting, database, mail, Google and GitHub.
7. A preview picture for shared links (`og:image`).
