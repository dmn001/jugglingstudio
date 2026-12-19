import { describe, expect, it } from "vitest";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { splitSiteswapSequence } from "../src/core/splitSiteswapSequence";

describe("splitSiteswapSequence", () => {
  it.each(["(4,4)", "(4,2x)*", "(6x,4)*", "(6,6)", "(8x,6)*"])(
    "keeps synchronous preset %s intact",
    (source) => {
      const patterns = splitSiteswapSequence(source);
      expect(patterns).toEqual([source]);
      expect(() => parseSiteswap(patterns[0])).not.toThrow();
    },
  );

  it("splits only commas between complete patterns", () => {
    expect(splitSiteswapSequence("5, 645, (6x,4)*")).toEqual([
      "5",
      "645",
      "(6x,4)*",
    ]);
  });

  it("reports unmatched parentheses", () => {
    expect(() => splitSiteswapSequence("(4,4")).toThrow("unmatched opening");
  });
});
