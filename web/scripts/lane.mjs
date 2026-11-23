// Test-lane selection: map changed files to the e2e tags that cover them. Pure functions, unit-tested
// in scripts/lane.test.ts; the CLI wrapper is scripts/affected-tests.mjs.

/** Strip the "web/" prefix from repo-relative paths; drop files outside web/. */
export function webPaths(repoPaths) {
  return repoPaths.map((p) => p.replace(/\\/g, "/")).filter((p) => p.startsWith("web/")).map((p) => p.slice(4));
}

/**
 * Decide what to run for a set of changed web paths.
 * Returns { all: true } when a shared file changed, otherwise the tags and spec files to run.
 * @smoke is always included so every change gets the page-level regression check.
 */
export function select(changed, registry) {
  const reasons = {};
  const hit = (p, prefixes) => prefixes.some((x) => (x.endsWith("/") ? p.startsWith(x) : p === x));
  const shared = changed.filter((p) => hit(p, registry.shared));
  if (shared.length) return { all: true, tags: [], specs: [], reasons: { all: shared } };

  const tags = new Set(["@smoke"]);
  const specs = new Set();
  for (const p of changed) {
    if (/^e2e\/.+\.spec\.ts$/.test(p)) { specs.add(p); (reasons[p] ??= []).push("spec changed"); continue; }
    for (const f of registry.features) {
      if (hit(p, f.paths)) { tags.add(f.tag); (reasons[f.tag] ??= []).push(p); }
    }
  }
  return { all: false, tags: [...tags].sort(), specs: [...specs].sort(), reasons };
}

/** Playwright --grep pattern for a set of tags. */
export function grepFor(tags) {
  return tags.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
}
