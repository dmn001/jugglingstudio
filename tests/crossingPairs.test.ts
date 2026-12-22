import { afterEach, describe, expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import type { ThrowEvent } from "../src/core/types";
import { eventAtBeat, setPropType, throwContactBeat, throwReleaseBeat } from "../src/simulation/trajectory";

const pairAt = (pattern: string, beat: number): ThrowEvent[] => {
  const events = buildSchedule(parseSiteswap(pattern)).events.filter(event => event.beat === beat);
  for (const event of events) event.competence = 1;
  return events.sort((a, b) => a.sourceHand.localeCompare(b.sourceHand));
};
const apart = ([left, right]: ThrowEvent[], beat: (event: ThrowEvent) => number) => beat(right) - beat(left);

describe("crossing pairs thrown together", () => {
  afterEach(() => setPropType("ball"));

  it.each([["club", "(4x,4x)", 0.35], ["club", "(6x,6x)", 0.3], ["club", "(ax,ax)", 0.35], ["ring", "(6x,6x)", 0.1]] as const)(
    "lets go of a pair of %ss in %s a little apart", (prop, pattern, beats) => {
      setPropType(prop);
      expect(Math.abs(apart(pairAt(pattern, 16), throwReleaseBeat))).toBeCloseTo(beats, 5);
    });

  it.each(["club", "ring"] as const)("gives both %ss the same time in the air, so their peaks match", prop => {
    setPropType(prop);
    for (const pattern of ["(4x,4x)", "(6x,6x)", "(8x,8x)", "(ax,ax)"]) {
      const [left, right] = pairAt(pattern, 20).map(event => throwContactBeat(event) - throwReleaseBeat(event));
      expect(left).toBeCloseTo(right, 5);
    }
  });

  it("keeps each club in the hand until that hand lets go, and no longer", () => {
    setPropType("club");
    const { eventsByBall } = buildSchedule(parseSiteswap("(6x,6x)"));
    for (const events of eventsByBall.values()) {
      const index = events.findIndex(event => event.beat >= 12);
      events.forEach(event => { event.competence = 1; });
      const release = throwReleaseBeat(events[index]);
      expect(eventAtBeat(events, release - 0.01)).toBe(events[index - 1]);
      expect(eventAtBeat(events, release + 0.01)).toBe(events[index]);
    }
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
