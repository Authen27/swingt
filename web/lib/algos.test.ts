import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkWords, figures, reasonLabel, ruleWords, type AlgoRules } from "./algos";
import * as mock from "./mock/algos";

const set = JSON.parse(readFileSync(path.join(__dirname, "../../worker/swingt/algo_set.json"), "utf8")) as (AlgoRules & { key: string })[];
const rules = (k: string) => ruleWords(set.find((a) => a.key === k)!);

describe("rules in plain words", () => {
  it("says exactly what an algo buys and sells", () => {
    expect(rules("leaders")).toEqual({
      buy: [
        "The share's rank among all shares by its return beyond the Nifty over 90 days (100 is the highest) is above 80.",
        "The share's return beyond the Nifty over 90 days (%) is above 0.",
        "The close is above the 50-day average.",
      ],
      sell: [
        "Stop: 3 times the usual daily range below the buying price.",
        "At the next open when the share's rank among all shares by its return beyond the Nifty over 90 days (100 is the highest) is below 50.",
        "After 120 days at the latest.",
      ],
      first: "When more shares qualify than fit, the highest first by the share's return beyond the Nifty over 90 days (%).",
    });
    expect(rules("volume_level").buy[0]).toBe("At some point in the last 3 days: the day's low is below 1.01 times the price at which most volume of the last 60 days traded.");
    expect(rules("range_low").buy[0]).toBe("(The close minus the lowest price of the last 60 days) divided by (the highest price of the last 60 days minus the lowest price of the last 60 days) is below 0.2.");
  });
  it("shows no internal name or unfilled setting for any of the twelve algos", () => {
    expect(set).toHaveLength(12);
    for (const a of set) {
      const w = ruleWords(a), all = [...w.buy, ...w.sell, w.first].join(" ");
      expect(all, a.key).not.toMatch(/\$|undefined|NaN|\[object|\b[a-z]+_[a-z]+\b|\b(sma|ema|atr|rsi)\b/);
    }
  });
});

describe("figures", () => {
  const day = (worth: number, held = 500_000, nifty = 500_000) => ({ d: "2026-12-29", worth, held, nifty });
  it("measures the result, the gap to holding and the deepest fall", () => {
    const f = figures({ started: "", lastDay: "", trades: [], days: [day(500_000), day(550_000), day(495_000), day(520_000, 510_000, 490_000)] });
    expect(f.result).toBeCloseTo(4); expect(f.held).toBeCloseTo(2); expect(f.vsHeld).toBeCloseTo(2); expect(f.nifty).toBeCloseTo(-2);
    expect(f.fall).toBeCloseTo(10);
  });
  it("counts a loss from the first day as a fall", () => expect(figures({ started: "", lastDay: "", trades: [], days: [day(480_000)] }).fall).toBeCloseTo(4));
  it("is flat before the first day is stored", () => expect(figures({ started: "", lastDay: "", trades: [], days: [] })).toMatchObject({ result: 0, fall: 0, open: 0 }));
});

it("shows a check with what it measured and needed", () => {
  expect(checkWords({ name: "Not explained by luck", ok: false, value: 0.4216, needs: 0.005 })).toEqual({ value: "42% of random runs", needs: "At most 0.5%" });
  expect(checkWords({ name: "Enough trades", ok: false, value: 29, needs: 30 })).toEqual({ value: "29", needs: "At least 30" });
  expect(reasonLabel("gap below stop")).toBe("Opened below its stop");
});

describe("DEMO algos", () => {
  it("add up: an account is worth its start plus its trades", () => {
    const list = mock.algos();
    expect(list.filter((a) => a.account).length).toBe(4);
    for (const a of list.filter((x) => x.account)) {
      const { days, trades } = a.account!;
      const sum = trades.reduce((t, x) => t + (x.pnl ?? (x.last! - x.entry) * x.qty), 0);
      expect(days.at(-1)!.worth).toBeCloseTo(500_000 + sum, 0);
      expect(days.length).toBeGreaterThan(20);
    }
    expect(mock.algo("leaders")?.test.trade_list.length).toBe(mock.algo("leaders")?.test.trades);
    expect(mock.algo("nope")).toBeNull();
  });
});
