// Run: node --test .github/tests/gsd-deadlines.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { checkRepo, todayIn } from "../../scripts/gsd-deadlines.mjs";

const SCRIPT = new URL("../../scripts/gsd-deadlines.mjs", import.meta.url).pathname;

function repo({ deadlines, roadmap, state } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "gsd-deadlines-"));
  mkdirSync(join(dir, ".planning"));
  if (deadlines !== undefined) {
    writeFileSync(join(dir, ".planning/DEADLINES.json"), typeof deadlines === "string" ? deadlines : JSON.stringify(deadlines));
  }
  if (roadmap) writeFileSync(join(dir, ".planning/ROADMAP.md"), roadmap);
  if (state) writeFileSync(join(dir, ".planning/STATE.md"), state);
  return dir;
}

const base = () => ({
  project: { due: "2027-03-31" },
  milestones: [{ id: "M1", due: "2026-12-31" }],
  phases: [
    { id: "09", milestone: "M1", status: "done" },
    { id: "18", milestone: "M1", due: "2026-12-09" },
  ],
});
const TODAY = "2026-12-06";

test("a complete, current file passes and reports the nearest open deadline", () => {
  const r = checkRepo(repo({ deadlines: base() }), { today: TODAY });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.next, { item: "phase 18", due: "2026-12-09" });
});

test("a missing file fails", () => {
  const r = checkRepo(repo(), { today: TODAY });
  assert.match(r.errors[0], /missing \.planning\/DEADLINES\.json/);
});

test("an open item is overdue the day after its deadline, not on it", () => {
  assert.deepEqual(checkRepo(repo({ deadlines: base() }), { today: "2026-12-09" }).overdue, []);
  const r = checkRepo(repo({ deadlines: base() }), { today: "2026-12-10" });
  assert.deepEqual(r.overdue, [{ item: "phase 18", due: "2026-12-09" }]);
  assert.ok(r.errors.some((e) => e.startsWith("OVERDUE phase 18")));
});

test("done and dropped items past their date are not overdue", () => {
  const d = base();
  d.phases[1] = { id: "18", milestone: "M1", due: "2026-11-01", status: "done" };
  d.phases.push({ id: "19", milestone: "M1", due: "2026-11-01", status: "dropped" });
  assert.deepEqual(checkRepo(repo({ deadlines: d }), { today: TODAY }).errors, []);
});

test("open items without a due date fail at every level", () => {
  const d = { project: {}, milestones: [{ id: "M1" }], phases: [{ id: "1", milestone: "M1" }] };
  const errors = checkRepo(repo({ deadlines: d }), { today: TODAY }).errors;
  for (const label of ["project", "milestone M1", "phase 1"]) {
    assert.ok(errors.includes(`${label}: open item has no due date`), label);
  }
});

test("impossible calendar dates and unknown statuses are rejected", () => {
  const d = base();
  d.phases[1].due = "2026-02-30";
  d.milestones[0].status = "shipped";
  const errors = checkRepo(repo({ deadlines: d }), { today: TODAY }).errors;
  assert.ok(errors.some((e) => e.includes('due "2026-02-30"')));
  assert.ok(errors.some((e) => e.includes('status "shipped"')));
});

test("a child deadline may not fall after its parent", () => {
  const d = base();
  d.milestones[0].due = "2027-04-01"; // after project
  d.phases[1].due = "2027-04-02"; // after milestone
  const errors = checkRepo(repo({ deadlines: d }), { today: TODAY }).errors;
  assert.ok(errors.includes("milestone M1: due 2027-04-01 is after the project deadline 2027-03-31"));
  assert.ok(errors.includes("phase 18: due 2027-04-02 is after milestone M1 (2027-04-01)"));
});

test("every roadmap phase must be listed, matching 09 to 9 and keeping 3.1 distinct from 3", () => {
  const roadmap = [
    "# Roadmap",
    "- [x] **Phase 9: Legacy**",
    "### Phase 18: Current",
    "### 🚧 Phase 3.1 — Inserted",
    "## Phase Details",
  ].join("\n");
  const d = base();
  d.phases.push({ id: "3", milestone: "M1", status: "done" });
  const errors = checkRepo(repo({ deadlines: d, roadmap }), { today: TODAY }).errors;
  assert.deepEqual(errors, ["phase 3.1: in ROADMAP.md but not in DEADLINES.json"]);
});

test("STATE.md's current milestone and phase must be listed and the phase still open", () => {
  const state = '---\nmilestone: "v1.2"\ncurrent_phase: 9\nprogress:\n  percent: 10\n---\n# State\n';
  const errors = checkRepo(repo({ deadlines: base(), state }), { today: TODAY }).errors;
  assert.ok(errors.includes("milestone v1.2: current in STATE.md but not in DEADLINES.json"));
  assert.ok(errors.includes("phase 9: current in STATE.md but marked done in DEADLINES.json"));
});

test("today is computed in the file's time zone", () => {
  const lateUtc = new Date("2026-12-06T23:30:00Z");
  assert.equal(todayIn("Europe/Amsterdam", lateUtc), "2026-12-07");
  assert.equal(todayIn("UTC", lateUtc), "2026-12-06");
});

test("the CLI exits 1 on violations and 0 when clean", () => {
  const bad = spawnSync(process.execPath, [SCRIPT, repo({ deadlines: base() }), "--today", "2026-12-10"], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /OVERDUE phase 18/);
  const good = spawnSync(process.execPath, [SCRIPT, repo({ deadlines: base() }), "--today", TODAY], { encoding: "utf8" });
  assert.equal(good.status, 0, good.stdout + good.stderr);
  const invalid = spawnSync(process.execPath, [SCRIPT, repo({ deadlines: "{" }), "--today", TODAY], { encoding: "utf8" });
  assert.equal(invalid.status, 1);
});
