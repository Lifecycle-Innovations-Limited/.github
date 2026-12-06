#!/usr/bin/env node
// Fleet-wide GSD deadline scan: finds every non-archived repo with a .planning/
// directory in the given GitHub orgs, runs gsd-deadlines.mjs on its default
// branch and prints a Markdown report of missing, invalid and overdue deadlines.
//
// Usage: node gsd-deadlines-fleet.mjs [--json] [--today YYYY-MM-DD] ORG [ORG...]
// Needs an authenticated `gh` with read access to the repos. Exit 1 when any
// repo has a violation, so a scheduler can tell a clean fleet from a dirty one.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkRepo } from "./gsd-deadlines.mjs";

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });

function gsdRepos(org) {
  const repos = JSON.parse(run("gh", ["repo", "list", org, "--limit", "500", "--no-archived", "--json", "nameWithOwner"]));
  const found = [];
  for (const { nameWithOwner: full } of repos) {
    try {
      // A GSD-tracked repo has a ROADMAP or STATE file; a bare config.json is not a project.
      const names = JSON.parse(run("gh", ["api", `repos/${full}/contents/.planning`, "-q", "[.[].name]"]));
      if (names.includes("ROADMAP.md") || names.includes("STATE.md")) found.push({ full });
    } catch (e) {
      // Only a 404 means "not GSD-tracked"; anything else must surface, never shrink the fleet silently.
      if (!/HTTP 404|Not Found/.test(String(e.stderr))) found.push({ full, error: String(e.stderr || e.message).trim().split("\n")[0] });
    }
  }
  return found;
}

function scan(full, work, today) {
  const dir = join(work, full.replace("/", "__"));
  run("git", ["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse", `https://github.com/${full}.git`, dir]);
  run("git", ["-C", dir, "sparse-checkout", "set", ".planning"]);
  const r = checkRepo(dir, { today });
  const kind = r.errors.length === 0 ? "ok" : r.errors[0].startsWith("missing ") ? "missing" : r.overdue.length ? "overdue" : "invalid";
  return { repo: full, kind, ...r };
}

const args = process.argv.slice(2);
const json = args.includes("--json");
const todayIdx = args.indexOf("--today");
const today = todayIdx >= 0 ? args[todayIdx + 1] : undefined;
const orgs = args.filter((a, i) => !a.startsWith("--") && (todayIdx < 0 || i !== todayIdx + 1));
if (orgs.length === 0) {
  console.error("usage: gsd-deadlines-fleet.mjs [--json] [--today YYYY-MM-DD] ORG [ORG...]");
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), "gsd-fleet-"));
const results = [];
try {
  for (const org of orgs) {
    for (const { full, error } of gsdRepos(org)) {
      try {
        if (error) throw Object.assign(new Error(error), { stderr: error });
        results.push(scan(full, work, today));
      } catch (e) {
        results.push({ repo: full, kind: "unreadable", errors: [String(e.stderr || e.message).trim().split("\n")[0]], overdue: [] });
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

const bad = results.filter((r) => r.kind !== "ok");
if (json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  const count = (k) => results.filter((r) => r.kind === k).length;
  console.log(`GSD deadlines: ${results.length} repos · ${count("ok")} ok · ${count("overdue")} overdue · ${count("missing")} missing · ${count("invalid")} invalid · ${count("unreadable")} unreadable\n`);
  const order = { overdue: 0, invalid: 1, missing: 2, unreadable: 3 };
  for (const r of bad.sort((a, b) => order[a.kind] - order[b.kind] || a.repo.localeCompare(b.repo))) {
    const detail = r.kind === "overdue" ? r.overdue.map((o) => `${o.item} due ${o.due}`).join("; ") : r.errors.slice(0, 3).join("; ") + (r.errors.length > 3 ? ` (+${r.errors.length - 3} more)` : "");
    console.log(`- **${r.kind.toUpperCase()}** ${r.repo}: ${detail}`);
  }
}
process.exitCode = bad.length ? 1 : 0;
