import { describe, expect, it } from "vitest";
import { decode, flag, json } from "./browser-store";

describe("browser store codecs", () => {
  it("reads the shell's existing flag formats", () => {
    const nav = flag("c", "e");
    expect(nav.parse("c")).toBe(true);
    expect(nav.parse("e")).toBe(false);
    expect(nav.parse("x")).toBeUndefined();
    expect(nav.stringify(true)).toBe("c");
    expect(flag().stringify(false)).toBe("0");
  });

  it("returns undefined for text that isn't JSON", () => {
    expect(json<number[]>().parse("[1,2]")).toEqual([1, 2]);
    expect(json().parse("{oops")).toBeUndefined();
  });
});

describe("decode", () => {
  const codec = json<{ a: number }>();
  const fallback = { a: 0 };

  it("uses the fallback when nothing is saved or the text is malformed", () => {
    expect(decode("t.none", null, fallback, codec)).toBe(fallback);
    expect(decode("t.bad", "{", fallback, codec)).toBe(fallback);
  });

  it("keeps the same object for the same text, and a new one when the text changes", () => {
    const one = decode("t.same", '{"a":1}', fallback, codec);
    expect(decode("t.same", '{"a":1}', fallback, codec)).toBe(one);
    const two = decode("t.same", '{"a":2}', fallback, codec);
    expect(two).not.toBe(one);
    expect(two).toEqual({ a: 2 });
  });
});
