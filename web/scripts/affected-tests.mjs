#!/usr/bin/env node
// Run the e2e tests affected by the current change, plus the @smoke regression lane.
//
//   npm run e2e:affected                 # changes vs origin/main, incl. uncommitted and untracked files
//   npm run e2e:affected -- --list       # show what would run and why, run nothing
//   E2E_BASE_REF=HEAD~1 npm run e2e:affected
//   E2E_BASE_URL=http://localhost:3000 npm run e2e:affected   # against the running dev server
//
// Any other arguments are passed to `playwright test`.
import { execSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { grepFor, select, webPaths } from "./lane.mjs";

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(readFileSync(path.join(web, "e2e", "features.json"), "utf8"));
const base = process.env.E2E_BASE_REF || "origin/main";
const git = (cmd) => execSync(`git ${cmd}`, { encoding: "utf8", cwd: web }).split("\n").map((s) => s.trim()).filter(Boolean);

let repoPaths;
try {
  repoPaths = [...new Set([
    ...git(`diff --name-only ${base}...HEAD`),               // committed on this branch
    ...git("diff --name-only HEAD"),                         // staged and unstaged
    ...git("ls-files --others --exclude-standard --full-name"), // untracked
  ])];
} catch {
  console.error(`Could not diff against ${base}. Set E2E_BASE_REF or fetch the base branch.`);
  process.exit(2);
}

const changed = webPaths(repoPaths);
const sel = select(changed, registry);
// A changed spec file runs every tag it contains.
for (const s of sel.specs) {
  for (const t of readFileSync(path.join(web, s), "utf8").match(/@[a-z]+/g) ?? []) {
    if (registry.features.some((f) => f.tag === t) || t === "@smoke") sel.tags.push(t);
  }
}
const tags = [...new Set(sel.tags)].sort();

const args = process.argv.slice(2);
const listOnly = args.includes("--list");
const pass = args.filter((a) => a !== "--list");

console.log(`Base: ${base} · changed web files: ${changed.length}`);
if (sel.all) {
  console.log(`Shared code changed → full suite:\n  ${sel.reasons.all.join("\n  ")}`);
} else {
  console.log(`Tags: ${tags.join(" ")}`);
  for (const [k, v] of Object.entries(sel.reasons)) console.log(`  ${k} ← ${v.join(", ")}`);
}
if (listOnly) process.exit(0);

const pwArgs = ["playwright", "test", ...pass, ...(sel.all ? [] : ["--grep", `"${grepFor(tags)}"`])];
const r = spawnSync("npx", pwArgs, { stdio: "inherit", cwd: web, shell: true });
process.exit(r.status ?? 1);
