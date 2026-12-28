#!/usr/bin/env bash
# Run in a checkout of the release tag. Never rewrite the copied manifest.
set -euo pipefail
version=${1:?expected release version}
cd "$(dirname "${BASH_SOURCE[0]}")/.."
to=$(mktemp -d)
trap 'rm -rf "$to"' EXIT
git archive HEAD:template | tar -x -C "$to"
cd "$to"
npm install --registry=https://registry.npmjs.org --no-audit --no-fund
installed=$(node -p 'require("./node_modules/@clockgrove/storyteller/package.json").version')
if [[ "$installed" != "$version" ]]; then
  echo "Expected storyteller $version, npm installed $installed" >&2
  exit 1
fi
npm run typecheck
npm run build
