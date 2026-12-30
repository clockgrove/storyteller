#!/usr/bin/env bash
# Copies template/ to a new folder, installs it with npm as a person's own copy would be, and builds it.
# The packed package stands in for the published one, so a pull request is checked before its release.
set -euo pipefail
to=$1
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Standalone callers have not necessarily run the root test suite.
if [[ ${2:-} != --already-tested ]]; then
  node scripts/test.mjs scripts/release.test.mjs
fi
if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  bash scripts/check-deploy.sh https://github.com/clockgrove/storyteller.git
fi
mkdir -p "$to"
git archive HEAD template | tar -x -C "$to" --strip-components=1
(cd packages/storyteller && npx --yes pnpm@12.18.0 pack --out "$to/storyteller.tgz" > /dev/null)
(
  unpacked=$(mktemp -d)
  trap 'rm -rf "$unpacked"' EXIT
  tar -xzf "$to/storyteller.tgz" -C "$unpacked"
  diff -r skills "$unpacked/package/skills"
  if [[ -n $(find "$unpacked/package" -name evals -print -quit) ]]; then
    echo "The Storyteller package must exclude evals" >&2
    exit 1
  fi
)
cd "$to"
npm pkg set 'dependencies.@clockgrove/storyteller=file:storyteller.tgz'
npm install --no-audit --no-fund
npm run typecheck
npm run build
