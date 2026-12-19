import { describe, expect, it } from "vitest";
import { splitRoutineActs } from "../src/core/splitRoutineActs";

describe("splitRoutineActs", () => {
  it("returns a single-act script untouched", () => {
    const script = "club\n5\n5 backcrosses\n360\n645";
    const acts = splitRoutineActs(script, "ball");
    expect(acts).toHaveLength(1);
    expect(acts[0].script).toBe(script);
    expect(acts[0].prop).toBe("club");
  });

  it("splits 3 clubs, 5 clubs, 7 clubs into three acts", () => {
    const script = "3 clubs\n5 clubs\n7 clubs";
    const acts = splitRoutineActs(script, "ball");
    expect(acts).toHaveLength(3);
    expect(acts.map(a => a.prop)).toEqual(["club", "club", "club"]);
    expect(acts[0].script).toContain("3 clubs");
    expect(acts[1].script).toContain("5 clubs");
    expect(acts[2].script).toContain("7 clubs");
    // Original line indices are preserved for highlighting.
    expect(acts[1].lineMap.at(-1)).toBe(1);
    expect(acts[2].lineMap.at(-1)).toBe(2);
  });

  it("splits on prop change even when the object count stays the same", () => {
    const script = "5 clubs\n5 balls";
    const acts = splitRoutineActs(script, "club");
    expect(acts).toHaveLength(2);
    expect(acts[0].prop).toBe("club");
    expect(acts[1].prop).toBe("ball");
  });

  it("carries over active location and competence into subsequent acts", () => {
    const script = "beach\njc 100\nclub\n5\n7";
    const acts = splitRoutineActs(script, "club");
    expect(acts).toHaveLength(2);
    expect(acts[1].script).toContain("beach");
    expect(acts[1].script).toContain("jc 100");
    expect(acts[1].script).toContain("7");
  });

  it("ignores prop words and numbers inside # and // comments", () => {
    const script = "5 clubs\n# not 3 balls\n645 // keep clubs";
    const acts = splitRoutineActs(script, "ball");
    expect(acts).toHaveLength(1);
    expect(acts[0].prop).toBe("club");
  });
});
