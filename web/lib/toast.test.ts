import { afterEach, describe, expect, it, vi } from "vitest";
import { dismiss, getToasts, runAction, toast } from "./toast";

afterEach(() => { getToasts().forEach((t) => dismiss(t.id, true)); vi.useRealTimers(); });

describe("toast", () => {
  it("commits on timeout and not after Undo", () => {
    vi.useFakeTimers();
    const commit = vi.fn(), restore = vi.fn();
    toast({ text: "Deleted A", action: { label: "Undo", run: restore }, onExpire: commit, ms: 5000 });
    vi.advanceTimersByTime(5000);
    expect(commit).toHaveBeenCalledTimes(1);
    const commit2 = vi.fn();
    const id = toast({ text: "Deleted B", action: { label: "Undo", run: restore }, onExpire: commit2 });
    runAction(id);
    vi.advanceTimersByTime(6000);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(commit2).not.toHaveBeenCalled();
  });
  it("keeps three at most and commits the ones it pushes out", () => {
    const first = vi.fn();
    toast({ text: "1", onExpire: first }); toast({ text: "2" }); toast({ text: "3" }); toast({ text: "4" });
    expect(getToasts().map((t) => t.text)).toEqual(["2", "3", "4"]);
    expect(first).toHaveBeenCalledTimes(1);
  });
});
