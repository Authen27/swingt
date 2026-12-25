/**
 * When each scheduled job is due: the UTC cron lines of .github/workflows/jobs.yml (a unit test keeps the two equal).
 * If GitHub never starts a job, no run is recorded, so the only sign is that nothing has started since it was due.
 */
const MORNING = "0 2 * * 2-6", MORNING_SUN_MON = "0 2 * * 0,1", EVENING = "0 11 * * 1-5";

export const JOB_CRONS: Record<string, string[]> = {
  refresh_prices: [MORNING, MORNING_SUN_MON, EVENING],
  compute: [MORNING, MORNING_SUN_MON, EVENING],
  news: [MORNING, EVENING],
  news_measure: [MORNING, EVENING],
  news_score: [MORNING, EVENING],
  news_analyst: [MORNING, EVENING],
  prune: ["0 18 * * *"],
  keepalive: ["0 6 * * *"],
  refresh_fundamentals: ["30 3 * * 6"],
};

/** GitHub usually starts jobs 2 to 11 hours behind schedule (measured 16 to 23 Dec 2026), so later than this is late. */
export const LATE_AFTER_HOURS = 12;

const runsOn = (days: string, weekday: number) => days === "*" || days.split(",").some((range) => {
  const [from, to = from] = range.split("-").map(Number);
  return weekday >= from && weekday <= to;
});

/** The last time at or before `by` that a cron line fires. Reads "minute hour * * weekdays" only. */
function lastDue(cron: string, by: number): number {
  const [minute, hour, , , days] = cron.split(" ");
  const t = new Date(by);
  t.setUTCHours(Number(hour), Number(minute), 0, 0);
  while (t.getTime() > by || !runsOn(days, t.getUTCDay())) t.setUTCDate(t.getUTCDate() - 1);
  return t.getTime();
}

/** The due time a job has missed, or null if it isn't late. `startedAt` is its latest start, null if it never ran. */
export function lateSince(job: string, startedAt: string | null, now: number): string | null {
  const crons = JOB_CRONS[job];
  if (!crons) return null; // started by hand only
  const due = Math.max(...crons.map((c) => lastDue(c, now - LATE_AFTER_HOURS * 36e5)));
  return startedAt && Date.parse(startedAt) >= due ? null : new Date(due).toISOString();
}
