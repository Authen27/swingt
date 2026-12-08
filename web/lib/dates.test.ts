import { describe, expect, it } from "vitest";
import { addMonths, istDaysAgo, istToday, monthGrid, monthLabel } from "./dates";

describe("IST calendar dates", () => {
  it("gives today's date in IST whatever the machine's time zone", () => {
    // 23 Nov 2026 20:00 UTC is already 24 Nov in IST.
    expect(istToday(new Date("2026-11-23T20:00:00Z"))).toBe("2026-11-24");
    expect(istToday(new Date("2026-11-23T05:00:00Z"))).toBe("2026-11-23");
  });

  it("builds a 6-week grid starting on the Sunday before the 1st", () => {
    const g = monthGrid("2026-11");
    expect(g).toHaveLength(42);
    expect(g[0]).toBe("2026-11-01"); // 1 Nov 2026 is a Sunday
    expect(g[41]).toBe("2026-12-12");
    const dec = monthGrid("2026-12");
    expect(dec[0]).toBe("2026-11-29");
    expect(dec[2]).toBe("2026-12-01");
  });

  it("moves across year boundaries", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });

  it("labels a month the same on any server", () => {
    expect(monthLabel("2026-11")).toBe("November 2026");
  });

  it("counts whole days back from today in IST", () => {
    const now = new Date("2026-11-23T20:00:00Z"); // already 24 Nov in IST
    expect(istDaysAgo(0, now)).toBe("2026-11-24");
    expect(istDaysAgo(3, now)).toBe("2026-11-21");
    expect(istDaysAgo(24, now)).toBe("2026-10-31");
  });
});
