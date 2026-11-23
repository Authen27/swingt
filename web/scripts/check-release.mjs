#!/usr/bin/env node
// Release and test-lane consistency check (runs in CI and before a release):
//  1. web/package.json and worker/pyproject.toml carry the same version (one product version).
//  2. CHANGELOG.md has an [Unreleased] section and a section for the current version.
//  3. Every feature in e2e/features.json has at least one spec tagged with it, its paths exist,
//     and the version it shipped in ("since") has a CHANGELOG section.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.join(web, "..");
const errors = [];

const webVersion = JSON.parse(readFileSync(path.join(web, "package.json"), "utf8")).version;
const workerVersion = readFileSync(path.join(root, "worker", "pyproject.toml"), "utf8").match(/^version\s*=\s*"([^"]+)"/m)?.[1];
if (webVersion !== workerVersion) errors.push(`Version mismatch: web ${webVersion}, worker ${workerVersion}. Bump both together.`);
if (!/^\d+\.\d+\.\d+$/.test(webVersion)) errors.push(`Version ${webVersion} is not MAJOR.MINOR.PATCH.`);

const changelogPath = path.join(root, "CHANGELOG.md");
const changelog = existsSync(changelogPath) ? readFileSync(changelogPath, "utf8") : "";
if (!changelog) errors.push("CHANGELOG.md is missing at the repo root.");
const sections = new Set([...changelog.matchAll(/^## \[([^\]]+)\]/gm)].map((m) => m[1]));
if (changelog && !sections.has("Unreleased")) errors.push("CHANGELOG.md has no [Unreleased] section.");
if (changelog && !sections.has(webVersion)) errors.push(`CHANGELOG.md has no section for the current version [${webVersion}].`);

const registry = JSON.parse(readFileSync(path.join(web, "e2e", "features.json"), "utf8"));
const specs = readdirSync(path.join(web, "e2e")).filter((f) => f.endsWith(".spec.ts"))
  .map((f) => readFileSync(path.join(web, "e2e", f), "utf8")).join("\n");
for (const f of registry.features) {
  if (!new RegExp(`["']${f.tag}["']`).test(specs)) errors.push(`Feature ${f.tag} has no e2e spec tagged with it.`);
  for (const p of f.paths) if (!existsSync(path.join(web, p))) errors.push(`Feature ${f.tag}: path ${p} does not exist.`);
  if (changelog && !sections.has(f.since)) errors.push(`Feature ${f.tag}: CHANGELOG.md has no [${f.since}] section.`);
}
for (const p of registry.shared) if (!existsSync(path.join(web, p))) errors.push(`Shared path ${p} does not exist.`);

if (errors.length) {
  console.error(`Release check failed:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log(`Release check passed: version ${webVersion}, ${registry.features.length} features covered by e2e tags.`);
