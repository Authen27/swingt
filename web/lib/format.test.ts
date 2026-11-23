import { describe, expect, it } from "vitest";
import { big } from "./format";

describe("big", () => {
  it("uses crore, lakh or plain rupees by size", () => {
    expect(big(3_712_800_000_000)).toBe("₹3,71,280 Cr");
    expect(big(582_591)).toBe("₹5.83 L");
    expect(big(61_000)).toBe("₹61,000");
    expect(big(-2_500_000)).toBe("-₹25.00 L");
  });
  it("keeps B/T for other currencies", () => {
    expect(big(428e9, "USD")).toBe("$428.0B");
  });
});
