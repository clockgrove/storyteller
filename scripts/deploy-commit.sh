#!/usr/bin/env bash
# Print a commit containing exactly the release's template/ at its original path.
set -euo pipefail
tag=${1:?release tag}
tree=$(git ls-tree "refs/tags/$tag" -- template | git mktree)
git cat-file -e "$tree:template/package.json"

parents=()
if [[ "$tag" != v0.1.0 ]]; then
  parent=$(git rev-parse --verify refs/remotes/origin/deploy)
  # A rerun of an older release must not move the button backwards.
  previous=$(git show -s --format=%s "$parent")
  previous=${previous#Deploy }
  git merge-base --is-ancestor "refs/tags/$previous" "refs/tags/$tag"
  parents=(-p "$parent")
fi
git commit-tree "$tree" "${parents[@]}" -m "Deploy $tag"
