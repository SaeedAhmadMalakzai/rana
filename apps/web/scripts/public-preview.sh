#!/bin/sh
# Public test site: a production build of the web app on 127.0.0.1:3601, published at PUBLIC_URL by a
# tunnel you run yourself (for example Tailscale Funnel). It talks to the local API on :4600 server-side;
# the API itself stays private.
#
#   apps/web/scripts/public-preview.sh build   # build into .next-public (the dev server's .next is untouched)
#   apps/web/scripts/public-preview.sh start   # start in the background, log in .public.log (mode 0600)
#
# Secrets (TRUSTED_PROXY_SECRET) come from .env.local as in development. Search engines are told not to
# index the test site (RL_INDEXABLE=false).
set -eu
cd "$(dirname "$0")/.."

# The public https address the preview is reached at: from the environment, or from apps/web/.env.preview
# (git-ignored; one line, PUBLIC_URL=https://...). There is no default.
if [ -z "${PUBLIC_URL:-}" ] && [ -f .env.preview ]; then
  # shellcheck disable=SC1091
  . ./.env.preview
fi
PUBLIC_URL="${PUBLIC_URL:?set PUBLIC_URL (or write it in apps/web/.env.preview) to the public https address of this preview}"
PORT="${PUBLIC_PORT:-3601}"

export NODE_ENV=production
export NEXT_DIST_DIR=.next-public
export NEXT_PUBLIC_SITE_URL="$PUBLIC_URL"
export RL_API_URL="${RL_API_URL:-http://127.0.0.1:4600/v1}"
export RL_INDEXABLE=false
# Only the tunnel reaches 127.0.0.1:$PORT, and it sets X-Forwarded-For to the visitor's address.
export WEB_TRUST_PROXY=true

case "${1:-}" in
  build) exec ./node_modules/.bin/next build ;;
  start)
    umask 077
    : > .public.log
    nohup ./node_modules/.bin/next start -H 127.0.0.1 -p "$PORT" >> .public.log 2>&1 &
    echo "started pid $! on 127.0.0.1:$PORT for $PUBLIC_URL"
    ;;
  *) echo "usage: $0 build|start" >&2; exit 2 ;;
esac
