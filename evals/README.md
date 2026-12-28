# Check skill selection and answers

From the repository root, run `claude plugin eval . --ablation with-without` with
[Claude Code plugin evals](https://code.claude.com/docs/en/plugin-evals) before release.
Use a copy without `node_modules` (`git archive HEAD | tar x -C <empty folder>`): with one,
every run fails to start with `E2BIG` and scores 0. Set `TMPDIR` to a folder outside `/tmp`.
This maintainer step uses your Claude account and model allowance. Report the results
for both arms on the issue. The requests themselves need only a reply in an empty
workspace. No project checkout, provider account, keys or private fixtures are needed inside a case.

Ten requests check for the named Skill call and grade the final answer with a regular
expression. Compare answer scores against the baseline and inspect selection in the plugin
arm. Ten nearby requests require zero Skill calls in either arm. Inspect failures in
`evals/results/` for correct answers phrased differently or accidental matches.

Run `node --test packages/storyteller/test/skills.test.ts` for the offline checks included in
`pnpm test`. They parse the cases without starting Claude.
