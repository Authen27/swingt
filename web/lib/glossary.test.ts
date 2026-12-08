import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GLOSSARY, term } from "./glossary";

/** Every .tsx file under app/ and components/, as text. */
function sources(dir: string): string {
  return readdirSync(dir).map((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith(".tsx") ? readFileSync(p, "utf8") : "";
  }).join("\n");
}
const SRC = sources(path.join(__dirname, "..", "app")) + sources(path.join(__dirname, "..", "components"));

describe("glossary", () => {
  it("defines every term in plain, factual words", () => {
    for (const [k, v] of Object.entries(GLOSSARY)) {
      expect(v.length, k).toBeGreaterThan(20);
      expect(v.length, k).toBeLessThan(220);
      expect(v, k).not.toMatch(/\b(guarantee|will (rise|fall)|sure|always profit)\b/i); // guardrail 10
    }
  });

  it("uses every term on a page", () => {
    for (const k of Object.keys(GLOSSARY)) expect(SRC.includes(`"${k}"`) && /term\(|hint=/.test(SRC), `${k} is defined but unused`).toBe(true);
  });

  it("gives a hover definition with a dotted underline", () => {
    const t = term("rr");
    expect(t.title).toBe(GLOSSARY.rr);
    expect(t.className).toContain("decoration-dotted");
  });
});
