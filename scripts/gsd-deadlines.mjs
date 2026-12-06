#!/usr/bin/env node
// GSD deadline gate: every project, milestone and phase in a GSD-tracked repo
// carries a hard deadline in .planning/DEADLINES.json, and nothing open is past it.
//
// Usage: node gsd-deadlines.mjs [repo-dir] [--today YYYY-MM-DD] [--json]
// Exit codes: 0 clean, 1 violations (missing, invalid or overdue), 2 usage error.
// No dependencies, so the reusable workflow and the fleet scan run it as-is.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = new Set(["open", "done", "dropped"]);
const DEFAULT_TZ = "Europe/Amsterdam";

// "09" and "9" are the same phase; "3.1" stays "3.1"; "Phase 4b" keeps the suffix.
export function normalizePhaseId(id) {
  return String(id)
    .trim()
    .toLowerCase()
    .split(".")
    .map((part) => part.replace(/^0+(?=\d)/, ""))
    .join(".");
}

const normalizeMilestoneId = (id) => String(id).trim().replace(/^["']|["']$/g, "").toLowerCase();

export function todayIn(timeZone, now = new Date()) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function isRealDate(value) {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// Phase IDs named in ROADMAP.md headings ("### Phase 18: ...", "### 🚧 Phase 3.1 — ...")
// and checklist items ("- [ ] **Phase 3: ...").
export function roadmapPhaseIds(markdown) {
  const ids = new Set();
  const heading = /^#{2,4}\s+(?:\S+\s+)?Phase\s+(\d+(?:\.\d+)*[a-z]?)\b/gim;
  const checklist = /^\s*[-*]\s*\[[ xX]\]\s*\*\*Phase\s+(\d+(?:\.\d+)*[a-z]?)\b/gm;
  for (const re of [heading, checklist]) {
    for (const m of markdown.matchAll(re)) ids.add(normalizePhaseId(m[1]));
  }
  return ids;
}

// Simple `key: value` lines of the STATE.md front matter; nested blocks are ignored.
export function stateFrontMatter(markdown) {
  const m = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*?)\s*$/);
    if (kv && kv[2] !== "") out[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

export function checkRepo(dir, { today } = {}) {
  const planning = join(dir, ".planning");
  const file = join(planning, "DEADLINES.json");
  const errors = [];
  const overdue = [];
  const result = { file: ".planning/DEADLINES.json", today: null, errors, overdue, next: null };

  if (!existsSync(file)) {
    errors.push("missing .planning/DEADLINES.json: every GSD project needs a project, milestone and phase deadline");
    return result;
  }
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    errors.push(`DEADLINES.json is not valid JSON: ${e.message}`);
    return result;
  }

  const tz = typeof data.timezone === "string" && data.timezone ? data.timezone : DEFAULT_TZ;
  try {
    result.today = today ?? todayIn(tz);
  } catch {
    errors.push(`timezone "${tz}" is not a valid IANA time zone`);
    return result;
  }

  // Validate one entry; returns its due date when it is open and dated.
  const entry = (label, item) => {
    if (!item || typeof item !== "object") {
      errors.push(`${label}: must be an object`);
      return null;
    }
    const status = item.status ?? "open";
    if (!STATUSES.has(status)) errors.push(`${label}: status "${status}" must be open, done or dropped`);
    if (item.due !== undefined && !isRealDate(item.due)) errors.push(`${label}: due "${item.due}" is not a YYYY-MM-DD date`);
    if (status !== "open") return null;
    if (item.due === undefined) {
      errors.push(`${label}: open item has no due date`);
      return null;
    }
    if (!isRealDate(item.due)) return null;
    if (item.due < result.today) overdue.push({ item: label, due: item.due });
    if (!result.next || item.due < result.next.due) result.next = { item: label, due: item.due };
    return item.due;
  };

  const projectDue = entry("project", data.project);

  const milestones = new Map();
  if (!Array.isArray(data.milestones) || data.milestones.length === 0) {
    errors.push("milestones: list at least one milestone");
  } else {
    for (const m of data.milestones) {
      if (!m || typeof m.id !== "string" || !m.id.trim()) {
        errors.push("milestones: every milestone needs a string id");
        continue;
      }
      const key = normalizeMilestoneId(m.id);
      if (milestones.has(key)) errors.push(`milestone ${m.id}: listed twice`);
      const due = entry(`milestone ${m.id}`, m);
      milestones.set(key, { ...m, due: due ?? null });
      if (due && projectDue && due > projectDue) errors.push(`milestone ${m.id}: due ${due} is after the project deadline ${projectDue}`);
    }
  }

  const phases = new Map();
  if (!Array.isArray(data.phases)) {
    errors.push("phases: must be a list (empty only before the first phase is planned)");
  } else {
    for (const p of data.phases) {
      if (!p || (typeof p.id !== "string" && typeof p.id !== "number") || String(p.id).trim() === "") {
        errors.push("phases: every phase needs an id");
        continue;
      }
      const key = normalizePhaseId(p.id);
      if (phases.has(key)) errors.push(`phase ${p.id}: listed twice`);
      phases.set(key, p);
      const due = entry(`phase ${p.id}`, p);
      if (p.milestone !== undefined) {
        const parent = milestones.get(normalizeMilestoneId(p.milestone));
        if (!parent) errors.push(`phase ${p.id}: milestone "${p.milestone}" is not listed under milestones`);
        else if (due && parent.due && due > parent.due) errors.push(`phase ${p.id}: due ${due} is after milestone ${parent.id} (${parent.due})`);
      } else if (due && projectDue && due > projectDue) {
        errors.push(`phase ${p.id}: due ${due} is after the project deadline ${projectDue}`);
      }
    }
  }

  // Cross-check: no phase in the roadmap and no current position in STATE.md may go undated.
  const roadmap = join(planning, "ROADMAP.md");
  if (existsSync(roadmap)) {
    for (const id of roadmapPhaseIds(readFileSync(roadmap, "utf8"))) {
      if (!phases.has(id)) errors.push(`phase ${id}: in ROADMAP.md but not in DEADLINES.json`);
    }
  }
  const state = join(planning, "STATE.md");
  if (existsSync(state)) {
    const fm = stateFrontMatter(readFileSync(state, "utf8"));
    const milestone = fm.current_milestone ?? fm.milestone;
    if (milestone && !milestones.has(normalizeMilestoneId(milestone))) {
      errors.push(`milestone ${milestone}: current in STATE.md but not in DEADLINES.json`);
    }
    if (fm.current_phase) {
      const p = phases.get(normalizePhaseId(fm.current_phase));
      if (!p) errors.push(`phase ${fm.current_phase}: current in STATE.md but not in DEADLINES.json`);
      else if ((p.status ?? "open") !== "open") errors.push(`phase ${fm.current_phase}: current in STATE.md but marked ${p.status} in DEADLINES.json`);
    }
  }

  for (const o of overdue) errors.push(`OVERDUE ${o.item}: deadline ${o.due} passed (today ${result.today})`);
  return result;
}

function main(argv) {
  const args = [...argv];
  let today;
  let json = false;
  let dir = ".";
  while (args.length) {
    const a = args.shift();
    if (a === "--today") today = args.shift();
    else if (a === "--json") json = true;
    else if (a.startsWith("-")) {
      console.error(`unknown option ${a}`);
      return 2;
    } else dir = a;
  }
  if (today !== undefined && !isRealDate(today)) {
    console.error("--today needs a YYYY-MM-DD date");
    return 2;
  }
  const result = checkRepo(resolve(dir), { today });
  if (json) console.log(JSON.stringify(result, null, 2));
  else if (result.errors.length === 0) {
    console.log(`GSD deadlines OK (today ${result.today}; next deadline ${result.next ? `${result.next.item} on ${result.next.due}` : "none open"})`);
  } else {
    for (const e of result.errors) console.log(process.env.GITHUB_ACTIONS ? `::error file=${result.file}::${e}` : `error: ${e}`);
    console.log(`${result.errors.length} GSD deadline violation(s). See https://github.com/Lifecycle-Innovations-Limited/.github/blob/main/docs/gsd-deadlines.md`);
  }
  return result.errors.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
