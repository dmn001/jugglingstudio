import { describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { routineCatchWidthCm } from "../src/core/patternCatchWidth";
import { randomRoutineScript } from "../src/core/randomRoutine";
import { splitRoutineActs } from "../src/core/splitRoutineActs";
import { findFlightCollision } from "../src/simulation/collisions";
import { setCatchWidth, setPropType } from "../src/simulation/trajectory";

/** A repeatable stand-in for Math.random. */
function seeded(seed: number): () => number {
  let state = Math.imul(seed + 1, 0x9e3779b1);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5;
    return ((state ^ (state >>> 13)) >>> 0) / 4294967296;
  };
}

describe("random routines", () => {
  // A test for each routine: several in one test ran past the time limit on GitHub's machines.
  it.each(Array.from({ length: 48 }, (_, seed) => seed))("always builds, and its throws stay clear of each other (seed %i)", seed => {
    const script = randomRoutineScript(seeded(seed));
    const acts = splitRoutineActs(script, "club");
    expect(acts, script).toHaveLength(1);
    // Built and checked with the hand width and skill the app plays it at.
    setPropType(acts[0].prop!);
    setCatchWidth((routineCatchWidthCm(acts[0].script, acts[0].prop) ?? 65) / 100);
    const { schedule, regions, totalBeats } = buildRoutineScript(acts[0].script);
    for (const event of schedule.events) event.competence = 0.95;
    for (const region of regions) {
      const hit = findFlightCollision(schedule, region.startBeat, Math.min(region.endBeat, totalBeats), 60 / region.tempo, false);
      expect(hit === undefined, script).toBe(true);
    }
    setCatchWidth(0.65);
  });

  it("seldom makes the same routine twice", () => {
    const scripts = Array.from({ length: 200 }, (_, seed) => randomRoutineScript(seeded(seed)));
    expect(new Set(scripts).size).toBeGreaterThan(190);
  });
});
