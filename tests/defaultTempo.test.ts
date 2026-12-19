import { describe, expect, it } from "vitest";
import {
  defaultTempoForPatternLevel,
  defaultTempoForSiteswap,
} from "../src/simulation/defaultTempo";
import { setPropType } from "../src/simulation/trajectory";

describe("defaultTempoForPatternLevel", () => {
  it.each([
    [3, 130],
    [4, 175],
    [5, 220],
    [6, 240],
    [7, 260],
    [8, 280],
    [9, 300],
  ])("maps level %i to %i BPM", (level, expectedTempo) => {
    expect(defaultTempoForPatternLevel(level)).toBe(expectedTempo);
  });

  it("extends the lower linear segment without leaving the slider range", () => {
    expect(defaultTempoForPatternLevel(2)).toBe(85);
    expect(defaultTempoForPatternLevel(1)).toBe(40);
    expect(defaultTempoForPatternLevel(0)).toBe(40);
  });
});

describe("defaultTempoForSiteswap", () => {
  it("uses club-specific calibrated tempos for five and seven clubs", () => {
    setPropType("club");
    try {
      expect(defaultTempoForSiteswap([3])).toBe(120);
      expect(defaultTempoForSiteswap([5])).toBe(180);
      expect(defaultTempoForSiteswap([7])).toBe(230);
    } finally {
      setPropType("ball");
    }
  });

  it("slows club backcrosses so their loftier throws keep the same catch timing", () => {
    setPropType("club");
    try {
      expect(defaultTempoForSiteswap([5], "backcross")).toBe(155);
      expect(defaultTempoForSiteswap([5])).toBe(180);
      expect(defaultTempoForSiteswap([5], "overhead")).toBe(180);
      expect(defaultTempoForSiteswap([3], "backcross")).toBe(103);
      // The estimate path uses the same backcross scaling, after the club factor.
      expect(defaultTempoForSiteswap([5, 3, 1], "backcross")).toBe(160);
    } finally {
      setPropType("ball");
    }
    // Balls keep their own calibration; the backcross scale is club-only.
    expect(defaultTempoForSiteswap([5], "backcross")).toBe(220);
  });

  it("uses the calibrated 200 BPM tempo for 441 and cyclic equivalents", () => {
    expect(defaultTempoForSiteswap([4, 4, 1])).toBe(200);
    expect(defaultTempoForSiteswap([4, 1, 4])).toBe(200);
    expect(defaultTempoForSiteswap([1, 4, 4])).toBe(200);
  });

  it("estimates mixed-pattern height using IDW", () => {
    expect(defaultTempoForSiteswap([4, 2, 3])).toBe(200);
  });

  it("throws a pattern's tallest throw at most a fifth higher than in its own cascade", () => {
    // Each throw's natural height is its height in its own cascade, interpolated
    // between the calibrated ones (3, 5, 7 and 9 balls); a pattern's tallest throw may
    // ride up to 20% above it. The estimate alone left 645's 6s above the 9-ball cascade
    // and 801's 8 near six metres.
    setPropType("ball");
    const height = (value: number, tempo: number) => 9.81 * ((value - 1.3) * 60 / tempo) ** 2 / 8;
    for (const values of [[5, 3, 1], [7, 4, 4], [9, 7, 5, 3, 1], [6, 4, 5], [8, 0, 1]]) {
      const tallest = Math.max(...values);
      const cascade = height(tallest, defaultTempoForSiteswap([tallest]));
      expect(height(tallest, defaultTempoForSiteswap(values)), values.join("")).toBeLessThanOrEqual(cascade * 1.21);
    }
    expect(defaultTempoForSiteswap([9, 7, 5, 3, 1])).toBe(274);
    // 6 and 8 sit between their neighbours rather than above them.
    const six = height(6, defaultTempoForSiteswap([6]));
    expect(six).toBeGreaterThan(height(5, 220));
    expect(six).toBeLessThan(height(7, 260));
    expect(height(8, defaultTempoForSiteswap([8]))).toBeLessThan(height(9, 300));
    // Past the tallest calibrated cascade the height keeps climbing at its last rate.
    expect(height(11, defaultTempoForSiteswap([11, 9, 7, 5, 3, 1]))).toBeGreaterThan(height(9, 300));
    // Clubs keep their own calibration.
    setPropType("club");
    try {
      expect(defaultTempoForSiteswap([7, 4, 4])).toBe(210);
    } finally {
      setPropType("ball");
    }
  });

  it("runs a two-throw half shower fast enough that its tall throws stay near their cascade height", () => {
    setPropType("ball");
    // 73's outside 7s go at most a fifth higher than the 7 cascade's, which is faster
    // than the five-ball cascade the half shower's average would suggest.
    expect(defaultTempoForSiteswap([7, 3])).toBe(Math.round(260 / Math.sqrt(1.2)));
    expect(defaultTempoForSiteswap([3, 7])).toBe(237);
    expect(defaultTempoForSiteswap([5, 3])).toBe(203);
  });
});
