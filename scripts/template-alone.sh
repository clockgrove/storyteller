#!/usr/bin/env bash
# Copies template/ to a new folder, installs it with npm as a person's own copy would be, and builds it.
# The packed package stands in for the published one, so a pull request is checked before its release.
set -euo pipefail
to=$1
cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p "$to"
git archive HEAD template | tar -x -C "$to" --strip-components=1
(cd packages/world-host && npx --yes pnpm@12.18.0 pack --out "$to/world-host.tgz" > /dev/null)
cd "$to"
npm pkg set 'dependencies.@clockgrove/world-host=file:world-host.tgz'
npm install --no-audit --no-fund
npm run typecheck
npm run build
