import { describe, expect, it } from "vitest";
import type { ThrowEvent } from "../src/core/types";
import { isMissedCatch, missChance } from "../src/simulation/drops";

describe("missed catches", () => {
  it("never misses at half competence or above, and misses more the lower it goes", () => {
    for (const competence of [0.5, 0.75, 0.95, 1]) expect(missChance(competence)).toBe(0);
    const chances = [0.45, 0.35, 0.25, 0.15, 0.05, 0].map(missChance);
    for (let i = 1; i < chances.length; i++) expect(chances[i]).toBeGreaterThan(chances[i - 1]);
    expect(missChance(0)).toBeCloseTo(0.15, 6);
  });

  const throws = (competence: number): ThrowEvent[] => Array.from({ length: 4000 }, (_, index) => ({
    beat: index, value: 5, sourceHand: index % 2 ? "left" : "right", destinationHand: index % 2 ? "right" : "left",
    ballId: index % 5, catchBeat: index + 5, competence,
  }));

  it("misses about as often as its chance says, from the first throws on", () => {
    const share = (competence: number) => throws(competence).filter(isMissedCatch).length / 4000;
    expect(share(1)).toBe(0);
    expect(share(0.6)).toBe(0);
    expect(share(0)).toBeGreaterThan(0.12);
    expect(share(0)).toBeLessThan(0.18);
    expect(share(0.25)).toBeGreaterThan(0.025);
    expect(share(0.25)).toBeLessThan(0.05);
    // At 1 % the first miss comes within the first few dozen catches, not after a hundred.
    expect(throws(0.01).findIndex(isMissedCatch)).toBeLessThan(40);
  });

  it("decides each throw the same way every time, and never misses a hold or a short pass", () => {
    const events = throws(0.1);
    expect(events.map(isMissedCatch)).toEqual(events.map(isMissedCatch));
    expect(isMissedCatch({ ...events[0], value: 2 })).toBe(false);
    expect(isMissedCatch({ ...events[0], value: 1 })).toBe(false);
    expect(isMissedCatch({ ...events[0], openingHold: true })).toBe(false);
  });
});
