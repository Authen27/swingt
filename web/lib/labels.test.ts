import { describe, expect, it } from "vitest";
import { jobName, jobStatus } from "./labels";

describe("job names", () => {
  it("names known jobs in plain words", () => {
    expect(jobName("refresh_prices")).toBe("Refresh prices");
    expect(jobName("keepalive")).toBe("Keep database awake");
  });
  it("turns an unknown job name into words instead of showing it raw", () => {
    expect(jobName("rebuild_sector_index")).toBe("Rebuild sector index");
  });
  it("names statuses", () => {
    expect(jobStatus("ok")).toBe("OK");
    expect(jobStatus("failed")).toBe("Failed");
    expect(jobStatus("something_else")).toBe("Something else");
  });
});
