# GSD hard deadlines

Every GSD-tracked repository (one with `.planning/ROADMAP.md` or `.planning/STATE.md`)
gives its project, each milestone and each phase a hard deadline. A missing, invalid
or passed deadline fails CI, and the daily fleet scan escalates it to Fleet Control.

## `.planning/DEADLINES.json`

```json
{
  "timezone": "Europe/Amsterdam",
  "project": { "due": "2027-03-31" },
  "milestones": [
    { "id": "M1", "due": "2026-12-31" }
  ],
  "phases": [
    { "id": "17", "milestone": "M1", "status": "done" },
    { "id": "18", "milestone": "M1", "due": "2026-12-09" }
  ]
}
```

- `due` is a calendar date (`YYYY-MM-DD`) and means "delivered by the end of that day"
  in `timezone` (default `Europe/Amsterdam`). An open item is overdue from the next day.
- `status` is `open` (default), `done` or `dropped`. Every open item needs a `due`;
  closed items may keep theirs as history.
- A phase's `due` may not fall after its milestone's, and a milestone's not after the
  project's.
- Every phase in `ROADMAP.md`, the current milestone (`milestone` or
  `current_milestone`) and the current phase in `STATE.md` must be listed. `09` and `9`
  are the same phase; `3.1` is not `3`. The current phase must be `open`.

Moving a deadline is a reviewed commit to this file, so the history of every slip
lives in git. Mark an item `done` only in the same change that records its delivery
proof (merged PR) in `STATE.md`.

## Checks

- **Per repo:** copy `workflow-templates/gsd-deadlines.yml` to
  `.github/workflows/gsd-deadlines.yml`. It runs on every pull request, on pushes to
  `main` and `dev`, and daily at 05:15 UTC, so an overdue item turns red without
  anyone opening a pull request. Make `GSD deadlines` a required check once the repo's
  file is in place.
- **Locally:** `node scripts/gsd-deadlines.mjs <repo-dir> [--today YYYY-MM-DD] [--json]`.
  Exit 0 is clean, 1 is a violation.
- **Fleet:** `node scripts/gsd-deadlines-fleet.mjs Lifecycle-Innovations-Limited Stagery hypestofficial`
  scans every non-archived GSD repo's default branch and prints a Markdown report of
  overdue, invalid, missing and unreadable repos. A read error is reported, never
  treated as "not GSD-tracked".

## Escalation

The daily fleet scan posts its report to the Fleet Control Space
(https://ampcode.com/threads/T-01a24d91-a21a-761a-bdbd-2a6cc5281624). Each overdue
item goes to the project coordinator through Puck, who either gets it delivered or
records a reviewed new date with the reason in the same commit.
