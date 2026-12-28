#!/usr/bin/env bash
# Fail unless a new player can join the world that the release's template opens with.
set -euo pipefail
tag=${1:?release tag}
url=$(git show "refs/tags/$tag:template/lib/world.ts" | grep -oE 'https://[^"]+/mcp')
tools=$(curl -sS --fail --max-time 60 --retry 3 -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$url")
if ! grep -q '"play_join"' <<<"$tools"; then
  echo "$url has no guest play yet, so the Deploy with Vercel button stays at its current release." >&2
  echo "Once that world is updated, run this job again." >&2
  exit 1
fi
