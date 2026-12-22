import { afterEach, describe, expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import type { ThrowEvent } from "../src/core/types";
import { setPropType, throwContactBeat, throwReleaseBeat } from "../src/simulation/trajectory";

const pairAt = (pattern: string, beat: number): ThrowEvent[] => {
  const events = buildSchedule(parseSiteswap(pattern)).events.filter(event => event.beat === beat);
  for (const event of events) event.competence = 1;
  return events.sort((a, b) => a.sourceHand.localeCompare(b.sourceHand));
};
const apart = ([left, right]: ThrowEvent[], beat: (event: ThrowEvent) => number) => beat(right) - beat(left);

describe("crossing pairs thrown together", () => {
  afterEach(() => setPropType("ball"));

  it.each(["club", "ring"] as const)("lets go of a pair of %ss apart, and catches both on the beat", prop => {
    setPropType(prop);
    const pair = pairAt("(6x,6x)", 8);
    expect(apart(pair, throwReleaseBeat)).toBeCloseTo(0.4, 5);
    expect(apart(pair, throwContactBeat)).toBeCloseTo(0, 5);
  });

  it("throws balls together, which their depth lanes already keep apart", () => {
    setPropType("ball");
    expect(apart(pairAt("(6x,6x)", 8), throwReleaseBeat)).toBeCloseTo(0, 5);
  });

  it("leaves pairs of different heights, and straight ones, on the beat", () => {
    setPropType("club");
    for (const pattern of ["(6x,4)*", "(8x,6x)", "(6,6)"]) {
      expect(apart(pairAt(pattern, 8), throwReleaseBeat)).toBeCloseTo(0, 5);
    }
  });
});
