import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { grepFor, select, webPaths } from "./lane.mjs";

const registry = JSON.parse(readFileSync(path.join(__dirname, "..", "e2e", "features.json"), "utf8"));

describe("test lane selection", () => {
  it("keeps only web paths, repo-relative to web/", () => {
    expect(webPaths(["web/app/x.tsx", "worker/a.py", "web\\lib\\y.ts", "CLAUDE.md"])).toEqual(["app/x.tsx", "lib/y.ts"]);
  });

  it("maps a page change to its feature tag plus smoke", () => {
    const s = select(["app/watchlist/WatchlistClient.tsx"], registry);
    expect(s.all).toBe(false);
    expect(s.tags).toEqual(["@smoke", "@watchlist"]);
  });

  it("maps a component to every feature that uses it", () => {
    const s = select(["components/live/LiveQuotes.tsx"], registry);
    expect(s.tags).toContain("@live");
  });

  it("runs the full suite when shared code changes", () => {
    expect(select(["lib/format.ts"], registry).all).toBe(true);
    expect(select(["components/shell/AppShell.tsx"], registry).all).toBe(true);
  });

  it("runs only smoke when nothing in a feature changed", () => {
    expect(select(["README.md"], registry).tags).toEqual(["@smoke"]);
  });

  it("returns changed spec files for the caller to expand", () => {
    expect(select(["e2e/agent.spec.ts"], registry).specs).toEqual(["e2e/agent.spec.ts"]);
  });

  it("builds a grep pattern from tags", () => {
    expect(grepFor(["@smoke", "@watchlist"])).toBe("@smoke|@watchlist");
  });
});
