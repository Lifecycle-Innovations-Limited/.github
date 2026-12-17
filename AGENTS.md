# .github — org profile and shared GitHub plumbing

This repo is not a product. It carries the Lifecycle Innovations org profile
(`profile/`, `Readme.md`), reusable workflows other repos call
(`secret-scan-reusable.yml`, `gsd-deadlines.yml`, `organization-pr-baseline.yml`),
workflow templates, and the scripts behind them (`scripts/gsd-deadlines*.mjs`,
`scripts/fleet-label-guard.py`). A change here can break CI in every repo that
calls these workflows at `@main`, so treat the reusable workflows as a public
API: keep inputs backward compatible and check who calls a workflow before
renaming a job or a required check.

## Checks

There is no build. Run the tests that CI runs:

- `python .github/tests/test_baseline_audit.py` (needs `pyyaml`)
- `node --test .github/tests/gsd-deadlines.test.mjs`

Both run on pull requests that touch their paths, and the baseline self-test
also runs on pushes to `main`.

## Branches and merging

`main` is the default and the only long-lived branch; callers pin `@main`, so
merging here is deploying. Nobody has to approve a pull request by hand: there
is no human, external, or second reviewer in this org. When CI is green,
including the AI reviewer where a repo has one, the pull request is mergeable,
and no review comments are open, merge it yourself. This repo doesn't have an
AI reviewer workflow yet, so adding one is welcome work; asking a person to
review instead is not the fallback. Red checks get fixed, not bypassed.

## Care points

- The secret-scan and baseline workflows exist to catch credentials. Never put
  a real token in a fixture to prove they work; use the synthetic patterns the
  tests already use.
- `profile/README.md` and `Readme.md` are public marketing copy for Healify.
  Don't make medical claims there that the product can't back up.
