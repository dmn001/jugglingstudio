import { describe, expect, it, vi } from "vitest";
import { advance, finish, sliceUsed, slicing, type Build } from "../src/scene/buildSteps";

function* counting(log: number[], steps: number): Build<string> {
  for (let i = 0; i < steps; i++) {
    log.push(i);
    yield `step ${i}`;
  }
  return "built";
}

describe("buildSteps", () => {
  it("finish runs every step and returns the result", () => {
    const log: number[] = [];
    expect(finish(counting(log, 4))).toBe("built");
    expect(log).toEqual([0, 1, 2, 3]);
  });

  it("advance stops at the deadline and picks up where it left off", () => {
    // Each step takes 5 ms on a clock the build itself moves.
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    function* timed(log: number[]): Build<string> {
      for (let i = 0; i < 5; i++) {
        log.push(i);
        clock += 5;
        yield undefined;
      }
      return "built";
    }
    try {
      const log: number[] = [];
      const build = timed(log);
      expect(advance(build, 8)).toBeUndefined();
      expect(log).toEqual([0, 1]);
      expect(advance(build, Infinity)).toEqual({ value: "built" });
      expect(log).toEqual([0, 1, 2, 3, 4]);
    } finally {
      now.mockRestore();
    }
  });

  it("runs at least one step even when the deadline has passed", () => {
    const log: number[] = [];
    const build = counting(log, 3);
    expect(advance(build, -Infinity)).toBeUndefined();
    expect(log).toEqual([0]);
  });

  it("reports each step's label and time", () => {
    const seen: (string | undefined)[] = [];
    advance(counting([], 2), Infinity, label => seen.push(label));
    expect(seen).toEqual(["step 0", "step 1", "end"]);
  });

  it("lets a build's loop see when the slice is used, only while advancing", () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const seen: [boolean, boolean][] = [];
    function* looping(): Build<void> {
      for (let i = 0; i < 4; i++) {
        clock += 3;
        seen.push([slicing(), sliceUsed()]);
        if (sliceUsed()) yield "paused";
      }
    }
    try {
      expect(advance(looping(), 5)).toBeUndefined();
      expect(seen).toEqual([[true, false], [true, true]]);
      expect([slicing(), sliceUsed()]).toEqual([false, false]);
      seen.length = 0;
      finish(looping());
      expect(seen.every(([s, used]) => !s && !used)).toBe(true);
      expect(seen).toHaveLength(4);
    } finally {
      now.mockRestore();
    }
  });

  it("a build finished inside an advancing one never pauses, and the outer slice comes back after", () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const inner: boolean[] = [];
    function* outer(): Build<boolean> {
      clock = 10;
      finish((function* (): Build<void> { inner.push(sliceUsed()); })());
      return sliceUsed();
    }
    try {
      expect(advance(outer(), 5)).toEqual({ value: true });
      expect(inner).toEqual([false]);
    } finally {
      now.mockRestore();
    }
  });
});
