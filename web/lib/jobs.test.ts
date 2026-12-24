import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JOB_CRONS, lateSince } from "./jobs";

const repoFile = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");
const at = (iso: string) => Date.parse(iso);

describe("JOB_CRONS", () => {
  it("matches the schedule in .github/workflows/jobs.yml", () => {
    // Jobs the worker accepts but doesn't run yet leave no run behind, so they can't be checked.
    const pending = [...repoFile("worker/swingt/jobs.py").match(/^PENDING = \{(.*)\}/m)![1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
    const workflow: Record<string, string[]> = {};
    for (const [, cron, cmds] of repoFile(".github/workflows/jobs.yml").matchAll(/"schedule:([^"]+)"\)\s+echo "cmds=([^"]+)"/g))
      for (const job of cmds.split("|")) if (!pending.includes(job)) (workflow[job] ??= []).push(cron);

    const sorted = (o: Record<string, string[]>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [...v].sort()]));
    expect(Object.keys(workflow)).toContain("refresh_prices"); // the workflow was really read
    expect(sorted(JOB_CRONS)).toEqual(sorted(workflow));
  });
});

describe("lateSince", () => {
  // 23 Dec 2026: GitHub stopped starting jobs over billing. Prices had last been refreshed at 08:25 UTC.
  const lastBefore = "2026-12-23T08:25:22Z";
  const eveningDue = "2026-12-23T11:00:00.000Z";

  it("flags the missed evening update by the next morning", () => {
    expect(lateSince("refresh_prices", lastBefore, at("2026-12-24T02:30:00Z"))).toBe(eveningDue);
  });
  it("waits 12 hours after the due time, because GitHub starts jobs hours behind", () => {
    expect(lateSince("refresh_prices", lastBefore, at("2026-12-23T22:59:00Z"))).toBeNull();
    expect(lateSince("refresh_prices", lastBefore, at("2026-12-23T23:00:00Z"))).toBe(eveningDue);
  });
  it("clears once the job starts, by schedule or by hand", () => {
    expect(lateSince("refresh_prices", "2026-12-24T02:58:14Z", at("2026-12-24T03:05:00Z"))).toBeNull();
  });
  it("expects no weekday-only run at the weekend", () => {
    // News last ran on Saturday morning and is next due on Monday at 11:00 UTC.
    expect(lateSince("news", "2026-12-19T07:33:00Z", at("2026-12-21T12:00:00Z"))).toBeNull();
    expect(lateSince("news", "2026-12-19T07:33:00Z", at("2026-12-21T23:30:00Z"))).toBe("2026-12-21T11:00:00.000Z");
  });
  it("checks a weekly job against its own day", () => {
    const lastWeek = "2026-12-12T18:42:00Z";
    expect(lateSince("refresh_fundamentals", lastWeek, at("2026-12-18T20:00:00Z"))).toBeNull();
    expect(lateSince("refresh_fundamentals", lastWeek, at("2026-12-19T16:00:00Z"))).toBe("2026-12-19T03:30:00.000Z");
  });
  it("treats a scheduled job that never ran as late", () => {
    expect(lateSince("prune", null, at("2026-12-24T02:30:00Z"))).toBe("2026-12-22T18:00:00.000Z");
  });
  it("never flags a job that has no schedule", () => {
    expect(lateSince("backfill", "2026-12-01T00:00:00Z", at("2026-12-24T02:30:00Z"))).toBeNull();
  });
});
