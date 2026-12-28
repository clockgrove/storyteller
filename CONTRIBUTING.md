# Contributing to storyteller

Until 1.0, storyteller does not accept pull requests from outside contributors: the design is still changing quickly. Issues are welcome, and so are private security reports ([SECURITY.md](SECURITY.md)).

storyteller is licensed under the [MIT License](LICENSE). Contributions are accepted under the MIT License: by opening a pull request you agree that your contribution is licensed under it, and you confirm that you have the right to license it so.

Read [AGENTS.md](AGENTS.md) for the repository rules; they apply to human and agent contributors alike.

## Issues

Search the existing issues first. Each issue has a native type (`Feature`, `Task` or `Bug`) and exactly one priority label: `P0`, `P1` or `P2`.

## Pull requests

- Reference the issue the pull request resolves, for example `Fixes #123`, and keep it to that one outcome.
- Report the commands you ran and their results.
- Never include credentials, secrets, personal data or private source in an issue, a pull request or a commit.

## Security

Report a suspected vulnerability privately, as [SECURITY.md](SECURITY.md) describes, never in a public issue or pull request.

## Release storyteller

The Deploy with Vercel button copies only `template/` from the `deploy` branch.
Before merging the button change, a maintainer seeds this branch once from
the published tag. In a checkout of this PR with the tag available and
`origin` pointing to clockgrove/storyteller, run

```sh
commit=$(bash scripts/deploy-commit.sh v0.1.0) && git push origin "$commit:refs/heads/deploy"
```

Rerun `ci` after seeding. It fails while the public branch is missing.
Apply the Release workflow change before publishing 0.2.0. Leave the branch
to Release from then on. Its separate history contains only `template/`,
so promotion needs no permission to modify GitHub workflows.

1. Set the version in `packages/storyteller/package.json` and the exact
   `@clockgrove/storyteller` dependency in `template/package.json` to the same
   stable version. Run `pnpm install --lockfile-only` and commit both manifests
   and `pnpm-lock.yaml`. CI checks the button and pin before building with a
   local tarball.
2. Once merged, run **Release** on `main` with that version. For 0.2.0, wait
   until `https://cave.clockgrove.dev/mcp` offers the `play_*` tools. Review
   the pack results and approve publication in `npm-release`.
3. Release publishes to npm, tags the same commit as `vVERSION`, then builds
   the tagged template in isolation with npm. Only a successful build advances
   `deploy` with the identical template tree from the tag. Check that the final job passed.

If the npm build fails, the published version remains on npm and the button
stays on the previous release. For a registry delay, rerun the failed jobs.
For a broken release, fix it on main and release a new version.
