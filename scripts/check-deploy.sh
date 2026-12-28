#!/usr/bin/env bash
set -euo pipefail
if ! git ls-remote --exit-code --refs "${1:?repository URL}" refs/heads/deploy; then
  echo "Cannot find the Deploy with Vercel branch. See “Release storyteller” in CONTRIBUTING.md." >&2
  exit 1
fi
