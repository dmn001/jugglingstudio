import { describe, expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { presetGroups } from "../src/core/presets";
import { shiftSiteswap } from "../src/core/shiftSiteswap";

const props = (source: string) => buildSchedule(parseSiteswap(source), { durationBeats: 40 }).ballCount;

describe("shiftSiteswap", () => {
  it("steps a half shower up through the letters and back", () => {
    const steps = ["(4x,2)*", "(6x,4)*", "(8x,6)*", "(ax,8)*", "(cx,a)*", "(ex,c)*"];
    for (let index = 1; index < steps.length; index += 1) {
      expect(shiftSiteswap(steps[index - 1], 2)).toBe(steps[index]);
      expect(shiftSiteswap(steps[index], -2)).toBe(steps[index - 1]);
    }
  });

  it("steps asynchronous patterns and comma-separated ones", () => {
    expect(shiftSiteswap("97531", 2)).toBe("b9753");
    expect(shiftSiteswap("5, 744", 2)).toBe("7, 966");
    expect(shiftSiteswap("(6,4x)*", 2)).toBe("(8,6x)*");
  });

  it("has nothing to offer past either end, or for text that is not a pattern", () => {
    expect(shiftSiteswap("531", -2)).toBeUndefined();
    expect(shiftSiteswap("2", -2)).toBeUndefined();
    expect(shiftSiteswap("(4,2x)*", -2)).toBeUndefined();
    expect(shiftSiteswap("y", 2)).toBeUndefined();
    expect(shiftSiteswap("x", 2)).toBe("z");
    for (const text of ["", "54", "(6x,4", "5 clubs · 5-up 360°"]) expect(shiftSiteswap(text, 2)).toBeUndefined();
  });

  it.each(presetGroups.flatMap(group => group.patterns))("gives a playable %s two props either way", source => {
    expect(props(shiftSiteswap(source, 2)!)).toBe(props(source) + 2);
    const down = shiftSiteswap(source, -2);
    if (down !== undefined) expect(props(down)).toBe(props(source) - 2);
  });
});
