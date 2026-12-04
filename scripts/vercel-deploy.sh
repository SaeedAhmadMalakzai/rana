#!/usr/bin/env bash
# Deploys the API or the website to Vercel (the pilot hosting, 29 Nov 2026).
#
#   scripts/vercel-deploy.sh api            production deploy of apps/api
#   scripts/vercel-deploy.sh web            production deploy of apps/web
#   scripts/vercel-deploy.sh api --export   only build the copy that would be uploaded, and print its path
#
# What is uploaded is a fresh copy of the files git knows about (tracked, or new and not ignored)
# under apps/api and apps/web plus the workspace files. So .env files, uploaded evidence, database
# backups and build output can never be sent, whatever lies in the working folder. Tests are left out.
#
# The two Vercel projects have their Root Directory set (apps/api, apps/web), so both are deployed
# from the repository root. Deploy the API first when both changed: the website reads from it.
#
# Needs: a Vercel login on this machine (`npx vercel login`) with access to the team named in
# VERCEL_ORG_ID, and the two project ids (see .env.deploy.example).
# Environment variables live in the Vercel projects, never in this repository (docs/DEPLOY_VERCEL.md).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"

# Which Vercel team and projects to deploy to. Set the three names below in your shell,
# or put them in .env.deploy in the repository root (never committed; see .env.deploy.example).
if [ -f "$root/.env.deploy" ]; then
  # shellcheck disable=SC1091
  . "$root/.env.deploy"
fi
: "${VERCEL_ORG_ID:?Set VERCEL_ORG_ID (the Vercel team or account id). See .env.deploy.example}"
: "${VERCEL_API_PROJECT_ID:?Set VERCEL_API_PROJECT_ID (the Vercel project of apps/api). See .env.deploy.example}"
: "${VERCEL_WEB_PROJECT_ID:?Set VERCEL_WEB_PROJECT_ID (the Vercel project of apps/web). See .env.deploy.example}"
TEAM_ID="$VERCEL_ORG_ID"
API_PROJECT_ID="$VERCEL_API_PROJECT_ID"
WEB_PROJECT_ID="$VERCEL_WEB_PROJECT_ID"
# Schedules (apps/api/vercel.json) need a recent CLI; the version is pinned so a deploy is repeatable.
VERCEL_CLI_VERSION="${VERCEL_CLI_VERSION:-68.0.0}"

app="${1:-}"
mode="${2:-}"
case "$app" in
  api) project_id="$API_PROJECT_ID" ;;
  web) project_id="$WEB_PROJECT_ID" ;;
  *)
    echo "usage: scripts/vercel-deploy.sh api|web [--export]" >&2
    exit 2
    ;;
esac

out="$(mktemp -d "${TMPDIR:-/tmp}/relief-ledger-deploy.XXXXXX")"
cd "$root"

git ls-files -z -co --exclude-standard -- package.json pnpm-lock.yaml pnpm-workspace.yaml apps/api apps/web |
  while IFS= read -r -d '' file; do
    case "$file" in
      apps/api/test/* | apps/web/e2e/* | *.spec.ts | */__tests__/*) continue ;;
    esac
    # A file git still lists but that was deleted in the working folder.
    [ -f "$file" ] || continue
    mkdir -p "$out/$(dirname "$file")"
    cp -p "$file" "$out/$file"
  done

# Last line of defence: nothing that looks like a secret or data may be in the copy.
leaks="$(cd "$out" && find . -type f \( -name '.env' -o -name '.env.*' -o -name '*.pem' -o -name '*.key' -o -name '*.dump' -o -path '*/storage/*' -o -path '*/backups/*' \) ! -name '.env.example')"
if [ -n "$leaks" ]; then
  echo "Refusing to deploy: these files must not be uploaded:" >&2
  echo "$leaks" >&2
  exit 1
fi

mkdir -p "$out/.vercel"
printf '{"projectId":"%s","orgId":"%s"}\n' "$project_id" "$TEAM_ID" >"$out/.vercel/project.json"

echo "Copy for upload: $out ($(find "$out" -type f | wc -l | tr -d ' ') files)"
if [ "$mode" = "--export" ]; then
  exit 0
fi

cd "$out"
# The CLI wants the team and the project together, or neither; give it the pair for this app.
export VERCEL_ORG_ID="$TEAM_ID" VERCEL_PROJECT_ID="$project_id"
npx -y "vercel@$VERCEL_CLI_VERSION" deploy --prod --yes
rm -rf "$out"
